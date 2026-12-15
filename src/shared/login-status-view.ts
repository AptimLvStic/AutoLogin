import type {
  AccountLoginState,
  AccountLoginStatus,
  LoginBatchItem,
  LoginBatchItemStatus,
  LoginBatchState
} from './types'

export type LoginStatusBucket =
  | 'manual'
  | 'failed'
  | 'running'
  | 'queued'
  | 'canceled'
  | 'ok'
  | 'idle'

export interface LoginStatusViewCounts {
  manual: number
  failed: number
  running: number
  queued: number
  canceled: number
  ok: number
  idle: number
}

export interface LoginStatusViewRow extends AccountLoginStatus {
  bucket: LoginStatusBucket
  /** 当前活动批次中的原始顺序，从 0 开始。 */
  batchOrder?: number
  /** 当前活动批次中排队项的顺序，从 1 开始。 */
  queuePosition?: number
  /** 该行的实时字段是否来自当前活动批次项。 */
  live: boolean
  /** 该账号是否属于当前活动批次。 */
  inActiveBatch: boolean
  /** 旧的排队/运行态已因批次失效而被收敛为中断终态。 */
  interrupted: boolean
}

export interface LoginBatchProgress {
  total: number
  completed: number
  remaining: number
  running: number
  queued: number
}

export interface LoginStatusView {
  rows: LoginStatusViewRow[]
  counts: LoginStatusViewCounts
  total: number
  pending: number
  activeCount: number
  activeBatch: LoginBatchState | null
  batchProgress: LoginBatchProgress | null
  lastUpdated: string
}

const RUNNING_ACCOUNT_STATES: ReadonlySet<AccountLoginState> = new Set([
  'queued',
  'opening',
  'filling',
  'submitting'
])

const BUCKET_ORDER: Record<LoginStatusBucket, number> = {
  running: 0,
  queued: 1,
  manual: 2,
  failed: 3,
  canceled: 4,
  ok: 5,
  idle: 6
}

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})?)?$/

export function isRunningAccountLoginState(state: AccountLoginState): boolean {
  return RUNNING_ACCOUNT_STATES.has(state)
}

export function buildLoginStatusView(
  statuses: AccountLoginStatus[],
  batchState?: LoginBatchState | null
): LoginStatusView {
  const activeBatch = batchState?.active ? batchState : null
  const statusByAccount = new Map<string, AccountLoginStatus>()
  for (const status of statuses) {
    statusByAccount.set(status.accountId, status)
  }

  const activeItems = activeBatch
    ? indexActiveBatchItems(activeBatch.items)
    : new Map<string, ActiveBatchItem>()
  const rows: LoginStatusViewRow[] = []

  for (const status of statusByAccount.values()) {
    const batchEntry = activeItems.get(status.accountId)
    if (!batchEntry) {
      rows.push(normalizePersistedRow(status))
      continue
    }
    rows.push(
      batchEntry.item.status === 'manual' &&
        isManualHoldClearedAfter(status, batchEntry.item)
        ? buildManualClearedRow(status, batchEntry, activeBatch!)
        : buildActiveBatchRow(status, batchEntry, activeBatch!)
    )
  }

  if (activeBatch) {
    for (const batchEntry of activeItems.values()) {
      if (statusByAccount.has(batchEntry.item.accountId)) continue
      rows.push(buildSyntheticBatchRow(batchEntry, activeBatch))
    }
  }

  rows.sort(compareRows)

  const counts: LoginStatusViewCounts = {
    manual: 0,
    failed: 0,
    running: 0,
    queued: 0,
    canceled: 0,
    ok: 0,
    idle: 0
  }
  for (const row of rows) {
    counts[row.bucket] += 1
  }

  return {
    rows,
    counts,
    total: rows.length,
    pending: counts.manual + counts.failed,
    activeCount: counts.running + counts.queued,
    activeBatch,
    batchProgress: buildBatchProgress(batchState),
    lastUpdated: resolveLastUpdated(rows, batchState)
  }
}

export function selectLoginStatusPendingCount(
  statuses: AccountLoginStatus[],
  batchState?: LoginBatchState | null
): number {
  return buildLoginStatusView(statuses, batchState).pending
}

interface ActiveBatchItem {
  item: LoginBatchItem
  index: number
  queuePosition?: number
}

