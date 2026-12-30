import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { dirname } from 'node:path'
import { z } from 'zod'
import { SMS_RELAY_PATH, SMS_RELAY_PORT, SMS_RELAY_CODE_TTL_MS, SMS_RELAY_MAX_BODY_BYTES, SMS_RELAY_MAX_CODES, type SmsRelayEntry, type SmsRelayFailure, type SmsRelayState } from '@shared/sms-relay'

type SmsRelayLogEvent = 'restore_failed' | 'listener_error' | 'pair_rotated' | 'disabled' | 'key_unseal_failed' | 'listener_ready'
const REQUEST_TIMEOUT_MS = 5_000
const pairingTokenPattern = /^Bearer +([\w-]{43})$/i
const inboxPayload = z.strictObject({
  code: z.string().regex(/^[0-9]{4,8}$/),
  source: z.string().trim().min(1).max(40).regex(/^[\p{L}\p{N} ._()-]+$/u).optional(),
  sender: z.string().trim().max(64).regex(/^[\p{L}\p{M}\p{N} ._()+@-]*$/u).optional()
})

type ReceivedCode = SmsRelayEntry & { code: string }
const digestPattern = /^[a-f0-9]{64}$/
const sealedKeyPattern = /^[A-Za-z0-9+/]{4,4096}={0,2}$/
const pairingConfig = z.object({
  digest: z.string().regex(digestPattern),
  sealed: z.string().regex(sealedKeyPattern)
})

function digest(token: string): Buffer {
  return createHash('sha256').update(token).digest()
}

function reply(response: ServerResponse, status: number): void {
  response.writeHead(status, { 'Cache-Control': 'no-store', Connection: 'close' }).end()
}

export class SmsRelay {
  private tokenDigest: Buffer | null = null
  private server: Server | null = null
  private entries: ReceivedCode[] = []
  private expiryTimer: ReturnType<typeof setTimeout> | undefined
  private diagnosticsTimer: ReturnType<typeof setTimeout> | undefined
  private generation = 0
  private sealedKey?: string
  private lastReceivedAt?: number
  private listenerError?: SmsRelayState['listenerError']
  private failures: NonNullable<SmsRelayState['failures']> = {}

  constructor(
    private readonly configFile: string,
    private readonly canReceive: () => boolean,
    private readonly onChanged: (receivedId?: string) => void,
    private readonly port = SMS_RELAY_PORT,
    private readonly log?: (event: SmsRelayLogEvent, listenerError?: SmsRelayState['listenerError']) => void
  ) {}

  restore(): void {
    try {
      const saved = readFileSync(this.configFile, 'utf8').trim()
      const settings = digestPattern.test(saved) ? { digest: saved, sealed: undefined } : pairingConfig.parse(JSON.parse(saved))
      this.tokenDigest = Buffer.from(settings.digest, 'hex')
      this.sealedKey = settings.sealed
      this.start()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.log?.('restore_failed')
    }
  }

  state(): SmsRelayState {
    const address = this.server?.address()
    return {
      enabled: this.tokenDigest !== null,
      listening: this.server?.listening ?? false,
      port: address && typeof address === 'object' ? address.port : null,
      keyRecoverable: this.sealedKey ? true : undefined,
      lastReceivedAt: this.lastReceivedAt,
      listenerError: this.listenerError,
      failures: Object.keys(this.failures).length ? { ...this.failures } : undefined,
      entries: this.canReceive()
        ? this.entries.filter((entry) => entry.expiresAt > Date.now()).map(
          ({ id, source, sender, receivedAt, expiresAt }) => ({ id, source, sender, receivedAt, expiresAt })
        )
        : []
    }
  }

  pair(): string {
    const token = randomBytes(32).toString('base64url')
    this.savePairing(token)
    return token
  }

  async pairProtected(protect: (token: string) => Promise<string>): Promise<string> {
    const generation = this.generation
    const token = randomBytes(32).toString('base64url')
    const sealed = await protect(token)
    if (generation !== this.generation || !sealedKeyPattern.test(sealed)) throw new Error('SMS pairing could not be saved')
    this.savePairing(token, sealed)
    return token
  }

  async readPairingKey(unprotect: (sealed: string) => Promise<string>): Promise<string | null> {
    const sealed = this.sealedKey
    if (!sealed) return null
    try {
      const token = await unprotect(sealed)
      if (this.sealedKey === sealed && this.tokenDigest && timingSafeEqual(digest(token), this.tokenDigest)) return token
    } catch {
      this.log?.('key_unseal_failed')
      throw new Error('SMS pairing key unavailable')
    }
    this.log?.('key_unseal_failed')
    throw new Error('SMS pairing key unavailable')
  }

  private savePairing(token: string, sealed?: string): void {
    const nextDigest = digest(token)
    const hex = nextDigest.toString('hex')
    const temporary = `${this.configFile}.${randomUUID()}.tmp`
    mkdirSync(dirname(this.configFile), { recursive: true })
    try {
      writeFileSync(temporary, sealed ? JSON.stringify({ digest: hex, sealed }) : hex, { mode: 0o600, flag: 'wx' })
      renameSync(temporary, this.configFile)
    } finally {
      rmSync(temporary, { force: true })
    }
    this.tokenDigest = nextDigest
    this.sealedKey = sealed
    this.generation += 1
    this.log?.('pair_rotated')
    this.start()
    this.onChanged()
  }

