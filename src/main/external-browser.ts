import { spawn, type ChildProcess } from 'node:child_process'
import { mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ProxySettings, RecipeStep } from '@shared/types'
import { isHttpUrl } from '@shared/url'
import pageAgentSource from 'virtual:page-agent-source'
import type { DefaultBrowser } from './browser-discovery'
import { buildBrowserArguments } from './browser-arguments'
import { BrowserStartupExitedError } from './browser-startup-error'
import { sanitizeProfilePreferences } from './browser-profile'
import { CdpClient } from './cdp-client'
import {
  type DevToolsEndpoint,
  devToolsWebSocketUrl,
  DEVTOOLS_ACTIVE_PORT_FILE,
  embeddedDevToolsPortFiles,
  isEmbeddedBrowserProduct,
  readDevToolsEndpoint,
  verifyEmbeddedDevToolsVersion
} from './devtools-endpoint'

const AGENT_WORLD = 'autologin-agent'
const AGENT_BINDING = '__autologinSend'

export type BrowserAgentCommand =
  | {
      type: 'fill-generic'
      username: string
      password: string
      autoSubmit: boolean
      recording: boolean
      acceptAgreements?: boolean
    }
  | {
      type: 'fill-manual'
      username: string
      password: string
      autoSubmit: boolean
      acceptAgreements?: boolean
      selectors: {
        username?: string
        password?: string
        submit?: string
      }
    }
  | {
      type: 'test-selector'
      field: 'username' | 'password' | 'submit'
      selector: string
    }
  | { type: 'record-start' }
  | { type: 'record-stop' }
  | { type: 'record-pause' }
  | { type: 'record-resume' }
  | { type: 'record-clear-dedupe' }
  | {
      type: 'record-copy-source'
      source: 'username' | 'password'
      digest: string
      expiresAt: number
    }
  | { type: 'capture-login-form' }
  | { type: 'detect-challenge' }
  | { type: 'detect-login-form' }
  | { type: 'captcha-probe' }
  | { type: 'captcha-fill'; value: string; submit: boolean; acceptAgreements?: boolean }
  | { type: 'captcha-submit'; trusted?: boolean; acceptAgreements?: boolean }
  | { type: 'captcha-refresh' }
  | { type: 'detect-cert-warning' }
  | { type: 'accept-cert-warning' }
  | {
      type: 'run-step'
      step: RecipeStep
      username: string
      password: string
      acceptAgreements?: boolean
    }
  | {
      type: 'highlight'
      step: RecipeStep
    }

export interface CaptchaRect {
  x: number
  y: number
  width: number
  height: number
}

export interface CaptchaProbeResult {
  detected: boolean
  input?: CaptchaRect | null
  image?: CaptchaRect | null
  imageKey?: string
  imageDataUrl?: string
  submit?: boolean
  value?: string | null
}

export interface CaptchaFillResult {
  filled: boolean
  submitted: boolean
}

/** 页内坐标（视口坐标系），配合 CDP 的 Input.dispatchMouseEvent 使用。 */
export interface CaptchaSubmitResult {
  filled: boolean
  submitted: boolean
  reason: string
  rect?: CaptchaRect
  pressEnterAfter?: boolean
}

export type BrowserAgentEvent =
  | { type: 'record-action'; step: unknown; frameId?: string }
  | { type: 'challenge-detected' }
  | { type: 'activity' }

export type ExternalBrowserEvent =
  | { type: 'navigation'; url: string }
  | { type: 'page'; url: string; title: string; loading: boolean }
  | { type: 'loaded'; url: string; title: string }
  | { type: 'agent'; event: BrowserAgentEvent }

export interface ExternalBrowserSnapshot {
  url: string
  title: string
  loading: boolean
}

export interface ExternalBrowserHostOptions {
  browser?: DefaultBrowser
  profileDirectory: string
  headless: boolean
  proxy?: ProxySettings
  initialUrl?: string
  pureMode?: boolean
  /**
   * SHA-256 SPKI fingerprints (base64) of certificates that may bypass TLS
   * validation. Empty by default: every certificate is verified, so a MITM
   * proxy or a hijacked DNS answer cannot receive filled credentials.
   * Intranet self-signed hosts must be listed explicitly.
   */
  trustedCertificateSpkiList?: string[]
}

interface ExternalBrowserPageOptions {
  onEvent: (event: ExternalBrowserEvent) => void
  onClosed: () => void
  initialUrl?: string
  accountId?: string
}

interface TargetInfo {
  targetId: string
  type: string
  title: string
  url: string
  attached: boolean
}

interface FrameTreeResult {
  frameTree: {
    frame: {
      id: string
      url: string
    }
  }
}

