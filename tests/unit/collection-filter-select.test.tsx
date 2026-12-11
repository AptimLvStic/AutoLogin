// @vitest-environment jsdom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CollectionFilterSelect,
  type CollectionFilterOption
} from '../../src/renderer/src/components/CollectionFilterSelect'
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
  vi.restoreAllMocks()
})

function renderSelect(options: CollectionFilterOption[], value: string): void {
  act(() => {
    root.render(
      <I18nProvider language="zh-CN">
        <CollectionFilterSelect
          value={value}
          options={options}
          onChange={() => undefined}
          ariaLabel="分组筛选"
          searchable
        />
      </I18nProvider>
    )
  })
}

function trigger(): HTMLElement {
  const element = container.querySelector<HTMLElement>('[role="combobox"]')
  if (!element) throw new Error('combobox not found')
  return element
}

describe('CollectionFilterSelect 打开 effect', () => {
  it('打开时高亮当前值并把焦点交给搜索框', () => {
    // jsdom 的 rAF 是异步的；这里同步执行，让打开后的聚焦断言可确定。
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(0)
      return 1
    })
    renderSelect(
      [
        { value: 'all', label: '全部分组' },
        { value: 'work', label: '工作' }
      ],
      'work'
    )
    fireEvent.click(trigger())
    const active = container.querySelector(
      '.collection-filter-select__options .is-active'
    )
    expect(active?.textContent).toContain('工作')
    expect(document.activeElement).toBe(
      container.querySelector('.collection-filter-select__search input')
    )
  })

  it('父组件重渲染不会重复注册关闭监听', () => {
    renderSelect([{ value: 'all', label: '全部分组' }], 'all')
    const addSpy = vi.spyOn(document, 'addEventListener')
    fireEvent.click(trigger())
    const pointerdown = (): number =>
      addSpy.mock.calls.filter(([type]) => type === 'pointerdown').length
    expect(pointerdown()).toBe(1)

    renderSelect(
      [
        { value: 'all', label: '全部分组' },
        { value: 'work', label: '工作' }
      ],
      'all'
    )
    expect(pointerdown()).toBe(1)
    expect(container.querySelector('[role="listbox"]')).not.toBeNull()
  })
})
