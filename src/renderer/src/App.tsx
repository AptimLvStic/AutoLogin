import { focusActiveSearch } from './app-search'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { LockKeyhole } from 'lucide-react'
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
  interfaceScaleToZoom
} from '@shared/theme'
import { BrandMark } from './components/Brand'
import { Toast, type Notify, type ToastKind, type ToastState } from './components/Toast'
import { SmsRelayNotification, useSmsRelayInbox } from './components/SmsRelayInbox'
import { TooltipLayer } from './components/TooltipLayer'
import { UpdateDialog } from './components/UpdateDialog'
import { I18nProvider, translate } from './i18n'
import { LoginStatusWindow } from './components/LoginStatusWindow'
import { LoadingSpinner } from './components/LoadingSpinner'
import { WindowTitlebar, type WindowAction } from './components/WindowTitlebar'
import { reportUiNonFatal } from './report-ui-nonfatal'
import { createActivityReporter } from '@shared/activity-reporter'
import { HUD_SHORTCUT_ACTIONS, type HudShortcutField } from '@shared/shortcuts'

// PERF-09：账号库与录制浮层拆成异步 chunk，首屏（启动 / 解锁）只加载壳层。
// 保险库解锁后才会挂载 LibraryScreen，因此这里按需加载不会拖慢解锁交互。
const LibraryScreen = lazy(() =>
  import('./components/LibraryScreen').then((module) => ({ default: module.LibraryScreen }))
)
const RecordingHud = lazy(() =>
  import('./components/RecordingHud').then((module) => ({ default: module.RecordingHud }))
)

type AuthState = 'boot' | 'ready'

// 悬浮球常驻：只要设置里开着它就一直待在屏幕上，站点识别交给浮条自己轮询。

const DEFAULT_SETTINGS: AppSettings = {
  ...DEFAULT_APP_SETTINGS
}

function runWindowAction(action: WindowAction): void {
  if (!isTauri()) return
  if (action === 'resize-east' || action === 'resize-west') {
    void getCurrentWebviewWindow()
      .startResizeDragging(action === 'resize-east' ? 'East' : 'West')
      .catch((error) => console.error('无法调整窗口大小', error))
    return
  }
  void invoke('window_action', { action })
}

