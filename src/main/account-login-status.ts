import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type {
  AccountLoginState,
  AccountLoginStatus
} from '@shared/types'

/** 未配置时的连续失败阈值；登录成功会清零。 */
export const MANUAL_HOLD_THRESHOLD = 3
const STATUS_FILE = 'login-account-status.json'
const STATUS_VERSION = 1
const DEFAULT_INTERRUPTED_MESSAGE = '上次运行已中断，请重新尝试'
const DEFAULT_CANCELED_MESSAGE = '已手动中断'

/** 运行中的状态（排队/打开/填充/提交），可被后续事件覆盖。 */
export type AccountLoginRunningState = Extract<
  AccountLoginState,
  'queued' | 'opening' | 'filling' | 'submitting'
>

/** 一次登录的最终结果，用于累计连续失败次数。 */
export type AccountLoginOutcome = 'success' | 'failed' | 'manual'

export interface AccountLoginStatusInput {
  accountId: string
  accountLabel?: string
  siteId?: string
  siteName?: string
  groupName?: string
  message?: string
  batchId?: string
}

interface PersistedStatusFile {
  version: number
  accounts: Record<string, AccountLoginStatus>
}

/** 可以清理的终态：排队/进行中的记录不属于这一类。 */
const DISMISSABLE_STATES: ReadonlySet<AccountLoginState> = new Set([
  'authenticated',
  'failed',
  'canceled',
  'needs_action',
  'idle'
])

const STATE_PRIORITY: Record<AccountLoginState, number> = {
  queued: 0,
  opening: 1,
  filling: 2,
  submitting: 3,
  failed: 4,
  canceled: 5,
  needs_action: 6,
  authenticated: 7,
  idle: 8
}

const RUNNING_STATES: ReadonlySet<AccountLoginState> = new Set<AccountLoginState>([
  'queued',
  'opening',
  'filling',
  'submitting'
])

const VALID_STATES: ReadonlySet<string> = new Set(Object.keys(STATE_PRIORITY))

export function normalizeFailureThreshold(value: number): number {
  if (!Number.isFinite(value)) return MANUAL_HOLD_THRESHOLD
  return Math.max(0, Math.min(10, Math.trunc(value)))
}

/**
 * 账号级登录状态的持久化存储。文件放在数据目录根部，跨批次、跨启动保留，
 * 以便「连续未成功达到阈值转人工」在重启后仍然生效。写盘采用临时文件 + rename，
 * 任何一次写入失败都不能让登录流程崩溃。
 */
export class AccountLoginStatusStore {
  private readonly accounts = new Map<string, AccountLoginStatus>()
  private readonly listeners = new Set<(statuses: AccountLoginStatus[]) => void>()
  private notificationSuppression = 0

  constructor(private readonly directory: string) {
    this.load()
  }

  list(): AccountLoginStatus[] {
    return [...this.accounts.values()]
      .sort((left, right) => {
        if (left.manualHold !== right.manualHold) return left.manualHold ? -1 : 1
        const priority = STATE_PRIORITY[left.state] - STATE_PRIORITY[right.state]
        if (priority !== 0) return priority
        return right.updatedAt.localeCompare(left.updatedAt)
      })
      .map((entry) => structuredClone(entry))
  }

  get(accountId: string): AccountLoginStatus | null {
    const entry = this.accounts.get(accountId)
    return entry ? structuredClone(entry) : null
  }

  isHeld(accountId: string): boolean {
    return this.accounts.get(accountId)?.manualHold === true
  }

