// @vitest-environment jsdom

import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { I18nProvider } from '../../src/renderer/src/i18n'
import { ConfirmPanel, Modal } from '../../src/renderer/src/components/Modal'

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
  document.querySelectorAll('.info-tip__bubble').forEach((element) => element.remove())
})

describe('Modal', () => {
  it('keeps autofocus on the target input across parent rerenders', () => {
    act(() => {
      root.render(
        React.createElement(
          I18nProvider,
          {
            language: 'zh-CN',
            children: React.createElement(FocusHarness)
          }
        )
      )
    })

    const input = document.querySelector<HTMLInputElement>('input[aria-label="主密码"]')
    if (!input) throw new Error('未找到主密码输入框')
    expect(document.activeElement).toBe(input)

    const valueSetter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )?.set
    for (const value of ['a', 'ab', 'abc']) {
      act(() => {
        valueSetter?.call(input, value)
        input.dispatchEvent(new Event('input', { bubbles: true }))
      })
      expect(document.activeElement).toBe(input)
    }
    expect(input.value).toBe('abc')
  })

  it('keeps a busy confirmation open for Escape and backdrop clicks', () => {
    let closeCount = 0
    act(() => {
      root.render(
        React.createElement(
          I18nProvider,
          {
            language: 'zh-CN',
            children: React.createElement(ConfirmPanel, {
              title: '处理中',
              confirmLabel: '确认',
              busy: true,
              onConfirm: () => undefined,
              onClose: () => {
                closeCount += 1
              }
            })
          }
        )
      )
    })

    const backdrop = document.querySelector<HTMLButtonElement>('.confirm-backdrop')
    if (!backdrop) throw new Error('未找到确认弹窗遮罩')
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )
      backdrop.click()
    })

    expect(closeCount).toBe(0)
  })

  it('applies the same busy close protection to standard modals', () => {
    let closeCount = 0
    act(() => {
      root.render(
        React.createElement(
          I18nProvider,
          {
            language: 'zh-CN',
            children: React.createElement(Modal, {
              title: '保存中',
              busy: true,
              onClose: () => {
                closeCount += 1
              },
              children: React.createElement('p', null, '请稍候')
            })
          }
        )
      )
    })

    const backdrop = document.querySelector<HTMLButtonElement>('.modal-backdrop')
    if (!backdrop) throw new Error('未找到弹窗遮罩')
    act(() => {
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )
      backdrop.click()
    })

    expect(closeCount).toBe(0)
  })

  it('yields Escape to an open info tip before closing the modal', () => {
    let closeCount = 0
    act(() => {
      root.render(
        React.createElement(
          I18nProvider,
          {
            language: 'zh-CN',
            children: React.createElement(Modal, {
              title: '编辑凭据',
              onClose: () => {
                closeCount += 1
              },
              children: React.createElement('p', null, '字段说明')
            })
          }
        )
      )
    })

    const tooltip = document.createElement('span')
    tooltip.className = 'info-tip__bubble'
    tooltip.setAttribute('role', 'tooltip')
    document.body.append(tooltip)

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(closeCount).toBe(0)

    tooltip.remove()
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(closeCount).toBe(1)
  })

  it('routes Escape to only the topmost nested modal', () => {
    let outerCloseCount = 0
    let innerCloseCount = 0
    const renderNested = (innerOpen: boolean): void => {
      act(() => {
        root.render(
          React.createElement(
            I18nProvider,
            {
              language: 'zh-CN',
              children: React.createElement(
                React.Fragment,
                null,
                React.createElement(Modal, {
                  title: '外层弹框',
                  onClose: () => {
                    outerCloseCount += 1
                  },
                  children: React.createElement('p', null, '外层内容')
                }),
                innerOpen
                  ? React.createElement(Modal, {
                      title: '二维码弹框',
                      onClose: () => {
                        innerCloseCount += 1
                      },
                      children: React.createElement('p', null, '内层内容')
                    })
                  : null
              )
            }
          )
        )
      })
    }

    renderNested(true)
    expect(document.querySelectorAll('[role="dialog"][aria-modal="true"]')).toHaveLength(2)

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(innerCloseCount).toBe(1)
    expect(outerCloseCount).toBe(0)

    renderNested(false)
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })
    expect(innerCloseCount).toBe(1)
    expect(outerCloseCount).toBe(1)
  })
})

function FocusHarness(): React.JSX.Element {
  const [value, setValue] = React.useState('')
  return React.createElement(
    Modal,
    {
      title: '测试弹窗',
      onClose: () => undefined,
      children: React.createElement('input', {
        'aria-label': '主密码',
        'data-autofocus': true,
        value,
        onChange: (event: React.ChangeEvent<HTMLInputElement>) =>
          setValue(event.target.value)
      })
    }
  )
}
