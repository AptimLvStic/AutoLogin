import { randomUUID } from 'node:crypto'
import type {
  EmbeddedBrowserBounds,
  EmbeddedBrowserOpenResult,
  EmbeddedBrowserTab,
  EmbeddedBrowserTabPatch
} from '@shared/types'
import { requestNative } from '../tauri/backend-runtime'
import {
  ExternalBrowserHost,
  type ExternalBrowserEvent,
  type ExternalBrowserPage
} from './external-browser'

/**
 * WebView2 的 profile 目录释放后，重新创建页面才能成功。
 * 旧实现无条件等 350ms 再按 4×400ms 盲重试；这里改为直接以「能否成功打开」
 * 作为锁探测：失败后每 50ms 重试一次，总超时 2 秒。
 * Node 的 fs.open 无法在 Windows 上指定“不带 FILE_SHARE_WRITE”，profile 目录里
 * 也没有稳定的锁文件（WebView2 用的是命名互斥体），因此直接探真实操作最可靠。
 */
const PROFILE_RELEASE_RETRY_MS = 50
const PROFILE_RELEASE_TIMEOUT_MS = 2000

export interface EmbeddedBrowserProvider {
  openUrl?(url: string, accountId?: string, siteId?: string): Promise<EmbeddedBrowserTab>
  activateExisting?(accountId: string): string | null
  open(input: {
    accountId: string
    initialUrl: string
    /** 页面配置标识（账号 ID）；目录由 Rust 在登记根目录下按它拼接。 */
    tabId: string
    siteId: string
    siteName: string
    accountLabel: string
    groupName: string
  }): Promise<EmbeddedBrowserOpenResult>
  show(label: string): void
  hide(label: string): void
  focus(label: string): void
  close(label: string): void
  setBounds(label: string, bounds: EmbeddedBrowserBounds): void
  update(label: string, patch: EmbeddedBrowserTabPatch): void
}

export class EmbeddedBrowserController implements EmbeddedBrowserProvider {
  private readonly tabs = new Map<string, EmbeddedBrowserTab>()
  private readonly manualSessions = new Map<
    string,
    {
      host: ExternalBrowserHost
      page: ExternalBrowserPage
    }
  >()

  constructor(
    private readonly onTabsChanged: (tabs: EmbeddedBrowserTab[]) => void = () => undefined
  ) {}

  async open(input: {
    accountId: string
    initialUrl: string
    tabId: string
    siteId: string
    siteName: string
    accountLabel: string
    groupName: string
  }): Promise<EmbeddedBrowserOpenResult> {
    // 同一个账号上一个内置页面可能还开着（登录成功后故意保留给用户看），
    // 它的用户数据目录被占用着，直接再开一个会报「无法创建页面标签」。
    const stale = [...this.tabs.values()].filter((tab) => tab.accountId === input.accountId)
    for (const tab of stale) {
      this.close(tab.label)
    }
    const result = await this.createTab(input)
    this.tabs.set(result.label, {
      label: result.label,
      accountId: input.accountId,
      siteId: input.siteId,
      siteName: input.siteName,
      accountLabel: input.accountLabel,
      groupName: input.groupName,
      url: input.initialUrl,
      pageUrl: input.initialUrl,
      title: input.siteName,
      isLoading: true,
      createdAt: new Date().toISOString()
    })
    this.publish()
    return result
  }

  private async createTab(input: {
    accountId: string
    initialUrl: string
    tabId: string
  }): Promise<EmbeddedBrowserOpenResult> {
    let lastError: unknown = null
    let waitedMs = 0
    while (true) {
      const label = `embedded-${input.accountId}-${randomUUID().slice(0, 8)}`
      try {
        return await requestNative<EmbeddedBrowserOpenResult>('embedded-browser-open', {
          label,
          url: input.initialUrl,
          tabId: input.tabId
        })
      } catch (error) {
        lastError = error
        // 旧页面的 WebView2 进程还没退干净时也会报同样的错；以真实打开操作作为锁探测。
        if (!String(error).includes('无法创建页面标签') || waitedMs >= PROFILE_RELEASE_TIMEOUT_MS) {
          break
        }
        await new Promise((resolve) => setTimeout(resolve, PROFILE_RELEASE_RETRY_MS))
        waitedMs += PROFILE_RELEASE_RETRY_MS
      }
    }
    const detail = lastError instanceof Error ? lastError.message : String(lastError)
    throw new Error(waitedMs > 0 ? `${detail}（已重试 ${waitedMs}ms）` : detail)
  }