function indexActiveBatchItems(items: LoginBatchItem[]): Map<string, ActiveBatchItem> {
  const indexed = new Map<string, ActiveBatchItem>()
  let queuedCount = 0
  for (const [index, item] of items.entries()) {
    if (indexed.has(item.accountId)) continue
    let queuePosition: number | undefined
    if (item.status === 'queued') {
      queuedCount += 1
      queuePosition = queuedCount
    }
    indexed.set(item.accountId, { item, index, queuePosition })
  }
  return indexed
}

function normalizePersistedRow(status: AccountLoginStatus): LoginStatusViewRow {
  if (!isRunningAccountLoginState(status.state)) {
    return {
      ...status,
      bucket: bucketForStatus(status.state, status.manualHold),
      live: false,
      inActiveBatch: false,
      interrupted: false
    }
  }

  const state: AccountLoginState = status.manualHold ? 'needs_action' : 'failed'
  return {
    ...status,
    state,
    message: '',
    bucket: bucketForStatus(state, status.manualHold),
    live: false,
    inActiveBatch: false,
    interrupted: true
  }
}

function buildActiveBatchRow(
  status: AccountLoginStatus,
  batchEntry: ActiveBatchItem,
  activeBatch: LoginBatchState
): LoginStatusViewRow {
  const { item, index } = batchEntry
  const mappedState = mapBatchItemStatus(item.status)
  const success = item.status === 'success'
  const manualHold = success ? false : (item.manualHold ?? status.manualHold)
  const consecutiveFailures = success ? 0 : status.consecutiveFailures
  const updatedAt =
    latestIsoTimestamp([
      status.updatedAt,
      item.completedAt,
      item.startedAt,
      activeBatch.startedAt
    ]) ||
    status.updatedAt ||
    item.completedAt ||
    item.startedAt ||
    activeBatch.startedAt ||
    ''

  return {
    ...status,
    accountLabel: status.accountLabel || item.accountLabel,
    siteId: status.siteId || item.siteId,
    siteName: status.siteName || item.siteName,
    groupName: status.groupName || item.groupName,
    state: mappedState,
    message: item.message || status.message,
    consecutiveFailures,
    manualHold,
    updatedAt,
    batchId: activeBatch.batchId,
    bucket: bucketForStatus(mappedState, manualHold),
    batchOrder: index,
    queuePosition: batchEntry.queuePosition,
    live: true,
    inActiveBatch: true,
    interrupted: false
  }
}

function buildManualClearedRow(
  status: AccountLoginStatus,
  batchEntry: ActiveBatchItem,
  activeBatch: LoginBatchState
): LoginStatusViewRow {
  const { item, index } = batchEntry
  return {
    ...status,
    accountLabel: status.accountLabel || item.accountLabel,
    siteId: status.siteId || item.siteId,
    siteName: status.siteName || item.siteName,
    groupName: status.groupName || item.groupName,
    state: 'idle',
    manualHold: false,
    updatedAt: status.updatedAt,
    batchId: status.batchId ?? activeBatch.batchId,
    bucket: 'idle',
    batchOrder: index,
    live: false,
    inActiveBatch: true,
    interrupted: false
  }
}

function buildSyntheticBatchRow(
  batchEntry: ActiveBatchItem,
  activeBatch: LoginBatchState
): LoginStatusViewRow {
  const { item, index } = batchEntry
  const state = mapBatchItemStatus(item.status)
  const success = item.status === 'success'
  const manualHold = success ? false : (item.manualHold ?? false)
  const updatedAt =
    latestIsoTimestamp([item.completedAt, item.startedAt, activeBatch.startedAt]) ||
    item.completedAt ||
    item.startedAt ||
    activeBatch.startedAt ||
    ''

  return {
    accountId: item.accountId,
    accountLabel: item.accountLabel,
    siteId: item.siteId,
    siteName: item.siteName,
    groupName: item.groupName,
    state,
    message: item.message,
    consecutiveFailures: 0,
    manualHold,
    updatedAt,
    batchId: activeBatch.batchId,
    bucket: bucketForStatus(state, manualHold),
    batchOrder: index,
    queuePosition: batchEntry.queuePosition,
    live: true,
    inActiveBatch: true,
    interrupted: false
  }
}

