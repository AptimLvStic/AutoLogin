import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  AccountLoginStatusStore,
  MANUAL_HOLD_THRESHOLD
} from '../../src/main/account-login-status'

const created: string[] = []

function makeDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'autologin-login-status-'))
  created.push(directory)
  return directory
}

function input(accountId = 'account-1') {
  return {
    accountId,
    accountLabel: '测试账号',
    siteId: 'site-1',
    siteName: '测试站点',
    groupName: '工作'
  }
}

afterEach(() => {
  for (const directory of created.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('AccountLoginStatusStore', () => {
  it('记录排队/登录成功，并把结果持久化到磁盘', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    store.recordRunning({ ...input(), state: 'queued' })
    expect(store.get('account-1')?.state).toBe('queued')

    store.recordOutcome({ ...input(), outcome: 'success', message: '登录成功' })
    const status = store.get('account-1')
    expect(status?.state).toBe('authenticated')
    expect(status?.consecutiveFailures).toBe(0)
    expect(status?.manualHold).toBe(false)

    const persisted = JSON.parse(
      readFileSync(join(directory, 'login-account-status.json'), 'utf8')
    ) as { accounts: Record<string, { state: string }> }
    expect(persisted.accounts['account-1']?.state).toBe('authenticated')
  })

  it('连续失败达到阈值后转人工，成功会清零并解除人工标记', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)

    for (let index = 0; index < MANUAL_HOLD_THRESHOLD - 1; index += 1) {
      store.recordOutcome({ ...input(), outcome: 'failed', message: '登录失败' })
    }
    expect(store.get('account-1')?.consecutiveFailures).toBe(2)
    expect(store.get('account-1')?.manualHold).toBe(false)

    const escalated = store.recordOutcome({
      ...input(),
      outcome: 'failed',
      message: '登录失败'
    })
    expect(escalated.manualHold).toBe(true)
    expect(escalated.state).toBe('needs_action')
    expect(escalated.consecutiveFailures).toBe(MANUAL_HOLD_THRESHOLD)
    expect(store.isHeld('account-1')).toBe(true)

    const success = store.recordOutcome({
      ...input(),
      outcome: 'success',
      message: '登录成功'
    })
    expect(success.manualHold).toBe(false)
    expect(success.consecutiveFailures).toBe(0)
    expect(success.state).toBe('authenticated')
  })

  it('需人工的结果同样累计次数，达到阈值后暂停自动重试', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    for (let index = 0; index < MANUAL_HOLD_THRESHOLD; index += 1) {
      store.recordOutcome({ ...input(), outcome: 'manual', message: '需要人工处理' })
    }
    expect(store.get('account-1')?.manualHold).toBe(true)
    expect(store.isHeld('account-1')).toBe(true)
  })

  it('clearManualHold 只解除人工标记，保留失败次数', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    for (let index = 0; index < MANUAL_HOLD_THRESHOLD; index += 1) {
      store.recordOutcome({ ...input(), outcome: 'failed', message: '登录失败' })
    }
    expect(store.isHeld('account-1')).toBe(true)

    const cleared = store.clearManualHold('account-1')
    expect(cleared?.manualHold).toBe(false)
    expect(cleared?.consecutiveFailures).toBe(MANUAL_HOLD_THRESHOLD)
    expect(store.isHeld('account-1')).toBe(false)
  })

  it('重新打开存储后仍保留人工标记，并把需人工的账号排在前面', () => {
    const directory = makeDirectory()
    const first = new AccountLoginStatusStore(directory)
    first.recordOutcome({ ...input('account-ok'), outcome: 'success', message: '登录成功' })
    for (let index = 0; index < MANUAL_HOLD_THRESHOLD; index += 1) {
      first.recordOutcome({ ...input('account-held'), outcome: 'failed', message: '登录失败' })
    }

    const reopened = new AccountLoginStatusStore(directory)
    expect(reopened.isHeld('account-held')).toBe(true)
    expect(reopened.get('account-held')?.consecutiveFailures).toBe(MANUAL_HOLD_THRESHOLD)
    expect(reopened.list()[0]?.accountId).toBe('account-held')
  })

  it('onChange 在每次写入后推送最新快照', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    const snapshots: number[] = []
    const off = store.onChange((statuses) => snapshots.push(statuses.length))
    store.recordRunning({ ...input(), state: 'opening' })
    store.recordOutcome({ ...input(), outcome: 'failed', message: '登录失败' })
    off()
    store.recordOutcome({ ...input(), outcome: 'success', message: '登录成功' })
    expect(snapshots).toEqual([1, 1])
  })
})
