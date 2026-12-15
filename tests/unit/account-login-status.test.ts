import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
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

function statusFile(directory: string): string {
  return join(directory, 'login-account-status.json')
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

  it('使用本次设置中的失败阈值，包含 0 和上限 10', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)

    const firstFailure = store.recordOutcome(
      { ...input(), outcome: 'failed', message: '登录失败' },
      0
    )
    expect(firstFailure.consecutiveFailures).toBe(1)
    expect(firstFailure.manualHold).toBe(true)

    store.recordOutcome({ ...input(), outcome: 'success', message: '登录成功' })
    for (let index = 0; index < 9; index += 1) {
      const status = store.recordOutcome(
        { ...input(), outcome: 'failed', message: '登录失败' },
        10
      )
      expect(status.manualHold).toBe(false)
    }
    const tenthFailure = store.recordOutcome(
      { ...input(), outcome: 'failed', message: '登录失败' },
      10
    )
    expect(tenthFailure.consecutiveFailures).toBe(10)
    expect(tenthFailure.manualHold).toBe(true)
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

  it('clearManualHold 解除人工标记并迁到 idle，保留失败次数', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    for (let index = 0; index < MANUAL_HOLD_THRESHOLD; index += 1) {
      store.recordOutcome({ ...input(), outcome: 'failed', message: '登录失败' })
    }
    expect(store.isHeld('account-1')).toBe(true)
    expect(store.get('account-1')?.state).toBe('needs_action')

    const cleared = store.clearManualHold('account-1')
    expect(cleared?.manualHold).toBe(false)
    expect(cleared?.state).toBe('idle')
    expect(cleared?.consecutiveFailures).toBe(MANUAL_HOLD_THRESHOLD)
    expect(cleared?.message).toBe('人工已处理，可重新自动登录')
    expect(store.isHeld('account-1')).toBe(false)

    const reopened = new AccountLoginStatusStore(directory)
    expect(reopened.get('account-1')).toMatchObject({
      state: 'idle',
      manualHold: false,
      consecutiveFailures: MANUAL_HOLD_THRESHOLD,
      message: '人工已处理，可重新自动登录'
    })
  })

  it('load 校验状态枚举与失败次数边界，并恢复上次遗留的运行态', () => {
    const directory = makeDirectory()
    const older = '2026-12-14T01:00:00.000Z'
    writeFileSync(
      statusFile(directory),
      JSON.stringify({
        version: 1,
        accounts: {
          queued: {
            ...input('queued'),
            state: 'queued',
            message: '等待打开',
            consecutiveFailures: 2,
            manualHold: false,
            updatedAt: older,
            batchId: 'batch-old'
          },
          opening: {
            ...input('opening'),
            state: 'opening',
            message: '正在打开',
            consecutiveFailures: 0,
            manualHold: false,
            updatedAt: older,
            batchId: 'batch-old'
          },
          held: {
            ...input('held'),
            state: 'filling',
            message: '正在填充',
            consecutiveFailures: 3,
            manualHold: true,
            updatedAt: older,
            batchId: 'batch-old'
          },
          submitting: {
            ...input('submitting'),
            state: 'submitting',
            message: '正在提交',
            consecutiveFailures: 1,
            manualHold: false,
            updatedAt: older,
            batchId: 'batch-old'
          },
          canceled: {
            ...input('canceled'),
            state: 'canceled',
            message: '已手动中断',
            consecutiveFailures: 0,
            manualHold: false,
            updatedAt: older,
            batchId: 'batch-old'
          },
          invalidState: {
            ...input('invalidState'),
            state: 'mystery',
            message: '未知状态',
            consecutiveFailures: 0,
            manualHold: false,
            updatedAt: older
          },
          negativeFailures: {
            ...input('negativeFailures'),
            state: 'failed',
            message: '失败',
            consecutiveFailures: -1,
            manualHold: false,
            updatedAt: older
          },
          fractionalFailures: {
            ...input('fractionalFailures'),
            state: 'failed',
            message: '失败',
            consecutiveFailures: 1.5,
            manualHold: false,
            updatedAt: older
          }
        }
      }),
      'utf8'
    )

    const store = new AccountLoginStatusStore(directory)
    for (const accountId of ['queued', 'opening', 'submitting']) {
      expect(store.get(accountId)).toMatchObject({
        state: 'failed',
        message: '上次运行已中断，请重新尝试',
        manualHold: false,
        updatedAt: older,
        batchId: 'batch-old'
      })
    }
    expect(store.get('queued')?.consecutiveFailures).toBe(2)
    expect(store.get('opening')?.consecutiveFailures).toBe(0)
    expect(store.get('submitting')?.consecutiveFailures).toBe(1)
    expect(store.get('held')).toMatchObject({
      state: 'needs_action',
      message: '上次运行已中断，请重新尝试',
      consecutiveFailures: 3,
      manualHold: true,
      updatedAt: older,
      batchId: 'batch-old'
    })
    expect(store.get('canceled')).toMatchObject({
      state: 'canceled',
      message: '已手动中断'
    })
    expect(store.get('invalidState')).toBeNull()
    expect(store.get('negativeFailures')).toBeNull()
    expect(store.get('fractionalFailures')).toBeNull()

    const persisted = JSON.parse(readFileSync(statusFile(directory), 'utf8')) as {
      accounts: Record<string, { state: string; message: string }>
    }
    expect(persisted.accounts.queued).toMatchObject({
      state: 'failed',
      message: '上次运行已中断，请重新尝试'
    })
    expect(persisted.accounts.held).toMatchObject({
      state: 'needs_action',
      message: '上次运行已中断，请重新尝试'
    })
    expect(persisted.accounts.invalidState).toBeUndefined()

    const reopened = new AccountLoginStatusStore(directory)
    expect(reopened.get('queued')).toMatchObject({
      state: 'failed',
      message: '上次运行已中断，请重新尝试'
    })
    expect(reopened.get('held')).toMatchObject({
      state: 'needs_action',
      manualHold: true
    })
  })

  it('recoverInterrupted 收敛内存中的非终态、落盘并通知', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    store.recordOutcome({ ...input('failed'), outcome: 'failed', message: '登录失败' })
    store.recordRunning({ ...input('failed'), state: 'queued', batchId: 'batch-1' })
    const beforeFailed = store.get('failed')

    store.recordOutcome(
      { ...input('held'), outcome: 'failed', message: '登录失败' },
      1
    )
    store.recordRunning({ ...input('held'), state: 'filling', batchId: 'batch-1' })
    const beforeHeld = store.get('held')

    store.recordOutcome({ ...input('ok'), outcome: 'success', message: '登录成功' })
    const notifications: number[] = []
    store.onChange((statuses) => notifications.push(statuses.length))

    expect(store.recoverInterrupted('  批次已结束  ')).toBe(2)
    expect(store.get('failed')).toMatchObject({
      state: 'failed',
      message: '批次已结束',
      consecutiveFailures: beforeFailed?.consecutiveFailures,
      manualHold: false,
      updatedAt: beforeFailed?.updatedAt,
      batchId: 'batch-1'
    })
    expect(store.get('held')).toMatchObject({
      state: 'needs_action',
      message: '批次已结束',
      consecutiveFailures: beforeHeld?.consecutiveFailures,
      manualHold: true,
      updatedAt: beforeHeld?.updatedAt
    })
    expect(store.get('ok')?.state).toBe('authenticated')
    expect(notifications).toEqual([3])

    expect(store.recoverInterrupted()).toBe(0)
    expect(notifications).toEqual([3])
    const reopened = new AccountLoginStatusStore(directory)
    expect(reopened.get('failed')?.state).toBe('failed')
    expect(reopened.get('held')?.state).toBe('needs_action')
  })

  it('recordInterrupted 和 recordCanceled 不增加失败次数，人工账号保持 needs_action', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    store.recordOutcome({ ...input('normal'), outcome: 'failed', message: '失败' })
    store.recordOutcome({ ...input('normal'), outcome: 'failed', message: '失败' })

    const interrupted = store.recordInterrupted(
      { ...input('normal'), batchId: 'batch-2' },
      '运行已中断'
    )
    expect(interrupted).toMatchObject({
      state: 'failed',
      message: '运行已中断',
      consecutiveFailures: 2,
      manualHold: false,
      batchId: 'batch-2'
    })

    const canceled = store.recordCanceled({ ...input('normal') }, '   ')
    expect(canceled).toMatchObject({
      state: 'canceled',
      message: '已手动中断',
      consecutiveFailures: 2,
      manualHold: false
    })

    store.recordOutcome(
      { ...input('held'), outcome: 'failed', message: '失败' },
      1
    )
    expect(store.recordInterrupted(input('held'))).toMatchObject({
      state: 'needs_action',
      message: '上次运行已中断，请重新尝试',
      consecutiveFailures: 1,
      manualHold: true
    })
    expect(store.recordCanceled(input('held'))).toMatchObject({
      state: 'needs_action',
      message: '已手动中断',
      consecutiveFailures: 1,
      manualHold: true
    })

    const fresh = store.recordCanceled(input('fresh'))
    expect(fresh).toMatchObject({
      state: 'canceled',
      message: '已手动中断',
      consecutiveFailures: 0,
      manualHold: false
    })
  })

  it('recordNeedsAction 保留连续失败次数和人工标记，只把状态写为需人工', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    store.recordOutcome({ ...input('normal'), outcome: 'failed', message: '失败' })
    store.recordOutcome({ ...input('normal'), outcome: 'failed', message: '失败' })

    const normal = store.recordNeedsAction(
      { ...input('normal'), batchId: 'batch-manual-browser' },
      '已在默认浏览器中打开，请手动登录'
    )
    expect(normal).toMatchObject({
      state: 'needs_action',
      message: '已在默认浏览器中打开，请手动登录',
      consecutiveFailures: 2,
      manualHold: false,
      batchId: 'batch-manual-browser'
    })

    store.recordOutcome(
      { ...input('held'), outcome: 'failed', message: '失败' },
      1
    )
    const held = store.recordNeedsAction(input('held'), '   ')
    expect(held).toMatchObject({
      state: 'needs_action',
      message: '需要人工处理',
      consecutiveFailures: 1,
      manualHold: true
    })

    const reopened = new AccountLoginStatusStore(directory)
    expect(reopened.get('normal')).toMatchObject({
      state: 'needs_action',
      consecutiveFailures: 2,
      manualHold: false
    })
    expect(reopened.get('held')).toMatchObject({
      state: 'needs_action',
      consecutiveFailures: 1,
      manualHold: true
    })
  })

  it('withoutNotifications 静默更新并落盘，结束后恢复通知', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    const notifications = vi.fn()
    store.onChange(notifications)

    const silent = store.withoutNotifications(() => {
      store.recordRunning({ ...input('silent'), state: 'opening', batchId: 'batch-1' })
      return store.recordCanceled(
        { ...input('silent'), batchId: 'batch-1' },
        '软件已关闭或锁定，登录已中断'
      )
    })

    expect(silent).toMatchObject({
      state: 'canceled',
      message: '软件已关闭或锁定，登录已中断'
    })
    expect(notifications).not.toHaveBeenCalled()
    expect(new AccountLoginStatusStore(directory).get('silent')).toMatchObject({
      state: 'canceled',
      message: '软件已关闭或锁定，登录已中断'
    })

    store.recordRunning({ ...input('visible'), state: 'queued' })
    expect(notifications).toHaveBeenCalledTimes(1)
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

  it('dismiss 只移除指定记录并落盘，其他记录不受影响', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    store.recordOutcome({ ...input('account-ok'), outcome: 'success', message: '登录成功' })
    store.recordOutcome({ ...input('account-failed'), outcome: 'failed', message: '登录失败' })

    const remaining = store.dismiss('account-ok')
    expect(remaining.map((item) => item.accountId)).toEqual(['account-failed'])
    expect(store.get('account-ok')).toBeNull()

    const persisted = JSON.parse(
      readFileSync(join(directory, 'login-account-status.json'), 'utf8')
    ) as { accounts: Record<string, unknown> }
    expect(persisted.accounts['account-ok']).toBeUndefined()
    expect(persisted.accounts['account-failed']).toBeDefined()
  })

  it('remove 与 removeMany 删除记录并落盘通知', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    for (const accountId of ['a', 'b', 'c', 'd']) {
      store.recordOutcome({ ...input(accountId), outcome: 'failed', message: '失败' })
    }
    const notifications: number[] = []
    store.onChange((statuses) => notifications.push(statuses.length))

    expect(store.remove('missing')).toBe(false)
    expect(notifications).toEqual([])
    expect(store.remove('a')).toBe(true)
    expect(notifications).toEqual([3])
    expect(store.removeMany(['b', 'missing', 'c', 'c'])).toBe(2)
    expect(notifications).toEqual([3, 1])
    expect(store.removeMany(['missing'])).toBe(0)
    expect(notifications).toEqual([3, 1])
    expect(store.list().map((entry) => entry.accountId)).toEqual(['d'])

    const persisted = JSON.parse(readFileSync(statusFile(directory), 'utf8')) as {
      accounts: Record<string, unknown>
    }
    expect(Object.keys(persisted.accounts)).toEqual(['d'])
  })

  it('dismissFinished 清理已结束的记录，重开后遗留运行态收敛为中断终态', () => {
    const directory = makeDirectory()
    const store = new AccountLoginStatusStore(directory)
    store.recordOutcome({ ...input('account-ok'), outcome: 'success', message: '登录成功' })
    store.recordOutcome({ ...input('account-failed'), outcome: 'failed', message: '登录失败' })
    store.recordCanceled({ ...input('account-canceled') })
    for (let index = 0; index < MANUAL_HOLD_THRESHOLD; index += 1) {
      store.recordOutcome({ ...input('account-held'), outcome: 'failed', message: '登录失败' })
    }
    store.recordRunning({ ...input('account-queued'), state: 'queued' })
    store.recordRunning({ ...input('account-running'), state: 'filling' })

    const removed = store.dismissFinished()
    expect(removed).toBe(4)
    expect(store.list().map((item) => item.accountId).sort()).toEqual([
      'account-queued',
      'account-running'
    ])

    // 重复清理没有可移除的记录，也不应再触发通知。
    let notifications = 0
    store.onChange(() => {
      notifications += 1
    })
    expect(store.dismissFinished()).toBe(0)
    expect(notifications).toBe(0)

    // 重新打开后这些记录与人工标记都不再存在。
    const reopened = new AccountLoginStatusStore(directory)
    expect(reopened.get('account-held')).toBeNull()
    expect(reopened.isHeld('account-held')).toBe(false)
    expect(reopened.get('account-queued')).toMatchObject({
      state: 'failed',
      message: '上次运行已中断，请重新尝试'
    })
    expect(reopened.get('account-running')).toMatchObject({
      state: 'failed',
      message: '上次运行已中断，请重新尝试'
    })
  })
})
