import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { appendAppLog } from './app-log'
import { shell } from '../tauri/backend-runtime'
import type {
  EmbeddedBrowserBounds,
  LoginBatchItem,
  LoginBatchItemStatus,
  LoginBatchState,
  LoginStatus,
  LoginViewState,
  LoginLogEntry,
  LoginLogQuery,
  StoredAccount
} from '@shared/types'
import { resolvePureBrowserMode } from '@shared/pure-browser'
import type { EmbeddedBrowserProvider } from './embedded-browser'
import {
  clearManagedSessionDirectoriesWithRetry,
  LoginSessionManager
} from './login-session'
import {
  assertChromiumBrowser,
  discoverDefaultBrowser
} from './browser-discovery'
import { prepareUserBrowserProfile } from './browser-profile'
import { BrowserStartupExitedError } from './browser-startup-error'
import { ExternalBrowserHost } from './external-browser'
import { browserProfileDirectory, discoverManagedBrowserProfileIds } from './session-index'
import { VaultManager } from './vault'
import {
  MANUAL_HOLD_THRESHOLD,
  type AccountLoginStatusStore,
  type AccountLoginRunningState,
  type AccountLoginOutcome
} from './account-login-status'
import type { AccountLoginStatus } from '@shared/types'

const MAX_CONCURRENT_TABS = 3
const LOGIN_TIMEOUT_MS = 30_000
const BATCH_IDLE_TIMEOUT_MS = LOGIN_TIMEOUT_MS + 15_000
const MAX_FAILURE_LOG_BYTES = 2 * 1024 * 1024
const SESSION_RUNTIME_CLOSE_TIMEOUT_MS = 5_000
const INTERRUPTED_MESSAGE = '上次运行已中断，请重新尝试'
const CANCELED_MESSAGE = '已手动中断'
const CLOSE_INTERRUPTED_MESSAGE = '软件已关闭或锁定，登录已中断'

export class LoginBatchManager {
  private state: LoginBatchState | null = null
  private readonly managers = new Map<string, LoginSessionManager>()
  private readonly embeddedLabels = new Map<string, string>()
  private activeEmbeddedAccountId: string | null = null
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly loggedResults = new Map<string, { id: string; status: LoginLogEntry['status'] }>()
  private readonly activeBatchAccountIds = new Set<string>()
  private host: ExternalBrowserHost | null = null
  private hostExecutableKey = ''
  private browserRevision = 0
  private readonly retiredHosts = new Map<string, ExternalBrowserHost>()
  private hostStart: { generation: number; revision: number; executableKey: string; promise: Promise<ExternalBrowserHost> } | null = null
  private hostFailure: { generation: number; revision: number; executableKey: string; error: unknown } | null = null
  private queue: string[] = []
  private readonly inFlight = new Set<string>()
  private readonly progressSignatures = new Map<string, string>()
  private pumping = false
  private starting = false
  private disposed = false
  private generation = 0
  private batchWatchdog: NodeJS.Timeout | null = null
  private lastProgressAt = 0
  private failureThreshold = MANUAL_HOLD_THRESHOLD
  private closingRuntime: Promise<void> | null = null
  private suppressStateNotifications = false

  constructor(
    private readonly vault: VaultManager,
    private readonly userDataPath: string,
    private browserExecutableOverride: string | undefined,
    private readonly headlessBrowser: boolean,
    private readonly onState: (state: LoginBatchState) => void,
    private readonly embeddedProvider: EmbeddedBrowserProvider | null = null,
    private readonly accountStatuses: AccountLoginStatusStore | null = null
  ) {}

  /** 设置页更改「登录浏览器」后立即生效，无需重建批量任务。 */
  setBrowserExecutableOverride(path: string | undefined): void {
    if ((this.browserExecutableOverride ?? '').trim().toLowerCase() !== (path ?? '').trim().toLowerCase()) {
      this.browserRevision += 1
    }
    this.browserExecutableOverride = path
  }

  getState(): LoginBatchState | null {
    return this.state ? structuredClone(this.state) : null
  }

