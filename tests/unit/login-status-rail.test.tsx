// @vitest-environment jsdom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AccountLoginStatus } from '../../src/shared/types'
import { LoginStatusRail } from '../../src/renderer/src/components/LoginStatusRail'

const tr = (zhCN: string): string => zhCN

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
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function renderRail(
  statuses: AccountLoginStatus[],
  handlers: { retry?: (id: string) => Promise<void>; clear?: (id: string) => Promise<void> } = {},
  batchActive = false
): void {
  act(() => {
    root.render(
      <LoginStatusRail
        statuses={statuses}
        batchActive={batchActive}
        tr={tr}
        onRetry={handlers.retry ?? (async () => undefined)}
        onClearManualHold={handlers.clear ?? (async () => undefined)}
      />
    )
  })
}

describe('LoginStatusRail', () => {
  it('按状态展示账号：已登录、填充中、连续失败次数与需人工', () => {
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
    expect(text).toContain('填充中')
    expect(text).toContain('正在填写账号密码')
    expect(text).toContain('连续失败 2/3，再失败 1 次转人工')
    expect(text).toContain('需人工')
    expect(text).toContain('已转人工处理')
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

    const buttons = [...container.querySelectorAll('button')]
    const retryButton = buttons.find((button) => button.textContent?.includes('重试'))
    const handledButton = buttons.find((button) => button.textContent?.includes('已处理'))
    expect(retryButton?.disabled).toBe(true)
    expect(retryButton?.getAttribute('title')).toBe('重新自动登录')

    if (handledButton) fireEvent.click(handledButton)
    expect(clear).toHaveBeenCalledWith('a1')
    expect(retry).not.toHaveBeenCalled()
  })

  it('没有记录时显示空态说明', () => {
    renderRail([])
    expect(container.textContent).toContain('还没有登录记录')
  })
})