interface AttachTargetResult {
  sessionId: string
}

interface RuntimeEvaluateResult {
  result?: {
    type?: string
    subtype?: string
    value?: unknown
    description?: string
  }
  exceptionDetails?: {
    text?: string
    exception?: { description?: string }
  }
}

interface PageContextSnapshot {
  url: string
  title: string
  readyState: string
}

interface ContextWaiter {
  resolve: (contextId: number) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

/**
 * Owns one Chromium process. A host can expose several page controllers, so
 * batch login can put every account in a tab of the same browser window.
 */
export class ExternalBrowserHost {
  private client: CdpClient | null = null
  private readonly pages = new Map<string, ExternalBrowserPage>()
  private readonly targetToPage = new Map<string, ExternalBrowserPage>()
  private createPageChain: Promise<void> = Promise.resolve()
  private initialTargetId = ''
  private closed = false
  private closing = false
  private closeNotified = false

  private constructor(
    private readonly child: ChildProcess | null,
    private readonly options: ExternalBrowserHostOptions,
    private readonly portFiles: string[]
  ) {
    child?.once('exit', () => {
      this.closed = true
      this.notifyPagesClosed('浏览器已关闭')
    })
    child?.once('error', () => {
      this.closed = true
      this.notifyPagesClosed('浏览器启动失败')
    })
  }

  static async launch(options: ExternalBrowserHostOptions): Promise<ExternalBrowserHost> {
    if (!options.browser) {
      throw new Error('未找到可用浏览器')
    }
    mkdirSync(options.profileDirectory, { recursive: true })
    await sanitizeProfilePreferences(options.profileDirectory)
    const portFile = join(options.profileDirectory, DEVTOOLS_ACTIVE_PORT_FILE)
    rmSync(portFile, { force: true })

    const args = buildBrowserArguments(options)
    const child = spawn(options.browser.executablePath, args, {
      stdio: 'ignore',
      windowsHide: false
    })
    const host = new ExternalBrowserHost(child, options, [portFile])
    try {
      await host.connect()
      return host
    } catch (error) {
      await host.close()
      throw error
    }
  }

  /**
   * 接管一个已经由 Rust 侧创建的内嵌 WebView2。调试端点只从它自己的数据目录
   * 里读取，连上后再用 `Browser.getVersion` 确认对面确实是 Edge 内核。
   */
  static async attach(options: { profileDirectory: string }): Promise<ExternalBrowserHost> {
    const host = new ExternalBrowserHost(
      null,
      {
        profileDirectory: options.profileDirectory,
        headless: false
      },
      embeddedDevToolsPortFiles(options.profileDirectory)
    )
    try {
      const endpoint = await host.waitForDevToolsEndpoint()
      await host.verifyEmbeddedHttpIdentity(endpoint)
      await host.connectTo(endpoint)
      await host.verifyEmbeddedIdentity()
      return host
    } catch (error) {
      await host.close()
      throw error
    }
  }

  async createPage(options: ExternalBrowserPageOptions): Promise<ExternalBrowserPage> {
    let release: () => void = () => undefined
    const previous = this.createPageChain
    this.createPageChain = new Promise<void>((resolve) => {
      release = resolve
    })
    await previous
    try {
      const client = this.requireClient()
      const targetId = await this.acquireTarget(options.initialUrl)
      const attached = await client.send<AttachTargetResult>(
        'Target.attachToTarget',
        { targetId, flatten: true }
      )
      const page = new ExternalBrowserPage(
        this,
        client,
        targetId,
        attached.sessionId,
        options
      )
      this.pages.set(attached.sessionId, page)
      this.targetToPage.set(targetId, page)
      try {
        await page.initialize()
        return page
      } catch (error) {
        await page.close()
        throw error
      }
    } finally {
      release()
    }
  }

  async close(): Promise<void> {
    if (this.closing) {
      return
    }
    this.closing = true
    const client = this.client
    this.client = null
    for (const page of [...this.pages.values()]) {
      page.handleHostClosed('登录会话已关闭')
    }
    this.pages.clear()
    this.targetToPage.clear()

    if (client) {
      if (!this.child) {
        client.close()
        this.closed = true
        this.notifyCloseOnce()
        return
      }
      try {
        await client.send('Browser.close', {}, undefined, 1_500)
      } catch {
        // Chrome may close the socket before acknowledging Browser.close.
      }
      client.close()
    }

    if (this.child && !(await waitForExit(this.child, 1_200))) {
      await killProcessTree(this.child.pid)
    }
    this.closed = true
    this.notifyCloseOnce()
  }

  isClosed(): boolean {
    return this.closed || this.closing
  }