  onChange(listener: (statuses: AccountLoginStatus[]) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** 暂时抑制 onChange 通知，状态仍正常更新并落盘；用于锁定或退出时静默收敛。 */
  withoutNotifications<T>(callback: () => T): T {
    this.notificationSuppression += 1
    try {
      return callback()
    } finally {
      this.notificationSuppression -= 1
    }
  }

  recordRunning(input: AccountLoginStatusInput & { state: AccountLoginRunningState }): void {
    const previous = this.accounts.get(input.accountId)
    this.write({
      accountId: input.accountId,
      accountLabel: input.accountLabel ?? previous?.accountLabel ?? '',
      siteId: input.siteId ?? previous?.siteId ?? '',
      siteName: input.siteName ?? previous?.siteName ?? '',
      groupName: input.groupName ?? previous?.groupName ?? '',
      state: input.state,
      message: input.message ?? previous?.message ?? '',
      consecutiveFailures: previous?.consecutiveFailures ?? 0,
      manualHold: previous?.manualHold ?? false,
      updatedAt: new Date().toISOString(),
      batchId: input.batchId ?? previous?.batchId
    })
  }

  /**
   * 记录一次最终结果。success 清零连续失败次数并解除人工标记；
   * failed / manual 累加次数，达到阈值后置 manualHold，后续批次会跳过该账号。
   */
  recordOutcome(
    input: AccountLoginStatusInput & { outcome: AccountLoginOutcome },
    failureThreshold = MANUAL_HOLD_THRESHOLD
  ): AccountLoginStatus {
    const previous = this.accounts.get(input.accountId)
    const success = input.outcome === 'success'
    const consecutiveFailures = success ? 0 : (previous?.consecutiveFailures ?? 0) + 1
    const threshold = normalizeFailureThreshold(failureThreshold)
    const manualHold = success ? false : consecutiveFailures >= threshold
    const next: AccountLoginStatus = {
      accountId: input.accountId,
      accountLabel: input.accountLabel ?? previous?.accountLabel ?? '',
      siteId: input.siteId ?? previous?.siteId ?? '',
      siteName: input.siteName ?? previous?.siteName ?? '',
      groupName: input.groupName ?? previous?.groupName ?? '',
      state: success
        ? 'authenticated'
        : manualHold || input.outcome === 'manual'
          ? 'needs_action'
          : 'failed',
      message: input.message ?? previous?.message ?? '',
      consecutiveFailures,
      manualHold,
      updatedAt: new Date().toISOString(),
      batchId: input.batchId ?? previous?.batchId
    }
    this.write(next)
    return structuredClone(next)
  }

  /**
   * 记录一次因进程/批次中断而产生的终态。不计入连续失败次数；
   * 已处于人工处理的账号继续保持待人工状态。
   */
  recordInterrupted(
    input: AccountLoginStatusInput,
    message = DEFAULT_INTERRUPTED_MESSAGE
  ): AccountLoginStatus {
    return this.recordWithoutFailure(
      input,
      'failed',
      message,
      DEFAULT_INTERRUPTED_MESSAGE
    )
  }

  /** 记录一次用户取消产生的终态，不计入连续失败次数。 */
  recordCanceled(
    input: AccountLoginStatusInput,
    message = DEFAULT_CANCELED_MESSAGE
  ): AccountLoginStatus {
    return this.recordWithoutFailure(
      input,
      'canceled',
      message,
      DEFAULT_CANCELED_MESSAGE
    )
  }

  /**
   * 记录需要人工处理但不属于自动登录失败的结果（例如关闭纯净浏览器模式后改用默认浏览器）。
   * 不累计连续失败次数，也不改变人工标记。
   */
  recordNeedsAction(
    input: AccountLoginStatusInput,
    message = '需要人工处理'
  ): AccountLoginStatus {
    const previous = this.accounts.get(input.accountId)
    const next: AccountLoginStatus = {
      accountId: input.accountId,
      accountLabel: input.accountLabel ?? previous?.accountLabel ?? '',
      siteId: input.siteId ?? previous?.siteId ?? '',
      siteName: input.siteName ?? previous?.siteName ?? '',
      groupName: input.groupName ?? previous?.groupName ?? '',
      state: 'needs_action',
      message: message.trim() || '需要人工处理',
      consecutiveFailures: previous?.consecutiveFailures ?? 0,
      manualHold: previous?.manualHold ?? false,
      updatedAt: new Date().toISOString(),
      batchId: input.batchId ?? previous?.batchId
    }
    this.write(next)
    return structuredClone(next)
  }

  /** 将内存里所有未收敛的运行态转为中断终态，返回转换条数。 */
  recoverInterrupted(message = DEFAULT_INTERRUPTED_MESSAGE): number {
    const resolvedMessage = message.trim() || DEFAULT_INTERRUPTED_MESSAGE
    let recovered = 0
    for (const [accountId, entry] of this.accounts) {
      if (!RUNNING_STATES.has(entry.state)) continue
      this.accounts.set(accountId, {
        ...entry,
        state: entry.manualHold ? 'needs_action' : 'failed',
        message: resolvedMessage
      })
      recovered += 1
    }
    if (recovered > 0) {
      this.persist()
      this.notify()
    }
    return recovered
  }

  /** 人工已处理：解除人工标记，连续失败次数保留（下次成功会清零）。 */
  clearManualHold(accountId: string): AccountLoginStatus | null {
    const previous = this.accounts.get(accountId)
    if (!previous || !previous.manualHold) {
      return previous ? structuredClone(previous) : null
    }
    const next: AccountLoginStatus = {
      ...previous,
      state: previous.state === 'needs_action' ? 'idle' : previous.state,
      manualHold: false,
      message: '人工已处理，可重新自动登录',
      updatedAt: new Date().toISOString()
    }
    this.write(next)
    return structuredClone(next)
  }

  /** 批量解除人工标记并一次性落盘、通知，供「重试未完成」使用。 */
  clearManualHolds(accountIds: readonly string[]): AccountLoginStatus[] {
    const updatedAt = new Date().toISOString()
    let changed = 0
    for (const accountId of new Set(accountIds)) {
      const previous = this.accounts.get(accountId)
      if (!previous?.manualHold) continue
      this.accounts.set(accountId, {
        ...previous,
        state: previous.state === 'needs_action' ? 'idle' : previous.state,
        manualHold: false,
        message: '人工已处理，可重新自动登录',
        updatedAt
      })
      changed += 1
    }
    if (changed > 0) {
      this.persist()
      this.notify()
    }
    return this.list()
  }

  /** 删除一条登录状态记录。 */
  remove(accountId: string): boolean {
    if (!this.accounts.delete(accountId)) return false
    this.persist()
    this.notify()
    return true
  }

  /** 批量删除登录状态记录，返回实际删除的条数。 */
  removeMany(accountIds: readonly string[]): number {
    let removed = 0
    for (const accountId of new Set(accountIds)) {
      if (this.accounts.delete(accountId)) removed += 1
    }
    if (removed > 0) {
      this.persist()
      this.notify()
    }
    return removed
  }

  /** 移除一条登录状态记录（只清展示，不发起登录）。返回清理后的列表。 */
  dismiss(accountId: string): AccountLoginStatus[] {
    this.remove(accountId)
    return this.list()
  }

  /**
   * 清理所有已结束的记录（已登录 / 失败 / 已取消 / 需人工 / 尚未登录），
   * 排队中与进行中的记录保留。返回被清理的条数。
   */
  dismissFinished(): number {
    let removed = 0
    for (const [accountId, entry] of this.accounts) {
      if (!DISMISSABLE_STATES.has(entry.state)) continue
      this.accounts.delete(accountId)
      removed += 1
    }
    if (removed > 0) {
      this.persist()
      this.notify()
    }
    return removed
  }

  private notify(): void {
    if (this.notificationSuppression > 0) return
    const snapshot = this.list()
    for (const listener of this.listeners) {
      try {
        listener(snapshot)
      } catch {
        // 通知订阅者失败不能影响登录主流程。
      }
    }
  }

  private write(entry: AccountLoginStatus): void {
    this.accounts.set(entry.accountId, entry)
    this.persist()
    this.notify()
  }

  private recordWithoutFailure(
    input: AccountLoginStatusInput,
    state: 'failed' | 'canceled',
    message: string,
    fallbackMessage: string
  ): AccountLoginStatus {
    const previous = this.accounts.get(input.accountId)
    const manualHold = previous?.manualHold ?? false
    const next: AccountLoginStatus = {
      accountId: input.accountId,
      accountLabel: input.accountLabel ?? previous?.accountLabel ?? '',
      siteId: input.siteId ?? previous?.siteId ?? '',
      siteName: input.siteName ?? previous?.siteName ?? '',
      groupName: input.groupName ?? previous?.groupName ?? '',
      state: manualHold ? 'needs_action' : state,
      message: message.trim() || fallbackMessage,
      consecutiveFailures: previous?.consecutiveFailures ?? 0,
      manualHold,
      updatedAt: new Date().toISOString(),
      batchId: input.batchId ?? previous?.batchId
    }
    this.write(next)
    return structuredClone(next)
  }

  private load(): void {
    try {
      const raw = readFileSync(this.filePath(), 'utf8')
      const parsed = JSON.parse(raw) as Partial<PersistedStatusFile> | null
      if (!parsed || typeof parsed !== 'object' || !parsed.accounts) return
      let recovered = 0
      for (const [accountId, value] of Object.entries(parsed.accounts)) {
        if (!value || typeof value !== 'object') continue
        if (typeof value.state !== 'string' || !VALID_STATES.has(value.state)) continue
        if (
          typeof value.consecutiveFailures !== 'number' ||
          !Number.isSafeInteger(value.consecutiveFailures) ||
          value.consecutiveFailures < 0
        ) {
          continue
        }
        const loaded: AccountLoginStatus = {
          accountId,
          accountLabel: value.accountLabel ?? '',
          siteId: value.siteId ?? '',
          siteName: value.siteName ?? '',
          groupName: value.groupName ?? '',
          state: value.state as AccountLoginState,
          message: value.message ?? '',
          consecutiveFailures: value.consecutiveFailures,
          manualHold: value.manualHold === true,
          updatedAt: value.updatedAt ?? new Date(0).toISOString(),
          batchId: value.batchId
        }
        if (RUNNING_STATES.has(loaded.state)) {
          this.accounts.set(accountId, {
            ...loaded,
            state: loaded.manualHold ? 'needs_action' : 'failed',
            message: DEFAULT_INTERRUPTED_MESSAGE
          })
          recovered += 1
        } else {
          this.accounts.set(accountId, loaded)
        }
      }
      if (recovered > 0) {
        this.persist()
      }
    } catch {
      // 文件不存在或损坏时从空状态开始；下一次写盘会重建。
    }
  }

  private persist(): void {
    const path = this.filePath()
    const tempPath = `${path}.tmp`
    const data: PersistedStatusFile = {
      version: STATUS_VERSION,
      accounts: Object.fromEntries(this.accounts)
    }
    try {
      mkdirSync(this.directory, { recursive: true })
      writeFileSync(tempPath, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })
      renameSync(tempPath, path)
    } catch {
      rmSync(tempPath, { force: true })
    }
  }

  private filePath(): string {
    return join(this.directory, STATUS_FILE)
  }
}