  async start(
    accountIds: string[],
    options: { retryHeld?: boolean } = {}
  ): Promise<LoginBatchState> {
    if (this.starting) {
      throw new Error('已有批量登录任务正在进行')
    }
    this.starting = true
    try {
      this.disposed = false
      if (this.closingRuntime) {
        await this.closingRuntime
      }
      if (this.disposed) {
        throw new Error('批量登录任务已取消')
      }
      if (this.state?.active && this.batchHasExpired()) {
        await this.expireActiveBatch('批量登录超时，已自动结束未完成的账号')
      }
      if (this.state?.active) {
        throw new Error('已有批量登录任务正在进行')
      }

      const data = this.vault.requireData()
      const configuredThreshold = Number(this.vault.getSettings().loginFailureThreshold)
      this.failureThreshold = Number.isFinite(configuredThreshold)
        ? Math.max(0, Math.min(10, Math.trunc(configuredThreshold)))
        : MANUAL_HOLD_THRESHOLD
      const uniqueIds = [...new Set(accountIds)]
      const accounts = uniqueIds.map((accountId) => {
        const account = data.accounts.find((entry) => entry.id === accountId)
        const site = account ? data.sites.find((entry) => entry.id === account.siteId) : null
        if (!account || !site) {
          throw new Error('账号或站点不存在')
        }
        if (!site.startUrl.trim()) {
          throw new Error(`账号“${account.label}”缺少登录地址，请先补全`)
        }
        if (!account.password) {
          throw new Error(`账号“${account.label}”缺少密码，请先补全`)
        }
        return { account, site }
      })

      this.clearBatchWatchdog()
      this.generation += 1
      const generation = this.generation
      this.pumping = false
      await Promise.all(uniqueIds.map((accountId) => this.detachAccount(accountId)))
      if (generation !== this.generation || this.disposed) {
        throw new Error('批量登录任务已取消')
      }

      const startedAt = new Date().toISOString()
      this.loggedResults.clear()
      this.activeBatchAccountIds.clear()
      for (const accountId of uniqueIds) this.activeBatchAccountIds.add(accountId)
      this.queue = accounts.map(({ account }) => account.id)
      this.inFlight.clear()
      this.progressSignatures.clear()
      this.lastProgressAt = Date.now()
      this.activeEmbeddedAccountId = null
      this.state = {
        batchId: randomUUID(),
        active: true,
        total: accounts.length,
        pending: accounts.length,
        success: 0,
        failed: 0,
        manual: 0,
        canceled: 0,
        startedAt,
        items: accounts.map(({ account, site }) => ({
          accountId: account.id,
          siteId: site.id,
          accountLabel: account.label,
          siteName: site.name,
          groupName: site.group?.trim() || '未分组',
          loginBrowser: account.loginBrowser ?? 'standalone',
          status: 'queued',
          message: '等待打开'
        }))
      }
      // 连续失败达到阈值的账号不再自动重试，先按「需人工」占位，等人工处理后再入队。
      for (const item of this.state.items) {
        if (options.retryHeld || !this.accountStatuses?.isHeld(item.accountId)) continue
        item.status = 'manual'
        item.manualHold = true
        const failures = this.accountStatuses.get(item.accountId)?.consecutiveFailures ?? 0
        item.message = `连续 ${failures} 次登录失败，已转人工处理`
        item.completedAt = startedAt
        this.writeLoginLog(item, item.message, 'manual')
      }
      this.queue = this.state.items
        .filter((item) => item.status === 'queued')
        .map((item) => item.accountId)
      // 先发布 active 批次，再更新持久化账号状态，避免渲染层先收到账号状态再看到批次。
      this.publish()
      if (this.state.active) {
        this.accountStatuses?.recoverInterrupted(INTERRUPTED_MESSAGE)
      }
      if (options.retryHeld) {
        this.accountStatuses?.clearManualHolds(uniqueIds)
      }
      for (const item of this.state.items) {
        if (item.status === 'queued') this.recordRunning(item, 'queued', '等待打开')
      }
      this.scheduleBatchWatchdog(generation)
      this.pump(generation)
      return this.getState()!
    } finally {
      this.starting = false
    }
  }

  async cancel(): Promise<LoginBatchState> {
    if (!this.state) {
      throw new Error('没有可中断的批量登录任务')
    }
    if (!this.state.active && !this.state.items.some((item) => isPendingStatus(item.status))) {
      if (this.closingRuntime) await this.closingRuntime
      return this.getState()!
    }

    this.stopBatchForTermination('canceled', CANCELED_MESSAGE)
    await this.closeRuntime()
    return this.getState()!
  }

  async clearSession(accountId: string): Promise<void> {
    if (this.state?.active) {
      // 批量登录共用受管浏览器配置目录，清理会话前必须先让当前批次收敛到终态。
      this.stopBatchForTermination('canceled', CANCELED_MESSAGE)
    }
    await withTimeout(this.closeRuntime(), SESSION_RUNTIME_CLOSE_TIMEOUT_MS)
    await Promise.all([
      clearManagedSessionDirectoriesWithRetry(this.userDataPath, 'personal'),
      clearManagedSessionDirectoriesWithRetry(this.userDataPath, 'batch'),
      ...discoverManagedBrowserProfileIds(this.userDataPath)
        .filter((id) => /^personal-[a-f0-9]{16}$/.test(id))
        .map((id) => clearManagedSessionDirectoriesWithRetry(this.userDataPath, id))
    ])
  }

  async openUrl(url: string): Promise<void> {
    const host = await this.ensureHost(url)
    const page = await host.createPage({
      initialUrl: url,
      onEvent: () => undefined,
      onClosed: () => undefined
    })
    await page.focus().catch(() => undefined)
  }

  async closeAccount(accountId: string): Promise<void> {
    this.terminatePendingAccount(accountId, '已关闭该账号的登录会话')
    this.clearTimer(accountId)
    this.progressSignatures.delete(accountId)
    this.activeBatchAccountIds.delete(accountId)
    const manager = this.managers.get(accountId)
    const label = this.embeddedLabels.get(accountId) ?? manager?.getEmbeddedLabel() ?? undefined
    this.managers.delete(accountId)
    this.embeddedLabels.delete(accountId)
    if (this.activeEmbeddedAccountId === accountId) {
      this.activeEmbeddedAccountId = null
    }
    this.closeEmbeddedLabel(label)
    if (manager) {
      await withTimeout(manager.close().catch(() => undefined), SESSION_RUNTIME_CLOSE_TIMEOUT_MS)
    }
  }

  private terminatePendingAccount(accountId: string, message: string): void {
    if (!this.state?.active) {
      return
    }
    const item = this.findItem(accountId)
    if (!item || !isPendingStatus(item.status)) {
      return
    }
    const generation = this.generation
    const safeMessage = sanitizeLoginReason(message, CANCELED_MESSAGE)
    this.clearTimer(accountId)
    this.progressSignatures.delete(accountId)
    this.queue = this.queue.filter((id) => id !== accountId)
    this.activeBatchAccountIds.delete(accountId)
    this.recordCanceled(item, safeMessage)
    this.updateItem(accountId, {
      status: 'canceled',
      message: safeMessage,
      manualHold: false,
      embeddedReady: false,
      completedAt: new Date().toISOString()
    })
    this.writeLoginLog(item, safeMessage, 'error')
    this.completeAccount(accountId, generation)
  }

  private async detachAccount(accountId: string): Promise<void> {
    this.clearTimer(accountId)
    this.activeBatchAccountIds.delete(accountId)
    const manager = this.managers.get(accountId)
    const label = this.embeddedLabels.get(accountId) ?? manager?.getEmbeddedLabel() ?? undefined
    this.managers.delete(accountId)
    this.embeddedLabels.delete(accountId)
    if (this.activeEmbeddedAccountId === accountId) {
      this.activeEmbeddedAccountId = null
    }
    this.closeEmbeddedLabel(label)
    if (manager) {
      await withTimeout(manager.close().catch(() => undefined), SESSION_RUNTIME_CLOSE_TIMEOUT_MS)
    }
  }

