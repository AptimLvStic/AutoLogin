import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { request } from 'node:http'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SMS_RELAY_MAX_CODES, SMS_RELAY_PATH } from '@shared/sms-relay'
import { isWebviewChannelAllowed } from '@shared/trusted-webviews'
import { SmsRelay } from '../../src/main/sms-relay'

describe('SMS relay', () => {
  let directory: string
  let relay: SmsRelay
  let windowOpen: boolean

  function createRelay(): SmsRelay {
    return new SmsRelay(join(directory, 'pairing.digest'), () => windowOpen, () => {}, 0)
  }

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'autologin-sms-'))
    windowOpen = true
    relay = createRelay()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    relay.close()
    rmSync(directory, { recursive: true, force: true })
  })

  async function post(token: string, payload: object, path = SMS_RELAY_PATH): Promise<number> {
    await vi.waitFor(() => expect(relay.state().listening).toBe(true))
    const response = await fetch(`http://127.0.0.1:${relay.state().port}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    return response.status
  }

  it('accepts matched devices, preserves leading zeroes and exposes only metadata', async () => {
    expect(relay.state().enabled).toBe(false)
    const token = relay.pair()
    expect(readFileSync(join(directory, 'pairing.digest'), 'utf8')).toMatch(/^[a-f0-9]{64}$/)
    expect(await post(token, { code: '012345', source: '示例系统' })).toBe(204)
    const original = relay.state().entries[0]!
    const now = vi.spyOn(Date, 'now').mockReturnValue(original.receivedAt + 5000)
    expect(await post(token, { code: '012345', source: '示例系统' })).toBe(204)
    const entries = relay.state().entries
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ source: '示例系统', id: original.id, expiresAt: original.expiresAt + 5000 })
    expect(entries[0]).not.toHaveProperty('code')
    expect(relay.getCode(entries[0]!.id)?.code).toBe('012345')
    now.mockRestore()
  })

  it('rejects unauthorized, oversized and invalid requests and checks window availability', async () => {
    const token = relay.pair()
    const payload = { code: '456738' }
    expect(await post('a'.repeat(43), payload)).toBe(401)
    expect(await post(token, payload, `${SMS_RELAY_PATH}/?test=1`)).toBe(204)
    expect(await post(token, payload, '/other')).toBe(404)
    expect(await post(token, { code: '123456789' })).toBe(400)
    expect(await post(token, { code: 123456 })).toBe(400)
    expect(await post(token, { ...payload, message: 'SMS body' })).toBe(400)
    expect(await post(token, { ...payload, source: 'a'.repeat(1024) })).toBe(413)
    expect(await post(token, payload)).toBe(204)
    const [entry] = relay.state().entries
    windowOpen = false
    relay.clearCodes()
    expect(await post(token, payload)).toBe(423)
    expect(relay.state().failures).toMatchObject({
      400: { count: 3 }, 401: { count: 1 }, 413: { count: 1 }, 423: { count: 1 }
    })
    expect(relay.state().failures?.[404]).toBeUndefined()
    expect(relay.getCode(entry!.id)).toBeUndefined()
    windowOpen = true
    expect(relay.state().entries).toEqual([])
  })

  it('recovers a sealed key after restart and preserves pairing on sealing failure', async () => {
    const sealed = Buffer.from('synthetic sealed blob').toString('base64')
    const token = await relay.pairProtected(async () => sealed)
    const stored = readFileSync(join(directory, 'pairing.digest'), 'utf8')
    expect(stored).not.toContain(token)
    await expect(relay.pairProtected(async () => { throw new Error('sealing unavailable') })).rejects.toThrow()
    expect(readFileSync(join(directory, 'pairing.digest'), 'utf8')).toBe(stored)
    relay.close()
    relay = createRelay()
    relay.restore()
    await expect(relay.readPairingKey(async () => token)).resolves.toBe(token)
    await expect(relay.readPairingKey(async () => 'incorrect')).rejects.toThrow()
    expect(await post(token, { code: '012345' })).toBe(204)
    const recent = relay.state().entries[0]!
    vi.spyOn(Date, 'now').mockReturnValue(recent.expiresAt)
    expect(relay.state()).toMatchObject({ entries: [], lastReceivedAt: recent.receivedAt })
  })

  it('reports malformed pairing metadata without logging the file contents and restores a legacy digest', async () => {
    const config = join(directory, 'pairing.digest')
    const log = vi.fn()
    relay = new SmsRelay(config, () => windowOpen, () => {}, 0, log)
    writeFileSync(config, '{"sealed":"synthetic-truncated-value"')
    relay.restore()
    expect(log.mock.calls).toEqual([['restore_failed']])
    const token = relay.pair()
    relay.close()
    relay = createRelay()
    relay.restore()
    expect(await post(token, { code: '012345' })).toBe(204)
    expect(relay.state().keyRecoverable).toBeUndefined()
  })

  it('accepts JSON with charset and bounds the inbox while excluding OPTIONS diagnostics', async () => {
    const token = relay.pair()
    await vi.waitFor(() => expect(relay.state().listening).toBe(true))
    const url = `http://127.0.0.1:${relay.state().port}${SMS_RELAY_PATH}`
    expect((await fetch(url, { method: 'OPTIONS' })).status).toBe(404)
    expect(relay.state().failures).toBeUndefined()
    expect((await fetch(url, {
      method: 'POST',
      headers: { Authorization: `bearer  ${token}`, 'Content-Type': 'application/json; charset=utf-8' },
      body: '{"code":"012345"}'
    })).status).toBe(204)
    const first = relay.state().entries[0]!
    for (let index = 0; index < SMS_RELAY_MAX_CODES; index += 1) {
      expect(await post(token, { code: String(1000 + index) })).toBe(204)
    }
    expect(relay.state().entries).toHaveLength(SMS_RELAY_MAX_CODES)
    expect(relay.getCode(first.id)).toBeUndefined()
  })

  it('rejects an oversized streamed body without Content-Length', async () => {
    const token = relay.pair()
    await vi.waitFor(() => expect(relay.state().listening).toBe(true))
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const upload = request(`http://127.0.0.1:${relay.state().port}${SMS_RELAY_PATH}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
      }, (response) => {
        response.resume()
        resolve(response.statusCode)
      })
      upload.on('error', reject)
      upload.write(' '.repeat(300))
      upload.end(' '.repeat(300))
    })
    expect(status).toBe(413)
    expect(relay.state().failures?.[413]?.count).toBe(1)
  })

  it('reports a port conflict and clears it when the listener recovers', async () => {
    const occupied = createServer()
    await new Promise<void>((resolve) => occupied.listen(0, '127.0.0.1', resolve))
    const address = occupied.address()
    if (!address || typeof address === 'string') throw new Error('missing test port')
    relay = new SmsRelay(join(directory, 'pairing.digest'), () => true, () => {}, address.port)
    try {
      relay.pair()
      await vi.waitFor(() => expect(relay.state().listenerError).toBe('EADDRINUSE'))
    } finally {
      await new Promise<void>((resolve) => occupied.close(() => resolve()))
    }
    relay.start()
    await vi.waitFor(() => expect(relay.state()).toMatchObject({ listening: true, listenerError: undefined }))
  })

  it('associates each sender with its code without merging different senders', async () => {
    const token = relay.pair()
    const code = '012345'
    expect(await post(token, { code, sender: '+1 202-555-0101' })).toBe(204)
    expect(await post(token, { code, sender: '+1 202-555-0101' })).toBe(204)
    expect(await post(token, { code, sender: 'ExampleSMS' })).toBe(204)
    expect(await post(token, { code, sender: 'Example\nSMS' })).toBe(400)
    const entries = relay.state().entries
    expect(entries.map((entry) => entry.sender)).toEqual(['+1 202-555-0101', 'ExampleSMS'])
    expect(entries.map((entry) => relay.getCode(entry.id)?.code)).toEqual([code, code])
  })

  it('expires codes, restores pairing after restart and revokes previous keys', async () => {
    const token = relay.pair()
    const payload = { code: '567834' }
    expect(await post(token, payload)).toBe(204)
    const [entry] = relay.state().entries
    vi.spyOn(Date, 'now').mockReturnValue(entry!.expiresAt)
    expect(relay.state().entries).toEqual([])
    expect(relay.getCode(entry!.id)).toBeUndefined()
    vi.restoreAllMocks()

    relay.close()
    relay = createRelay()
    relay.restore()
    expect(relay.state().entries).toEqual([])
    expect(await post(token, payload)).toBe(204)
    const newToken = relay.pair()
    expect(relay.state().entries).toHaveLength(1)
    expect(await post(token, payload)).toBe(401)
    expect(await post(newToken, payload)).toBe(204)
    relay.disable()
    expect(relay.state()).toEqual({ enabled: false, listening: false, port: null, entries: [] })
    relay.restore()
    expect(relay.state().enabled).toBe(false)
  })

  it('keeps all relay channels exclusive to the main webview', () => {
    for (const operation of ['state', 'pair', 'retry', 'disable', 'copy', 'read-pairing-key']) {
      expect(isWebviewChannelAllowed('main', `sms-relay:${operation}`, [])).toBe(true)
      expect(isWebviewChannelAllowed('recording-hud', `sms-relay:${operation}`, [])).toBe(false)
      expect(isWebviewChannelAllowed('login-status', `sms-relay:${operation}`, [])).toBe(false)
      expect(isWebviewChannelAllowed('browser-example', `sms-relay:${operation}`, [])).toBe(false)
    }
  })
})
