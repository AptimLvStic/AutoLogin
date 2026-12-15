import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { mkdir, rm, readdir, readFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { recipeStepSchema } from '@shared/schemas'
import type {
  AccountRecipe,
  LoginMode,
  LoginRecipe,
  LoginViewState,
  RecipeDraftResult,
  RecipeStep,
  RecordingSaveStatus,
  RecordingStepSummary,
  Site,
  StoredAccount,
  TrialProgress,
  TrialReport,
  TrialStepReport
} from '@shared/types'
import type { EmbeddedBrowserBounds } from '@shared/types'
import { isHttpUrl, isOriginAllowed, safeOrigin, stripQuery } from '@shared/url'
import { resolvePureBrowserMode } from '@shared/pure-browser'
import {
  assertChromiumBrowser,
  discoverDefaultBrowser,
  type DefaultBrowser
} from './browser-discovery'
import {
  ExternalBrowserHost,
  type CaptchaFillResult,
  type CaptchaProbeResult,
  type CaptchaSubmitResult,
  type ExternalBrowserPage,
  type BrowserAgentCommand,
  type ExternalBrowserEvent
} from './external-browser'
import { isCaptchaOcrAvailable, recognizeCaptcha } from './captcha-ocr'
import { appendAppLog } from './app-log'
import { markStage } from './block-watchdog'
import type { EmbeddedBrowserProvider } from './embedded-browser'
import { browserProfileDirectory, partitionDirectory } from './session-index'
import { VaultManager } from './vault'

interface FillResult {
  formFound: boolean
  usernameFilled: boolean
  passwordFilled: boolean
  challengeDetected: boolean
  submitted: boolean
  confidence: 'high' | 'medium' | 'low'
}

interface StepResult {
  stepId: string
  found: boolean
  challengeDetected: boolean
  clicked: boolean
  manualRequired?: boolean
}

interface ChallengeResult {
  detected: boolean
}

const EMPTY_STATE: LoginViewState = {
  active: false,
  status: 'idle',
  message: '',
  currentUrl: '',
  currentOrigin: '',
  pageTitle: '',
  isLoading: false,
  originTrusted: false,
  recording: false,
  recipeExists: false,
  recordingStepCount: 0,
  recordingSteps: [],
  recordingPaused: false,
  browserName: ''
}

const PENDING_RECIPE_DIRECTORY = 'pending-recipes'
const RECORDING_CAPTURE_TIMEOUT_MS = 2_000
const RECORDING_STATE_TIMEOUT_MS = 800
const RECORDING_STOP_TIMEOUT_MS = 500
const RECORDING_CLEANUP_TIMEOUT_MS = 3_500
const RECORDING_FINISH_CACHE_MS = 5 * 60_000
/** 试跑慢动作：每步之间的停顿，以及高亮后留出的观察时间。 */
const TRIAL_STEP_DELAY_MS = 620
const TRIAL_HIGHLIGHT_MS = 520

export function resolveRecordingDraftDirectory(
  userDataPath: string,
  configuredDirectory = ''
): string {
  const configured = configuredDirectory.trim()
  return configured
    ? resolve(configured)
    : join(userDataPath, PENDING_RECIPE_DIRECTORY)
}

export class LoginSessionManager {
  private host: ExternalBrowserHost | null = null
  private browser: ExternalBrowserPage | null = null
  private browserInfo: DefaultBrowser | null = null
  private state: LoginViewState = { ...EMPTY_STATE }
  private account: StoredAccount | null = null
  private site: Site | null = null
  private mode: LoginMode = 'login'
  /** 重新生成流程时指向要替换的原流程；普通录制为 null。 */
  private replaceRecipeId: string | null = null
  private pageGeneration = 0
  private handledGeneration = -1
  private pageRunTimer: NodeJS.Timeout | null = null
  private certificateCheckTimer: NodeJS.Timeout | null = null
  private stepIndex = 0
  private manualStepIndex = 0
  private recipeRunning = false
  private trialRun: {
    report: TrialReport
    stepIndex: number
    busy: boolean
  } | null = null
  /** 试跑进度回调：主进程接到后转发给渲染层，渲染层据此画实时日志。 */
  onTrialProgress: ((progress: TrialProgress) => void) | null = null
  private hadSubmission = false
  private challengeSeen = false
  private captchaAttempt = 0
  private captchaInFlight: Promise<boolean> | null = null
  private captchaSubmitFailed = false
  private genericFallbackTried = false
  private autoFillRetries = 0
  private recordingSteps: RecipeStep[] = []
  private recordingOrigins = new Set<string>()
  private recordingChallengeDetected = false
  private recordedStepKeys = new Set<string>()
  private recordingStartedAtMs = 0
  private recordingPausedAtMs = 0
  private recordingElapsedMs = 0
  private recordingCertificatePending = false
  private rejectedRecordEvents = 0
  private navigationPending = false
  private destroyed = false
  private submissionTimer: NodeJS.Timeout | null = null
  private challengeWatchTimer: NodeJS.Timeout | null = null
  private challengeWatchBusy = false
  private challengeWatchKey = ''
  private challengeWatchFails = 0
  private sessionToken = 0
  private embeddedLabel: string | null = null
  private finishInFlight: {
    key: string
    promise: Promise<RecipeDraftResult>
  } | null = null
  private lastFinish: {
    key: string
    result: RecipeDraftResult
    startedAt: number
    finishedAt: number
  } | null = null
  private lastFinishError: {
    key: string
    error: string
    startedAt: number
    finishedAt: number
    stage?: string
  } | null = null
  private finishStartedAt = 0
  private finishStage = ''
  /** 录制会话 id：每一步实时 append 到 recording-drafts/<id>.jsonl */
  private draftSessionId: string | null = null
  private draftSessionPath: string | null = null
  private draftPersistedStepCount = 0

  constructor(
    private readonly vault: VaultManager,
    private readonly userDataPath: string,
    private browserExecutableOverride: string | undefined,
    private readonly headlessBrowser: boolean,
    private readonly onState: (state: LoginViewState) => void,
    private readonly sharedHost: ExternalBrowserHost | null = null,
    private readonly embeddedProvider: EmbeddedBrowserProvider | null = null
  ) {}

  /** 设置页更改「登录浏览器」后立即生效，无需重建会话。 */
  setBrowserExecutableOverride(path: string | undefined): void {
    this.browserExecutableOverride = path
  }

  getState(): LoginViewState {
    return { ...this.state }
  }

  getRecordingSaveStatus(): RecordingSaveStatus {
    if (this.finishInFlight) {
      return {
        state: 'saving',
        startedAt: this.finishStartedAt,
        stage: this.finishStage || '准备保存'
      }
    }

    if (this.lastFinish) {
      if (Date.now() - this.lastFinish.finishedAt <= RECORDING_FINISH_CACHE_MS) {
        return {
          state: this.lastFinish.result.saved ? 'saved' : 'draft_saved',
          startedAt: this.lastFinish.startedAt,
          finishedAt: this.lastFinish.finishedAt,
          stage: this.lastFinish.result.saved ? '写入完成' : '草稿已落盘',
          result: this.lastFinish.result
        }
      }
      this.lastFinish = null
    }

    if (
      this.lastFinishError &&
      Date.now() - this.lastFinishError.finishedAt <= RECORDING_FINISH_CACHE_MS
    ) {
      return {
        state: 'failed',
        startedAt: this.lastFinishError.startedAt,
        finishedAt: this.lastFinishError.finishedAt,
        error: this.lastFinishError.error,
        stage: this.lastFinishError.stage
      }
    }

    return { state: 'idle' }
  }

  getEmbeddedLabel(): string | null {
    return this.embeddedLabel
  }

  async start(
    accountId: string,
    mode: LoginMode,
    replaceRecipeId?: string
  ): Promise<LoginViewState> {
    await this.dispose()
    const token = ++this.sessionToken
    const data = this.vault.requireData()
    const account = data.accounts.find((entry) => entry.id === accountId)
    if (!account) {
      throw new Error('账号不存在')
    }
    if (
      mode === 'record' &&
      replaceRecipeId &&
      !(account.recipes ?? []).some((entry) => entry.id === replaceRecipeId)
    ) {
      throw new Error('要重新生成的录制流程不存在，可能已被删除')
    }
    const site = data.sites.find((entry) => entry.id === account.siteId)
    if (!site) {
      throw new Error('站点不存在')
    }
    if (!site.startUrl.trim()) {
      throw new Error('账号缺少登录地址，请先补全')
    }
    if (!account.password) {
      throw new Error('账号缺少密码，请先补全')
    }
    // 纯净浏览器模式关闭后没有调试端口，注入不了脚本：录制与自动代填都无从谈起。
    // 批量登录会走「默认浏览器普通打开」分支，不会到这里；这里挡住直接调用。
    if (!resolvePureBrowserMode(account)) {
      throw new Error(
        mode === 'record'
          ? '该账号已关闭「纯净浏览器模式」，录制流程需要脚本注入。请先在账号的登录方式里打开它。'
          : '该账号已关闭「纯净浏览器模式」，无法自动代填，请改用批量登录由默认浏览器打开。'
      )
    }
    if (site.recipe && (account.recipes?.length ?? 0) === 0) {
      const legacyRecipe = {
        id: randomUUID(),
        name: '旧版录制流程',
        recipe: structuredClone(site.recipe)
      }
      account.recipes = [legacyRecipe]
      account.activeRecipeId = legacyRecipe.id
      account.updatedAt = new Date().toISOString()
    }

    this.destroyed = false
    this.account = account
    this.site = site
    this.mode = mode
    this.replaceRecipeId = mode === 'record' ? replaceRecipeId?.trim() || null : null
    if (mode === 'record') {
      this.lastFinish = null
      this.lastFinishError = null
      this.finishStartedAt = 0
    }
    this.stepIndex = 0
    this.manualStepIndex = 0
    this.hadSubmission = false
    this.challengeSeen = false
    this.captchaSubmitFailed = false
    this.genericFallbackTried = false
    this.autoFillRetries = 0
    this.recordingSteps = []
    this.recordingOrigins = new Set([safeOrigin(site.startUrl)].filter(Boolean))
    this.recordingChallengeDetected = false
    this.recordedStepKeys = new Set()
    this.recordingStartedAtMs = mode === 'record' ? Date.now() : 0
    this.recordingPausedAtMs = 0
    this.recordingElapsedMs = 0
    this.recordingCertificatePending = false
    this.rejectedRecordEvents = 0
    this.pageGeneration = 0
    this.handledGeneration = -1
    this.recipeRunning = false
    this.trialRun = null
    this.navigationPending = false
    this.embeddedLabel = null
    this.challengeWatchKey = ''
    this.stopChallengeWatch()

    account.lastUsedAt = new Date().toISOString()
    account.updatedAt = account.lastUsedAt
    this.vault.save({ tabIds: [account.tabId] })
    if (mode === 'record') {
      this.openDraftSession(accountId, site.id, site.startUrl)
      appendAppLog(this.userDataPath, {
        level: 'info',
        category: 'login',
        message: '已开始录制登录流程',
        details: `账号：${account.label}`
      })
    }

    this.emit({
      active: true,
      accountId,
      accountLabel: account.label,
      siteName: site.name,
      mode,
      status: 'opening',
      message:
        account.loginBrowser === 'builtin'
          ? '正在打开内置浏览器'
          : '正在启动系统默认浏览器',
      currentUrl: stripQuery(site.startUrl),
      currentOrigin: safeOrigin(site.startUrl),
      pageTitle: site.name,
      isLoading: true,
      originTrusted: isOriginTrusted(site, safeOrigin(site.startUrl), this.currentRecipe()),
      recording: mode === 'record',
      recipeExists: Boolean(this.currentRecipe()),
      recordingStepCount: 0,
      recordingSteps: [],
      recordingPaused: false,
      recordingStartedAt:
        mode === 'record' ? new Date(this.recordingStartedAtMs).toISOString() : undefined,
      recordingPausedAt: undefined,
      browserName: ''
    })

    let embeddedLabel: string | null = null
    try {
      let host: ExternalBrowserHost
      if (account.loginBrowser === 'builtin') {
        if (!this.embeddedProvider) {
          throw new Error('内置浏览器尚未准备好')
        }
        const embedded = await this.embeddedProvider.open({
          accountId: account.id,
          initialUrl: site.startUrl,
          tabId: account.id,
          siteId: site.id,
          siteName: site.name,
          accountLabel: account.label,
          groupName: site.group?.trim() || '未分组'
        })
        if (token !== this.sessionToken || this.destroyed) {
          this.embeddedProvider.close(embedded.label)
          return this.getState()
        }
        embeddedLabel = embedded.label
        this.embeddedLabel = embeddedLabel
        host = await ExternalBrowserHost.attach({
          profileDirectory: embedded.profileDirectory
        })
      } else {
        const browserInfo = discoverDefaultBrowser(this.browserExecutableOverride)
        assertChromiumBrowser(browserInfo)
        if (token !== this.sessionToken) {
          return this.getState()
        }
        this.browserInfo = browserInfo
        this.emit({ browserName: browserInfo.name })
        host =
          this.sharedHost ??
          (await ExternalBrowserHost.launch({
            browser: browserInfo,
            profileDirectory: browserProfileDirectory(this.userDataPath, account.id),
            headless: this.headlessBrowser,
            proxy: this.vault.getSettings().proxy,
            trustedCertificateSpkiList: this.vault.getSettings().trustedCertificateSpki,
            initialUrl: site.startUrl,
            pureMode: true
          }))
      }
      if (token !== this.sessionToken || this.destroyed) {
        if (embeddedLabel) {
          this.embeddedProvider?.close(embeddedLabel)
          if (this.embeddedLabel === embeddedLabel) {
            this.embeddedLabel = null
          }
        }
        if (!this.sharedHost) {
          await host.close().catch(() => undefined)
        }
        return this.getState()
      }
      this.host = host
      if (account.loginBrowser === 'builtin') {
        this.emit({ browserName: '内置浏览器' })
      }

      let page: ExternalBrowserPage | null = null
      page = await host.createPage({
        initialUrl: site.startUrl,
        onEvent: (event) => {
          if (page) {
            this.handleBrowserEvent(page, event)
          }
        },
        onClosed: () => {
          if (page) {
            this.handleBrowserClosed(page)
          }
        }
      })
      if (token !== this.sessionToken || this.destroyed) {
        await page.close().catch(() => undefined)
        if (!this.sharedHost) {
          await host.close().catch(() => undefined)
        }
        if (embeddedLabel) {
          this.embeddedProvider?.close(embeddedLabel)
          if (this.embeddedLabel === embeddedLabel) {
            this.embeddedLabel = null
          }
        }
        return this.getState()
      }
      this.browser = page
      this.armChallengeWatch()
      if (mode === 'record') {
        await this.focusBrowser().catch(() => undefined)
      }
      const snapshot = page.getSnapshot()
      if (isHttpUrl(snapshot.url)) {
        this.handleBrowserEvent(page, {
          type: 'loaded',
          url: snapshot.url,
          title: snapshot.title || site.name
        })
      } else {
        this.schedulePageRun(600)
      }
      return this.getState()
    } catch (error) {
      if (token === this.sessionToken) {
        const page = this.browser
        const host = this.host
        this.browser = null
        this.host = null
        await page?.close().catch(() => undefined)
        if (!this.sharedHost) {
          await host?.close().catch(() => undefined)
        }
        if (embeddedLabel) {
          this.embeddedProvider?.close(embeddedLabel)
          if (this.embeddedLabel === embeddedLabel) {
            this.embeddedLabel = null
          }
        }
        this.emit({
          status: 'error',
          message: error instanceof Error ? error.message : '无法启动浏览器',
          isLoading: false
        })
      } else if (embeddedLabel) {
        this.embeddedProvider?.close(embeddedLabel)
        if (this.embeddedLabel === embeddedLabel) {
          this.embeddedLabel = null
        }
      }
      throw error
    }
  }

  async close(): Promise<void> {
    await this.dispose(true, true)
  }

  async detach(): Promise<void> {
    await this.dispose(false)
  }

  setEmbeddedActive(): void {
    if (!this.embeddedLabel || !this.embeddedProvider) return
    this.embeddedProvider.show(this.embeddedLabel)
    this.embeddedProvider.focus(this.embeddedLabel)
  }

  forgetEmbeddedLabel(label: string): void {
    if (this.embeddedLabel === label) {
      this.embeddedLabel = null
    }
  }

  async retry(): Promise<void> {
    if (!this.account || !this.site) {
      return
    }
    if (!this.browser) {
      await this.start(this.account.id, this.mode)
      return
    }
    this.handledGeneration = -1
    this.stepIndex = 0
    this.genericFallbackTried = false
    this.autoFillRetries = 0
    await this.runCurrentPage()
  }

  async trustCurrentOrigin(): Promise<void> {
    if (!this.site || !this.browser) {
      return
    }
    const origin = this.state.currentOrigin || safeOrigin(this.browser.getSnapshot().url)
    if (!origin || this.site.allowedOrigins.includes(origin)) {
      return
    }
    const data = this.vault.requireData()
    const site = data.sites.find((entry) => entry.id === this.site?.id)
    if (!site) {
      return
    }
    site.allowedOrigins = [...new Set([...site.allowedOrigins, origin])]
    site.updatedAt = new Date().toISOString()
    this.site = site
    this.vault.save({ tabIds: [site.tabId] })
    this.handledGeneration = -1
    await this.runCurrentPage()
  }

  async focusBrowser(): Promise<void> {
    if (!this.browser) {
      throw new Error('浏览器尚未打开')
    }
    if (this.embeddedLabel && this.embeddedProvider) {
      this.embeddedProvider.show(this.embeddedLabel)
      this.embeddedProvider.focus(this.embeddedLabel)
      return
    }
    await this.browser.focus()
  }

  setEmbeddedBounds(bounds: EmbeddedBrowserBounds): void {
    if (this.embeddedLabel && this.embeddedProvider) {
      this.embeddedProvider.setBounds(this.embeddedLabel, bounds)
    }
  }

  async setAutomationActive(active: boolean): Promise<void> {
    await this.browser?.setAutomationActive(active)
  }

  async finishRecording(requestedName?: string): Promise<RecipeDraftResult> {
    const key = requestedName?.trim() ?? ''
    if (this.finishInFlight?.key === key) {
      return this.finishInFlight.promise
    }
    if (
      this.lastFinish?.key === key &&
      Date.now() - this.lastFinish.finishedAt <= RECORDING_FINISH_CACHE_MS
    ) {
      return this.lastFinish.result
    }
    if (!this.account || !this.site || this.mode !== 'record') {
      throw new Error('当前没有正在录制的登录流程')
    }

    const startedAt = Date.now()
    this.finishStartedAt = startedAt
    this.lastFinishError = null
    this.finishStage = '准备保存'
    markStage('准备保存')
    const promise = this.doFinishRecording(requestedName)
      .then((result) => {
        if (result.saved || result.draftSaved) {
          this.lastFinish = {
            key,
            result,
            startedAt,
            finishedAt: Date.now()
          }
        }
        return result
      })
      .catch((error: unknown) => {
        this.lastFinishError = {
          key,
          error: error instanceof Error ? error.message : String(error),
          startedAt,
          finishedAt: Date.now(),
          stage: this.finishStage
        }
        throw error
      })
      .finally(() => {
        if (this.finishInFlight?.key === key) {
          this.finishInFlight = null
        }
      })
    this.finishInFlight = { key, promise }
    return promise
  }

  private async doFinishRecording(
    requestedName?: string
  ): Promise<RecipeDraftResult> {
    const recordedAccount = this.account
    const recordedSite = this.site
    if (!recordedAccount || !recordedSite) {
      throw new Error('当前没有正在录制的登录流程')
    }
    markStage('finish-recording 入口')

    // 先用内存里已有的步骤落一份草稿副本。
    // capture-login-form 只是补全，不是必需；这样即使后续步骤卡死，录制结果也不会丢。
    const replaceTarget = this.replaceRecipeId
      ? (recordedAccount.recipes ?? []).find((entry) => entry.id === this.replaceRecipeId)
      : undefined
    const pendingRecipeId = replaceTarget?.id ?? randomUUID()
    if (this.recordingSteps.length > 0) {
      this.writePendingRecipe(
        recordedAccount.id,
        recordedSite.id,
        {
          id: pendingRecipeId,
          name:
            requestedName?.trim() ||
            replaceTarget?.name ||
            `录制流程 ${(recordedAccount.recipes?.length ?? 0) + 1}`,
          recipe: this.buildRecipeFromSteps(recordedSite.startUrl, this.recordingSteps)
        },
        Boolean(replaceTarget)
      )
    }

    this.finishStage = '整理录制步骤'

    markStage('整理录制步骤')
    this.emit({ message: '正在整理录制步骤…' })
    if (this.browser) {
      try {
        this.finishStage = '捕获页面表单'
        markStage('捕获页面表单')
        const captured = await withTimeout(
          this.runAgentCommand({ type: 'capture-login-form' }),
          RECORDING_CAPTURE_TIMEOUT_MS,
          []
        )
        if (Array.isArray(captured)) {
          for (const step of captured) {
            this.recordAction(step)
          }
        }
      } catch {
        // The page may have closed after steps were already captured.
      }
    }

    if (this.recordingSteps.length === 0) {
      this.closeDraftSession()
      appendAppLog(this.userDataPath, {
        level: 'warning',
        category: 'login',
        message: '录制流程未捕获到可回放步骤',
        details: `被拒绝事件：${this.rejectedRecordEvents}；当前域名：${
          safeOrigin(this.browser?.getSnapshot().url ?? this.state.currentUrl) ||
          '未知'
        }`
      })
      return {
        accountId: recordedAccount.id,
        siteId: recordedSite.id,
        recipe: emptyRecipe(recordedSite.startUrl),
        saved: false
      }
    }

    const now = new Date().toISOString()
    const currentUrl = stripQuery(
      this.browser?.getSnapshot().url ?? this.state.currentUrl
    )
    const startUrl = stripQuery(recordedSite.startUrl)
    const reachedDifferentPage = Boolean(currentUrl && currentUrl !== startUrl)
    const recipe: LoginRecipe = {
      version: 1,
      startUrl: recordedSite.startUrl,
      allowedOrigins: [...this.recordingOrigins].filter(Boolean),
      steps: this.recordingSteps,
      successCheck: reachedDifferentPage ? { urlPrefix: currentUrl } : undefined,
      manualChallenge: this.recordingChallengeDetected,
      createdAt: now,
      updatedAt: now
    }

    this.finishStage = '读取保险库数据'

    markStage('读取保险库数据')
    const data = this.vault.requireData()
    const site = data.sites.find((entry) => entry.id === this.site?.id)
    const account = data.accounts.find((entry) => entry.id === this.account?.id)
    if (!site || !account) {
      throw new Error('站点不存在')
    }
    const recipes = account.recipes ?? []
    const targetRecipe = this.replaceRecipeId
      ? recipes.find((entry) => entry.id === this.replaceRecipeId)
      : undefined
    if (!targetRecipe && recipes.length >= 3) {
      throw new Error('每个账号最多保存三个录制流程，请先删除旧流程')
    }
    const trimmedName = requestedName?.trim()
    let recipeName = trimmedName || targetRecipe?.name || ''
    if (!recipeName) {
      let sequence = recipes.length + 1
      while (recipes.some((entry) => entry.name === `录制流程 ${sequence}`)) {
        sequence += 1
      }
      recipeName = `录制流程 ${sequence}`
    }
    if (
      recipes.some((entry) => entry.id !== targetRecipe?.id && entry.name === recipeName)
    ) {
      throw new Error('录制流程名称已存在，请换一个名称')
    }
    const accountRecipe = {
      id: targetRecipe?.id ?? pendingRecipeId,
      name: recipeName,
      recipe
    }
    const previousRecipes = account.recipes
    const previousActiveRecipeId = account.activeRecipeId
    const previousAccountUpdatedAt = account.updatedAt
    const previousAllowedOrigins = [...site.allowedOrigins]
    const previousSiteUpdatedAt = site.updatedAt
    account.recipes = targetRecipe
      ? recipes.map((entry) => (entry.id === targetRecipe.id ? accountRecipe : entry))
      : [...recipes, accountRecipe]
    account.activeRecipeId = accountRecipe.id
    account.updatedAt = now
    site.allowedOrigins = [...new Set([...site.allowedOrigins, ...recipe.allowedOrigins])]
    site.updatedAt = now
    // 先落盘一份独立副本：即使随后的保险库写入卡住或失败，
    // 下次启动也能自动合并，录制结果不会丢。
    this.finishStage = '写入保险库（同步快照与备份）'
    markStage('写入保险库（同步快照与备份）')
    const pendingRecipeSaved = this.writePendingRecipe(
      account.id,
      site.id,
      accountRecipe,
      Boolean(targetRecipe)
    )
    this.emit({ message: '正在写入录制流程…' })
    const saveStartedAt = Date.now()
    appendAppLog(this.userDataPath, {
      level: 'info',
      category: 'login',
      message: '开始写入登录流程录制',
      details: `账号：${account.label}；步骤：${recipe.steps.length}；数据库：${account.tabId}`
    })
    try {
      await this.vault.saveAsync({ tabIds: [account.tabId] })
      this.finishStage = '写入完成'
      markStage('写入完成')
      this.clearPendingRecipe(accountRecipe.id)
      this.closeDraftSession()
    } catch (error) {
      account.recipes = previousRecipes
      account.activeRecipeId = previousActiveRecipeId
      account.updatedAt = previousAccountUpdatedAt
      site.allowedOrigins = previousAllowedOrigins
      site.updatedAt = previousSiteUpdatedAt
      const message = error instanceof Error ? error.message : String(error)
      const draftSafe =
        pendingRecipeSaved ||
        Boolean(
          this.draftSessionPath &&
            this.draftPersistedStepCount >= this.recordingSteps.length
        )
      if (draftSafe) {
        this.finishStage = '草稿已落盘'
        markStage('草稿已落盘')
        appendAppLog(this.userDataPath, {
          level: 'warning',
          category: 'login',
          message: '登录流程保险库写入失败，已保留录制草稿',
          details: `账号：${account.label}；阶段：写入录制流程；原因：${message}`
        })
        if (pendingRecipeSaved) {
          // 最终 .json 副本已经完整落盘，删除实时 .jsonl，避免下次启动恢复两份。
          this.closeDraftSession()
        } else {
          // 只有 .jsonl 完整时保留它；顺手清掉可能存在的早期半成品 .json。
          this.clearPendingRecipe(pendingRecipeId)
          this.detachDraftSession()
        }
        this.resetRecordingAfterDraftSave()
        void this.finishRecordingCleanup()
        return {
          accountId: recordedAccount.id,
          siteId: recordedSite.id,
          recipe,
          saved: false,
          draftSaved: true
        }
      }
      appendAppLog(this.userDataPath, {
        level: 'error',
        category: 'login',
        message: '登录流程录制保存失败',
        details: `账号：${account.label}；阶段：写入录制流程；原因：${message}`
      })
      this.emit({
        status: 'needs_action',
        message: '保存录制流程失败，请查看失败原因后重试'
      })
      throw new Error(`写入录制流程失败：${message}`)
    }
    this.site = site
    this.account = account
    appendAppLog(this.userDataPath, {
      level: 'success',
      category: 'login',
      message: '登录流程录制已保存',
      details: `账号：${account.label}；步骤：${recipe.steps.length}；耗时：${Date.now() - saveStartedAt}ms`
    })
    this.mode = 'login'
    this.recordingSteps = []
    this.recordingChallengeDetected = false
    this.recordedStepKeys = new Set()
    this.recordingCertificatePending = false
    this.recordingStartedAtMs = 0
    this.recordingPausedAtMs = 0
    this.recordingElapsedMs = 0
    this.emit({
      mode: 'login',
      recording: false,
      recordingPaused: false,
      recordingStepCount: 0,
      recordingSteps: [],
      recordingStartedAt: undefined,
      recordingPausedAt: undefined,
      status: 'authenticated',
      message: '录制流程已保存'
    })
    void this.finishRecordingCleanup()
    return {
      accountId: account.id,
      siteId: site.id,
      recipeId: accountRecipe.id,
      recipe,
      saved: true
    }
  }

  cancelRecording(): void {
    this.closeDraftSession()
    this.recordingSteps = []
    this.recordingChallengeDetected = false
    this.recordedStepKeys = new Set()
    this.recordingCertificatePending = false
    this.recordingStartedAtMs = 0
    this.recordingPausedAtMs = 0
    this.recordingElapsedMs = 0
    this.mode = 'login'
    void this.runAgentCommand({ type: 'record-stop' }).catch(() => null)
    this.emit({
      mode: 'login',
      recording: false,
      recordingPaused: false,
      recordingStepCount: 0,
      recordingSteps: [],
      recordingStartedAt: undefined,
      recordingPausedAt: undefined,
      status: 'needs_action',
      message: '已取消录制'
    })
  }

  async undoRecordingStep(): Promise<LoginViewState> {
    if (this.mode !== 'record') {
      throw new Error('当前没有正在录制的登录流程')
    }
    if (this.recordingSteps.length > 0) {
      this.recordingSteps.pop()
      this.appendDraftUndo()
    }
    this.recordedStepKeys.clear()
    this.emitRecordingState('已撤销上一步')
    void withTimeout(
      this.runAgentCommand({ type: 'record-clear-dedupe' }).catch(() => null),
      RECORDING_STATE_TIMEOUT_MS,
      undefined
    )
    return this.getState()
  }

  async pauseRecording(): Promise<LoginViewState> {
    if (this.mode !== 'record') {
      throw new Error('当前没有正在录制的登录流程')
    }
    if (!this.state.recordingPaused) {
      this.recordingPausedAtMs = Date.now()
      this.emit({
        recordingPaused: true,
        recordingPausedAt: new Date(this.recordingPausedAtMs).toISOString(),
        status: 'needs_action',
        message: '录制已暂停'
      })
      void withTimeout(
        this.runAgentCommand({ type: 'record-pause' }).catch(() => null),
        RECORDING_STATE_TIMEOUT_MS,
        undefined
      )
    }
    return this.getState()
  }

  async resumeRecording(): Promise<LoginViewState> {
    if (this.mode !== 'record') {
      throw new Error('当前没有正在录制的登录流程')
    }
    if (this.state.recordingPaused) {
      const now = Date.now()
      if (this.recordingPausedAtMs > this.recordingStartedAtMs) {
        this.recordingElapsedMs += this.recordingPausedAtMs - this.recordingStartedAtMs
      }
      this.recordingStartedAtMs = now - this.recordingElapsedMs
      this.recordingPausedAtMs = 0
      this.emit({
        recordingPaused: false,
        recordingPausedAt: undefined,
        recordingStartedAt: new Date(this.recordingStartedAtMs).toISOString(),
        status: 'needs_action',
        message: '录制已继续'
      })
      void withTimeout(
        this.runAgentCommand({ type: 'record-resume' }).catch(() => null),
        RECORDING_STATE_TIMEOUT_MS,
        undefined
      )
    }
    return this.getState()
  }

  async rememberClipboardSource(
    accountId: string,
    source: 'username' | 'password',
    value: string
  ): Promise<void> {
    if (
      this.mode !== 'record' ||
      this.state.recordingPaused ||
      this.account?.id !== accountId
    ) {
      return
    }
    const digest = createHash('sha256').update(value).digest('hex')
    await this.runAgentCommand({
      type: 'record-copy-source',
      source,
      digest,
      expiresAt: Date.now() + 120_000
    }).catch(() => null)
  }

  async clearSession(accountId: string): Promise<void> {
    if (this.account?.id === accountId) {
      await this.dispose(true, true)
    }
  }

  private buildRecipeFromSteps(startUrl: string, steps: RecipeStep[]): LoginRecipe {
    const now = new Date().toISOString()
    const currentUrl = stripQuery(
      this.browser?.getSnapshot().url ?? this.state.currentUrl
    )
    const start = stripQuery(startUrl)
    return {
      version: 1,
      startUrl,
      allowedOrigins: [...this.recordingOrigins].filter(Boolean),
      steps,
      successCheck:
        currentUrl && currentUrl !== start ? { urlPrefix: currentUrl } : undefined,
      manualChallenge: this.recordingChallengeDetected,
      createdAt: now,
      updatedAt: now
    }
  }

  /**
   * 录制会话开始：创建一个 append-only 的 jsonl 草稿文件。
   * 之后每一步都实时追加，**不依赖「结束并保存」按钮**。
   * 即使保存请求卡死、软件被强杀，步骤也已经落在盘上。
   */
  private openDraftSession(accountId: string, siteId: string, startUrl: string): void {
    try {
      const directory = resolveRecordingDraftDirectory(
        this.userDataPath,
        this.vault.getSettings().recordingDraftDirectory
      )
      mkdirSync(directory, { recursive: true })
      this.draftSessionId = randomUUID()
      this.draftSessionPath = join(directory, `${this.draftSessionId}.jsonl`)
      this.draftPersistedStepCount = 0
      const header = {
        kind: 'header',
        accountId,
        siteId,
        startUrl,
        startedAt: new Date().toISOString()
      }
      writeFileSync(
        this.draftSessionPath,
        `${JSON.stringify(header)}\n`,
        { encoding: 'utf8', mode: 0o600 }
      )
    } catch (error) {
      this.draftSessionId = null
      this.draftSessionPath = null
      this.draftPersistedStepCount = 0
      appendAppLog(this.userDataPath, {
        level: 'warning',
        category: 'login',
        message: '录制草稿文件创建失败',
        details: error instanceof Error ? error.message : String(error)
      })
    }
  }

  private appendDraftStep(step: RecipeStep): void {
    if (!this.draftSessionPath) {
      return
    }
    try {
      appendFileSync(
        this.draftSessionPath,
        `${JSON.stringify({
          kind: 'step',
          step,
          url: this.browser?.getSnapshot().url ?? this.state.currentUrl
        })}\n`,
        { encoding: 'utf8' }
      )
      this.draftPersistedStepCount += 1
    } catch {
      // 单步写入失败不影响录制继续，内存里的步骤仍然完整。
    }
  }

  private appendDraftUndo(): void {
    if (!this.draftSessionPath) {
      return
    }
    try {
      appendFileSync(
        this.draftSessionPath,
        `${JSON.stringify({ kind: 'undo' })}\n`,
        { encoding: 'utf8' }
      )
      this.draftPersistedStepCount = Math.max(0, this.draftPersistedStepCount - 1)
    } catch {
      // 单步写入失败不影响录制继续，内存里的步骤仍然完整。
    }
  }

  private closeDraftSession(): void {
    if (!this.draftSessionPath) {
      return
    }
    try {
      rmSync(this.draftSessionPath, { force: true })
    } catch {
      // 删不掉就留着，下次启动合并时按 id 去重。
    }
    this.detachDraftSession()
  }

  private detachDraftSession(): void {
    this.draftSessionId = null
    this.draftSessionPath = null
    this.draftPersistedStepCount = 0
  }

  private resetRecordingAfterDraftSave(): void {
    this.mode = 'login'
    this.recordingSteps = []
    this.recordingChallengeDetected = false
    this.recordedStepKeys = new Set()
    this.recordingCertificatePending = false
    this.recordingStartedAtMs = 0
    this.recordingPausedAtMs = 0
    this.recordingElapsedMs = 0
    this.emit({
      mode: 'login',
      recording: false,
      recordingPaused: false,
      recordingStepCount: 0,
      recordingSteps: [],
      recordingStartedAt: undefined,
      recordingPausedAt: undefined,
      status: 'needs_action',
      message: '保险库暂时未写入，录制草稿已保存；重启后会自动恢复'
    })
  }

  private writePendingRecipe(
    accountId: string,
    siteId: string,
    accountRecipe: AccountRecipe,
    replace = false
  ): boolean {
    try {
      const directory = resolveRecordingDraftDirectory(
        this.userDataPath,
        this.vault.getSettings().recordingDraftDirectory
      )
      mkdirSync(directory, { recursive: true })
      const payload = {
        accountId,
        siteId,
        recipeId: accountRecipe.id,
        name: accountRecipe.name,
        recipe: accountRecipe.recipe,
        createdAt: new Date().toISOString(),
        replace
      }
      writeFileSync(join(directory, `${accountRecipe.id}.json`), JSON.stringify(payload), {
        encoding: 'utf8',
        mode: 0o600
      })
      return true
    } catch (error) {
      appendAppLog(this.userDataPath, {
        level: 'warning',
        category: 'login',
        message: '录制流程待合并副本写入失败',
        details: error instanceof Error ? error.message : String(error)
      })
      return false
    }
  }

  private clearPendingRecipe(recipeId: string): void {
    try {
      const directory = resolveRecordingDraftDirectory(
        this.userDataPath,
        this.vault.getSettings().recordingDraftDirectory
      )
      rmSync(join(directory, `${recipeId}.json`), { force: true })
    } catch {
      // 清理失败不影响保存结果，下次启动合并时会按 id 去重并删除。
    }
  }

  private async finishRecordingCleanup(): Promise<void> {
    await withTimeout(
      this.runAgentCommand({ type: 'record-stop' }).catch(() => null),
      RECORDING_STOP_TIMEOUT_MS,
      undefined
    )
    await withTimeout(
      this.dispose().catch(() => undefined),
      RECORDING_CLEANUP_TIMEOUT_MS,
      undefined
    )
  }

  private async dispose(closePage = true, closeEmbedded = false): Promise<void> {
    this.sessionToken += 1
    this.destroyed = true
    this.clearPageTimer()
    this.clearCertificateTimer()
    this.clearSubmissionTimer()
    this.stopChallengeWatch()
    const browser = this.browser
    const host = this.host
    const embeddedProvider = this.embeddedProvider
    const embeddedLabel = this.embeddedLabel
    this.browser = null
    this.host = null
    this.browserInfo = null
    this.embeddedLabel = null
    this.account = null
    this.site = null
    this.recipeRunning = false
    this.navigationPending = false
    this.state = { ...EMPTY_STATE }
    this.onState(this.getState())
    const preserveEmbeddedPage = Boolean(embeddedLabel && !closeEmbedded)
    if (embeddedLabel && embeddedProvider && closeEmbedded) {
      embeddedProvider.close(embeddedLabel)
    }
    if (browser && closePage && !preserveEmbeddedPage) {
      await browser.close().catch(() => undefined)
    }
    if (!this.sharedHost && host) {
      await host.close().catch(() => undefined)
    }
    if (embeddedLabel && embeddedProvider && !closeEmbedded) {
      embeddedProvider.hide(embeddedLabel)
    }
  }

  private handleBrowserEvent(browser: ExternalBrowserPage, event: ExternalBrowserEvent): void {
    if (this.browser !== browser || this.destroyed) {
      return
    }

    if (event.type === 'navigation') {
      this.navigationPending = true
      this.pageGeneration += 1
      this.handledGeneration = -1
      this.autoFillRetries = 0
      this.clearPageTimer()
      this.clearSubmissionTimer()
      this.challengeWatchKey = ''
      this.challengeWatchFails = 0
      if (
        this.mode === 'record' &&
        this.recordingCertificatePending &&
        isHttpUrl(event.url)
      ) {
        this.recordCertificateWarningStep()
      }
      this.recordOrigin(event.url)
      if (this.embeddedLabel && this.embeddedProvider) {
        this.embeddedProvider.update(this.embeddedLabel, {
          url: event.url,
          pageUrl: event.url,
          pageTitle: '',
          isLoading: true
        })
      }
      const origin = safeOrigin(event.url)
      const trusted = this.site
        ? isOriginTrusted(this.site, origin, this.currentRecipe())
        : false
      this.emit({
        currentUrl: stripQuery(event.url),
        currentOrigin: origin,
        isLoading: true,
        originTrusted: trusted,
        status:
          !isHttpUrl(event.url)
            ? 'needs_action'
            : this.state.status === 'authenticated'
              ? 'opening'
              : this.state.status,
        message: !isHttpUrl(event.url)
            ? '当前页面无法安全加载，已暂停自动填充'
          : this.mode === 'record'
            ? '正在录制，请继续完成登录'
            : '页面正在跳转'
      })
      if (!isHttpUrl(event.url)) {
        this.scheduleCertificateWarningCheck()
      }
      return
    }

    if (event.type === 'loaded' || event.type === 'page') {
      this.navigationPending = false
      if (
        this.mode === 'record' &&
        this.recordingCertificatePending &&
        isHttpUrl(event.url)
      ) {
        this.recordCertificateWarningStep()
      }
      this.recordOrigin(event.url)
      if (this.embeddedLabel && this.embeddedProvider) {
        this.embeddedProvider.update(this.embeddedLabel, {
          url: event.url,
          pageUrl: event.url,
          pageTitle: event.title,
          title: event.title || this.site?.name || this.state.pageTitle,
          isLoading: event.type === 'page' ? event.loading : false
        })
      }
      this.emit({
        currentUrl: stripQuery(event.url),
        currentOrigin: safeOrigin(event.url),
        pageTitle: event.title || this.state.pageTitle,
        isLoading: event.type === 'page' ? event.loading : false,
        originTrusted: this.site
          ? isOriginTrusted(this.site, safeOrigin(event.url), this.currentRecipe())
          : false
      })
      if (isHttpUrl(event.url)) {
        this.schedulePageRun(350)
      } else {
        this.scheduleCertificateWarningCheck()
      }
      return
    }

    if (event.type === 'agent') {
      if (event.event.type === 'record-action') {
        this.recordAction(event.event.step, event.event.frameId)
      } else if (event.event.type === 'challenge-detected') {
        this.challengeSeen = true
        this.recordingChallengeDetected = true
        if (this.mode === 'record') {
          this.emit({
            status: 'awaiting_manual_challenge',
            message: '检测到验证码或二次验证，请在默认浏览器中人工完成'
          })
        } else {
          void this.resolveChallenge('检测到验证码或二次验证，请在默认浏览器中人工完成')
        }
      } else if (event.event.type === 'activity') {
        this.vault.touch()
      }
    }
  }

  private handleBrowserClosed(browser: ExternalBrowserPage): void {
    if (this.browser !== browser || this.destroyed) {
      return
    }
    this.browser = null
    if (!this.sharedHost) {
      this.host = null
    }
    this.clearPageTimer()
    this.clearSubmissionTimer()
    this.emit({
      status: this.mode === 'record' ? 'needs_action' : 'error',
      message:
        this.mode === 'record'
          ? '浏览器页面已关闭；已捕获的步骤仍可点击“结束录制”保存'
          : '浏览器页面已关闭，可点击重新尝试再次打开',
      recording: this.mode === 'record',
      isLoading: false
    })
  }

  private schedulePageRun(delay = 420): void {
    this.clearPageTimer()
    const generation = this.pageGeneration
    this.pageRunTimer = setTimeout(() => {
      if (
        this.destroyed ||
        !this.browser ||
        generation !== this.pageGeneration ||
        generation === this.handledGeneration
      ) {
        return
      }
      void this.runCurrentPage()
    }, delay)
  }

  private async runCurrentPage(): Promise<void> {
    if (!this.browser || !this.account || !this.site) {
      return
    }
    if (this.recipeRunning) {
      this.schedulePageRun(150)
      return
    }
    const generation = this.pageGeneration
    if (this.handledGeneration === generation) {
      return
    }
    this.handledGeneration = generation
    const snapshot = this.browser.getSnapshot()
    const currentUrl = snapshot.url
    const currentOrigin = safeOrigin(currentUrl)
    const recipe = this.currentRecipe()
    const trusted = isOriginTrusted(this.site, currentOrigin, recipe)
    this.emit({
      currentUrl: stripQuery(currentUrl),
      currentOrigin,
      originTrusted: trusted,
      pageTitle: snapshot.title || this.site.name,
      recipeExists: Boolean(recipe),
      isLoading: snapshot.loading
    })

    if (await this.inspectCertificateWarning(this.mode !== 'record')) {
      return
    }

    if (!isHttpUrl(currentUrl)) {
      this.emit({
        status: 'needs_action',
        message: '当前页面不是 http 或 https 地址，已暂停自动填充'
      })
      return
    }

    if (this.mode === 'record') {
      if (this.state.recordingPaused) {
        this.emit({
          status: 'needs_action',
          message: '录制已暂停'
        })
        return
      }
      this.emit({
        status: 'needs_action',
        message: trusted
          ? '正在录制：在默认浏览器中完成登录后点击“结束录制”'
          : '当前页面不在信任域名内，请手动完成登录后结束录制',
        recording: true
      })
      await this.runAgentCommand({ type: 'record-start' }).catch(() => null)
      if (trusted) {
        await this.fillGeneric(false, true)
      }
      return
    }

    const successPrefix = recipe?.successCheck?.urlPrefix
    if (successPrefix && stripQuery(currentUrl).startsWith(successPrefix)) {
      this.emit({ status: 'authenticated', message: '会话仍然有效，已直接打开站点' })
      return
    }

    if (!trusted) {
      this.emit({
        status: 'needs_action',
        message: `页面跳转到了未授权域名 ${currentOrigin || ''}，已暂停自动填充`
      })
      return
    }

    if (this.account.loginStrategy === 'manual') {
      await this.fillManual()
      return
    }

    if (recipe && recipe.steps.length > 0) {
      const completed = await this.runRecipe()
      if (completed) {
        return
      }
    }

    const fillResult = await this.fillGeneric(this.site.autoSubmit, false)
    if (fillResult && !fillResult.formFound && this.autoFillRetries < 2) {
      this.autoFillRetries += 1
      this.handledGeneration = -1
      this.schedulePageRun(900)
    }
  }

  private async fillGeneric(
    autoSubmit: boolean,
    recording: boolean
  ): Promise<FillResult | null> {
    if (!this.account || !this.browser) {
      return null
    }
    this.emit({
      status: 'filling',
      message: recording ? '正在录制登录流程' : '正在识别账号密码字段'
    })
    const beforeUrl = this.browser.getSnapshot().url
    const beforeGeneration = this.pageGeneration
    try {
      const commandPromise = this.runAgentCommand({
        type: 'fill-generic',
        username: this.loginUsername(),
        password: this.account.password,
        autoSubmit,
        recording,
        acceptAgreements: this.shouldAcceptAgreements()
      })
      const outcome = await Promise.race([
        commandPromise.then((result) => ({ kind: 'result' as const, result })),
        this.waitForNavigationChange(beforeUrl, beforeGeneration, 8_000).then(
          (navigated) => ({ kind: 'navigation' as const, navigated })
        )
      ])
      if (outcome.kind === 'navigation' && outcome.navigated) {
        void commandPromise.catch(() => undefined)
        if (autoSubmit) {
          this.hadSubmission = true
          this.emit({ status: 'submitting', message: '已提交登录，正在等待页面响应' })
          this.startSubmissionWatch()
        }
        return null
      }
      const result = requireFillResult(
        outcome.kind === 'result' ? outcome.result : null
      )
      this.handleFillResult(result)
      return result
    } catch {
      this.emit({
        status: 'needs_action',
        message: '未能完成自动填充，可重试或录制登录流程'
      })
      return null
    }
  }

  private loginUsername(): string {
    return this.account?.needsUsername ? '' : this.account?.username ?? ''
  }

  /** 需求 5：提交前自动勾选用户协议/隐私协议（设置项，默认开启）。 */
  private shouldAcceptAgreements(): boolean {
    return this.vault.getSettings().autoAcceptAgreements
  }

  private async fillManual(): Promise<void> {
    if (!this.account || !this.browser) {
      return
    }
    const manualSteps = this.account.manualSteps
    if (manualSteps?.length) {
      if (this.manualStepIndex >= manualSteps.length && this.hadSubmission) {
        this.clearSubmissionTimer()
        this.emit({
          status: 'authenticated',
          message: '登录页面已离开，手动登录流程完成'
        })
        return
      }
      await this.runManualSteps(manualSteps)
      return
    }
    const selectors = this.account.manualSelectors
    if (!selectors?.username || !selectors.password) {
      this.emit({
        status: 'needs_action',
        message: '手动配置缺少用户名或密码定位器，请先编辑账号'
      })
      return
    }

    this.emit({
      status: 'filling',
      message: '正在使用手动配置定位登录字段'
    })
    const beforeUrl = this.browser.getSnapshot().url
    const beforeGeneration = this.pageGeneration
    try {
      const commandPromise = this.runAgentCommand({
        type: 'fill-manual',
        username: this.loginUsername(),
        password: this.account.password,
        autoSubmit: this.site?.autoSubmit ?? false,
        acceptAgreements: this.shouldAcceptAgreements(),
        selectors
      })
      const outcome = await Promise.race([
        commandPromise.then((result) => ({ kind: 'result' as const, result })),
        this.waitForNavigationChange(beforeUrl, beforeGeneration, 8_000).then(
          (navigated) => ({ kind: 'navigation' as const, navigated })
        )
      ])
      if (outcome.kind === 'navigation' && outcome.navigated) {
        void commandPromise.catch(() => undefined)
        if (this.site?.autoSubmit) {
          this.hadSubmission = true
          this.emit({ status: 'submitting', message: '已提交登录，正在等待页面响应' })
          this.startSubmissionWatch()
        }
        return
      }
      this.handleFillResult(
        requireFillResult(outcome.kind === 'result' ? outcome.result : null)
      )
    } catch {
      this.emit({
        status: 'needs_action',
        message: '手动配置未能定位完整表单，请编辑账号并测试定位器'
      })
    }
  }

  private async runManualSteps(steps: RecipeStep[]): Promise<void> {
    if (!this.account || !this.site || !this.browser) {
      return
    }
    this.emit({
      status: 'filling',
      message: '正在执行手动登录步骤'
    })

    for (let index = this.manualStepIndex; index < steps.length; index += 1) {
      if (!this.browser) return
      const step = steps[index]
      if (!step) break
      const origin = safeOrigin(this.browser.getSnapshot().url)
      if (!isOriginTrusted(this.site, origin, null)) {
        this.emit({
          status: 'needs_action',
          message: `手动步骤已暂停：当前域名 ${origin || '未知'} 未被信任`
        })
        return
      }

      this.emit({
        status: 'filling',
        message: `正在执行手动步骤 ${index + 1}/${steps.length}`
      })
      const beforeUrl = this.browser.getSnapshot().url
      const beforeGeneration = this.pageGeneration
      const result = requireStepResult(
        await this.runAgentCommand({
          type: 'run-step',
          step,
          username: this.loginUsername(),
          password: this.account.password,
          acceptAgreements: this.shouldAcceptAgreements()
        })
      )
      if (!result.found) {
        this.emit({
          status: 'needs_action',
          message: `手动步骤 ${index + 1} 未找到目标元素，请编辑账号并测试定位器`
        })
        return
      }
      if (result.manualRequired) {
        this.emit({
          status: 'needs_action',
          message: `手动步骤 ${index + 1} 需要人工完成`
        })
        return
      }
      if (result.challengeDetected) {
        await this.resolveChallenge('已定位验证码输入框，请在默认浏览器中人工完成验证')
        return
      }

      this.manualStepIndex = index + 1
      if (step.type === 'click' || step.type === 'press') {
        const navigated = await this.waitForNavigationChange(
          beforeUrl,
          beforeGeneration,
          step.type === 'click' && step.navigationExpected === false ? 400 : 2_500
        )
        if (navigated) {
          this.hadSubmission = true
          if (this.manualStepIndex < steps.length) {
            this.emit({
              status: 'filling',
              message: `页面已跳转，将继续执行手动步骤 ${this.manualStepIndex + 1}/${steps.length}`
            })
          } else {
            this.emit({ status: 'submitting', message: '已提交登录，正在等待页面响应' })
            this.startSubmissionWatch()
          }
          return
        }
      } else {
        await delay(160)
      }
    }

    await delay(350)
    try {
      if (await this.sendChallengeCommand()) {
        await this.resolveChallenge('已定位验证码输入框，请在默认浏览器中人工完成验证')
        return
      }
    } catch {
      // Challenge detection is best-effort after a manual sequence.
    }
    this.emit({
      status: 'needs_action',
      message: '手动步骤已执行，请在默认浏览器中确认登录结果'
    })
  }

  private async runRecipe(): Promise<boolean> {
    const recipe = this.currentRecipe()
    if (!recipe || !this.site || !this.account || !this.browser || this.recipeRunning) {
      return false
    }
    this.recipeRunning = true
    try {
      while (
        this.browser &&
        this.stepIndex < recipe.steps.length
      ) {
        const step = recipe.steps[this.stepIndex]
        if (!step) {
          break
        }
        if (step.type === 'acceptCertWarning') {
          const handled = await this.inspectCertificateWarning(true)
          this.stepIndex += 1
          if (handled) {
            this.hadSubmission = false
            this.startSubmissionWatch()
            return true
          }
          continue
        }
        const origin = safeOrigin(this.browser.getSnapshot().url)
        if (!isOriginTrusted(this.site, origin, recipe)) {
          this.emit({
            status: 'needs_action',
            message: `回放暂停：当前域名 ${origin || '未知'} 未被信任`
          })
          return true
        }

        this.emit({ status: 'filling', message: `正在执行登录步骤 ${this.stepIndex + 1}` })
        const beforeGeneration = this.pageGeneration
        const beforeUrl = this.browser.getSnapshot().url
        const result = requireStepResult(
          await this.runAgentCommand({
            type: 'run-step',
            step,
            username: this.loginUsername(),
            password: this.account.password,
            acceptAgreements: this.shouldAcceptAgreements()
          })
        )
        if (!result.found) {
          break
        }
        if (result.manualRequired) {
          this.emit({
            status: 'needs_action',
            message: `登录步骤 ${this.stepIndex + 1} 需要人工完成，请在默认浏览器中继续`
          })
          return true
        }
        if (result.challengeDetected) {
          await this.resolveChallenge('已定位验证码输入框，请在默认浏览器中人工完成验证')
          return true
        }
        this.stepIndex += 1

        if (step.type === 'click' || step.type === 'press') {
          const navigated = await this.waitForNavigationChange(
            beforeUrl,
            beforeGeneration,
            step.type === 'click' && step.navigationExpected === false ? 400 : 2_500
          )
          if (navigated) {
            this.handledGeneration = -1
            this.schedulePageRun(80)
            return true
          }
          try {
            if (await this.sendChallengeCommand()) {
              await this.resolveChallenge('已定位验证码输入框，请在默认浏览器中人工完成验证')
              return true
            }
          } catch {
            // A challenge check is best-effort; the recipe can still continue.
          }
        } else {
          await delay(180)
        }
      }

      if (this.stepIndex >= recipe.steps.length) {
        await delay(900)
        try {
          if (await this.sendChallengeCommand()) {
            await this.resolveChallenge('已定位验证码输入框，请在默认浏览器中人工完成验证')
            return true
          }
        } catch {
          // Continue to the normal completion check below.
        }
        const currentUrl = this.browser?.getSnapshot().url ?? ''
        if (
          recipe.successCheck?.urlPrefix &&
          stripQuery(currentUrl).startsWith(recipe.successCheck.urlPrefix)
        ) {
          this.emit({ status: 'authenticated', message: '登录流程回放完成' })
          return true
        }
        this.emit({
          status: 'needs_action',
          message: '登录步骤已执行，请在默认浏览器中确认是否已登录'
        })
        return true
      }
      return false
    } catch {
      if (!this.genericFallbackTried) {
        this.genericFallbackTried = true
        this.emit({
          status: 'needs_action',
          message: '录制流程未能完整执行，已切换为通用识别'
        })
      }
      return false
    } finally {
      this.recipeRunning = false
    }
  }

  /** 需求九：试跑整条录制流程（预检 → 高亮慢动作回放 → 断言报告）。 */
  async trialStart(options: { openTarget?: boolean } = {}): Promise<TrialReport> {
    if (this.state.recording) {
      throw new Error('正在录制登录流程，请先结束录制再试跑')
    }
    if (this.recipeRunning) {
      throw new Error('登录流程正在自动回放，请稍后再试跑')
    }
    const recipe = this.currentRecipe()
    if (!recipe || recipe.steps.length === 0) {
      throw new Error('这个账号还没有可试跑的录制流程')
    }
    if (!this.account) {
      throw new Error('登录会话尚未就绪，请重新打开账号')
    }
    if (!this.account.username.trim()) {
      throw new Error('账号缺少用户名，无法试跑')
    }
    if (!this.account.password) {
      throw new Error('账号缺少密码，无法试跑')
    }
    if (!this.browser) {
      throw new Error('请先在浏览器中打开登录页，再开始试跑')
    }
    const startedAt = Date.now()
    const report = this.createTrialReport(recipe, startedAt)
    this.trialRun = { report, stepIndex: 0, busy: false }
    const currentUrl = this.browser.getSnapshot().url || this.state.currentUrl
    report.currentUrl = currentUrl
    if (!isTrialStartPage(currentUrl, recipe.startUrl)) {
      report.phase = 'precheck'
      report.openTargetNeeded = true
      report.blockedReason = '当前页面不是目标登录页'
      report.log.push(`[${trialClock(startedAt)}] 预检：当前地址与流程起始页不一致`)
      if (!options.openTarget) {
        this.emitTrial()
        return report
      }
      report.log.push(`[${trialClock(Date.now())}] 预检：正在打开目标登录页…`)
      try {
        await this.browser.navigate(recipe.startUrl)
        await this.browser.waitForLoad(15_000)
      } catch {
        report.phase = 'finished'
        report.finishedAt = Date.now()
        report.blockedReason = '打开目标登录页失败，请检查流程起始地址'
        report.failureReason = report.blockedReason
        report.log.push(`[${trialClock(Date.now())}] 预检：打开目标登录页失败`)
        this.emitTrial()
        return report
      }
      report.openTargetNeeded = false
      report.blockedReason = undefined
      report.currentUrl = this.browser.getSnapshot().url || recipe.startUrl
      report.log.push(`[${trialClock(Date.now())}] 预检：已打开目标登录页`)
    } else {
      report.log.push(`[${trialClock(startedAt)}] 预检：当前页面就是目标登录页`)
    }
    this.emitTrial()
    return this.advanceTrial()
  }

  /** 人工完成验证码/二次验证后继续试跑。 */
  async trialContinue(): Promise<TrialReport> {
    const run = this.trialRun
    if (!run) {
      throw new Error('没有正在进行的试跑')
    }
    if (run.busy || run.report.phase !== 'paused') {
      return run.report
    }
    run.report.phase = 'running'
    run.report.log.push(`[${trialClock(Date.now())}] 继续试跑`)
    return this.advanceTrial()
  }

  private async advanceTrial(): Promise<TrialReport> {
    const run = this.trialRun
    if (!run) {
      throw new Error('没有正在进行的试跑')
    }
    const recipe = this.currentRecipe()
    if (!recipe || !this.account || !this.browser) {
      run.report.phase = 'finished'
      run.report.finishedAt = Date.now()
      run.report.failureReason = '登录会话已关闭，试跑中断'
      this.emitTrial()
      throw new Error('登录会话已关闭，试跑中断')
    }
    run.busy = true
    // 试跑期间不让页面事件再触发自动回放，避免两套流程抢同一个页面。
    this.recipeRunning = true
    let paused = false
    try {
      while (run.stepIndex < recipe.steps.length) {
        const index = run.stepIndex
        const step = recipe.steps[index]
        if (!step) break
        if (step.type === 'acceptCertWarning') {
          run.stepIndex += 1
          this.updateTrialStep(run, index, 'skipped', '证书提示步骤，试跑中跳过')
          continue
        }
        const pageUrl = this.browser.getSnapshot().url || run.report.currentUrl
        const origin = safeOrigin(pageUrl)
        if (!this.site || !isOriginTrusted(this.site, origin, recipe)) {
          run.report.failedIndex = index
          run.report.failureReason = `当前域名 ${origin || '未知'} 未被信任，试跑已停止`
          this.updateTrialStep(run, index, 'failed', '当前域名未信任')
          break
        }
        this.updateTrialStep(run, index, 'running', '正在执行')
        await delay(TRIAL_STEP_DELAY_MS)
        await this.runAgentCommand({ type: 'highlight', step }).catch(() => null)
        await delay(TRIAL_HIGHLIGHT_MS)
        if (!this.browser) {
          throw new Error('浏览器已关闭，试跑中断')
        }
        const beforeUrl = this.browser.getSnapshot().url
        const beforeGeneration = this.pageGeneration
        const result = requireStepResult(
          await this.runAgentCommand({
            type: 'run-step',
            step,
            username: this.loginUsername(),
            password: this.account.password,
            acceptAgreements: this.shouldAcceptAgreements()
          })
        )
        if (
          result.manualRequired ||
          result.challengeDetected ||
          step.type === 'focusChallenge'
        ) {
          this.updateTrialStep(run, index, 'manual', '等待人工完成验证码/二次验证')
          run.report.phase = 'paused'
          paused = true
          return run.report
        }
        if (!result.found) {
          run.report.failedIndex = index
          run.report.failureReason = '找不到匹配元素（选择器未匹配到页面元素）'
          this.updateTrialStep(run, index, 'failed', '找不到匹配元素')
          break
        }
        run.stepIndex += 1
        this.updateTrialStep(
          run,
          index,
          'success',
          result.clicked ? '已点击匹配元素' : '已执行'
        )
        if (step.type === 'click' || step.type === 'press') {
          const navigated = await this.waitForNavigationChange(
            beforeUrl,
            beforeGeneration,
            step.type === 'click' && step.navigationExpected === false ? 400 : 2_500
          )
          if (navigated) {
            this.handledGeneration = -1
          }
          await delay(160)
        } else {
          await delay(180)
        }
      }
      await delay(700)
      if (!this.browser) {
        throw new Error('浏览器已关闭，试跑中断')
      }
      if (typeof run.report.failedIndex === 'number') {
        run.report.phase = 'finished'
        run.report.ok = false
        run.report.finishedAt = Date.now()
        run.report.log.push(
          `[${trialClock(Date.now())}] 试跑失败：${run.report.failureReason ?? '步骤执行失败'}`
        )
        return run.report
      }
      const currentUrl = this.browser.getSnapshot().url || run.report.currentUrl
      const expectedPrefix = recipe.successCheck?.urlPrefix
      const matched = expectedPrefix
        ? stripQuery(currentUrl).startsWith(expectedPrefix)
        : this.state.status === 'authenticated'
      run.report.currentUrl = currentUrl
      run.report.successCheck = { matched, expectedPrefix, currentUrl }
      if (matched) {
        run.report.ok = true
        run.report.log.push(`[${trialClock(Date.now())}] 校验登录结果：通过`)
      } else {
        run.report.ok = false
        run.report.failureReason =
          run.report.failureReason ??
          (expectedPrefix
            ? '校验登录结果失败：当前地址不在成功页前缀内'
            : '校验登录结果失败：没有进入登录成功页面')
        run.report.failedIndex = run.report.failedIndex ?? recipe.steps.length
        run.report.log.push(`[${trialClock(Date.now())}] 校验登录结果：未通过`)
      }
      run.report.phase = 'finished'
      run.report.finishedAt = Date.now()
      return run.report
    } catch (error) {
      run.report.phase = 'finished'
      run.report.ok = false
      run.report.finishedAt = Date.now()
      run.report.failureReason =
        error instanceof Error ? error.message : '试跑过程中出现未知错误'
      run.report.log.push(`[${trialClock(Date.now())}] 试跑中断：${run.report.failureReason}`)
      return run.report
    } finally {
      run.busy = false
      if (!paused) {
        this.recipeRunning = false
      }
      this.emitTrial()
    }
  }

  private createTrialReport(recipe: LoginRecipe, startedAt: number): TrialReport {
    return {
      phase: 'running',
      ok: false,
      startedAt,
      startUrl: recipe.startUrl,
      currentUrl: this.browser?.getSnapshot().url ?? this.state.currentUrl,
      steps: recipe.steps.map((step, index) => ({
        index,
        type: step.type,
        label: trialStepLabel(step),
        status: 'pending' as const,
        at: startedAt
      })),
      log: []
    }
  }

  private updateTrialStep(
    run: { report: TrialReport; stepIndex: number; busy: boolean },
    index: number,
    status: TrialStepReport['status'],
    detail: string
  ): void {
    const entry = run.report.steps[index]
    if (!entry) return
    entry.status = status
    entry.detail = detail
    entry.at = Date.now()
    run.report.log.push(`[${trialClock(entry.at)}] 步骤${index + 1}：${detail}`)
    if (run.report.log.length > 200) {
      run.report.log.splice(0, run.report.log.length - 200)
    }
    run.report.currentUrl = this.browser?.getSnapshot().url || run.report.currentUrl
    this.emitTrial()
  }

  private emitTrial(): void {
    const run = this.trialRun
    const listener = this.onTrialProgress
    if (!run || !listener) return
    try {
      listener({ report: structuredClone(run.report), running: run.busy })
    } catch {
      // 进度只是辅助展示，失败不影响试跑本身。
    }
  }

  private async waitForNavigationChange(
    beforeUrl: string,
    beforeGeneration: number,
    timeoutMilliseconds: number
  ): Promise<boolean> {
    const deadline = Date.now() + timeoutMilliseconds
    while (Date.now() < deadline) {
      if (this.navigationPending || this.pageGeneration !== beforeGeneration) {
        return true
      }
      const currentUrl = this.browser?.getSnapshot().url ?? ''
      if (currentUrl && currentUrl !== beforeUrl) {
        return true
      }
      await delay(100)
    }
    return false
  }

  private shouldAutoSubmitChallenge(): boolean {
    // 录制流程沿用旧行为（识别成功后连带提交），登录流程尊重「自动提交」开关。
    if (this.mode === 'record') return true
    return Boolean(this.site?.autoSubmit)
  }

  private captchaOcrReady(): boolean {
    return this.vault.getSettings().captchaOcrEnabled && isCaptchaOcrAvailable()
  }

  private async resolveChallenge(message: string): Promise<boolean> {
    this.challengeSeen = true
    this.recordingChallengeDetected = true
    this.captchaSubmitFailed = false
    const autoSubmit = this.shouldAutoSubmitChallenge()
    if (!this.captchaInFlight) {
      this.captchaInFlight = this.tryAutoCaptcha(autoSubmit)
        .catch(() => false)
        .finally(() => {
          this.captchaInFlight = null
        })
    }
    const solved = await this.captchaInFlight
    if (solved) {
      if (!autoSubmit) {
        this.emit({
          status: 'needs_action',
          message: '验证码已本地识别并填好，确认后请手动提交'
        })
        return true
      }
      if (this.captchaSubmitFailed) {
        // 识别并填好了，但没能点中提交按钮：别谎报「已提交」，交给人工确认。
        this.emit({
          status: 'needs_action',
          message: '验证码已自动填好，但没能点到提交按钮，请手动提交'
        })
        return true
      }
      if (!this.hadSubmission) {
        this.hadSubmission = true
        this.emit({
          status: 'submitting',
          message: '验证码已自动填写并提交，正在等待页面响应'
        })
      }
      this.startSubmissionWatch()
      return true
    }
    this.emit({
      status: 'awaiting_manual_challenge',
      message: this.captchaOcrReady()
        ? '没能本地识别这个验证码，请手动输入'
        : message
    })
    return false
  }

  private async tryAutoCaptcha(autoSubmit: boolean): Promise<boolean> {
    const browser = this.browser
    if (!browser) return false
    if (!this.captchaOcrReady()) return false
    for (let round = 0; round < 3; round += 1) {
      const probe = await this.probeCaptcha()
      if (!probe?.detected || !probe.image) return false
      const imageKey = probe.imageKey ?? ''
      if (imageKey) this.challengeWatchKey = imageKey
      let text = ''
      const inline = this.decodeCaptchaDataUrl(probe.imageDataUrl)
      try {
        const png = inline ?? (await browser.captureScreenshotRegion(probe.image))
        text = await recognizeCaptcha(png, { uppercase: this.captchaAttempt >= 1 })
      } catch {
        text = ''
        if (!inline) return false
      }
      if (!text) {
        await this.runAgentCommand({ type: 'captcha-refresh' }).catch(() => null)
        await delay(600)
        continue
      }
      this.captchaAttempt += 1
      this.emit({
        status: 'filling',
        message: `已识别验证码，正在自动填写（第 ${this.captchaAttempt} 次）`
      })
      const fillOutcome = await this.fillCaptcha(text, autoSubmit)
      if (!fillOutcome.filled) return false
      if (!autoSubmit) return true
      if (!fillOutcome.submitted) {
        this.captchaSubmitFailed = true
        return true
      }
      const outcome = await this.waitChallengeOutcome(imageKey)
      if (outcome === 'cleared') return true
      if (outcome === 'stuck') {
        await this.runAgentCommand({ type: 'captcha-refresh' }).catch(() => null)
        await delay(700)
      }
    }
    return false
  }

  private async waitChallengeOutcome(
    imageKey: string
  ): Promise<'cleared' | 'changed' | 'stuck'> {
    for (let step = 0; step < 10; step += 1) {
      await delay(450)
      const probe = await this.probeCaptcha(1)
      if (!probe) continue
      if (!probe.detected) return 'cleared'
      const nextKey = probe.imageKey ?? ''
      if (!imageKey || nextKey !== imageKey) return 'changed'
    }
    return 'stuck'
  }

  private async probeCaptcha(retries = 5): Promise<CaptchaProbeResult | null> {
    for (let attempt = 0; attempt < retries; attempt += 1) {
      try {
        const result = (await this.runAgentCommand({ type: 'captcha-probe' })) as
          | CaptchaProbeResult
          | null
        if (result) return result
      } catch {
        // Page may be mid-navigation; wait and retry.
      }
      await delay(350)
    }
    return null
  }

  private decodeCaptchaDataUrl(dataUrl: string | undefined): Buffer | null {
    if (!dataUrl || !dataUrl.startsWith('data:image/')) return null
    if (dataUrl.length > 2_000_000) return null
    const comma = dataUrl.indexOf(',')
    if (comma < 0) return null
    try {
      const buffer = Buffer.from(dataUrl.slice(comma + 1), 'base64')
      return buffer.length > 200 ? buffer : null
    } catch {
      return null
    }
  }

  private async fillCaptcha(
    text: string,
    submit: boolean
  ): Promise<{ filled: boolean; submitted: boolean }> {
    try {
      const result = (await this.runAgentCommand({
        type: 'captcha-fill',
        value: text,
        // 提交交给 submitCaptchaChallenge：它先用真实鼠标点击，失败再退回页内点击。
        submit: false
      })) as CaptchaFillResult | null
      if (!result?.filled) return { filled: false, submitted: false }
      if (!submit) return { filled: true, submitted: false }
      const submitted = await this.submitCaptchaChallenge()
      return { filled: true, submitted }
    } catch {
      return { filled: false, submitted: false }
    }
  }

  /**
   * 验证码填好后触发提交。
   * 优先让页面给出按钮位置，再由主进程发 CDP 真实鼠标事件（isTrusted 为真，
   * 也能覆盖 div/span 做的按钮）；拿不到位置才退回页内 JS 点击。
   */
  private async submitCaptchaChallenge(): Promise<boolean> {
    const browser = this.browser
    if (!browser) return false
    const acceptAgreements = this.shouldAcceptAgreements()
    let target: CaptchaSubmitResult | null = null
    try {
      target = (await this.runAgentCommand({
        type: 'captcha-submit',
        trusted: true,
        acceptAgreements
      })) as CaptchaSubmitResult | null
    } catch {
      target = null
    }
    if (target?.rect) {
      const clicked = await browser.clickPoint(target.rect)
      if (clicked) {
        if (target.pressEnterAfter) {
          await delay(120)
          await browser.pressEnter().catch(() => false)
        } else {
          await delay(60)
        }
        return true
      }
    }
    try {
      const fallback = (await this.runAgentCommand({
        type: 'captcha-submit',
        acceptAgreements
      })) as CaptchaSubmitResult | null
      return Boolean(fallback?.submitted)
    } catch {
      return false
    }
  }

  private handleFillResult(result: FillResult): void {
    if (result.challengeDetected) {
      this.challengeSeen = true
      this.recordingChallengeDetected = true
      void this.resolveChallenge(
        '账号密码已填充，请在默认浏览器中人工完成验证码或二次验证'
      )
      return
    }

    if (result.submitted) {
      this.hadSubmission = true
      this.emit({ status: 'submitting', message: '已提交登录，正在等待页面响应' })
      this.startSubmissionWatch()
      return
    }

    if (result.formFound && (result.usernameFilled || result.passwordFilled)) {
      this.emit({
        status: 'needs_action',
        message:
          this.mode === 'record'
            ? '账号密码已填入，请继续在默认浏览器中完成登录'
            : '账号密码已填充，请确认页面后手动提交'
      })
      return
    }

    if (this.hadSubmission || this.challengeSeen) {
      this.clearSubmissionTimer()
      this.captchaAttempt = 0
      this.emit({ status: 'authenticated', message: '登录页面已离开，登录流程完成' })
      return
    }

    const currentUrl = stripQuery(this.browser?.getSnapshot().url ?? '')
    const startUrl = stripQuery(this.site?.startUrl ?? '')
    if (
      currentUrl &&
      startUrl &&
      currentUrl !== startUrl &&
      isHttpUrl(currentUrl)
    ) {
      this.clearSubmissionTimer()
      this.captchaAttempt = 0
      this.emit({ status: 'authenticated', message: '已有会话仍然有效，已直接打开站点' })
      return
    }

    this.emit({
      status: 'needs_action',
      message: '未识别到登录表单，可能已经登录或页面结构较特殊'
    })
  }

  private recordAction(rawStep: unknown, frameId = ''): void {
    if (this.mode !== 'record' || this.state.recordingPaused) {
      return
    }
    const parsed = recipeStepSchema.safeParse(rawStep)
    if (!parsed.success || this.recordingSteps.length >= 30) {
      if (!parsed.success) {
        this.rejectedRecordEvents += 1
      }
      return
    }
    const step = parsed.data as RecipeStep
    const selectorKey =
      step.type === 'acceptCertWarning'
        ? ''
        : step.type === 'focusChallenge'
          ? (step.selector?.candidates.join('|') ?? '')
          : step.selector.candidates.join('|')
    const stepKey = `${stripQuery(this.browser?.getSnapshot().url ?? '')}:${frameId}:${step.type}:${selectorKey}`
    if (this.recordedStepKeys.has(stepKey)) {
      return
    }
    this.recordedStepKeys.add(stepKey)
    this.recordingSteps = addRecordedStep(this.recordingSteps, step)
    this.appendDraftStep(step)
    if (step.type === 'focusChallenge') {
      this.recordingChallengeDetected = true
    }
    this.emitRecordingState()
  }

  private async runAgentCommand(command: BrowserAgentCommand): Promise<unknown> {
    if (!this.browser) {
      throw new Error('浏览器尚未打开')
    }
    return this.browser.runAgentCommand(command)
  }

  private async sendChallengeCommand(): Promise<boolean> {
    const result = (await this.runAgentCommand({ type: 'detect-challenge' })) as
      | ChallengeResult
      | null
    return Boolean(result?.detected)
  }

  private recordOrigin(url: string): void {
    if (this.mode !== 'record') {
      return
    }
    const origin = safeOrigin(url)
    if (origin) {
      this.recordingOrigins.add(origin)
    }
  }

  private scheduleCertificateWarningCheck(): void {
    this.clearCertificateTimer()
    this.certificateCheckTimer = setTimeout(() => {
      this.certificateCheckTimer = null
      void this.inspectCertificateWarning(this.mode !== 'record')
    }, 350)
  }

  private clearCertificateTimer(): void {
    if (this.certificateCheckTimer) {
      clearTimeout(this.certificateCheckTimer)
      this.certificateCheckTimer = null
    }
  }

  private async inspectCertificateWarning(autoAccept: boolean): Promise<boolean> {
    if (!this.browser || this.destroyed) {
      return false
    }
    const result = (await this.runAgentCommand({
      type: 'detect-cert-warning'
    }).catch(() => null)) as { detected?: boolean } | null
    if (!result?.detected) {
      return false
    }

    if (this.mode === 'record') {
      if (!this.state.recordingPaused) {
        this.recordingCertificatePending = true
      }
      this.emit({
        status: 'needs_action',
        message: '检测到证书拦截页，请在浏览器中继续前往目标站点'
      })
      return true
    }

    if (!autoAccept) {
      return true
    }
    this.emit({
      status: 'opening',
      message: '正在处理证书拦截页',
      isLoading: true
    })
    const accepted = (await this.runAgentCommand({
      type: 'accept-cert-warning'
    }).catch(() => null)) as { accepted?: boolean } | null
    if (accepted?.accepted) {
      this.startSubmissionWatch()
    }
    return true
  }

  private recordCertificateWarningStep(): void {
    this.recordingCertificatePending = false
    if (this.state.recordingPaused) {
      return
    }
    this.recordAction(
      {
        id: randomUUID(),
        type: 'acceptCertWarning',
        optional: true
      },
      'certificate-warning'
    )
  }

  private emitRecordingState(message = this.state.message): void {
    this.emit({
      recordingStepCount: this.recordingSteps.length,
      recordingSteps: this.recordingSteps.map(toRecordingStepSummary),
      recordingPaused: Boolean(this.state.recordingPaused),
      recordingStartedAt:
        this.recordingStartedAtMs > 0
          ? new Date(this.recordingStartedAtMs).toISOString()
          : undefined,
      recordingPausedAt: this.recordingPausedAtMs
        ? new Date(this.recordingPausedAtMs).toISOString()
        : undefined,
      message
    })
  }

  private currentRecipe(): LoginRecipe | null {
    if (!this.account) {
      return this.site?.recipe ?? null
    }
    const recipes = this.account.recipes ?? []
    return (
      recipes.find((entry) => entry.id === this.account?.activeRecipeId)?.recipe ??
      recipes[0]?.recipe ??
      this.site?.recipe ??
      null
    )
  }

  private emit(patch: Partial<LoginViewState>): void {
    this.state = { ...this.state, ...patch }
    if (this.embeddedLabel && this.embeddedProvider) {
      this.embeddedProvider.update(this.embeddedLabel, {
        ...(patch.pageTitle !== undefined
          ? { title: patch.pageTitle, pageTitle: patch.pageTitle }
          : {}),
        ...(patch.isLoading !== undefined ? { isLoading: patch.isLoading } : {})
      })
    }
    this.onState(this.getState())
  }

  private clearPageTimer(): void {
    if (this.pageRunTimer) {
      clearTimeout(this.pageRunTimer)
      this.pageRunTimer = null
    }
  }

  /** 页面停在被处理状态时持续探测验证码，覆盖「手动提交后才出现验证码」的场景。 */
  private armChallengeWatch(): void {
    if (this.challengeWatchTimer) return
    this.challengeWatchTimer = setInterval(() => {
      void this.tickChallengeWatch()
    }, 1_600)
    this.challengeWatchTimer.unref()
  }

  private stopChallengeWatch(): void {
    if (this.challengeWatchTimer) {
      clearInterval(this.challengeWatchTimer)
      this.challengeWatchTimer = null
    }
    this.challengeWatchBusy = false
    this.challengeWatchFails = 0
  }

  private async tickChallengeWatch(): Promise<void> {
    if (this.challengeWatchBusy || this.destroyed || !this.browser) return
    if (this.mode !== 'login') return
    if (
      this.state.status !== 'needs_action' &&
      this.state.status !== 'awaiting_manual_challenge'
    ) {
      return
    }
    if (this.captchaInFlight) return
    // 连续两次识别失败就停手，避免反复刷新验证码打扰用户。
    if (this.challengeWatchFails >= 2) return
    this.challengeWatchBusy = true
    try {
      const probe = await this.probeCaptcha(1)
      if (!probe?.detected) return
      // 用户已经手动输入内容时不再代填。
      if (probe.value && probe.value.trim()) return
      // 确认页面真的出现验证码后再检查 OCR 环境，避免无验证码时每次 tick 都做探测。
      if (!this.captchaOcrReady()) return
      const key = probe.imageKey ?? ''
      if (key && key === this.challengeWatchKey) return
      this.challengeWatchKey = key
      const solved = await this.resolveChallenge(
        '检测到验证码，请在默认浏览器中人工完成验证'
      )
      this.challengeWatchFails = solved ? 0 : this.challengeWatchFails + 1
    } catch {
      // 页面可能正在跳转，下一轮再试。
    } finally {
      this.challengeWatchBusy = false
    }
  }

  private startSubmissionWatch(): void {
    this.clearSubmissionTimer()
    this.submissionTimer = setTimeout(() => {
      if (this.browser && this.state.status === 'submitting') {
        this.emit({
          status: 'needs_action',
          message: '页面尚未跳转，请在默认浏览器中确认是否已登录或处理页面提示'
        })
      }
    }, 8_000)
    this.submissionTimer.unref()
  }

  private clearSubmissionTimer(): void {
    if (this.submissionTimer) {
      clearTimeout(this.submissionTimer)
      this.submissionTimer = null
    }
  }
}

export function isOriginTrusted(
  site: Site,
  origin: string,
  recipe: LoginRecipe | null = site.recipe ?? null
): boolean {
  return isOriginAllowed(origin, [
    ...site.allowedOrigins,
    ...(recipe?.allowedOrigins ?? [])
  ])
}

function toRecordingStepSummary(step: RecipeStep): RecordingStepSummary {
  if (step.type === 'acceptCertWarning') {
    return { id: step.id, type: step.type }
  }
  const selector = 'selector' in step ? step.selector : undefined
  if (!selector) {
    return { id: step.id, type: step.type }
  }
  const selectorLabel =
    selector.text?.trim().slice(0, 80) ||
    selector.candidates[0]?.slice(0, 120) ||
    undefined
  return {
    id: step.id,
    type: step.type,
    ...(step.type === 'paste' ? { source: step.source } : {}),
    ...(selectorLabel ? { selectorLabel } : {})
  }
}

function requireFillResult(value: unknown): FillResult {
  if (!value || typeof value !== 'object') {
    throw new Error('页面未返回填充结果')
  }
  return value as FillResult
}

function requireStepResult(value: unknown): StepResult {
  if (!value || typeof value !== 'object') {
    throw new Error('页面未返回步骤结果')
  }
  return value as StepResult
}

function removeManagedDirectory(
  userDataPath: string,
  rootName: 'BrowserProfiles' | 'Partitions',
  directoryName: string
): void {
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(directoryName)) {
    throw new Error('无效的会话目录')
  }
  const root = resolve(userDataPath, rootName)
  const target = resolve(
    rootName === 'BrowserProfiles'
      ? browserProfileDirectory(userDataPath, directoryName)
      : partitionDirectory(userDataPath, directoryName)
  )
  if (!target.startsWith(`${root}${sep}`)) {
    throw new Error('拒绝删除保险库之外的目录')
  }
  rmSync(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 })
}