  async closePage(page: ExternalBrowserPage): Promise<void> {
    this.detachPage(page)
    const client = this.client
    if (!client || this.closed) {
      return
    }
    try {
      await client.send('Target.closeTarget', { targetId: page.targetId }, undefined, 2_000)
    } catch {
      // The tab may already have been closed by the user.
    }
  }

  private detachPage(page: ExternalBrowserPage): void {
    this.pages.delete(page.sessionId)
    if (this.targetToPage.get(page.targetId) === page) {
      this.targetToPage.delete(page.targetId)
    }
  }

  async focusExistingPage(accountId: string): Promise<boolean> {
    const page = [...this.targetToPage.values()].find(
      (entry) => entry.getOwnerKey() === accountId && !entry.isClosed()
    )
    if (!page) return false
    try {
      await page.focus()
      return true
    } catch {
      return false
    }
  }

  private async connect(): Promise<void> {
    await this.connectTo(await this.waitForDevToolsEndpoint())
  }

  private async connectTo(endpoint: DevToolsEndpoint): Promise<void> {
    this.client = await CdpClient.connect(
      devToolsWebSocketUrl(endpoint),
      (method, params, sessionId) => this.handleCdpEvent(method, params, sessionId),
      () => {
        if (!this.closing) {
          this.closed = true
          this.notifyPagesClosed('浏览器连接已关闭')
          this.notifyCloseOnce()
        }
      }
    )
    await this.requireClient().send('Target.setDiscoverTargets', { discover: true })
  }

  /** 等待 `/json/version` 就绪，返回解析后的响应（仅用于内置浏览器身份校验）。 */
  private async waitForEmbeddedVersion(
    endpoint: DevToolsEndpoint
  ): Promise<{ Browser?: string; webSocketDebuggerUrl?: string }> {
    const deadline = Date.now() + 10_000
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`http://127.0.0.1:${endpoint.port}/json/version`, {
          signal: AbortSignal.timeout(2_000)
        })
        if (response.ok) {
          return (await response.json()) as { Browser?: string; webSocketDebuggerUrl?: string }
        }
      } catch {
        // WebView2 may still be starting its HTTP endpoint.
      }
      await delay(120)
    }
    throw new Error('内置页面启动超时，请重试')
  }

  /**
   * 调试端口由 WebView2 自己选定后写进数据目录，本机其它进程可以抢注端口并
   * 伪造 `/json/version`。这里要求 Browser 字段是 Edge 内核，且调试地址与
   * DevToolsActivePort 记录的端口一致，否则直接拒绝，不建立 CDP 连接。
   */
  private async verifyEmbeddedHttpIdentity(endpoint: DevToolsEndpoint): Promise<void> {
    const problem = verifyEmbeddedDevToolsVersion(await this.waitForEmbeddedVersion(endpoint), endpoint)
    if (problem) {
      throw new Error(problem)
    }
  }

  /**
   * 端口是对面进程自己报的，还需要确认对面确实是 Edge 内核的 WebView2，
   * 而不是本机其它进程抢注后伪造的 DevTools 端点。
   */
  private async verifyEmbeddedIdentity(): Promise<void> {
    const version = await this.requireClient().send<{ product?: string }>(
      'Browser.getVersion',
      {},
      undefined,
      5_000
    )
    const product = version.product ?? ''
    if (!isEmbeddedBrowserProduct(product)) {
      throw new Error(`内置浏览器调试端点身份校验失败（${product || '未知内核'}），已拒绝连接`)
    }
  }

  private async acquireTarget(initialUrl?: string): Promise<string> {
    const client = this.requireClient()
    if (!this.child) {
      const deadline = Date.now() + 5_000
      do {
        const response = await client.send<{ targetInfos?: TargetInfo[] }>('Target.getTargets')
        const pages = (response.targetInfos ?? []).filter((target) => target.type === 'page')
        const [target] = pages
        if (pages.length > 1 || (target && this.targetToPage.has(target.targetId))) {
          throw new Error('无法唯一识别内置页面')
        }
        if (target) return target.targetId
        await delay(100)
      } while (Date.now() < deadline)
      throw new Error('等待内置页面超时')
    }
    if (!this.initialTargetId) {
      const response = await client.send<{ targetInfos?: TargetInfo[] }>('Target.getTargets')
      const availablePages = (response.targetInfos ?? []).filter(
        (target) => target.type === 'page' && !this.targetToPage.has(target.targetId)
      )
      const target =
        (initialUrl
          ? availablePages.find((entry) => entry.url === initialUrl)
            ?? availablePages.find((entry) => isHttpUrl(entry.url))
          : undefined) ??
        (!initialUrl
          ? availablePages.find((entry) => entry.url === 'about:blank') ?? availablePages[0]
          : undefined)
      if (target) {
        this.initialTargetId = target.targetId
        return target.targetId
      }
    }

    const created = await client.send<{ targetId: string }>('Target.createTarget', {
      url: initialUrl ?? 'about:blank',
      newWindow: false,
      background: true
    })
    if (!this.initialTargetId && initialUrl) {
      const response = await client.send<{ targetInfos?: TargetInfo[] }>('Target.getTargets')
      const blankTarget = (response.targetInfos ?? []).find(
        (target) =>
          target.type === 'page' &&
          target.url === 'about:blank' &&
          target.targetId !== created.targetId
      )
      if (blankTarget) {
        this.initialTargetId = created.targetId
        await client
          .send('Target.closeTarget', { targetId: blankTarget.targetId }, undefined, 2_000)
          .catch(() => undefined)
      }
    }
    return created.targetId
  }

  private handleCdpEvent(
    method: string,
    params: Record<string, unknown>,
    sessionId?: string
  ): void {
    if (sessionId) {
      this.pages.get(sessionId)?.handleCdpEvent(method, params, sessionId)
      return
    }

    if (method === 'Target.targetDestroyed' && typeof params.targetId === 'string') {
      this.targetToPage.get(params.targetId)?.handleTargetClosed()
      return
    }
    if (method === 'Target.detachedFromTarget' && typeof params.sessionId === 'string') {
      this.pages.get(params.sessionId)?.handleTargetClosed()
      return
    }
    if (method === 'Target.targetCrashed' && typeof params.targetId === 'string') {
      this.targetToPage.get(params.targetId)?.handleTargetClosed()
    }
  }

  private notifyPagesClosed(message: string): void {
    for (const page of [...this.pages.values()]) {
      page.handleHostClosed(message)
    }
  }

  private notifyCloseOnce(): void {
    if (this.closeNotified) {
      return
    }
    this.closeNotified = true
  }

  private async waitForDevToolsEndpoint(): Promise<DevToolsEndpoint> {
    const deadline = Date.now() + 15_000
    while (Date.now() < deadline) {
      if (this.child?.exitCode !== null && this.child?.exitCode !== undefined) {
        throw new BrowserStartupExitedError(this.child.exitCode)
      }
      const endpoint = readDevToolsEndpoint(this.portFiles)
      if (endpoint) return endpoint
      await delay(100)
    }
    throw new Error(
      this.child ? '启动默认浏览器超时，请确认浏览器已正确安装' : '内置页面启动超时，请重试'
    )
  }

  private requireClient(): CdpClient {
    if (!this.client || this.closed) {
      throw new Error('浏览器未连接')
    }
    return this.client
  }
}

