import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  LoginBatchItem,
  LoginBatchState,
  LoginStatus,
  LoginViewState,
  Site,
  StoredAccount,
  VaultData
} from '../../src/shared/types'
import type { EmbeddedBrowserProvider } from '../../src/main/embedded-browser'
import type { LoginSessionManager } from '../../src/main/login-session'
import type { VaultManager } from '../../src/main/vault'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'

const mocks = vi.hoisted(() => ({
  discoverBrowser: vi.fn(),
  assertBrowser: vi.fn(),
  prepareProfile: vi.fn(),
  launchHost: vi.fn(),
  attachHost: vi.fn(),
  openExternal: vi.fn()
}))

vi.mock('../../src/main/browser-discovery', () => ({
  discoverDefaultBrowser: mocks.discoverBrowser,
  assertChromiumBrowser: mocks.assertBrowser
}))

vi.mock('../../src/main/browser-profile', () => ({
  prepareUserBrowserProfile: mocks.prepareProfile
}))

vi.mock('../../src/main/external-browser', () => ({
  ExternalBrowserHost: class ExternalBrowserHost {
    static launch = mocks.launchHost
    static attach = mocks.attachHost
  }
}))

vi.mock('../../src/tauri/backend-runtime', () => ({
  shell: {
    openExternal: mocks.openExternal
  }
}))

import { AccountLoginStatusStore } from '../../src/main/account-login-status'
import { BrowserStartupExitedError } from '../../src/main/browser-startup-error'
import {
  LoginBatchManager,
  readLoginLogs
} from '../../src/main/login-batch'
import {
  LoginSessionManager as SessionManager
} from '../../src/main/login-session'

const NOW = '2026-12-15T00:00:00.000Z'
const directories: string[] = []

function makeDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'autologin-batch-runtime-'))
  directories.push(directory)
  return directory
}

