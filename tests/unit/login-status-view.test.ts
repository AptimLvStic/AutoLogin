import { describe, expect, it } from 'vitest'
import type {
  AccountLoginStatus,
  LoginBatchItem,
  LoginBatchItemStatus,
  LoginBatchState
} from '../../src/shared/types'
import {
  buildLoginStatusView,
  isRunningAccountLoginState,
  selectLoginStatusPendingCount
} from '../../src/shared/login-status-view'

function makeStatus(
  accountId: string,
  overrides: Partial<AccountLoginStatus> = {}
): AccountLoginStatus {
  return {
    accountId,
    accountLabel: `账号 ${accountId}`,
    siteId: `site-${accountId}`,
    siteName: `站点 ${accountId}`,
    groupName: '默认分组',
    state: 'idle',
    message: '',
    consecutiveFailures: 0,
    manualHold: false,
    updatedAt: '2026-12-14T10:00:00.000Z',
    ...overrides
  }
}

function makeItem(
  accountId: string,
  status: LoginBatchItemStatus,
  overrides: Partial<LoginBatchItem> = {}
): LoginBatchItem {
  return {
    accountId,
    siteId: `site-${accountId}`,
    accountLabel: `账号 ${accountId}`,
    siteName: `站点 ${accountId}`,
    groupName: '默认分组',
    loginBrowser: 'standalone',
    status,
    message: `批次消息 ${status}`,
    ...overrides
  }
}

function makeBatch(
  items: LoginBatchItem[],
  overrides: Partial<LoginBatchState> = {}
): LoginBatchState {
  return {
    batchId: 'batch-1',
    active: true,
    total: items.length,
    pending: items.filter((item) =>
      ['queued', 'opening', 'filling', 'submitting'].includes(item.status)
    ).length,
    success: items.filter((item) => item.status === 'success').length,
    failed: items.filter((item) => item.status === 'failed' || item.status === 'manual').length,
    manual: items.filter((item) => item.status === 'manual').length,
    canceled: items.filter((item) => item.status === 'canceled').length,
    items,
    startedAt: '2026-12-14T10:00:00.000Z',
    ...overrides
  }
}

