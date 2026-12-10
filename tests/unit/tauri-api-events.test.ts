import { describe, expect, it, vi } from 'vitest'

interface BackendEvent {
  payload: { channel: string; payload: unknown }
}
type EventHandler = (event: BackendEvent) => void

const eventState = vi.hoisted(() => ({
  listenCalls: 0,
  handlers: [] as EventHandler[],
  unlisten: vi.fn()
}))

vi.mock('@tauri-apps/api/event', () => ({
  listen: async (_name: string, handler: EventHandler) => {
    eventState.listenCalls += 1
    eventState.handlers.push(handler)
    return eventState.unlisten
  }
}))

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  isTauri: () => true
}))

import { installTauriAutologinApi } from '../../src/renderer/src/tauri-api'

interface TestEvents {
  onVaultLocked(cb: (payload: unknown) => void): () => void
  onLoginState(cb: (payload: unknown) => void): () => void
  onBrowserTabs(cb: (payload: unknown) => void): () => void
}
interface TestWindow {
  autologin?: { events: TestEvents }
}

function installAndGetEvents(): TestEvents {
  Object.defineProperty(globalThis, 'window', {
    value: {},
    configurable: true,
    writable: true
  })
  installTauriAutologinApi()
  const value = Object.getOwnPropertyDescriptor(globalThis, 'window')?.value
  const testWindow = value as TestWindow
  if (!testWindow.autologin) throw new Error('未安装 autologin API')
  return testWindow.autologin.events
}

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('tauri-api 事件订阅', () => {
  it('多个订阅共用单例 listener，全部退订后释放并可重新注册', async () => {
    const events = installAndGetEvents()
    const vault = vi.fn()
    const login = vi.fn()
    const tabs = vi.fn()
    const offVault = events.onVaultLocked(vault)
    const offLogin = events.onLoginState(login)
    const offTabs = events.onBrowserTabs(tabs)
    await flush()
    expect(eventState.listenCalls).toBe(1)

    const handler = eventState.handlers[0]
    if (!handler) throw new Error('未注册 listener')
    handler({
      payload: { channel: 'login:state', payload: { phase: 'running' } }
    })
    expect(login).toHaveBeenCalledWith({ phase: 'running' })
    expect(vault).not.toHaveBeenCalled()
    expect(tabs).not.toHaveBeenCalled()

    offVault()
    offLogin()
    expect(eventState.unlisten).not.toHaveBeenCalled()
    offTabs()
    expect(eventState.unlisten).toHaveBeenCalledTimes(1)

    events.onVaultLocked(() => {})
    await flush()
    expect(eventState.listenCalls).toBe(2)
  })
})