export function clearManagedSessionDirectories(
  userDataPath: string,
  accountId: string
): void {
  removeManagedDirectory(userDataPath, 'BrowserProfiles', accountId)
  try {
    removeManagedDirectory(userDataPath, 'Partitions', `autologin-${accountId}`)
  } catch {
    // Partitions from older desktop builds may still be locked by a stale process.
  }
}

export async function clearManagedSessionDirectoriesWithRetry(
  userDataPath: string,
  accountId: string
): Promise<void> {
  let lastError: unknown
  for (let attempt = 0; attempt < 6; attempt += 1) {
    try {
      clearManagedSessionDirectories(userDataPath, accountId)
      return
    } catch (error) {
      lastError = error
      if (attempt < 5) await delay(250)
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error('清除网站会话失败')
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

/** 试跑日志的时间戳（本地 HH:MM:SS），让用户能把日志和画面动作对上。 */
function trialClock(at: number): string {
  const date = new Date(at)
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function trialStepLabel(step: RecipeStep): string {
  switch (step.type) {
    case 'fillUsername':
      return '填充用户名'
    case 'fillPassword':
      return '填充密码'
    case 'click':
      return '点击元素'
    case 'press':
      return '按键'
    case 'paste':
      return '粘贴文本'
    case 'focusChallenge':
      return '聚焦验证码/二次验证'
    case 'acceptCertWarning':
      return '接受证书提示'
    default:
      return '执行步骤'
  }
}

function isTrialStartPage(current: string, start: string): boolean {
  const currentUrl = stripQuery(current)
  const startUrl = stripQuery(start)
  if (!currentUrl || !startUrl) return false
  return currentUrl === startUrl || currentUrl.startsWith(startUrl)
}

async function withTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  fallback: T
): Promise<T> {
  let timer: NodeJS.Timeout | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), milliseconds)
        timer.unref()
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function emptyRecipe(startUrl: string): LoginRecipe {
  const now = new Date().toISOString()
  return {
    version: 1,
    startUrl,
    allowedOrigins: [safeOrigin(startUrl)].filter(Boolean),
    steps: [],
    createdAt: now,
    updatedAt: now
  }
}

function addRecordedStep(
  steps: RecipeStep[],
  step: RecipeStep
): RecipeStep[] {
  let next = steps
  const mergedAway: RecipeStep[] = []
  if (step.type === 'paste' && step.source !== 'literal') {
    const selectorKey =
      step.selector.candidates[0] ??
      step.selector.text ??
      ''
    const replacedType =
      step.source === 'password' ? 'fillPassword' : 'fillUsername'
    next = next.filter((existing) => {
      const replaced =
        existing.type === replacedType &&
        'selector' in existing &&
        existing.selector?.candidates[0] === selectorKey
      if (replaced) mergedAway.push(existing)
      return !replaced
    })
  }
  if (mergedAway.length === 0) return [...next, step]
  return [
    ...next,
    { ...step, mergedFrom: [...(step.mergedFrom ?? []), ...mergedAway] }
  ]
}

interface PendingRecipeFile {
  accountId: string
  siteId: string
  recipeId: string
  name: string
  recipe: LoginRecipe
  createdAt: string
  /** 重新生成流程时写入：合并时按 recipeId 覆盖原流程而不是新增。 */
  replace?: boolean
}

function parsePendingRecipeFile(source: string): PendingRecipeFile | null {
  try {
    const payload = JSON.parse(readFileSync(source, 'utf8')) as PendingRecipeFile
    if (
      !payload?.accountId ||
      !payload.siteId ||
      !payload.recipeId ||
      !payload.name ||
      !payload.recipe
    ) {
      return null
    }
    return payload
  } catch {
    return null
  }
}

export function migratePendingRecipeFiles(
  sourceDirectory: string,
  targetDirectory: string
): number {
  const source = resolve(sourceDirectory)
  const target = resolve(targetDirectory)
  if (source.toLowerCase() === target.toLowerCase()) {
    return 0
  }

  mkdirSync(target, { recursive: true })
  let entries: string[]
  try {
    entries = readdirSync(source)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 0
    }
    throw error
  }

  let migrated = 0
  for (const entry of entries) {
    if (!entry.endsWith('.json')) continue
    const sourcePath = join(source, entry)
    if (!parsePendingRecipeFile(sourcePath)) continue
    mkdirSync(target, { recursive: true })
    copyFileSync(sourcePath, join(target, entry))
    rmSync(sourcePath, { force: true })
    migrated += 1
  }
  return migrated
}

interface DraftLine {
  kind?: string
  accountId?: string
  siteId?: string
  startUrl?: string
  step?: unknown
  url?: string
}

/**
 * 从 append-only 草稿（recording-drafts/<session>.jsonl）恢复一条流程。
 * 这个文件在录制过程中逐步写入，不依赖「结束并保存」是否成功，
 * 所以主进程卡死、被强杀、断电都不会丢。
 */
async function recoverDraftSession(
  file: string,
  vault: VaultManager,
  userDataPath: string
): Promise<boolean> {
  try {
    const raw = await readFile(file, 'utf8')
    let steps: RecipeStep[] = []
    const origins = new Set<string>()
    let accountId = ''
    let startUrl = ''

    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      let entry: DraftLine
      try {
        entry = JSON.parse(line) as DraftLine
      } catch {
        continue
      }
      if (entry.kind === 'header') {
        accountId = entry.accountId ?? ''
        startUrl = entry.startUrl ?? ''
        const origin = safeOrigin(startUrl)
        if (origin) origins.add(origin)
        continue
      }
      if (entry.kind === 'undo') {
        steps.pop()
        continue
      }
      if (entry.kind !== 'step' || !entry.step) continue
      const parsed = recipeStepSchema.safeParse(entry.step)
      if (parsed.success) {
        steps = addRecordedStep(steps, parsed.data as RecipeStep)
      }
      const origin = safeOrigin(entry.url ?? '')
      if (origin) origins.add(origin)
    }

    if (!accountId || steps.length === 0) {
      return false
    }

    const data = vault.requireData()
    const account = data.accounts.find((item) => item.id === accountId)
    if (!account) {
      return false
    }
    if ((account.recipes?.length ?? 0) >= 3) {
      return false
    }

    const now = new Date().toISOString()
    const recipeId = randomUUID()
    const recipe: LoginRecipe = {
      version: 1,
      startUrl,
      allowedOrigins: [...origins],
      steps,
      manualChallenge: steps.some((step) => step.type === 'focusChallenge'),
      createdAt: now,
      updatedAt: now
    }

    const recipes = account.recipes ?? []
    let sequence = recipes.length + 1
    while (recipes.some((item) => item.name === `录制流程 ${sequence}（恢复）`)) {
      sequence += 1
    }
    account.recipes = [
      ...recipes,
      { id: recipeId, name: `录制流程 ${sequence}（恢复）`, recipe }
    ]
    account.updatedAt = now
    await vault.saveAsync({ tabIds: [account.tabId] })
    await rm(file, { force: true })

    appendAppLog(userDataPath, {
      level: 'success',
      category: 'login',
      message: `已从录制草稿恢复流程（${steps.length} 步）`,
      details: `账号：${account.label}`
    })
    return true
  } catch {
    return false
  }
}

