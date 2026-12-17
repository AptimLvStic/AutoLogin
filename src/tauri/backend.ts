import { createInterface } from 'node:readline'
import {
  backendHandlerCount,
  dispatchBackendRequest,
  markNativeChannelReady,
  resolveNativeRequest,
  waitForWireCapacity,
  writeBackendWire
} from './backend-runtime'
import { markChannel } from '../main/block-watchdog'

interface BackendRequest {
  id: number
  type: 'call'
  channel: string
  args?: unknown[]
  senderLabel?: string
}

interface BackendResponse {
  id: number
  ok: boolean
  result?: unknown
  error?: string
}

interface NativeResponse {
  type: 'native-response'
  requestId: number
  ok: boolean
  result?: unknown
  error?: string
}

const originalConsole = {
  log: console.log,
  info: console.info,
  warn: console.warn
}

console.log = (...args: unknown[]): void => {
  console.error(...args)
}
console.info = (...args: unknown[]): void => {
  console.error(...args)
}
console.warn = (...args: unknown[]): void => {
  console.error(...args)
}

function write(message: unknown): void {
  writeBackendWire(message)
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}

async function waitForBackend(): Promise<void> {
  const deadline = Date.now() + 10_000
  while (Date.now() < deadline) {
    if (backendHandlerCount() > 0) return
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 25))
  }
  throw new Error('本地服务未完成初始化')
}

async function main(): Promise<void> {
  const { prepareVaultSecrets } = await import('../main/index')
  await waitForBackend()
  write({ type: 'ready', handlers: backendHandlerCount() })

  const input = createInterface({
    input: process.stdin,
    crlfDelay: Infinity
  })

  input.on('line', (line) => {
    let incoming: unknown
    try {
      incoming = JSON.parse(line)
    } catch {
      console.error('Ignoring malformed local service request')
      return
    }
    if (
      incoming &&
      typeof incoming === 'object' &&
      (incoming as { type?: unknown }).type === 'native-response'
    ) {
      const response = incoming as NativeResponse
      if (typeof response.requestId === 'number') {
        resolveNativeRequest(
          response.requestId,
          response.result ?? null,
          response.ok ? undefined : response.error || '本地页面操作失败'
        )
      }
      return
    }
    let request: BackendRequest
    request = incoming as BackendRequest
    if (request.type !== 'call' || typeof request.channel !== 'string') {
      return
    }
    markChannel(request.channel)
    void (request.channel === 'vault:lock' ? Promise.resolve() : waitForWireCapacity())
      .then(() => dispatchBackendRequest(
        request.channel,
        request.args ?? [],
        typeof request.senderLabel === 'string' ? request.senderLabel : undefined
      ))
      .then((result) => {
        write({
          id: request.id,
          ok: true,
          result: result ?? null
        } satisfies BackendResponse)
      })
      .catch((error) => {
        write({
          id: request.id,
          ok: false,
          error: errorMessage(error)
        } satisfies BackendResponse)
      })
  })

  input.on('close', () => {
    originalConsole.info('Local service input closed')
    process.exit(0)
  })

  // ‘line’ 监听挂上之后本地命令通道才真正可用：主进程的 native 请求要靠它
  // 把响应交回 requestNative()。统一账号的 DPAPI 解封放在这里，顺序不能提前。
  markNativeChannelReady()
  void prepareVaultSecrets().catch((error: unknown) => {
    console.error('Failed to unseal unified accounts', error)
  })
}

void main().catch((error) => {
  console.error('Local service failed to start', error)
  process.exit(1)
})
