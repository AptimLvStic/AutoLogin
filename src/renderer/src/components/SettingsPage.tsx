import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import type { Notify } from './Toast'
import {
  ArchiveRestore,
  Check,
  ChevronDown,
  Database,
  Download,
  FolderOpen,
  Globe2,
  Info,  Monitor,
  Moon,
  Network,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  TriangleAlert,
  UserRound,
  X
} from 'lucide-react'
import {
  AUTO_LOCK_OPTIONS,
  DEFAULT_PROXY_TEST_URL,
  FONT_SIZE_SCALE_MAX,
  FONT_SIZE_SCALE_MIN,
  FONT_SIZE_SCALE_STEP,
  INTERFACE_SCALE_STEP,
  PROXY_PROTOCOLS,
  TRASH_RETENTION_OPTIONS,
  type AboutInfo,
  type AppLanguage,
  type AppSettings,
  type AppSettingsPatch,
  type AppUpdateState,
  type AutoLockMinutes,
  type BackupLocationInfo,
  type BackupRecord,
  type ColorMode,
  type DataLocationConflictAction,
  type DataLocationInfo,
  type DefaultBrowserInfo,
  type ProxySettings,
  type ProxyTestResult,
  type TrashRetentionDays,
  type UpdateCheckResult
} from '@shared/types'
import {
  DEFAULT_APP_SETTINGS,
  INTERFACE_SCALE_DISPLAY_MAX,
  INTERFACE_SCALE_DISPLAY_MIN,
  interfaceScaleActualToDisplay,
  interfaceScaleDisplayToActual
} from '@shared/theme'
import {
  displayKeyboardShortcut,
  HUD_SHORTCUT_ACTIONS,
  type HudShortcutField,
  shortcutFromKeyboardEvent
} from '@shared/shortcuts'
import {
  VAULT_CIPHERS,
  VAULT_KDF_PARAMS,
  VAULT_KDF_PRESETS,
  kdfParamsFor
} from '@shared/vault-crypto'
import { translate, useI18n } from '../i18n'
import { ConfirmDialog, Modal } from './Modal'
import { InfoTip } from './InfoTip'
import { IdentityManager } from './IdentityManager'
import { DatabaseSettings } from './DatabaseSettings'
import { SettingsSearch } from './SettingsSearch'
import { UpdateProgress } from './UpdateDialog'
import { LoadingSpinner } from './LoadingSpinner'
import { ThemedSelect } from './ThemedSelect'
import {
  hudLogoDataUrlFromFile,
  normalizeHudLogoDataUrl
} from '../hud-logo'
import appLogoUrl from '../assets/app-logo.png'

export type SettingsModule =
  | 'general'
  | 'browser'
  | 'security'
  | 'accounts'
  | 'databases'
  | 'data'
  | 'about'

type SettingSavePhase = 'saving' | 'saved' | 'error'