  async close(): Promise<void> {
    this.disposed = true
    const finalizeSilently = (): void => {
      this.suppressStateNotifications = true
      try {
        this.stopBatchForTermination('canceled', CLOSE_INTERRUPTED_MESSAGE)
        this.accountStatuses?.recoverInterrupted(INTERRUPTED_MESSAGE)
      } finally {
        this.suppressStateNotifications = false
      }
    }
    if (this.accountStatuses) {
      this.accountStatuses.withoutNotifications(finalizeSilently)
    } else {
      finalizeSilently()
    }
    await this.closeRuntime()
  }

  private stopScheduling(): void {
    this.clearBatchWatchdog()
    this.generation += 1
    this.queue = []
    this.inFlight.clear()
    this.pumping = false
    for (const timer of this.timers.values()) {
      clearTimeout(timer)
    }
    this.timers.clear()
    this.progressSignatures.clear()
  }

  /**
   * 批次取消、关闭或超时时统一收口。先同步写入批次项、账号状态和日志，
   * 再返回释放浏览器运行时的 Promise，避免进程退出途中留下“进行中/排队”。
   */
  private stopBatchForTermination(
    status: 'failed' | 'canceled',
    message: string,
    logStatus?: LoginLogEntry['status']
  ): void {
    if (!this.state) {
      return
    }
    const pendingItems = this.state.items.filter((item) => isPendingStatus(item.status))
    if (pendingItems.length === 0) {
      if (this.state.active) {
        this.stopScheduling()
        this.publish()
      }
      return
    }

    this.stopScheduling()
    const finishedAt = new Date().toISOString()
    this.state = {
      ...this.state,
      active: false,
      pending: 0,
      finishedAt,
      items: this.state.items.map((item) =>
        isPendingStatus(item.status)
          ? {
              ...item,
              status,
              message,
              manualHold: false,
              completedAt: finishedAt
            }
          : item
      )
    }
    for (const item of pendingItems) {
      const finalizedItem = this.findItem(item.accountId) ?? item
      if (status === 'canceled') {
        this.recordCanceled(finalizedItem, message)
      } else {
        this.recordInterrupted(finalizedItem, message)
      }
      if (logStatus) {
        this.writeLoginLog(finalizedItem, message, logStatus)
      }
    }
    this.publish()
  }

  private pump(generation: number): void {
    if (
      this.disposed ||
      generation !== this.generation ||
      !this.state?.active ||
      this.pumping
    ) {
      return
    }
    this.pumping = true
    try {
      while (this.inFlight.size < MAX_CONCURRENT_TABS && this.queue.length > 0) {
        const accountId = this.queue.shift()
        if (!accountId) {
          break
        }
        const item = this.findItem(accountId)
        if (!item || !isPendingStatus(item.status)) {
          continue
        }
        this.inFlight.add(accountId)
        void this.runAccount(accountId, generation).catch((error: unknown) => {
          if (generation !== this.generation) {
            return
          }
          this.markFailed(
            accountId,
            error instanceof Error ? error.message : '无法启动登录任务',
            generation
          )
        })
      }
    } finally {
      this.pumping = false
    }
  }

  private completeAccount(accountId: string, generation = this.generation): void {
    if (generation !== this.generation) {
      return
    }
    this.clearTimer(accountId)
    this.progressSignatures.delete(accountId)
    this.queue = this.queue.filter((id) => id !== accountId)
    this.inFlight.delete(accountId)
    this.noteBatchProgress(generation)
    this.pump(generation)
  }

  private noteBatchProgress(generation = this.generation): void {
    if (generation !== this.generation || !this.state?.active) {
      return
    }
    this.lastProgressAt = Date.now()
    this.scheduleBatchWatchdog(generation)
  }

  private scheduleBatchWatchdog(generation: number): void {
    this.clearBatchWatchdog()
    if (generation !== this.generation || !this.state?.active) {
      return
    }
    if (this.lastProgressAt <= 0) {
      this.lastProgressAt = Date.now()
    }
    const elapsed = Math.max(0, Date.now() - this.lastProgressAt)
    const delay = Math.max(0, BATCH_IDLE_TIMEOUT_MS - elapsed)
    const watchdog = setTimeout(() => {
      this.batchWatchdog = null
      if (generation !== this.generation || !this.state?.active) {
        return
      }
      void this.expireActiveBatch('批量登录超时，长时间没有进展，已自动结束未完成的账号', generation)
    }, delay)
    watchdog.unref()
    this.batchWatchdog = watchdog
  }

  private clearBatchWatchdog(): void {
    if (this.batchWatchdog) {
      clearTimeout(this.batchWatchdog)
      this.batchWatchdog = null
    }
  }

  private batchHasExpired(): boolean {
    if (!this.state?.active) {
      return false
    }
    if (this.lastProgressAt <= 0) {
      return false
    }
    return Date.now() - this.lastProgressAt >= BATCH_IDLE_TIMEOUT_MS
  }

  private async expireActiveBatch(reason: string, expectedGeneration?: number): Promise<void> {
    if (
      !this.state?.active ||
      (expectedGeneration !== undefined && expectedGeneration !== this.generation)
    ) {
      return
    }

    const safeReason = sanitizeLoginReason(reason, '批量登录超时')
    this.stopBatchForTermination('failed', safeReason, 'timeout')
    await this.closeRuntime()
  }