export class ExternalBrowserPage {
  private mainFrameId = ''
  private agentContextId: number | null = null
  private readonly agentContextFrames = new Map<number, string>()
  private contextWaiters: ContextWaiter[] = []
  private navigationEpoch = 0
  private snapshot: ExternalBrowserSnapshot = { url: 'about:blank', title: '', loading: true }
  private closed = false
  private closing = false
  private closeNotified = false
  private recordingRequested = false

  constructor(
    private readonly host: ExternalBrowserHost,
    private readonly client: CdpClient,
    public readonly targetId: string,
    public readonly sessionId: string,
    private readonly options: ExternalBrowserPageOptions
  ) {}

  async initialize(): Promise<void> {
    const frameTreeEpoch = this.navigationEpoch
    await this.client.send('Page.enable', {}, this.sessionId)
    const frameTree = await this.client.send<FrameTreeResult>(
      'Page.getFrameTree',
      {},
      this.sessionId
    )
    if (frameTreeEpoch === this.navigationEpoch) {
      this.mainFrameId = frameTree.frameTree.frame.id
      this.snapshot.url = frameTree.frameTree.frame.url || 'about:blank'
    }

    await this.client.send('Runtime.enable', {}, this.sessionId)
    try {
      await this.client.send(
        'Runtime.addBinding',
        { name: AGENT_BINDING, executionContextName: AGENT_WORLD },
        this.sessionId
      )
    } catch {
      await this.client.send('Runtime.addBinding', { name: AGENT_BINDING }, this.sessionId)
    }
    await this.client.send(
      'Page.addScriptToEvaluateOnNewDocument',
      {
        source: pageAgentSource,
        worldName: AGENT_WORLD,
        runImmediately: true
      },
      this.sessionId
    )
    // Background automation stays responsive without disabling Chromium throttling globally.
    await this.setAutomationActive(true)
    const contextId = await this.waitForAgentContext(5_000).catch(() => null)
    if (contextId !== null) {
      const epoch = this.navigationEpoch
      const current = await this.evaluateSnapshot(contextId).catch(() => null)
      if (current && epoch === this.navigationEpoch && contextId === this.agentContextId) {
        this.snapshot = {
          url: current.url || this.snapshot.url,
          title: current.title,
          loading: current.readyState !== 'complete'
        }
      }
    }
  }

