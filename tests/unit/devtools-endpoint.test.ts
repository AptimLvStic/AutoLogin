import { describe, expect, it } from 'vitest'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  devToolsWebSocketUrl,
  embeddedDevToolsPortFiles,
  isDevToolsEndpointUrl,
  isEmbeddedBrowserProduct,
  parseDevToolsActivePort,
  readDevToolsEndpoint,
  verifyEmbeddedDevToolsVersion
} from '../../src/main/devtools-endpoint'

const ENDPOINT = { port: 9222, webSocketPath: '/devtools/browser/x' }

it('从 WebView2 的 EBWebView 目录发现调试端点，并兼容旧目录', () => {
  const root = mkdtempSync(join(tmpdir(), 'autologin-webview-port-'))
  try {
    const [webviewPort, legacyPort] = embeddedDevToolsPortFiles(root)
    mkdirSync(join(root, 'EBWebView'))
    writeFileSync(legacyPort, '9223\n/devtools/browser/legacy')
    expect(readDevToolsEndpoint([webviewPort, legacyPort])?.port).toBe(9223)
    writeFileSync(webviewPort, '9222\n/devtools/browser/x')
    expect(readDevToolsEndpoint([webviewPort, legacyPort])).toEqual(ENDPOINT)
    writeFileSync(webviewPort, 'incomplete')
    expect(readDevToolsEndpoint([webviewPort, legacyPort])?.port).toBe(9223)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

describe('parseDevToolsActivePort · 端点文件解析', () => {
  it('接受端口 + 浏览器级 DevTools 路径', () => {
    expect(parseDevToolsActivePort('51234\n/devtools/browser/0a1b2c')).toEqual({
      port: 51_234,
      webSocketPath: '/devtools/browser/0a1b2c'
    })
  })

  it('兼容 CRLF 与结尾空行', () => {
    expect(parseDevToolsActivePort('9222\r\n/devtools/browser/x\r\n')).toEqual({
      port: 9222,
      webSocketPath: '/devtools/browser/x'
    })
  })

  it('拒绝缺失或非法的端口', () => {
    expect(parseDevToolsActivePort('')).toBeNull()
    expect(parseDevToolsActivePort('/devtools/browser/x')).toBeNull()
    expect(parseDevToolsActivePort('0\n/devtools/browser/x')).toBeNull()
    expect(parseDevToolsActivePort('65536\n/devtools/browser/x')).toBeNull()
    expect(parseDevToolsActivePort('12.5\n/devtools/browser/x')).toBeNull()
    expect(parseDevToolsActivePort('port\n/devtools/browser/x')).toBeNull()
  })

  it('拒绝非 DevTools 路径，避免连到同端口上的其它服务', () => {
    expect(parseDevToolsActivePort('9222\n/')).toBeNull()
    expect(parseDevToolsActivePort('9222\n/devtools/page/abc')).toBeNull()
    expect(parseDevToolsActivePort('9222\nhttp://example.com/devtools/browser/x')).toBeNull()
  })
})

describe('devToolsWebSocketUrl · 本机回环地址', () => {
  it('始终连接 127.0.0.1，而不是文件里可能出现的其它主机', () => {
    expect(
      devToolsWebSocketUrl({ port: 9222, webSocketPath: '/devtools/browser/x' })
    ).toBe('ws://127.0.0.1:9222/devtools/browser/x')
  })
})

describe('isEmbeddedBrowserProduct · 内嵌浏览器身份校验', () => {
  it('只接受 Edge 内核', () => {
    expect(isEmbeddedBrowserProduct('Edg/131.0.2903.86')).toBe(true)
    expect(isEmbeddedBrowserProduct('')).toBe(false)
    expect(isEmbeddedBrowserProduct('Chrome/131.0.0.0')).toBe(false)
    expect(isEmbeddedBrowserProduct('HeadlessEdg/131.0.0.0')).toBe(false)
  })
})

describe('isDevToolsEndpointUrl · /json/version 地址核对', () => {
  it('只接受本机、同端口、DevTools 路径的 ws 地址', () => {
    expect(isDevToolsEndpointUrl('ws://127.0.0.1:9222/devtools/browser/abc', ENDPOINT)).toBe(
      true
    )
    expect(isDevToolsEndpointUrl('ws://remote-host:9222/devtools/browser/abc', ENDPOINT)).toBe(
      false
    )
    expect(isDevToolsEndpointUrl('ws://127.0.0.1:9223/devtools/browser/abc', ENDPOINT)).toBe(
      false
    )
    expect(isDevToolsEndpointUrl('ws://127.0.0.1:9222/x', ENDPOINT)).toBe(false)
    expect(isDevToolsEndpointUrl('http://127.0.0.1:9222/devtools/browser/abc', ENDPOINT)).toBe(
      false
    )
    expect(isDevToolsEndpointUrl('not a url', ENDPOINT)).toBe(false)
    expect(isDevToolsEndpointUrl('', ENDPOINT)).toBe(false)
  })
})

describe('verifyEmbeddedDevToolsVersion · 伪造 /json/version 拒绝', () => {
  it('接受 Edge 内核 + 与 DevToolsActivePort 一致的地址', () => {
    expect(
      verifyEmbeddedDevToolsVersion(
        { Browser: 'Edg/131.0.2903.86', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/b' },
        ENDPOINT
      )
    ).toBeNull()
  })

  it('拒绝非 Edge 内核（例如本机其它 Chromium 或伪服务）', () => {
    const problem = verifyEmbeddedDevToolsVersion(
      { Browser: 'Chrome/131.0.0.0', webSocketDebuggerUrl: 'ws://127.0.0.1:9222/devtools/browser/b' },
      ENDPOINT
    )
    expect(problem).toContain('身份校验失败')
    expect(verifyEmbeddedDevToolsVersion({}, ENDPOINT)).toContain('身份校验失败')
  })

  it('拒绝端口不一致或缺失的调试地址', () => {
    expect(
      verifyEmbeddedDevToolsVersion(
        { Browser: 'Edg/131.0.2903.86', webSocketDebuggerUrl: 'ws://127.0.0.1:9223/devtools/browser/b' },
        ENDPOINT
      )
    ).toContain('地址不一致')
    expect(verifyEmbeddedDevToolsVersion({ Browser: 'Edg/131.0.2903.86' }, ENDPOINT)).toContain(
      '地址不一致'
    )
  })
})
