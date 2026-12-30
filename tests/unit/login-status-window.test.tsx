// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountLoginStatus, LoginBatchState } from '../../src/shared/types'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn(async () => undefined) }))
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }))
import { LoginStatusWindow, useLoginStatusWindow } from '../../src/renderer/src/components/LoginStatusWindow'
import { LoginStatusRail, type RecordingRailState } from '../../src/renderer/src/components/LoginStatusRail'

class TestChannel {
  static all = new Set<TestChannel>()
  onmessage: ((event: MessageEvent) => void) | null = null
  constructor(public name: string) { TestChannel.all.add(this) }
  postMessage(data: unknown): void {
    for (const channel of TestChannel.all) {
      if (channel !== this && channel.name === this.name) channel.onmessage?.({ data } as MessageEvent)
    }
  }
  close(): void { TestChannel.all.delete(this) }
}
vi.stubGlobal('BroadcastChannel', TestChannel)
const status: AccountLoginStatus = {
  accountId: 'a', accountLabel: '测试账号', siteId: 'site', siteName: '测试站点', groupName: '工作',
  state: 'failed', message: '连接失败', consecutiveFailures: 1, manualHold: false, updatedAt: '2026-12-10T08:00:00Z'
}

afterEach(() => { TestChannel.all.clear(); invoke.mockClear() })