  async openUrl(url: string, accountId?: string, siteId?: string): Promise<EmbeddedBrowserTab> {
    const label = `embedded-manual-${randomUUID().slice(0, 8)}`
    const result = await requestNative<EmbeddedBrowserOpenResult>(
      'embedded-browser-open',
      {
        label,
        url,
        tabId: label
      }
    )
    const siteName = displaySiteName(url)
    const tab: EmbeddedBrowserTab = {
      label: result.label,
      accountId: accountId ?? `manual-${result.label}`,
      siteId: siteId ?? `manual-${result.label}`,
      siteName,
      accountLabel: '手动打开',
      groupName: '浏览',
      url,
      pageUrl: url,
      title: siteName,
      isLoading: true,
      createdAt: new Date().toISOString()
    }
    this.tabs.set(result.label, tab)
    this.publish()

    let host: ExternalBrowserHost | undefined
    let committed = false
    const onEvent = (event: ExternalBrowserEvent) => {
      if (event.type === 'navigation' || event.type === 'loaded' || event.type === 'page') {
        if (!event.url || (!committed && event.url === 'about:blank')) return
        committed = true
      }
      this.handleManualEvent(result.label, event)
    }
    try {
      const attachedHost = await ExternalBrowserHost.attach({
        profileDirectory: result.profileDirectory
      })
      host = attachedHost
      const page = await attachedHost.createPage({
        initialUrl: url,
        onEvent,
        onClosed: () => {
          this.manualSessions.delete(result.label)
          this.removeTab(result.label)
          void attachedHost.close().catch(() => undefined)
        }
      })
      if (!this.tabs.has(result.label)) {
        await page.close().catch(() => undefined)
        throw new Error('浏览器标签已关闭')
      }
      this.manualSessions.set(result.label, { host: attachedHost, page })
      const snapshot = page.getSnapshot()
      onEvent({ type: 'page', ...snapshot })
      return { ...this.tabs.get(result.label)! }
    } catch (error) {
      this.removeTab(result.label)
      this.control(result.label, 'close')
      await host?.close().catch(() => undefined)
      throw error
    }
  }