function mapBatchItemStatus(status: LoginBatchItemStatus): AccountLoginState {
  switch (status) {
    case 'success':
      return 'authenticated'
    case 'manual':
      return 'needs_action'
    case 'canceled':
      return 'canceled'
    case 'failed':
      return 'failed'
    case 'queued':
      return 'queued'
    case 'opening':
      return 'opening'
    case 'filling':
      return 'filling'
    case 'submitting':
      return 'submitting'
  }
}

function bucketForStatus(
  state: AccountLoginState,
  manualHold: boolean
): LoginStatusBucket {
  if (state === 'authenticated') return 'ok'
  if (manualHold || state === 'needs_action') return 'manual'
  if (state === 'failed') return 'failed'
  if (state === 'queued') return 'queued'
  if (state === 'canceled') return 'canceled'
  if (isRunningAccountLoginState(state)) return 'running'
  return 'idle'
}

function isManualHoldClearedAfter(
  status: AccountLoginStatus,
  item: LoginBatchItem
): boolean {
  if (status.state !== 'idle' || status.manualHold) return false
  const statusAt = parseIsoTimestamp(status.updatedAt)
  const completedAt = parseIsoTimestamp(item.completedAt)
  return statusAt !== null && completedAt !== null && statusAt > completedAt
}

function buildBatchProgress(
  batchState: LoginBatchState | null | undefined
): LoginBatchProgress | null {
  if (!batchState) return null
  let completed = 0
  let remaining = 0
  let running = 0
  let queued = 0
  for (const item of batchState.items) {
    switch (item.status) {
      case 'success':
      case 'failed':
      case 'manual':
      case 'canceled':
        completed += 1
        break
      case 'queued':
        queued += 1
        remaining += 1
        break
      case 'opening':
      case 'filling':
      case 'submitting':
        running += 1
        remaining += 1
        break
    }
  }
  return {
    total: batchState.items.length,
    completed,
    remaining,
    running,
    queued
  }
}

function compareRows(left: LoginStatusViewRow, right: LoginStatusViewRow): number {
  const bucketDelta = BUCKET_ORDER[left.bucket] - BUCKET_ORDER[right.bucket]
  if (bucketDelta !== 0) return bucketDelta

  if (left.bucket === 'running' || left.bucket === 'queued') {
    const orderDelta = compareBatchOrder(left.batchOrder, right.batchOrder)
    if (orderDelta !== 0) return orderDelta
  }

  const updatedDelta = compareTimestampDescending(left.updatedAt, right.updatedAt)
  if (updatedDelta !== 0) return updatedDelta

  const nameDelta = accountName(left).localeCompare(accountName(right), 'zh-CN')
  if (nameDelta !== 0) return nameDelta
  return left.accountId.localeCompare(right.accountId, 'zh-CN')
}

function compareBatchOrder(left?: number, right?: number): number {
  if (left === undefined && right === undefined) return 0
  if (left === undefined) return 1
  if (right === undefined) return -1
  return left - right
}

function compareTimestampDescending(left: string, right: string): number {
  const leftAt = parseIsoTimestamp(left)
  const rightAt = parseIsoTimestamp(right)
  if (leftAt === null && rightAt === null) return 0
  if (leftAt === null) return 1
  if (rightAt === null) return -1
  return rightAt - leftAt
}

function accountName(row: LoginStatusViewRow): string {
  return row.accountLabel.trim() || row.siteName.trim() || row.accountId
}

function resolveLastUpdated(
  rows: LoginStatusViewRow[],
  batchState: LoginBatchState | null | undefined
): string {
  const candidates: Array<string | undefined> = rows.map((row) => row.updatedAt)
  if (batchState) {
    candidates.push(batchState.startedAt, batchState.finishedAt)
    for (const item of batchState.items) {
      candidates.push(item.startedAt, item.completedAt)
    }
  }
  return latestIsoTimestamp(candidates)
}

function latestIsoTimestamp(values: Array<string | undefined>): string {
  let latestValue = ''
  let latestTime = Number.NEGATIVE_INFINITY
  for (const value of values) {
    const parsed = parseIsoTimestamp(value)
    if (parsed === null || parsed <= latestTime) continue
    latestTime = parsed
    latestValue = value!.trim()
  }
  return latestValue
}

function parseIsoTimestamp(value: string | undefined): number | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed || !ISO_TIMESTAMP_PATTERN.test(trimmed)) return null
  const parsed = Date.parse(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}