  getSnapshot(): ExternalBrowserSnapshot {
    return { ...this.snapshot }
  }

  getOwnerKey(): string | undefined {
    return this.options.accountId
  }

  isClosed(): boolean {
    return this.closed || this.closing
  }

  async navigate(url: string): Promise<void> {
    if (!isHttpUrl(url)) {
      throw new Error('只能打开 http 或 https 地址')
    }
    await this.requireClient().send(
      'Page.navigate',
      { url },
      this.sessionId,
      15_000
    )
  }

  async waitForLoad(timeoutMilliseconds = 12_000): Promise<void> {
    const deadline = Date.now() + timeoutMilliseconds
    while (Date.now() < deadline) {
      if (this.closed) {
        throw new Error('默认浏览器页面已关闭')
      }
      if (
        this.snapshot.url !== 'about:blank' &&
        !this.snapshot.loading &&
        this.agentContextId !== null
      ) {
        return
      }
      await delay(100)
    }
    throw new Error('等待页面加载完成超时')
  }

  async captureScreenshotRegion(clip: CaptchaRect): Promise<Buffer> {
    const width = Math.max(1, Math.round(clip.width))
    const height = Math.max(1, Math.round(clip.height))
    const response = await this.requireClient().send<{ data?: string }>(
      'Page.captureScreenshot',
      {
        format: 'png',
        clip: { x: clip.x, y: clip.y, width, height, scale: 1 },
        captureBeyondViewport: true
      },
      this.sessionId,
      10_000
    )
    if (!response?.data) {
      throw new Error('截取验证码图片失败')
    }
    return Buffer.from(response.data, 'base64')
  }

  async runAgentCommand(command: BrowserAgentCommand): Promise<unknown> {
    if (command.type === 'record-start') {
      this.recordingRequested = true
      return this.runRecordingCommand(command)
    }
    if (command.type === 'record-stop') {
      this.recordingRequested = false
      return this.runRecordingCommand(command)
    }
    if (
      command.type === 'record-pause' ||
      command.type === 'record-resume' ||
      command.type === 'record-clear-dedupe' ||
      command.type === 'record-copy-source'
    ) {
      return this.runRecordingCommand(command)
    }
    if (
      command.type === 'detect-cert-warning' ||
      command.type === 'accept-cert-warning'
    ) {
      return this.runCertificateWarningCommand(command.type)
    }
    if (command.type === 'capture-login-form') {
      const results = await this.runAgentCommandAcrossFrames(command)
      return results.flatMap((result) => (Array.isArray(result) ? result : []))
    }
    if (
      command.type === 'run-step' ||
      command.type === 'highlight' ||
      command.type === 'fill-generic' ||
      command.type === 'fill-manual' ||
      command.type === 'test-selector' ||
      command.type === 'detect-challenge' ||
      command.type === 'detect-login-form' ||
      command.type === 'captcha-probe' ||
      command.type === 'captcha-fill' ||
      command.type === 'captcha-submit' ||
      command.type === 'captcha-refresh'
    ) {
      return this.runBestAgentCommand(command)
    }
    return this.runAgentCommandInContext(await this.waitForAgentContext(), command)
  }

  /**
   * 用 CDP 发真实鼠标点击。页内 element.click() 的 isTrusted 是 false，
   * 有些站点（框架级事件委托、div 做的按钮）只认真实事件。
   */
  async clickPoint(rect: CaptchaRect): Promise<boolean> {
    if (this.closed) return false
    const x = Math.round((rect.x + rect.width / 2) * 100) / 100
    const y = Math.round((rect.y + rect.height / 2) * 100) / 100
    try {
      const client = this.requireClient()
      await client.send(
        'Input.dispatchMouseEvent',
        { type: 'mouseMoved', x, y, button: 'none', buttons: 0, clickCount: 0 },
        this.sessionId,
        5_000
      )
      await client.send(
        'Input.dispatchMouseEvent',
        { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 },
        this.sessionId,
        5_000
      )
      await delay(40)
      await client.send(
        'Input.dispatchMouseEvent',
        { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 },
        this.sessionId,
        5_000
      )
      return true
    } catch {
      return false
    }
  }