  list(): EmbeddedBrowserTab[] {
    return [...this.tabs.values()]
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt))
      .map((tab) => ({ ...tab }))
  }

  activate(label: string): void {
    if (!this.tabs.has(label)) {
      throw new Error('浏览器标签不存在')
    }
    for (const tab of this.tabs.values()) {
      if (tab.label !== label) this.hide(tab.label)
    }
    this.show(label)
    this.focus(label)
  }

  activateExisting(accountId: string): string | null {
    const tab = [...this.tabs.values()]
      .reverse()
      .find((entry) => entry.accountId === accountId)
    if (!tab) return null
    this.activate(tab.label)
    return tab.label
  }

  show(label: string): void {
    this.control(label, 'show')
  }

  hide(label: string): void {
    this.control(label, 'hide')
  }

  focus(label: string): void {
    this.control(label, 'focus')
  }

  close(label: string): void {
    if (!this.tabs.has(label)) return
    this.removeTab(label)
    const manual = this.manualSessions.get(label)
    if (manual) {
      this.manualSessions.delete(label)
      void manual.page
        .close()
        .catch(() => undefined)
        .finally(() => manual.host.close().catch(() => undefined))
    }
    this.control(label, 'close')
  }

  setBounds(label: string, bounds: EmbeddedBrowserBounds): void {
    this.control(label, 'set-bounds', bounds)
  }

  update(label: string, patch: EmbeddedBrowserTabPatch): void {
    const tab = this.tabs.get(label)
    if (!tab) return
    const next: EmbeddedBrowserTab = {
      ...tab,
      ...(patch.url !== undefined ? { url: patch.url } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.pageTitle !== undefined ? { pageTitle: patch.pageTitle } : {}),
      ...(patch.pageUrl !== undefined ? { pageUrl: patch.pageUrl } : {}),
      ...(patch.isLoading !== undefined ? { isLoading: patch.isLoading } : {})
    }
    if (
      next.url === tab.url &&
      next.title === tab.title &&
      next.pageTitle === tab.pageTitle &&
      next.pageUrl === tab.pageUrl &&
      next.isLoading === tab.isLoading
    ) {
      return
    }
    this.tabs.set(label, next)
    this.publish()
  }

  hideAll(): void {
    for (const label of this.tabs.keys()) {
      this.hide(label)
    }
  }

  async navigate(label: string, url: string): Promise<EmbeddedBrowserTab> {
    const tab = this.tabs.get(label)
    if (!tab) throw new Error('浏览器标签不存在')
    await requestNative(
      'embedded-browser-control',
      { label, action: 'navigate', url },
      15_000
    )
    if (this.tabs.get(label) === tab) {
      this.update(label, this.manualSessions.has(label)
        ? { isLoading: true }
        : { url, pageUrl: url, pageTitle: '', isLoading: true })
    }
    const current = this.tabs.get(label)
    if (!current) throw new Error('浏览器标签已关闭')
    return { ...current }
  }

  async back(label: string): Promise<void> {
    const tab = this.tabs.get(label)
    if (!tab) throw new Error('浏览器标签不存在')
    await requestNative(
      'embedded-browser-control',
      { label, action: 'back' },
      15_000
    )
    if (this.tabs.get(label) === tab) this.update(label, { isLoading: true })
  }

  async reload(label: string): Promise<void> {
    const tab = this.tabs.get(label)
    if (!tab) throw new Error('浏览器标签不存在')
    await requestNative(
      'embedded-browser-control',
      { label, action: 'reload' },
      15_000
    )
    if (this.tabs.get(label) === tab) this.update(label, { isLoading: true })
  }

  closeAll(): void {
    for (const label of this.tabs.keys()) {
      const manual = this.manualSessions.get(label)
      if (manual) {
        this.manualSessions.delete(label)
        void manual.page
          .close()
          .catch(() => undefined)
          .finally(() => manual.host.close().catch(() => undefined))
      }
      this.control(label, 'close')
    }
    this.tabs.clear()
    this.publish()
  }

  private handleManualEvent(label: string, event: ExternalBrowserEvent): void {
    if (!this.tabs.has(label)) return
    if (event.type === 'navigation') {
      this.update(label, {
        url: event.url,
        pageUrl: event.url,
        pageTitle: '',
        isLoading: true
      })
      return
    }
    if (event.type === 'loaded' || event.type === 'page') {
      this.update(label, {
        url: event.url,
        pageUrl: event.url,
        pageTitle: event.title,
        ...(event.title ? { title: event.title } : {}),
        isLoading: event.type === 'page' ? event.loading : false
      })
    }
  }

  private removeTab(label: string): void {
    if (!this.tabs.delete(label)) return
    this.publish()
  }

  private control(
    label: string,
    action: 'show' | 'hide' | 'focus' | 'close' | 'set-bounds',
    bounds?: EmbeddedBrowserBounds
  ): void {
    void requestNative(
      'embedded-browser-control',
      {
        label,
        action,
        ...(bounds ? { bounds } : {})
      },
      5_000
    ).catch(() => undefined)
  }

  private publish(): void {
    this.onTabsChanged(this.list())
  }
}

function displaySiteName(value: string): string {
  try {
    const url = new URL(value)
    return url.hostname.replace(/^www\./i, '') || url.toString()
  } catch {
    return value
  }
}