function makeSite(id: string, overrides: Partial<Site> = {}): Site {
  return {
    id,
    tabId: 'local',
    name: `站点 ${id}`,
    startUrl: `https://${id}.example.test/login`,
    allowedOrigins: [`https://${id}.example.test`],
    autoSubmit: true,
    group: '工作',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

function makeAccount(id: string, overrides: Partial<StoredAccount> = {}): StoredAccount {
  return {
    id,
    tabId: 'local',
    siteId: `site-${id}`,
    label: `账号 ${id}`,
    username: `${id}@example.test`,
    password: 'secret',
    favorite: false,
    loginStrategy: 'auto',
    loginBrowser: 'standalone',
    pureBrowserMode: true,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  }
}

function makeVault(
  ids: string[] = ['a'],
  options: {
    accountOverrides?: Partial<StoredAccount>
    settings?: Record<string, unknown>
  } = {}
): {
  vault: VaultManager
  data: VaultData
  requireData: ReturnType<typeof vi.fn>
} {
  const accounts = ids.map((id) => makeAccount(id, options.accountOverrides))
  const sites = ids.map((id) => makeSite(`site-${id}`))
  const data = {
    schemaVersion: 1,
    tabs: [],
    sites,
    accounts,
    groupDefinitions: [],
    deletedAccounts: [],
    identities: [],
    favoriteGroups: [],
    settings: structuredClone(DEFAULT_APP_SETTINGS)
  } satisfies VaultData
  const requireData = vi.fn(() => data)
  const getSettings = vi.fn(() => ({
    loginFailureThreshold: 3,
    proxy: undefined,
    trustedCertificateSpki: [],
    ...options.settings
  }))
  return {
    vault: {
      requireData,
      getSettings,
      save: vi.fn(),
      saveAsync: vi.fn(async () => undefined),
      touch: vi.fn()
    } as unknown as VaultManager,
    data,
    requireData
  }
}

function makeBatchItem(
  accountId: string,
  status: LoginBatchItem['status'] = 'queued',
  overrides: Partial<LoginBatchItem> = {}
): LoginBatchItem {
  return {
    accountId,
    siteId: `site-${accountId}`,
    accountLabel: `账号 ${accountId}`,
    siteName: `站点 site-${accountId}`,
    groupName: '工作',
    loginBrowser: 'standalone',
    status,
    message: status === 'queued' ? '等待打开' : '进行中',
    ...overrides
  }
}

function makeBatchState(items: LoginBatchItem[]): LoginBatchState {
  return {
    batchId: 'batch-runtime',
    active: items.some((item) =>
      ['queued', 'opening', 'filling', 'submitting'].includes(item.status)
    ),
    total: items.length,
    pending: items.filter((item) =>
      ['queued', 'opening', 'filling', 'submitting'].includes(item.status)
    ).length,
    success: items.filter((item) => item.status === 'success').length,
    failed: items.filter((item) => item.status === 'failed' || item.status === 'manual').length,
    manual: items.filter((item) => item.status === 'manual').length,
    canceled: items.filter((item) => item.status === 'canceled').length,
    startedAt: NOW,
    items
  }
}

function makeLoginViewState(
  status: LoginStatus,
  message: string,
  overrides: Partial<LoginViewState> = {}
): LoginViewState {
  return {
    active: true,
    accountId: 'a',
    accountLabel: '账号 a',
    siteName: '站点 site-a',
    mode: 'login',
    status,
    message,
    currentUrl: 'https://site-a.example.test/login',
    currentOrigin: 'https://site-a.example.test',
    pageTitle: '登录',
    isLoading: false,
    originTrusted: true,
    recording: false,
    recipeExists: false,
    recordingStepCount: 0,
    recordingSteps: [],
    recordingPaused: false,
    browserName: 'Mock Browser',
    ...overrides
  }
}

function makeFakePage(url = 'https://site-a.example.test/login', title = '登录') {
  return {
    getSnapshot: vi.fn(() => ({ url, title, loading: false })),
    close: vi.fn(async (): Promise<void> => undefined),
    focus: vi.fn(async (): Promise<void> => undefined),
    setAutomationActive: vi.fn(async (): Promise<void> => undefined),
    runAgentCommand: vi.fn(async () => null)
  }
}

function makeFakeHost(page = makeFakePage()) {
  return {
    page,
    isClosed: vi.fn(() => false),
    close: vi.fn(async (): Promise<void> => undefined),
    createPage: vi.fn(async () => page),
    focusExistingPage: vi.fn(async () => false)
  }
}

function makeEmbeddedProvider(openLabel = 'embedded-1') {
  const open = vi.fn(async () => ({
    label: openLabel,
    profileDirectory: 'C:\\embedded-profile'
  }))
  const close = vi.fn()
  const provider: EmbeddedBrowserProvider = {
    open,
    show: vi.fn(),
    hide: vi.fn(),
    focus: vi.fn(),
    close,
    setBounds: vi.fn(),
    update: vi.fn()
  }
  return { provider, open, close }
}

interface BatchInternals {
  state: LoginBatchState | null
  generation: number
  disposed: boolean
  closingRuntime: Promise<void> | null
  queue: string[]
  inFlight: Set<string>
  managers: Map<string, LoginSessionManager>
  embeddedLabels: Map<string, string>
  host: unknown
  hostStart: { generation: number; promise: Promise<unknown> } | null
  lastProgressAt: number
  handleLoginState: (accountId: string, state: LoginViewState, generation: number) => void
  armTimeout: (accountId: string, generation?: number) => void
  noteBatchProgress: (generation?: number) => void
  runAccount: (accountId: string, generation: number) => Promise<void>
  ensureHost: (initialUrl?: string, expectedGeneration?: number) => Promise<unknown>
  expireActiveBatch: (reason: string, expectedGeneration?: number) => Promise<void>
}

function asInternals(manager: LoginBatchManager): BatchInternals {
  return manager as unknown as BatchInternals
}

function makeFakeSessionManager(options: {
  label?: string | null
  close?: () => Promise<void>
} = {}): {
  manager: LoginSessionManager
  close: ReturnType<typeof vi.fn>
  getEmbeddedLabel: ReturnType<typeof vi.fn>
} {
  const close = vi.fn(options.close ?? (async () => undefined))
  const getEmbeddedLabel = vi.fn(() => options.label ?? null)
  return {
    manager: {
      close,
      getEmbeddedLabel
    } as unknown as LoginSessionManager,
    close,
    getEmbeddedLabel
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.discoverBrowser.mockReturnValue({
    name: 'Mock Chrome',
    executablePath: 'C:\\MockChrome\\chrome.exe',
    progId: 'MockChrome'
  })
  mocks.assertBrowser.mockImplementation(() => undefined)
  mocks.prepareProfile.mockResolvedValue({ profileDirectory: 'C:\\mock-profile' })
  mocks.openExternal.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('login batch runtime lifecycle', () => {
  it('优先激活该账号已经打开的内置浏览器页面', async () => {
    const { vault } = makeVault(['a'], { accountOverrides: { loginBrowser: 'builtin' } })
    const embedded = makeEmbeddedProvider()
    const activateExisting = vi.fn(() => 'embedded-existing')
    const provider: EmbeddedBrowserProvider = { ...embedded.provider, activateExisting }
    const manager = new LoginBatchManager(
      vault,
      makeDirectory(),
      undefined,
      true,
      () => undefined,
      provider
    )

    await expect(manager.focusAccount('a')).resolves.toBe('embedded')

    expect(activateExisting).toHaveBeenCalledWith('a')
    expect(mocks.launchHost).not.toHaveBeenCalled()
    await manager.close()
  })

  it('优先激活受管浏览器中属于该账号的现有页面', async () => {
    const { vault } = makeVault(['a'])
    const manager = new LoginBatchManager(vault, makeDirectory(), undefined, true, () => undefined)
    const host = makeFakeHost()
    host.focusExistingPage.mockResolvedValueOnce(true)
    asInternals(manager).host = host

    await expect(manager.focusAccount('a')).resolves.toBe('external')

    expect(host.focusExistingPage).toHaveBeenCalledWith('a')
    expect(host.createPage).not.toHaveBeenCalled()
    expect(mocks.launchHost).not.toHaveBeenCalled()
    await manager.close()
  })

  it('页面已关闭时按账号配置重新打开站点', async () => {
    const { vault } = makeVault(['a'])
    const manager = new LoginBatchManager(vault, makeDirectory(), undefined, true, () => undefined)
    const host = makeFakeHost()
    mocks.launchHost.mockResolvedValueOnce(host)
    await manager.focusAccount('a')
    expect(host.createPage).toHaveBeenCalledWith(
      expect.objectContaining({
        initialUrl: 'https://site-a.example.test/login',
        accountId: 'a'
      })
    )
    expect(host.page.focus).toHaveBeenCalledOnce()
    await manager.close()
  })
  it('等待验证码或手动确认不累积登录失败次数', () => {
    const directory = makeDirectory()
    const statuses = new AccountLoginStatusStore(directory)
    const manager = new LoginBatchManager(makeVault().vault, directory, undefined, true, () => undefined, null, statuses)
    const internals = asInternals(manager)
    internals.state = makeBatchState([makeBatchItem('a', 'opening')])
    internals.handleLoginState('a', makeLoginViewState('awaiting_manual_challenge', '等待验证码'), internals.generation)
    expect(statuses.get('a')?.state).toBe('needs_action')
    expect(statuses.get('a')?.consecutiveFailures).toBe(0)
    expect(statuses.get('a')?.manualHold).toBe(false)
  })
  it('人工完成后可聚焦对应页面并将状态更新为成功', async () => {
    const directory = makeDirectory()
    const statuses = new AccountLoginStatusStore(directory)
    const manager = new LoginBatchManager(makeVault().vault, directory, undefined, true, () => undefined, null, statuses)
    const internals = asInternals(manager)
    internals.state = makeBatchState([makeBatchItem('a', 'manual')])
    statuses.recordOutcome({ accountId: 'a', outcome: 'manual', message: '等待人工' })
    const focusBrowser = vi.fn(async () => undefined)
    internals.managers.set('a', { hasBrowserPage: () => true, focusBrowser, getEmbeddedLabel: () => null, close: async () => undefined } as unknown as LoginSessionManager)
    await manager.focusAccount('a')
    expect(focusBrowser).toHaveBeenCalledOnce()
    manager.confirmManualComplete('a')
    expect(manager.getState()?.items[0]?.status).toBe('success')
    expect(statuses.get('a')?.state).toBe('authenticated')
    expect(statuses.get('a')?.consecutiveFailures).toBe(0)
    await expect(manager.focusAccount('missing')).rejects.toThrow('未找到该账号的站点地址')
    await manager.close()
  })
  it('共享浏览器启动失败时批次只启动一次，之后的新批次仍可重试', async () => {
    const manager = new LoginBatchManager(makeVault(['a', 'b', 'c', 'd', 'e']).vault, makeDirectory(), undefined, true, () => undefined)
    mocks.launchHost.mockRejectedValue(new BrowserStartupExitedError(0))
    await manager.start(['a', 'b', 'c', 'd', 'e'])
    await vi.waitFor(() => expect(manager.getState()?.active).toBe(false))
    expect(mocks.launchHost).toHaveBeenCalledTimes(1)
    expect(mocks.launchHost.mock.calls[0]?.[0].initialUrl).toBe('https://site-a.example.test/login')
    expect(manager.getState()?.failed).toBe(5)
    await manager.start(['a'])
    await vi.waitFor(() => expect(manager.getState()?.active).toBe(false))
    expect(mocks.launchHost).toHaveBeenCalledTimes(2)
    await manager.close()
  })
  it('浏览器以代码 21 退出时使用独立配置重试一次', async () => {
    const manager = new LoginBatchManager(makeVault().vault, makeDirectory(), undefined, true, () => undefined)
    const host = makeFakeHost()
    mocks.prepareProfile.mockImplementation(async (_browser, profileDirectory) => ({ profileDirectory }))
    mocks.launchHost.mockRejectedValueOnce(new BrowserStartupExitedError(21)).mockResolvedValueOnce(host)

    await expect(asInternals(manager).ensureHost()).resolves.toBe(host)
    const paths = mocks.launchHost.mock.calls.map(([options]) => options.profileDirectory)
    expect(paths).toHaveLength(2)
    expect(paths[1]).not.toBe(paths[0])
    expect(paths[1]).toMatch(/personal-[a-f0-9]{16}$/)
    await manager.close()
  })

  it('其他启动退出错误直接显示并保留退出代码', async () => {
    const manager = new LoginBatchManager(makeVault().vault, makeDirectory(), undefined, true, () => undefined)
    mocks.launchHost.mockRejectedValueOnce(new BrowserStartupExitedError(42))
    await expect(asInternals(manager).ensureHost()).rejects.toThrow('退出代码 42')
    expect(mocks.launchHost).toHaveBeenCalledOnce()
  })

  it('切换浏览器后使用新浏览器并保留旧窗口，切回时可复用旧窗口', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'])
    const manager = new LoginBatchManager(vault, directory, 'C:\\Edge\\msedge.exe', true, () => undefined)
    const internals = asInternals(manager)
    const edge = makeFakeHost()
    const chrome = makeFakeHost()
    mocks.discoverBrowser.mockImplementation((path?: string) => ({
      name: path?.includes('Chrome') ? 'Chrome' : 'Edge',
      executablePath: path ?? 'C:\\Edge\\msedge.exe',
      progId: 'test'
    }))
    mocks.prepareProfile.mockImplementation(async (_browser, profileDirectory) => ({ profileDirectory }))
    mocks.launchHost.mockResolvedValueOnce(edge).mockResolvedValueOnce(chrome)

    await expect(internals.ensureHost()).resolves.toBe(edge)
    manager.setBrowserExecutableOverride('C:\\Chrome\\chrome.exe')
    await expect(internals.ensureHost()).resolves.toBe(chrome)
    expect(edge.close).not.toHaveBeenCalled()
    const [firstPath, secondPath] = mocks.prepareProfile.mock.calls.map((call) => call[1])
    expect(firstPath).not.toBe(secondPath)
    expect(secondPath).toMatch(/personal-[a-f0-9]{16}$/)
    manager.setBrowserExecutableOverride('C:\\Edge\\msedge.exe')
    await expect(internals.ensureHost()).resolves.toBe(edge)
    expect(mocks.launchHost).toHaveBeenCalledTimes(2)
    expect(chrome.close).not.toHaveBeenCalled()
    await manager.close()
    expect(edge.close).toHaveBeenCalledOnce()
    expect(chrome.close).toHaveBeenCalledOnce()
  })
  it('关闭待处理账号时记录日志、不累计失败，并释放槽位继续排队账号', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a', 'b', 'c', 'd'])
    const statuses = new AccountLoginStatusStore(directory)
    const statusInput = {
      accountId: 'a',
      accountLabel: '账号 a',
      siteId: 'site-a',
      siteName: '站点 site-a',
      groupName: '工作'
    }
    statuses.recordOutcome({ ...statusInput, outcome: 'failed', message: '失败' }, 3)
    statuses.recordOutcome({ ...statusInput, outcome: 'failed', message: '失败' }, 3)

    const manager = new LoginBatchManager(
      vault,
      directory,
      undefined,
      true,
      () => undefined,
      null,
      statuses
    )
    const internals = asInternals(manager)
    const runAccount = vi
      .spyOn(internals, 'runAccount')
      .mockImplementation(() => new Promise<void>(() => undefined))

    await manager.start(['a', 'b', 'c', 'd'])
    expect(runAccount).toHaveBeenCalledTimes(3)
    runAccount.mockClear()

    await manager.closeAccount('a')

    expect(runAccount).toHaveBeenCalledWith('d', internals.generation)
    expect([...internals.inFlight].sort()).toEqual(['b', 'c', 'd'])
    expect(manager.getState()).toMatchObject({
      active: true,
      pending: 3,
      canceled: 1
    })
    expect(manager.getState()?.items.find((item) => item.accountId === 'a')).toMatchObject({
      status: 'canceled',
      message: '已关闭该账号的登录会话'
    })
    expect(statuses.get('a')).toMatchObject({
      state: 'canceled',
      message: '已关闭该账号的登录会话',
      consecutiveFailures: 2,
      manualHold: false
    })
    expect(readLoginLogs(directory).find((entry) => entry.accountId === 'a')).toMatchObject({
      status: 'error',
      reason: '已关闭该账号的登录会话'
    })

    await manager.close()
  })

  it('账号关闭时先关闭嵌入标签，即使 manager.close 尚未完成', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'])
    const embedded = makeEmbeddedProvider()
    const manager = new LoginBatchManager(
      vault,
      directory,
      undefined,
      true,
      () => undefined,
      embedded.provider
    )
    const internals = asInternals(manager)
    let releaseClose!: () => void
    const fake = makeFakeSessionManager({
      label: 'label-a',
      close: () =>
        new Promise<void>((resolve) => {
          releaseClose = () => resolve()
        })
    })
    internals.managers.set('a', fake.manager)
    internals.state = makeBatchState([makeBatchItem('a', 'opening')])
    internals.inFlight.add('a')

    const closing = manager.closeAccount('a')
    expect(embedded.close).toHaveBeenCalledWith('label-a')
    expect(fake.close).toHaveBeenCalledTimes(1)

    releaseClose()
    await closing
    expect(manager.getState()?.items[0]?.status).toBe('canceled')
  })

  it('URL/loading 变化不刷新进度或超时，账号仍在原始 30 秒到期', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
    const directory = makeDirectory()
    const { vault } = makeVault(['a'])
    const manager = new LoginBatchManager(vault, directory, undefined, true, () => undefined)
    const internals = asInternals(manager)
    internals.state = makeBatchState([makeBatchItem('a', 'queued')])
    const armTimeout = vi.spyOn(internals, 'armTimeout')
    const noteProgress = vi.spyOn(internals, 'noteBatchProgress')

    internals.handleLoginState(
      'a',
      makeLoginViewState('filling', '正在填充', {
        currentUrl: 'https://site-a.example.test/login?step=1',
        isLoading: true
      }),
      internals.generation
    )
    expect(armTimeout).toHaveBeenCalledTimes(1)
    expect(noteProgress).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(20_000)
    armTimeout.mockClear()
    noteProgress.mockClear()
    internals.handleLoginState(
      'a',
      makeLoginViewState('filling', '正在填充', {
        currentUrl: 'https://site-a.example.test/login?step=2',
        isLoading: false
      }),
      internals.generation
    )

    expect(armTimeout).not.toHaveBeenCalled()
    expect(noteProgress).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(10_000)
    expect(manager.getState()?.items[0]).toMatchObject({
      status: 'failed',
      message: expect.stringContaining('30 秒内没有进展')
    })
  })

  it('状态或文案变化会刷新进度并顺延账号超时', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(NOW))
    const directory = makeDirectory()
    const { vault } = makeVault(['a'])
    const manager = new LoginBatchManager(vault, directory, undefined, true, () => undefined)
    const internals = asInternals(manager)
    internals.state = makeBatchState([makeBatchItem('a', 'queued')])

    internals.handleLoginState(
      'a',
      makeLoginViewState('filling', '正在处理'),
      internals.generation
    )

    await vi.advanceTimersByTimeAsync(20_000)
    const statusChangedAt = Date.now()
    internals.handleLoginState(
      'a',
      makeLoginViewState('submitting', '正在处理'),
      internals.generation
    )
    expect(internals.lastProgressAt).toBe(statusChangedAt)

    await vi.advanceTimersByTimeAsync(20_000)
    const messageChangedAt = Date.now()
    internals.handleLoginState(
      'a',
      makeLoginViewState('submitting', '正在等待二次确认'),
      internals.generation
    )
    expect(internals.lastProgressAt).toBe(messageChangedAt)

    await vi.advanceTimersByTimeAsync(20_000)
    expect(manager.getState()?.items[0]?.status).toBe('submitting')

    await vi.advanceTimersByTimeAsync(10_000)
    expect(manager.getState()?.items[0]?.status).toBe('failed')
  })

  it('ensureHost 仅复用同一 generation 的启动，并关闭迟到的浏览器进程', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'])
    const manager = new LoginBatchManager(vault, directory, undefined, true, () => undefined)
    const internals = asInternals(manager)
    const oldHost = makeFakeHost()
    const newHost = makeFakeHost()
    internals.generation = 2
    internals.hostStart = {
      generation: 1,
      promise: Promise.resolve(oldHost)
    }
    mocks.launchHost.mockResolvedValueOnce(newHost)

    await expect(internals.ensureHost(undefined, 2)).resolves.toBe(newHost)
    expect(mocks.launchHost).toHaveBeenCalledTimes(1)
    expect(internals.hostStart).toBeNull()

    internals.generation = 3
    internals.host = null
    let releaseLaunch!: (host: unknown) => void
    mocks.launchHost.mockReturnValueOnce(
      new Promise<unknown>((resolve) => {
        releaseLaunch = resolve
      })
    )
    const first = internals.ensureHost(undefined, 3)
    const second = internals.ensureHost(undefined, 3)
    await vi.waitFor(() => expect(mocks.launchHost).toHaveBeenCalledTimes(2))
    expect(mocks.launchHost).toHaveBeenCalledTimes(2)
    const thirdHost = makeFakeHost()
    releaseLaunch(thirdHost)
    await expect(first).resolves.toBe(thirdHost)
    await expect(second).resolves.toBe(thirdHost)

    internals.generation = 4
    internals.host = null
    let releaseLate!: (host: unknown) => void
    mocks.launchHost.mockReturnValueOnce(
      new Promise<unknown>((resolve) => {
        releaseLate = resolve
      })
    )
    const pending = internals.ensureHost(undefined, 4)
    await vi.waitFor(() => expect(mocks.launchHost).toHaveBeenCalledTimes(3))
    internals.generation = 5
    const lateHost = makeFakeHost()
    releaseLate(lateHost)
    await expect(pending).rejects.toThrow('批量登录任务已结束')
    expect(lateHost.close).toHaveBeenCalledTimes(1)
  })

  it('普通浏览器手动登录写为需人工，不增加连续失败次数', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'], {
      accountOverrides: { pureBrowserMode: false }
    })
    const statuses = new AccountLoginStatusStore(directory)
    const statusInput = {
      accountId: 'a',
      accountLabel: '账号 a',
      siteId: 'site-a',
      siteName: '站点 site-a',
      groupName: '工作'
    }
    statuses.recordOutcome({ ...statusInput, outcome: 'failed', message: '失败' }, 3)
    statuses.recordOutcome({ ...statusInput, outcome: 'failed', message: '失败' }, 3)
    const manager = new LoginBatchManager(
      vault,
      directory,
      undefined,
      true,
      () => undefined,
      null,
      statuses
    )

    await manager.start(['a'])
    await vi.waitFor(() =>
      expect(manager.getState()?.items[0]?.status).toBe('manual')
    )

    expect(mocks.openExternal).toHaveBeenCalledWith('https://site-a.example.test/login')
    expect(manager.getState()?.items[0]).toMatchObject({
      status: 'manual',
      manualHold: false,
      message: expect.stringContaining('手动登录')
    })
    expect(statuses.get('a')).toMatchObject({
      state: 'needs_action',
      message: expect.stringContaining('手动登录'),
      consecutiveFailures: 2,
      manualHold: false
    })
    expect(readLoginLogs(directory).find((entry) => entry.accountId === 'a')).toMatchObject({
      status: 'manual',
      reason: expect.stringContaining('手动登录')
    })

    await manager.close()
  })

  it('连续失败转人工时把 manualHold 一并写入批次项', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'], {
      settings: { loginFailureThreshold: 1 }
    })
    const statuses = new AccountLoginStatusStore(directory)
    const manager = new LoginBatchManager(
      vault,
      directory,
      undefined,
      true,
      () => undefined,
      null,
      statuses
    )
    const internals = asInternals(manager)
    vi.spyOn(internals, 'runAccount').mockImplementation(
      () => new Promise<void>(() => undefined)
    )

    await manager.start(['a'])
    internals.handleLoginState(
      'a',
      makeLoginViewState('error', '登录失败'),
      internals.generation
    )

    expect(manager.getState()?.items[0]).toMatchObject({
      status: 'manual',
      manualHold: true
    })
    expect(statuses.get('a')).toMatchObject({
      state: 'needs_action',
      manualHold: true
    })
    await manager.close()
  })

  it('start 先发布 active 批次，批次进入 inactive 时收敛残留运行态', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'])
    const statuses = new AccountLoginStatusStore(directory)
    statuses.recordRunning({
      accountId: 'stale-1',
      accountLabel: '旧账号 1',
      state: 'opening',
      message: '正在打开'
    })
    const events: string[] = []
    statuses.onChange(() => events.push('status'))
    const manager = new LoginBatchManager(
      vault,
      directory,
      undefined,
      true,
      () => events.push('batch'),
      null,
      statuses
    )
    const internals = asInternals(manager)
    vi.spyOn(internals, 'runAccount').mockImplementation(
      () => new Promise<void>(() => undefined)
    )

    await manager.start(['a'])
    expect(events[0]).toBe('batch')
    expect(events.indexOf('batch')).toBeLessThan(events.indexOf('status'))
    expect(statuses.get('stale-1')).toMatchObject({
      state: 'failed',
      message: '上次运行已中断，请重新尝试'
    })

    statuses.recordRunning({
      accountId: 'stale-2',
      accountLabel: '旧账号 2',
      state: 'filling',
      message: '正在填充'
    })
    await manager.cancel()

    expect(manager.getState()?.active).toBe(false)
    expect(statuses.get('stale-2')).toMatchObject({
      state: 'failed',
      message: '上次运行已中断，请重新尝试'
    })
  })

  it('close 静默收敛批次和账号状态，不向渲染层广播', async () => {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'])
    const statuses = new AccountLoginStatusStore(directory)
    const onState = vi.fn()
    const onChange = vi.fn()
    statuses.onChange(onChange)
    const manager = new LoginBatchManager(
      vault,
      directory,
      undefined,
      true,
      onState,
      null,
      statuses
    )
    const internals = asInternals(manager)
    vi.spyOn(internals, 'runAccount').mockImplementation(
      () => new Promise<void>(() => undefined)
    )
    await manager.start(['a'])
    statuses.recordRunning({
      accountId: 'stale',
      accountLabel: '旧账号',
      state: 'filling',
      message: '正在填充'
    })
    onState.mockClear()
    onChange.mockClear()

    await manager.close()

    expect(onState).not.toHaveBeenCalled()
    expect(onChange).not.toHaveBeenCalled()
    expect(manager.getState()?.items[0]).toMatchObject({
      status: 'canceled',
      message: '软件已关闭或锁定，登录已中断'
    })
    expect(statuses.get('a')).toMatchObject({
      state: 'canceled',
      message: '软件已关闭或锁定，登录已中断'
    })
    expect(statuses.get('stale')).toMatchObject({
      state: 'failed',
      message: '上次运行已中断，请重新尝试'
    })
  })

  it.each(['cancel', 'expire'] as const)(
    '%s 关闭运行时期间，start 必须等待关闭完成再启动新批次',
    async (mode) => {
      const directory = makeDirectory()
      const { vault, requireData } = makeVault(['a', 'b'])
      const manager = new LoginBatchManager(vault, directory, undefined, true, () => undefined)
      const internals = asInternals(manager)
      const runAccount = vi
        .spyOn(internals, 'runAccount')
        .mockImplementation(() => new Promise<void>(() => undefined))
      let releaseClose!: () => void
      const fake = makeFakeSessionManager({
        close: () =>
          new Promise<void>((resolve) => {
            releaseClose = () => resolve()
          })
      })
      internals.managers.set('a', fake.manager)
      internals.state = makeBatchState([makeBatchItem('a', 'opening')])
      internals.inFlight.add('a')
      internals.lastProgressAt = Date.now()

      const trigger =
        mode === 'cancel'
          ? manager.cancel()
          : internals.expireActiveBatch('批量登录超时', internals.generation)
      expect(internals.closingRuntime).not.toBeNull()
      expect(internals.state?.active).toBe(false)
      requireData.mockClear()
      const startTask = manager.start(['b'])

      await Promise.resolve()
      expect(requireData).not.toHaveBeenCalled()
      expect(runAccount).not.toHaveBeenCalled()

      releaseClose()
      await trigger
      const started = await startTask

      expect(started.items.map((item) => item.accountId)).toEqual(['b'])
      expect(requireData).toHaveBeenCalled()
      expect(runAccount).toHaveBeenCalledWith('b', internals.generation)
      await manager.close()
    }
  )
})

