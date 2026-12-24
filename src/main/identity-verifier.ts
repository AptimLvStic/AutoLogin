import { join } from 'node:path'
import type { IdentityVerifyState, ReusableIdentity } from '@shared/types'
import { identityLoginUrl } from '@shared/identity-login'
import { assertChromiumBrowser, discoverDefaultBrowser } from './browser-discovery'
import { ExternalBrowserHost, type ExternalBrowserPage } from './external-browser'
import { browserProfileDirectory } from './session-index'
import type { VaultManager } from './vault'

/** 轮询页面地址的间隔；太密会拖慢浏览器。 */
const POLL_INTERVAL_MS = 1_000
/** 一次验证最多等多久。 */
const VERIFY_TIMEOUT_MS = 5 * 60_000
/** 成功后把验证窗口收掉的延迟，让用户看到结果再消失。 */
const CLOSE_AFTER_SUCCESS_MS = 1_200

const EMPTY_STATE: IdentityVerifyState = {
  identityId: '',
  platformName: '',
  loginUrl: '',
  status: 'idle',
  active: false,
  message: '',
  currentUrl: ''
}

function platformLabel(identity: ReusableIdentity): string {
  return identity.platformName.trim() || identity.platform
}

/**
 * 统一账号的平台验证：用系统浏览器打开该平台的登录页，自动填一次账号密码，
 * 在浏览器里完成登录后，由用户确认验证结果。
 * 这里只做「证明这份凭据能登录」，不产生站点会话。
 */
export class IdentityVerifier {
  private host: ExternalBrowserHost | null = null
  private page: ExternalBrowserPage | null = null
  private timer: NodeJS.Timeout | null = null
  private closeTimer: NodeJS.Timeout | null = null
  private token = 0
  private confirming: Promise<IdentityVerifyState> | null = null
  private state: IdentityVerifyState = { ...EMPTY_STATE }
  /** 每轮只跑一个 detect-challenge，避免命令叠在一起。 */
  private probing = false
  private challengeNotified = false

  constructor(
    private readonly vault: VaultManager,
    private readonly userDataPath: string,
    private browserExecutableOverride: string | undefined,
    private readonly headlessBrowser: boolean,
    private readonly onState: (state: IdentityVerifyState) => void = () => undefined
  ) {}

  /** 设置页更改「登录浏览器」后立即生效。 */
  setBrowserExecutableOverride(path: string | undefined): void {
    this.browserExecutableOverride = path
  }

  getState(): IdentityVerifyState {
    return { ...this.state }
  }

  /** 开始一次验证；已有一个在跑就先把旧的收掉。 */
  async start(identityId: string): Promise<IdentityVerifyState> {
    const identity = this.vault.requireData().identities.find((entry) => entry.id === identityId)
    if (!identity) throw new Error('统一账号不存在')
    const loginUrl = identityLoginUrl(identity)
    if (!loginUrl) {
      throw new Error('这个统一账号还没有登录地址，先在编辑里填上平台登录页地址')
    }
    await this.teardown()
    const token = ++this.token
    this.challengeNotified = false
    this.set({
      identityId: identity.id,
      platformName: platformLabel(identity),
      loginUrl,
      status: 'opening',
      active: true,
      message: '正在打开' + platformLabel(identity) + '登录页',
      currentUrl: loginUrl,
      startedAt: new Date().toISOString()
    })
    try {
      const browser = discoverDefaultBrowser(this.browserExecutableOverride)
      assertChromiumBrowser(browser)
      const settings = this.vault.getSettings()
      const host = await ExternalBrowserHost.launch({
        browser,
        profileDirectory: browserProfileDirectory(
          this.userDataPath,
          'identity-verify-' + identity.id
        ),
        headless: this.headlessBrowser,
        proxy: settings.proxy,
        trustedCertificateSpkiList: settings.trustedCertificateSpki,
        initialUrl: loginUrl,
        // 身份验证全程由程序代填，必须带调试端口；纯净浏览器模式关掉的只是「账号登录」那条路。
        pureMode: true
      })
      if (token !== this.token) {
        await host.close().catch(() => undefined)
        return this.getState()
      }
      this.host = host
      let page: ExternalBrowserPage | null = null
      page = await host.createPage({
        initialUrl: loginUrl,
        onEvent: (event) => {
          if (token !== this.token) return
          if (event.type === 'page' || event.type === 'navigation' || event.type === 'loaded') {
            if (event.url) this.set({ currentUrl: event.url })
          }
        },
        onClosed: () => {
          if (token !== this.token) return
          if (this.state.status === 'awaiting' || this.state.status === 'opening') {
            this.finish('failed', '登录窗口已关闭，验证没有完成')
          }
        }
      })
      if (token !== this.token) {
        await page.close().catch(() => undefined)
        await host.close().catch(() => undefined)
        return this.getState()
      }
      this.page = page
      this.set({
        status: 'awaiting',
        active: true,
        message:
          '已在' + platformLabel(identity) + '登录页，请完成登录（含验证码 / 二次验证）',
        currentUrl: page.getSnapshot().url || loginUrl
      })
      void this.autofill(page, identity, token)
      this.watch(token)
      return this.getState()
    } catch (error) {
      if (token === this.token) {
        await this.teardown()
        this.finish(
          'failed',
          error instanceof Error ? error.message : '无法打开平台登录页'
        )
      }
      return this.getState()
    }
  }