  private async runAccount(accountId: string, generation: number): Promise<void> {
    if (generation !== this.generation) {
      return
    }
    const item = this.findItem(accountId)
    if (!item || !isPendingStatus(item.status)) {
      this.completeAccount(accountId, generation)
      return
    }

    const account = this.vault.requireData().accounts.find((entry) => entry.id === accountId)
    if (!account) {
      this.markFailed(accountId, '账号不存在', generation)
      return
    }
    // 关闭了纯净浏览器模式：不启动受控浏览器，直接交给系统默认浏览器普通打开。
    // 没有调试端口就注入不了脚本，自动代填随之失效，这里只标记「待人工」。
    if (!resolvePureBrowserMode(account)) {
      await this.openPlainBrowser(accountId, account, generation)
      return
    }
    const builtin = account.loginBrowser === 'builtin'
    const openingMessage = builtin ? '正在打开内置浏览器' : '正在启动系统默认浏览器'
    this.updateItem(accountId, {
      status: 'opening',
      message: openingMessage,
      startedAt: new Date().toISOString()
    })
    this.progressSignatures.set(accountId, runningProgressSignature('opening', openingMessage))
    this.recordRunning(item, 'opening', openingMessage)
    this.armTimeout(accountId, generation)

    let host: ExternalBrowserHost | null = null
    try {
      if (!builtin) {
        const site = this.vault.requireData().sites.find((entry) => entry.id === account.siteId)
        host = await this.ensureHost(site?.startUrl, generation)
      }
    } catch (error) {
      if (generation === this.generation) {
        this.markFailed(
          accountId,
          error instanceof Error ? error.message : '共享浏览器尚未准备好',
          generation
        )
      }
      return
    }
    if (
      generation !== this.generation ||
      !isPendingStatus(this.findItem(accountId)?.status ?? 'success')
    ) {
      return
    }

    const manager = new LoginSessionManager(
      this.vault,
      this.userDataPath,
      this.browserExecutableOverride,
      this.headlessBrowser,
      (next) => this.handleLoginState(accountId, next, generation),
      host,
      this.embeddedProvider
    )
    this.managers.set(accountId, manager)

    try {
      await manager.start(accountId, 'login')
      if (
        generation === this.generation &&
        this.managers.get(accountId) === manager &&
        !this.disposed &&
        builtin
      ) {
        const label = manager.getEmbeddedLabel()
        if (label) {
          this.embeddedLabels.set(accountId, label)
          this.updateItem(accountId, { embeddedReady: true })
        }
      } else if (
        generation !== this.generation ||
        this.managers.get(accountId) !== manager ||
        this.disposed
      ) {
        const ownedManager = this.managers.get(accountId) === manager
        const label =
          manager.getEmbeddedLabel() ??
          (ownedManager ? this.embeddedLabels.get(accountId) : undefined)
        if (ownedManager) {
          this.managers.delete(accountId)
          if (this.embeddedLabels.get(accountId) === label) {
            this.embeddedLabels.delete(accountId)
          }
          if (this.activeEmbeddedAccountId === accountId) {
            this.activeEmbeddedAccountId = null
          }
        }
        void withTimeout(
          manager.close().catch(() => undefined),
          SESSION_RUNTIME_CLOSE_TIMEOUT_MS
        )
        this.closeEmbeddedLabel(label)
        return
      }
    } catch (error) {
      if (generation !== this.generation) {
        return
      }
      this.markFailed(
        accountId,
        error instanceof Error ? error.message : '无法启动浏览器',
        generation
      )
    }
  }

  /**
   * 账号关闭了「纯净浏览器模式」时的打开方式：不拉起受控 Chromium，也不连调试端口，
   * 只用系统默认浏览器打开登录页，剩下的交给用户手动完成。
   */
  private async openPlainBrowser(
    accountId: string,
    account: StoredAccount,
    generation: number
  ): Promise<void> {
    const site = this.vault.requireData().sites.find((entry) => entry.id === account.siteId)
    const startUrl = site?.startUrl?.trim()
    if (!startUrl) {
      this.markFailed(accountId, '账号缺少登录地址，请先补全', generation)
      return
    }
    this.updateItem(accountId, {
      status: 'opening',
      message: '正在用默认浏览器打开',
      startedAt: new Date().toISOString()
    })
    this.progressSignatures.set(
      accountId,
      runningProgressSignature('opening', '正在用默认浏览器打开')
    )
    this.recordRunning(this.findItem(accountId), 'opening', '正在用默认浏览器打开')
    this.armTimeout(accountId, generation)
    appendAppLog(this.userDataPath, {
      level: 'info',
      category: 'login',
      message: '纯净浏览器模式已关闭，用默认浏览器普通打开',
      details: `${account.label} · ${startUrl}`
    })
    try {
      await shell.openExternal(startUrl)
    } catch (error) {
      if (generation === this.generation) {
        this.markFailed(
          accountId,
          error instanceof Error ? error.message : '无法打开默认浏览器',
          generation
        )
      }
      return
    }
    if (generation !== this.generation) return
    this.markManual(
      accountId,
      '纯净浏览器模式已关闭，已用默认浏览器打开，请在浏览器里手动登录',
      generation,
      false
    )
  }

  private handleLoginState(
    accountId: string,
    state: LoginViewState,
    generation: number
  ): void {
    if (generation !== this.generation) {
      return
    }
    const item = this.findItem(accountId)
    if (
      !item ||
      item.status === 'success' ||
      item.status === 'failed' ||
      item.status === 'canceled' ||
      (item.status === 'manual' && state.status !== 'authenticated')
    ) {
      return
    }

    if (state.status === 'authenticated') {
      this.clearTimer(accountId)
      this.progressSignatures.delete(accountId)
      void this.managers.get(accountId)?.setAutomationActive(false)
      const safeReason = sanitizeLoginReason(state.message || '登录成功', '登录成功')
      this.recordOutcome(item, 'success', safeReason)
      this.updateItem(accountId, {
        status: 'success',
        message: safeReason,
        manualHold: false,
        completedAt: new Date().toISOString()
      })
      this.writeLoginLog(item, safeReason, 'success')
      this.completeAccount(accountId, generation)
      return
    }

    if (state.status === 'error') {
      this.markFailed(accountId, state.message || '默认浏览器发生错误', generation)
      return
    }

    if (state.status === 'awaiting_manual_challenge' || state.status === 'needs_action') {
      this.markManual(accountId, state.message || '需要人工处理', generation)
      return
    }

    const status = mapRunningStatus(state.status)
    if (status) {
      const message = state.message || '正在处理登录页面'
      const signature = runningProgressSignature(status, message)
      if (this.progressSignatures.get(accountId) === signature) {
        return
      }
      this.progressSignatures.set(accountId, signature)
      this.armTimeout(accountId, generation)
      this.updateItem(accountId, {
        status,
        message
      })
      this.recordRunning(item, status, message)
    }
  }

