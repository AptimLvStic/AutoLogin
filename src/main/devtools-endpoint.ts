/**
 * Chromium 系浏览器用 `--remote-debugging-port=0` 启动后，会把实际分配的
 * 调试端口与浏览器级 DevTools 路径写进用户数据目录的 `DevToolsActivePort`。
 * 主进程只从这份自己可控的数据目录里读取端点，不再提前占端口再交给浏览器
 * （避免 bind→释放→交付的 TOCTOU 抢占窗口）。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export const DEVTOOLS_ACTIVE_PORT_FILE = 'DevToolsActivePort'

/** WebView2 stores its browser data inside EBWebView on Windows. */
export function embeddedDevToolsPortFiles(profileDirectory: string): [string, string] {
  return [
    join(profileDirectory, 'EBWebView', DEVTOOLS_ACTIVE_PORT_FILE),
    join(profileDirectory, DEVTOOLS_ACTIVE_PORT_FILE)
  ]
}

export function readDevToolsEndpoint(portFiles: string[]): DevToolsEndpoint | null {
  for (const portFile of portFiles) {
    if (!existsSync(portFile)) continue
    try {
      const endpoint = parseDevToolsActivePort(readFileSync(portFile, 'utf8'))
      if (endpoint) return endpoint
    } catch {
      // Chromium may still be writing the file.
    }
  }
  return null
}

const DEVTOOLS_PATH_PREFIX = '/devtools/browser/'

export interface DevToolsEndpoint {
  port: number
  webSocketPath: string
}

/**
 * 解析 `DevToolsActivePort`：首行是端口，第二行是浏览器级 WebSocket 路径。
 * 文件可能被其它服务伪造或只写了一半，所以格式不合法时返回 null 由调用方重试。
 */
export function parseDevToolsActivePort(raw: string): DevToolsEndpoint | null {
  const [portLine, pathLine] = raw.split(/\r?\n/)
  const port = Number((portLine ?? '').trim())
  const webSocketPath = (pathLine ?? '').trim()
  if (!Number.isInteger(port) || port <= 0 || port > 65_535) {
    return null
  }
  if (!webSocketPath.startsWith(DEVTOOLS_PATH_PREFIX)) {
    return null
  }
  return { port, webSocketPath }
}

export function devToolsWebSocketUrl(endpoint: DevToolsEndpoint): string {
  return `ws://127.0.0.1:${endpoint.port}${endpoint.webSocketPath}`
}

/**
 * 内嵌浏览器固定是 Edge 内核（WebView2），浏览器级 `Browser.getVersion`
 * 返回的 product 必然是 `Edg/...`。端口被本机其它进程冒充时 product 对不上，
 * 调用方据此断开连接。
 */
export function isEmbeddedBrowserProduct(product: string): boolean {
  return product.startsWith('Edg/')
}

/** `/json/version` 里的 DevTools 地址必须指向本机、同一端口、DevTools 路径。 */
export function isDevToolsEndpointUrl(value: string, endpoint: DevToolsEndpoint): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'ws:' || url.hostname !== '127.0.0.1') {
    return false
  }
  if (Number(url.port) !== endpoint.port) {
    return false
  }
  return url.pathname.startsWith(DEVTOOLS_PATH_PREFIX)
}

/**
 * 校验 `/json/version` 响应：Browser 必须是 Edge 内核，且 webSocketDebuggerUrl
 * 与 DevToolsActivePort 里的端口一致。伪造的调试端点会在这里被拒。
 */
export function verifyEmbeddedDevToolsVersion(
  version: { Browser?: string; webSocketDebuggerUrl?: string },
  endpoint: DevToolsEndpoint
): string | null {
  const browser = version.Browser ?? ''
  if (!browser.includes('Edg/')) {
    return `内置浏览器调试端点身份校验失败（${browser || '未知内核'}），已拒绝连接`
  }
  if (!isDevToolsEndpointUrl(version.webSocketDebuggerUrl ?? '', endpoint)) {
    return '内置浏览器调试端点地址不一致，已拒绝连接'
  }
  return null
}
