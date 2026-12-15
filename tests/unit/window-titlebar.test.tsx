// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { WindowTitlebar } from '../../src/renderer/src/components/WindowTitlebar'

describe('窗口标题栏', () => {
  it('双击切换最大化，按住移动才开始拖拽，按钮不触发拖动', () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const action = vi.fn()
    act(() => { root.render(<WindowTitlebar onAction={action} showControls />) })
    const titlebar = document.querySelector<HTMLElement>('.window-titlebar')!
    // 账号抽屉会锁住 #root；标题栏必须留在 inert 区域外，拖拽和双击才不会被禁用。
    host.setAttribute('inert', '')
    expect(host.contains(titlebar)).toBe(false)
    expect(titlebar.closest('[inert]')).toBeNull()
    fireEvent.doubleClick(titlebar, { button: 0, detail: 2 })
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenLastCalledWith('toggle-maximize')
    action.mockClear()
    fireEvent.mouseDown(titlebar, { button: 0, detail: 1, screenX: 100, screenY: 100 })
    fireEvent.mouseMove(titlebar, { buttons: 1, screenX: 102, screenY: 100 })
    expect(action).not.toHaveBeenCalled()
    fireEvent.mouseMove(document.body, { buttons: 1, screenX: 110, screenY: 100 })
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenCalledWith('drag')
    action.mockClear()
    const button = titlebar.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!
    fireEvent.mouseDown(button, { button: 0, detail: 2 })
    expect(action).not.toHaveBeenCalled()
    fireEvent.click(button)
    expect(action).toHaveBeenCalledWith('close')
    action.mockClear()
    const resizeEdge = titlebar.querySelector<HTMLElement>(
      '.window-titlebar__resize-edge--east'
    )!
    fireEvent.mouseDown(resizeEdge, { button: 0, detail: 1 })
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenLastCalledWith('resize-east')
    action.mockClear()
    fireEvent.doubleClick(resizeEdge, { button: 0, detail: 2 })
    expect(action).not.toHaveBeenCalled()
    action.mockClear()
    const westResizeEdge = titlebar.querySelector<HTMLElement>(
      '.window-titlebar__resize-edge--west'
    )!
    fireEvent.mouseDown(westResizeEdge, { button: 0, detail: 1 })
    expect(action).toHaveBeenCalledTimes(1)
    expect(action).toHaveBeenLastCalledWith('resize-west')
    act(() => root.unmount())
    host.remove()
  })
})