  setEmbeddedBounds(bounds: EmbeddedBrowserBounds): void {
    const accountId =
      this.activeEmbeddedAccountId ??
      [...this.embeddedLabels.keys()].find(
        (id) => this.findItem(id)?.status !== 'queued'
      ) ??
      null
    if (!accountId) return
    const label = this.embeddedLabels.get(accountId)
    if (label) this.embeddedProvider?.setBounds(label, bounds)
  }

  setEmbeddedActive(accountId: string): void {
    const next = this.embeddedLabels.get(accountId)
    if (!next) return
    for (const [id, label] of this.embeddedLabels) {
      if (id !== accountId) this.embeddedProvider?.hide(label)
    }
    this.activeEmbeddedAccountId = accountId
    this.embeddedProvider?.show(next)
    this.embeddedProvider?.focus(next)
  }

  closeEmbeddedTabs(): void {
    for (const label of this.embeddedLabels.values()) {
      this.embeddedProvider?.close(label)
    }
    this.embeddedLabels.clear()
    this.activeEmbeddedAccountId = null
  }

  forgetEmbeddedLabel(label: string): void {
    for (const [accountId, currentLabel] of this.embeddedLabels) {
      if (currentLabel !== label) continue
      this.embeddedLabels.delete(accountId)
      if (this.activeEmbeddedAccountId === accountId) {
        this.activeEmbeddedAccountId = null
      }
    }
  }

  private abortAccountRuntime(accountId: string): void {
    const manager = this.managers.get(accountId)
    const label = this.embeddedLabels.get(accountId) ?? manager?.getEmbeddedLabel() ?? undefined
    this.managers.delete(accountId)
    this.embeddedLabels.delete(accountId)
    if (this.activeEmbeddedAccountId === accountId) {
      this.activeEmbeddedAccountId = null
    }
    if (manager) {
      void withTimeout(
        manager.close().catch(() => undefined),
        SESSION_RUNTIME_CLOSE_TIMEOUT_MS
      )
    }
    this.closeEmbeddedLabel(label)
  }

  private closeEmbeddedLabel(label: string | undefined): void {
    if (!label) return
    try {
      this.embeddedProvider?.close(label)
    } catch {
      // 浏览器标签可能已由用户手动关闭。
    }
  }

  private armTimeout(accountId: string, generation = this.generation): void {
    this.clearTimer(accountId)
    const timer = setTimeout(() => {
      this.timers.delete(accountId)
      if (generation !== this.generation) {
        return
      }
      const item = this.findItem(accountId)
      if (!item || !isPendingStatus(item.status)) {
        return
      }
      this.markFailed(
        accountId,
        `登录状态在 ${Math.round(LOGIN_TIMEOUT_MS / 1000)} 秒内没有进展，请检查浏览器页面`,
        generation
      )
    }, LOGIN_TIMEOUT_MS)
    timer.unref()
    this.timers.set(accountId, timer)
  }

  private clearTimer(accountId: string): void {
    const timer = this.timers.get(accountId)
    if (timer) {
      clearTimeout(timer)
      this.timers.delete(accountId)
    }
  }

  private markFailed(accountId: string, reason: string, generation = this.generation): void {
    if (generation !== this.generation) {
      return
    }
    const item = this.findItem(accountId)
    if (!item || !isPendingStatus(item.status)) {
      return
    }
    this.clearTimer(accountId)
    this.progressSignatures.delete(accountId)
    const status = reason.includes('超时') ? 'timeout' : 'error'
    const safeReason = sanitizeLoginReason(reason, status === 'timeout' ? '登录超时' : '登录失败')
    const output = this.recordOutcome(item, 'failed', safeReason)
    const escalated = output?.manualHold === true
    const message = escalated
      ? `连续 ${output?.consecutiveFailures ?? this.failureThreshold} 次登录失败，已转人工处理：${safeReason}`
      : safeReason
    this.updateItem(accountId, {
      status: escalated ? 'manual' : 'failed',
      message,
      manualHold: escalated,
      completedAt: new Date().toISOString()
    })
    this.writeLoginLog(item, message, escalated ? 'manual' : status)
    this.abortAccountRuntime(accountId)
    this.completeAccount(accountId, generation)
  }

  private markManual(
    accountId: string,
    reason: string,
    generation = this.generation,
    countFailure = true
  ): void {
    if (generation !== this.generation) {
      return
    }
    const item = this.findItem(accountId)
    if (!item || !isPendingStatus(item.status)) {
      return
    }
    this.clearTimer(accountId)
    this.progressSignatures.delete(accountId)
    void this.managers.get(accountId)?.setAutomationActive(false).catch(() => undefined)
    const safeReason = sanitizeLoginReason(reason, '需要人工处理')
    let message = safeReason
    let manualHold = false
    if (countFailure) {
      const output = this.recordOutcome(item, 'manual', safeReason)
      manualHold = output?.manualHold === true
      if (output?.manualHold === true) {
        message = `连续 ${output.consecutiveFailures} 次未成功，已转人工处理：${safeReason}`
      }
    } else {
      manualHold = this.recordNeedsAction(item, safeReason)?.manualHold === true
    }
    this.updateItem(accountId, {
      status: 'manual',
      message,
      manualHold,
      completedAt: new Date().toISOString()
    })
    this.writeLoginLog(item, message, 'manual')
    this.completeAccount(accountId, generation)
  }

