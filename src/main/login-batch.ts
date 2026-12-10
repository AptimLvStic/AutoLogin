import {
  appendFileSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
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
import { ExternalBrowserHost } from './external-browser'
import { browserProfileDirectory } from './session-index'
import { VaultManager } from './vault'
import type { AccountLoginStatusStore, AccountLoginRunningState, AccountLoginOutcome } from './account-login-status'
import type { AccountLoginStatus } from '@shared/types'

const MAX_CONCURRENT_TABS = 3
const LOGIN_TIMEOUT_MS = 30_000
const BATCH_TIMEOUT_MS = LOGIN_TIMEOUT_MS + 15_000
const MAX_FAILURE_LOG_BYTES = 2 * 1024 * 1024
const SESSION_RUNTIME_CLOSE_TIMEOUT_MS = 5_000

export class LoginBatchManager {
  private state: LoginBatchState | null = null
  private readonly managers = new Map<string, LoginSessionManager>()
  private readonly embeddedLabels = new Map<string, string>()
  private activeEmbeddedAccountId: string | null = null
  private readonly timers = new Map<string, NodeJS.Timeout>()
  private readonly loggedResults = new Map<string, { id: string; status: LoginLogEntry['status'] }>()
  private readonly activeBatchAccountIds = new Set<string>()
  private host: ExternalBrowserHost | null = null
  private hostStart: Promise<ExternalBrowserHost> | null = null
  private queue: string[] = []
  private running = 0
  private disposed = false
  private generation = 0
  private batchWatchdog: NodeJS.Timeout | null = null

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
    this.browserExecutableOverride = path
  }

  getState(): LoginBatchState | null {
    return this.state ? structuredClone(this.state) : null
  }

  async start(accountIds: string[]): Promise<LoginBatchState> {
    if (this.state?.active && this.batchHasExpired()) {
      await this.expireActiveBatch('批量登录超时，已自动结束未完成的账号')
    }
    if (this.state?.active) {
      throw new Error('已有批量登录任务正在进行')
    }

    const data = this.vault.requireData()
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
    this.disposed = false
    for (const accountId of uniqueIds) {
      await this.detachAccount(accountId)
    }

    const startedAt = new Date().toISOString()
    this.loggedResults.clear()
    this.activeBatchAccountIds.clear()
    for (const accountId of uniqueIds) this.activeBatchAccountIds.add(accountId)
    this.queue = accounts.map(({ account }) => account.id)
    this.running = 0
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
      if (!this.accountStatuses?.isHeld(item.accountId)) continue
      item.status = 'manual'
      item.message = '连续 3 次登录失败，已转人工处理'
      item.completedAt = startedAt
      this.writeLoginLog(item, item.message, 'manual')
    }
    this.queue = this.state.items
      .filter((item) => item.status === 'queued')
      .map((item) => item.accountId)
    for (const item of this.state.items) {
      if (item.status === 'queued') this.recordRunning(item, 'queued', '等待打开')
    }
    this.publish()
    this.scheduleBatchWatchdog(generation)
    this.pump(generation)
    return this.getState()!
  }

  async cancel(): Promise<LoginBatchState> {
    if (!this.state) {
      throw new Error('没有可中断的批量登录任务')
    }
    if (!this.state.active) {
      return this.getState()!
    }

    const canceledAt = new Date().toISOString()
    this.state = {
      ...this.state,
      active: false,
      pending: 0,
      canceled: this.state.items.filter((item) => isPendingStatus(item.status)).length + this.state.canceled,
      finishedAt: canceledAt,
      items: this.state.items.map((item) =>
        isPendingStatus(item.status)
          ? {
              ...item,
              status: 'canceled',
              message: '已手动中断',
              completedAt: canceledAt
            }
          : item
      )
    }
    this.queue = []
    await this.closeRuntime()
    this.publish()
    return this.getState()!
  }

  async clearSession(accountId: string): Promise<void> {
    await withTimeout(this.closeRuntime(), SESSION_RUNTIME_CLOSE_TIMEOUT_MS)
    await Promise.all([
      clearManagedSessionDirectoriesWithRetry(this.userDataPath, 'personal'),
      clearManagedSessionDirectoriesWithRetry(this.userDataPath, 'batch')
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
    this.clearTimer(accountId)
    this.activeBatchAccountIds.delete(accountId)
    const manager = this.managers.get(accountId)
    this.managers.delete(accountId)
    if (manager) {
      await manager.close()
    }
    const label = this.embeddedLabels.get(accountId)
    this.embeddedLabels.delete(accountId)
    if (!manager && label) this.embeddedProvider?.close(label)
    if (this.activeEmbeddedAccountId === accountId) {
      this.activeEmbeddedAccountId = null
    }
  }

  private async detachAccount(accountId: string): Promise<void> {
    this.clearTimer(accountId)
    this.activeBatchAccountIds.delete(accountId)
    const manager = this.managers.get(accountId)
    this.managers.delete(accountId)
    if (manager) {
      await manager.detach()
    }
    const label = this.embeddedLabels.get(accountId)
    this.embeddedLabels.delete(accountId)
    if (!manager && label) this.embeddedProvider?.close(label)
  }

  async close(): Promise<void> {
    this.disposed = true
    this.clearBatchWatchdog()
    await this.closeRuntime()
    if (this.state?.active) {
      this.state = {
        ...this.state,
        active: false,
        pending: 0,
        finishedAt: new Date().toISOString()
      }
      this.onState(structuredClone(this.state))
    }
  }

  private pump(generation: number): void {
    if (
      this.disposed ||
      generation !== this.generation ||
      !this.state?.active
    ) {
      return
    }
    while (this.running < MAX_CONCURRENT_TABS && this.queue.length > 0) {
      const accountId = this.queue.shift()
      if (!accountId) {
        break
      }
      this.running += 1
      void this.runAccount(accountId, generation).finally(() => {
        if (generation !== this.generation) {
          return
        }
        this.running = Math.max(0, this.running - 1)
        this.pump(generation)
      })
    }
  }

  private scheduleBatchWatchdog(generation: number): void {
    this.clearBatchWatchdog()
    const startedAt = Date.parse(this.state?.startedAt ?? '')
    const elapsed = Number.isFinite(startedAt) ? Date.now() - startedAt : 0
    const delay = Math.max(0, BATCH_TIMEOUT_MS - Math.max(0, elapsed))
    const watchdog = setTimeout(() => {
      this.batchWatchdog = null
      if (generation !== this.generation || !this.state?.active) {
        return
      }
      void this.expireActiveBatch('批量登录超时，已自动结束未完成的账号')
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
    const startedAt = Date.parse(this.state.startedAt)
    return Number.isFinite(startedAt) && Date.now() - startedAt >= BATCH_TIMEOUT_MS
  }

  private async expireActiveBatch(reason: string): Promise<void> {
    if (!this.state?.active) {
      return
    }

    const finishedAt = new Date().toISOString()
    const safeReason = sanitizeLoginReason(reason, '批量登录超时')
    const pendingItems = this.state.items.filter((item) => isPendingStatus(item.status))
    this.clearBatchWatchdog()
    this.generation += 1
    this.queue = []
    this.running = 0

    this.state = {
      ...this.state,
      active: false,
      pending: 0,
      finishedAt,
      items: this.state.items.map((item) =>
        isPendingStatus(item.status)
          ? {
              ...item,
              status: 'failed',
              message: safeReason,
              completedAt: finishedAt
            }
          : item
      )
    }
    for (const item of pendingItems) {
      this.writeLoginLog(item, safeReason, 'timeout')
    }
    this.publish()
  }

  private async runAccount(accountId: string, generation: number): Promise<void> {
    if (generation !== this.generation) {
      return
    }
    const item = this.findItem(accountId)
    if (
      !item ||
      item.status === 'success' ||
      item.status === 'failed' ||
      item.status === 'canceled' ||
      item.status === 'manual'
    ) {
      return
    }

    const account = this.vault.requireData().accounts.find((entry) => entry.id === accountId)
    if (!account) {
      this.markFailed(accountId, '账号不存在')
      return
    }
    // 关闭了纯净浏览器模式：不启动受控浏览器，直接交给系统默认浏览器普通打开。
    // 没有调试端口就注入不了脚本，自动代填随之失效，这里只标记「待人工」。
    if (!resolvePureBrowserMode(account)) {
      await this.openPlainBrowser(accountId, account, generation)
      return
    }
    const builtin = account.loginBrowser === 'builtin'
    this.updateItem(accountId, {
      status: 'opening',
      message: builtin ? '正在打开内置浏览器' : '正在启动系统默认浏览器',
      startedAt: new Date().toISOString()
    })
    this.recordRunning(item, 'opening', builtin ? '正在打开内置浏览器' : '正在启动系统默认浏览器')
    this.armTimeout(accountId)

    let host: ExternalBrowserHost | null = null
    try {
      if (!builtin) {
        host = await this.ensureHost()
      }
    } catch (error) {
      if (generation === this.generation) {
        this.markFailed(
          accountId,
          error instanceof Error ? error.message : '共享浏览器尚未准备好'
        )
      }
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
      if (builtin) {
        const label = manager.getEmbeddedLabel()
        if (label) {
          this.embeddedLabels.set(accountId, label)
          this.updateItem(accountId, { embeddedReady: true })
        }
      }
    } catch (error) {
      if (generation !== this.generation) {
        return
      }
      this.markFailed(
        accountId,
        error instanceof Error ? error.message : '无法启动浏览器'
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
      this.markFailed(accountId, '账号缺少登录地址，请先补全')
      return
    }
    this.updateItem(accountId, {
      status: 'opening',
      message: '正在用默认浏览器打开',
      startedAt: new Date().toISOString()
    })
    this.recordRunning(this.findItem(accountId), 'opening', '正在用默认浏览器打开')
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
          error instanceof Error ? error.message : '无法打开默认浏览器'
        )
      }
      return
    }
    if (generation !== this.generation) return
    this.markManual(
      accountId,
      '纯净浏览器模式已关闭，已用默认浏览器打开，请在浏览器里手动登录'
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
      void this.managers.get(accountId)?.setAutomationActive(false)
      const safeReason = sanitizeLoginReason(state.message || '登录成功', '登录成功')
      this.updateItem(accountId, {
        status: 'success',
        message: safeReason,
        completedAt: new Date().toISOString()
      })
      this.recordOutcome(item, 'success', safeReason)
      this.writeLoginLog(item, safeReason, 'success')
      return
    }

    if (state.status === 'error') {
      void this.managers.get(accountId)?.setAutomationActive(false)
      this.markFailed(accountId, state.message || '默认浏览器发生错误')
      return
    }

    if (state.status === 'awaiting_manual_challenge' || state.status === 'needs_action') {
      this.markManual(accountId, state.message || '需要人工处理')
      return
    }

    const status = mapRunningStatus(state.status)
    if (status) {
      this.updateItem(accountId, {
        status,
        message: state.message || '正在处理登录页面'
      })
      this.recordRunning(item, status, state.message || '正在处理登录页面')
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

  private armTimeout(accountId: string): void {
    this.clearTimer(accountId)
    const timer = setTimeout(() => {
      const item = this.findItem(accountId)
      if (
        !item ||
        item.status === 'success' ||
        item.status === 'failed' ||
        item.status === 'canceled'
      ) {
        return
      }
      this.markFailed(accountId, '登录状态在 30 秒内未确认，请检查浏览器页面')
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

  private markFailed(accountId: string, reason: string): void {
    const item = this.findItem(accountId)
    if (
      !item ||
      item.status === 'success' ||
      item.status === 'failed' ||
      item.status === 'canceled'
    ) {
      return
    }
    this.clearTimer(accountId)
    void this.managers.get(accountId)?.setAutomationActive(false)
    const status = reason.includes('超时') ? 'timeout' : 'error'
    const safeReason = sanitizeLoginReason(reason, status === 'timeout' ? '登录超时' : '登录失败')
    const output = this.recordOutcome(item, 'failed', safeReason)
    const escalated = output?.manualHold === true
    const message = escalated
      ? `连续 ${output?.consecutiveFailures ?? 3} 次登录失败，已转人工处理：${safeReason}`
      : safeReason
    this.updateItem(accountId, {
      status: escalated ? 'manual' : 'failed',
      message,
      completedAt: new Date().toISOString()
    })
    this.writeLoginLog(item, message, escalated ? 'manual' : status)
  }

  private markManual(accountId: string, reason: string): void {
    const item = this.findItem(accountId)
    if (
      !item ||
      item.status === 'success' ||
      item.status === 'failed' ||
      item.status === 'canceled' ||
      item.status === 'manual'
    ) {
      return
    }
    this.clearTimer(accountId)
    const safeReason = sanitizeLoginReason(reason, '需要人工处理')
    const output = this.recordOutcome(item, 'manual', safeReason)
    const message =
      output?.manualHold === true
        ? `连续 ${output.consecutiveFailures} 次未成功，已转人工处理：${safeReason}`
        : safeReason
    this.updateItem(accountId, {
      status: 'manual',
      message,
      completedAt: new Date().toISOString()
    })
    this.writeLoginLog(item, message, 'manual')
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
    return this.accountStatuses.recordOutcome({
      accountId: item.accountId,
      accountLabel: item.accountLabel,
      siteId: item.siteId,
      siteName: item.siteName,
      groupName: item.groupName,
      outcome,
      message,
      batchId: this.state?.batchId
    })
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
    this.state.items = this.state.items.map((item) =>
      item.accountId === accountId ? { ...item, ...patch } : item
    )
    this.publish()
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
    }
    this.onState(structuredClone(this.state))
  }

  private findItem(accountId: string): LoginBatchItem | undefined {
    return this.state?.items.find((item) => item.accountId === accountId)
  }

  private async ensureHost(initialUrl?: string): Promise<ExternalBrowserHost> {
    if (this.host && !this.host.isClosed()) {
      return this.host
    }
    if (this.hostStart) {
      return this.hostStart
    }

    const start = (async () => {
      const browserInfo = discoverDefaultBrowser(this.browserExecutableOverride)
      assertChromiumBrowser(browserInfo)
      const profile = await prepareUserBrowserProfile(
        browserInfo,
        browserProfileDirectory(this.userDataPath, 'personal')
      )
      const host = await ExternalBrowserHost.launch({
        browser: browserInfo,
        profileDirectory: profile.profileDirectory,
        headless: this.headlessBrowser,
        proxy: this.vault.getSettings().proxy,
        trustedCertificateSpkiList: this.vault.getSettings().trustedCertificateSpki,
        initialUrl,
        // 走到这里说明本次批量里都是开启纯净模式的账号：受控浏览器一定带调试端口。
        pureMode: true
      })
      this.host = host
      return host
    })()
    this.hostStart = start
    try {
      return await start
    } finally {
      if (this.hostStart === start) {
        this.hostStart = null
      }
    }
  }

  private async closeRuntime(): Promise<void> {
    this.clearBatchWatchdog()
    this.generation += 1
    this.queue = []
    this.running = 0
    this.activeBatchAccountIds.clear()
    this.activeEmbeddedAccountId = null
    const pendingHostStart = this.hostStart
    if (pendingHostStart) {
      await pendingHostStart.catch(() => undefined)
    }
    for (const timer of this.timers.values()) {
      clearTimeout(timer)
    }
    this.timers.clear()
    const managers = [...this.managers.values()]
    this.managers.clear()
    await Promise.allSettled(managers.map((manager) => manager.close()))
    this.embeddedLabels.clear()
    const host = this.host
    this.host = null
    this.hostStart = null
    if (host) {
      await host.close().catch(() => undefined)
    }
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
