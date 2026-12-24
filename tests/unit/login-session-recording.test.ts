import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  matchesSuccessPath,
  LoginSessionManager,
  mergePendingRecipes,
  migratePendingRecipeFiles
} from '../../src/main/login-session'
import { appLogPath } from '../../src/main/app-log'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'
import type {
  LoginViewState,
  RecipeStep,
  Site,
  StoredAccount,
  VaultData
} from '../../src/shared/types'
import type { VaultManager } from '../../src/main/vault'
import { ExternalBrowserHost, type ExternalBrowserEvent } from '../../src/main/external-browser'

vi.mock('../../src/main/external-browser', () => ({
  ExternalBrowserHost: class ExternalBrowserHost {
    static attach = vi.fn()
  }
}))

vi.mock('../../src/main/browser-discovery', () => ({
  discoverDefaultBrowser: () => ({ name: 'Synthetic browser' }),
  assertChromiumBrowser: vi.fn()
}))

const directories: string[] = []
const NOW = '2026-11-16T00:00:00.000Z'

afterEach(() => {
  vi.useRealTimers()
  while (directories.length > 0) {
    rmSync(directories.pop()!, { recursive: true, force: true })
  }
})

function createRecordingManager(): {
  manager: LoginSessionManager
  data: VaultData
  account: StoredAccount
  site: Site
  directory: string
  vault: {
    requireData: () => VaultData
    save: ReturnType<typeof vi.fn>
    saveAsync: ReturnType<typeof vi.fn>
    getSettings: () => VaultData['settings']
  }
  emittedStates: LoginViewState[]
} {
  const directory = mkdtempSync(join(tmpdir(), 'autologin-recording-'))
  directories.push(directory)
  const site: Site = {
    id: 'site-1',
    tabId: 'local',
    name: '录制站点',
    startUrl: 'https://recording.example/login',
    allowedOrigins: ['https://recording.example'],
    autoSubmit: true,
    createdAt: NOW,
    updatedAt: NOW
  }
  const account: StoredAccount = {
    id: 'account-1',
    tabId: 'local',
    siteId: site.id,
    label: '录制账号',
    username: 'tester@example.test',
    password: 'secret',
    favorite: false,
    loginStrategy: 'auto',
    loginBrowser: 'standalone',
    createdAt: NOW,
    updatedAt: NOW
  }
  const data: VaultData = {
    schemaVersion: 1,
    tabs: [],
    sites: [site],
    accounts: [account],
    groupDefinitions: [],
    deletedAccounts: [],
    identities: [],
    favoriteGroups: [],
    settings: structuredClone(DEFAULT_APP_SETTINGS)
  }
  const emittedStates: LoginViewState[] = []
  const vault = {
    requireData: () => data,
    save: vi.fn(),
    saveAsync: vi.fn(async () => undefined),
    getSettings: () => data.settings
  } as unknown as VaultManager
  const manager = new LoginSessionManager(
    vault,
    directory,
    undefined,
    false,
    (state) => emittedStates.push(state)
  )
  const state: LoginViewState = {
    active: true,
    accountId: account.id,
    mode: 'record',
    status: 'authenticated',
    message: '登录成功',
    currentUrl: 'https://recording.example/home',
    currentOrigin: 'https://recording.example',
    pageTitle: '首页',
    isLoading: false,
    originTrusted: true,
    recording: true,
    recipeExists: false,
    recordingStepCount: 1,
    recordingSteps: [
      {
        id: 'step-1',
        type: 'fillUsername',
        selectorLabel: '#username'
      }
    ],
    recordingPaused: false,
    recordingStartedAt: NOW,
    browserName: 'Google Chrome'
  }
  const steps: RecipeStep[] = [
    {
      id: 'step-1',
      type: 'fillUsername',
      selector: { candidates: ['#username'] }
    }
  ]
  Object.assign(manager, {
    account,
    site,
    mode: 'record',
    recordingSteps: steps,
    recordingOrigins: new Set(['https://recording.example']),
    recordedStepKeys: new Set(['username']),
    state
  })
  return {
    manager,
    data,
    account,
    site,
    directory,
    vault: vault as unknown as {
      requireData: () => VaultData
      save: ReturnType<typeof vi.fn>
      saveAsync: ReturnType<typeof vi.fn>
      getSettings: () => VaultData['settings']
    },
    emittedStates
  }
}