  disable(): void {
    rmSync(this.configFile, { force: true })
    this.tokenDigest = null
    this.sealedKey = undefined
    this.listenerError = undefined
    this.failures = {}
    this.lastReceivedAt = undefined
    this.close()
    this.log?.('disabled')
  }

  close(): void {
    clearTimeout(this.diagnosticsTimer)
    this.diagnosticsTimer = undefined
    const server = this.server
    this.server = null
    server?.close()
    server?.closeAllConnections()
    this.clearCodes()
  }

  clearCodes(): void {
    this.generation += 1
    clearTimeout(this.expiryTimer)
    this.expiryTimer = undefined
    this.entries = []
    this.onChanged()
  }

  getCode(id: string): { code: string; expiresAt: number } | undefined {
    if (!this.canReceive()) return undefined
    const item = this.entries.find((entry) => entry.id === id && entry.expiresAt > Date.now())
    return item && { code: item.code, expiresAt: item.expiresAt }
  }

  start(): void {
    if (this.server || !this.tokenDigest) return
    const server = createServer({
      headersTimeout: REQUEST_TIMEOUT_MS,
      requestTimeout: REQUEST_TIMEOUT_MS,
      connectionsCheckingInterval: 1000,
      maxHeaderSize: 4096
    }, (request, response) => this.receive(request, response))
    this.server = server
    server.maxConnections = 16
    server.setTimeout(REQUEST_TIMEOUT_MS, (socket) => socket.destroy())
    server.on('error', (error: NodeJS.ErrnoException) => {
      if (this.server !== server) return
      this.listenerError = error.code === 'EADDRINUSE' || error.code === 'EACCES' ? error.code : 'UNKNOWN'
      this.log?.('listener_error', this.listenerError)
      this.close()
    })
    server.on('listening', () => {
      if (this.server !== server) return
      this.listenerError = undefined
      this.log?.('listener_ready')
      this.onChanged()
    })
    server.listen(this.port, '127.0.0.1').unref()
  }

  private receive(request: IncomingMessage, response: ServerResponse): void {
    const path = request.url?.split('?', 1)[0]
    if (path !== SMS_RELAY_PATH && path !== `${SMS_RELAY_PATH}/`) return reply(response, 404)
    if (request.method === 'OPTIONS') return reply(response, 404)
    const reject = (status: SmsRelayFailure): void => {
      this.failures[status] = { count: Math.min(Number.MAX_SAFE_INTEGER, (this.failures[status]?.count ?? 0) + 1), lastAt: Date.now() }
      this.diagnosticsTimer ??= setTimeout(() => {
        this.diagnosticsTimer = undefined
        this.onChanged()
      }, 400).unref()
      reply(response, status)
    }
    if (request.method !== 'POST') return reject(404)
    const token = request.headers.authorization?.match(pairingTokenPattern)?.[1]
    if (!token || !this.tokenDigest || !timingSafeEqual(digest(token), this.tokenDigest)) {
      return reject(401)
    }
    if (!this.canReceive()) return reject(423)
    if (request.headers['content-type']?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      return reject(415)
    }
    if (Number(request.headers['content-length']) > SMS_RELAY_MAX_BODY_BYTES) return reject(413)
    const generation = this.generation
    const chunks: Buffer[] = []
    let size = 0
    request.on('error', () => response.destroy())
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > SMS_RELAY_MAX_BODY_BYTES) {
        request.pause()
        reject(413)
      } else {
        chunks.push(chunk)
      }
    })
    request.on('end', () => {
      if (response.writableEnded) return
      if (generation !== this.generation || !this.canReceive()) return reject(423)

      let payload: unknown
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch {
        return reject(400)
      }
      const parsed = inboxPayload.safeParse(payload)
      if (!parsed.success) return reject(400)
      const { code, source, sender } = parsed.data
      const sourceLabel = source ?? ''
      const senderLabel = sender || undefined
      const receivedAt = Date.now()
      this.lastReceivedAt = receivedAt
      this.entries = this.entries.filter((entry) => entry.expiresAt > receivedAt)
      const previous = this.entries.find((entry) => entry.code === code && entry.source === sourceLabel && entry.sender === senderLabel)
      const id = previous?.id ?? randomUUID()
      this.entries = [...this.entries.filter((entry) => entry.id !== id).slice(1 - SMS_RELAY_MAX_CODES), {
        id, code, source: sourceLabel, sender: senderLabel, receivedAt, expiresAt: receivedAt + SMS_RELAY_CODE_TTL_MS
      }]
      this.scheduleExpiry()
      this.onChanged(id)
      return reply(response, 204)
    })
  }

  private scheduleExpiry(): void {
    clearTimeout(this.expiryTimer)
    const next = this.entries[0]
    if (!next) {
      this.expiryTimer = undefined
      return
    }
    this.expiryTimer = setTimeout(() => {
      const now = Date.now()
      this.entries = this.entries.filter((entry) => entry.expiresAt > now)
      this.scheduleExpiry()
      this.onChanged()
    }, Math.max(1, next.expiresAt - Date.now()))
    this.expiryTimer.unref()
  }
}