export function SettingsPage({
  module,
  settings,
  appVersion,
  updateState,
  onModuleChange,
  onSettingsChange,
  onRefresh,
  activeTabId,
  activeTabName,
  onDownloadUpdate,
  onCancelUpdate,
  onInstallUpdate,
  onVaultStatusChange,
  onDatabasesChanged,
  onUnlockDatabase,
  notify
}: {
  module: SettingsModule
  settings: AppSettings
  appVersion: string
  updateState: AppUpdateState | null
  onModuleChange: (module: SettingsModule) => void
  onSettingsChange: (patch: AppSettingsPatch) => Promise<void>
  onRefresh: () => Promise<void>
  activeTabId: string
  activeTabName: string
  onDownloadUpdate: () => Promise<void>
  onCancelUpdate: () => Promise<void>
  onInstallUpdate: () => Promise<void>
  onVaultStatusChange: () => Promise<void>
  onDatabasesChanged: () => Promise<void>
  onUnlockDatabase: (tabId: string, password: string) => Promise<void>
  notify: Notify
}): React.JSX.Element {
  const { tr } = useI18n()
  const [autoLock, setAutoLock] = useState<AutoLockMinutes>(settings.autoLockMinutes)
  const [browserInfo, setBrowserInfo] = useState<DefaultBrowserInfo | null>(null)
  const [browserProbing, setBrowserProbing] = useState(false)
  const [browserAction, setBrowserAction] = useState<'choose' | 'reset' | null>(null)
  const [about, setAbout] = useState<AboutInfo | null>(null)
  const [dataLocation, setDataLocation] = useState<DataLocationInfo | null>(null)
  const [dataLocationLoading, setDataLocationLoading] = useState(true)
  const [dataLocationError, setDataLocationError] = useState('')
  const [backupLocation, setBackupLocation] = useState<BackupLocationInfo | null>(null)
  const [backupLocationLoading, setBackupLocationLoading] = useState(true)
  const [backupLocationError, setBackupLocationError] = useState('')
  const [choosingBackupLocation, setChoosingBackupLocation] = useState(false)
  const [openingBackupLocation, setOpeningBackupLocation] = useState(false)
  const [locationBusy, setLocationBusy] = useState(false)
  const [locationConflict, setLocationConflict] = useState<{ directory: string } | null>(null)
  const [locationConflictBusy, setLocationConflictBusy] =
    useState<DataLocationConflictAction | null>(null)
  const [openingDataLocation, setOpeningDataLocation] = useState(false)
  const [openingLogsDirectory, setOpeningLogsDirectory] = useState(false)
  const [recordingDraftBusy, setRecordingDraftBusy] = useState(false)
  const [openingRecordingDraftDirectory, setOpeningRecordingDraftDirectory] =
    useState(false)
  const [restartingApp, setRestartingApp] = useState(false)
  const [openingPrivacyFile, setOpeningPrivacyFile] = useState(false)
  const [restoreLocationOpen, setRestoreLocationOpen] = useState(false)
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null)
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [downloadUpdateBusy, setDownloadUpdateBusy] = useState(false)
  const [cancelUpdateBusy, setCancelUpdateBusy] = useState(false)
  const [installUpdateBusy, setInstallUpdateBusy] = useState(false)
  const [interfaceScale, setInterfaceScale] = useState(() =>
    interfaceScaleActualToDisplay(settings.interfaceScale)
  )
  const [fontSizeScale, setFontSizeScale] = useState(settings.fontSizeScale)
  const [proxy, setProxy] = useState<ProxySettings>(settings.proxy)
  const [proxySaving, setProxySaving] = useState(false)
  const [proxyTesting, setProxyTesting] = useState(false)
  const [proxyResult, setProxyResult] = useState<ProxyTestResult | null>(null)
  const [backups, setBackups] = useState<BackupRecord[]>([])
  const [backupsLoading, setBackupsLoading] = useState(false)
  const [backupsError, setBackupsError] = useState('')
  const [confirmBackup, setConfirmBackup] = useState<BackupRecord | null>(null)
  const [restoringBackup, setRestoringBackup] = useState(false)
  const [resettingSettings, setResettingSettings] = useState(false)
  const [trashRetentionSaving, setTrashRetentionSaving] = useState(false)
  const [trashRetentionPending, setTrashRetentionPending] =
    useState<TrashRetentionDays | null>(null)
  const scaleSaveTimer = useRef<number | null>(null)
  const fontSizeSaveTimer = useRef<number | null>(null)
  const hudLogoInputRef = useRef<HTMLInputElement | null>(null)
  const browserProbeRequestRef = useRef(0)
  const [hudLogoBusy, setHudLogoBusy] = useState(false)
  const [normalizedHudLogo, setNormalizedHudLogo] = useState<string | null>(null)
  const [saveStates, setSaveStates] = useState<
    Record<string, { phase: SettingSavePhase; message?: string }>
  >({})
  const saveTimers = useRef<Record<string, number>>({})

  useEffect(() => {
    const storedLogo = settings.hudLogo.trim()
    if (!storedLogo) {
      setNormalizedHudLogo(null)
      return
    }
    let active = true
    setNormalizedHudLogo(null)
    void normalizeHudLogoDataUrl(storedLogo).then(
      (next) => {
        if (active) setNormalizedHudLogo(next)
      },
      () => {
        if (active) setNormalizedHudLogo(storedLogo)
      }
    )
    return () => {
      active = false
    }
  }, [settings.hudLogo])

  const displayedHudLogo = settings.hudLogo
    ? normalizedHudLogo ?? settings.hudLogo
    : appLogoUrl

  function setSaveState(key: string, phase: SettingSavePhase, message?: string): void {
    if (saveTimers.current[key]) {
      window.clearTimeout(saveTimers.current[key])
      delete saveTimers.current[key]
    }
    setSaveStates((current) => ({ ...current, [key]: { phase, message } }))
    if (phase === 'saved') {
      saveTimers.current[key] = window.setTimeout(() => {
        delete saveTimers.current[key]
        setSaveStates((current) => {
          const next = { ...current }
          delete next[key]
          return next
        })
      }, 2000)
    }
  }

  // 即时保存的统一入口：分段按钮、开关、滑块点下去就已生效，成功时不再点亮「已保存」，失败才提示。
  async function saveInstant(patch: AppSettingsPatch): Promise<boolean> {
    try {
      await onSettingsChange(patch)
      return true
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('设置保存失败', 'Could not save setting.', '設定儲存失敗')
      )
      return false
    }
  }

  async function pickHudLogo(file: File | undefined): Promise<void> {
    if (hudLogoBusy) return
    if (!file) return
    if (!file.type.startsWith('image/')) {
      notify(
        'error',
        tr(
          '请选择 PNG、JPG 或 WebP 图片',
          'Pick a PNG, JPG or WebP image',
          '請選擇 PNG、JPG 或 WebP 圖片'
        )
      )
      return
    }
    if (file.size > HUD_LOGO_MAX_SOURCE_BYTES) {
      notify(
        'error',
        tr(
          '图片太大了，请换一张 8 MB 以内的',
          'That image is too big; pick one under 8 MB',
          '圖片太大了，請換一張 8 MB 以內的'
        )
      )
      return
    }
    setHudLogoBusy(true)
    try {
      const dataUrl = await hudLogoDataUrlFromFile(file)
      if (await saveInstant({ hudLogo: dataUrl })) {
        notify(
          'success',
          tr('悬浮球图标已更新', 'Floating badge icon updated', '懸浮球圖示已更新')
        )
      }
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('读不出这张图片', 'Could not read that image', '讀不出這張圖片')
      )
    } finally {
      setHudLogoBusy(false)
      if (hudLogoInputRef.current) hudLogoInputRef.current.value = ''
    }
  }

  async function resetHudLogo(): Promise<void> {
    if (hudLogoBusy || !settings.hudLogo) return
    setHudLogoBusy(true)
    try {
      if (!(await saveInstant({ hudLogo: '' }))) return
      notify(
        'success',
        tr('已恢复软件默认图标', 'Back to the app logo', '已恢復軟體預設圖示')
      )
    } finally {
      setHudLogoBusy(false)
    }
  }

  useEffect(() => {
    setAutoLock(settings.autoLockMinutes)
  }, [settings.autoLockMinutes])

  // 「登录浏览器」变更后重新探测一次当前生效的浏览器（自定义路径或系统默认）。
  useEffect(() => {
    void refreshBrowserInfo()
  }, [settings.browserExecutablePath])

  useEffect(() => {
    setInterfaceScale(interfaceScaleActualToDisplay(settings.interfaceScale))
    setFontSizeScale(settings.fontSizeScale)
    setProxy(settings.proxy)
  }, [settings.fontSizeScale, settings.interfaceScale, settings.proxy])

  useEffect(() => {
    return () => {
      browserProbeRequestRef.current += 1
      if (scaleSaveTimer.current) window.clearTimeout(scaleSaveTimer.current)
      if (fontSizeSaveTimer.current) window.clearTimeout(fontSizeSaveTimer.current)
      for (const timer of Object.values(saveTimers.current)) {
        window.clearTimeout(timer)
      }
    }
  }, [])

  useEffect(() => {
    void loadSettingsInfo()
  }, [notify])

  useEffect(() => {
    if (module === 'data') {
      void loadBackups()
    }
  }, [module])

  async function loadSettingsInfo(): Promise<void> {
    setDataLocationLoading(true)
    setDataLocationError('')
    setBackupLocationLoading(true)
    setBackupLocationError('')
    const [aboutResult, locationResult, backupLocationResult] = await Promise.allSettled([
      window.autologin.app.getAbout(),
      window.autologin.app.getDataLocation(),
      window.autologin.app.getBackupLocation()
    ])
    if (aboutResult.status === 'fulfilled') {
      setAbout(aboutResult.value)
    } else {
      notify(
        'error',
        aboutResult.reason instanceof Error
          ? aboutResult.reason.message
          : tr('无法读取应用信息', 'Could not read app information.', '無法讀取應用程式資訊')
      )
    }
    if (locationResult.status === 'fulfilled') {
      setDataLocation(locationResult.value)
    } else {
      const message =
        locationResult.reason instanceof Error
          ? locationResult.reason.message
          : tr('无法读取数据保存位置', 'Could not read the data location.', '無法讀取資料儲存位置')
      setDataLocationError(message)
      notify('error', message)
    }
    if (backupLocationResult.status === 'fulfilled') {
      setBackupLocation(backupLocationResult.value)
    } else {
      const message =
        backupLocationResult.reason instanceof Error
          ? backupLocationResult.reason.message
          : tr(
              '无法读取自动备份位置',
              'Could not read the backup location.',
              '無法讀取自動備份位置'
            )
      setBackupLocationError(message)
      notify('error', message)
    }
    setDataLocationLoading(false)
    setBackupLocationLoading(false)
  }

  async function changeAutoLock(value: AutoLockMinutes): Promise<void> {
    setAutoLock(value)
    const saved = await saveInstant({ autoLockMinutes: value })
    if (!saved) setAutoLock(settings.autoLockMinutes)
  }

  /** 数据库加密方式：新建数据库的默认值，改完立刻生效（已有库不受影响）。 */
  async function changeDatabaseCrypto(
    patch: Partial<AppSettings['databaseCrypto']>
  ): Promise<void> {
    const next = { ...settings.databaseCrypto, ...patch }
    await saveInstant({ databaseCrypto: next })
  }

  async function saveAppearance(
    patch: AppSettingsPatch,
    message?: string
  ): Promise<boolean> {
    try {
      await onSettingsChange(patch)
      if (message) notify('success', message)
      return true
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('外观设置保存失败', 'Could not save appearance.', '外觀設定儲存失敗')
      )
      return false
    }
  }

  function scheduleScaleSave(value: number): void {
    setInterfaceScale(value)
    if (scaleSaveTimer.current) window.clearTimeout(scaleSaveTimer.current)
    scaleSaveTimer.current = window.setTimeout(() => {
      void saveAppearance({ interfaceScale: interfaceScaleDisplayToActual(value) })
    }, 260)
  }

  function scheduleFontSizeSave(value: number): void {
    setFontSizeScale(value)
    if (fontSizeSaveTimer.current) window.clearTimeout(fontSizeSaveTimer.current)
    fontSizeSaveTimer.current = window.setTimeout(() => {
      void saveAppearance({ fontSizeScale: value })
    }, 260)
  }

  async function changeFontSize(value: number): Promise<void> {
    setFontSizeScale(value)
    const saved = await saveInstant({ fontSizeScale: value })
    if (!saved) setFontSizeScale(settings.fontSizeScale)
  }

  async function resetScale(): Promise<void> {
    if (scaleSaveTimer.current) {
      window.clearTimeout(scaleSaveTimer.current)
      scaleSaveTimer.current = null
    }
    setInterfaceScale(100)
    await saveAppearance({ interfaceScale: DEFAULT_APP_SETTINGS.interfaceScale })
  }

  async function resetFontSize(): Promise<void> {
    if (fontSizeSaveTimer.current) {
      window.clearTimeout(fontSizeSaveTimer.current)
      fontSizeSaveTimer.current = null
    }
    await changeFontSize(DEFAULT_APP_SETTINGS.fontSizeScale)
  }

  async function updateCopyShortcut(enabled: boolean): Promise<void> {
    await saveInstant({ accountCopyShortcutEnabled: enabled })
  }

  async function changeLoginFailureThreshold(value: number): Promise<void> {
    await saveInstant({ loginFailureThreshold: value })
  }

  async function changeDefaultLoginBrowser(
    loginBrowser: AppSettings['defaultLoginBrowser']
  ): Promise<void> {
    await saveInstant({ defaultLoginBrowser: loginBrowser })
  }

  async function changePureBrowserMode(enabled: boolean): Promise<void> {
    await saveInstant({ pureBrowserMode: enabled })
  }

  /** 读取当前生效的登录浏览器（自定义可执行文件或系统默认）。 */
  async function refreshBrowserInfo(): Promise<void> {
    const requestId = ++browserProbeRequestRef.current
    setBrowserProbing(true)
    try {
      const info = await window.autologin.app.getDefaultBrowser()
      if (requestId === browserProbeRequestRef.current) setBrowserInfo(info)
    } catch {
      if (requestId === browserProbeRequestRef.current) setBrowserInfo(null)
    } finally {
      if (requestId === browserProbeRequestRef.current) setBrowserProbing(false)
    }
  }

  async function chooseBrowserExecutable(): Promise<void> {
    if (browserAction || browserProbing) return
    setBrowserAction('choose')
    try {
      const executablePath = await window.autologin.app.chooseBrowserExecutable()
      if (!executablePath) return
      if (await saveInstant({ browserExecutablePath: executablePath })) {
        notify(
          'success',
          tr('登录浏览器已更新', 'Sign-in browser updated', '登入瀏覽器已更新')
        )
      }
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('选择浏览器失败', 'Could not choose a browser', '選擇瀏覽器失敗')
      )
    } finally {
      setBrowserAction(null)
    }
  }

  async function resetBrowserExecutable(): Promise<void> {
    if (browserAction || browserProbing || !settings.browserExecutablePath) return
    setBrowserAction('reset')
    try {
      if (await saveInstant({ browserExecutablePath: '' })) {
        notify(
          'success',
          tr(
            '已恢复为系统默认浏览器',
            'Back to the system default browser',
            '已恢復為系統預設瀏覽器'
          )
        )
      }
    } finally {
      setBrowserAction(null)
    }
  }

  async function changeBrowserUrlMatching(enabled: boolean): Promise<void> {
    await saveInstant({ browserUrlMatching: enabled })
  }

  async function changeHudEnabled(enabled: boolean): Promise<void> {
    await saveInstant({ hudEnabled: enabled })
  }

  async function changeCaptchaOcrEnabled(enabled: boolean): Promise<void> {
    await saveInstant({ captchaOcrEnabled: enabled })
  }

  /** 需求 5：登录提交前自动勾选用户协议/隐私协议。 */
  async function changeAutoAcceptAgreements(enabled: boolean): Promise<void> {
    await saveInstant({ autoAcceptAgreements: enabled })
  }

  /** 新建账号时「自动提交」开关的默认值。 */
  async function changeDefaultAutoSubmit(enabled: boolean): Promise<void> {
    await saveInstant({ defaultAutoSubmit: enabled })
  }

  async function captureCopyShortcut(
    field:
      | 'accountCopyShortcut'
      | 'accountUsernameCopyShortcut'
      | 'accountUrlCopyShortcut',
    event: React.KeyboardEvent<HTMLInputElement>
  ): Promise<void> {
    if (['Alt', 'Control', 'Meta', 'Shift'].includes(event.key)) return
    event.preventDefault()
    const shortcut = shortcutFromKeyboardEvent(event.nativeEvent)
    if (!shortcut) {
      notify(
        'error',
        tr(
          '请使用 Ctrl、Alt 或 Shift 组合键',
          'Use a Ctrl, Alt or Shift key combination.',
          '請使用 Ctrl、Alt 或 Shift 組合鍵'
        )
      )
      return
    }
    const shortcuts: Record<typeof field, string> = {
      accountCopyShortcut: settings.accountCopyShortcut,
      accountUsernameCopyShortcut: settings.accountUsernameCopyShortcut,
      accountUrlCopyShortcut: settings.accountUrlCopyShortcut
    }
    if (
      Object.entries(shortcuts).some(
        ([key, value]) => key !== field && value === shortcut
      ) || Object.keys(HUD_SHORTCUT_ACTIONS).some((key) => settings[key as HudShortcutField] === shortcut)
    ) {
      notify(
        'error',
        tr(
          '这个组合键已用于其他复制操作',
          'That shortcut is already used by another copy action.',
          '這個組合鍵已用於其他複製操作'
        )
      )
      return
    }
    await saveInstant({ [field]: shortcut })
  }

  async function captureHudShortcut(field: HudShortcutField, event: React.KeyboardEvent<HTMLInputElement>): Promise<void> {
    if (['Alt', 'Control', 'Meta', 'Shift'].includes(event.key)) return
    event.preventDefault()
    const shortcut = shortcutFromKeyboardEvent(event.nativeEvent)
    if (!shortcut || !/^(?:(?:Ctrl|Alt|Shift)\+)+(?:[A-Z0-9]|Enter|Space|F(?:[1-9]|1[0-2]))$/.test(shortcut)) {
      notify('error', tr('请使用 Ctrl、Alt 或 Shift 搭配字母、数字、回车、空格或 F1–F12。', 'Use Ctrl, Alt or Shift with a letter, number, Enter, Space or F1–F12.', '請使用 Ctrl、Alt 或 Shift 搭配字母、數字、Enter、空格或 F1–F12。'))
      return
    }
    const otherShortcuts = [settings.accountCopyShortcut, settings.accountUsernameCopyShortcut, settings.accountUrlCopyShortcut,
      ...Object.keys(HUD_SHORTCUT_ACTIONS).filter((key) => key !== field).map((key) => settings[key as HudShortcutField])]
    if (otherShortcuts.some((value) => value.toLowerCase() === shortcut.toLowerCase())) {
      notify('error', tr('这个组合键已用于其他快捷操作。', 'That shortcut is already used by another action.', '此組合鍵已用於其他快速操作。'))
      return
    }
    if (!isTauri()) { notify('error', tr('全局快捷键仅支持桌面应用。', 'Global shortcuts are only available in the desktop app.', '全域快速鍵僅支援桌面應用程式。')); return }
    try {
      await invoke('set_recording_hotkey', { action: HUD_SHORTCUT_ACTIONS[field], shortcut })
      if (!await saveInstant({ [field]: shortcut })) {
        await invoke('set_recording_hotkey', { action: HUD_SHORTCUT_ACTIONS[field], shortcut: settings[field] })
      }
    } catch (error) {
      notify('error', String(error))
    }
  }

  async function resetAllSettings(): Promise<void> {
    if (resettingSettings) return
    setResettingSettings(true)
    if (scaleSaveTimer.current) {
      window.clearTimeout(scaleSaveTimer.current)
      scaleSaveTimer.current = null
    }
    if (fontSizeSaveTimer.current) {
      window.clearTimeout(fontSizeSaveTimer.current)
      fontSizeSaveTimer.current = null
    }
    setAutoLock(DEFAULT_APP_SETTINGS.autoLockMinutes)
    setInterfaceScale(interfaceScaleActualToDisplay(DEFAULT_APP_SETTINGS.interfaceScale))
    setFontSizeScale(DEFAULT_APP_SETTINGS.fontSizeScale)
    setProxy(DEFAULT_APP_SETTINGS.proxy)
    setProxyResult(null)
    try {
      await saveAppearance(
        {
          autoLockMinutes: DEFAULT_APP_SETTINGS.autoLockMinutes,
          colorMode: DEFAULT_APP_SETTINGS.colorMode,
          language: DEFAULT_APP_SETTINGS.language,
          interfaceScale: DEFAULT_APP_SETTINGS.interfaceScale,
          fontSizeScale: DEFAULT_APP_SETTINGS.fontSizeScale,
          loginFailureThreshold: DEFAULT_APP_SETTINGS.loginFailureThreshold,
          accountCopyShortcutEnabled: DEFAULT_APP_SETTINGS.accountCopyShortcutEnabled,
          accountCopyShortcut: DEFAULT_APP_SETTINGS.accountCopyShortcut,
          accountUsernameCopyShortcut:
            DEFAULT_APP_SETTINGS.accountUsernameCopyShortcut,
          accountUrlCopyShortcut: DEFAULT_APP_SETTINGS.accountUrlCopyShortcut,
          hudUsernameShortcut: DEFAULT_APP_SETTINGS.hudUsernameShortcut,
          hudPasswordShortcut: DEFAULT_APP_SETTINGS.hudPasswordShortcut,
          hudOtpShortcut: DEFAULT_APP_SETTINGS.hudOtpShortcut,
          hudFinishShortcut: DEFAULT_APP_SETTINGS.hudFinishShortcut,
          proxy: DEFAULT_APP_SETTINGS.proxy,
          recordingDraftDirectory: DEFAULT_APP_SETTINGS.recordingDraftDirectory,
          defaultLoginBrowser: DEFAULT_APP_SETTINGS.defaultLoginBrowser,
          browserExecutablePath: DEFAULT_APP_SETTINGS.browserExecutablePath,
          pureBrowserMode: DEFAULT_APP_SETTINGS.pureBrowserMode,
          autoAcceptAgreements: DEFAULT_APP_SETTINGS.autoAcceptAgreements,
          groupOrder: []
        },
        translate(
          settings.language,
          '部分设置已恢复默认',
          'Preferences reset to defaults.',
          '部分設定已恢復預設'
        )
      )
    } finally {
      setResettingSettings(false)
    }
  }

  async function chooseLocation(): Promise<void> {
    if (locationBusy || openingDataLocation || dataLocationLoading) return
    setLocationBusy(true)
    try {
      const result = await window.autologin.app.chooseDataLocation()
      if (result?.status === 'occupied') {
        setLocationConflict({ directory: result.directory })
        return
      }
      if (result?.status === 'changed') {
        setDataLocation(result.info)
        notify(
          'success',
          tr(
            '数据目录已迁移，重启 AutoLogin 后继续使用',
            'Data location moved. Restart AutoLogin to continue.',
            '資料目錄已遷移，重新啟動 AutoLogin 後繼續使用'
          )
        )
      }
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('数据目录迁移失败', 'Could not move data location.', '資料目錄遷移失敗')
      )
    } finally {
      setLocationBusy(false)
    }
  }

  async function resolveLocationConflict(action: DataLocationConflictAction): Promise<void> {
    if (!locationConflict || locationConflictBusy) return
    setLocationConflictBusy(action)
    try {
      const next = await window.autologin.app.resolveDataLocationConflict(
        locationConflict.directory,
        action
      )
      setDataLocation(next)
      setLocationConflict(null)
      notify(
        'success',
        action === 'load'
          ? tr(
              '已切换到所选目录，重启 AutoLogin 后继续使用',
              'Switched to the selected directory. Restart AutoLogin to continue.',
              '已切換至所選目錄，重新啟動 AutoLogin 後繼續使用'
            )
          : tr(
              '当前数据已迁移，目录中的旧数据已自动备份',
              'Current data migrated. The previous directory contents were backed up automatically.',
              '目前資料已遷移，目錄中的舊資料已自動備份'
            )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('处理旧数据目录失败', 'Could not resolve the existing data directory.', '處理舊資料目錄失敗')
      )
    } finally {
      setLocationConflictBusy(null)
    }
  }

  async function restoreDefaultLocation(): Promise<void> {
    if (
      !dataLocation ||
      dataLocation.isDefault ||
      locationBusy ||
      openingDataLocation ||
      dataLocationLoading
    ) {
      return
    }
    setLocationBusy(true)
    try {
      const next = await window.autologin.app.restoreDefaultDataLocation()
      setDataLocation(next)
      setRestoreLocationOpen(false)
      notify(
        'success',
        tr(
          '数据已迁移回默认目录，重启 AutoLogin 后继续使用',
          'Data moved back to the default location. Restart AutoLogin to continue.',
          '資料已遷移回預設目錄，重新啟動 AutoLogin 後繼續使用'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '恢复默认数据目录失败',
              'Could not restore the default data location.',
              '恢復預設資料目錄失敗'
            )
      )
    } finally {
      setLocationBusy(false)
    }
  }

  async function checkUpdates(): Promise<void> {
    if (checkingUpdates) return
    const startedAt = Date.now()
    setCheckingUpdates(true)
    try {
      setUpdateResult(await window.autologin.app.checkForUpdates())
    } catch (error) {
      setUpdateResult({
        status: 'unavailable',
        currentVersion: appVersion,
        message:
          error instanceof Error
            ? error.message
            : tr('检查更新失败', 'Could not check for updates.', '檢查更新失敗')
      })
    } finally {
      await waitForLoadingFeedback(startedAt)
      setCheckingUpdates(false)
    }
  }

  async function startUpdateDownload(): Promise<void> {
    if (downloadUpdateBusy || cancelUpdateBusy || installUpdateBusy) return
    setDownloadUpdateBusy(true)
    try {
      await onDownloadUpdate()
    } finally {
      setDownloadUpdateBusy(false)
    }
  }

  async function cancelUpdateDownload(): Promise<void> {
    if (cancelUpdateBusy || installUpdateBusy) return
    setCancelUpdateBusy(true)
    try {
      await onCancelUpdate()
    } finally {
      setCancelUpdateBusy(false)
    }
  }

  async function installDownloadedUpdate(): Promise<void> {
    if (downloadUpdateBusy || cancelUpdateBusy || installUpdateBusy) return
    setInstallUpdateBusy(true)
    try {
      await onInstallUpdate()
    } finally {
      setInstallUpdateBusy(false)
    }
  }

  async function changeColorMode(colorMode: ColorMode): Promise<void> {
    await saveInstant({ colorMode })
  }

  async function changeLanguage(language: AppLanguage): Promise<void> {
    await saveInstant({ language })
  }

  async function changeTrashRetention(days: TrashRetentionDays): Promise<void> {
    if (trashRetentionSaving) return
    if (settings.trashRetentionDays === days) return
    setTrashRetentionPending(days)
    setTrashRetentionSaving(true)
    try {
      await saveInstant({ trashRetentionDays: days })
    } finally {
      setTrashRetentionSaving(false)
      setTrashRetentionPending(null)
    }
  }

  function updateProxy<K extends keyof ProxySettings>(key: K, value: ProxySettings[K]): void {
    setProxy((current) => {
      if (key !== 'mode') return { ...current, [key]: value }
      return {
        ...current,
        mode: value as ProxySettings['mode'],
        enabled: value === 'custom'
      }
    })
    setProxyResult(null)
  }

  async function saveProxy(): Promise<void> {
    if (proxySaving) return
    setProxySaving(true)
    setSaveState('proxy', 'saving')
    try {
      await onSettingsChange({ proxy })
      setSaveState('proxy', 'saved')
    } catch (error) {
      setSaveState(
        'proxy',
        'error',
        error instanceof Error
          ? error.message
          : tr('设置保存失败', 'Could not save setting.', '設定儲存失敗')
      )
    } finally {
      setProxySaving(false)
    }
  }

  async function testProxyConnection(): Promise<void> {
    if (proxyTesting) return
    const startedAt = Date.now()
    setProxyTesting(true)
    setProxyResult(null)
    try {
      setProxyResult(await window.autologin.network.testProxy(proxy))
    } catch (error) {
      setProxyResult({
        ok: false,
        message:
          error instanceof Error
            ? error.message
            : tr('代理连接测试失败', 'Proxy connection test failed.', '代理連線測試失敗')
      })
    } finally {
      await waitForLoadingFeedback(startedAt)
      setProxyTesting(false)
    }
  }

  async function loadBackups(): Promise<void> {
    if (backupsLoading || restoringBackup) return
    setBackupsLoading(true)
    setBackupsError('')
    try {
      setBackups(await window.autologin.data.listBackups())
    } catch (error) {
      setBackupsError(
        error instanceof Error
          ? error.message
          : tr('读取备份记录失败', 'Could not load backups.', '讀取備份記錄失敗')
      )
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('读取备份记录失败', 'Could not load backups.', '讀取備份記錄失敗')
      )
    } finally {
      setBackupsLoading(false)
    }
  }

  async function openDataLocation(): Promise<void> {
    if (openingDataLocation || openingLogsDirectory || locationBusy || dataLocationLoading) return
    setOpeningDataLocation(true)
    try {
      await window.autologin.app.openDataLocation()
      notify('success', tr('已打开数据目录', 'Data folder opened.', '已開啟資料目錄'))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法打开数据目录', 'Could not open the data folder.', '無法開啟資料目錄')
      )
    } finally {
      setOpeningDataLocation(false)
    }
  }

  async function openLogsDirectory(): Promise<void> {
    if (openingLogsDirectory || openingDataLocation || locationBusy || dataLocationLoading) return
    setOpeningLogsDirectory(true)
    try {
      await window.autologin.app.openLogsDirectory()
      notify('success', tr('已打开日志目录', 'Logs folder opened.', '已開啟日誌目錄'))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法打开日志目录', 'Could not open the logs folder.', '無法開啟日誌目錄')
      )
    } finally {
      setOpeningLogsDirectory(false)
    }
  }

  async function chooseBackupLocation(): Promise<void> {
    if (
      choosingBackupLocation ||
      openingBackupLocation ||
      backupsLoading ||
      restoringBackup
    ) {
      return
    }
    setChoosingBackupLocation(true)
    try {
      const next = await window.autologin.app.chooseBackupLocation()
      if (!next) return
      setBackupLocation(next)
      setBackupLocationError('')
      await loadBackups()
      notify(
        'success',
        tr(
          '自动备份保存位置已更新',
          'Automatic backup location updated.',
          '自動備份儲存位置已更新'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '自动备份保存位置更新失败',
              'Could not update the automatic backup location.',
              '自動備份儲存位置更新失敗'
            )
      )
    } finally {
      setChoosingBackupLocation(false)
    }
  }

  async function openBackupLocation(): Promise<void> {
    if (
      openingBackupLocation ||
      choosingBackupLocation ||
      backupsLoading ||
      restoringBackup
    ) {
      return
    }
    setOpeningBackupLocation(true)
    try {
      await window.autologin.app.openBackupLocation()
      notify(
        'success',
        tr('已打开自动备份目录', 'Backup folder opened.', '已開啟自動備份目錄')
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '无法打开自动备份目录',
              'Could not open the backup folder.',
              '無法開啟自動備份目錄'
            )
      )
    } finally {
      setOpeningBackupLocation(false)
    }
  }

  async function restoreDefaultBackupLocation(): Promise<void> {
    if (
      choosingBackupLocation ||
      openingBackupLocation ||
      backupsLoading ||
      restoringBackup ||
      !backupLocation
    ) {
      return
    }
    setChoosingBackupLocation(true)
    try {
      const next = await window.autologin.app.restoreDefaultBackupLocation()
      setBackupLocation(next)
      setBackupLocationError('')
      await loadBackups()
      notify(
        'success',
        tr(
          '自动备份已恢复默认位置',
          'Automatic backups restored to the default location.',
          '自動備份已恢復預設位置'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '恢复默认自动备份位置失败',
              'Could not restore the default backup location.',
              '恢復預設自動備份位置失敗'
            )
      )
    } finally {
      setChoosingBackupLocation(false)
    }
  }

  async function chooseRecordingDraftDirectory(): Promise<void> {
    if (recordingDraftBusy || openingRecordingDraftDirectory) return
    setRecordingDraftBusy(true)
    try {
      const directory = await window.autologin.app.chooseRecordingDraftDirectory()
      if (!directory) return
      await onSettingsChange({ recordingDraftDirectory: directory })
      notify(
        'success',
        tr(
          '录制副本保存位置已更新',
          'Recording draft location updated.',
          '錄製副本儲存位置已更新'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '录制副本保存位置更新失败',
              'Could not update the recording draft location.',
              '錄製副本儲存位置更新失敗'
            )
      )
    } finally {
      setRecordingDraftBusy(false)
    }
  }

  async function resetRecordingDraftDirectory(): Promise<void> {
    if (
      recordingDraftBusy ||
      openingRecordingDraftDirectory ||
      !settings.recordingDraftDirectory
    ) {
      return
    }
    setRecordingDraftBusy(true)
    try {
      await onSettingsChange({ recordingDraftDirectory: '' })
      notify(
        'success',
        tr(
          '录制副本已恢复默认位置',
          'Recording draft location reset to default.',
          '錄製副本已恢復預設位置'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '恢复默认位置失败',
              'Could not reset the recording draft location.',
              '恢復預設位置失敗'
            )
      )
    } finally {
      setRecordingDraftBusy(false)
    }
  }

  async function openRecordingDraftDirectory(): Promise<void> {
    if (openingRecordingDraftDirectory || recordingDraftBusy) return
    setOpeningRecordingDraftDirectory(true)
    try {
      await window.autologin.app.openRecordingDraftDirectory()
      notify(
        'success',
        tr('已打开录制副本目录', 'Recording draft folder opened.', '已開啟錄製副本目錄')
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '无法打开录制副本目录',
              'Could not open the recording draft folder.',
              '無法開啟錄製副本目錄'
            )
      )
    } finally {
      setOpeningRecordingDraftDirectory(false)
    }
  }

  async function restartApp(): Promise<void> {
    if (restartingApp) return
    setRestartingApp(true)
    try {
      await window.autologin.app.restart()
    } catch (error) {
      setRestartingApp(false)
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法重启应用', 'Could not restart the app.', '無法重新啟動應用程式')
      )
    }
  }

  async function openPrivacyFile(): Promise<void> {
    if (openingPrivacyFile) return
    setOpeningPrivacyFile(true)
    try {
      await window.autologin.app.openPrivacyFile()
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法打开隐私说明', 'Could not open the privacy notice.', '無法開啟隱私說明')
      )
    } finally {
      setOpeningPrivacyFile(false)
    }
  }

  async function restoreBackup(): Promise<void> {
    if (!confirmBackup || restoringBackup || backupsLoading) return
    setRestoringBackup(true)
    try {
      await window.autologin.data.restoreBackup(confirmBackup.id)
      setConfirmBackup(null)
      notify(
        'success',
        tr(
          '备份已恢复，请使用备份对应的主密码解锁',
          'Backup restored. Unlock with the master password for that backup.',
          '備份已還原，請使用備份對應的主密碼解鎖'
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('恢复备份失败', 'Could not restore backup.', '還原備份失敗')
      )
    } finally {
      setRestoringBackup(false)
    }
  }

  function renderSettingsModule(): React.JSX.Element {
    switch (module) {
      case 'general':
        return (
          <>
            <SettingsDomainCard title={tr('外观', 'Appearance', '外觀')}>
              <SettingsRow label={tr('主题', 'Theme', '主題')}>
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={tr('主题', 'Theme', '主題')}
                >
                  <button
                    type="button"
                    aria-pressed={settings.colorMode === 'light'}
                    className={settings.colorMode === 'light' ? 'is-active' : ''}
                    onClick={() => void changeColorMode('light')}
                  >
                    <Sun size={13} />
                    {tr('亮色', 'Light', '亮色')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={settings.colorMode === 'dark'}
                    className={settings.colorMode === 'dark' ? 'is-active' : ''}
                    onClick={() => void changeColorMode('dark')}
                  >
                    <Moon size={13} />
                    {tr('暗色', 'Dark', '暗色')}
                  </button>
                  <button
                    type="button"
                    aria-pressed={settings.colorMode === 'system'}
                    className={settings.colorMode === 'system' ? 'is-active' : ''}
                    onClick={() => void changeColorMode('system')}
                  >
                    <Monitor size={13} />
                    {tr('跟随系统', 'Follow system', '跟隨系統')}
                  </button>
                </div>
              </SettingsRow>
              <SettingsRow label={tr('界面语言', 'Language', '介面語言')}>
                <ThemedSelect
                  className="settings-row__select"
                  ariaLabel={tr('界面语言', 'Language', '介面語言')}
                  value={settings.language}
                  onChange={(value) => void changeLanguage(value as AppLanguage)}
                  options={[
                    { value: 'zh-CN', label: '简体中文' },
                    { value: 'en', label: 'English' },
                    { value: 'zh-TW', label: '繁體中文' }
                  ]}
                />
              </SettingsRow>
              <SettingsRow
                label={tr('界面缩放', 'Interface scale', '介面縮放')}
                hint={tr(
                  '调整整个界面和控件的大小。范围 70%–115%。',
                  'Scales the whole window and its controls. Range 70%–115%.',
                  '調整整個介面和控制項的大小。範圍 70%–115%。'
                )}
              >
                <div className="settings-slider">
                  <input
                    className="settings-slider__range"
                    type="range"
                    min={INTERFACE_SCALE_DISPLAY_MIN}
                    max={INTERFACE_SCALE_DISPLAY_MAX}
                    step={INTERFACE_SCALE_STEP}
                    value={interfaceScale}
                    onChange={(event) =>
                      scheduleScaleSave(Number(event.target.value))
                    }
                    aria-label={tr('界面缩放', 'Interface scale', '介面縮放')}
                  />
                  <output className="settings-slider__value">{interfaceScale}%</output>
                </div>
                <button
                  type="button"
                  className="settings-reset-icon"
                  disabled={interfaceScale === interfaceScaleActualToDisplay(DEFAULT_APP_SETTINGS.interfaceScale)}
                  onClick={() => void resetScale()}
                  title={tr('恢复默认缩放', 'Reset scale', '恢復預設縮放')}
                  aria-label={tr('恢复默认缩放', 'Reset scale', '恢復預設縮放')}
                >
                  <RotateCcw size={13} />
                </button>
              </SettingsRow>
              <SettingsRow
                label={tr('文字大小', 'Text size', '文字大小')}
                hint={tr(
                  '只改文字，不改窗口尺寸。范围 90%–120%。',
                  'Scales text only, not the layout. Range 90%–120%.',
                  '只改文字，不改視窗尺寸。範圍 90%–120%。'
                )}
              >
                <div className="settings-slider">
                  <input
                    className="settings-slider__range"
                    type="range"
                    min={FONT_SIZE_SCALE_MIN}
                    max={FONT_SIZE_SCALE_MAX}
                    step={FONT_SIZE_SCALE_STEP}
                    value={fontSizeScale}
                    onChange={(event) =>
                      scheduleFontSizeSave(Number(event.target.value))
                    }
                    aria-label={tr('文字大小', 'Text size', '文字大小')}
                  />
                  <output className="settings-slider__value">{fontSizeScale}%</output>
                </div>
                <button
                  type="button"
                  className="settings-reset-icon"
                  disabled={fontSizeScale === DEFAULT_APP_SETTINGS.fontSizeScale}
                  onClick={() => void resetFontSize()}
                  title={tr('恢复默认文字大小', 'Reset text size', '恢復預設文字大小')}
                  aria-label={tr('恢复默认文字大小', 'Reset text size', '恢復預設文字大小')}
                >
                  <RotateCcw size={13} />
                </button>
              </SettingsRow>
            </SettingsDomainCard>

            <SettingsDomainCard
              title={tr('快捷键', 'Keyboard shortcuts', '快速鍵')}
            >
              <SettingsRow
                label={tr('启用内部快捷键', 'Enable shortcuts', '啟用內部快速鍵')}
                hint={tr(
                  '复制快捷键只在 AutoLogin 内生效，不占用系统快捷键。',
                  'The copy shortcut works only in AutoLogin and leaves system shortcuts unchanged.',
                  '複製快速鍵只在 AutoLogin 內生效，不佔用系統快速鍵。'
                )}
              >
                <label className="switch-row__hit">
                  <input
                    type="checkbox"
                    checked={settings.accountCopyShortcutEnabled}
                    onChange={(event) =>
                      void updateCopyShortcut(event.target.checked)
                    }
                    aria-label={tr('启用内部快捷键', 'Enable shortcuts', '啟用內部快速鍵')}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
              <SettingsRow
                label={tr('复制密码', 'Copy password', '複製密碼')}
                hint={tr(
                  '选中一个账号后，将密码复制到系统剪贴板。',
                  'Copy the selected account password to the system clipboard.',
                  '選取一個帳號後，將密碼複製到系統剪貼簿。'
                )}
                dimmed={!settings.accountCopyShortcutEnabled}
              >
                <input
                  className="shortcut-capture-input"
                  value={displayKeyboardShortcut(settings.accountCopyShortcut)}
                  readOnly
                  disabled={!settings.accountCopyShortcutEnabled}
                  onKeyDown={(event) =>
                    void captureCopyShortcut('accountCopyShortcut', event)
                  }
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label={tr('复制密码快捷键', 'Copy password shortcut', '複製密碼快速鍵')}
                  title={tr(
                    '点击后按下新的组合键',
                    'Click and press a new key combination',
                    '點擊後按下新的組合鍵'
                  )}
                />
              </SettingsRow>
              <SettingsRow
                label={tr('复制账号', 'Copy account', '複製帳號')}
                hint={tr(
                  '选中一个账号后，将用户名复制到系统剪贴板。',
                  'Copy the selected account username to the system clipboard.',
                  '選取一個帳號後，將使用者名稱複製到系統剪貼簿。'
                )}
                dimmed={!settings.accountCopyShortcutEnabled}
              >
                <input
                  className="shortcut-capture-input"
                  value={displayKeyboardShortcut(settings.accountUsernameCopyShortcut)}
                  readOnly
                  disabled={!settings.accountCopyShortcutEnabled}
                  onKeyDown={(event) =>
                    void captureCopyShortcut('accountUsernameCopyShortcut', event)
                  }
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label={tr('复制账号快捷键', 'Copy account shortcut', '複製帳號快速鍵')}
                  title={tr(
                    '点击后按下新的组合键',
                    'Click and press a new key combination',
                    '點擊後按下新的組合鍵'
                  )}
                />
              </SettingsRow>
              <SettingsRow
                label={tr('复制 URL', 'Copy URL', '複製 URL')}
                hint={tr(
                  '选中一个账号后，将站点 URL 复制到系统剪贴板。',
                  'Copy the selected account site URL to the system clipboard.',
                  '選取一個帳號後，將站點 URL 複製到系統剪貼簿。'
                )}
                dimmed={!settings.accountCopyShortcutEnabled}
              >
                <input
                  className="shortcut-capture-input"
                  value={displayKeyboardShortcut(settings.accountUrlCopyShortcut)}
                  readOnly
                  disabled={!settings.accountCopyShortcutEnabled}
                  onKeyDown={(event) =>
                    void captureCopyShortcut('accountUrlCopyShortcut', event)
                  }
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label={tr('复制 URL 快捷键', 'Copy URL shortcut', '複製 URL 快速鍵')}
                  title={tr(
                    '点击后按下新的组合键',
                    'Click and press a new key combination',
                    '點擊後按下新的組合鍵'
                  )}
                />
              </SettingsRow>
              {([
                ['hudUsernameShortcut', tr('悬浮球：复制账号', 'Floating badge: copy username', '懸浮球：複製帳號')],
                ['hudPasswordShortcut', tr('悬浮球：复制密码', 'Floating badge: copy password', '懸浮球：複製密碼')],
                ['hudOtpShortcut', tr('悬浮球：复制验证码', 'Floating badge: copy code', '懸浮球：複製驗證碼')],
                ['hudFinishShortcut', tr('悬浮球：完成录制', 'Floating badge: finish recording', '懸浮球：完成錄製')]
              ] as [HudShortcutField, string][]).map(([field, label]) => (
                <SettingsRow key={field} label={label} hint={tr('全局快捷键，在其他应用中也可使用。', 'Global shortcut, available in other applications.', '全域快速鍵，在其他應用程式中也可使用。')}>
                  <input className="shortcut-capture-input" value={displayKeyboardShortcut(settings[field])} readOnly
                    onKeyDown={(event) => void captureHudShortcut(field, event)}
                    onFocus={(event) => event.currentTarget.select()} aria-label={label}
                    title={tr('点击后按下新的组合键', 'Click and press a new key combination', '點擊後按下新的組合鍵')} />
                </SettingsRow>
              ))}
            </SettingsDomainCard>

            <SettingsDomainCard
              title={tr('悬浮球', 'Floating badge', '懸浮球')}
            >
              <SettingsRow
                label={tr('显示悬浮球', 'Show the floating badge', '顯示懸浮球')}
                hint={tr(
                  '悬浮在桌面上的圆形小图标，点一下就能复制账号密码。关掉后它不再出现，登录时也不弹。',
                  'The round badge floating above other windows: click it to copy the account or password. Turn it off and it never appears, not even while signing in.',
                  '浮在桌面上的圓形小圖示，點一下就能複製帳號密碼。關掉後它不再出現，登入時也不彈。'
                )}
              >
                <label className="switch-row__hit">
                  <input
                    type="checkbox"
                    checked={settings.hudEnabled}
                    onChange={(event) => void changeHudEnabled(event.target.checked)}
                    aria-label={tr('显示悬浮球', 'Show the floating badge', '顯示懸浮球')}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
              <SettingsRow
                label={tr('悬浮球图标', 'Floating badge icon', '懸浮球圖示')}
                hint={tr(
                  '默认用软件 logo。想换的话选一张图片，会自动裁掉透明或纯色留白并缩到 192px 存进保险库。',
                  'The app logo by default. Pick your own image; padding is trimmed automatically and the result is stored at 192px.',
                  '預設用軟體 logo。想換的話選一張圖片，會自動裁掉留白並縮到 192px 存進保險庫。'
                )}
                dimmed={!settings.hudEnabled}
              >
                <div className="hud-logo-picker">
                  <span className="hud-logo-picker__preview">
                    <img
                      className={settings.hudLogo.trim() ? 'is-custom' : undefined}
                      src={displayedHudLogo}
                      alt=""
                    />
                  </span>
                  <button
                    type="button"
                    className="button button--soft button--small"
                    onClick={() => hudLogoInputRef.current?.click()}
                    disabled={hudLogoBusy}
                    aria-busy={hudLogoBusy}
                  >
                    {hudLogoBusy ? <LoadingSpinner size={13} /> : null}
                    {hudLogoBusy
                      ? tr('处理中…', 'Working…', '處理中…')
                      : tr('选择图片', 'Choose image', '選擇圖片')}
                  </button>
                  {settings.hudLogo ? (
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => void resetHudLogo()}
                      disabled={hudLogoBusy}
                      aria-busy={hudLogoBusy}
                    >
                      {hudLogoBusy ? <LoadingSpinner size={13} /> : null}
                      {hudLogoBusy
                        ? tr('正在恢复…', 'Restoring…', '正在恢復…')
                        : tr('恢复默认', 'Use the app logo', '恢復預設')}
                    </button>
                  ) : null}
                  <input
                    ref={hudLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
                    className="hud-logo-picker__input"
                    onChange={(event) => void pickHudLogo(event.target.files?.[0])}
                    disabled={hudLogoBusy}
                  />
                </div>
              </SettingsRow>
              <SettingsRow
                label={tr('按网页自动匹配', 'Match from the open page', '依網頁自動比對')}
                hint={tr(
                  '开着时，浏览网页会读当前浏览器地址栏，认出是哪个站点就把浮条换成那个站点的账号。',
                  'When on, the floating bar reads the browser address bar and offers the matching account for the site you are on.',
                  '開著時，瀏覽網頁會讀目前瀏覽器網址列，認出是哪個站點就把浮條換成該站點的帳號。'
                )}
                dimmed={!settings.hudEnabled}
              >
                <label className="switch-row__hit">
                  <input
                    type="checkbox"
                    checked={settings.browserUrlMatching}
                    onChange={(event) =>
                      void changeBrowserUrlMatching(event.target.checked)
                    }
                    aria-label={tr('按网页自动匹配', 'Match from the open page', '依網頁自動比對')}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
            </SettingsDomainCard>
          </>
        )
      case 'browser':
        return (
          <>
            <SettingsDomainCard
              title={tr('登录偏好', 'Sign-in preferences', '登入偏好')}
              tip={tr(
                '设置新建和导入账号的默认登录方式。',
                'The default way to sign in for new and imported accounts.',
                '新建和匯入帳號時，預設用什麼方式登入。'
              )}
            >
              <SettingsRow
                label={tr('默认登录方式', 'Default browser', '預設登入方式')}
                hint={tr(
                  '内嵌浏览器可在当前窗口使用，独立浏览器支持已安装的扩展。',
                  'Stay in this window with the built-in browser or use installed extensions in a standalone browser.',
                  '內嵌的不需要切換視窗；獨立的能用已安裝的擴充功能。'
                )}
              >
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={tr('默认登录方式', 'Default browser', '預設登入方式')}
                >
                  <button
                    type="button"
                    className={
                      settings.defaultLoginBrowser === 'builtin' ? 'is-active' : ''
                    }
                    onClick={() => void changeDefaultLoginBrowser('builtin')}
                  >
                    {tr('内嵌浏览器', 'Built-in', '內嵌瀏覽器')}
                  </button>
                  <button
                    type="button"
                    className={
                      settings.defaultLoginBrowser === 'standalone'
                        ? 'is-active'
                        : ''
                    }
                    onClick={() => void changeDefaultLoginBrowser('standalone')}
                  >
                    {tr('独立浏览器', 'Standalone', '獨立瀏覽器')}
                  </button>
                </div>
              </SettingsRow>
              <SettingsRow
                label={tr('登录浏览器', 'Sign-in browser', '登入瀏覽器')}
                hint={tr(
                  '用于纯净模式的独立浏览器登录。更换后保留已打开的窗口；关闭纯净模式时使用系统默认浏览器。',
                  'Used for standalone sign-ins in clean mode. Existing windows stay open when changed; normal mode uses the system default browser.',
                  '用於純淨模式的獨立瀏覽器登入。更換後保留已開啟的視窗；關閉純淨模式時使用系統預設瀏覽器。'
                )}
              >
                <div className="settings-browser-pick">
                  <span className="settings-browser-pick__icon" aria-hidden="true">
                    {browserInfo?.iconDataUrl && !browserProbing && (
                      <img key={browserInfo.iconDataUrl} src={browserInfo.iconDataUrl} alt="" onError={(event) => { event.currentTarget.hidden = true }} />
                    )}
                    <Globe2 size={18} />
                  </span>
                  <div
                    className="settings-browser-pick__meta"
                    aria-busy={browserProbing}
                    aria-live="polite"
                  >
                    <strong className={browserProbing ? 'settings-busy-inline' : undefined}>
                      {browserProbing ? (
                        <>
                          <LoadingSpinner size={13} />
                          {tr('检测中…', 'Detecting…', '偵測中…')}
                        </>
                      ) : settings.browserExecutablePath ? (
                        browserInfo?.name ??
                        tr('自定义浏览器', 'Custom browser', '自訂瀏覽器')
                      ) : (
                        browserInfo?.name ??
                        tr('系统默认浏览器', 'System default', '系統預設瀏覽器')
                      )}
                    </strong>
                    <span
                      className="settings-browser-pick__path"
                      title={
                        settings.browserExecutablePath || browserInfo?.executablePath
                      }
                    >
                      {settings.browserExecutablePath ||
                        browserInfo?.executablePath ||
                        tr('跟随系统默认', 'Follows the system default', '跟隨系統預設')}
                    </span>
                  </div>
                  <div className="settings-browser-pick__actions">
                    <button
                      type="button"
                      className="settings-browser-pick__button"
                      onClick={() => void chooseBrowserExecutable()}
                      disabled={browserAction !== null || browserProbing}
                      aria-busy={browserAction === 'choose'}
                    >
                      {browserAction === 'choose' ? (
                        <LoadingSpinner size={13} />
                      ) : null}
                      {browserAction === 'choose'
                        ? tr('选择中…', 'Choosing…', '選擇中…')
                        : tr('更换', 'Change', '更換')}
                    </button>
                    {settings.browserExecutablePath && (
                      <button
                        type="button"
                        className="settings-browser-pick__button is-quiet"
                        onClick={() => void resetBrowserExecutable()}
                        disabled={browserAction !== null || browserProbing}
                        aria-busy={browserAction === 'reset'}
                      >
                        {browserAction === 'reset' ? (
                          <LoadingSpinner size={13} />
                        ) : null}
                        {browserAction === 'reset'
                          ? tr('正在恢复…', 'Resetting…', '正在恢復…')
                          : tr('恢复默认', 'Reset', '恢復預設')}
                      </button>
                    )}
                  </div>
                </div>
              </SettingsRow>
              <SettingsRow
                label={tr('纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式')}
                hint={tr(
                  '只决定新建账号的初始值：开启后用带调试端口的 Chromium 打开，可注入脚本自动代填；关闭后只用系统默认浏览器普通打开，无法自动代填。已有账号请在账号侧栏或批量操作里单独改。',
                  'Only sets the starting value for new accounts. On: open in a scriptable Chromium build, so autofill works. Off: open in your default browser with no injection and no autofill. Change existing accounts from the account drawer or batch actions.',
                  '只決定新建帳號的初始值：開啟後用帶除錯埠的 Chromium 開啟，可注入指令碼自動代填；關閉後只用系統預設瀏覽器一般開啟，無法自動代填。已有帳號請在帳號側欄或批次操作裡單獨改。'
                )}
              >
                <label className="switch-row__hit">
                  <input
                    type="checkbox"
                    checked={settings.pureBrowserMode}
                    onChange={(event) =>
                      void changePureBrowserMode(event.target.checked)
                    }
                    aria-label={tr('纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式')}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
              <SettingsRow
                label={tr('自动勾选协议', 'Auto-accept agreements', '自動勾選協議')}
                hint={tr(
                  '点击登录提交前，自动勾选页面上的用户协议、隐私协议等复选框。',
                  'Before submitting, tick user-agreement and privacy-policy checkboxes on the page automatically.',
                  '點擊登入提交前，自動勾選頁面上的使用者協議、隱私協議等核取方塊。'
                )}
              >
                <label className="switch-row__hit">
                  <input
                    type="checkbox"
                    checked={settings.autoAcceptAgreements}
                    onChange={(event) =>
                      void changeAutoAcceptAgreements(event.target.checked)
                    }
                    aria-label={tr('自动勾选协议', 'Auto-accept agreements', '自動勾選協議')}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
              <SettingsRow
                label={tr('自动提交', 'Auto submit', '自動提交')}
                hint={tr(
                  '新建账号时「自动提交」开关的默认值：开启后填完账号密码/验证码会自动点提交。只影响新账号，已有账号请在账号里单独设置。',
                  'Default for the auto-submit switch when creating an account: with it on, the app clicks submit after filling credentials or the captcha. Only affects new accounts; existing accounts keep their own setting.',
                  '新建帳號時「自動提交」開關的預設值：開啟後填完帳號密碼/驗證碼會自動按提交。只影響新帳號，已有帳號請在帳號裡單獨設定。'
                )}
              >
                <label className="switch-row__hit">
                  <input
                    type="checkbox"
                    checked={settings.defaultAutoSubmit}
                    onChange={(event) =>
                      void changeDefaultAutoSubmit(event.target.checked)
                    }
                    aria-label={tr('自动提交', 'Auto submit', '自動提交')}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
              <SettingsRow
                label={tr('在账号列表显示动态码', 'Show codes in account list', '在帳號列表顯示動態碼')}
                hint={tr('关闭时动态码默认遮罩，点击可复制并显示 10 秒。', 'When off, codes are masked; click to copy and reveal for 10 seconds.', '關閉時動態碼預設遮罩，點擊可複製並顯示 10 秒。')}
              >
                <label className="switch-row__hit">
                  <input type="checkbox" checked={settings.showAccountOtp} onChange={(event) => void saveInstant({ showAccountOtp: event.target.checked })} aria-label={tr('在账号列表显示动态码', 'Show codes in account list', '在帳號列表顯示動態碼')} />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
              <SettingsRow
                label={tr('自动识别验证码', 'Fill the captcha automatically', '自動辨識驗證碼')}
                hint={tr(
                  '页面上出现图形验证码时，用内置的离线模型认字并自动填入、提交，最多尝试三次（先按小写，被拒再换大写）。认不出来的仍然停下来等你手动输入；图片不会离开这台电脑。',
                  'When a picture captcha appears, a built-in offline model reads it and fills it in, trying up to three times (lower case first, upper case when rejected). If it cannot read it, AutoLogin still stops and waits for you; the image never leaves this computer.',
                  '頁面上出現圖形驗證碼時，用內建的離線模型辨識並自動填入、提交，最多嘗試三次（先按小寫，被拒再換大寫）。辨識不出來的仍會停下來等你手動輸入；圖片不會離開這台電腦。'
                )}
              >
                <label className="switch-row__hit">
                  <input
                    type="checkbox"
                    checked={settings.captchaOcrEnabled}
                    onChange={(event) =>
                      void changeCaptchaOcrEnabled(event.target.checked)
                    }
                    aria-label={tr('自动识别验证码', 'Fill the captcha automatically', '自動辨識驗證碼')}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </SettingsRow>
            </SettingsDomainCard>

            <section className="settings-card settings-card--domain proxy-card">
              <SettingsCardHeading
                title={tr('网络代理', 'Network proxy', '網路代理')}
                tip={tr(
                  '跟随系统时会自动读取 Windows 当前代理设置；自定义代理只作用于 AutoLogin 与其启动的浏览器。',
                  'Follow system reads the current Windows proxy. A custom proxy applies only to AutoLogin and browsers it launches.',
                  '跟隨系統會自動讀取 Windows 目前代理設定；自訂代理只作用於 AutoLogin 與其啟動的瀏覽器。'
                )}
                action={<SettingSaveHint state={saveStates['proxy']} />}
              />
              <div className="settings-domain__rows">
                <SettingsRow label={tr('代理模式', 'Proxy mode', '代理模式')}>
                  <div
                    className="segmented-control"
                    role="group"
                    aria-label={tr('代理模式', 'Proxy mode', '代理模式')}
                  >
                    <button
                      type="button"
                      className={proxy.mode === 'custom' ? 'is-active' : ''}
                      onClick={() => updateProxy('mode', 'custom')}
                    >
                      {tr('自定义代理', 'Custom proxy', '自訂代理')}
                    </button>
                    <button
                      type="button"
                      className={proxy.mode === 'system' ? 'is-active' : ''}
                      onClick={() => updateProxy('mode', 'system')}
                    >
                      {tr('跟随系统', 'Follow system', '跟隨系統')}
                    </button>
                  </div>
                </SettingsRow>
                <SettingsRow
                  label={tr('代理服务器', 'Proxy server', '代理伺服器')}
                  hint={tr(
                    '协议、地址和端口。跟随系统时由操作系统决定。',
                    'Protocol, host and port. Follow system decides them for you.',
                    '協定、位址和連接埠。跟隨系統時由作業系統決定。'
                  )}
                  dimmed={proxy.mode === 'system'}
                >
                  <span className="proxy-card__server">
                    <ThemedSelect
                      className="settings-row__select"
                      ariaLabel={tr('协议', 'Protocol', '協定')}
                      value={proxy.protocol}
                      onChange={(value) =>
                        updateProxy('protocol', value as ProxySettings['protocol'])
                      }
                      disabled={proxy.mode === 'system'}
                      options={PROXY_PROTOCOLS.map((protocol) => ({
                        value: protocol,
                        label: protocol.toUpperCase()
                      }))}
                    />
                    <input
                      className="filter-control"
                      value={proxy.host}
                      onChange={(event) => updateProxy('host', event.target.value)}
                      placeholder="127.0.0.1"
                      aria-label={tr('服务器', 'Host', '伺服器')}
                      disabled={proxy.mode === 'system'}
                      spellCheck={false}
                    />
                    <input
                      className="filter-control"
                      type="number"
                      min={1}
                      max={65535}
                      value={proxy.port}
                      onChange={(event) => updateProxy('port', Number(event.target.value))}
                      aria-label={tr('端口', 'Port', '連接埠')}
                      placeholder="8080"
                      disabled={proxy.mode === 'system'}
                    />
                  </span>
                </SettingsRow>
                <SettingsRow
                  label={tr('绕过代理', 'Bypass list', '略過代理')}
                  hint={tr(
                    '不走代理的地址，用逗号分隔。',
                    'Addresses that skip the proxy, separated by commas.',
                    '不走代理的位址，用逗號分隔。'
                  )}
                  dimmed={proxy.mode === 'system'}
                >
                  <input
                    className="filter-control proxy-card__input"
                    value={proxy.bypassList}
                    onChange={(event) => updateProxy('bypassList', event.target.value)}
                    placeholder="localhost, 127.0.0.1, ::1"
                    aria-label={tr('绕过代理', 'Bypass list', '略過代理')}
                    disabled={proxy.mode === 'system'}
                    spellCheck={false}
                  />
                </SettingsRow>
                <SettingsRow
                  label={tr('测试地址', 'Test URL', '測試網址')}
                  hint={tr(
                    '此地址仅用于连通性测试，不受上方代理模式影响。',
                    'This URL is only used for connectivity tests and is independent of proxy mode.',
                    '此網址僅用於連線測試，不受上方代理模式影響。'
                  )}
                >
                  <span className="proxy-card__url">
                    <input
                      className="filter-control"
                      type="url"
                      value={proxy.testUrl}
                      onChange={(event) => updateProxy('testUrl', event.target.value)}
                      placeholder={DEFAULT_PROXY_TEST_URL}
                      aria-label={tr('测试 URL', 'Test URL', '測試 URL')}
                      spellCheck={false}
                    />
                    <button
                      type="button"
                      className="settings-reset-icon"
                      onClick={() => updateProxy('testUrl', DEFAULT_PROXY_TEST_URL)}
                      title={tr('恢复默认测试地址', 'Reset test URL', '恢復預設測試網址')}
                      aria-label={tr('恢复默认测试地址', 'Reset test URL', '恢復預設測試網址')}
                    >
                      <RotateCcw size={13} />
                    </button>
                    <button
                      type="button"
                      className={`settings-icon-action${proxyTesting ? ' is-busy' : ''}`}
                      onClick={() => void testProxyConnection()}
                      disabled={proxyTesting}
                      aria-busy={proxyTesting}
                      title={
                        proxyTesting
                          ? tr('测试中…', 'Testing…', '測試中…')
                          : tr('测试连接', 'Test connection', '測試連線')
                      }
                      aria-label={tr('测试连接', 'Test connection', '測試連線')}
                    >
                      {proxyTesting ? <LoadingSpinner /> : <Network size={15} />}
                    </button>
                  </span>
                </SettingsRow>
              </div>
              <div className="settings-domain__footer proxy-card__footer">
                {proxyResult && (
                  <div
                    className={`proxy-test-result${proxyResult.ok ? ' is-success' : ' is-error'}`}
                  >
                    {proxyResult.ok ? <Check size={16} /> : <TriangleAlert size={16} />}
                    <span>{proxyResult.message}</span>
                  </div>
                )}
                <div className="proxy-card__footer-row">
                  {proxy.mode === 'system' && (
                    <span className="settings-hint">
                      {tr(
                        '将自动读取并应用 Windows/macOS 当前系统代理配置。',
                        'The current Windows/macOS system proxy will be read and applied automatically.',
                        '將自動讀取並套用 Windows/macOS 目前系統代理設定。'
                      )}
                    </span>
                  )}
                  <div className="proxy-card__footer-actions">
                    <button
                      className="button button--primary button--small"
                      onClick={() => void saveProxy()}
                      disabled={proxySaving}
                      aria-busy={proxySaving}
                    >
                      {proxySaving ? (
                        <LoadingSpinner size={15} />
                      ) : (
                        <Check size={15} />
                      )}
                      {proxySaving
                        ? tr('保存中…', 'Saving…', '儲存中…')
                        : tr('保存代理设置', 'Save proxy settings', '儲存代理設定')}
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </>
        )
      case 'security':
        return (
          <>
            <SettingsDomainCard>
              <SettingsRow
                label={tr('新数据库默认使用 Windows Hello', 'Windows Hello for new databases', '新資料庫預設使用 Windows Hello')}
                hint={tr(
                  '仅影响新建数据库的默认选项；建库时仍可单独更改，不影响已有数据库。',
                  'Sets the default for new databases. You can change it when creating one; existing databases are unaffected.',
                  '僅影響新建資料庫的預設選項；建庫時仍可個別變更，不影響已有資料庫。'
                )}
              >
                <div className="segmented-control" role="group" aria-label={tr('新数据库默认使用 Windows Hello', 'Windows Hello for new databases', '新資料庫預設使用 Windows Hello')}>
                  {[true, false].map((enabled) => (
                    <button
                      key={String(enabled)}
                      type="button"
                      className={settings.defaultDatabaseHello === enabled ? 'is-active' : ''}
                      aria-pressed={settings.defaultDatabaseHello === enabled}
                      onClick={() => void saveInstant({ defaultDatabaseHello: enabled })}
                    >
                      {enabled ? tr('开启', 'On', '開啟') : tr('关闭', 'Off', '關閉')}
                    </button>
                  ))}
                </div>
              </SettingsRow>
              <SettingsRow
                label={tr('自动锁定', 'Auto-lock', '自動鎖定')}
                hint={tr(
                  '闲置多久后锁定。锁定只隐藏内容，不退出网站。',
                  'How long to wait before locking. Locking only hides content.',
                  '閒置多久後鎖定。鎖定只隱藏內容，不登出網站。'
                )}
              >
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={tr('自动锁定', 'Auto-lock', '自動鎖定')}
                >
                  {AUTO_LOCK_OPTIONS.map((minutes) => (
                    <button
                      key={minutes}
                      type="button"
                      className={autoLock === minutes ? 'is-active' : ''}
                      aria-pressed={autoLock === minutes}
                      onClick={() => void changeAutoLock(minutes)}
                    >
                      {minutes === 0
                        ? tr('从不', 'Never', '永不')
                        : tr(`${minutes} 分钟`, `${minutes} min`, `${minutes} 分鐘`)}
                    </button>
                  ))}
                </div>
              </SettingsRow>
              <SettingsRow
                label={tr(
                  '自动登录失败阈值',
                  'Sign-in failure threshold',
                  '自動登入失敗閾值'
                )}
                hint={tr(
                  '连续失败达到该次数后转为人工处理。设为 0 时，首次失败就转人工。',
                  'Move an account to manual handling after this many consecutive failures. At 0, the first failure is handed to you.',
                  '連續失敗達到此次數後轉為人工處理。設為 0 時，首次失敗就轉人工。'
                )}
              >
                <ThemedSelect
                  className="settings-row__select"
                  compactMenu
                  ariaLabel={tr(
                    '自动登录失败阈值',
                    'Sign-in failure threshold',
                    '自動登入失敗閾值'
                  )}
                  value={String(settings.loginFailureThreshold)}
                  onChange={(value) =>
                    void changeLoginFailureThreshold(Number(value))
                  }
                  options={Array.from({ length: 11 }, (_, value) => ({
                    value: String(value),
                    label: tr(`${value} 次`, `${value}`, `${value} 次`)
                  }))}
                />
              </SettingsRow>
            </SettingsDomainCard>

            <SettingsDomainCard
              title={tr('新数据库加密', 'Encryption for new databases', '新資料庫加密')}
              description={tr(
                '已有数据库的加密方式可在「数据库」中单独更改。',
                'Change encryption for existing databases individually under Databases.',
                '已有資料庫的加密方式可在「資料庫」中單獨變更。'
              )}
            >
              <SettingsRow
                label={tr('加密算法', 'Cipher', '加密演算法')}
                hint={tr(
                  'AES-256-GCM 兼容性最好；ChaCha20-Poly1305 在没有 AES 硬件加速的机器上更快。',
                  'AES-256-GCM is the most compatible; ChaCha20-Poly1305 is faster on machines without AES acceleration.',
                  'AES-256-GCM 相容性最好；ChaCha20-Poly1305 在沒有 AES 硬體加速的機器上更快。'
                )}
              >
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={tr('加密算法', 'Cipher', '加密演算法')}
                >
                  {VAULT_CIPHERS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      className={settings.databaseCrypto.cipher === value ? 'is-active' : ''}
                      onClick={() => void changeDatabaseCrypto({ cipher: value })}
                    >
                      {value === 'aes-256-gcm' ? 'AES-256-GCM' : 'ChaCha20'}
                    </button>
                  ))}
                </div>
              </SettingsRow>
              <SettingsRow
                label={tr('密钥派生强度', 'Key derivation', '金鑰派生強度')}
                hint={tr(
                  `argon2id 的内存与轮数：标准 ${VAULT_KDF_PARAMS.standard.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.standard.iterations} 轮，加强 ${VAULT_KDF_PARAMS.hardened.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.hardened.iterations} 轮，极限 ${VAULT_KDF_PARAMS.maximum.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.maximum.iterations} 轮。`,
                  `argon2id memory and rounds: Standard ${VAULT_KDF_PARAMS.standard.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.standard.iterations}, Hardened ${VAULT_KDF_PARAMS.hardened.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.hardened.iterations}, Maximum ${VAULT_KDF_PARAMS.maximum.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.maximum.iterations}.`,
                  `argon2id 的記憶體與輪數：標準 ${VAULT_KDF_PARAMS.standard.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.standard.iterations} 輪，加強 ${VAULT_KDF_PARAMS.hardened.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.hardened.iterations} 輪，極限 ${VAULT_KDF_PARAMS.maximum.memoryKiB / 1024} MiB · ${VAULT_KDF_PARAMS.maximum.iterations} 輪。`
                )}
              >
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={tr('密钥派生强度', 'Key derivation', '金鑰派生強度')}
                >
                  {VAULT_KDF_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={settings.databaseCrypto.kdf === preset ? 'is-active' : ''}
                      onClick={() => void changeDatabaseCrypto({ kdf: preset })}
                    >
                      {tr(
                        preset === 'standard'
                          ? '标准'
                          : preset === 'hardened'
                            ? '加强'
                            : '极限',
                        preset === 'standard'
                          ? 'Standard'
                          : preset === 'hardened'
                            ? 'Hardened'
                            : 'Maximum',
                        preset === 'standard'
                          ? '標準'
                          : preset === 'hardened'
                            ? '加強'
                            : '極限'
                      )}
                    </button>
                  ))}
                </div>
              </SettingsRow>
              <p className="settings-hint settings-hint--crypto">
                {tr(
                  `${kdfParamsFor(settings.databaseCrypto.kdf).memoryKiB / 1024} MiB 内存 · ${kdfParamsFor(settings.databaseCrypto.kdf).iterations} 轮。`,
                  `${kdfParamsFor(settings.databaseCrypto.kdf).memoryKiB / 1024} MiB memory · ${kdfParamsFor(settings.databaseCrypto.kdf).iterations} rounds.`,
                  `${kdfParamsFor(settings.databaseCrypto.kdf).memoryKiB / 1024} MiB 記憶體 · ${kdfParamsFor(settings.databaseCrypto.kdf).iterations} 輪。`
                )}
              </p>
            </SettingsDomainCard>
          </>
        )
      case 'accounts':
        return (
          <div className="settings-card">
            <IdentityManager tabId={activeTabId} notify={notify} />
          </div>
        )
      case 'databases':
        return (
          <DatabaseSettings
            settings={settings}
            onSettingsChange={onSettingsChange}
            onDatabasesChanged={onDatabasesChanged}
            onVaultStatusChange={onVaultStatusChange}
            onUnlockDatabase={onUnlockDatabase}
            notify={notify}
          />
        )
      case 'data':
        return (
          <>
            <div className="settings-card settings-storage">
              <SettingsCardHeading
                title={tr('存储位置', 'Storage locations', '儲存位置')}
                tip={tr(
                  '只有改过位置的目录才会显示「恢复默认」。更改备份目录不会移动已有的加密备份。',
                  'Only changed folders show “Restore default”. Changing the backup folder leaves existing encrypted backups in place.',
                  '只有改過位置的目錄才會顯示「恢復預設」。變更備份目錄不會移動既有的加密備份。'
                )}
              />
              <div className="settings-storage__table">
                <div className="settings-storage__row">
                  <div className="settings-storage__what">
                    <strong>{tr('数据与日志', 'Data and logs', '資料與日誌')}</strong>
                    <InfoTip setting={tr('数据与日志', 'Data and logs', '資料與日誌')}>
                      {tr(
                        '保险库、账号、登录与错误日志和浏览器会话',
                        'Vault, accounts, login and error logs, and browser sessions',
                        '保險庫、帳號、登入與錯誤日誌和瀏覽器工作階段'
                      )}
                    </InfoTip>
                  </div>
                  <code
                    className="settings-storage__path"
                    title={dataLocation?.directory ?? undefined}
                    aria-busy={dataLocationLoading}
                  >
                    {dataLocationLoading ? (
                      <span className="settings-busy-inline">
                        <LoadingSpinner size={12} />
                        {tr('正在读取…', 'Loading…', '正在讀取…')}
                      </span>
                    ) : dataLocationError ? (
                      tr('读取失败', 'Could not load', '讀取失敗')
                    ) : (
                      dataLocation?.directory
                    )}
                  </code>
                  <div className="settings-storage__ops">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void openDataLocation()}
                      disabled={
                        openingDataLocation ||
                        openingLogsDirectory ||
                        locationBusy ||
                        dataLocationLoading ||
                        Boolean(dataLocationError)
                      }
                      aria-busy={openingDataLocation}
                    >
                      {openingDataLocation ? <LoadingSpinner size={13} /> : null}
                      {openingDataLocation
                        ? tr('打开中…', 'Opening…', '開啟中…')
                        : tr('打开目录', 'Open folder', '開啟目錄')}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void openLogsDirectory()}
                      disabled={
                        openingLogsDirectory ||
                        openingDataLocation ||
                        locationBusy ||
                        dataLocationLoading ||
                        Boolean(dataLocationError)
                      }
                      aria-busy={openingLogsDirectory}
                    >
                      {openingLogsDirectory ? <LoadingSpinner size={13} /> : null}
                      {openingLogsDirectory
                        ? tr('打开中…', 'Opening…', '開啟中…')
                        : tr('打开日志目录', 'Open logs folder', '開啟日誌目錄')}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void chooseLocation()}
                      disabled={
                        locationBusy ||
                        openingDataLocation ||
                        openingLogsDirectory ||
                        dataLocationLoading
                      }
                      aria-busy={locationBusy}
                    >
                      {locationBusy ? <LoadingSpinner size={13} /> : null}
                      {locationBusy
                        ? tr('正在迁移…', 'Moving…', '正在遷移…')
                        : tr('更改', 'Change', '變更')}
                    </button>
                    {dataLocation && !dataLocationError && !dataLocation.isDefault && (
                      <button
                        type="button"
                        className="text-button settings-storage__reset"
                        onClick={() => setRestoreLocationOpen(true)}
                        disabled={
                          locationBusy ||
                          openingDataLocation ||
                          openingLogsDirectory ||
                          dataLocationLoading
                        }
                        aria-busy={locationBusy}
                      >
                        {locationBusy ? <LoadingSpinner size={13} /> : null}
                        {tr('恢复默认', 'Restore default', '恢復預設')}
                      </button>
                    )}
                  </div>
                </div>

                <div className="settings-storage__row">
                  <div className="settings-storage__what">
                    <strong>{tr('录制副本', 'Recording drafts', '錄製副本')}</strong>
                    <InfoTip setting={tr('录制副本', 'Recording drafts', '錄製副本')}>
                      {tr(
                        '保存前先写一份副本，失败可补回',
                        'A draft is written first so a failed save can be recovered',
                        '儲存前先寫一份副本，失敗可補回'
                      )}
                    </InfoTip>
                  </div>
                  <code
                    className="settings-storage__path"
                    title={
                      settings.recordingDraftDirectory ||
                      (dataLocation?.directory
                        ? `${dataLocation.directory.replace(/[\\/]+$/, '')}\\pending-recipes`
                        : undefined)
                    }
                  >
                    {settings.recordingDraftDirectory ||
                      (dataLocation?.directory
                        ? `${dataLocation.directory.replace(/[\\/]+$/, '')}\\pending-recipes`
                        : tr(
                            '数据目录\\pending-recipes',
                            'Data directory\\pending-recipes',
                            '資料目錄\\pending-recipes'
                          ))}
                  </code>
                  <div className="settings-storage__ops">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void openRecordingDraftDirectory()}
                      disabled={openingRecordingDraftDirectory || recordingDraftBusy}
                      aria-busy={openingRecordingDraftDirectory}
                    >
                      {openingRecordingDraftDirectory ? (
                        <LoadingSpinner size={13} />
                      ) : null}
                      {openingRecordingDraftDirectory
                        ? tr('打开中…', 'Opening…', '開啟中…')
                        : tr('打开目录', 'Open folder', '開啟目錄')}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void chooseRecordingDraftDirectory()}
                      disabled={recordingDraftBusy || openingRecordingDraftDirectory}
                      aria-busy={recordingDraftBusy}
                    >
                      {recordingDraftBusy ? <LoadingSpinner size={13} /> : null}
                      {recordingDraftBusy
                        ? tr('正在保存…', 'Saving…', '正在儲存…')
                        : tr('更改', 'Change', '變更')}
                    </button>
                    {settings.recordingDraftDirectory && (
                      <button
                        type="button"
                        className="text-button settings-storage__reset"
                        onClick={() => void resetRecordingDraftDirectory()}
                        disabled={recordingDraftBusy || openingRecordingDraftDirectory}
                        aria-busy={recordingDraftBusy}
                      >
                        {recordingDraftBusy ? <LoadingSpinner size={13} /> : null}
                        {tr('恢复默认', 'Restore default', '恢復預設')}
                      </button>
                    )}
                  </div>
                </div>

                <div className="settings-storage__row">
                  <div className="settings-storage__what">
                    <strong>{tr('自动备份', 'Automatic backups', '自動備份')}</strong>
                    <InfoTip setting={tr('自动备份', 'Automatic backups', '自動備份')}>
                      {tr(
                        '每次启动静默备份，滚动保留最新 3 份',
                        'A silent backup on every launch, keeping the latest three copies',
                        '每次啟動靜默備份，滾動保留最新 3 份'
                      )}
                    </InfoTip>
                  </div>
                  <code
                    className="settings-storage__path"
                    title={backupLocation?.directory ?? undefined}
                    aria-busy={backupLocationLoading}
                  >
                    {backupLocationLoading ? (
                      <span className="settings-busy-inline">
                        <LoadingSpinner size={12} />
                        {tr('正在读取…', 'Loading…', '正在讀取…')}
                      </span>
                    ) : backupLocationError ? (
                      tr('读取失败', 'Could not load', '讀取失敗')
                    ) : (
                      backupLocation?.directory
                    )}
                  </code>
                  <div className="settings-storage__ops">
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void openBackupLocation()}
                      disabled={
                        openingBackupLocation ||
                        choosingBackupLocation ||
                        backupsLoading ||
                        restoringBackup ||
                        backupLocationLoading ||
                        Boolean(backupLocationError)
                      }
                      aria-busy={openingBackupLocation}
                    >
                      {openingBackupLocation ? <LoadingSpinner size={13} /> : null}
                      {openingBackupLocation
                        ? tr('打开中…', 'Opening…', '開啟中…')
                        : tr('打开目录', 'Open folder', '開啟目錄')}
                    </button>
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => void chooseBackupLocation()}
                      disabled={
                        choosingBackupLocation ||
                        openingBackupLocation ||
                        backupsLoading ||
                        restoringBackup ||
                        backupLocationLoading
                      }
                      aria-busy={choosingBackupLocation}
                    >
                      {choosingBackupLocation ? <LoadingSpinner size={13} /> : null}
                      {choosingBackupLocation
                        ? tr('正在保存…', 'Saving…', '正在儲存…')
                        : tr('更改', 'Change', '變更')}
                    </button>
                    {backupLocation && !backupLocationError && !backupLocation.isDefault && (
                      <button
                        type="button"
                        className="text-button settings-storage__reset"
                        onClick={() => void restoreDefaultBackupLocation()}
                        disabled={
                          choosingBackupLocation ||
                          openingBackupLocation ||
                          backupsLoading ||
                          restoringBackup
                        }
                        aria-busy={choosingBackupLocation}
                      >
                        {choosingBackupLocation ? <LoadingSpinner size={13} /> : null}
                        {tr('恢复默认', 'Restore default', '恢復預設')}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {dataLocationError && (
                <div className="settings-notice settings-notice--error">
                  <TriangleAlert size={16} />
                  <span>{dataLocationError}</span>
                  <button className="text-button" onClick={() => void loadSettingsInfo()}>
                    {tr('重试', 'Retry', '重試')}
                  </button>
                </div>
              )}
              {backupLocationError && (
                <div className="settings-notice settings-notice--error">
                  <TriangleAlert size={16} />
                  <span>{backupLocationError}</span>
                  <button className="text-button" onClick={() => void loadSettingsInfo()}>
                    {tr('重试', 'Retry', '重試')}
                  </button>
                </div>
              )}
              {dataLocation?.restartRequired && (
                <div className="settings-notice">
                  <TriangleAlert size={16} />
                  <span>
                    {tr(
                      '数据已迁移，需要重启应用完成切换。',
                      'Data moved. Restart the app to finish switching.',
                      '資料已遷移，需要重新啟動應用程式完成切換。'
                    )}
                  </span>
                  <button
                    className="text-button"
                    onClick={() => void restartApp()}
                    disabled={restartingApp}
                    aria-busy={restartingApp}
                  >
                    {restartingApp ? <LoadingSpinner size={13} /> : null}
                    {restartingApp
                      ? tr('正在重启…', 'Restarting…', '正在重新啟動…')
                      : tr('立即重启', 'Restart now', '立即重新啟動')}
                  </button>
                </div>
              )}

              <div className="settings-storage__backups-head">
                <div>
                  <strong>{tr('最近的备份', 'Recent backups', '最近的備份')}</strong>
                  <small>
                    {tr(
                      '只保留最新 3 份；恢复后需要重新解锁数据库。',
                      'Only the latest three are kept. Unlock the database again after restoring.',
                      '只保留最新 3 份；還原後需要重新解鎖資料庫。'
                    )}
                  </small>
                </div>
                <button
                  className="icon-button icon-button--small backup-refresh"
                  onClick={() => void loadBackups()}
                  disabled={backupsLoading || restoringBackup}
                  aria-busy={backupsLoading}
                  aria-label={tr('刷新备份列表', 'Refresh backups', '重新整理備份')}
                >
                  {backupsLoading ? (
                    <LoadingSpinner size={14} />
                  ) : (
                    <RefreshCw size={14} />
                  )}
                </button>
              </div>
              {backupsLoading ? (
                <div className="backup-empty">
                  <LoadingSpinner size={18} />
                  {tr('正在读取备份…', 'Loading backups…', '正在讀取備份…')}
                </div>
              ) : backupsError ? (
                <div className="backup-empty backup-empty--error">
                  <TriangleAlert size={18} />
                  <span>{backupsError}</span>
                  <button className="button button--soft button--small" onClick={() => void loadBackups()}>
                    <RefreshCw size={13} />
                    {tr('重试', 'Retry', '重試')}
                  </button>
                </div>
              ) : backups.length === 0 ? (
                <div className="backup-empty">
                  {tr(
                    '尚无自动备份。下次启动 AutoLogin 时会创建第一份。',
                    'No automatic backups yet. The first one is created on the next launch.',
                    '尚無自動備份。下次啟動 AutoLogin 時會建立第一份。'
                  )}
                </div>
              ) : (
                <div className="backup-list">
                  {backups.map((backup, index) => (
                    <div className="backup-row" key={backup.id}>
                      <span className="backup-row__index">{String(index + 1).padStart(2, '0')}</span>
                      <div className="backup-row__identity">
                        <strong>{formatBackupTime(backup.createdAt, settings.language)}</strong>
                        <small>
                          {backup.fileName} · {formatBytes(backup.size)}
                        </small>
                      </div>
                      <button
                        className="button button--ghost button--small"
                        onClick={() => setConfirmBackup(backup)}
                      >
                        <ArchiveRestore size={14} />
                        {tr('一键恢复', 'Restore', '一鍵還原')}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <SettingsDomainCard>
              <SettingsRow
                label={tr('回收站保留天数', 'Trash retention', '資源回收筒保留天數')}
                hint={tr(
                  '回收站中的账号和书签超过保留天数后会被永久清除。',
                  'Accounts and bookmarks in the trash are permanently deleted after this period.',
                  '資源回收筒中的帳號和書籤超過保留天數後會被永久清除。'
                )}
              >
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={tr('回收站保留天数', 'Trash retention', '資源回收筒保留天數')}
                  aria-busy={trashRetentionSaving}
                >
                  {TRASH_RETENTION_OPTIONS.map((days) => (
                    <button
                      key={days}
                      type="button"
                      className={settings.trashRetentionDays === days ? 'is-active' : ''}
                      aria-pressed={settings.trashRetentionDays === days}
                      disabled={trashRetentionSaving}
                      aria-busy={
                        trashRetentionSaving && trashRetentionPending === days
                      }
                      onClick={() => void changeTrashRetention(days)}
                    >
                      {trashRetentionSaving && trashRetentionPending === days ? (
                        <LoadingSpinner size={13} />
                      ) : null}
                      {tr(`${days} 天`, `${days} days`, `${days} 天`)}
                    </button>
                  ))}
                </div>
              </SettingsRow>
            </SettingsDomainCard>
          </>
        )
      case 'about':
        return (
          <>
            <div className="settings-card about-update">
              <section className="about-hero" aria-label={tr('产品信息', 'Product information', '產品資訊')}>
                <img className="about-hero__logo" src={appLogoUrl} alt="" />
                <div className="about-hero__identity">
                  <h3>AutoLogin</h3>
                  <span className="about-hero__version">
                    {tr('当前版本', 'Current version', '目前版本')} v{about?.version ?? appVersion}
                  </span>
                </div>
                <button
                  className={'button button--soft button--small' + (checkingUpdates ? ' is-loading' : '')}
                  title={tr(
                    '从官方更新源获取版本信息，不会上传本地数据。',
                    'Check the official update source without uploading local data.',
                    '從官方更新來源取得版本資訊，不會上傳本機資料。'
                  )}
                  onClick={() => void checkUpdates()}
                  disabled={checkingUpdates}
                  aria-busy={checkingUpdates}
                >
                  {checkingUpdates ? <LoadingSpinner /> : <RefreshCw size={14} />}
                  {checkingUpdates
                    ? tr('正在检查…', 'Checking…', '正在檢查…')
                    : tr('检查更新', 'Check now', '檢查更新')}
                </button>
              </section>
              {updateResult && (
                <div className={`settings-update-status is-${updateResult.status}`}>
                  {updateResult.status === 'available' ? (
                    <Download size={16} />
                  ) : updateResult.status === 'up-to-date' ? (
                    <Check size={16} />
                  ) : (
                    <TriangleAlert size={16} />
                  )}
                  <span>
                    <strong>{updateResult.message}</strong>
                    {updateResult.latestVersion && (
                      <small>
                        {tr(
                          `当前 v${updateResult.currentVersion} · 最新 v${updateResult.latestVersion}`,
                          `Current v${updateResult.currentVersion} · Latest v${updateResult.latestVersion}`,
                          `目前 v${updateResult.currentVersion} · 最新 v${updateResult.latestVersion}`
                        )}
                      </small>
                    )}
                  </span>
                </div>
              )}
              {updateState &&
                (updateState.phase === 'available' ||
                  updateState.phase === 'downloading' ||
                  updateState.phase === 'downloaded' ||
                  updateState.phase === 'error') && (
                  <section
                    className={`settings-active-update is-${updateState.phase}`}
                    aria-label={tr('应用内更新状态', 'In-app update status', '應用程式內更新狀態')}
                  >
                    <div className="settings-active-update__summary">
                      <span className="settings-active-update__icon">
                        {updateState.phase === 'downloading' ||
                        downloadUpdateBusy ||
                        installUpdateBusy ? (
                          <LoadingSpinner size={16} />
                        ) : updateState.phase === 'downloaded' ? (
                          <Check size={16} />
                        ) : updateState.phase === 'error' ? (
                          <TriangleAlert size={16} />
                        ) : (
                          <Download size={16} />
                        )}
                      </span>
                      <span>
                        <strong>
                          {updateState.latestVersion
                            ? tr(
                                `版本 v${updateState.latestVersion}`,
                                `Version v${updateState.latestVersion}`,
                                `版本 v${updateState.latestVersion}`
                              )
                            : tr('应用更新', 'Application update', '應用程式更新')}
                        </strong>
                        <small>
                          {updateState.message ??
                            tr('更新状态已同步', 'Update status synchronized', '更新狀態已同步')}
                        </small>
                      </span>
                      {updateState.phase === 'available' && (
                        <button
                          type="button"
                          className="button button--primary button--small"
                          onClick={() => void startUpdateDownload()}
                          disabled={downloadUpdateBusy || cancelUpdateBusy || installUpdateBusy}
                          aria-busy={downloadUpdateBusy}
                        >
                          {downloadUpdateBusy ? (
                            <LoadingSpinner size={13} />
                          ) : (
                            <Download size={13} />
                          )}
                          {tr('立即更新', 'Update now', '立即更新')}
                        </button>
                      )}
                      {updateState.phase === 'downloaded' && (
                        <button
                          type="button"
                          className="button button--primary button--small"
                          onClick={() => void installDownloadedUpdate()}
                          disabled={downloadUpdateBusy || cancelUpdateBusy || installUpdateBusy}
                          aria-busy={installUpdateBusy}
                        >
                          {installUpdateBusy ? (
                            <LoadingSpinner size={13} />
                          ) : (
                            <RefreshCw size={13} />
                          )}
                          {tr('重启并安装', 'Restart and install', '重新啟動並安裝')}
                        </button>
                      )}
                    </div>
                    {(updateState.phase === 'downloading' ||
                      updateState.phase === 'downloaded') && (
                      <UpdateProgress
                        className="settings-update-progress"
                        state={updateState}
                        cancelling={cancelUpdateBusy}
                        onCancel={
                          updateState.phase === 'downloading'
                            ? () => void cancelUpdateDownload()
                            : undefined
                        }
                      />
                    )}
                  </section>
                )}
            </div>

            <details className="settings-card about-intro">
              <summary>
                {tr('功能介绍', 'Features', '功能介紹')}
                <ChevronDown aria-hidden="true" />
              </summary>
              <ul className="about-features">
                {[
                  {
                    title: tr('本地加密保险库', 'Encrypted local vault', '本機加密保險庫'),
                    copy: tr(
                      '主密码派生密钥，账号密码以 AES-256-GCM 加密保存，不上传任何服务器。',
                      'A key derived from your master password encrypts every entry with AES-256-GCM. Nothing is uploaded.',
                      '主密碼派生金鑰，帳號密碼以 AES-256-GCM 加密保存，不上傳任何伺服器。'
                    )
                  },
                  {
                    title: tr('打开网站自动登录', 'Automatic sign-in', '開啟網站自動登入'),
                    copy: tr(
                      '识别登录表单并自动填好用户名和密码，需要两步验证时也能自动补上。',
                      'Detects the login form and fills the username and password, including the second factor when needed.',
                      '辨識登入表單並自動填好使用者名稱和密碼，需要兩步驗證時也能自動補上。'
                    )
                  },
                  {
                    title: tr('离线图片验证码', 'Offline captcha solving', '離線圖片驗證碼'),
                    copy: tr(
                      '本机 ONNX 模型识别图片验证码，图片不落盘、不出本机。',
                      'An on-device ONNX model reads image captchas. The image never leaves this machine.',
                      '本機 ONNX 模型辨識圖片驗證碼，圖片不落盤、不出本機。'
                    )
                  },
                  {
                    title: tr('内置浏览器', 'Built-in browser', '內建瀏覽器'),
                    copy: tr(
                      '不用装插件，用独立会话打开站点；也可以继续用自己习惯的浏览器。',
                      'No extension needed — sites open in an isolated session, or keep using your own browser.',
                      '不用裝外掛，用獨立工作階段開啟網站；也可以繼續用自己習慣的瀏覽器。'
                    )
                  },
                  {
                    title: tr('悬浮球', 'Floating badge', '懸浮球'),
                    copy: tr(
                      '登录时浮在页面边上，随时复制当前站点的用户名、密码和 2FA 验证码。',
                      'A badge floats beside the page while you sign in, ready to copy the username, password and 2FA code.',
                      '登入時浮在頁面邊上，隨時複製目前網站的使用者名稱、密碼和 2FA 驗證碼。'
                    )
                  },
                  {
                    title: tr('多数据库与备份', 'Multiple vaults and backups', '多資料庫與備份'),
                    copy: tr(
                      '工作、个人各用一个库，各自独立密码；数据自动加密备份到本地。',
                      'Keep work and personal vaults apart, each with its own password, with automatic encrypted backups.',
                      '工作、個人各用一個庫，各自獨立密碼；資料自動加密備份到本機。'
                    )
                  }
                ].map((feature) => (
                  <li className="about-feature" key={feature.title}>
                    <div className="about-feature__text">
                      <strong>{feature.title}</strong>
                      <p>{feature.copy}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </details>
            <details className="settings-card privacy-summary">
              <summary>
                {tr('隐私与数据安全', 'Privacy and data safety', '隱私與資料安全')}
                <ChevronDown aria-hidden="true" />
              </summary>
              <ul className="privacy-points">
                {[
                  {
                    title: tr('数据只在本机', 'Stays on this device', '只留在本機'),
                    copy: tr(
                      '账号、密码与两步验证密钥只写进这台电脑上的加密文件，没有账号体系，也不做云同步。',
                      'Accounts, passwords and 2FA secrets are written only to encrypted files on this machine. No account system, no cloud sync.',
                      '帳號、密碼與兩步驗證金鑰只寫進這台電腦上的加密檔案，沒有帳號體系，也不做雲端同步。'
                    )
                  },
                  {
                    title: tr('网络访问', 'Network access', '網路存取'),
                    copy: tr(
                      '只有你主动检查更新、测试代理或打开网站时才联网，没有遥测，也没有广告追踪。',
                      'The app connects only when you check for updates, test the proxy or open a site. No telemetry, no ad tracking.',
                      '只有你主動檢查更新、測試代理或開啟網站時才連網，沒有遙測，也沒有廣告追蹤。'
                    )
                  },
                  {
                    title: tr('网站会话', 'Website sessions', '網站工作階段'),
                    copy: tr(
                      '登录用的浏览器会话由 Windows 用户级机制保护，AutoLogin 不保存站点 cookie。',
                      'Browser sessions are protected by Windows user-level mechanisms, and AutoLogin keeps no site cookies.',
                      '登入用的瀏覽器工作階段由 Windows 使用者層級機制保護，AutoLogin 不保存站點 cookie。'
                    )
                  },
                  {
                    title: tr('导出与备份', 'Exports and backups', '匯出與備份'),
                    copy: tr(
                      '导出的 CSV、整库文件和令牌备份都由你自己保管；令牌备份里是明文密钥，请放在可信位置。',
                      'Exported CSV files, vault snapshots and token backups are yours to keep; a token backup holds plain-text secrets, so store it somewhere safe.',
                      '匯出的 CSV、整庫檔案和令牌備份都由你自己保管；令牌備份裡是明文金鑰，請放在可信位置。'
                    )
                  }
                ].map((point) => (
                  <li className="privacy-point" key={point.title}>
                    <strong>{point.title}</strong>
                    <p>{point.copy}</p>
                  </li>
                ))}
              </ul>
            </details>
            <div className="privacy-summary__foot">
              <span>
                {tr(
                  '完整条款以随安装包发布的隐私说明为准。',
                  'The notice shipped with the installer is the authoritative version.',
                  '完整條款以隨安裝包發布的隱私說明為準。'
                )}
              </span>
              <button
                type="button"
                className="text-button"
                onClick={() => void openPrivacyFile()}
                disabled={openingPrivacyFile}
                aria-busy={openingPrivacyFile}
              >
                {openingPrivacyFile ? <LoadingSpinner size={13} /> : null}
                {openingPrivacyFile
                  ? tr('打开中…', 'Opening…', '開啟中…')
                  : tr('打开完整隐私说明', 'Open the full notice', '開啟完整隱私說明')}
              </button>
            </div>
          </>
        )
    }
  }

  const modules = {
    general: { label: tr('常规', 'General', '一般設定'), icon: SlidersHorizontal },
    browser: { label: tr('浏览器与登录', 'Browser & sign-in', '瀏覽器與登入'), icon: Globe2 },
    security: { label: tr('安全', 'Security', '安全'), icon: ShieldCheck },
    accounts: { label: tr('统一账号', 'Unified accounts', '統一帳號'), icon: UserRound },
    databases: { label: tr('数据库', 'Databases', '資料庫'), icon: Database },
    data: { label: tr('数据与备份', 'Data & backups', '資料與備份'), icon: FolderOpen },
    about: { label: tr('关于与更新', 'About & updates', '關於與更新'), icon: Info }
  }
  const moduleIds = Object.keys(modules) as SettingsModule[]

  function navigateSettings(event: React.KeyboardEvent<HTMLElement>): void {
    const index = moduleIds.indexOf(module)
    let next: number
    switch (event.key) {
      case 'ArrowDown':
        next = (index + 1) % moduleIds.length
        break
      case 'ArrowUp':
        next = (index + moduleIds.length - 1) % moduleIds.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = moduleIds.length - 1
        break
      default:
        return
    }
    event.preventDefault()
    const id = moduleIds[next]
    if (!id) return
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
    onModuleChange(id)
  }

  return (
    <>
      <section className="page-section settings-page settings-page--controlled settings-page--sidebar">
        <aside className="settings-side">
          <div className="settings-nav__heading">{tr('设置', 'Settings', '設定')}</div>
          <nav
            className="settings-nav"
            role="tablist"
            aria-orientation="vertical"
            onKeyDown={navigateSettings}
            aria-label={tr('设置分类', 'Settings sections', '設定分類')}
          >
            {moduleIds.map((id) => {
              const { label, icon: Icon } = modules[id]
              return (
                <button
                  type="button"
                  role="tab"
                  key={id}
                  aria-selected={module === id}
                  tabIndex={module === id ? 0 : -1}
                  aria-controls="settings-panel"
                  className={module === id ? 'is-active' : ''}
                  onClick={() => onModuleChange(id)}
                >
                  <Icon aria-hidden="true" />
                  <span>{label}</span>
                </button>
              )
            })}
          </nav>
          <div className="settings-side__footer">
            <button
              type="button"
              className="settings-reset-button"
              title={tr(
                '恢复主题、语言、缩放、复制快捷键、自动锁定、登录失败阈值、浏览器、代理、录制副本目录和分组排序的默认设置',
                'Reset theme, language, scaling, copy shortcuts, auto-lock, sign-in failure threshold, browser, proxy, recording draft folder and group order',
                '恢復主題、語言、縮放、複製快速鍵、自動鎖定、登入失敗閾值、瀏覽器、代理、錄製副本目錄和分組排序的預設設定'
              )}
              onClick={() => void resetAllSettings()}
              disabled={resettingSettings}
              aria-busy={resettingSettings}
            >
              {resettingSettings ? (
                <LoadingSpinner size={14} />
              ) : (
                <RotateCcw size={14} />
              )}
              {resettingSettings
                ? tr('正在恢复…', 'Restoring…', '正在恢復…')
                : tr('恢复默认设置', 'Restore defaults', '恢復預設設定')}
            </button>
          </div>
        </aside>

        <div className="settings-workspace">
          <header className="settings-toolbar">
            <h2 id="settings-title">{modules[module].label}</h2>
            <SettingsSearch modules={modules} onModuleChange={onModuleChange} />
          </header>
          <section
            key={module}
            id="settings-panel"
            className="settings-page__body settings-panel"
            role="tabpanel"
            aria-labelledby="settings-title"
          >
            <div className="settings-panel__body">{renderSettingsModule()}</div>
          </section>
        </div>
      </section>

      {locationConflict && (
        <Modal
          title={tr(
            '检测到旧版 AutoLogin 数据',
            'Existing AutoLogin data found',
            '偵測到舊版 AutoLogin 資料'
          )}
          onClose={() => {
            if (!locationConflictBusy) setLocationConflict(null)
          }}
          width="540px"
          className="data-location-conflict-dialog"
        >
          <div className="data-location-conflict__body">
            <p className="modal-description">
              {tr(
                '目标目录中已有 AutoLogin 数据。您希望直接加载该目录的数据，还是覆盖并迁移当前数据？',
                'The target directory already contains AutoLogin data. Load that data, or overwrite it while migrating the current data?',
                '目標目錄中已有 AutoLogin 資料。您希望直接載入該目錄的資料，還是覆蓋並遷移目前資料？'
              )}
            </p>
            <code className="data-location-conflict__path">{locationConflict.directory}</code>
            <p className="data-location-conflict__note">
              <ArchiveRestore size={15} />
              <span>
                {tr(
                  '选择覆盖后，目标目录中的旧数据会自动重命名为“旧数据备份_时间戳”，不会直接删除。',
                  'When overwriting, existing target data is renamed to “旧数据备份_时间戳” instead of being deleted.',
                  '選擇覆蓋後，目標目錄中的舊資料會自動重新命名為「旧数据备份_时间戳」，不會直接刪除。'
                )}
              </span>
            </p>
          </div>
          <div className="modal-actions data-location-conflict__actions">
            <button
              className="button button--ghost"
              onClick={() => setLocationConflict(null)}
              disabled={Boolean(locationConflictBusy)}
            >
              {tr('取消', 'Cancel', '取消')}
            </button>
            <button
              className="button button--ghost"
              onClick={() => void resolveLocationConflict('load')}
              disabled={Boolean(locationConflictBusy)}
              aria-busy={locationConflictBusy === 'load'}
            >
              {locationConflictBusy === 'load' ? (
                <LoadingSpinner size={15} />
              ) : (
                <FolderOpen size={15} />
              )}
              {locationConflictBusy === 'load'
                ? tr('正在加载…', 'Loading…', '正在載入…')
                : tr('直接加载该目录的数据', 'Load this directory', '直接載入此目錄的資料')}
            </button>
            <button
              className="button button--primary"
              onClick={() => void resolveLocationConflict('overwrite')}
              disabled={Boolean(locationConflictBusy)}
              aria-busy={locationConflictBusy === 'overwrite'}
            >
              {locationConflictBusy === 'overwrite' ? (
                <LoadingSpinner size={15} />
              ) : (
                <ArchiveRestore size={15} />
              )}
              {locationConflictBusy === 'overwrite'
                ? tr('正在迁移…', 'Migrating…', '正在遷移…')
                : tr('备份旧数据并覆盖', 'Back up and overwrite', '備份舊資料並覆蓋')}
            </button>
          </div>
        </Modal>
      )}

      {confirmBackup && (
        <ConfirmDialog
          title={tr('恢复这份备份？', 'Restore this backup?', '還原這份備份？')}
          description={tr(
            '当前保险库会被所选加密备份替换，应用随后锁定。请使用该备份对应的主密码重新解锁。恢复前的保险库副本会保留在数据目录，文件名以 vault.json.pre-restore- 开头，可能包含未加密数据，请妥善保管。',
            'The selected backup replaces the current vault and locks the app. Unlock with the backup’s master password. A pre-restore copy remains in the data folder with a vault.json.pre-restore- prefix and may contain unencrypted data; keep it secure.',
            '目前保險庫會被所選加密備份取代，應用程式隨後鎖定。請使用該備份對應的主密碼重新解鎖。還原前的保險庫副本會保留在資料目錄，檔名以 vault.json.pre-restore- 開頭，可能包含未加密資料，請妥善保管。'
          )}
          confirmLabel={tr('确认恢复', 'Restore backup', '確認還原')}
          busy={restoringBackup}
          onConfirm={() => void restoreBackup()}
          onClose={() => {
            if (!restoringBackup) setConfirmBackup(null)
          }}
        />
      )}

      {restoreLocationOpen && (
        <ConfirmDialog
          title={tr(
            '恢复默认数据目录？',
            'Restore the default data location?',
            '恢復預設資料目錄？'
          )}
          description={tr(
            '是否将现有数据迁移回默认目录？迁移完成后需要重启 AutoLogin 才能继续使用新位置。',
            'Move the existing data back to the default directory? Restart AutoLogin after the migration to use the new location.',
            '是否將現有資料遷移回預設目錄？遷移完成後需要重新啟動 AutoLogin 才能繼續使用新位置。'
          )}
          confirmLabel={tr('迁移并恢复', 'Move and restore', '遷移並恢復')}
          busy={locationBusy}
          onConfirm={() => void restoreDefaultLocation()}
          onClose={() => {
            if (!locationBusy) setRestoreLocationOpen(false)
          }}
        />
      )}

    </>
  )
}

function SettingSaveHint({
  state
}: {
  state?: { phase: SettingSavePhase; message?: string }
}): React.JSX.Element | null {
  const { tr } = useI18n()
  if (!state) return null
  const text =
    state.phase === 'saving'
      ? tr('保存中…', 'Saving…', '儲存中…')
      : state.phase === 'saved'
        ? tr('已保存', 'Saved', '已儲存')
        : tr('保存失败', 'Save failed', '儲存失敗')
  return (
    <span
      className={`setting-save-state is-${state.phase}`}
      role="status"
      aria-live="polite"
      title={state.message || text}
      aria-busy={state.phase === 'saving'}
    >
      {state.phase === 'saving' ? (
        <LoadingSpinner size={12} />
      ) : (
        <i aria-hidden="true" />
      )}
      {text}
    </span>
  )
}

function SettingsDomainCard({
  title,
  tip,
  description,
  children
}: {
  title?: string
  tip?: string
  description?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-card settings-card--domain">
      {title && <SettingsCardHeading title={title} tip={tip} description={description} />}
      <div className="settings-domain__rows">{children}</div>
    </section>
  )
}

function SettingsRow({
  label,
  hint,
  dimmed,
  children
}: {
  label: string
  hint?: string
  dimmed?: boolean
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={`settings-row${dimmed ? ' settings-row--disabled' : ''}`}>
      <div className="settings-row__label">
        <strong>{label}</strong>
        {hint && <InfoTip setting={label}>{hint}</InfoTip>}
      </div>
      <div className="settings-row__control">{children}</div>
    </div>
  )
}

function SettingsCardHeading({
  title,
  description,
  tip,
  action
}: {
  title: string
  description?: string
  tip?: React.ReactNode
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="settings-card__heading">
      <div>
        <h3>
          {title}
          {tip && <InfoTip setting={title}>{tip}</InfoTip>}
        </h3>
        {description ? <p>{description}</p> : null}
      </div>
      {action}
    </div>
  )
}


async function waitForLoadingFeedback(startedAt: number): Promise<void> {
  const remaining = 500 - (Date.now() - startedAt)
  if (remaining > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, remaining))
  }
}

const HUD_LOGO_MAX_SOURCE_BYTES = 8 * 1024 * 1024

function formatBytes(value: number): string {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`
  return `${(value / (1024 * 1024)).toFixed(1)} MB`
}

function formatBackupTime(value: string, language: AppLanguage): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(
    language === 'en' ? 'en-US' : language === 'zh-TW' ? 'zh-TW' : 'zh-CN',
    {
      dateStyle: 'medium',
      timeStyle: 'short'
    }
  ).format(date)
}
