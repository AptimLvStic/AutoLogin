import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { LoaderCircle, LockKeyhole, Minus, Square, X } from 'lucide-react'
import type {
  AccountLoginStatus,
  AccountWithSite,
  AppSettings,
  AppUpdateState,
  LoginBatchState,
  LoginViewState,
  Site,
  VaultStatus
} from '@shared/types'
import {
  DEFAULT_APP_SETTINGS,
  interfaceScaleToZoom,
  resolveThemeColors
} from '@shared/theme'
import logoUrl from './assets/app-logo.png'
import { UnlockScreen } from './components/AuthScreens'
import { BrandMark } from './components/Brand'
import { ConfirmDialog } from './components/Modal'
import { Toast, type Notify, type ToastKind, type ToastState } from './components/Toast'
import { TooltipLayer } from './components/TooltipLayer'
import { UpdateDialog } from './components/UpdateDialog'
import { I18nProvider, translate } from './i18n'

// PERF-09：账号库与录制浮层拆成异步 chunk，首屏（启动 / 解锁）只加载壳层。
// 保险库解锁后才会挂载 LibraryScreen，因此这里按需加载不会拖慢解锁交互。
const LibraryScreen = lazy(() =>
  import('./components/LibraryScreen').then((module) => ({ default: module.LibraryScreen }))
)
const RecordingHud = lazy(() =>
  import('./components/RecordingHud').then((module) => ({ default: module.RecordingHud }))
)

type AuthState = 'boot' | 'setup' | 'unlock' | 'ready'

// 悬浮球常驻：只要设置里开着它就一直待在屏幕上，站点识别交给浮条自己轮询。

const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_APP_SETTINGS
}

function runWindowAction(action: 'minimize' | 'toggle-maximize' | 'close'): void {
  if (!isTauri()) return
  void invoke('window_action', { action })
}

function isVisibleElement(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element)
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    element.getClientRects().length > 0
  )
}

function activeSearchInput(): HTMLInputElement | null {
  const modalLayers = Array.from(
    document.querySelectorAll<HTMLElement>('.modal-layer')
  ).filter(isVisibleElement)
  const scope: ParentNode = modalLayers.at(-1) ?? document
  const candidates = Array.from(
    scope.querySelectorAll<HTMLInputElement>('input[data-app-search]')
  )
    .map((input, index) => ({ input, index }))
    .filter(
      ({ input }) =>
        !input.disabled &&
        !input.readOnly &&
        isVisibleElement(input)
    )
    .sort((left, right) => {
      const leftPriority = Number(left.input.dataset.appSearchPriority ?? 0)
      const rightPriority = Number(right.input.dataset.appSearchPriority ?? 0)
      return rightPriority - leftPriority || right.index - left.index
    })

  return candidates[0]?.input ?? null
}

