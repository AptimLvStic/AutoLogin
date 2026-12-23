import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { CdpClient } from '../../src/main/cdp-client'
import { EmbeddedBrowserController } from '../../src/main/embedded-browser'
import { requestNative } from '../../src/tauri/backend-runtime'

vi.mock('../../src/tauri/backend-runtime', () => ({ requestNative: vi.fn() }))

it('retains the startup address and follows redirect and reload on the original WebView2 target', async () => {
  const profileDirectory = mkdtempSync(join(tmpdir(), 'autologin-navigation-'))
  const debuggerUrl = 'ws://127.0.0.1:19232/devtools/browser/test'
  const startUrl = 'http://127.0.0.1:19233/start'
  const finalUrl = 'http://127.0.0.1:19233/final'
  const label = 'embedded-test'
  let emit: Parameters<typeof CdpClient.connect>[1] = () => undefined
  let document = { url: 'about:blank', title: '', readyState: 'complete' }
  let contextId = 0
  const contextCreated = () => emit('Runtime.executionContextCreated', {
    context: { id: ++contextId, name: 'autologin-agent', auxData: { frameId: 'main' } }
  }, 'session')
  const send = vi.fn(async (method: string) => {
    switch (method) {
      case 'Browser.getVersion':
        return { product: 'Edg/test' }
      case 'Target.getTargets':
        return { targetInfos: [{ targetId: 'native', type: 'page', url: 'about:blank' }] }
      case 'Target.attachToTarget':
        return { sessionId: 'session' }
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'main', url: document.url } } }
      case 'Runtime.enable':
        contextCreated()
        return {}
      case 'Runtime.evaluate':
        return { result: { value: document } }
      default:
        return {}
    }
  })
  const controller = new EmbeddedBrowserController()
  try {
    writeFileSync(join(profileDirectory, 'DevToolsActivePort'), '19232\n/devtools/browser/test')
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({
      Browser: 'Edg/test',
      webSocketDebuggerUrl: debuggerUrl
    })))
    vi.spyOn(CdpClient, 'connect').mockImplementation(async (_url, onEvent) => {
      emit = onEvent
      return { send, close: vi.fn() } as unknown as CdpClient
    })
    vi.mocked(requestNative)
      .mockResolvedValue(undefined)
      .mockResolvedValueOnce({ label, profileDirectory })

    await expect(controller.openUrl(startUrl)).resolves.toMatchObject({
      url: startUrl, pageUrl: startUrl, isLoading: true
    })
    expect(send).toHaveBeenCalledWith('Target.attachToTarget', { targetId: 'native', flatten: true })
    expect(send.mock.calls.some(([method]) => method === 'Target.createTarget')).toBe(false)

    const loadDocument = (title: string) => {
      document = { url: finalUrl, title, readyState: 'complete' }
      emit('Page.frameNavigated', { frame: { id: 'main', url: finalUrl } }, 'session')
      contextCreated()
      emit('Page.loadEventFired', {}, 'session')
    }
    loadDocument('重定向后的模拟页面')
    await vi.waitFor(() => expect(controller.list()[0]).toMatchObject({
      url: finalUrl, pageTitle: '重定向后的模拟页面', isLoading: false
    }))

    vi.mocked(requestNative).mockImplementationOnce(async () => {
      loadDocument('刷新的模拟页面')
      await Promise.resolve()
      return undefined
    })
    await controller.reload(label)
    expect(requestNative).toHaveBeenLastCalledWith(
      'embedded-browser-control', { label, action: 'reload' }, 15_000
    )
    await vi.waitFor(() => expect(controller.list()[0]).toMatchObject({
      url: finalUrl, pageTitle: '刷新的模拟页面', isLoading: false
    }))
  } finally {
    controller.closeAll()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    rmSync(profileDirectory, { recursive: true, force: true })
  }
})