/**
 * 保险库解锁后把遗留的待合并录制流程补回去。
 * 保险库写入卡住或崩溃时，录制结果仍留在 pending-recipes 目录里，不会丢。
 */
export async function mergePendingRecipes(
  userDataPath: string,
  vault: VaultManager,
  configuredDirectory = vault.getSettings().recordingDraftDirectory
): Promise<number> {
  let merged = 0
  const directories = [
    ...new Set([
      resolveRecordingDraftDirectory(userDataPath, configuredDirectory),
      resolveRecordingDraftDirectory(userDataPath)
    ])
  ]
  for (const directory of directories) {
    let entries: string[]
    try {
      entries = await readdir(directory)
    } catch {
      continue
    }

    for (const entry of entries) {
      if (entry.endsWith('.jsonl')) {
        const recovered = await recoverDraftSession(join(directory, entry), vault, userDataPath)
        if (recovered) {
          merged += 1
        }
        continue
      }
      if (!entry.endsWith('.json')) continue
      const file = join(directory, entry)
      try {
        const payload = JSON.parse(await readFile(file, 'utf8')) as PendingRecipeFile
        if (
          !payload?.accountId ||
          !payload.siteId ||
          !payload.recipeId ||
          !payload.name ||
          !payload.recipe
        ) {
          continue
        }
        const data = vault.requireData()
        const account = data.accounts.find((item) => item.id === payload.accountId)
        if (!account) {
          continue
        }
        const recipes = account.recipes ?? []
        const replaceTarget = payload.replace
          ? recipes.find((item) => item.id === payload.recipeId)
          : undefined
        if (replaceTarget) {
          account.recipes = recipes.map((item) =>
            item.id === replaceTarget.id
              ? { id: replaceTarget.id, name: payload.name, recipe: payload.recipe }
              : item
          )
          account.activeRecipeId = replaceTarget.id
          account.updatedAt = new Date().toISOString()
          await vault.saveAsync({ tabIds: [account.tabId] })
          await rm(file, { force: true })
          merged += 1
          continue
        }
        if (
          recipes.some((item) => item.id === payload.recipeId || item.name === payload.name)
        ) {
          await rm(file, { force: true })
          continue
        }
        account.recipes = [
          ...recipes,
          { id: payload.recipeId, name: payload.name, recipe: payload.recipe }
        ]
        account.activeRecipeId = payload.recipeId
        account.updatedAt = new Date().toISOString()
        await vault.saveAsync({ tabIds: [account.tabId] })
        await rm(file, { force: true })
        merged += 1
      } catch {
        // 单个文件失败时保留它，等下次解锁再试。
      }
    }
  }

  if (merged > 0) {
    appendAppLog(userDataPath, {
      level: 'success',
      category: 'login',
      message: `已补回 ${merged} 个未合并的录制流程`,
      details: '来源：pending-recipes（上次保存未完成）'
    })
  }
  return merged
}