export default function App(): React.JSX.Element {
  const recordingHudWindow =
    isTauri() &&
    (getCurrentWebviewWindow().label === 'recording-hud' ||
      new URLSearchParams(window.location.search).has('recordingHud'))
  if (recordingHudWindow) {
    return (
      <Suspense fallback={null}>
        <RecordingHud />
      </Suspense>
    )
  }

  const [authState, setAuthState] = useState<AuthState>('boot')
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null)
  const [accounts, setAccounts] = useState<AccountWithSite[]>([])
  const [sites, setSites] = useState<Site[]>([])
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [appVersion, setAppVersion] = useState('0.9.10')
  const [loginState, setLoginState] = useState<LoginViewState | null>(null)
  const [recordingFinishRequest, setRecordingFinishRequest] = useState(0)
  const [batchState, setBatchState] = useState<LoginBatchState | null>(null)
  const [accountStatuses, setAccountStatuses] = useState<AccountLoginStatus[]>([])
  const [updateState, setUpdateState] = useState<AppUpdateState | null>(null)
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    window.matchMedia('(prefers-color-scheme: dark)').matches
  )
  const [dismissedUpdateVersion, setDismissedUpdateVersion] = useState<string | null>(null)
  const [toast, setToast] = useState<ToastState | null>(null)
  const [resetOpen, setResetOpen] = useState(false)
  const [resetBusy, setResetBusy] = useState(false)
  const toastTimer = useRef<number | null>(null)
  // 悬浮球当前是不是已经显示在桌面上，避免重复调用显示/隐藏。
  // 初值用 null：挂载后第一次一定要真的调一次，把上一次运行留下的窗口状态纠正过来。
  const hudShownRef = useRef<boolean | null>(null)
  const tr = (zhCN: string, en: string, zhTW: string): string =>
    translate(settings.language, zhCN, en, zhTW)

  const notify = useCallback<Notify>((kind, message, actions) => {
    if (toastTimer.current) {
      window.clearTimeout(toastTimer.current)
    }
    setToast({ id: Date.now(), kind, message, actions })
    toastTimer.current = window.setTimeout(
      () => setToast(null),
      actions && actions.length > 0 ? 9000 : 4200
    )
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current)
    }
  }, [])

  // 主窗口关掉了原生拖放拦截（dragDropEnabled: false），页面才收得到文件拖放；
  // 但浏览器默认会把落在空白处的文件当成导航，这里统一挡掉，具体区域再自己处理。
  useEffect(() => {
    const blockFileDrop = (event: DragEvent): void => {
      if (event.dataTransfer?.types.includes('Files')) event.preventDefault()
    }
    window.addEventListener('dragover', blockFileDrop)
    window.addEventListener('drop', blockFileDrop)
    return () => {
      window.removeEventListener('dragover', blockFileDrop)
      window.removeEventListener('drop', blockFileDrop)
    }
  }, [])

  useEffect(() => {
    // 生产包不注册 F12：release 构建里 open_devtools 命令本身不存在，
    // 监听保留只会暴露开发期入口，随 DEV 常量一起被 tree-shake 掉。
    if (!import.meta.env.DEV || !isTauri()) return
    const openDevTools = (event: KeyboardEvent): void => {
      if (event.key !== 'F12') return
      event.preventDefault()
      void invoke('open_devtools')
    }
    window.addEventListener('keydown', openDevTools)
    return () => window.removeEventListener('keydown', openDevTools)
  }, [])

  useEffect(() => {
    const suppressNativeContextMenu = (event: MouseEvent): void => {
      event.preventDefault()
    }
    document.addEventListener('contextmenu', suppressNativeContextMenu)
    return () =>
      document.removeEventListener('contextmenu', suppressNativeContextMenu)
  }, [])

  useEffect(() => {
    const focusSearch = (event: KeyboardEvent): void => {
      if (
        !(event.ctrlKey || event.metaKey) ||
        event.altKey ||
        event.key.toLowerCase() !== 'f'
      ) {
        return
      }
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation()
      const input = activeSearchInput()
      if (!input) return
      input.focus({ preventScroll: false })
      input.select()
    }
    document.addEventListener('keydown', focusSearch, true)
    return () => document.removeEventListener('keydown', focusSearch, true)
  }, [])

  const loadData = useCallback(async (): Promise<void> => {
    const [nextAccounts, nextSites, nextSettings] = await Promise.all([
      window.autologin.accounts.list(),
      window.autologin.sites.list(),
      window.autologin.settings.get()
    ])
    setAccounts(nextAccounts)
    setSites(nextSites)
    setSettings(nextSettings)
  }, [])

  const refreshVaultStatus = useCallback(async (): Promise<void> => {
    const status = await window.autologin.vault.status()
    setVaultStatus(status)
    setSettings((current) => ({ ...current, autoLockMinutes: status.autoLockMinutes }))
  }, [])

  // 软件本身不再有全局主密码：首次启动直接建立明文外壳并进入主界面，
  // 每个数据库的密码只在新建 / 解锁 / 修改时输入。
  const bootstrap = useCallback(async (): Promise<void> => {
    const [status, version] = await Promise.all([
      window.autologin.vault.status(),
      window.autologin.app.getVersion()
    ])
    setAppVersion(version)
    setSettings((current) => ({ ...current, autoLockMinutes: status.autoLockMinutes }))
    const next = status.initialized ? status : await window.autologin.vault.create()
    setVaultStatus(next)
    if (next.legacyPasswordRequired) {
      setAuthState('unlock')
      return
    }
    await loadData()
    setBatchState(await window.autologin.login.getBatchState())
    setAccountStatuses(await window.autologin.login.getAccountStatuses())
    setAuthState('ready')
  }, [loadData])

  useEffect(() => {
    let cancelled = false
    void bootstrap().catch((error: unknown) => {
      if (cancelled) return
      setAuthState('boot')
      notify(
        'error',
        error instanceof Error && error.message
          ? error.message
          : translate('zh-CN', '无法打开本地数据', 'Could not open local data', '無法開啟本機資料')
      )
    })

    const unsubscribeLocked = window.autologin.events.onVaultLocked(() => {
      if (!cancelled) {
        setLoginState(null)
        setBatchState(null)
        setAccountStatuses([])
        // 自动锁定同样只影响需要密码的数据库；书签明文库的数据要留在界面上。
        void loadData().catch(() => undefined)
        void refreshVaultStatus().catch(() => undefined)
      }
    })
    const unsubscribeBatch = window.autologin.events.onLoginBatchState((state) => {
      if (!cancelled) {
        setBatchState(state)
      }
    })
    const unsubscribeStatuses = window.autologin.events.onAccountLoginStatuses((statuses) => {
      if (!cancelled) {
        setAccountStatuses(statuses)
      }
    })
    return () => {
      cancelled = true
      unsubscribeLocked()
      unsubscribeBatch()
      unsubscribeStatuses()
    }
  }, [bootstrap, loadData, notify, refreshVaultStatus])

  useEffect(() => {
    let cancelled = false
    void window.autologin.login.getState().then((state) => {
      if (!cancelled) setLoginState(state)
    }).catch(() => undefined)
    const unsubscribe = window.autologin.events.onLoginState((state) => {
      if (!cancelled) setLoginState(state)
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  // 悬浮球是常驻的：只要设置里开着，软件一启动它就出现在桌面上。
  // 浏览器没打开、或者当前网页认不出站点时它照样留着，只是回到空态；
  // 站点识别由浮条自己每 1.5 秒轮询地址栏完成（见 RecordingHud）。
  useEffect(() => {
    if (!isTauri() || authState !== 'ready') return
    const visible = settings.hudEnabled
    if (visible === hudShownRef.current) return
    hudShownRef.current = visible
    void invoke('set_recording_hud_visible', { visible, focusMain: false }).catch(() => {
      if (visible) {
        notify(
          'error',
          tr(
            '无法显示悬浮球，请保持当前窗口并切换到浏览器完成操作',
            'Could not show the floating badge. Keep this window open and switch to the browser.',
            '無法顯示懸浮球，請保持目前視窗並切換到瀏覽器完成操作'
          )
        )
      }
    })
  }, [authState, settings.hudEnabled])

  // 悬浮球自己也能改设置：右键「隐藏悬浮球」会写 hudEnabled=false 并发这条事件。
  // 这里跟着重读一次，免得设置页还显示开关是打开的。
  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    const unlisten = listen('autologin://settings-changed', () => {
      void window.autologin.settings
        .get()
        .then((next) => {
          if (!disposed) setSettings(next)
        })
        .catch(() => undefined)
    })
    return () => {
      disposed = true
      void unlisten.then((dispose) => dispose()).catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<{ action?: string }>('autologin://recording-shortcut', (event) => {
      if (disposed) return
      if (event.payload.action === 'finish-recording') {
        void invoke('window_action', { action: 'focus' })
        setRecordingFinishRequest((value) => value + 1)
        return
      }
      const accountId = loginState?.accountId
      if (!accountId || !(loginState?.recording || loginState?.active)) return
      if (event.payload.action === 'copy-username') {
        void window.autologin.accounts.copyUsername(accountId)
      } else if (event.payload.action === 'copy-password') {
        void window.autologin.accounts.copy(accountId)
      } else if (event.payload.action === 'copy-otp') {
        void window.autologin.accounts
          .getOtp(accountId)
          .then((code) => window.autologin.clipboard.writeSecret(code.code))
          .catch(() => undefined)
      }
    }).then((dispose) => {
      if (disposed) dispose()
      else unlisten = dispose
    })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [loginState?.accountId, loginState?.recording])

  useEffect(() => {
    let cancelled = false
    const applyUpdateState = (state: AppUpdateState): void => {
      if (cancelled) return
      if (state.phase === 'checking') {
        setDismissedUpdateVersion(null)
      }
      setUpdateState(state)
    }

    void window.autologin.app
      .getUpdateState()
      .then(applyUpdateState)
      .catch(() => undefined)
    const unsubscribe = window.autologin.events.onUpdateState(applyUpdateState)
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current) {
        window.clearTimeout(toastTimer.current)
      }
    }
  }, [])

  useEffect(() => {
    const interfaceScale = interfaceScaleToZoom(settings.interfaceScale)
    document.documentElement.style.setProperty(
      '--interface-scale',
      String(interfaceScale)
    )
    if (isTauri()) {
      void getCurrentWebview().setZoom(interfaceScale).catch(() => undefined)
    }
  }, [settings.interfaceScale])

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const updateSystemTheme = (event: MediaQueryListEvent): void => {
      setSystemPrefersDark(event.matches)
    }
    setSystemPrefersDark(media.matches)
    media.addEventListener('change', updateSystemTheme)
    return () => media.removeEventListener('change', updateSystemTheme)
  }, [])

  useEffect(() => {
    const effectiveColorMode =
      settings.colorMode === 'system'
        ? systemPrefersDark
          ? 'dark'
          : 'light'
        : settings.colorMode
    const colors = resolveThemeColors(effectiveColorMode)
    const root = document.documentElement.style
    root.setProperty('--font-scale', String(settings.fontSizeScale / 100))
    const isDark = effectiveColorMode === 'dark'
    const sidebarBackground = isDark ? '#1A1C21' : '#F7F8FA'
    const cardBackground = isDark ? '#202329' : '#FFFFFF'
    const workspaceBackground = isDark ? '#151619' : '#F5F6F8'
    root.setProperty('--canvas', colors.background)
    root.setProperty('--surface', colors.surface)
    root.setProperty('--sidebar-bg', sidebarBackground)
    root.setProperty('--workspace-bg', workspaceBackground)
    root.setProperty('--card', cardBackground)
    root.setProperty('--ink', isDark ? '#F2F3F5' : '#17191C')
    root.setProperty('--accent', colors.accent)
    root.setProperty('--canvas-deep', `color-mix(in srgb, ${colors.background} 88%, ${colors.text})`)
    root.setProperty('--surface-raised', cardBackground)
    root.setProperty('--ink-soft', isDark ? '#D7DAE0' : '#30343A')
    root.setProperty('--muted', isDark ? '#A4A9B3' : '#5F6672')
    root.setProperty('--muted-light', isDark ? '#8B919B' : '#5A616D')
    root.setProperty('--line', isDark ? 'rgba(255, 255, 255, 0.09)' : '#E5E7EB')
    root.setProperty(
      '--line-strong',
      isDark ? 'rgba(255, 255, 255, 0.2)' : '#8C94A1'
    )
    root.setProperty('--card-border', isDark ? 'rgba(255, 255, 255, 0.09)' : '#E8EAED')
    root.setProperty(
      '--card-shadow',
      isDark
        ? '0 1px 2px rgba(0, 0, 0, 0.32)'
        : '0 1px 2px rgba(31, 35, 40, 0.04), 0 8px 24px rgba(31, 35, 40, 0.035)'
    )
    root.setProperty('--content-divider', isDark ? 'rgba(255, 255, 255, 0.08)' : '#E9EBEF')
    root.setProperty('--accent-strong', `color-mix(in srgb, ${colors.accent} 82%, ${effectiveColorMode === 'dark' ? 'white' : 'black'})`)
    root.setProperty(
      '--accent-soft',
      `color-mix(in srgb, #5C6BFF 12%, ${colors.surface})`
    )
    root.setProperty(
      '--accent-pale',
      `color-mix(in srgb, #5C6BFF 7%, ${colors.surface})`
    )
    root.setProperty('--accent-contrast', isDark ? '#15161A' : '#FFFFFF')
    root.setProperty('--ink-panel', isDark ? '#242631' : '#25273E')
    root.setProperty('--ink-panel-deep', isDark ? '#181920' : '#191A2A')
    root.setProperty('--cream', '#F5F5FC')
    root.setProperty('--focus-ring', `color-mix(in srgb, ${colors.accent} 72%, transparent)`)
    // 语义色三件套（fg / bg / border）：不跟随主题预设，亮/暗各一套，文字对底色 ≥4.5:1。
    // 暗色值是单独挑的，不用「加白混合」派生——红色混白会发脏。
    type SemanticTriplet = [fg: string, bg: string, border: string, strong: string]
    const semantic: Record<'danger' | 'success' | 'warning' | 'accent' | 'neutral', SemanticTriplet> = isDark
      ? {
          danger: ['#FF9A8B', 'rgba(255, 154, 139, 0.14)', 'rgba(255, 154, 139, 0.32)', '#FFB6AC'],
          success: ['#6FD3A2', 'rgba(111, 211, 162, 0.14)', 'rgba(111, 211, 162, 0.32)', '#97E4BE'],
          warning: ['#F0B860', 'rgba(240, 184, 96, 0.16)', 'rgba(240, 184, 96, 0.34)', '#F7CE8C'],
          accent: ['#8D98FF', 'rgba(141, 152, 255, 0.16)', 'rgba(141, 152, 255, 0.34)', '#AAB3FF'],
          neutral: ['#A4A9B3', '#22252C', 'rgba(255, 255, 255, 0.09)', '#BEC2CB']
        }
      : {
          danger: ['#BE3A2B', '#FBE8E6', '#E6ADA6', '#8E2A1F'],
          success: ['#1E7A50', '#E7F5EC', '#A3CBB7', '#155E3D'],
          warning: ['#A86400', '#FFFDEA', '#E1C99A', '#7E4B00'],
          accent: ['#4A55E0', '#EEF0FF', '#B6BBF4', '#3A42B8'],
          neutral: ['#5F6672', '#F1F2F6', '#E5E7EB', '#3B414B']
        }
    const setSemantic = (name: string, [fg, bg, border, strong]: SemanticTriplet): void => {
      root.setProperty(`--${name}-fg`, fg)
      root.setProperty(`--${name}-bg`, bg)
      root.setProperty(`--${name}-border`, border)
      root.setProperty(`--${name}-strong`, strong)
      root.setProperty(`--${name}`, fg)
    }
    setSemantic('danger', semantic.danger)
    setSemantic('success', semantic.success)
    setSemantic('warning', semantic.warning)
    root.setProperty('--danger-soft', semantic.danger[1])
    root.setProperty('--success-soft', semantic.success[1])
    root.setProperty('--warning-soft', semantic.warning[1])
    root.setProperty('--neutral-soft', semantic.neutral[1])
    root.setProperty('--neutral-soft-bg', semantic.neutral[1])
    root.setProperty('--neutral-soft-fg', semantic.neutral[0])
    root.setProperty('--neutral-soft-border', semantic.neutral[2])
    // accent 使用默认主题色，同样补齐 fg / bg / border 三件套
    root.setProperty('--accent-fg', colors.accent)
    root.setProperty('--accent-bg', isDark ? semantic.accent[1] : `color-mix(in srgb, ${colors.accent} 12%, ${colors.surface})`)
    root.setProperty('--accent-border', isDark ? semantic.accent[2] : `color-mix(in srgb, ${colors.accent} 32%, ${colors.surface})`)
    root.setProperty('--accent-soft-fg', semantic.accent[0])
    root.setProperty('--accent-soft-bg', isDark ? semantic.accent[1] : `color-mix(in srgb, ${colors.accent} 12%, ${colors.surface})`)
    root.setProperty('--accent-soft-border', isDark ? semantic.accent[2] : `color-mix(in srgb, ${colors.accent} 32%, ${colors.surface})`)
    document.documentElement.dataset.colorMode = effectiveColorMode
    document.documentElement.style.colorScheme = effectiveColorMode
    document.documentElement.lang = settings.language
    void window.autologin.windowControls
      .updateTheme({
        backgroundColor: sidebarBackground,
        symbolColor: isDark ? '#F2F3F5' : '#1F2328',
        height: 40
      })
      .catch(() => undefined)
  }, [
    settings.colorMode,
    settings.fontSizeScale,
    settings.language,
    systemPrefersDark
  ])

  useEffect(() => {
    let lastReport = 0
    const reportActivity = (): void => {
      const now = Date.now()
      if (now - lastReport < 15_000) {
        return
      }
      lastReport = now
      window.autologin.app.reportActivity()
    }
    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'wheel',
      'touchstart'
    ]
    for (const eventName of events) {
      window.addEventListener(eventName, reportActivity, { passive: true })
    }
    return () => {
      for (const eventName of events) {
        window.removeEventListener(eventName, reportActivity)
      }
    }
  }, [])

  async function recreateVault(): Promise<void> {
    const status = await window.autologin.vault.create()
    setVaultStatus(status)
    setSettings((current) => ({ ...current, autoLockMinutes: status.autoLockMinutes }))
    await loadData()
    setBatchState(await window.autologin.login.getBatchState())
    setAccountStatuses(await window.autologin.login.getAccountStatuses())
    setAuthState('ready')
  }

  // 旧版单一主密码保险库 → 每库独立密码。迁移时输入一次旧主密码，迁移后所有库直接打开。
  async function unlockVault(password: string): Promise<void> {
    const status = await window.autologin.vault.unlock(password)
    setVaultStatus(status)
    setSettings((current) => ({ ...current, autoLockMinutes: status.autoLockMinutes }))
    await loadData()
    setBatchState(await window.autologin.login.getBatchState())
    setAccountStatuses(await window.autologin.login.getAccountStatuses())
    setAuthState('ready')
    notify(
      'success',
      translate(
        settings.language,
        '旧版保险库已迁移：现在每个数据库使用自己的密码',
        'Legacy vault migrated. Each database now uses its own password.',
        '舊版保險庫已遷移：現在每個資料庫使用自己的密碼'
      )
    )
  }

  async function lockVault(): Promise<void> {
    const status = await window.autologin.vault.lock()
    setVaultStatus(status)
    setLoginState(null)
    setBatchState(null)
    // 锁定只关掉需要密码的数据库；书签库是明文库，重新读一次数据让它们继续可见。
    await loadData()
  }

  async function unlockTabPassword(tabId: string, password: string): Promise<void> {
    try {
      const status = await window.autologin.vault.unlockTab({ tabId, password })
      setVaultStatus(status)
      await loadData()
    } catch (error) {
      // 主进程会把命令名和耗时拼进错误信息，这里只把用户能看懂的那半句交给界面。
      const raw = error instanceof Error ? error.message : ''
      const cleaned = raw.replace(/^[^：]{0,40}失败（耗时[^）]*）：/, '')
      if (cleaned.includes('密码不正确')) {
        throw new Error(
          translate(
            settings.language,
            '数据库密码不正确，或数据库文件已损坏',
            'Incorrect database password, or the database file is damaged.',
            '資料庫密碼不正確，或資料庫檔案已損壞'
          )
        )
      }
      throw new Error(cleaned || raw)
    }
  }

  async function lockTab(tabId: string): Promise<void> {
    const status = await window.autologin.vault.lockTab(tabId)
    setVaultStatus(status)
    await loadData()
    notify(
      'success',
      translate(settings.language, '数据库已锁定', 'Database locked.', '資料庫已鎖定')
    )
  }

  async function resetVault(): Promise<void> {
    setResetBusy(true)
    try {
      await window.autologin.app.clearAllData()
      setAccounts([])
      setSites([])
      setLoginState(null)
      setBatchState(null)
      setResetOpen(false)
      // 清除后立刻重建一个空外壳，直接回到主界面的「没有打开的数据库」空态。
      await recreateVault()
      notify(
        'success',
        translate(
          settings.language,
          '本地数据已清除，可以重新创建数据库',
          'Local data cleared. You can create a new database.',
          '本機資料已清除，可以重新建立資料庫'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(settings.language, '清除数据失败', 'Failed to clear data', '清除資料失敗')
      )
    } finally {
      setResetBusy(false)
    }
  }

  async function openRecording(account: AccountWithSite): Promise<boolean> {
    try {
      const state = await window.autologin.login.start({
        accountId: account.id,
        mode: 'record'
      })
      setLoginState(state)
      notify(
        'info',
        translate(
          settings.language,
          '录制已开始，浏览器已切换到前台',
          'Recording started. The browser is now in the foreground.',
          '錄製已開始，瀏覽器已切換到前景'
        )
      )
      return true
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(settings.language, '无法开始录制', 'Could not start recording', '無法開始錄製')
      )
      return false
    }
  }

  async function startBatch(accountIds: string[]): Promise<boolean> {
    try {
      const next = await window.autologin.login.startBatch(accountIds)
      setBatchState(next)
      notify(
        'info',
        translate(
          settings.language,
          `正在按所选登录方式打开 ${next.total} 个账号`,
          `Opening ${next.total} account${next.total === 1 ? '' : 's'} with the selected login method`,
          `正在依所選登入方式開啟 ${next.total} 個帳號`
        )
      )
      return true
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(settings.language, '批量打开失败', 'Batch open failed', '批次開啟失敗')
      )
      return false
    }
  }

  async function retryAccountLogin(accountId: string): Promise<void> {
    try {
      const next = await window.autologin.login.retryAccount(accountId)
      setBatchState(next)
      setAccountStatuses(await window.autologin.login.getAccountStatuses())
      notify(
        'info',
        translate(
          settings.language,
          '已重新开始该账号的自动登录',
          'Restarted the automatic login for this account',
          '已重新開始該帳號的自動登入'
        )
      )
    } catch (error) {
      setAccountStatuses(await window.autologin.login.getAccountStatuses().catch(() => []))
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(
              settings.language,
              '重试失败',
              'Could not retry the login',
              '重試失敗'
            )
      )
    }
  }

  async function clearAccountManualHold(accountId: string): Promise<void> {
    try {
      setAccountStatuses(await window.autologin.login.clearManualHold(accountId))
      notify(
        'success',
        translate(
          settings.language,
          '已恢复该账号的自动登录（失败次数保留，登录成功后清零）',
          'Automatic login restored for this account (failure streak kept until the next success)',
          '已恢復該帳號的自動登入（失敗次數保留，登入成功後歸零）'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(
              settings.language,
              '恢复失败',
              'Could not restore the account',
              '恢復失敗'
            )
      )
    }
  }

  async function downloadUpdate(): Promise<void> {
    try {
      setUpdateState(await window.autologin.app.downloadUpdate())
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(settings.language, '更新下载失败', 'Could not download the update', '更新下載失敗')
      )
    }
  }

  async function cancelUpdate(): Promise<void> {
    try {
      setUpdateState(await window.autologin.app.cancelUpdate())
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(settings.language, '无法取消更新下载', 'Could not cancel the update download', '無法取消更新下載')
      )
    }
  }

  async function installUpdate(): Promise<void> {
    try {
      await window.autologin.app.installUpdate()
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(settings.language, '无法安装更新', 'Could not install the update', '無法安裝更新')
      )
    }
  }

  async function retryUpdate(): Promise<void> {
    try {
      await window.autologin.app.checkForUpdates()
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(settings.language, '检查更新失败', 'Could not check for updates', '檢查更新失敗')
      )
    }
  }

  const updateDialogVisible =
    authState === 'ready' &&
    Boolean(updateState) &&
    dismissedUpdateVersion !== (updateState?.latestVersion ?? updateState?.phase ?? '') &&
    (updateState?.phase === 'available' ||
      updateState?.phase === 'downloading' ||
      updateState?.phase === 'downloaded' ||
      (updateState?.phase === 'error' && updateState.interactive))

  return (
    <I18nProvider language={settings.language}>
    <>
      <div
        className="window-titlebar"
        data-tauri-drag-region
        onDoubleClick={() => runWindowAction('toggle-maximize')}
      >
        <img className="window-titlebar__logo" src={logoUrl} alt="" data-tauri-drag-region />
        <span data-tauri-drag-region>AutoLogin</span>
        {isTauri() && (
          <div className="window-titlebar__controls">
            <button
              type="button"
              aria-label="最小化"
              onClick={() => runWindowAction('minimize')}
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              aria-label="最大化或还原"
              onClick={() => runWindowAction('toggle-maximize')}
            >
              <Square size={12} />
            </button>
            <button
              type="button"
              className="window-titlebar__close"
              aria-label="关闭"
              onClick={() => runWindowAction('close')}
            >
              <X size={14} />
            </button>
          </div>
        )}
      </div>
      {authState === 'boot' && (
        <main className="boot-screen">
          <BrandMark />
          <div className="boot-screen__loader">
            <LoaderCircle size={20} className="spin" />
            <span>{tr('正在准备本地保险库', 'Preparing your local vault', '正在準備本機保險庫')}</span>
          </div>
        </main>
      )}

      {authState === 'unlock' && (
        <>
          <UnlockScreen onUnlock={unlockVault} onForgot={() => setResetOpen(true)} />
          {resetOpen && (
            <ConfirmDialog
              title="无法找回主密码"
              description="主密码不会以任何形式保存在可恢复的位置。继续将永久删除本机保险库、账号密码和网站会话。"
              confirmLabel="清除并重新开始"
              danger
              busy={resetBusy}
              onConfirm={() => void resetVault()}
              onClose={() => setResetOpen(false)}
            />
          )}
        </>
      )}

      {authState === 'ready' && (
        <Suspense
          fallback={
            <main className="boot-screen">
              <BrandMark />
              <div className="boot-screen__loader">
                <LoaderCircle size={20} className="spin" />
                <span>
                  {tr('正在载入账号库', 'Loading your library', '正在載入帳號庫')}
                </span>
              </div>
            </main>
          }
        >
          <LibraryScreen
            accounts={accounts}
            sites={sites}
            settings={settings}
            appVersion={appVersion}
            updateState={updateState}
            batchState={batchState}
            accountStatuses={accountStatuses}
            onRetryAccountLogin={retryAccountLogin}
            onClearAccountManualHold={clearAccountManualHold}
            loginState={loginState}
            recordingFinishRequest={recordingFinishRequest}
            onRecordingFinishHandled={() => setRecordingFinishRequest(0)}
            onRefresh={loadData}
            onLock={lockVault}
            vaultTabs={vaultStatus?.tabs ?? []}
            onUnlockTab={unlockTabPassword}
            onLockTab={lockTab}
            onVaultStatusChange={refreshVaultStatus}
            onStartBatch={startBatch}
            onRecord={openRecording}
            onDownloadUpdate={downloadUpdate}
            onCancelUpdate={cancelUpdate}
            onInstallUpdate={installUpdate}
            onCleared={() => {
              setAccounts([])
              setSites([])
              void recreateVault().catch((error: unknown) => {
                notify(
                  'error',
                  error instanceof Error && error.message
                    ? error.message
                    : translate('zh-CN', '重新建立数据库失败', 'Could not recreate the vault', '重新建立資料庫失敗')
                )
              })
            }}
            notify={notify}
          />
        </Suspense>
      )}

      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}

      {updateDialogVisible && updateState && (
        <UpdateDialog
          state={updateState}
          onLater={() =>
            setDismissedUpdateVersion(updateState.latestVersion ?? updateState.phase)
          }
          onDownload={() => void downloadUpdate()}
          onCancel={cancelUpdate}
          onInstall={() => void installUpdate()}
          onRetry={() => void retryUpdate()}
        />
      )}

      {authState === 'boot' && (
        <div className="boot-screen__footnote">
          <LockKeyhole size={13} />
          Local-first · No telemetry
        </div>
      )}

      <TooltipLayer />
    </>
    </I18nProvider>
  )
}
