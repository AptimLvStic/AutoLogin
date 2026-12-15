// @vitest-environment jsdom

import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InfoTip } from '../../src/renderer/src/components/InfoTip'
import { I18nProvider } from '../../src/renderer/src/i18n'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

function renderTip(
  props: { setting?: string; bubbleClassName?: string } = {}
): HTMLButtonElement {
  act(() => {
    root.render(
      React.createElement(
        I18nProvider,
        {
          language: 'zh-CN',
          children: React.createElement(
            InfoTip,
            props,
            '这段说明默认收起'
          )
        }
      )
    )
  })
  const trigger = container.querySelector<HTMLButtonElement>('button')
  if (!trigger) throw new Error('未找到说明按钮')
  return trigger
}

// 气泡挂在 document.body 上（portal），不在组件容器里，查询要走 document。
function tooltip(): Element | null {
  return document.querySelector('.info-tip__bubble[role="tooltip"]')
}

describe('InfoTip', () => {
  it('waits 300ms before showing details on hover', () => {
    vi.useFakeTimers()
    const trigger = renderTip()

    act(() => {
      fireEvent.mouseEnter(trigger)
      vi.advanceTimersByTime(299)
    })
    expect(tooltip()).toBeNull()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(tooltip()?.textContent).toBe('这段说明默认收起')
  })

  it('toggles from the question mark and closes on Escape', () => {
    const trigger = renderTip()

    act(() => {
      fireEvent.click(trigger)
    })
    expect(tooltip()).not.toBeNull()

    act(() => {
      fireEvent.click(trigger)
    })
    expect(tooltip()).toBeNull()

    act(() => {
      fireEvent.click(trigger)
    })
    expect(tooltip()).not.toBeNull()

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(tooltip()).toBeNull()
  })

  it('adds an optional class to the portalled bubble', () => {
    const trigger = renderTip({
      setting: '登录地址',
      bubbleClassName: 'identity-login-url-tip'
    })

    act(() => {
      fireEvent.click(trigger)
    })

    expect(tooltip()?.classList.contains('info-tip__bubble--setting')).toBe(true)
    expect(tooltip()?.classList.contains('identity-login-url-tip')).toBe(true)
  })
})