  private recordRunning(
    item: LoginBatchItem | null | undefined,
    state: AccountLoginRunningState,
    message: string
  ): void {
    if (!item) return
    this.accountStatuses?.recordRunning({
      accountId: item.accountId,
      accountLabel: item.accountLabel,
      siteId: item.siteId,
      siteName: item.siteName,
      groupName: item.groupName,
      state,
      message,
      batchId: this.state?.batchId
    })
  }

  private recordOutcome(
    item: LoginBatchItem,
    outcome: AccountLoginOutcome,
    message: string
  ): AccountLoginStatus | null {
    if (!this.accountStatuses) return null
    return this.accountStatuses.recordOutcome(
      {
        accountId: item.accountId,
        accountLabel: item.accountLabel,
        siteId: item.siteId,
        siteName: item.siteName,
        groupName: item.groupName,
        outcome,
        message,
        batchId: this.state?.batchId
      },
      this.failureThreshold
    )
  }

  private recordNeedsAction(
    item: LoginBatchItem,
    message: string
  ): AccountLoginStatus | null {
    return this.accountStatuses?.recordNeedsAction(
      {
        accountId: item.accountId,
        accountLabel: item.accountLabel,
        siteId: item.siteId,
        siteName: item.siteName,
        groupName: item.groupName,
        message,
        batchId: this.state?.batchId
      },
      message
    ) ?? null
  }

  private recordCanceled(item: LoginBatchItem, message: string): void {
    this.accountStatuses?.recordCanceled(
      {
        accountId: item.accountId,
        accountLabel: item.accountLabel,
        siteId: item.siteId,
        siteName: item.siteName,
        groupName: item.groupName,
        message,
        batchId: this.state?.batchId
      },
      message
    )
  }

  private recordInterrupted(item: LoginBatchItem, message: string): void {
    this.accountStatuses?.recordInterrupted(
      {
        accountId: item.accountId,
        accountLabel: item.accountLabel,
        siteId: item.siteId,
        siteName: item.siteName,
        groupName: item.groupName,
        message,
        batchId: this.state?.batchId
      },
      message
    )
  }

  private writeLoginLog(
    item: LoginBatchItem,
    reason: string,
    status: LoginLogEntry['status']
  ): void {
    const key = `${this.state?.batchId ?? ''}:${item.accountId}`
    const existing = this.loggedResults.get(key)
    const entry: LoginLogEntry = {
      id: existing?.id ?? randomUUID(),
      timestamp: new Date().toISOString(),
      batchId: this.state?.batchId ?? '',
      accountId: item.accountId,
      siteId: item.siteId,
      accountLabel: item.accountLabel,
      siteName: item.siteName,
      groupName: item.groupName,
      status,
      reason
    }
    if (existing) {
      // 同一次登录先暂停等人工、随后验证码 watcher 把它救回来时，改写原来那行而不是再追加一条。
      if (existing.status === status || existing.status === 'success') {
        return
      }
      if (!this.rewriteLoginLog(entry)) {
        this.appendLoginLog(entry)
      }
      existing.status = status
      return
    }
    this.loggedResults.set(key, { id: entry.id, status })
    this.appendLoginLog(entry)
  }

  private appendLoginLog(entry: LoginLogEntry): void {
    try {
      const directory = join(this.userDataPath, 'logs')
      const path = failureLogPath(this.userDataPath)
      mkdirSync(directory, { recursive: true })
      if (existsAndIsLarge(path)) {
        rmSync(path, { force: true })
      }
      appendFileSync(path, `${JSON.stringify(entry)}\n`, { encoding: 'utf8', mode: 0o600 })
    } catch {
      // Login logging must never turn a login result into an app crash.
    }
  }

  private rewriteLoginLog(next: LoginLogEntry): boolean {
    const path = failureLogPath(this.userDataPath)
    try {
      const lines = readFileSync(path, 'utf8')
        .split(/\r?\n/)
        .filter((line) => line.trim())
      let replaced = false
      const updated = lines.map((line) => {
        const entry = parseLoginLogLine(line)
        if (!entry || entry.id !== next.id) {
          return line
        }
        replaced = true
        return JSON.stringify(next)
      })
      if (!replaced) {
        return false
      }
      const tempPath = `${path}.${process.pid}.tmp`
      writeFileSync(tempPath, `${updated.join('\n')}\n`, { encoding: 'utf8', mode: 0o600 })
      renameSync(tempPath, path)
      return true
    } catch {
      return false
    }
  }

  private updateItem(accountId: string, patch: Partial<LoginBatchItem>): void {
    if (!this.state) {
      return
    }
    const previous = this.findItem(accountId)
    this.state.items = this.state.items.map((item) =>
      item.accountId === accountId ? { ...item, ...patch } : item
    )
    this.publish()
    const meaningfullyChanged =
      Boolean(previous) &&
      ((patch.status !== undefined && patch.status !== previous?.status) ||
        (patch.message !== undefined && patch.message !== previous?.message))
    if (meaningfullyChanged) {
      this.noteBatchProgress()
    }
  }

  private publish(): void {
    if (!this.state) {
      return
    }
    const pending = this.state.items.filter((item) => isPendingStatus(item.status)).length
    const success = this.state.items.filter((item) => item.status === 'success').length
    const failed = this.state.items.filter(
      (item) => item.status === 'failed' || item.status === 'manual'
    ).length
    const manual = this.state.items.filter((item) => item.status === 'manual').length
    const canceled = this.state.items.filter((item) => item.status === 'canceled').length
    const active = pending > 0
    this.state = {
      ...this.state,
      active,
      pending,
      success,
      failed,
      manual,
      canceled,
      finishedAt:
        !active && !this.state.finishedAt ? new Date().toISOString() : this.state.finishedAt
    }
    if (!active) {
      this.clearBatchWatchdog()
      this.queue = []
      this.inFlight.clear()
      this.progressSignatures.clear()
      for (const timer of this.timers.values()) {
        clearTimeout(timer)
      }
      this.timers.clear()
    }
    if (!this.suppressStateNotifications) {
      this.onState(structuredClone(this.state))
    }
    if (!active) {
      this.accountStatuses?.recoverInterrupted(INTERRUPTED_MESSAGE)
    }
  }

