// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { AutologinApi } from '../../src/shared/types'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'
import { RecordingHud } from '../../src/renderer/src/components/RecordingHud'

vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => false, invoke: vi.fn(async () => undefined) }))
vi.mock('@tauri-apps/api/event', () => ({ emit: vi.fn(async () => undefined), listen: vi.fn() }))

afterEach(() => vi.restoreAllMocks())

it('左键菜单不显示隐藏项，右键菜单可隐藏并保存设置', async () => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(window, 'matchMedia', { configurable: true, value: () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }) })
  const oldApi = window.autologin
  const update = vi.fn(async () => ({ ...DEFAULT_APP_SETTINGS, hudEnabled: false }))
  window.autologin = {
    login: { getState: async () => null, getBatchState: async () => null },
    events: { onLoginState: () => () => undefined, onLoginBatchState: () => () => undefined },
    settings: { update }
  } as unknown as AutologinApi
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await act(async () => { root.render(<RecordingHud />) })
    const bubble = container.querySelector('.recording-hud-anchor')!
    await act(async () => { fireEvent.click(bubble) })
    expect(container.querySelector('[role="menu"]')).not.toBeNull()
    expect(container.textContent).not.toContain('隐藏悬浮球')
    await act(async () => { fireEvent.contextMenu(bubble) })
    expect(container.textContent).toContain('隐藏悬浮球')
    await act(async () => { fireEvent.contextMenu(bubble) })
    expect(container.querySelector('[role="menu"]')).toBeNull()
    await act(async () => { fireEvent.contextMenu(bubble) })
    const hide = [...container.querySelectorAll('button')].find((button) => button.textContent?.includes('隐藏悬浮球'))!
    expect(hide).toBeTruthy()
    await act(async () => { fireEvent.click(hide) })
    expect(update).toHaveBeenCalledWith({ hudEnabled: false })
    expect(container.querySelector('[role="menu"]')).toBeNull()
  } finally {
    act(() => root.unmount())
    container.remove()
    window.autologin = oldApi
  }
})