describe('buildLoginStatusView', () => {
  it('活动批次合并持久化状态，并为缺失状态合成批次行', () => {
    const batch = makeBatch([
      makeItem('success', 'success', {
        message: '登录成功',
        startedAt: '2026-12-14T10:01:00.000Z',
        completedAt: '2026-12-14T10:02:00.000Z'
      }),
      makeItem('manual', 'manual', {
        message: '需要验证码',
        completedAt: '2026-12-14T10:03:00.000Z'
      }),
      makeItem('failed', 'failed', {
        message: '密码错误',
        completedAt: '2026-12-14T10:04:00.000Z'
      }),
      makeItem('canceled', 'canceled', {
        message: '已取消',
        completedAt: '2026-12-14T10:05:00.000Z'
      }),
      makeItem('queued-synthetic', 'queued', {
        accountLabel: '合成账号',
        siteName: '合成站点',
        groupName: '临时分组',
        message: '等待打开'
      }),
      makeItem('running-synthetic', 'filling', {
        message: '正在填充',
        startedAt: '2026-12-14T10:06:00.000Z'
      })
    ])
    const statuses = [
      makeStatus('success', {
        state: 'failed',
        consecutiveFailures: 4,
        manualHold: true,
        updatedAt: '2026-12-14T09:00:00.000Z'
      }),
      makeStatus('manual', {
        state: 'queued',
        consecutiveFailures: 2,
        manualHold: false,
        updatedAt: '2026-12-14T10:00:30.000Z'
      }),
      makeStatus('failed', {
        state: 'failed',
        consecutiveFailures: 5,
        manualHold: true,
        updatedAt: '2026-12-14T10:00:40.000Z'
      }),
      makeStatus('canceled', {
        state: 'submitting',
        consecutiveFailures: 1,
        manualHold: false,
        updatedAt: '2026-12-14T10:00:50.000Z'
      })
    ]

    const view = buildLoginStatusView(statuses, batch)
    const row = (accountId: string) =>
      view.rows.find((candidate) => candidate.accountId === accountId)!

    expect(row('success')).toMatchObject({
      state: 'authenticated',
      bucket: 'ok',
      message: '登录成功',
      consecutiveFailures: 0,
      manualHold: false,
      batchId: 'batch-1',
      batchOrder: 0,
      live: true,
      inActiveBatch: true,
      interrupted: false
    })
    expect(row('manual')).toMatchObject({
      state: 'needs_action',
      bucket: 'manual',
      message: '需要验证码',
      consecutiveFailures: 2,
      manualHold: false,
      batchOrder: 1,
      live: true,
      inActiveBatch: true
    })
    expect(row('failed')).toMatchObject({
      state: 'failed',
      bucket: 'manual',
      message: '密码错误',
      consecutiveFailures: 5,
      manualHold: true,
      batchOrder: 2,
      live: true,
      inActiveBatch: true
    })
    expect(row('canceled')).toMatchObject({
      state: 'canceled',
      bucket: 'canceled',
      message: '已取消',
      consecutiveFailures: 1,
      manualHold: false,
      batchOrder: 3,
      live: true,
      inActiveBatch: true
    })

    expect(row('queued-synthetic')).toMatchObject({
      accountLabel: '合成账号',
      siteName: '合成站点',
      groupName: '临时分组',
      state: 'queued',
      bucket: 'queued',
      message: '等待打开',
      consecutiveFailures: 0,
      manualHold: false,
      updatedAt: '2026-12-14T10:00:00.000Z',
      batchId: 'batch-1',
      batchOrder: 4,
      queuePosition: 1,
      live: true,
      inActiveBatch: true,
      interrupted: false
    })
    expect(row('running-synthetic')).toMatchObject({
      state: 'filling',
      bucket: 'running',
      message: '正在填充',
      updatedAt: '2026-12-14T10:06:00.000Z',
      batchOrder: 5,
      queuePosition: undefined,
      live: true,
      inActiveBatch: true,
      interrupted: false
    })
    expect(view.rows).toHaveLength(6)
    expect(view.counts).toEqual({
      manual: 2,
      failed: 0,
      running: 1,
      queued: 1,
      canceled: 1,
      ok: 1,
      idle: 0
    })
    expect(view.total).toBe(6)
    expect(view.pending).toBe(2)
    expect(view.activeCount).toBe(2)
  })

  it('队列位置仅按活动批次中的 queued 项从 1 递增', () => {
    const batch = makeBatch([
      makeItem('running', 'opening'),
      makeItem('queue-a', 'queued'),
      makeItem('finished', 'success', { completedAt: '2026-12-14T10:01:00.000Z' }),
      makeItem('queue-b', 'queued'),
      makeItem('queue-c', 'queued')
    ])

    const view = buildLoginStatusView([], batch)

    expect(view.rows.map((row) => [row.accountId, row.batchOrder, row.queuePosition])).toEqual([
      ['running', 0, undefined],
      ['queue-a', 1, 1],
      ['queue-b', 3, 2],
      ['queue-c', 4, 3],
      ['finished', 2, undefined]
    ])
  })

  it('持久化状态缺失时沿用批次项的人工标记，避免“已处理”操作消失', () => {
    const batch = makeBatch([
      makeItem('held', 'manual', {
        message: '连续 3 次失败，已转人工处理',
        manualHold: true,
        completedAt: '2026-12-14T10:03:00.000Z'
      }),
      makeItem('plain', 'manual', {
        message: '请在默认浏览器里手动登录',
        manualHold: false,
        completedAt: '2026-12-14T10:04:00.000Z'
      })
    ])

    const view = buildLoginStatusView([], batch)
    const held = view.rows.find((row) => row.accountId === 'held')!
    const plain = view.rows.find((row) => row.accountId === 'plain')!

    expect(held).toMatchObject({ bucket: 'manual', manualHold: true, live: true })
    expect(plain).toMatchObject({ bucket: 'manual', manualHold: false, live: true })
  })

  it('批次内已处理的较新持久化状态覆盖旧的 manual 终态', () => {
    const batch = makeBatch([
      makeItem('cleared', 'manual', {
        message: '连续 3 次失败，已转人工处理',
        completedAt: '2026-12-14T10:05:00.000Z'
      }),
      makeItem('still-manual', 'manual', {
        message: '连续 3 次失败，已转人工处理',
        completedAt: '2026-12-14T10:05:00.000Z'
      })
    ])
    const statuses = [
      makeStatus('cleared', {
        state: 'idle',
        message: '人工已处理，可重新自动登录',
        consecutiveFailures: 3,
        manualHold: false,
        updatedAt: '2026-12-14T10:06:00.000Z',
        batchId: 'batch-1'
      }),
      makeStatus('still-manual', {
        state: 'needs_action',
        message: '仍需人工确认',
        consecutiveFailures: 3,
        manualHold: true,
        updatedAt: '2026-12-14T10:04:00.000Z'
      })
    ]

    const view = buildLoginStatusView(statuses, batch)
    const cleared = view.rows.find((row) => row.accountId === 'cleared')!
    const stillManual = view.rows.find((row) => row.accountId === 'still-manual')!

    expect(cleared).toMatchObject({
      state: 'idle',
      bucket: 'idle',
      message: '人工已处理，可重新自动登录',
      consecutiveFailures: 3,
      manualHold: false,
      updatedAt: '2026-12-14T10:06:00.000Z',
      batchOrder: 0,
      live: false,
      inActiveBatch: true,
      interrupted: false
    })
    expect(stillManual).toMatchObject({
      state: 'needs_action',
      bucket: 'manual',
      message: '连续 3 次失败，已转人工处理',
      consecutiveFailures: 3,
      manualHold: true,
      batchOrder: 1,
      live: true,
      inActiveBatch: true
    })
    expect(view.counts.manual).toBe(1)
    expect(view.counts.idle).toBe(1)
    expect(view.pending).toBe(1)
  })

  it('相同或更早的 idle 状态不会覆盖批次中的 manual 终态', () => {
    const batch = makeBatch([
      makeItem('same-time', 'manual', {
        completedAt: '2026-12-14T10:05:00.000Z'
      }),
      makeItem('older', 'manual', {
        completedAt: '2026-12-14T10:05:00.000Z'
      }),
      makeItem('held-idle', 'manual', {
        completedAt: '2026-12-14T10:05:00.000Z'
      })
    ])
    const view = buildLoginStatusView(
      [
        makeStatus('same-time', {
          state: 'idle',
          manualHold: false,
          updatedAt: '2026-12-14T10:05:00.000Z'
        }),
        makeStatus('older', {
          state: 'idle',
          manualHold: false,
          updatedAt: '2026-12-14T10:04:59.999Z'
        }),
        makeStatus('held-idle', {
          state: 'idle',
          manualHold: true,
          updatedAt: '2026-12-14T10:06:00.000Z'
        })
      ],
      batch
    )

    expect(view.rows.every((row) => row.state === 'needs_action')).toBe(true)
    expect(view.rows.every((row) => row.bucket === 'manual')).toBe(true)
    expect(view.pending).toBe(3)
  })

  it('将不在活动批次中的遗留运行态统一收敛为中断终态且不增加失败次数', () => {
    const statuses = [
      makeStatus('stale-queued', {
        state: 'queued',
        consecutiveFailures: 2,
        manualHold: false,
        message: '等待打开',
        updatedAt: '2026-12-14T09:10:00.000Z'
      }),
      makeStatus('stale-opening', {
        state: 'opening',
        consecutiveFailures: 4,
        manualHold: true,
        message: '正在打开浏览器',
        updatedAt: '2026-12-14T09:11:00.000Z'
      }),
      makeStatus('stale-submitting', {
        state: 'submitting',
        consecutiveFailures: 1,
        manualHold: false,
        message: '正在提交',
        updatedAt: '2026-12-14T09:12:00.000Z'
      })
    ]
    const activeBatch = makeBatch([
      makeItem('active-running', 'filling', {
        message: '正在填充',
        startedAt: '2026-12-14T10:02:00.000Z'
      })
    ])

    const view = buildLoginStatusView(
      [
        ...statuses,
        makeStatus('active-running', {
          state: 'opening',
          consecutiveFailures: 2,
          updatedAt: '2026-12-14T10:01:00.000Z'
        })
      ],
      activeBatch
    )
    const row = (accountId: string) =>
      view.rows.find((candidate) => candidate.accountId === accountId)!

    expect(row('stale-queued')).toMatchObject({
      state: 'failed',
      bucket: 'failed',
      message: '',
      consecutiveFailures: 2,
      manualHold: false,
      live: false,
      inActiveBatch: false,
      interrupted: true
    })
    expect(row('stale-opening')).toMatchObject({
      state: 'needs_action',
      bucket: 'manual',
      message: '',
      consecutiveFailures: 4,
      manualHold: true,
      live: false,
      inActiveBatch: false,
      interrupted: true
    })
    expect(row('stale-submitting')).toMatchObject({
      state: 'failed',
      bucket: 'failed',
      message: '',
      consecutiveFailures: 1,
      live: false,
      inActiveBatch: false,
      interrupted: true
    })
    expect(row('active-running')).toMatchObject({
      state: 'filling',
      bucket: 'running',
      message: '正在填充',
      live: true,
      inActiveBatch: true,
      interrupted: false
    })
    expect(view.counts).toMatchObject({ manual: 1, failed: 2, running: 1 })
    expect(view.pending).toBe(3)
    expect(view.activeCount).toBe(1)
  })

  it('批次不活跃时不会复活批次项，遗留运行态也会变为中断', () => {
    const batch = makeBatch(
      [
        makeItem('revived', 'success', { completedAt: '2026-12-14T10:01:00.000Z' }),
        makeItem('was-queued', 'queued')
      ],
      {
        active: false,
        finishedAt: '2026-12-14T10:02:00.000Z'
      }
    )
    const view = buildLoginStatusView(
      [
        makeStatus('was-queued', {
          state: 'queued',
          manualHold: false,
          consecutiveFailures: 2
        })
      ],
      batch
    )

    expect(view.activeBatch).toBeNull()
    expect(view.rows).toHaveLength(1)
    expect(view.rows[0]).toMatchObject({
      accountId: 'was-queued',
      state: 'failed',
      bucket: 'failed',
      interrupted: true,
      live: false,
      inActiveBatch: false,
      consecutiveFailures: 2
    })
    expect(view.rows[0]?.batchOrder).toBeUndefined()
    expect(view.rows[0]?.queuePosition).toBeUndefined()
    expect(view.batchProgress).toEqual({
      total: 2,
      completed: 1,
      remaining: 1,
      running: 0,
      queued: 1
    })
  })

  it('按状态分组、批次顺序、更新时间与账号名稳定排序', () => {
    const batch = makeBatch([
      makeItem('run-1', 'opening', { startedAt: '2026-12-14T10:07:00.000Z' }),
      makeItem('run-2', 'filling', { startedAt: '2026-12-14T10:08:00.000Z' }),
      makeItem('queue-1', 'queued'),
      makeItem('queue-2', 'queued')
    ])
    const statuses = [
      makeStatus('idle', { state: 'idle', updatedAt: '2026-12-14T11:00:00.000Z' }),
      makeStatus('ok', { state: 'authenticated', updatedAt: '2026-12-14T10:30:00.000Z' }),
      makeStatus('canceled', { state: 'canceled', updatedAt: '2026-12-14T10:40:00.000Z' }),
      makeStatus('failed-new', {
        state: 'failed',
        accountLabel: 'Z 账号',
        updatedAt: '2026-12-14T10:50:00.000Z'
      }),
      makeStatus('failed-old', {
        state: 'failed',
        accountLabel: 'A 账号',
        updatedAt: '2026-12-14T10:20:00.000Z'
      }),
      makeStatus('manual-b', {
        state: 'needs_action',
        accountLabel: 'B 账号',
        updatedAt: '2026-12-14T10:55:00.000Z'
      }),
      makeStatus('manual-a', {
        state: 'needs_action',
        accountLabel: 'A 账号',
        updatedAt: '2026-12-14T10:55:00.000Z'
      })
    ]

    const view = buildLoginStatusView(statuses, batch)

    expect(view.rows.map((row) => row.accountId)).toEqual([
      'run-1',
      'run-2',
      'queue-1',
      'queue-2',
      'manual-a',
      'manual-b',
      'failed-new',
      'failed-old',
      'canceled',
      'ok',
      'idle'
    ])
  })

  it('统计、待处理选择器与批次进度始终由同一份行和批次项计算', () => {
    const batch = makeBatch(
      [
        makeItem('success', 'success', { completedAt: '2026-12-14T10:01:00.000Z' }),
        makeItem('failed', 'failed', { completedAt: '2026-12-14T10:02:00.000Z' }),
        makeItem('manual', 'manual', { completedAt: '2026-12-14T10:03:00.000Z' }),
        makeItem('canceled', 'canceled', { completedAt: '2026-12-14T10:04:00.000Z' }),
        makeItem('queued', 'queued'),
        makeItem('opening', 'opening'),
        makeItem('filling', 'filling'),
        makeItem('submitting', 'submitting')
      ],
      { startedAt: '2026-12-14T10:00:00.000Z' }
    )
    const view = buildLoginStatusView([], batch)

    const summedCounts = Object.values(view.counts).reduce((sum, value) => sum + value, 0)
    expect(view.total).toBe(view.rows.length)
    expect(view.total).toBe(summedCounts)
    expect(view.pending).toBe(view.counts.manual + view.counts.failed)
    expect(view.activeCount).toBe(view.counts.running + view.counts.queued)
    expect(selectLoginStatusPendingCount([], batch)).toBe(view.pending)
    expect(view.activeBatch).toBe(batch)
    expect(view.batchProgress).toEqual({
      total: 8,
      completed: 4,
      remaining: 4,
      running: 3,
      queued: 1
    })
  })

  it('lastUpdated 取行、批次和批次项中的最新合法 ISO 时间', () => {
    const batch = makeBatch(
      [
        makeItem('a', 'success', {
          startedAt: '2026-12-14T10:01:00.000Z',
          completedAt: '2026-12-14T10:05:00.000Z'
        })
      ],
      {
        startedAt: '2026-12-14T10:00:00.000Z',
        finishedAt: 'not-a-timestamp'
      }
    )
    const view = buildLoginStatusView(
      [
        makeStatus('b', {
          state: 'failed',
          updatedAt: '2026-12-14T10:04:00.000Z'
        }),
        makeStatus('c', {
          state: 'idle',
          updatedAt: 'invalid'
        })
      ],
      batch
    )

    expect(view.lastUpdated).toBe('2026-12-14T10:05:00.000Z')
    expect(
      buildLoginStatusView(
        [makeStatus('invalid', { updatedAt: '2026-99-99T99:99:99Z' })],
        null
      ).lastUpdated
    ).toBe('')
  })

  it('isRunningAccountLoginState 识别全部临时运行态', () => {
    expect(isRunningAccountLoginState('queued')).toBe(true)
    expect(isRunningAccountLoginState('opening')).toBe(true)
    expect(isRunningAccountLoginState('filling')).toBe(true)
    expect(isRunningAccountLoginState('submitting')).toBe(true)
    expect(isRunningAccountLoginState('idle')).toBe(false)
    expect(isRunningAccountLoginState('authenticated')).toBe(false)
    expect(isRunningAccountLoginState('failed')).toBe(false)
    expect(isRunningAccountLoginState('canceled')).toBe(false)
    expect(isRunningAccountLoginState('needs_action')).toBe(false)
  })

  it('不修改调用方传入的状态与批次对象', () => {
    const status = makeStatus('a', { state: 'opening', updatedAt: '2026-12-14T10:00:00.000Z' })
    const item = makeItem('b', 'queued')
    const batch = makeBatch([item])
    const statuses = [status]

    const view = buildLoginStatusView(statuses, batch)

    expect(view.rows).toHaveLength(2)
    expect(status).toMatchObject({
      accountId: 'a',
      state: 'opening',
      message: '',
      consecutiveFailures: 0,
      manualHold: false
    })
    expect(item).toMatchObject({ accountId: 'b', status: 'queued' })
    expect(batch.active).toBe(true)
    expect(statuses).toEqual([status])
  })
})
