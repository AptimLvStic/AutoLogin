// @vitest-environment jsdom

import React, { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountLoginStatus } from '../../src/shared/types'
import { LoginStatusRail, LoginStatusToolbarButton } from '../../src/renderer/src/components/LoginStatusRail'

// Node 26 在全局对象上预置了实验性的 `localStorage` getter：未提供
// `--localstorage-file` 时它会返回 undefined。Vitest 4 的 jsdom 环境只把固定
// 白名单内的键从 jsdom window 搬到 global（vitest/dist 的 getWindowKeys 对
// 已存在于 global 的键只放行白名单项），`localStorage` 不在名单内，于是被
// Node 的 getter 遮蔽，组件与测试读到的 `window.localStorage` 都是 undefined。
// 文件级 jsdom docblock 本身已生效，这里补一个内存版 Storage 还原浏览器语义。
function createMemoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => {
      values.clear()
    },
    getItem: (key: string) => (values.has(key) ? values.get(key)! : null),
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => {
      values.delete(key)
    },
    setItem: (key: string, value: string) => {
      values.set(String(key), String(value))
    }
  }
}

if (!window.localStorage) {
  Object.defineProperty(window, 'localStorage', {
    configurable: true,
    value: createMemoryStorage()
  })
}

const tr = (zhCN: string): string => zhCN

interface SaveTextPayload {
  content: string
  fileName?: string
  extension?: string
}

function status(overrides: Partial<AccountLoginStatus> & { accountId: string }): AccountLoginStatus {
  return {
    accountLabel: '测试账号',
    siteId: 'site-1',
    siteName: '测试站点',
    groupName: '工作',
    state: 'failed',
    message: '',
    consecutiveFailures: 0,
    manualHold: false,
    updatedAt: '2026-12-10T08:00:00.000Z',
    ...overrides
  }
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  window.localStorage.clear()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  // 前置失败时 root/container 可能尚未创建，清理必须容错，避免二次抛错吞掉原始失败。
  act(() => root?.unmount())
  container?.remove()
  Reflect.deleteProperty(window, 'autologin')
})

interface RailHandlers {
  retry?: (id: string) => Promise<void>
  clear?: (id: string) => Promise<void>
  dismiss?: (id: string) => Promise<void>
  dismissFinished?: () => Promise<void>
  locate?: (id: string) => void
  openChange?: (open: boolean) => void
}

function renderRail(
  statuses: AccountLoginStatus[],
  handlers: RailHandlers = {},
  batchActive = false
): void {
  act(() => {
    root.render(
      <LoginStatusRail
        open
        drawerMode={false}
        statuses={statuses}
        batchActive={batchActive}
        tr={tr}
        locale="zh-CN"
        onOpenChange={handlers.openChange ?? (() => undefined)}
        onRetry={handlers.retry ?? (async () => undefined)}
        onClearManualHold={handlers.clear ?? (async () => undefined)}
        onDismissStatus={handlers.dismiss}
        onDismissFinished={handlers.dismissFinished}
        onLocate={handlers.locate}
      />
    )
  })
}

function resetRoot(): void {
  // 模拟重新挂载时换一个干净的容器，避免复用已 unmount 的 root。
  act(() => root.unmount())
  container.remove()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
}

function rows(): HTMLLIElement[] {
  return [...container.querySelectorAll<HTMLLIElement>('.login-status-rail__row')]
}

function buttonByLabel(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.getAttribute('aria-label') === label ||
      button.getAttribute('title') === label
  )
}