describe('login session embedded cleanup', () => {
  function makeSessionFixture() {
    const directory = makeDirectory()
    const { vault } = makeVault(['a'], {
      accountOverrides: { loginBrowser: 'builtin' }
    })
    const embedded = makeEmbeddedProvider('embedded-active')
    const states: LoginViewState[] = []
    const manager = new SessionManager(
      vault,
      directory,
      undefined,
      false,
      (state) => states.push(state),
      null,
      embedded.provider
    )
    return { directory, manager, embedded, states }
  }

  it('close 会关闭嵌入标签，并在页面关闭完成前先清理标签', async () => {
    const { manager, embedded } = makeSessionFixture()
    const page = makeFakePage()
    const host = makeFakeHost(page)
    mocks.attachHost.mockResolvedValueOnce(host)
    let releasePageClose!: () => void
    page.close.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releasePageClose = () => resolve()
        })
    )

    await manager.start('a', 'login')
    expect(embedded.open).toHaveBeenCalledTimes(1)

    const closing = manager.close()
    expect(embedded.close).toHaveBeenCalledWith('embedded-active')
    releasePageClose()
    await closing
    expect(host.close).toHaveBeenCalledTimes(1)
  })

  it('启动中 close 后，迟到的嵌入标签会被立即关闭且不再连接浏览器', async () => {
    const { manager, embedded } = makeSessionFixture()
    let releaseOpen!: (value: { label: string; profileDirectory: string }) => void
    embedded.open.mockReturnValueOnce(
      new Promise<{ label: string; profileDirectory: string }>((resolve) => {
        releaseOpen = resolve
      })
    )
    const starting = manager.start('a', 'login')
    await vi.waitFor(() => expect(embedded.open).toHaveBeenCalledTimes(1))

    await manager.close()
    releaseOpen({ label: 'embedded-late', profileDirectory: 'C:\\embedded-late' })
    await starting

    expect(embedded.close).toHaveBeenCalledWith('embedded-late')
    expect(mocks.attachHost).not.toHaveBeenCalled()
    expect(manager.getState()).toMatchObject({ active: false, status: 'idle' })
  })

  it('启动中 close 后，迟到的浏览器 host 会被关闭', async () => {
    const { manager, embedded } = makeSessionFixture()
    let releaseAttach!: (host: unknown) => void
    mocks.attachHost.mockReturnValueOnce(
      new Promise<unknown>((resolve) => {
        releaseAttach = resolve
      })
    )
    const starting = manager.start('a', 'login')
    await vi.waitFor(() => expect(mocks.attachHost).toHaveBeenCalledTimes(1))

    await manager.close()
    const lateHost = makeFakeHost()
    releaseAttach(lateHost)
    await starting

    expect(embedded.close).toHaveBeenCalledWith('embedded-active')
    expect(lateHost.close).toHaveBeenCalledTimes(1)
    expect(manager.getState()).toMatchObject({ active: false, status: 'idle' })
  })
})