  private findItem(accountId: string): LoginBatchItem | undefined {
    return this.state?.items.find((item) => item.accountId === accountId)
  }

  private async ensureHost(
    initialUrl?: string,
    expectedGeneration = this.generation
  ): Promise<ExternalBrowserHost> {
    if (expectedGeneration !== this.generation || this.disposed) {
      throw new Error('批量登录任务已结束')
    }
    const browserInfo = discoverDefaultBrowser(this.browserExecutableOverride)
    assertChromiumBrowser(browserInfo)
    const executableKey = browserInfo.executablePath.toLowerCase()
    if (this.state?.active && this.hostFailure?.generation === expectedGeneration &&
        this.hostFailure.revision === this.browserRevision &&
        this.hostFailure.executableKey === executableKey) {
      throw this.hostFailure.error
    }
    if (this.host && !this.host.isClosed() && this.hostExecutableKey === executableKey) {
      return this.host
    }
    const differentActiveHost = Boolean(this.host && !this.host.isClosed())
    if (this.host && !this.host.isClosed()) this.retiredHosts.set(this.hostExecutableKey, this.host)
    this.host = null
    const matchingHost = this.retiredHosts.get(executableKey)
    if (matchingHost) {
      this.retiredHosts.delete(executableKey)
      if (!matchingHost.isClosed()) {
        this.host = matchingHost
        this.hostExecutableKey = executableKey
        return matchingHost
      }
    }
    if (this.hostStart?.generation === expectedGeneration && this.hostStart.revision === this.browserRevision && this.hostStart.executableKey === executableKey) {
      return this.hostStart.promise
    }

    const revision = this.browserRevision
    const start = (async () => {
      const browserKey = createHash('sha256').update(executableKey).digest('hex').slice(0, 16)
      const isolated = browserProfileDirectory(this.userDataPath, `personal-${browserKey}`)
      let profile = await prepareUserBrowserProfile(
        browserInfo,
        revision > 0 || differentActiveHost || this.retiredHosts.size > 0 || existsSync(isolated)
          ? isolated
          : browserProfileDirectory(this.userDataPath, 'personal')
      )
      const launch = () => ExternalBrowserHost.launch({
        browser: browserInfo,
        profileDirectory: profile.profileDirectory,
        headless: this.headlessBrowser,
        proxy: this.vault.getSettings().proxy,
        trustedCertificateSpkiList: this.vault.getSettings().trustedCertificateSpki,
        initialUrl,
        // 走到这里说明本次批量里都是开启纯净模式的账号：受控浏览器一定带调试端口。
        pureMode: true
      })
      let host: ExternalBrowserHost
      try {
        host = await launch()
      } catch (error) {
        // Chromium may exit with code 21 when another process owns the profile.
        // Retry once with a separate managed profile; leave the old windows intact.
        if (!(error instanceof BrowserStartupExitedError) || error.exitCode !== 21 ||
            this.disposed || expectedGeneration !== this.generation || revision !== this.browserRevision) throw error
        const fallbackKey = createHash('sha256').update(randomUUID()).digest('hex').slice(0, 16)
        profile = await prepareUserBrowserProfile(
          browserInfo,
          browserProfileDirectory(this.userDataPath, `personal-${fallbackKey}`)
        )
        host = await launch()
      }
      if (this.disposed || expectedGeneration !== this.generation || revision !== this.browserRevision || (this.hostStart && this.hostStart.executableKey !== executableKey)) {
        await host.close().catch(() => undefined)
        throw new Error(revision !== this.browserRevision ? '登录浏览器已更改，请重试' : '批量登录任务已结束')
      }
      this.host = host
      this.hostExecutableKey = executableKey
      return host
    })()
    const entry = { generation: expectedGeneration, revision, executableKey, promise: start }
    this.hostStart = entry
    try {
      return await start
    } catch (error) {
      if (this.state?.active && !this.disposed && expectedGeneration === this.generation && revision === this.browserRevision) {
        this.hostFailure = { generation: expectedGeneration, revision, executableKey, error }
      }
      throw error
    } finally {
      if (this.hostStart === entry) {
        this.hostStart = null
      }
    }
  }

  private closeRuntime(): Promise<void> {
    if (this.closingRuntime) {
      return this.closingRuntime
    }
    const operation = this.performCloseRuntime()
    this.closingRuntime = operation
    const clear = (): void => {
      if (this.closingRuntime === operation) {
        this.closingRuntime = null
      }
    }
    void operation.then(clear, clear)
    return operation
  }

  private async performCloseRuntime(): Promise<void> {
    this.stopScheduling()
    this.activeBatchAccountIds.clear()
    this.activeEmbeddedAccountId = null
    const managers = [...this.managers.values()]
    const labels = new Set(this.embeddedLabels.values())
    for (const manager of managers) {
      const label = manager.getEmbeddedLabel()
      if (label) labels.add(label)
    }
    const host = this.host
    const retiredHosts = [...this.retiredHosts.values()]
    this.retiredHosts.clear()
    const pendingHostStart = this.hostStart?.promise
    this.managers.clear()
    this.embeddedLabels.clear()
    this.host = null
    this.hostStart = null
    for (const label of labels) {
      this.closeEmbeddedLabel(label)
    }
    await Promise.allSettled([
      ...managers.map((manager) =>
        withTimeout(manager.close().catch(() => undefined), SESSION_RUNTIME_CLOSE_TIMEOUT_MS)
      ),
      ...(host
        ? [
            withTimeout(
              host.close().catch(() => undefined),
              SESSION_RUNTIME_CLOSE_TIMEOUT_MS
            )
          ]
        : []),
      ...retiredHosts.map((oldHost) =>
        withTimeout(oldHost.close().catch(() => undefined), SESSION_RUNTIME_CLOSE_TIMEOUT_MS)
      ),
      ...(pendingHostStart
        ? [
            withTimeout(
              pendingHostStart.catch(() => undefined),
              SESSION_RUNTIME_CLOSE_TIMEOUT_MS
            )
          ]
        : [])
    ])
  }
}