describe('LoginStatusRail', () => {
  it('按状态展示账号：已登录、进行中、连续失败次数与需人工', () => {
    // 宽松密度才展开「连续失败 N/3」这一行，标准密度只保留原因。
    window.localStorage.setItem('autologin.login-status-rail.density', 'comfy')
    renderRail([
      status({ accountId: 'a1', accountLabel: '甲账号', state: 'authenticated' }),
      status({ accountId: 'a2', accountLabel: '乙账号', state: 'filling', message: '正在填写账号密码' }),
      status({ accountId: 'a3', accountLabel: '丙账号', consecutiveFailures: 2 }),
      status({
        accountId: 'a4',
        accountLabel: '丁账号',
        state: 'needs_action',
        consecutiveFailures: 3,
        manualHold: true,
        message: '连续 3 次登录失败，已转人工处理'
      })
    ])

    const text = container.textContent ?? ''
    expect(text).toContain('甲账号')
    expect(text).toContain('已登录')
    expect(text).toContain('进行中')
    expect(text).toContain('正在填写账号密码')
    expect(text).toContain('连续失败 2/3，再失败 1 次转人工')
    expect(text).toContain('需人工')
    expect(text).toContain('已转人工处理')
    expect(text).toContain('重试未完成（2）')
    expect(rows()).toHaveLength(4)
  })

  it('人工账号提供重试与已处理操作，并禁用批量进行中的重试', () => {
    const retry = vi.fn(async () => undefined)
    const clear = vi.fn(async () => undefined)
    renderRail(
      [
        status({
          accountId: 'a1',
          state: 'needs_action',
          manualHold: true,
          consecutiveFailures: 3
        })
      ],
      { retry, clear },
      true
    )

    const retryButton = buttonByLabel('重新自动登录')
    const handledButton = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.includes('已处理')
    )
    expect(retryButton?.disabled).toBe(true)
    expect(handledButton).toBeTruthy()

    if (handledButton) fireEvent.click(handledButton)
    expect(clear).toHaveBeenCalledWith('a1')
    expect(retry).not.toHaveBeenCalled()
  })

  it('没有记录时显示空态说明', () => {
    renderRail([])
    expect(container.textContent).toContain('还没有登录记录')
  })

  it('搜索按站点/账号/分组/原因过滤，并在 120ms 防抖后生效', async () => {
    renderRail([
      status({ accountId: 'a1', accountLabel: '甲账号', siteName: '工单系统' }),
      status({ accountId: 'a2', accountLabel: '乙账号', siteName: '邮件系统' })
    ])

    const input = container.querySelector<HTMLInputElement>('.login-status-rail__search input')
    expect(input).toBeTruthy()
    fireEvent.change(input as HTMLInputElement, { target: { value: '邮件' } })
    expect(rows()).toHaveLength(2)

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 180))
    })
    expect(rows()).toHaveLength(1)
    expect(rows()[0]?.textContent).toContain('乙账号')
  })

  it('状态筛选只显示选中状态并带计数', () => {
    renderRail([
      status({ accountId: 'a1', state: 'authenticated' }),
      status({ accountId: 'a2', state: 'failed' }),
      status({ accountId: 'a3', state: 'failed' })
    ])

    const chips = [...container.querySelectorAll<HTMLButtonElement>('.login-status-rail__chip')]
    const failedChip = chips.find((chip) => chip.textContent?.includes('失败'))
    expect(failedChip?.textContent).toContain('2')

    fireEvent.click(failedChip as HTMLButtonElement)
    expect(rows()).toHaveLength(2)
    expect(rows().every((row) => row.dataset.state === 'failed')).toBe(true)
  })

  it('分页支持 10/20/50，并记住每页条数', () => {
    window.localStorage.setItem('autologin.login-status-rail.page-size', '10')
    renderRail(
      Array.from({ length: 15 }, (_, index) =>
        status({ accountId: `a${index}`, accountLabel: `账号 ${index}` })
      )
    )

    expect(rows()).toHaveLength(10)
    expect(container.querySelector('.login-status-rail__pager-ind')?.textContent).toContain('1 / 2')

    fireEvent.click(container.querySelector('[aria-label="下一页"]') as HTMLButtonElement)
    expect(rows()).toHaveLength(5)
    expect(container.querySelector('.login-status-rail__pager-ind')?.textContent).toContain('2 / 2')
  })

  it('行密度按 标准 → 宽松 → 紧凑 循环', () => {
    renderRail([status({ accountId: 'a1', accountLabel: '甲账号' })])
    const densityButton = buttonByLabel('行密度：标准')
    expect(densityButton).toBeTruthy()

    fireEvent.click(densityButton as HTMLButtonElement)
    expect(rows()[0]?.className).toContain('login-status-rail__row--comfy')

    fireEvent.click(buttonByLabel('行密度：宽松') as HTMLButtonElement)
    expect(rows()[0]?.className).toContain('login-status-rail__row--compact')
  })

  it('重试未完成会依次重试需人工与失败账号', async () => {
    const retry = vi.fn(async () => undefined)
    renderRail(
      [
        status({ accountId: 'a1', state: 'failed' }),
        status({ accountId: 'a2', state: 'needs_action', manualHold: true }),
        status({ accountId: 'a3', state: 'authenticated' })
      ],
      { retry }
    )

    const retryAll = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
      (button) => button.textContent?.includes('重试未完成（2）')
    )
    await act(async () => {
      fireEvent.click(retryAll as HTMLButtonElement)
    })
    expect(retry).toHaveBeenCalledTimes(2)
    expect(retry).toHaveBeenCalledWith('a2')
    expect(retry).toHaveBeenCalledWith('a1')
  })

  it('导出 CSV 走 saveText 桥并包含表头与记录', async () => {
    const saveText = vi.fn(async (_payload: SaveTextPayload) => ({ canceled: false }))
    Object.assign(window, { autologin: { data: { saveText } } })
    renderRail([status({ accountId: 'a1', accountLabel: '甲账号', siteName: '工单系统' })])

    await act(async () => {
      fireEvent.click(buttonByLabel('导出结果') as HTMLButtonElement)
    })
    expect(saveText).toHaveBeenCalledTimes(1)
    const payload = saveText.mock.calls[0]?.[0]
    if (!payload) throw new Error('saveText 未被调用')
    expect(payload.extension).toBe('csv')
    expect(payload.content).toContain('站点')
    expect(payload.content).toContain('工单系统')
  })

  it('当前页之外的账号更新时浮出提示，点击回到第 1 页', () => {
    window.localStorage.setItem('autologin.login-status-rail.page-size', '10')
    const base = Array.from({ length: 21 }, (_, index) =>
      status({
        accountId: `a${index}`,
        accountLabel: `账号 ${String(index).padStart(2, '0')}`,
        state: 'authenticated',
        updatedAt: '2026-12-10T08:00:00.000Z'
      })
    )
    renderRail(base)

    // 组件按 localeCompare 排序，不能假设插入顺序即页码顺序：按当前可见行取样。
    const visibleIds = new Set(rows().map((row) => row.dataset.accountId))
    const target = base.find((item) => !visibleIds.has(item.accountId))
    expect(target).toBeTruthy()

    const changed = base.map((item) =>
      item.accountId === target?.accountId
        ? { ...item, updatedAt: '2026-12-11T09:00:00.000Z' }
        : item
    )
    act(() => {
      root.render(
        <LoginStatusRail
          open
          drawerMode={false}
          statuses={changed}
          batchActive={false}
          tr={tr}
          locale="zh-CN"
          onOpenChange={() => undefined}
          onRetry={async () => undefined}
          onClearManualHold={async () => undefined}
        />
      )
    })

    const jump = container.querySelector<HTMLButtonElement>('.login-status-rail__jump')
    expect(jump?.textContent).toContain('1 条更新 · 第 1 页')
    fireEvent.click(jump as HTMLButtonElement)
    expect(container.querySelector('.login-status-rail__jump')).toBeNull()
  })

  it('展开态/每页条数/密度按约定的 localStorage 键记忆', () => {
    renderRail([status({ accountId: 'a1' })])

    expect(window.localStorage.getItem('autologin.login-status-rail.open')).toBe('1')
    expect(window.localStorage.getItem('autologin.login-status-rail.page-size')).toBe('20')
    expect(window.localStorage.getItem('autologin.login-status-rail.density')).toBe('normal')

    resetRoot()
    act(() => {
      root.render(
        <LoginStatusRail
          open={false}
          drawerMode={false}
          statuses={[status({ accountId: 'a1' })]}
          batchActive={false}
          tr={tr}
          locale="zh-CN"
          onOpenChange={() => undefined}
          onRetry={async () => undefined}
          onClearManualHold={async () => undefined}
        />
      )
    })
    // 行内模式收起时保留 aside 供过渡动画使用，但外壳不再展开、面板对辅助技术隐藏。
    const shell = container.querySelector('.login-status-rail-shell')
    expect(shell?.classList.contains('is-open')).toBe(false)
    expect(container.querySelector('.login-status-rail')?.getAttribute('aria-hidden')).toBe('true')
    expect(window.localStorage.getItem('autologin.login-status-rail.open')).toBe('0')
  })

  it('搜索无命中时展示可一键清除的空态', async () => {
    renderRail([status({ accountId: 'a1', accountLabel: '甲账号' })])

    const input = container.querySelector<HTMLInputElement>('.login-status-rail__search input')
    fireEvent.change(input as HTMLInputElement, { target: { value: '不存在' } })
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 180))
    })

    const text = container.textContent ?? ''
    expect(text).toContain('没有包含「不存在」的记录')
    const clear = [...container.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('清除搜索与筛选')
    )
    expect(clear).toBeTruthy()
    fireEvent.click(clear as HTMLButtonElement)
    expect(rows()).toHaveLength(1)
  })

  it('头部清理按钮汇总已结束记录，并在汇总为 0 时禁用', async () => {
    const dismissFinished = vi.fn(async () => undefined)
    renderRail(
      [
        status({ accountId: 'a1', state: 'authenticated' }),
        status({ accountId: 'a2', state: 'failed' }),
        status({ accountId: 'a3', state: 'filling' })
      ],
      { dismissFinished }
    )

    const clear = buttonByLabel('清理已结束的记录')
    expect(clear?.disabled).toBe(false)
    await act(async () => {
      fireEvent.click(clear as HTMLButtonElement)
    })
    expect(dismissFinished).toHaveBeenCalledTimes(1)
  })

  it('只给已结束的记录提供移除按钮，进行中的记录不能移除', async () => {
    const dismiss = vi.fn(async () => undefined)
    renderRail(
      [
        status({ accountId: 'a1', state: 'authenticated' }),
        status({ accountId: 'a2', state: 'failed' }),
        status({ accountId: 'a3', state: 'filling' })
      ],
      { dismiss }
    )

    expect(container.querySelectorAll('[aria-label="移除这条登录状态记录"]')).toHaveLength(2)
    const runningRow = rows().find((row) => row.dataset.accountId === 'a3')
    expect(runningRow?.querySelector('.login-status-rail__dismiss')).toBeNull()

    const failedRow = rows().find((row) => row.dataset.accountId === 'a2')
    await act(async () => {
      fireEvent.click(failedRow?.querySelector('.login-status-rail__dismiss') as HTMLButtonElement)
    })
    expect(dismiss).toHaveBeenCalledWith('a2')
    expect(dismiss).toHaveBeenCalledTimes(1)
  })

  it('未提供清理回调时不渲染移除按钮，清理按钮保持禁用', () => {
    renderRail([status({ accountId: 'a1', state: 'failed' })])
    expect(container.querySelector('.login-status-rail__dismiss')).toBeNull()
    expect(buttonByLabel('清理已结束的记录')?.disabled).toBe(true)
  })
})

