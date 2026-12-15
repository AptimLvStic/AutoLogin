// @vitest-environment jsdom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ThemedSelect } from '../../src/renderer/src/components/ThemedSelect'

let container: HTMLDivElement
let root: Root
let triggerBox: DOMRect

const makeRect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({
    x: left,
    y: top,
    left,
    top,
    right: left + width,
    bottom: top + height,
    width,
    height,
    toJSON: () => ({})
  }) as DOMRect

const options = Array.from({ length: 11 }, (_, value) => ({
  value: String(value),
  label: `${value} 次`
}))

function renderSelect(compactMenu = false): void {
  act(() => {
    root.render(
      <ThemedSelect
        value="3"
        options={options}
        onChange={() => undefined}
        ariaLabel="自动登录失败阈值"
        compactMenu={compactMenu}
      />
    )
  })
}

function trigger(): HTMLButtonElement {
  const element = container.querySelector<HTMLButtonElement>('.themed-select__trigger')
  if (!element) throw new Error('未找到下拉触发按钮')
  return element
}

function menu(): HTMLDivElement | null {
  return document.querySelector<HTMLDivElement>('.themed-select__menu')
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 })
  triggerBox = makeRect(1163, 165, 69, 34)
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    callback(0)
    return 1
  })
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
    this: HTMLElement
  ) {
    if (this.classList.contains('themed-select__trigger')) return triggerBox
    return makeRect(0, 0, 0, 0)
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

describe('ThemedSelect', () => {
  it('紧凑菜单按触发按钮收紧宽度并右对齐，滚动菜单自身不会关闭', () => {
    renderSelect(true)
    fireEvent.click(trigger())

    const listbox = menu()
    expect(listbox).not.toBeNull()
    expect(listbox?.style.width).toBe('101px')
    expect(listbox?.style.left).toBe('1131px')

    act(() => {
      listbox?.dispatchEvent(new Event('scroll'))
    })
    expect(menu()).not.toBeNull()
  })

  it('页面滚动时重新定位菜单，触发器离开视口后关闭', () => {
    renderSelect(true)
    fireEvent.click(trigger())
    expect(menu()?.style.top).toBe('205px')

    triggerBox = makeRect(1163, 185, 69, 34)
    act(() => {
      document.body.dispatchEvent(new Event('scroll'))
    })
    expect(menu()?.style.top).toBe('225px')

    triggerBox = makeRect(1163, -80, 69, 34)
    act(() => {
      document.body.dispatchEvent(new Event('scroll'))
    })
    expect(menu()).toBeNull()
  })

  it('普通菜单保持原有最小宽度，避免长选项被裁切', () => {
    renderSelect(false)
    fireEvent.click(trigger())
    expect(menu()?.style.width).toBe('168px')
    expect(menu()?.style.left).toBe('1104px')
  })
})