export default function App(): React.JSX.Element {
  if (isTauri() && getCurrentWebviewWindow().label === 'login-status') return <LoginStatusWindow />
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

  const dataEpoch = useRef(0)
  const [loadFailure, setLoadFailure] = useState('')
  const [retry, setRetry] = useState(0)
  const [authState, setAuthState] = useState<AuthState>('boot')
  const [vaultStatus, setVaultStatus] = useState<VaultStatus | null>(null)
  const [accounts, setAccounts] = useState<AccountWithSite[]>([])
  const [sites, setSites] = useState<Site[]>([])
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const languageRef = useRef(settings.language)
  languageRef.current = settings.language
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
  const smsInbox = useSmsRelayInbox(isTauri())
  const toastTimer = useRef<number | null>(null)
  const recordingStartRef = useRef(false)
  const loginEventsLockedRef = useRef(false)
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
      focusActiveSearch()
    }
    document.addEventListener('keydown', focusSearch, true)
    return () => document.removeEventListener('keydown', focusSearch, true)
  }, [])

  const loadData = useCallback(async (): Promise<void> => {
    const epoch = dataEpoch.current
    const [nextAccounts, nextSites, nextSettings] = await Promise.all([
      window.autologin.accounts.list(),
      window.autologin.sites.list(),
      window.autologin.settings.get()
    ])
    if (epoch !== dataEpoch.current) return
    setAccounts(nextAccounts)
    setSites(nextSites)
    setSettings(nextSettings)
  }, [])

  const refreshLoginStatus = useCallback(async (): Promise<void> => {
    const epoch = dataEpoch.current
    const [nextBatch, nextStatuses] = await Promise.all([
      window.autologin.login.getBatchState(),
      window.autologin.login.getAccountStatuses()
    ])
    if (epoch !== dataEpoch.current) return
    if (loginEventsLockedRef.current) return
    setBatchState(nextBatch)
    setAccountStatuses(nextStatuses)
  }, [])

  const refreshVaultStatus = useCallback(async (): Promise<void> => {
    const epoch = dataEpoch.current
    const status = await window.autologin.vault.status()
    if (epoch !== dataEpoch.current) return
    setVaultStatus(status)
    setSettings((current) => ({ ...current, autoLockMinutes: status.autoLockMinutes }))
  }, [])

  // 软件本身不再有全局主密码：首次启动直接建立明文外壳并进入主界面，
  // 每个数据库的密码只在新建 / 解锁 / 修改时输入。
  const bootstrap = useCallback(async (): Promise<void> => {
    const epoch = dataEpoch.current
    const [status, version] = await Promise.all([
      window.autologin.vault.status(),
      window.autologin.app.getVersion()
    ])
    if (epoch !== dataEpoch.current) return
    setAppVersion(version)
    setSettings((current) => ({ ...current, autoLockMinutes: status.autoLockMinutes }))
    const next = status.initialized ? status : await window.autologin.vault.create()
    if (epoch !== dataEpoch.current) return
    setVaultStatus(next)
    await loadData()
    if (epoch !== dataEpoch.current) return
    loginEventsLockedRef.current = false
    await refreshLoginStatus()
    if (epoch === dataEpoch.current) setAuthState('ready')
  }, [loadData, refreshLoginStatus])

  useEffect(() => {
    let cancelled = false
    const startup = ++dataEpoch.current
    void bootstrap().catch((error: unknown) => {
      if (cancelled || startup !== dataEpoch.current) return
      setLoadFailure(error instanceof Error ? error.message : '无法打开本地数据')
      setAuthState('boot')
      notify(
        'error',
        error instanceof Error && error.message
          ? error.message
          : translate(languageRef.current, '无法打开本地数据', 'Could not open local data', '無法開啟本機資料')
      )
    })

    const unsubscribeLocked = window.autologin.events.onVaultLocked((event) => {
      if (cancelled) return
      const epoch = ++dataEpoch.current
      setAuthState('boot')
      setLoadFailure('')
      setAccounts([])
      setSites([])
      setVaultStatus(null)
      setLoginState(null)
      setBatchState(null)
      setAccountStatuses([])
      const stillUnlocked = event?.unlocked === true
      loginEventsLockedRef.current = !stillUnlocked
      // 单库锁定时其他数据库仍可用：先清掉旧运行态，再读取已静默收敛的持久化状态。
      void Promise.allSettled([
        loadData(),
        refreshVaultStatus(),
        ...(stillUnlocked ? [refreshLoginStatus()] : [])
      ]).then((results) => {
        if (cancelled || epoch !== dataEpoch.current) return
        if (results.every((result) => result.status === 'fulfilled')) {
          setAuthState('ready')
          return
        }
        setLoadFailure('锁定后刷新失败，请重新载入界面')
        notify('error', translate(languageRef.current,
          '锁定后刷新失败，请重新载入界面',
          'Refresh after locking failed. Reload the interface.',
          '鎖定後重新整理失敗，請重新載入介面'))
        reportUiNonFatal('vault-lock-refresh')
      })
    })
    const unsubscribeBatch = window.autologin.events.onLoginBatchState((state) => {
      if (!cancelled && !loginEventsLockedRef.current) {
        setBatchState(state)
      }
    })
    const unsubscribeStatuses = window.autologin.events.onAccountLoginStatuses((statuses) => {
      if (!cancelled && !loginEventsLockedRef.current) {
        setAccountStatuses(statuses)
      }
    })
    return () => {
      cancelled = true
      unsubscribeLocked()
      unsubscribeBatch()
      unsubscribeStatuses()
    }
  }, [retry, bootstrap, loadData, notify, refreshLoginStatus, refreshVaultStatus])

  useEffect(() => {
    let cancelled = false
    void window.autologin.login.getState().then((state) => {
      if (!cancelled && !loginEventsLockedRef.current) setLoginState(state)
    }).catch(() => { if (!cancelled) reportUiNonFatal('login-state-load') })
    const unsubscribe = window.autologin.events.onLoginState((state) => {
      if (!cancelled && !loginEventsLockedRef.current) setLoginState(state)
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

  useEffect(() => {
    if (!isTauri() || authState !== 'ready') return
    let disposed = false
    void (async () => {
      for (const field of Object.keys(HUD_SHORTCUT_ACTIONS) as HudShortcutField[]) {
        if (disposed) return
        try {
          await invoke('set_recording_hotkey', { action: HUD_SHORTCUT_ACTIONS[field], shortcut: settings[field] })
        } catch {
          if (!disposed) notify('error', tr(`悬浮球快捷键 ${settings[field]} 注册失败，可能已被占用。`, `Could not register ${settings[field]}; it may already be in use.`, `懸浮球快速鍵 ${settings[field]} 註冊失敗，可能已被佔用。`))
        }
      }
    })()
    return () => { disposed = true }
  }, [authState, settings.hudUsernameShortcut, settings.hudPasswordShortcut, settings.hudOtpShortcut, settings.hudFinishShortcut])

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
        .catch(() => { if (!disposed) reportUiNonFatal('settings-refresh') })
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
          .catch(() => {
            reportUiNonFatal('recording-copy-otp')
            notify('error', translate(languageRef.current, '复制动态码失败', 'Could not copy the code', '複製動態碼失敗'))
          })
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
      .catch(() => { if (!cancelled) reportUiNonFatal('update-state-load') })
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
    const root = document.documentElement
    root.style.setProperty('--al-font-scale', String(settings.fontSizeScale / 100))
    root.dataset.colorMode = effectiveColorMode
    root.style.colorScheme = effectiveColorMode
    root.lang = settings.language
    const theme = getComputedStyle(root)
    void window.autologin.windowControls
      .updateTheme({
        backgroundColor: theme.getPropertyValue('--al-bg-canvas').trim(),
        symbolColor: theme.getPropertyValue('--al-fg-primary').trim(),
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
    const reporter = createActivityReporter(() => window.autologin.app.reportActivity())
    const reportActivity = reporter.activity
    const events: Array<keyof WindowEventMap> = [
      'pointerdown',
      'pointermove',
      'keydown',
      'wheel',
      'touchstart'
    ]
    for (const eventName of events) {
      window.addEventListener(eventName, reportActivity, { passive: true })
    }
    return () => {
      reporter.dispose()
      for (const eventName of events) {
        window.removeEventListener(eventName, reportActivity)
      }
    }
  }, [])

  async function recreateVault(): Promise<void> {
    const status = await window.autologin.vault.create()
    setVaultStatus(status)
    setSettings((current) => ({ ...current, autoLockMinutes: status.autoLockMinutes }))
    loginEventsLockedRef.current = false
    await loadData()
    await refreshLoginStatus()
    setAuthState('ready')
  }

  async function lockVault(): Promise<void> {
    loginEventsLockedRef.current = true
    try {
      const status = await window.autologin.vault.lock()
      setVaultStatus(status)
      setLoginState(null)
      setBatchState(null)
      setAccountStatuses([])
      // 锁定只关掉需要密码的数据库；书签库是明文库，重新读一次数据让它们继续可见。
      await loadData()
    } catch (error) {
      loginEventsLockedRef.current = false
      throw error
    }
  }

  async function unlockTabPassword(tabId: string, password: string): Promise<void> {
    try {
      const status = await window.autologin.vault.unlockTab({ tabId, password })
      setVaultStatus(status)
      loginEventsLockedRef.current = false
      await Promise.all([loadData(), refreshLoginStatus()])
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
    setLoginState(null)
    if (!status.unlocked) {
      loginEventsLockedRef.current = true
      setBatchState(null)
      setAccountStatuses([])
    }
    await loadData()
    notify(
      'success',
      translate(settings.language, '数据库已锁定', 'Database locked.', '資料庫已鎖定')
    )
  }

  async function openRecording(
    account: AccountWithSite,
    options?: { replaceRecipeId?: string }
  ): Promise<boolean> {
    if (recordingStartRef.current) return false
    recordingStartRef.current = true
    try {
      const state = await window.autologin.login.start({
        accountId: account.id,
        mode: 'record',
        replaceRecipeId: options?.replaceRecipeId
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
    } finally {
      recordingStartRef.current = false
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
      throw error instanceof Error ? error : new Error('重试失败')
    }
  }

  async function retryAccountsLogin(accountIds: string[]): Promise<void> {
    try {
      const next = await window.autologin.login.retryAccounts(accountIds)
      setBatchState(next)
      setAccountStatuses(await window.autologin.login.getAccountStatuses())
      notify(
        'info',
        translate(
          settings.language,
          `已重新开始 ${accountIds.length} 个账号的自动登录`,
          `Restarted automatic login for ${accountIds.length} account(s)`,
          `已重新開始 ${accountIds.length} 個帳號的自動登入`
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
              '批量重试失败',
              'Could not retry the selected logins',
              '批量重試失敗'
            )
      )
      throw error instanceof Error ? error : new Error('批量重试失败')
    }
  }

  async function cancelLoginBatch(): Promise<void> {
    try {
      const next = await window.autologin.login.cancelBatch()
      setBatchState(next)
      setAccountStatuses(await window.autologin.login.getAccountStatuses())
      notify(
        'info',
        translate(
          settings.language,
          '已停止当前登录批次，未完成的账号已标记为已取消',
          'Stopped the current login batch. Unfinished accounts are marked as canceled.',
          '已停止目前登入批次，未完成的帳號已標記為已取消'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(
              settings.language,
              '停止批次失败',
              'Could not stop the batch',
              '停止批次失敗'
            )
      )
      throw error instanceof Error ? error : new Error('停止批次失败')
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
      throw error instanceof Error ? error : new Error('恢复失败')
    }
  }

  async function dismissAccountStatus(accountId: string): Promise<void> {
    try {
      setAccountStatuses(await window.autologin.login.dismissAccountStatus(accountId))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(
              settings.language,
              '移除登录状态记录失败',
              'Could not remove the login status record',
              '移除登入狀態記錄失敗'
            )
      )
      throw error instanceof Error ? error : new Error('移除登录状态记录失败')
    }
  }

  async function dismissFinishedAccountStatuses(): Promise<void> {
    try {
      const removed = await window.autologin.login.dismissFinishedAccountStatuses()
      setAccountStatuses(await window.autologin.login.getAccountStatuses())
      notify(
        'success',
        translate(
          settings.language,
          `已清理 ${removed} 条登录状态记录（进行中的记录保留）`,
          `Cleared ${removed} login status record(s); in-progress records are kept`,
          `已清理 ${removed} 條登入狀態記錄（進行中的記錄保留）`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : translate(
              settings.language,
              '清理登录状态记录失败',
              'Could not clear the login status records',
              '清理登入狀態記錄失敗'
            )
      )
      throw error instanceof Error ? error : new Error('清理登录状态记录失败')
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
      <WindowTitlebar onAction={runWindowAction} showControls={isTauri()} />
      {authState === 'boot' && (
        <main className="boot-screen">
          <BrandMark />
          {loadFailure ? <div role="alert">{loadFailure}
            <button type="button" onClick={() => { setLoadFailure(''); setRetry(n => n + 1) }}>{tr('重试', 'Retry', '重試')}</button>
          </div> : <div className="boot-screen__loader">
            <LoadingSpinner size={20} />
            <span>{tr('正在准备本地保险库', 'Preparing your local vault', '正在準備本機保險庫')}</span>
          </div>}
        </main>
      )}

      {authState === 'ready' && (
        <Suspense
          fallback={
            <main className="boot-screen">
              <BrandMark />
              <div className="boot-screen__loader">
                <LoadingSpinner size={20} />
                <span>
                  {tr('正在载入账号库', 'Loading your library', '正在載入帳號庫')}
                </span>
              </div>
            </main>
          }
        >
          <LibraryScreen
            smsState={smsInbox.state}
            accounts={accounts}
            sites={sites}
            settings={settings}
            appVersion={appVersion}
            updateState={updateState}
            batchState={batchState}
            accountStatuses={accountStatuses}
            onRetryAccountLogin={retryAccountLogin}
            onRetryAccountsLogin={retryAccountsLogin}
            onCancelLoginBatch={cancelLoginBatch}
            onClearAccountManualHold={clearAccountManualHold}
            onDismissAccountStatus={dismissAccountStatus}
            onDismissFinishedAccountStatuses={dismissFinishedAccountStatuses}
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
                    : translate(settings.language, '重新建立数据库失败', 'Could not recreate the vault', '重新建立資料庫失敗')
                )
              })
            }}
            notify={notify}
          />
        </Suspense>
      )}

      {toast && <Toast toast={toast} onClose={() => setToast(null)} />}
      <SmsRelayNotification {...smsInbox} notify={notify} />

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

      {/* 2026-12-17 全局悬停 tooltip 已按需求移除：title 提示不再渲染气泡。
          需要恢复时把下面的开关改回 true 即可，组件本身保留。 */}
      {false && <TooltipLayer />}
    </>
    </I18nProvider>
  )
}