describe('LoginStatusToolbarButton', () => {
  function renderButton(
    props: Partial<ComponentProps<typeof LoginStatusToolbarButton>> = {}
  ): void {
    act(() => {
      root.render(
        <LoginStatusToolbarButton
          open={false}
          pending={0}
          label="登录状态"
          title="登录状态（Ctrl+J）"
          onToggle={() => undefined}
          {...props}
        />
      )
    })
  }

  it('角标显示待处理数、0 时隐藏、超过 99 显示 99+，并带 aria 关联', () => {
    renderButton({ pending: 3 })
    const button = container.querySelector<HTMLButtonElement>('.library-header__status')
    expect(button?.getAttribute('aria-expanded')).toBe('false')
    expect(button?.getAttribute('aria-controls')).toBe('login-status-rail')
    expect(button?.getAttribute('aria-keyshortcuts')).toBe('Control+J')
    expect(button?.getAttribute('aria-label')).toBe('登录状态')
    expect(button?.querySelector('.library-header__status-badge')?.textContent).toBe('3')

    renderButton({ pending: 0 })
    expect(container.querySelector('.library-header__status-badge')).toBeNull()

    renderButton({ pending: 128 })
    expect(container.querySelector('.library-header__status-badge')?.textContent).toBe('99+')
  })

  it('展开态加上 is-expanded 并在点击时回调 onToggle', () => {
    const onToggle = vi.fn()
    renderButton({ open: true, onToggle })
    const button = container.querySelector<HTMLButtonElement>('.library-header__status')
    expect(button?.className).toContain('is-expanded')
    expect(button?.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(button as HTMLButtonElement)
    expect(onToggle).toHaveBeenCalledTimes(1)
  })
})