describe('login recording completion', () => {
  it('blocks batch login during recording', async () => {
    const { manager } = createRecordingManager()
    const close = vi.spyOn(manager, 'close')
    await expect(manager.prepareForBatchLogin()).rejects.toThrow('录制进行中')
    await expect(manager.cancelPausedTrial(1)).rejects.toThrow('不在等待人工操作')
    expect(close).not.toHaveBeenCalled()
  })

  it('releases a paused trial before allowing batch login and rejects a stale cancellation', async () => {
    const { manager } = createRecordingManager()
    let releaseBrowser: () => void = () => undefined
    const close = vi.fn(() => new Promise<void>((resolve) => { releaseBrowser = resolve }))
    Object.assign(manager, {
      state: { ...manager.getState(), recording: false },
      trialRun: { report: { phase: 'paused', startedAt: 20 }, busy: false },
      browser: { close }
    })

    await expect(manager.cancelPausedTrial(10)).rejects.toThrow('不在等待人工操作')
    await expect(manager.prepareForBatchLogin()).rejects.toThrow('试跑尚未结束')
    expect(close).not.toHaveBeenCalled()

    const cancelled = manager.cancelPausedTrial(20)
    const ready = vi.fn()
    const handoff = manager.prepareForBatchLogin().then(ready)
    await Promise.resolve()
    expect(close).toHaveBeenCalledOnce()
    expect(ready).not.toHaveBeenCalled()
    releaseBrowser()
    await Promise.all([cancelled, handoff])
    expect(ready).toHaveBeenCalledOnce()
    expect(manager.getState().active).toBe(false)
  })

  it('resumes after manual captcha, then releases the finished session before batch login', async () => {
    vi.useFakeTimers()
    const { manager, site } = createRecordingManager()
    const successUrl = 'https://recording.example/home'
    const steps: RecipeStep[] = [
      { id: 'focus', type: 'focusChallenge', selector: { candidates: ['#captcha'] } },
      { id: 'submit', type: 'click', selector: { candidates: ['#submit'] } }
    ]
    site.recipe = {
      version: 1, startUrl: site.startUrl, allowedOrigins: site.allowedOrigins,
      steps, successCheck: { urlPrefix: successUrl }, createdAt: NOW, updatedAt: NOW
    }
    let url = site.startUrl
    const executed: string[] = []
    let releaseBrowser: () => void = () => undefined
    const browserClosed = new Promise<void>((resolve) => { releaseBrowser = resolve })
    const close = vi.fn(() => browserClosed)
    const runAgentCommand = vi.fn(async (command: { type: string; step?: RecipeStep }) => {
      if (command.type === 'detect-login-form') return { detected: url !== successUrl }
      if (command.type === 'detect-challenge') return { detected: url !== successUrl }
      if (command.type !== 'run-step' || !command.step) return null
      executed.push(command.step.id)
      return { stepId: command.step.id, found: true, challengeDetected: true, clicked: false }
    })
    Object.assign(manager, {
      state: { ...manager.getState(), recording: false },
      browser: { getSnapshot: () => ({ url, title: '', loading: false }), close },
      runAgentCommand
    })

    const started = manager.trialStart()
    await expect(manager.prepareForBatchLogin()).rejects.toThrow('试跑尚未结束')
    await vi.runAllTimersAsync()
    expect((await started).steps.map((step) => step.status)).toEqual(['manual', 'pending'])
    await expect(manager.prepareForBatchLogin()).rejects.toThrow('试跑尚未结束')
    expect(close).not.toHaveBeenCalled()

    const resumed = manager.trialContinue()
    await vi.runAllTimersAsync()
    expect((await resumed).steps.map((step) => step.status)).toEqual(['success', 'manual'])
    expect(executed).toEqual(['focus', 'submit'])

    url = successUrl
    const completed = manager.trialContinue()
    await vi.runAllTimersAsync()
    await expect(completed).resolves.toMatchObject({ phase: 'finished', ok: true })
    expect(runAgentCommand.mock.calls.slice(-2).map(([{ type }]) => type))
      .toEqual(['detect-challenge', 'detect-login-form'])
    expect(executed).toEqual(['focus', 'submit'])
    expect(manager.getState().active).toBe(true)

    const ready = vi.fn()
    const first = manager.prepareForBatchLogin().then(ready)
    const second = manager.prepareForBatchLogin().then(ready)
    await Promise.resolve()
    expect(close).toHaveBeenCalledOnce()
    expect(ready).not.toHaveBeenCalled()
    releaseBrowser()
    await Promise.all([first, second])
    expect(ready).toHaveBeenCalledTimes(2)
    expect(manager.getState().active).toBe(false)
  })

  it('leaves an old account, site and legacy recipe untouched when recording is cancelled', async () => {
    const { manager, account, site, vault, directory } = createRecordingManager()
    site.recipe = { version: 1, startUrl: site.startUrl, steps: [], allowedOrigins: site.allowedOrigins, createdAt: NOW, updatedAt: NOW }
    const originalAccount = structuredClone(account)
    const originalSite = structuredClone(site)
    const draftDirectory = join(directory, 'test-drafts')
    vault.getSettings().recordingDraftDirectory = draftDirectory
    const page = {
      getSnapshot: () => ({ url: site.startUrl, title: site.name, loading: false }),
      runAgentCommand: vi.fn(async () => null),
      focus: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined)
    }
    Object.assign(manager, { sharedHost: { createPage: vi.fn(async () => page) } })

    try {
      await manager.start(account.id, 'record')
      expect(manager.getState()).toMatchObject({ recording: true })
      expect(readdirSync(draftDirectory)).toEqual([expect.stringMatching(/\.jsonl$/)])
      manager.cancelRecording()
      expect(readdirSync(draftDirectory)).toEqual([])
      expect(account).toEqual(originalAccount)
      expect(site).toEqual(originalSite)
      expect(vault.save).not.toHaveBeenCalled()
      expect(vault.saveAsync).not.toHaveBeenCalled()
    } finally {
      await manager.close()
    }
  })

  it.each(['navigation', 'same-document'] as const)('opens the active recipe start page and fills the form revealed via %s before manual verification', async (transition) => {
    vi.useFakeTimers()
    const { manager, account, site } = createRecordingManager()
    const startUrl = 'https://recording.example/portal/'
    const steps: RecipeStep[] = [
      { id: 'open', type: 'click', selector: { candidates: ['#user-menu'] }, navigationExpected: transition === 'navigation' },
      { id: 'username', type: 'fillUsername', selector: { candidates: ['#username'] } },
      { id: 'password', type: 'fillPassword', selector: { candidates: ['#password'] } },
      { id: 'verification', type: 'focusChallenge', selector: { candidates: ['#verification'] } },
      { id: 'submit', type: 'click', selector: { candidates: ['#submit'] } }
    ]
    account.recipes = [{
      id: 'active-flow',
      name: '模拟流程',
      recipe: {
        version: 1, startUrl, allowedOrigins: site.allowedOrigins, steps,
        successCheck: { urlPrefix: startUrl.slice(0, -1), exactPath: true },
        createdAt: NOW, updatedAt: NOW
      }
    }]
    account.activeRecipeId = 'active-flow'

    let url = ''
    let formVisible = false
    let emitEvent: (event: ExternalBrowserEvent) => void = () => undefined
    const runAgentCommand = vi.fn(async (command: { type: string; step?: RecipeStep }) => {
      if (command.type === 'detect-challenge') return { detected: formVisible }
      if (command.type !== 'run-step') return null
      if (command.step === steps[0]) {
        if (url !== startUrl) return { found: false }
        formVisible = true
        if (transition === 'navigation') {
          url = site.startUrl
          emitEvent({ type: 'navigation', url })
          emitEvent({ type: 'loaded', url, title: site.name })
        }
        return { found: true, clicked: true }
      }
      return { found: formVisible, challengeDetected: command.step?.type === 'focusChallenge' }
    })
    const createPage = vi.fn(async ({ initialUrl, onEvent }: { initialUrl: string; onEvent: typeof emitEvent }) => {
      url = initialUrl
      emitEvent = onEvent
      return {
        getSnapshot: () => ({ url, title: site.name, loading: false }),
        runAgentCommand,
        close: vi.fn(async () => undefined)
      }
    })
    Object.assign(manager, { sharedHost: { createPage } })

    try {
      await manager.start(account.id, 'login')
      await vi.advanceTimersByTimeAsync(8_000)
      expect(createPage).toHaveBeenCalledWith(expect.objectContaining({ initialUrl: startUrl }))
      expect(runAgentCommand.mock.calls.filter(([command]) => command.type === 'run-step').map(([command]) => command.step)).toEqual(steps.slice(0, 4))
      expect(manager.getState().status).toBe('awaiting_manual_challenge')
    } finally {
      await manager.close()
    }
  })

  it.each([
    ['https://recording.example/portal/', false, false, 'needs_action'],
    ['https://recording.example/dashboard', true, false, 'needs_action'],
    ['https://recording.example/dashboard', false, true, 'awaiting_manual_challenge'],
    ['https://recording.example/dashboard', false, false, 'authenticated']
  ] as const)('checks replay at %s (login form=%s, challenge=%s)', async (resultUrl, formDetected, challengeDetected, expectedStatus) => {
    vi.useFakeTimers()
    const { manager, account, site, emittedStates } = createRecordingManager()
    const startUrl = 'https://recording.example/portal/'
    let url = startUrl
    account.recipes = [{
      id: 'flow',
      name: '模拟流程',
      recipe: {
        version: 1, startUrl, allowedOrigins: site.allowedOrigins,
        steps: [
          { id: 'submit', type: 'click', selector: { candidates: ['#submit'] } },
          { id: 'continue', type: 'click', selector: { candidates: ['#continue'] }, navigationExpected: false }
        ],
        successCheck: { urlPrefix: resultUrl, exactPath: true },
        createdAt: NOW, updatedAt: NOW
      }
    }]
    const runAgentCommand = vi.fn(async (command: { type: string }) => {
      if (command.type === 'detect-cert-warning') return { detected: false }
      if (command.type === 'detect-login-form') return { detected: formDetected }
      if (command.type === 'detect-challenge') return { detected: challengeDetected }
      expect(command.type).toBe('run-step')
      url = resultUrl
      expect(emittedStates.some((state) => state.status === 'authenticated')).toBe(false)
      return { found: true, clicked: true }
    })
    Object.assign(manager, {
      sharedHost: {
        createPage: async () => ({
          getSnapshot: () => ({ url, title: site.name, loading: false }),
          runAgentCommand,
          close: vi.fn(async () => undefined)
        })
      }
    })

    try {
      await manager.start(account.id, 'login')
      expect(emittedStates.some((state) => state.status === 'authenticated')).toBe(false)
      await vi.advanceTimersByTimeAsync(8_000)
      expect(runAgentCommand.mock.calls.filter(([command]) => command.type === 'run-step')).toHaveLength(2)
      const commands = runAgentCommand.mock.calls.map(([{ type }]) => type)
      expect(commands[0]).toBe('detect-cert-warning')
      const replayCommands = commands.filter((type) => type !== 'detect-cert-warning')
      const expectedReplay = [
        'run-step', 'run-step', 'detect-challenge',
        ...(resultUrl !== startUrl && !challengeDetected ? ['detect-login-form'] : [])
      ]
      expect(replayCommands.slice(0, expectedReplay.length)).toEqual(expectedReplay)
      expect(replayCommands.slice(expectedReplay.length).every((type) => type === 'detect-challenge')).toBe(true)
      expect(manager.getState().status).toBe(expectedStatus)
      expect(emittedStates.some((state) => state.status === 'authenticated')).toBe(expectedStatus === 'authenticated')
    } finally {
      await manager.close()
    }
  })

  it.each(['navigation', 'same-document'] as const)('hands off a form opened by %s after discovery has stopped', async (transition) => {
    vi.useFakeTimers()
    const { manager, account, site, data } = createRecordingManager()
    data.settings.captchaOcrEnabled = true
    site.startUrl = 'https://recording.example/'
    let url = site.startUrl
    let formVisible = false
    let emitEvent: (event: ExternalBrowserEvent) => void = () => undefined
    const runAgentCommand = vi.fn(async (command: { type: string }) => {
      switch (command.type) {
        case 'fill-generic':
          return { formFound: formVisible, usernameFilled: formVisible, passwordFilled: formVisible, challengeDetected: formVisible, submitted: false }
        case 'detect-login-form':
        case 'detect-challenge':
          return { detected: formVisible }
        default:
          return null
      }
    })
    const page = {
      getSnapshot: () => ({ url, title: site.name, loading: false }),
      runAgentCommand,
      close: vi.fn(async () => undefined)
    }
    Object.assign(manager, {
      sharedHost: {
        createPage: async ({ onEvent }: { onEvent: typeof emitEvent }) => {
          emitEvent = onEvent
          return page
        }
      }
    })

    try {
      await manager.start(account.id, 'login')
      await vi.advanceTimersByTimeAsync(3_000)
      expect(manager.getState().status).toBe('needs_action')
      const fillCalls = () => runAgentCommand.mock.calls.filter(([command]) => command.type === 'fill-generic')
      const fillCount = fillCalls().length
      formVisible = true
      if (transition === 'navigation') {
        url = `${site.startUrl}login`
        emitEvent({ type: 'navigation', url })
        emitEvent({ type: 'loaded', url, title: site.name })
      }
      await vi.advanceTimersByTimeAsync(2_000)
      expect(manager.getState().status).toBe('awaiting_manual_challenge')
      await vi.advanceTimersByTimeAsync(20_000)
      expect(fillCalls()).toHaveLength(fillCount)
      expect(runAgentCommand.mock.calls.some(([command]) => command.type.startsWith('captcha-'))).toBe(false)
      expect(manager.getState().status).toBe('awaiting_manual_challenge')
    } finally {
      await manager.close()
    }
  })

  it.each(['missing-username', 'blocked-required-field', 'submitted-redirect', 'manual-step-redirect'] as const)(
    'does not retry or report success on a subsequent page after %s',
    async (scenario) => {
      vi.useFakeTimers()
      const { manager, account, site, emittedStates } = createRecordingManager()
      if (scenario === 'missing-username') account.username = ''
      if (scenario === 'manual-step-redirect') {
        account.loginStrategy = 'manual'
        account.manualSteps = [{ id: 'submit', type: 'click', selector: { candidates: ['#submit'] } }]
      }
      let url = site.startUrl
      let onEvent: (event: ExternalBrowserEvent) => void = () => undefined
      const runAgentCommand = vi.fn(async (command: { type: string }) => {
        if (command.type === 'run-step') return { found: true, clicked: true }
        if (command.type !== 'fill-generic') return { detected: false }
        return {
            formFound: true, usernameFilled: true, passwordFilled: true, challengeDetected: false,
            blockedSubmit: scenario === 'blocked-required-field', submitted: scenario === 'submitted-redirect'
        }
      })
      Object.assign(manager, {
        sharedHost: {
          createPage: async (options: { onEvent: typeof onEvent }) => {
            onEvent = options.onEvent
            return {
              getSnapshot: () => ({ url, title: site.name, loading: false }),
              runAgentCommand,
              close: vi.fn(async () => undefined)
            }
          }
        }
      })
      try {
        await manager.start(account.id, 'login')
        await vi.advanceTimersByTimeAsync(2_000)
        url = 'https://recording.example/dashboard'
        onEvent({ type: 'navigation', url })
        onEvent({ type: 'loaded', url, title: site.name })
        await vi.advanceTimersByTimeAsync(15_000)
        expect(manager.getState().status).toBe('needs_action')
        expect(emittedStates.some(({ status }) => status === 'authenticated')).toBe(false)
        expect(runAgentCommand.mock.calls.filter(([{ type }]) => type === 'fill-generic'))
          .toHaveLength(scenario === 'missing-username' || scenario === 'manual-step-redirect' ? 0 : 1)
        expect(runAgentCommand.mock.calls.filter(([{ type }]) => type === 'run-step'))
          .toHaveLength(scenario === 'manual-step-redirect' ? 1 : 0)
      } finally {
        await manager.close()
      }
    }
  )

  it('keeps the requested address until the embedded target reports its real page', async () => {
    vi.useFakeTimers()
    const { manager, account, site } = createRecordingManager()
    account.loginBrowser = 'builtin'
    let url = 'about:blank'
    let onEvent: (event: ExternalBrowserEvent) => void = () => undefined
    const update = vi.fn()
    const host = {
      createPage: async (options: { onEvent: typeof onEvent }) => {
        onEvent = options.onEvent
        return {
          getSnapshot: () => ({ url, title: site.name, loading: url === 'about:blank' }),
          runAgentCommand: vi.fn(async () => ({ detected: false })),
          close: vi.fn(async () => undefined)
        }
      },
      close: vi.fn(async () => undefined)
    }
    vi.mocked(ExternalBrowserHost.attach).mockResolvedValueOnce(host as unknown as ExternalBrowserHost)
    const open = vi.fn(async () => ({ label: 'fixture', profileDirectory: 'fixture' }))
    Object.assign(manager, { embeddedProvider: { open, update, close: vi.fn() } })
    try {
      await manager.start(account.id, 'login')
      expect(open).toHaveBeenCalledWith(expect.objectContaining({ initialUrl: site.startUrl }))
      onEvent({ type: 'loaded', url, title: '' })
      await vi.advanceTimersByTimeAsync(1_000)
      expect(manager.getState()).toMatchObject({ currentUrl: site.startUrl, status: 'opening' })
      expect(update).not.toHaveBeenCalledWith('fixture', expect.objectContaining({ url: 'about:blank' }))

      url = 'https://recording.example/redirected'
      onEvent({ type: 'navigation', url })
      onEvent({ type: 'loaded', url, title: 'Redirected' })
      expect(update).toHaveBeenLastCalledWith('fixture', expect.objectContaining({ isLoading: false }))
      expect(update).toHaveBeenCalledWith('fixture', expect.objectContaining({ url, pageUrl: url }))
      expect(manager.getState().currentUrl).toBe(url)
    } finally {
      await manager.close()
    }
  })

  it('登录页面首次未识别表单时先重试，重试耗尽后才提示人工处理', async () => {
    const { manager, emittedStates } = createRecordingManager()
    const result = { formFound: false, usernameFilled: false, passwordFilled: false, challengeDetected: false, submitted: false, confidence: 'low' }
    Object.assign(manager, {
      mode: 'login',
      autoFillRetries: 0,
      browser: { getSnapshot: () => ({ url: 'https://recording.example/login', title: '', loading: false }) },
      runAgentCommand: vi.fn(async () => result),
      waitForNavigationChange: vi.fn(() => new Promise(() => undefined))
    })
    const internal = manager as unknown as { fillGeneric: (autoSubmit: boolean, recording: boolean) => Promise<unknown>; autoFillRetries: number }
    await internal.fillGeneric(true, false)
    expect(emittedStates.some((state) => state.status === 'needs_action')).toBe(false)
    internal.autoFillRetries = 2
    await internal.fillGeneric(true, false)
    expect(emittedStates.at(-1)?.status).toBe('needs_action')
  })
  it('saves captured steps after the browser page has closed', async () => {
    const { manager, data, account, vault, directory } = createRecordingManager()

    const result = await manager.finishRecording()

    expect(result.saved).toBe(true)
    expect(result.recipe?.successCheck).toEqual({
      exactPath: true,
      urlPrefix: 'https://recording.example/home'
    })
    expect(account.recipes).toHaveLength(1)
    expect(account.recipes?.[0]?.recipe.steps).toHaveLength(1)
    expect(data.accounts[0]?.activeRecipeId).toBe(account.recipes?.[0]?.id)
    expect(vault.saveAsync).toHaveBeenCalledWith({ tabIds: ['local'] })
    expect(readdirSync(join(directory, 'pending-recipes'))).toEqual([])
    expect(manager.getState()).toMatchObject({
      recording: false,
      recordingStepCount: 0
    })
    await vi.waitFor(() =>
      expect(manager.getState()).toMatchObject({
        active: false,
        status: 'idle'
      })
    )
  })

  it('writes a recoverable draft before waiting for the final page inspection', async () => {
    const { manager, directory } = createRecordingManager()
    const never = new Promise<never>(() => undefined)
    Object.assign(manager, {
      browser: {
        getSnapshot: () => ({
          url: 'https://recording.example/home',
          title: '首页',
          loading: false
        }),
        runAgentCommand: vi.fn(() => never),
        close: vi.fn(async () => undefined)
      }
    })
    vi.useFakeTimers()

    const pending = manager.finishRecording('前置副本')

    expect(readdirSync(join(directory, 'pending-recipes'))).toHaveLength(1)

    await vi.advanceTimersByTimeAsync(2_600)
    await expect(pending).resolves.toMatchObject({ saved: true })
  })

  it('reuses a completed save when the renderer retries the same flow', async () => {
    const { manager, vault } = createRecordingManager()

    const first = await manager.finishRecording('幂等保存')
    expect(vault.saveAsync).toHaveBeenCalledOnce()
    expect(manager.getRecordingSaveStatus()).toMatchObject({
      state: 'saved',
      result: { recipeId: first.recipeId, saved: true }
    })
    await vi.waitFor(() =>
      expect(manager.getState()).toMatchObject({ active: false, status: 'idle' })
    )

    vault.saveAsync.mockClear()
    const retried = await manager.finishRecording('幂等保存')

    expect(retried).toEqual(first)
    expect(vault.saveAsync).not.toHaveBeenCalled()
  })

  it('deduplicates concurrent save requests and reports the in-flight state', async () => {
    const { manager, vault } = createRecordingManager()
    let releaseSave: (() => void) | undefined
    const pendingSave = new Promise<void>((resolve) => {
      releaseSave = resolve
    })
    vault.saveAsync.mockImplementationOnce(() => pendingSave)

    const first = manager.finishRecording('并发保存')
    const second = manager.finishRecording('并发保存')

    expect(manager.getRecordingSaveStatus()).toMatchObject({
      state: 'saving',
      stage: '写入保险库（同步快照与备份）'
    })
    expect(vault.saveAsync).toHaveBeenCalledOnce()
    releaseSave?.()
    const [firstResult, secondResult] = await Promise.all([first, second])

    expect(secondResult).toEqual(firstResult)
    expect(vault.saveAsync).toHaveBeenCalledOnce()
    expect(manager.getRecordingSaveStatus()).toMatchObject({
      state: 'saved',
      stage: '写入完成',
      result: { recipeId: firstResult.recipeId }
    })
  })

  it('uses a requested name and keeps pasted credentials out of the recipe', async () => {
    const { manager } = createRecordingManager()
    const recordAction = (
      manager as unknown as {
        recordAction: (step: unknown) => void
      }
    ).recordAction.bind(manager)
    recordAction({
      id: 'paste-1',
      type: 'paste',
      selector: { candidates: ['#password'] },
      source: 'password',
      value: 'secret'
    })

    const result = await manager.finishRecording('生产环境登录')

    expect(result.saved).toBe(true)
    expect(result.recipe?.steps).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'paste',
          source: 'password'
        })
      ])
    )
    expect(JSON.stringify(result.recipe)).not.toContain('"value"')
    expect(JSON.stringify(result.recipe)).not.toContain('"secret"')
    expect(result.recipe?.steps.at(-1)?.id).toBe('paste-1')
  })

  it('saves captured steps when the final page inspection does not return', async () => {
    const { manager, account } = createRecordingManager()
    const never = new Promise<never>(() => undefined)
    const close = vi.fn(async () => undefined)
    Object.assign(manager, {
      browser: {
        getSnapshot: () => ({
          url: 'https://recording.example/home',
          title: '首页',
          loading: false
        }),
        runAgentCommand: vi.fn(() => never),
        close
      }
    })
    vi.useFakeTimers()

    const pending = manager.finishRecording('超时后保存')
    await vi.advanceTimersByTimeAsync(2_600)
    const result = await pending

    expect(result.saved).toBe(true)
    expect(account.recipes).toHaveLength(1)
    expect(account.recipes?.[0]?.name).toBe('超时后保存')
    expect(close).toHaveBeenCalledOnce()
  })

  it('returns saved before browser cleanup finishes', async () => {
    const { manager, account } = createRecordingManager()
    const never = new Promise<never>(() => undefined)
    const runAgentCommand = vi
      .fn()
      .mockResolvedValueOnce([])
      .mockImplementation(() => never)
    const close = vi.fn(() => never)
    Object.assign(manager, {
      browser: {
        getSnapshot: () => ({
          url: 'https://recording.example/home',
          title: '首页',
          loading: false
        }),
        runAgentCommand,
        close
      }
    })
    vi.useFakeTimers()

    const result = await manager.finishRecording('后台收尾')

    expect(result.saved).toBe(true)
    expect(account.recipes?.[0]?.name).toBe('后台收尾')
    expect(manager.getState()).toMatchObject({
      recording: false,
      status: 'idle',
      message: '录制流程已保存'
    })
    expect(close).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(4_000)
    expect(close).toHaveBeenCalledOnce()
  })

  it('rejects a duplicate recorded flow name', async () => {
    const { manager, account } = createRecordingManager()
    account.recipes = [
      {
        id: 'recipe-existing',
        name: '生产环境登录',
        recipe: {
          version: 1,
          startUrl: 'https://recording.example/login',
          allowedOrigins: ['https://recording.example'],
          steps: [],
          createdAt: NOW,
          updatedAt: NOW
        }
      }
    ]

    await expect(manager.finishRecording('生产环境登录')).rejects.toThrow(
      '录制流程名称已存在'
    )
  })

  it('keeps the account unchanged and returns a safe draft when the vault write fails', async () => {
    const { manager, account, vault, emittedStates, directory } =
      createRecordingManager()
    const previousRecipes = account.recipes
    vault.saveAsync.mockRejectedValueOnce(new Error('磁盘空间不足'))

    const result = await manager.finishRecording('保存失败测试')

    expect(result).toMatchObject({ saved: false, draftSaved: true })
    expect(account.recipes).toEqual(previousRecipes)
    expect(emittedStates.map((state) => state.message)).toEqual(
      expect.arrayContaining([
        '正在整理录制步骤…',
        '正在写入录制流程…',
        '保险库暂时未写入，录制草稿已保存；重启后会自动恢复'
      ])
    )
    expect(readFileSync(appLogPath(directory), 'utf8')).toContain(
      '阶段：写入录制流程；原因：磁盘空间不足'
    )
    expect(manager.getRecordingSaveStatus()).toMatchObject({
      state: 'draft_saved',
      stage: '草稿已落盘',
      result: { saved: false, draftSaved: true }
    })
    expect(readdirSync(join(directory, 'pending-recipes'))).toEqual([
      expect.stringMatching(/\.json$/)
    ])
  })

  it('writes and clears drafts in a configured directory', async () => {
    const { manager, directory, data, vault } = createRecordingManager()
    const customDirectory = mkdtempSync(join(tmpdir(), 'autologin-recording-custom-'))
    directories.push(customDirectory)
    data.settings.recordingDraftDirectory = customDirectory
    vault.saveAsync.mockRejectedValueOnce(new Error('保存暂时失败'))

    const result = await manager.finishRecording('自定义副本目录')

    expect(result).toMatchObject({ saved: false, draftSaved: true })
    expect(readdirSync(customDirectory)).toEqual([
      expect.stringMatching(/\.json$/)
    ])
    expect(existsSync(join(directory, 'pending-recipes'))).toBe(false)
  })

  it('appends each captured step to the configured live draft before saving', () => {
    const { manager, directory, data, account, site } = createRecordingManager()
    const customDirectory = mkdtempSync(join(tmpdir(), 'autologin-recording-live-'))
    directories.push(customDirectory)
    data.settings.recordingDraftDirectory = customDirectory
    const recording = manager as unknown as {
      openDraftSession: (accountId: string, siteId: string, startUrl: string) => void
      recordAction: (step: unknown) => void
    }

    recording.openDraftSession(account.id, site.id, site.startUrl)
    recording.recordAction({
      id: 'live-password',
      type: 'fillPassword',
      selector: { candidates: ['#password'] }
    })

    const entries = readdirSync(customDirectory)
    expect(entries).toEqual([expect.stringMatching(/\.jsonl$/)])
    const draft = readFileSync(join(customDirectory, entries[0]!), 'utf8')
    expect(draft).toContain('"kind":"header"')
    expect(draft).toContain('"kind":"step"')
    expect(draft).toContain('"id":"live-password"')
    expect(existsSync(join(directory, 'pending-recipes'))).toBe(false)
  })

  it('keeps only one recoverable copy when the final json is safe', async () => {
    const { manager, directory, account, site, vault } = createRecordingManager()
    const recording = manager as unknown as {
      openDraftSession: (accountId: string, siteId: string, startUrl: string) => void
      appendDraftStep: (step: RecipeStep) => void
    }
    recording.openDraftSession(account.id, site.id, site.startUrl)
    recording.appendDraftStep({
      id: 'persisted-step',
      type: 'fillUsername',
      selector: { candidates: ['#username'] }
    })
    vault.saveAsync.mockRejectedValueOnce(new Error('保险库被占用'))

    const result = await manager.finishRecording('单副本兜底')

    expect(result).toMatchObject({ saved: false, draftSaved: true })
    expect(readdirSync(join(directory, 'pending-recipes'))).toEqual([
      expect.stringMatching(/\.json$/)
    ])
  })

  it('keeps the complete jsonl when the final json cannot be written', async () => {
    const { manager, directory, account, site, vault } = createRecordingManager()
    const recording = manager as unknown as {
      openDraftSession: (accountId: string, siteId: string, startUrl: string) => void
      appendDraftStep: (step: RecipeStep) => void
      writePendingRecipe: () => boolean
    }
    recording.openDraftSession(account.id, site.id, site.startUrl)
    recording.appendDraftStep({
      id: 'draft-only-step',
      type: 'fillUsername',
      selector: { candidates: ['#username'] }
    })
    vi.spyOn(
      manager as unknown as { writePendingRecipe: () => boolean },
      'writePendingRecipe'
    ).mockReturnValue(false)
    vault.saveAsync.mockRejectedValueOnce(new Error('保险库写入失败'))

    const result = await manager.finishRecording('仅草稿可用')

    expect(result).toMatchObject({ saved: false, draftSaved: true })
    expect(readdirSync(join(directory, 'pending-recipes'))).toEqual([
      expect.stringMatching(/\.jsonl$/)
    ])
  })

  it('recovers a jsonl draft without activating it and collapses a pasted credential', async () => {
    const { directory, account, vault } = createRecordingManager()
    const pendingDirectory = join(directory, 'pending-recipes')
    const draftFile = join(pendingDirectory, 'recover-me.jsonl')
    mkdirSync(pendingDirectory, { recursive: true })
    writeFileSync(
      draftFile,
      [
        JSON.stringify({
          kind: 'header',
          accountId: account.id,
          siteId: account.siteId,
          startUrl: 'https://recording.example/login'
        }),
        JSON.stringify({
          kind: 'step',
          step: {
            id: 'fill-password',
            type: 'fillPassword',
            selector: { candidates: ['#password'] }
          },
          url: 'https://recording.example/login'
        }),
        JSON.stringify({
          kind: 'step',
          step: {
            id: 'paste-password',
            type: 'paste',
            selector: { candidates: ['#password'] },
            source: 'password'
          },
          url: 'https://recording.example/login'
        })
      ].join('\n') + '\n',
      'utf8'
    )

    const merged = await mergePendingRecipes(
      directory,
      vault as unknown as VaultManager
    )

    expect(merged).toBe(1)
    expect(account.recipes).toHaveLength(1)
    expect(account.recipes?.[0]?.name).toBe('录制流程 1（恢复）')
    expect(account.recipes?.[0]?.recipe.steps).toEqual([
      expect.objectContaining({ type: 'paste', id: 'paste-password' })
    ])
    expect(account.activeRecipeId).toBeUndefined()
    expect(existsSync(draftFile)).toBe(false)
  })

  it('replays undo events when recovering a jsonl draft', async () => {
    const { directory, account, vault } = createRecordingManager()
    const pendingDirectory = join(directory, 'pending-recipes')
    const draftFile = join(pendingDirectory, 'undo-me.jsonl')
    mkdirSync(pendingDirectory, { recursive: true })
    writeFileSync(
      draftFile,
      [
        JSON.stringify({
          kind: 'header',
          accountId: account.id,
          siteId: account.siteId,
          startUrl: 'https://recording.example/login'
        }),
        JSON.stringify({
          kind: 'step',
          step: {
            id: 'first-step',
            type: 'fillUsername',
            selector: { candidates: ['#username'] }
          }
        }),
        JSON.stringify({
          kind: 'step',
          step: {
            id: 'undone-step',
            type: 'fillPassword',
            selector: { candidates: ['#password'] }
          }
        }),
        JSON.stringify({ kind: 'undo' })
      ].join('\n') + '\n',
      'utf8'
    )

    const merged = await mergePendingRecipes(
      directory,
      vault as unknown as VaultManager
    )

    expect(merged).toBe(1)
    expect(account.recipes?.[0]?.recipe.steps).toEqual([
      expect.objectContaining({ type: 'fillUsername', id: 'first-step' })
    ])
  })

  it('keeps a draft file when the account already has three flows', async () => {
    const { directory, account, vault } = createRecordingManager()
    const pendingDirectory = join(directory, 'pending-recipes')
    const draftFile = join(pendingDirectory, 'too-many.jsonl')
    account.recipes = Array.from({ length: 3 }, (_, index) => ({
      id: `recipe-${index}`,
      name: `流程 ${index + 1}`,
      recipe: {
        version: 1 as const,
        startUrl: 'https://recording.example/login',
        allowedOrigins: ['https://recording.example'],
        steps: [],
        createdAt: NOW,
        updatedAt: NOW
      }
    }))
    mkdirSync(pendingDirectory, { recursive: true })
    writeFileSync(
      draftFile,
      [
        JSON.stringify({
          kind: 'header',
          accountId: account.id,
          siteId: account.siteId,
          startUrl: 'https://recording.example/login'
        }),
        JSON.stringify({
          kind: 'step',
          step: {
            id: 'overflow-step',
            type: 'fillUsername',
            selector: { candidates: ['#username'] }
          }
        })
      ].join('\n') + '\n',
      'utf8'
    )

    const merged = await mergePendingRecipes(
      directory,
      vault as unknown as VaultManager
    )

    expect(merged).toBe(0)
    expect(existsSync(draftFile)).toBe(true)
    expect(vault.saveAsync).not.toHaveBeenCalled()
  })

  it('moves existing drafts when the configured directory changes', () => {
    const { directory, account } = createRecordingManager()
    const defaultDirectory = join(directory, 'pending-recipes')
    const customDirectory = mkdtempSync(join(tmpdir(), 'autologin-recording-move-'))
    directories.push(customDirectory)
    mkdirSync(defaultDirectory, { recursive: true })
    const source = join(defaultDirectory, 'draft-to-move.json')
    writeFileSync(
      source,
      JSON.stringify({
        accountId: account.id,
        siteId: account.siteId,
        recipeId: 'draft-to-move',
        name: '迁移中的副本',
        recipe: {
          version: 1,
          startUrl: 'https://recording.example/login',
          allowedOrigins: ['https://recording.example'],
          steps: [],
          createdAt: NOW,
          updatedAt: NOW
        },
        createdAt: NOW
      }),
      'utf8'
    )

    expect(migratePendingRecipeFiles(defaultDirectory, customDirectory)).toBe(1)
    expect(existsSync(join(customDirectory, 'draft-to-move.json'))).toBe(true)
    expect(existsSync(source)).toBe(false)
  })

  it('merges a pending recording into the vault and removes the fallback file', async () => {
    const { directory, account, vault } = createRecordingManager()
    const pendingDirectory = join(directory, 'pending-recipes')
    const pendingFile = join(pendingDirectory, 'recipe-pending.json')
    mkdirSync(pendingDirectory, { recursive: true })
    writeFileSync(
      pendingFile,
      JSON.stringify({
        accountId: account.id,
        siteId: account.siteId,
        recipeId: 'recipe-pending',
        name: '崩溃前保存的流程',
        recipe: {
          version: 1,
          startUrl: 'https://recording.example/login',
          allowedOrigins: ['https://recording.example'],
          steps: [
            {
              id: 'pending-step',
              type: 'fillUsername',
              selector: { candidates: ['#username'] }
            }
          ],
          createdAt: NOW,
          updatedAt: NOW
        },
        createdAt: NOW
      }),
      'utf8'
    )

    const merged = await mergePendingRecipes(
      directory,
      vault as unknown as VaultManager
    )

    expect(merged).toBe(1)
    expect(account.recipes).toEqual([
      expect.objectContaining({
        id: 'recipe-pending',
        name: '崩溃前保存的流程'
      })
    ])
    expect(account.activeRecipeId).toBe('recipe-pending')
    expect(vault.saveAsync).toHaveBeenCalledWith({ tabIds: ['local'] })
    expect(existsSync(pendingFile)).toBe(false)
  })

  it('merges pending files from a configured directory', async () => {
    const { directory, account, vault } = createRecordingManager()
    const customDirectory = mkdtempSync(join(tmpdir(), 'autologin-recording-merge-'))
    directories.push(customDirectory)
    const pendingFile = join(customDirectory, 'recipe-custom.json')
    writeFileSync(
      pendingFile,
      JSON.stringify({
        accountId: account.id,
        siteId: account.siteId,
        recipeId: 'recipe-custom',
        name: '自定义目录副本',
        recipe: {
          version: 1,
          startUrl: 'https://recording.example/login',
          allowedOrigins: ['https://recording.example'],
          steps: [],
          createdAt: NOW,
          updatedAt: NOW
        },
        createdAt: NOW
      }),
      'utf8'
    )

    const merged = await mergePendingRecipes(
      directory,
      vault as unknown as VaultManager,
      customDirectory
    )

    expect(merged).toBe(1)
    expect(account.recipes?.[0]?.id).toBe('recipe-custom')
    expect(existsSync(pendingFile)).toBe(false)
  })

  it('pauses, resumes and undoes captured steps', async () => {
    const { manager } = createRecordingManager()

    expect((await manager.pauseRecording()).recordingPaused).toBe(true)
    expect((await manager.resumeRecording()).recordingPaused).toBe(false)
    expect((await manager.undoRecordingStep()).recordingStepCount).toBe(0)
  })

  it('updates pause state immediately when the browser command does not respond', async () => {
    const { manager } = createRecordingManager()
    const never = new Promise<never>(() => undefined)
    Object.assign(manager, {
      browser: {
        runAgentCommand: vi.fn(() => never)
      }
    })
    vi.useFakeTimers()

    await expect(manager.pauseRecording()).resolves.toMatchObject({
      recordingPaused: true
    })
    await expect(manager.resumeRecording()).resolves.toMatchObject({
      recordingPaused: false
    })

    await vi.advanceTimersByTimeAsync(1_000)
  })

  it('updates undo state immediately when the browser command does not respond', async () => {
    const { manager } = createRecordingManager()
    const never = new Promise<never>(() => undefined)
    Object.assign(manager, {
      browser: {
        runAgentCommand: vi.fn(() => never)
      }
    })
    vi.useFakeTimers()

    await expect(manager.undoRecordingStep()).resolves.toMatchObject({
      recordingStepCount: 0
    })

    await vi.advanceTimersByTimeAsync(1_000)
  })
})

it('distinguishes exact recorded paths and legacy segment prefixes', () => {
  const root = 'https://example.test/'
  expect(matchesSuccessPath(root + 'login', root)).toBe(false)
  expect(matchesSuccessPath(root + 'homepage', root + 'home')).toBe(false)
  expect(matchesSuccessPath(root + 'home/a', root + 'home', true)).toBe(false)
  expect(matchesSuccessPath(root + 'home/a', root + 'home')).toBe(true)
  expect(matchesSuccessPath(root + 'home?a=1', root + 'home', true)).toBe(true)
  expect(matchesSuccessPath('https://other.test/home', root + 'home')).toBe(false)
})