describe('登录状态独立窗口', () => {
  it('支持键盘切换任务页签，实时更新时保留零条的已选筛选', async () => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const draw = async (statuses: AccountLoginStatus[]) => act(async () => {
      root.render(<LoginStatusRail open drawerMode={false} statuses={statuses} batchActive={false}
        tr={(label) => label} locale="zh-CN" onOpenChange={() => undefined}
        onCopySms={async () => undefined} onRetry={async () => undefined} onClearManualHold={async () => undefined} />)
    })
    try {
      await draw([status])
      const [login, recording, sms] = Array.from(host.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
      expect([login?.tabIndex, recording?.tabIndex, sms?.tabIndex]).toEqual([0, -1, -1])
      await act(async () => { fireEvent.keyDown(login!, { key: 'ArrowRight' }) })
      expect(document.activeElement).toBe(recording)
      expect(recording?.getAttribute('aria-selected')).toBe('true')
      await act(async () => { fireEvent.keyDown(recording!, { key: 'End' }) })
      expect(document.activeElement).toBe(sms)
      expect(document.getElementById(sms!.getAttribute('aria-controls')!)?.getAttribute('aria-labelledby')).toBe(sms!.id)
      await act(async () => { fireEvent.keyDown(sms!, { key: 'Home' }) })
      expect(document.activeElement).toBe(login)
      const failed = host.querySelectorAll<HTMLButtonElement>('.login-status-rail__chip')[1]!
      await act(async () => { fireEvent.click(failed) })
      await draw([{ ...status, state: 'authenticated' }])
      expect(failed.getAttribute('aria-pressed')).toBe('true')
      expect(failed.querySelector('.n')?.textContent).toBe('0')
      expect(host.textContent).toContain('清除搜索与筛选')
      await draw([])
      expect(failed.getAttribute('aria-pressed')).toBe('true')
      expect(host.textContent).toContain('清除搜索与筛选')
    } finally {
      await act(async () => root.unmount())
      host.remove()
    }
  })

  it('同步正在录制的账号和实时状态，结束后显示空状态', async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const recording = { recording: true, recordingPaused: false, accountLabel: '录制账号', siteName: '录制站点', recordingStepCount: 1, recordingSteps: [{ id: 'step-1', type: 'fillUsername' as const, selectorLabel: '#username' }], recordingStartedAt: '2026-01-01T00:00:00Z', currentUrl: '', currentOrigin: '', originTrusted: true }
    const recordingAction = vi.fn(async () => undefined)
    function Main({ state }: { state: RecordingRailState | null }): React.JSX.Element {
      useLoginStatusWindow({ open: true, statuses: [], recordingState: state, onRecordingAction: recordingAction, batchState: null, batchActive: false, failureThreshold: 3, language: 'zh-CN', onClose: () => undefined,
        onRetry: async () => undefined, onRetryMany: async () => undefined, onCancelBatch: async () => undefined, onClearHold: async () => undefined,
        onDismiss: async () => undefined, onDismissFinished: async () => undefined, onLocate: () => undefined, accountHosts: {}, onFocusPage: async () => undefined, onConfirmComplete: async () => undefined })
      return <></>
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => { root.render(<><Main state={recording} /><LoginStatusWindow /></>) })
    const tab = [...host.querySelectorAll('button[role="tab"]')].find((item) => item.textContent?.includes('录制状态'))!
    await act(async () => { fireEvent.click(tab) })
    expect(host.textContent).toContain('录制站点')
    expect(host.textContent).toContain('录制账号')
    expect(host.textContent).toContain('1 步')
    expect(host.textContent).toContain('输入账号')
    expect(host.textContent).toContain('#username')
    await act(async () => { fireEvent.click([...host.querySelectorAll('button')].find((item) => item.textContent === '暂停')!) })
    expect(recordingAction).toHaveBeenCalledWith('pause')
    await act(async () => { root.render(<><Main state={{ ...recording, recordingPaused: true, recordingStepCount: 3, recordingPausedAt: '2026-01-01T00:00:11Z' }} /><LoginStatusWindow /></>) })
    expect(host.textContent).toContain('已暂停')
    expect(host.textContent).toContain('3 步')
    expect(host.textContent).toContain('00:11')
    await act(async () => { root.render(<><Main state={null} /><LoginStatusWindow /></>) })
    expect(host.textContent).toContain('当前没有正在进行的录制')
    await act(async () => { root.unmount() })
    host.remove()
  })

  it('同步状态并将操作发回主窗口，卸载时关闭窗口', async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const retry = vi.fn(async () => undefined)
    const retryMany = vi.fn(async () => undefined)
    const cancelBatch = vi.fn(async () => undefined)
    const focusPage = vi.fn(async () => undefined)
    const close = vi.fn()
    const copySms = vi.fn(async () => undefined)
    const retrySms = vi.fn(async () => undefined)
    const receivedAt = Date.now()
    function Main({ hasEntry = true, listening = true }: { hasEntry?: boolean; listening?: boolean }): React.JSX.Element {
      useLoginStatusWindow({ open: true, statuses: [status], batchState: null, batchActive: false, failureThreshold: 3, language: 'zh-CN', onClose: close,
        smsState: { enabled: true, listening, listenerError: listening ? undefined : 'EADDRINUSE', port: 47653, entries: hasEntry
          ? [{ id: 'example-sms', source: '示例短信来源', receivedAt, expiresAt: receivedAt + 120_000 }]
          : [] }, onCopySms: copySms, onRetrySms: retrySms,
        onRetry: retry, onRetryMany: retryMany, onCancelBatch: cancelBatch, onClearHold: async () => undefined, onDismiss: async () => undefined,
        onDismissFinished: async () => undefined, onLocate: () => undefined, accountHosts: { a: '10.10.10.8' }, onFocusPage: focusPage, onConfirmComplete: async () => undefined })
      return <></>
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => { root.render(<><Main /><LoginStatusWindow /></>) })
    expect(host.textContent).toContain('测试账号')
    const search = host.querySelector<HTMLInputElement>('input[aria-label="搜索登录记录"]')!
    await act(async () => { fireEvent.change(search, { target: { value: '10.10.10.8' } }); await new Promise((resolve) => setTimeout(resolve, 150)) })
    expect(host.textContent).toContain('测试账号')
    const openPage = [...host.querySelectorAll('button')].find((item) => item.textContent?.includes('打开页面'))!
    await act(async () => { fireEvent.click(openPage) })
    expect(focusPage).toHaveBeenCalledWith('a')
    const button = host.querySelector<HTMLButtonElement>('button[aria-label="重新自动登录"]')
    expect(button).toBeTruthy()
    await act(async () => { fireEvent.click(button!) })
    expect(retry).toHaveBeenCalledWith('a')
    const smsTab = [...host.querySelectorAll('button[role="tab"]')].find((item) => item.textContent?.startsWith('短信验证码'))!
    expect(smsTab.querySelector('.login-status-sms-count')?.textContent).toBe('1')
    await act(async () => { fireEvent.click(smsTab) })
    expect(host.textContent).toContain('示例短信来源')
    const copyButton = [...host.querySelectorAll('button')].find((item) => item.textContent === '复制验证码')!
    await act(async () => { fireEvent.click(copyButton) })
    expect(copySms).toHaveBeenCalledWith('example-sms')
    expect(host.textContent).toContain('已复制')
    await act(async () => { fireEvent.click(host.querySelector('button[aria-label="隐藏此验证码"]')!) })
    expect(host.textContent).not.toContain('示例短信来源')
    await act(async () => { fireEvent.click([...host.querySelectorAll('button')].find((item) => item.textContent === '恢复 1 条隐藏验证码')!) })
    expect(host.textContent).toContain('示例短信来源')
    await act(async () => { root.render(<><Main hasEntry={false} /><LoginStatusWindow /></>) })
    expect(host.textContent).toContain('暂无验证码。')
    expect(host.textContent).not.toContain('示例短信来源')
    await act(async () => { root.render(<><Main hasEntry={false} listening={false} /><LoginStatusWindow /></>) })
    expect(host.textContent).toContain('本机端口已被占用')
    await act(async () => { fireEvent.click([...host.querySelectorAll('button')].find((item) => item.textContent === '重试监听')!) })
    expect(retrySms).toHaveBeenCalledOnce()
    expect(host.querySelector('button[aria-label="停靠到左侧"]')).toBeNull()
    expect(host.querySelector('button[aria-label="停靠到右侧"]')).toBeNull()
    expect(invoke).toHaveBeenCalledWith('set_login_status_visible', { visible: true })
    const collapse = host.querySelector<HTMLButtonElement>('button[aria-label="收起登录状态"]')
    await act(async () => { fireEvent.click(collapse!) })
    expect(close).toHaveBeenCalledOnce()
    await act(async () => { root.unmount() })
    expect(invoke).toHaveBeenCalledWith('set_login_status_visible', { visible: false })
    host.remove()
  })

  it('同步完整批次状态，并在外置窗口发起批量重试与停止批次', async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const retryMany = vi.fn(async () => undefined)
    const cancelBatch = vi.fn(async () => undefined)
    const activeState: LoginBatchState = {
      batchId: 'batch-window',
      active: true,
      total: 3,
      pending: 2,
      success: 1,
      failed: 0,
      manual: 0,
      canceled: 0,
      startedAt: '2026-12-14T08:00:00.000Z',
      items: [
        {
          accountId: 'done',
          siteId: 'site-done',
          accountLabel: '已完成账号',
          siteName: '已完成站点',
          groupName: '工作',
          loginBrowser: 'standalone',
          status: 'success',
          message: '登录成功',
          completedAt: '2026-12-14T08:01:00.000Z'
        },
        {
          accountId: 'running',
          siteId: 'site-running',
          accountLabel: '运行账号',
          siteName: '运行站点',
          groupName: '工作',
          loginBrowser: 'standalone',
          status: 'filling',
          message: '正在填写密码',
          startedAt: '2026-12-14T08:01:10.000Z'
        },
        {
          accountId: 'queued',
          siteId: 'site-queued',
          accountLabel: '排队账号',
          siteName: '排队站点',
          groupName: '工作',
          loginBrowser: 'standalone',
          status: 'queued',
          message: '等待打开'
        }
      ]
    }
    function Main(): React.JSX.Element {
      useLoginStatusWindow({
        open: true,
        statuses: [],
        batchState: activeState,
        batchActive: true,
        failureThreshold: 3,
        language: 'zh-CN',
        onClose: () => undefined,
        onRetry: async () => undefined,
        onRetryMany: retryMany,
        onCancelBatch: cancelBatch,
        onClearHold: async () => undefined,
        onDismiss: async () => undefined,
        onDismissFinished: async () => undefined,
        onLocate: () => undefined
      })
      return <></>
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        <>
          <Main />
          <LoginStatusWindow />
        </>
      )
    })

    expect(host.textContent).toContain('正在填写密码')
    expect(host.textContent).toContain('排队第 1 位')
    expect(host.textContent).toContain('1/3')
    const stop = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('停止当前批次')
    )
    await act(async () => {
      fireEvent.click(stop as HTMLButtonElement)
    })
    expect(cancelBatch).toHaveBeenCalledTimes(1)
    expect(retryMany).not.toHaveBeenCalled()

    await act(async () => {
      root.unmount()
    })
    host.remove()
  })

  it('重试未完成通过单个批量动作传回主窗口', async () => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const retryMany = vi.fn(async () => undefined)
    const manualStatus: AccountLoginStatus = {
      ...status,
      accountId: 'manual',
      accountLabel: '人工账号',
      state: 'needs_action',
      manualHold: true,
      consecutiveFailures: 3
    }
    function Main(): React.JSX.Element {
      useLoginStatusWindow({
        open: true,
        statuses: [status, manualStatus],
        batchState: null,
        batchActive: false,
        failureThreshold: 3,
        language: 'zh-CN',
        onClose: () => undefined,
        onRetry: async () => undefined,
        onRetryMany: retryMany,
        onCancelBatch: async () => undefined,
        onClearHold: async () => undefined,
        onDismiss: async () => undefined,
        onDismissFinished: async () => undefined,
        onLocate: () => undefined
      })
      return <></>
    }
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        <>
          <Main />
          <LoginStatusWindow />
        </>
      )
    })

    const retryAll = [...host.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
      button.textContent?.includes('重试未完成（2）')
    )
    await act(async () => {
      fireEvent.click(retryAll as HTMLButtonElement)
    })
    expect(retryMany).toHaveBeenCalledTimes(1)
    expect(retryMany.mock.calls[0]?.[0]).toHaveLength(2)

    await act(async () => {
      root.unmount()
    })
    host.remove()
  })
})