  /** 用户说「我已经登录成功」：不依赖地址判断，直接记录。 */
  async confirm(): Promise<IdentityVerifyState> {
    if (this.state.status !== 'awaiting') return this.getState()
    if (this.confirming) return this.confirming
    const token = this.token
    const { identityId } = this.state
    const { identities } = this.vault.requireData()
    if (!identities.some((identity) => identity.id === identityId)) {
      throw new Error('统一账号不存在，无法记录验证结果')
    }
    const verifiedAt = new Date().toISOString()
    const pending = this.vault.commitIdentities(identities.map((identity) =>
      identity.id === identityId ? { ...identity, verifiedAt } : identity
    )).then(() => {
      if (token === this.token && this.state.status === 'awaiting') {
        this.set({
          status: 'success', active: false, message: '已记录验证成功',
          verifiedAt, finishedAt: verifiedAt
        })
        this.scheduleClose()
      }
      return this.getState()
    })
    this.confirming = pending
    try {
      return await pending
    } finally {
      if (this.confirming === pending) this.confirming = null
    }
  }

  async cancel(): Promise<IdentityVerifyState> {
    if (this.state.status === 'idle') return this.getState()
    await this.teardown()
    this.set({
      status: 'canceled',
      active: false,
      message: '已取消验证',
      finishedAt: new Date().toISOString()
    })
    return this.getState()
  }

  async dispose(): Promise<void> {
    await this.teardown()
    this.set({ ...EMPTY_STATE })
  }

  private async autofill(
    page: ExternalBrowserPage,
    identity: ReusableIdentity,
    token: number
  ): Promise<void> {
    if (!identity.username.trim() || !identity.password) {
      this.set({ message: '账号或密码缺失，请在浏览器中手动登录' })
      return
    }
    try {
      await page.waitForLoad(8_000)
      if (token !== this.token || this.state.status !== 'awaiting' || this.challengeNotified) return
      const result = await page.runAgentCommand({
        type: 'fill-generic',
        username: identity.username,
        password: identity.password,
        autoSubmit: true,
        recording: false,
        acceptAgreements: this.vault.getSettings().autoAcceptAgreements
      }) as { submitted?: boolean; challengeDetected?: boolean } | null
      if (token !== this.token || this.state.status !== 'awaiting') return
      if (result?.challengeDetected) {
        this.challengeNotified = true
        this.set({ message: '需要二次验证，请在浏览器中完成验证并确认登录结果' })
      } else if (!result?.submitted && !this.challengeNotified) {
        this.set({ message: '未能自动提交，请在浏览器中检查必填项并继续登录' })
      }
    } catch {
      if (token === this.token && this.state.status === 'awaiting' && !this.challengeNotified) {
        this.set({ message: '未能完成自动填写，请在浏览器中手动登录' })
      }
    }
  }

  private watch(token: number): void {
    const startedAt = Date.now()
    const tick = (): void => {
      if (token !== this.token || this.state.status !== 'awaiting') return
      if (Date.now() - startedAt > VERIFY_TIMEOUT_MS) {
        this.finish('failed', '等待超时，请在浏览器里完成登录后重新验证')
        return
      }
      const page = this.page
      if (!page) {
        this.finish('failed', '登录窗口已关闭，验证没有完成')
        return
      }
      const snapshot = page.getSnapshot()
      if (snapshot.url && snapshot.url !== this.state.currentUrl) {
        this.set({ currentUrl: snapshot.url })
      }
      void this.handleChallenge(token)
      this.timer = setTimeout(tick, POLL_INTERVAL_MS)
    }
    this.timer = setTimeout(tick, POLL_INTERVAL_MS)
  }

  private async handleChallenge(token: number): Promise<void> {
    const page = this.page
    if (!page || this.challengeNotified || this.probing || token !== this.token) return
    this.probing = true
    try {
      const probe = (await page.runAgentCommand({ type: 'detect-challenge' })) as
        | { detected?: boolean }
        | undefined
      if (token !== this.token || this.state.status !== 'awaiting') return
      if (!probe?.detected) return
      this.challengeNotified = true
      this.set({
        message: '需要二次验证，请在浏览器中完成验证并确认登录结果',
        currentUrl: page.getSnapshot().url || this.state.currentUrl
      })
    } catch {
      /* 页面还在跳转时拿不到输入框属正常，下一轮再试 */
    } finally {
      this.probing = false
    }
  }

  private scheduleClose(): void {
    if (this.closeTimer) clearTimeout(this.closeTimer)
    this.closeTimer = setTimeout(() => {
      this.closeTimer = null
      void this.teardown()
    }, CLOSE_AFTER_SUCCESS_MS)
  }

  private finish(status: 'failed', message: string): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.set({
      status,
      active: false,
      message,
      finishedAt: new Date().toISOString()
    })
    void this.teardown()
  }

  private async teardown(): Promise<void> {
    this.token += 1
    this.confirming = null
    this.probing = false
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.closeTimer) {
      clearTimeout(this.closeTimer)
      this.closeTimer = null
    }
    const page = this.page
    const host = this.host
    this.page = null
    this.host = null
    await page?.close().catch(() => undefined)
    await host?.close().catch(() => undefined)
  }

  private set(patch: Partial<IdentityVerifyState>): void {
    this.state = { ...this.state, ...patch }
    try {
      this.onState(this.getState())
    } catch {
      /* 状态回调失败不影响验证流程 */
    }
  }
}