  /** 焦点所在元素上按一次真实的 Enter（用于没有按钮、只能回车提交的表单）。 */
  async pressEnter(): Promise<boolean> {
    if (this.closed) return false
    try {
      const client = this.requireClient()
      const key = {
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13
      }
      await client.send(
        'Input.dispatchKeyEvent',
        { type: 'rawKeyDown', ...key, text: '' },
        this.sessionId,
        5_000
      )
      await client.send(
        'Input.dispatchKeyEvent',
        { type: 'char', ...key, text: '\r', unmodifiedText: '\r' },
        this.sessionId,
        5_000
      )
      await client.send('Input.dispatchKeyEvent', { type: 'keyUp', ...key }, this.sessionId, 5_000)
      return true
    } catch {
      return false
    }
  }

  private async runAgentCommandInContext(
    contextId: number,
    command: BrowserAgentCommand
  ): Promise<unknown> {
    const expression = `window.__autologinAgent.handleCommand(${JSON.stringify(command)})`
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        await this.ensureAgentInstalled(contextId)
        const response = await this.requireClient().send<RuntimeEvaluateResult>(
          'Runtime.evaluate',
          {
            expression,
            contextId,
            awaitPromise: true,
            returnByValue: true,
            userGesture: true
          },
          this.sessionId,
          8_000
        )
        if (response.exceptionDetails) {
          throw new Error(
            response.exceptionDetails.exception?.description ||
              response.exceptionDetails.text ||
              '页面脚本执行失败'
          )
        }
        return response.result?.value ?? null
      } catch (error) {
        if (attempt === 0 && !this.closed) {
          if (this.agentContextId === contextId) {
            this.agentContextId = null
          }
          continue
        }
        throw error
      }
    }
    return null
  }

  private async runRecordingCommand(command: BrowserAgentCommand): Promise<unknown> {
    const contextIds = this.orderedAgentContextIds()
    if (contextIds.length === 0) {
      contextIds.push(await this.waitForAgentContext())
    }
    const results = await Promise.allSettled(
      contextIds.map((contextId) => this.runAgentCommandInContext(contextId, command))
    )
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected'
    )
    if (rejected && results.every((result) => result.status === 'rejected')) {
      throw rejected.reason
    }
    return { ok: true }
  }

  private async runCertificateWarningCommand(
    command: 'detect-cert-warning' | 'accept-cert-warning'
  ): Promise<unknown> {
    const expression =
      command === 'detect-cert-warning'
        ? `(() => {
            const proceed = document.querySelector('#proceed-link')
            const details = document.querySelector('#details-button')
            const title = String(document.title || '')
            const detected = Boolean(
              proceed ||
              (details && /privacy\\s*error|隐私设置错误|隱私權設定錯誤/i.test(title))
            )
            return { detected }
          })()`
        : `(async () => {
            const proceed = document.querySelector('#proceed-link')
            if (!proceed) return { detected: false, accepted: false }
            const details = document.querySelector('#details-button')
            if (details instanceof HTMLElement) {
              details.click()
              await new Promise((resolve) => setTimeout(resolve, 250))
            }
            const next = document.querySelector('#proceed-link')
            if (next instanceof HTMLElement) {
              next.click()
              return { detected: true, accepted: true }
            }
            return { detected: true, accepted: false }
          })()`

    const evaluate = async (contextId?: number): Promise<unknown> => {
      const response = await this.requireClient().send<RuntimeEvaluateResult>(
        'Runtime.evaluate',
        {
          expression,
          ...(contextId === undefined ? {} : { contextId }),
          awaitPromise: true,
          returnByValue: true,
          userGesture: true
        },
        this.sessionId,
        4_000
      )
      if (response.exceptionDetails) {
        throw new Error(
          response.exceptionDetails.exception?.description ||
            response.exceptionDetails.text ||
            '页面脚本执行失败'
        )
      }
      return response.result?.value ?? null
    }

    if (this.agentContextId !== null) {
      try {
        return await evaluate(this.agentContextId)
      } catch {
        // Chrome error pages can replace the execution context while loading.
      }
    }
    return evaluate()
  }

  private async runAgentCommandAcrossFrames(
    command: BrowserAgentCommand
  ): Promise<unknown[]> {
    const contextIds = this.orderedAgentContextIds()
    if (contextIds.length === 0) {
      contextIds.push(await this.waitForAgentContext())
    }
    const results: unknown[] = []
    for (const contextId of contextIds) {
      try {
        results.push(await this.runAgentCommandInContext(contextId, command))
      } catch {
        // A frame can disappear while the page is still settling.
      }
    }
    return results
  }

  private async runBestAgentCommand(command: BrowserAgentCommand): Promise<unknown> {
    const contextIds = this.orderedAgentContextIds()
    if (contextIds.length === 0) {
      contextIds.push(await this.waitForAgentContext())
    }
    let lastResult: unknown = null
    for (const contextId of contextIds) {
      try {
        const result = await this.runAgentCommandInContext(contextId, command)
        lastResult = result
        if (this.isHelpfulAgentResult(command, result)) {
          return result
        }
      } catch {
        // Continue with the remaining frames.
      }
    }
    return lastResult
  }

  private orderedAgentContextIds(): number[] {
    const contextIds: number[] = []
    if (this.agentContextId !== null) {
      contextIds.push(this.agentContextId)
    }
    for (const contextId of this.agentContextFrames.keys()) {
      if (!contextIds.includes(contextId)) {
        contextIds.push(contextId)
      }
    }
    return contextIds
  }

  private isHelpfulAgentResult(command: BrowserAgentCommand, result: unknown): boolean {
    if (!result || typeof result !== 'object') {
      return false
    }
    const value = result as Record<string, unknown>
    switch (command.type) {
      case 'run-step':
      case 'test-selector':
        return value.found === true
      case 'fill-generic':
      case 'fill-manual':
        return value.formFound === true
      case 'detect-challenge':
      case 'detect-login-form':
        return value.detected === true
      case 'captcha-submit':
        // 只有真的找到了可点的目标（或已提交）才停止遍历，避免拿错 iframe 的坐标。
        return typeof value.rect === 'object' && value.rect !== null
      default:
        return false
    }
  }

  async focus(): Promise<void> {
    await this.requireClient().send('Page.bringToFront', {}, this.sessionId)
  }

  async setAutomationActive(active: boolean): Promise<void> {
    if (this.closed) {
      return
    }
    await this.requireClient()
      .send(
        'Emulation.setFocusEmulationEnabled',
        { enabled: active },
        this.sessionId,
        3_000
      )
      .catch(() => undefined)
  }

  async close(): Promise<void> {
    if (this.closing) {
      return
    }
    this.closing = true
    await this.host.closePage(this)
    this.markClosed('登录会话已关闭')
  }

  handleTargetClosed(): void {
    this.markClosed('默认浏览器标签页已关闭')
  }

  handleHostClosed(message: string): void {
    this.markClosed(message)
  }

  handleCdpEvent(
    method: string,
    params: Record<string, unknown>,
    sessionId?: string
  ): void {
    if (sessionId && sessionId !== this.sessionId) {
      return
    }

    if (method === 'Page.frameNavigated') {
      const frame = params.frame as
        | { id?: string; parentId?: string; url?: string }
        | undefined
      if (!frame?.id || frame.parentId) {
        return
      }
      this.navigationEpoch += 1
      this.mainFrameId = frame.id
      this.agentContextId = null
      const url = frame.url ?? ''
      this.snapshot = { ...this.snapshot, url, loading: true }
      this.emit({ type: 'navigation', url })
      return
    }

    if (method === 'Page.navigatedWithinDocument') {
      if (params.frameId !== this.mainFrameId || typeof params.url !== 'string') {
        return
      }
      this.snapshot = { ...this.snapshot, url: params.url, loading: true }
      this.emit({ type: 'navigation', url: params.url })
      return
    }

    if (method === 'Page.loadEventFired') {
      const epoch = this.navigationEpoch
      void this.handleLoad(epoch)
      return
    }

    if (method === 'Runtime.executionContextCreated') {
      const context = params.context as
        | {
            id?: number
            name?: string
            auxData?: { frameId?: string; isDefault?: boolean }
          }
        | undefined
      if (
        typeof context?.id === 'number' &&
        context.name === AGENT_WORLD &&
        typeof context.auxData?.frameId === 'string'
      ) {
        const contextId = context.id
        const frameId = context.auxData.frameId
        this.agentContextFrames.set(contextId, frameId)
        if (frameId === this.mainFrameId) {
          this.agentContextId = contextId
          this.resolveContextWaiters(contextId)
        }
        if (this.recordingRequested) {
          void this.runAgentCommandInContext(contextId, { type: 'record-start' }).catch(
            () => undefined
          )
        }
      }
      return
    }

    if (method === 'Runtime.executionContextDestroyed') {
      if (params.executionContextId === this.agentContextId) {
        this.agentContextId = null
      }
      if (typeof params.executionContextId === 'number') {
        this.agentContextFrames.delete(params.executionContextId)
      }
      return
    }

    if (method === 'Runtime.executionContextsCleared') {
      this.agentContextId = null
      this.agentContextFrames.clear()
      return
    }

    if (method === 'Runtime.bindingCalled') {
      const executionContextId = params.executionContextId
      const frameId =
        typeof executionContextId === 'number'
          ? this.agentContextFrames.get(executionContextId)
          : undefined
      if (!frameId || typeof params.payload !== 'string') {
        return
      }
      try {
        const payload = JSON.parse(params.payload) as BrowserAgentEvent
        if (
          payload.type === 'record-action' ||
          payload.type === 'challenge-detected' ||
          payload.type === 'activity'
        ) {
          this.emit({
            type: 'agent',
            event:
              payload.type === 'record-action'
                ? { ...payload, frameId }
                : payload
          })
        }
      } catch {
        // Ignore malformed page messages.
      }
    }
  }

  private async handleLoad(epoch: number): Promise<void> {
    if (this.closed || epoch !== this.navigationEpoch) {
      return
    }
    try {
      const contextId = await this.waitForAgentContext()
      const snapshot = await this.evaluateSnapshot(contextId)
      if (epoch !== this.navigationEpoch || contextId !== this.agentContextId) {
        return
      }
      this.snapshot = {
        url: snapshot.url,
        title: snapshot.title,
        loading: false
      }
      this.emit({ type: 'loaded', url: snapshot.url, title: snapshot.title })
    } catch {
      if (!this.closed && epoch === this.navigationEpoch) {
        this.snapshot = { ...this.snapshot, loading: false }
        this.emit({
          type: 'page',
          url: this.snapshot.url,
          title: this.snapshot.title,
          loading: false
        })
      }
    }
  }

  private async evaluateSnapshot(contextId: number): Promise<PageContextSnapshot> {
    const response = await this.requireClient().send<RuntimeEvaluateResult>(
      'Runtime.evaluate',
      {
        expression: `({ url: location.href, title: document.title, readyState: document.readyState })`,
        contextId,
        returnByValue: true
      },
      this.sessionId,
      4_000
    )
    if (response.exceptionDetails) {
      throw new Error('无法读取页面状态')
    }
    const value = response.result?.value as Partial<PageContextSnapshot> | undefined
    return {
      url: typeof value?.url === 'string' ? value.url : this.snapshot.url,
      title: typeof value?.title === 'string' ? value.title : '',
      readyState: typeof value?.readyState === 'string' ? value.readyState : 'loading'
    }
  }

  private async ensureAgentInstalled(contextId: number): Promise<void> {
    const response = await this.requireClient().send<RuntimeEvaluateResult>(
      'Runtime.evaluate',
      {
        expression: `typeof window.__autologinAgent?.handleCommand`,
        contextId,
        returnByValue: true
      },
      this.sessionId,
      3_000
    )
    if (response.result?.value === 'function') {
      return
    }
    await this.requireClient().send(
      'Runtime.evaluate',
      { expression: pageAgentSource, contextId, returnByValue: true },
      this.sessionId,
      3_000
    )
  }

  private async waitForAgentContext(timeoutMilliseconds = 6_000): Promise<number> {
    if (this.agentContextId !== null) {
      return this.agentContextId
    }
    if (this.closed) {
      throw new Error('默认浏览器已关闭')
    }
    return new Promise<number>((resolve, reject) => {
      const waiter: ContextWaiter = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.contextWaiters = this.contextWaiters.filter((entry) => entry !== waiter)
          reject(new Error('等待登录页面就绪超时'))
        }, timeoutMilliseconds)
      }
      waiter.timer.unref()
      this.contextWaiters.push(waiter)
    })
  }

  private resolveContextWaiters(contextId: number): void {
    for (const waiter of this.contextWaiters) {
      clearTimeout(waiter.timer)
      waiter.resolve(contextId)
    }
    this.contextWaiters = []
  }

  private rejectContextWaiters(error: Error): void {
    for (const waiter of this.contextWaiters) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
    this.contextWaiters = []
  }

  private emit(event: ExternalBrowserEvent): void {
    try {
      this.options.onEvent(event)
    } catch {
      // A renderer-side state callback must not break browser control.
    }
  }

  private markClosed(message: string): void {
    if (this.closed) {
      return
    }
    this.closed = true
    this.rejectContextWaiters(new Error(message))
    if (this.closeNotified) {
      return
    }
    this.closeNotified = true
    try {
      this.options.onClosed()
    } catch {
      // Shutdown callbacks are best effort.
    }
  }

  private requireClient(): CdpClient {
    if (this.closed || this.closing) {
      throw new Error('默认浏览器页面已关闭')
    }
    return this.client
  }
}

function waitForExit(child: ChildProcess, timeoutMilliseconds: number): Promise<boolean> {
  if (child.exitCode !== null) {
    return Promise.resolve(true)
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMilliseconds)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve(true)
    })
  })
}

async function killProcessTree(pid: number | undefined): Promise<void> {
  if (!pid) {
    return
  }
  await new Promise<void>((resolve) => {
    const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true
    })
    killer.once('exit', () => resolve())
    killer.once('error', () => resolve())
  })
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