export function failureLogPath(userDataPath: string): string {
  return join(userDataPath, 'logs', 'login-failures.jsonl')
}

export function readLoginLogs(
  userDataPath: string,
  query: LoginLogQuery = {},
  limit = 1000
): LoginLogEntry[] {
  const path = failureLogPath(userDataPath)
  let content = ''
  try {
    content = readFileSync(path, 'utf8')
  } catch {
    return []
  }

  const querySiteName = normalizeFilter(query.siteName)
  const queryGroup = normalizeFilter(query.groupName)
  const entries = parseLoginLogLines(content).filter((entry) => {
    if (query.date && localDateKey(entry.timestamp) !== query.date) return false
    if (query.siteId && entry.siteId !== query.siteId) {
      if (!querySiteName || entry.siteName !== querySiteName) return false
    }
    if (querySiteName && entry.siteName !== querySiteName) return false
    if (queryGroup && entry.groupName !== queryGroup) return false
    if (query.status && entry.status !== query.status) return false
    return true
  })
  return entries.slice(-Math.max(1, Math.min(limit, 1000))).reverse()
}

export function readFailureLogs(userDataPath: string, limit = 200): LoginLogEntry[] {
  return readLoginLogs(userDataPath, {}, limit).filter((entry) => entry.status !== 'success')
}

export function deleteLoginLogs(userDataPath: string, ids: string[]): number {
  const path = failureLogPath(userDataPath)
  let content = ''
  try {
    content = readFileSync(path, 'utf8')
  } catch {
    return 0
  }

  const idSet = new Set(ids)
  const lines = content.split(/\r?\n/)
  const kept: string[] = []
  let deleted = 0
  for (const line of lines) {
    if (!line.trim()) {
      continue
    }
    const entry = parseLoginLogLine(line)
    if (entry && idSet.has(entry.id)) {
      deleted += 1
    } else {
      kept.push(line)
    }
  }

  if (deleted > 0) {
    const tempPath = `${path}.${process.pid}.tmp`
    writeFileSync(tempPath, kept.length > 0 ? `${kept.join('\n')}\n` : '', {
      encoding: 'utf8',
      mode: 0o600
    })
    renameSync(tempPath, path)
  }
  return deleted
}

function parseLoginLogLines(content: string): LoginLogEntry[] {
  const entries: LoginLogEntry[] = []
  for (const line of content.split(/\r?\n/)) {
    const entry = parseLoginLogLine(line)
    if (entry) entries.push(entry)
  }
  return entries
}

function parseLoginLogLine(line: string): LoginLogEntry | null {
  if (!line.trim()) return null
  try {
    const value = JSON.parse(line) as Partial<LoginLogEntry>
    if (
      typeof value.timestamp !== 'string' ||
      typeof value.batchId !== 'string' ||
      typeof value.accountId !== 'string' ||
      typeof value.accountLabel !== 'string' ||
      typeof value.siteName !== 'string' ||
      !['success', 'error', 'timeout', 'manual'].includes(value.status ?? '') ||
      typeof value.reason !== 'string'
    ) {
      return null
    }
    const siteId =
      typeof value.siteId === 'string' && value.siteId.trim()
        ? value.siteId.slice(0, 128)
        : ''
    const fallbackId = [
      value.timestamp,
      value.batchId,
      value.accountId,
      siteId,
      value.siteName
    ].join(':')
    return {
      id:
        typeof value.id === 'string' && value.id.trim()
          ? value.id.slice(0, 256)
          : `legacy-${stableHash(fallbackId)}`,
      timestamp: value.timestamp,
      batchId: value.batchId.slice(0, 128),
      accountId: value.accountId.slice(0, 128),
      siteId,
      accountLabel: value.accountLabel.slice(0, 80),
      siteName: value.siteName.slice(0, 80),
      groupName:
        typeof value.groupName === 'string' && value.groupName.trim()
          ? value.groupName.trim().slice(0, 40)
          : '未分组',
      status: value.status as LoginLogEntry['status'],
      reason: sanitizeLoginReason(
        value.reason,
        value.status === 'success' ? '登录成功' : '登录失败'
      )
    }
  } catch {
    return null
  }
}

function normalizeFilter(value: string | undefined): string {
  return value?.trim() ?? ''
}

function localDateKey(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function stableHash(value: string): string {
  let left = 0x811c9dc5
  let right = 0x01000193
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    left = Math.imul(left ^ code, 0x01000193) >>> 0
    right = Math.imul(right ^ code, 0x85ebca6b) >>> 0
  }
  return `${left.toString(16).padStart(8, '0')}${right.toString(16).padStart(8, '0')}`
}

function mapRunningStatus(status: LoginStatus): AccountLoginRunningState | null {
  switch (status) {
    case 'opening':
      return 'opening'
    case 'filling':
      return 'filling'
    case 'submitting':
      return 'submitting'
    default:
      return null
  }
}

function isPendingStatus(status: LoginBatchItemStatus): boolean {
  return ['queued', 'opening', 'filling', 'submitting'].includes(status)
}

function runningProgressSignature(status: AccountLoginRunningState, message: string): string {
  return `${status}|${message}`
}

async function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<void> {
  let timer: NodeJS.Timeout | null = null
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, milliseconds)
        timer.unref()
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function sanitizeLoginReason(value: string, fallback: string): string {
  return value
    .replace(/https?:\/\/[^\s]+/gi, '[地址已隐藏]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 300) || fallback
}

function existsAndIsLarge(path: string): boolean {
  try {
    return statSync(path).size >= MAX_FAILURE_LOG_BYTES
  } catch {
    return false
  }
}
