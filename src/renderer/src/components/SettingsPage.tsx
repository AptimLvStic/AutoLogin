import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Notify } from './Toast'
import {
  ArchiveRestore,
  Check,
  CircleDot,
  Database,
  Download,
  FolderOpen,
  Globe2,
  Info,
  KeyRound,
  Keyboard,
  Languages,
  LoaderCircle,
  Monitor,
  Moon,
  Network,
  RefreshCw,
  RotateCcw,
  ScanText,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TriangleAlert,
  Type,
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
  type ProxySettings,
  type ProxyTestResult,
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
import { UpdateProgress } from './UpdateDialog'
import { LoadingSpinner } from './LoadingSpinner'
import { ThemedSelect } from './ThemedSelect'
import appLogoUrl from '../assets/app-logo.png'

export type SettingsModule =
  | 'general'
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
  const [recordingDraftBusy, setRecordingDraftBusy] = useState(false)
  const [openingRecordingDraftDirectory, setOpeningRecordingDraftDirectory] =
    useState(false)
  const [restartingApp, setRestartingApp] = useState(false)
  const [privacyOpen, setPrivacyOpen] = useState(false)
  const [openingPrivacyFile, setOpeningPrivacyFile] = useState(false)
  const privacyRef = useRef<HTMLDivElement | null>(null)
  const privacyPopoverRef = useRef<HTMLDivElement | null>(null)
  const [privacyAnchor, setPrivacyAnchor] = useState<{
    left: number
    top: number
    placement: 'below' | 'above'
  } | null>(null)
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
  const scaleSaveTimer = useRef<number | null>(null)
  const fontSizeSaveTimer = useRef<number | null>(null)
  const hudLogoInputRef = useRef<HTMLInputElement | null>(null)
  const [hudLogoBusy, setHudLogoBusy] = useState(false)
  const [saveStates, setSaveStates] = useState<
    Record<string, { phase: SettingSavePhase; message?: string }>
  >({})
  const saveTimers = useRef<Record<string, number>>({})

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
    if (!(await saveInstant({ hudLogo: '' }))) return
    notify(
      'success',
      tr('已恢复软件默认图标', 'Back to the app logo', '已恢復軟體預設圖示')
    )
  }

  useEffect(() => {
    setAutoLock(settings.autoLockMinutes)
  }, [settings.autoLockMinutes])

  useEffect(() => {
    setInterfaceScale(interfaceScaleActualToDisplay(settings.interfaceScale))
    setFontSizeScale(settings.fontSizeScale)
    setProxy(settings.proxy)
  }, [settings.fontSizeScale, settings.interfaceScale, settings.proxy])

  useEffect(() => {
    return () => {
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
    await changeFontSize(100)
  }

  async function updateCopyShortcut(enabled: boolean): Promise<void> {
    await saveInstant({ accountCopyShortcutEnabled: enabled })
  }

  async function changeDefaultLoginBrowser(
    loginBrowser: AppSettings['defaultLoginBrowser']
  ): Promise<void> {
    await saveInstant({ defaultLoginBrowser: loginBrowser })
  }

  async function changePureBrowserMode(enabled: boolean): Promise<void> {
    await saveInstant({ pureBrowserMode: enabled })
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

  async function captureCopyShortcut(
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
    await saveInstant({ accountCopyShortcut: shortcut })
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
          themePreset: DEFAULT_APP_SETTINGS.themePreset,
          customTheme: DEFAULT_APP_SETTINGS.customTheme,
          interfaceScale: DEFAULT_APP_SETTINGS.interfaceScale,
          fontSizeScale: DEFAULT_APP_SETTINGS.fontSizeScale,
          accountCopyShortcutEnabled: DEFAULT_APP_SETTINGS.accountCopyShortcutEnabled,
          accountCopyShortcut: DEFAULT_APP_SETTINGS.accountCopyShortcut,
          proxy: DEFAULT_APP_SETTINGS.proxy,
          recordingDraftDirectory: DEFAULT_APP_SETTINGS.recordingDraftDirectory,
          defaultLoginBrowser: DEFAULT_APP_SETTINGS.defaultLoginBrowser,
          pureBrowserMode: DEFAULT_APP_SETTINGS.pureBrowserMode,
          groupOrder: []
        },
        translate(
          settings.language,
          '所有设置已恢复默认',
          'All settings reset to defaults.',
          '所有設定已恢復預設'
        )
      )
    } finally {
      setResettingSettings(false)
    }
  }

  useEffect(() => {
    if (!privacyOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      if (event.target instanceof Node) {
        if (privacyRef.current?.contains(event.target)) return
        if (privacyPopoverRef.current?.contains(event.target)) return
      }
      setPrivacyOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setPrivacyOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [privacyOpen])

  // 隐私气泡用 portal 挂到 body 上做 fixed 定位：不会被卡片裁切，也不参与页面排版。
  useLayoutEffect(() => {
    if (!privacyOpen) {
      setPrivacyAnchor(null)
      return
    }
    const reposition = (): void => {
      const trigger = privacyRef.current?.querySelector<HTMLElement>('.settings-privacy__trigger')
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const width = Math.min(360, window.innerWidth - 32)
      const left = Math.min(
        Math.max(12, rect.left),
        Math.max(12, window.innerWidth - width - 12)
      )
      const height = privacyPopoverRef.current?.offsetHeight || 190
      const fitsBelow = rect.bottom + 11 + height + 12 <= window.innerHeight
      setPrivacyAnchor({
        left,
        top: fitsBelow ? rect.bottom + 11 : rect.top - height - 11,
        placement: fitsBelow ? 'below' : 'above'
      })
    }
    reposition()
    const scroller = document.querySelector('.settings-page__body')
    window.addEventListener('resize', reposition)
    scroller?.addEventListener('scroll', reposition, { passive: true })
    return () => {
      window.removeEventListener('resize', reposition)
      scroller?.removeEventListener('scroll', reposition)
    }
  }, [privacyOpen])

  // 气泡渲染完才知道真实高度：向上弹时按实测高度再校一次位置。
  useLayoutEffect(() => {
    if (!privacyOpen || !privacyAnchor || privacyAnchor.placement !== 'above') return
    const popover = privacyPopoverRef.current
    const trigger = privacyRef.current?.querySelector<HTMLElement>('.settings-privacy__trigger')
    if (!popover || !trigger) return
    const top = trigger.getBoundingClientRect().top - popover.offsetHeight - 11
    if (Math.abs(privacyAnchor.top - top) < 1) return
    setPrivacyAnchor((prev) => (prev && prev.placement === 'above' ? { ...prev, top } : prev))
  }, [privacyOpen, privacyAnchor])

  async function chooseLocation(): Promise<void> {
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
    if (!dataLocation || dataLocation.isDefault || locationBusy) return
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
    if (openingDataLocation) return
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

  async function chooseBackupLocation(): Promise<void> {
    if (choosingBackupLocation) return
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
    if (openingBackupLocation) return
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
    if (choosingBackupLocation || !backupLocation) return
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
    if (recordingDraftBusy) return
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
    if (recordingDraftBusy || !settings.recordingDraftDirectory) return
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
    if (openingRecordingDraftDirectory) return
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
    if (!confirmBackup) return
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

  const settingsModules: Array<[SettingsModule, string]> = [
    ['general', tr('常规', 'General', '一般設定')],
    ['accounts', tr('账号管理', 'Accounts', '帳號管理')],
    ['databases', tr('数据库', 'Databases', '資料庫')],
    ['data', tr('数据与备份', 'Data & backups', '資料與備份')],
    ['about', tr('关于与更新', 'About & updates', '關於與更新')]
  ]
  return (
    <>
      <section className="page-section settings-page settings-page--controlled">
        <div className="settings-page__sticky">
          <nav
            className="settings-tabs"
            role="tablist"
            aria-label={tr('设置分类', 'Settings sections', '設定分類')}
          >
            {settingsModules.map(([nextModule, label]) => (
              <button
                type="button"
                role="tab"
                key={nextModule}
                aria-selected={module === nextModule}
                className={module === nextModule ? 'is-active' : ''}
                onClick={() => onModuleChange(nextModule)}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        <div className="settings-page__body">
        {module === 'general' && (
          <SettingsPanel
            icon={<SlidersHorizontal size={18} />}
            title={tr('常规', 'General', '一般設定')}
            description={tr(
              '控制浏览器、外观、快捷键和网络代理等全局默认配置。',
              'Control global defaults such as browser, appearance, shortcuts and the network proxy.',
              '控制瀏覽器、外觀、快速鍵和網路代理等全域預設設定。'
            )}
          >
            <SettingsDomainCard
              icon={<Monitor size={16} />}
              title={tr('浏览器', 'Browser', '瀏覽器')}
              description={tr(
                '新建和导入账号时，默认用什么方式登录。',
                'The default way to sign in for new and imported accounts.',
                '新建和匯入帳號時，預設用什麼方式登入。'
              )}
            >
              <SettingsRow
                label={tr('默认登录方式', 'Default browser', '預設登入方式')}
                hint={tr(
                  '内嵌的不用切窗口；独立的能用已装好的扩展。',
                  'Built-in stays in the window; standalone can use installed extensions.',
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
                label={tr('纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式')}
                hint={tr(
                  '关闭扩展、后台组件、翻译弹窗与崩溃恢复提示。个别站点必须靠扩展登录时才需要关掉。',
                  'Turns off extensions, background components, translate prompts and crash-restore bubbles. Only switch it off when a site requires extensions.',
                  '關閉擴充功能、背景元件、翻譯提示與當機還原提示。只有個別站點必須靠擴充功能登入時才需要關掉。'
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

            </SettingsDomainCard>

            <SettingsDomainCard
              icon={<CircleDot size={16} />}
              title={tr('悬浮球', 'Floating badge', '懸浮球')}
              description={tr(
                '桌面上那个圆形小图标，以及它跟网页的联动。',
                'The round badge on your desktop and how it follows the page you are on.',
                '桌面上那個圓形小圖示，以及它跟網頁的連動。'
              )}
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
                  '默认用软件 logo。想换的话选一张图片（建议正方形），会自动缩到 192px 存进保险库。',
                  'The app logo by default. Pick your own square image and it is scaled to 192px and stored in the vault.',
                  '預設用軟體 logo。想換的話選一張圖片（建議正方形），會自動縮到 192px 存進保險庫。'
                )}
                dimmed={!settings.hudEnabled}
              >
                <div className="hud-logo-picker">
                  <span className="hud-logo-picker__preview">
                    <img src={settings.hudLogo || appLogoUrl} alt="" />
                  </span>
                  <button
                    type="button"
                    className="button button--soft button--small"
                    onClick={() => hudLogoInputRef.current?.click()}
                    disabled={hudLogoBusy}
                  >
                    {hudLogoBusy
                      ? tr('处理中…', 'Working…', '處理中…')
                      : tr('选择图片', 'Choose image', '選擇圖片')}
                  </button>
                  {settings.hudLogo ? (
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => void resetHudLogo()}
                    >
                      {tr('恢复默认', 'Use the app logo', '恢復預設')}
                    </button>
                  ) : null}
                  <input
                    ref={hudLogoInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/bmp"
                    className="hud-logo-picker__input"
                    onChange={(event) => void pickHudLogo(event.target.files?.[0])}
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

            <SettingsDomainCard
              icon={<ScanText size={16} />}
              title={tr('验证码', 'Captchas', '驗證碼')}
              description={tr(
                '页面上出现图形验证码时，交给内置的离线模型认字。',
                'Hand picture captchas to the built-in offline model.',
                '頁面上出現圖形驗證碼時，交給內建的離線模型辨識。'
              )}
            >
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

            <SettingsDomainCard
              icon={<Sun size={16} />}
              title={tr('外观', 'Appearance', '外觀')}
              description={tr(
                '主题、语言、界面缩放和文字大小都在这里。',
                'Theme, language, interface scale and text size.',
                '主題、語言、介面縮放和文字大小都在這裡。'
              )}
              footer={
                <p className="settings-note">
                  <Info size={14} />
                  <span>
                    {tr(
                      '两个滑块的区别：界面缩放会带着输入框、按钮一起变大；文字大小只放大文字。想把界面整体放大用上面的。',
                      'Difference: interface scale grows inputs and buttons too; text size enlarges text only. Use the upper slider to make the whole app bigger.',
                      '兩個滑桿的差別：介面縮放會連輸入框、按鈕一起變大；文字大小只放大文字。想放大整個介面請用上面那個。'
                    )}
                  </span>
                </p>
              }
            >
              <SettingsRow label={tr('主题', 'Theme', '主題')}>
                <div
                  className="segmented-control"
                  role="group"
                  aria-label={tr('主题', 'Theme', '主題')}
                >
                  <button
                    type="button"
                    className={settings.colorMode === 'light' ? 'is-active' : ''}
                    onClick={() => void changeColorMode('light')}
                  >
                    <Sun size={13} />
                    {tr('亮色', 'Light', '亮色')}
                  </button>
                  <button
                    type="button"
                    className={settings.colorMode === 'dark' ? 'is-active' : ''}
                    onClick={() => void changeColorMode('dark')}
                  >
                    <Moon size={13} />
                    {tr('暗色', 'Dark', '暗色')}
                  </button>
                  <button
                    type="button"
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
                  '整体放大窗口与控件。范围 70%–115%。',
                  'Scales the whole window and its controls. Range 70%–115%.',
                  '整體放大視窗與控制項。範圍 70%–115%。'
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
                  onClick={() => void resetFontSize()}
                  title={tr('恢复默认文字大小', 'Reset text size', '恢復預設文字大小')}
                  aria-label={tr('恢复默认文字大小', 'Reset text size', '恢復預設文字大小')}
                >
                  <RotateCcw size={13} />
                </button>
              </SettingsRow>
            </SettingsDomainCard>

            <SettingsDomainCard
              icon={<Keyboard size={16} />}
              title={tr('快捷键', 'Keyboard shortcuts', '快速鍵')}
              description={tr(
                '只管 AutoLogin 内部，不占用系统快捷键。',
                'Only inside AutoLogin; system shortcuts stay untouched.',
                '只管 AutoLogin 內部，不佔用系統快速鍵。'
              )}
            >
              <SettingsRow
                label={tr('启用内部快捷键', 'Enable shortcuts', '啟用內部快速鍵')}
                hint={tr(
                  '默认关闭。开启后下面各项才生效。',
                  'Off by default. The copy row below only works when this is on.',
                  '預設關閉。開啟後下面各項才生效。'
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
                label={tr('复制账号', 'Copy accounts', '複製帳號')}
                hint={tr(
                  '复制后按 Ctrl+V 粘贴账号密码。',
                  'After copying, press Ctrl+V to paste accounts.',
                  '複製後按 Ctrl+V 貼上帳號密碼。'
                )}
                dimmed={!settings.accountCopyShortcutEnabled}
              >
                <input
                  className="shortcut-capture-input"
                  value={displayKeyboardShortcut(settings.accountCopyShortcut)}
                  readOnly
                  disabled={!settings.accountCopyShortcutEnabled}
                  onKeyDown={(event) => void captureCopyShortcut(event)}
                  onFocus={(event) => event.currentTarget.select()}
                  aria-label={tr('账号复制快捷键', 'Account copy shortcut', '帳號複製快速鍵')}
                  title={tr(
                    '点击后按下新的组合键',
                    'Click and press a new key combination',
                    '點擊後按下新的組合鍵'
                  )}
                />
              </SettingsRow>
            </SettingsDomainCard>

            <section className="settings-card settings-card--domain proxy-card">
              <SettingsCardHeading
                icon={<Network size={16} />}
                title={tr('代理模式', 'Proxy mode', '代理模式')}
                description={tr(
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
                    >
                      {proxySaving ? (
                        <LoaderCircle size={15} className="spin" />
                      ) : (
                        <Check size={15} />
                      )}
                      {proxySaving
                        ? tr('保存中…', 'Saving…', '儲存中…')
                        : tr('保存', 'Save', '儲存')}
                    </button>
                  </div>
                </div>
              </div>
            </section>
            <SettingsDomainCard
              icon={<ShieldCheck size={16} />}
              title={tr('安全', 'Security', '安全')}
              description={tr(
                '没人操作时自动把内容藏起来，网页登录状态不受影响。',
                'Hide vault contents when idle; website logins stay signed in.',
                '沒人操作時自動把內容藏起來，網頁登入狀態不受影響。'
              )}
            >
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
                      onClick={() => void changeAutoLock(minutes)}
                    >
                      {tr(`${minutes} 分钟`, `${minutes} min`, `${minutes} 分鐘`)}
                    </button>
                  ))}
                </div>
              </SettingsRow>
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
                  `对新建的数据库生效：${kdfParamsFor(settings.databaseCrypto.kdf).memoryKiB / 1024} MiB 内存 · ${kdfParamsFor(settings.databaseCrypto.kdf).iterations} 轮。已有数据库在「数据库」页的「⋯」里可以单独切换。`,
                  `Applies to new databases: ${kdfParamsFor(settings.databaseCrypto.kdf).memoryKiB / 1024} MiB memory · ${kdfParamsFor(settings.databaseCrypto.kdf).iterations} rounds. Existing databases can be switched from the "⋯" menu on the Databases page.`,
                  `對新建的資料庫生效：${kdfParamsFor(settings.databaseCrypto.kdf).memoryKiB / 1024} MiB 記憶體 · ${kdfParamsFor(settings.databaseCrypto.kdf).iterations} 輪。已有資料庫在「資料庫」頁的「⋯」裡可以單獨切換。`
                )}
              </p>
            </SettingsDomainCard>


            <div className="settings-card settings-card--split">
              <div>
                <h4>{tr('重置默认配置', 'Reset defaults', '重設預設設定')}</h4>
                <p>
                  {tr(
                    '恢复亮色主题、简体中文、100% 界面缩放、100% 文字大小、10 分钟自动锁定和直连网络。',
                    'Restore the light theme, Simplified Chinese, 100% interface scale, 100% text size, a 10-minute auto-lock and direct networking.',
                    '恢復亮色主題、簡體中文、100% 介面縮放、100% 文字大小、10 分鐘自動鎖定和直連網路。'
                  )}
                </p>
              </div>
              <button
                type="button"
                className="reset-setting-button"
                onClick={() => void resetAllSettings()}
                disabled={resettingSettings}
              >
                {resettingSettings ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <RotateCcw size={15} />
                )}
                {resettingSettings
                  ? tr('正在恢复…', 'Restoring…', '正在恢復…')
                  : tr('恢复默认设置', 'Restore defaults', '恢復預設設定')}
              </button>
            </div>

          </SettingsPanel>
        )}

        {module === 'accounts' && (
          <SettingsPanel
            icon={<UserRound size={18} />}
            title={tr('账号管理', 'Accounts', '帳號管理')}
            description={tr(
              '统一账号跨站点复用一份凭据；引用它的账号不再复制密码。',
              'Unified accounts share one credential across sites; referencing accounts no longer copy the password.',
              '統一帳號跨站點重用一份憑證；引用它的帳號不再複製密碼。'
            )}
          >
            <div className="settings-card">
              <IdentityManager tabId={activeTabId} notify={notify} />
            </div>
          </SettingsPanel>
        )}

        {module === 'databases' && (
          <SettingsPanel
            icon={<Database size={18} />}
            title={tr('数据库', 'Databases', '資料庫')}
            description={tr(
              '管理标签条与启动页里出现的库：固定、移除、在文件夹中查看，并决定启动时是否恢复上次的库。',
              'Manage the databases shown in the tab bar and start screen: pin, remove, reveal on disk, and decide whether to restore the last one.',
              '管理標籤條與啟動頁裡出現的資料庫：固定、移除、在資料夾中檢視，並決定啟動時是否恢復上次的資料庫。'
            )}
          >
            <DatabaseSettings
              settings={settings}
              onSettingsChange={onSettingsChange}
              onDatabasesChanged={onDatabasesChanged}
              onVaultStatusChange={onVaultStatusChange}
              onUnlockDatabase={onUnlockDatabase}
              notify={notify}
            />
          </SettingsPanel>
        )}

        {module === 'data' && (
          <SettingsPanel
            icon={<Database size={18} />}
            title={tr('数据与备份', 'Data and backups', '資料與備份')}
            description={tr(
              '管理本地数据目录和启动时的自动备份。账号导入与配置导出已移至账号标签栏。',
              'Manage the local data directory and startup backups. Account import and configuration export are available from the account tab bar.',
              '管理本機資料目錄和啟動時的自動備份。帳號匯入與設定匯出已移至帳號標籤列。'
            )}
          >
            <div className="settings-card">
              <SettingsCardHeading
                icon={<FolderOpen size={17} />}
                title={tr('数据保存位置', 'Data location', '資料儲存位置')}
                tip={tr(
                  '保险库、账号配置、登录日志和浏览器会话都保存在此目录；自动备份可单独设置。',
                  'The vault, accounts, logs and browser sessions are stored here; automatic backups can use a separate folder.',
                  '保險庫、帳號設定、登入日誌和瀏覽器工作階段都儲存在此目錄；自動備份可單獨設定。'
                )}
              />
              <div className="settings-location">
                <code>
                  {dataLocationLoading
                    ? tr('正在读取…', 'Loading…', '正在讀取…')
                    : dataLocationError
                      ? tr('读取失败', 'Could not load', '讀取失敗')
                      : dataLocation?.directory}
                </code>
                {dataLocation && !dataLocationError && (
                  <span className="settings-location__badge">
                    {dataLocation.isDefault
                      ? tr('默认位置', 'Default', '預設位置')
                      : tr('自定义位置', 'Custom', '自訂位置')}
                  </span>
                )}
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
                  >
                    {restartingApp ? (
                      <LoaderCircle size={13} className="spin" />
                    ) : null}
                    {restartingApp
                      ? tr('正在重启…', 'Restarting…', '正在重新啟動…')
                      : tr('立即重启', 'Restart now', '立即重新啟動')}
                  </button>
                </div>
              )}
              <div className="settings-inline-actions settings-location-actions">
                <button
                  className={`button button--soft button--small${locationBusy ? ' is-loading' : ''}`}
                  onClick={() => void chooseLocation()}
                  disabled={locationBusy}
                  aria-busy={locationBusy}
                >
                  {locationBusy ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <FolderOpen size={15} />
                  )}
                  {locationBusy
                    ? tr('正在迁移…', 'Moving…', '正在遷移…')
                    : tr('更改位置', 'Change location', '變更位置')}
                </button>
                <button
                  className="button button--ghost button--small"
                  onClick={() => void openDataLocation()}
                  disabled={openingDataLocation || dataLocationLoading || Boolean(dataLocationError)}
                  aria-busy={openingDataLocation}
                >
                  {openingDataLocation ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <FolderOpen size={15} />
                  )}
                  {openingDataLocation
                    ? tr('打开中…', 'Opening…', '開啟中…')
                    : tr('打开目录', 'Open folder', '開啟目錄')}
                </button>
                <button
                  type="button"
                  className="reset-setting-button"
                  onClick={() => setRestoreLocationOpen(true)}
                  disabled={locationBusy || !dataLocation || dataLocation.isDefault}
                >
                  <RotateCcw size={14} />
                  {tr('恢复默认位置', 'Restore default location', '恢復預設位置')}
                </button>
              </div>
            </div>

            <div className="settings-card">
              <SettingsCardHeading
                icon={<ArchiveRestore size={17} />}
                title={tr(
                  '录制副本保存位置',
                  'Recording draft location',
                  '錄製副本儲存位置'
                )}
                tip={tr(
                  '录制流程在保存完成前会先写入一份副本，保存异常时可在重启后自动补回。留空时使用数据目录下的 pending-recipes 文件夹。',
                  'A draft copy is written before saving completes, so it can be recovered after a restart if saving fails. Leave empty to use the pending-recipes folder in the data directory.',
                  '錄製流程在儲存完成前會先寫入一份副本，儲存異常時可在重新啟動後自動補回。留空時使用資料目錄下的 pending-recipes 資料夾。'
                )}
              />
              <div className="settings-location">
                <code>
                  {settings.recordingDraftDirectory ||
                    (dataLocation?.directory
                      ? `${dataLocation.directory.replace(/[\\/]+$/, '')}\\pending-recipes`
                      : tr(
                          '数据目录\\pending-recipes',
                          'Data directory\\pending-recipes',
                          '資料目錄\\pending-recipes'
                        ))}
                </code>
                <span className="settings-location__badge">
                  {settings.recordingDraftDirectory
                    ? tr('自定义位置', 'Custom', '自訂位置')
                    : tr('默认位置', 'Default', '預設位置')}
                </span>
              </div>
              <div className="settings-inline-actions settings-location-actions">
                <button
                  className={`button button--soft button--small${recordingDraftBusy ? ' is-loading' : ''}`}
                  onClick={() => void chooseRecordingDraftDirectory()}
                  disabled={recordingDraftBusy}
                  aria-busy={recordingDraftBusy}
                >
                  {recordingDraftBusy ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <FolderOpen size={15} />
                  )}
                  {recordingDraftBusy
                    ? tr('正在保存…', 'Saving…', '正在儲存…')
                    : tr('更改位置', 'Change location', '變更位置')}
                </button>
                <button
                  className="button button--ghost button--small"
                  onClick={() => void openRecordingDraftDirectory()}
                  disabled={openingRecordingDraftDirectory || recordingDraftBusy}
                  aria-busy={openingRecordingDraftDirectory}
                >
                  {openingRecordingDraftDirectory ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <FolderOpen size={15} />
                  )}
                  {openingRecordingDraftDirectory
                    ? tr('打开中…', 'Opening…', '開啟中…')
                    : tr('打开目录', 'Open folder', '開啟目錄')}
                </button>
                <button
                  type="button"
                  className="reset-setting-button"
                  onClick={() => void resetRecordingDraftDirectory()}
                  disabled={recordingDraftBusy || !settings.recordingDraftDirectory}
                >
                  <RotateCcw size={14} />
                  {tr('恢复默认位置', 'Restore default', '恢復預設位置')}
                </button>
              </div>
            </div>

            <div className="settings-card backup-card">
              <SettingsCardHeading
                icon={<ArchiveRestore size={17} />}
                title={tr('自动备份', 'Automatic backups', '自動備份')}
                tip={tr(
                  '每次启动软件时静默备份当前加密保险库，滚动保留最新 3 份。可单独选择保存位置，已有备份不会随目录切换移动。',
                  'The encrypted vault is backed up silently on every app launch, keeping the latest three copies. You can choose a separate location; existing backups stay in the previous folder.',
                  '每次啟動軟體時靜默備份目前加密保險庫，滾動保留最新 3 份。可單獨選擇儲存位置，既有備份不會隨目錄切換移動。'
                )}
                action={
                  <button
                    className="icon-button icon-button--small backup-refresh"
                    onClick={() => void loadBackups()}
                    disabled={backupsLoading}
                    aria-label={tr('刷新备份列表', 'Refresh backups', '重新整理備份')}
                  >
                    <RefreshCw size={14} className={backupsLoading ? 'spin' : ''} />
                  </button>
                }
              />
              <div className="settings-location">
                <code>
                  {backupLocationLoading
                    ? tr('正在读取…', 'Loading…', '正在讀取…')
                    : backupLocationError
                      ? tr('读取失败', 'Could not load', '讀取失敗')
                      : backupLocation?.directory}
                </code>
                {backupLocation && !backupLocationError && (
                  <span className="settings-location__badge">
                    {backupLocation.isDefault
                      ? tr('默认位置', 'Default', '預設位置')
                      : tr('自定义位置', 'Custom', '自訂位置')}
                  </span>
                )}
              </div>
              {backupLocationError && (
                <div className="settings-notice settings-notice--error">
                  <TriangleAlert size={16} />
                  <span>{backupLocationError}</span>
                  <button className="text-button" onClick={() => void loadSettingsInfo()}>
                    {tr('重试', 'Retry', '重試')}
                  </button>
                </div>
              )}
              <div className="settings-inline-actions settings-location-actions">
                <button
                  className={`button button--soft button--small${choosingBackupLocation ? ' is-loading' : ''}`}
                  onClick={() => void chooseBackupLocation()}
                  disabled={choosingBackupLocation || backupLocationLoading}
                  aria-busy={choosingBackupLocation}
                >
                  {choosingBackupLocation ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <FolderOpen size={15} />
                  )}
                  {choosingBackupLocation
                    ? tr('正在保存…', 'Saving…', '正在儲存…')
                    : tr('更改位置', 'Change location', '變更位置')}
                </button>
                <button
                  className="button button--ghost button--small"
                  onClick={() => void openBackupLocation()}
                  disabled={
                    openingBackupLocation ||
                    backupLocationLoading ||
                    Boolean(backupLocationError)
                  }
                  aria-busy={openingBackupLocation}
                >
                  {openingBackupLocation ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <FolderOpen size={15} />
                  )}
                  {openingBackupLocation
                    ? tr('打开中…', 'Opening…', '開啟中…')
                    : tr('打开目录', 'Open folder', '開啟目錄')}
                </button>
                <button
                  type="button"
                  className="reset-setting-button"
                  onClick={() => void restoreDefaultBackupLocation()}
                  disabled={
                    choosingBackupLocation ||
                    !backupLocation ||
                    backupLocation.isDefault
                  }
                >
                  <RotateCcw size={14} />
                  {tr('恢复默认位置', 'Restore default', '恢復預設位置')}
                </button>
              </div>
              {backupsLoading ? (
                <div className="backup-empty">
                  <LoaderCircle size={18} className="spin" />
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
          </SettingsPanel>
        )}

        {module === 'about' && (
          <SettingsPanel
            icon={<Info size={18} />}
            title={tr('关于与更新', 'About & updates', '關於與更新')}
            description={tr(
              '版本信息、产品介绍与更新检查。',
              'Version, product overview and update checks.',
              '版本資訊、產品介紹與更新檢查。'
            )}
          >
            <section className="about-hero" aria-label={tr('产品信息', 'Product information', '產品資訊')}>
              <span className="about-hero__glow" aria-hidden="true" />
              <div className="about-hero__brand">
                <span className="about-hero__logo">
                  <img src={appLogoUrl} alt="" />
                </span>
                <div className="about-hero__identity">
                  <h2>AutoLogin</h2>
                  <p>
                    {tr(
                      '本地优先的密码保险库：账号、密码和两步验证都加密保存在这台电脑上，打开网站就能自动登录。',
                      'A local-first password vault. Accounts, passwords and 2FA live encrypted on this device, and sites sign in for you.',
                      '本機優先的密碼保險庫：帳號、密碼和兩步驗證都加密保存在這台電腦上，開啟網站就能自動登入。'
                    )}
                  </p>
                  <div className="about-hero__chips">
                    <span className="about-chip about-chip--version">v{about?.version ?? appVersion}</span>
                    <span className="about-chip">
                      <Monitor size={12} />
                      {about ? platformLabel(about.platform) : 'Windows'}
                    </span>
                    <span className="about-chip">
                      <ShieldCheck size={12} />
                      {tr('离线运行 · 不含遥测', 'Offline · no telemetry', '離線執行 · 不含遙測')}
                    </span>
                  </div>
                </div>
              </div>
              <span className="about-hero__seal" aria-hidden="true">
                <ShieldCheck size={44} strokeWidth={1.5} />
              </span>
            </section>

            <div className="settings-card about-intro">
              <SettingsCardHeading
                icon={<Sparkles size={17} />}
                title={tr('AutoLogin 能做什么', 'What AutoLogin does', 'AutoLogin 能做什麼')}
                description={tr(
                  '一个入口管住所有网站账号，数据始终留在本机。',
                  'One place for every site account, with the data kept on this device.',
                  '一個入口管理所有網站帳號，資料始終留在本機。'
                )}
              />
              <ul className="about-features">
                {[
                  {
                    icon: <ShieldCheck size={16} />,
                    title: tr('本地加密保险库', 'Encrypted local vault', '本機加密保險庫'),
                    copy: tr(
                      '主密码派生密钥，账号密码以 AES-256-GCM 加密保存，不上传任何服务器。',
                      'A key derived from your master password encrypts every entry with AES-256-GCM. Nothing is uploaded.',
                      '主密碼派生金鑰，帳號密碼以 AES-256-GCM 加密保存，不上傳任何伺服器。'
                    )
                  },
                  {
                    icon: <KeyRound size={16} />,
                    title: tr('打开网站自动登录', 'Automatic sign-in', '開啟網站自動登入'),
                    copy: tr(
                      '识别登录表单并自动填好用户名和密码，需要两步验证时也能自动补上。',
                      'Detects the login form and fills the username and password, including the second factor when needed.',
                      '辨識登入表單並自動填好使用者名稱和密碼，需要兩步驗證時也能自動補上。'
                    )
                  },
                  {
                    icon: <ScanText size={16} />,
                    title: tr('离线图片验证码', 'Offline captcha solving', '離線圖片驗證碼'),
                    copy: tr(
                      '本机 ONNX 模型识别图片验证码，图片不落盘、不出本机。',
                      'An on-device ONNX model reads image captchas. The image never leaves this machine.',
                      '本機 ONNX 模型辨識圖片驗證碼，圖片不落盤、不出本機。'
                    )
                  },
                  {
                    icon: <Globe2 size={16} />,
                    title: tr('内置浏览器', 'Built-in browser', '內建瀏覽器'),
                    copy: tr(
                      '不用装插件，用独立会话打开站点；也可以继续用自己习惯的浏览器。',
                      'No extension needed — sites open in an isolated session, or keep using your own browser.',
                      '不用裝外掛，用獨立工作階段開啟網站；也可以繼續用自己習慣的瀏覽器。'
                    )
                  },
                  {
                    icon: <CircleDot size={16} />,
                    title: tr('悬浮球', 'Floating badge', '懸浮球'),
                    copy: tr(
                      '登录时浮在页面边上，随时复制当前站点的用户名、密码和 2FA 验证码。',
                      'A badge floats beside the page while you sign in, ready to copy the username, password and 2FA code.',
                      '登入時浮在頁面邊上，隨時複製目前網站的使用者名稱、密碼和 2FA 驗證碼。'
                    )
                  },
                  {
                    icon: <Database size={16} />,
                    title: tr('多数据库与备份', 'Multiple vaults and backups', '多資料庫與備份'),
                    copy: tr(
                      '工作、个人各用一个库，各自独立密码；数据自动加密备份到本地。',
                      'Keep work and personal vaults apart, each with its own password, with automatic encrypted backups.',
                      '工作、個人各用一個庫，各自獨立密碼；資料自動加密備份到本機。'
                    )
                  }
                ].map((feature) => (
                  <li className="about-feature" key={feature.title}>
                    <span className="about-feature__icon" aria-hidden="true">
                      {feature.icon}
                    </span>
                    <div className="about-feature__text">
                      <strong>{feature.title}</strong>
                      <p>{feature.copy}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>

            <div className="settings-card">
              <SettingsCardHeading
                icon={<RefreshCw size={17} />}
                title={tr('版本与更新', 'Version and updates', '版本與更新')}
                description={tr(
                  '从官方更新源获取版本信息，不会上传任何本地数据。',
                  'Read version information from the official update source without uploading local data.',
                  '從官方更新來源取得版本資訊，不會上傳任何本機資料。'
                )}
                action={
                  <button
                    className={'button button--soft button--small' + (checkingUpdates ? ' is-loading' : '')}
                    onClick={() => void checkUpdates()}
                    disabled={checkingUpdates}
                    aria-busy={checkingUpdates}
                  >
                    {checkingUpdates ? <LoadingSpinner /> : <RefreshCw size={14} />}
                    {checkingUpdates
                      ? tr('正在检查…', 'Checking…', '正在檢查…')
                      : tr('检查更新', 'Check now', '檢查更新')}
                  </button>
                }
              />
              <div className="about-meta">
                <div className="about-meta__row">
                  <span>{tr('当前版本', 'Current version', '目前版本')}</span>
                  <strong>v{about?.version ?? appVersion}</strong>
                </div>
                <div className="about-meta__row">
                  <span>{tr('平台', 'Platform', '平台')}</span>
                  <strong>{about ? platformLabel(about.platform) : 'Windows'}</strong>
                </div>
                <div className="about-meta__row about-meta__row--wide">
                  <span>{tr('数据目录', 'Data directory', '資料目錄')}</span>
                  <code title={about?.dataDirectory}>{about?.dataDirectory ?? '—'}</code>
                </div>
              </div>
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
                          <LoaderCircle size={16} className="spin" />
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
                        >
                          {downloadUpdateBusy ? (
                            <LoaderCircle size={13} className="spin" />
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
                        >
                          {installUpdateBusy ? (
                            <LoaderCircle size={13} className="spin" />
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

            <div className="about-footer">
              <div className="settings-privacy" ref={privacyRef}>
                <button
                  className="text-button settings-privacy__trigger"
                  onClick={() => setPrivacyOpen((open) => !open)}
                  aria-haspopup="dialog"
                  aria-expanded={privacyOpen}
                >
                  <ShieldCheck size={13} />
                  {tr('隐私说明', 'Privacy notice', '隱私說明')}
                </button>
                {privacyOpen && privacyAnchor
                  ? createPortal(
                      <div
                        className="settings-privacy__popover"
                        role="dialog"
                        aria-label={tr('隐私说明', 'Privacy notice', '隱私說明')}
                        ref={privacyPopoverRef}
                        data-placement={privacyAnchor.placement}
                        style={{
                          position: 'fixed',
                          left: privacyAnchor.left,
                          top: privacyAnchor.top,
                          width: 'min(360px, calc(100vw - 32px))',
                          zIndex: 2000
                        }}
                      >
                    <div className="settings-privacy__head">
                      <span className="settings-privacy__badge">
                        <ShieldCheck size={15} />
                      </span>
                      <strong>{tr('AutoLogin 采用本地优先设计', 'AutoLogin is local-first by design', 'AutoLogin 採用本機優先設計')}</strong>
                      <button
                        className="settings-privacy__close"
                        onClick={() => setPrivacyOpen(false)}
                        aria-label={tr('关闭', 'Close', '關閉')}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <p className="settings-privacy__body">
                      {tr(
                        '账号密码保存在本机加密保险库中，不会上传到 AutoLogin 服务器。应用不含遥测和广告追踪。网站会话由 Windows 用户级机制保护。',
                        'Accounts and passwords stay in the encrypted vault on this device and are never uploaded to an AutoLogin server. The app contains no telemetry or ad tracking. Website sessions are protected by Windows user-level mechanisms.',
                        '帳號密碼保存在本機加密保險庫中，不會上傳到 AutoLogin 伺服器。應用程式不含遙測和廣告追蹤。網站工作階段由 Windows 使用者層級機制保護。'
                      )}
                    </p>
                    <div className="settings-privacy__actions">
                      <button
                        className="text-button"
                        onClick={() => void openPrivacyFile()}
                        disabled={openingPrivacyFile}
                      >
                        {openingPrivacyFile ? <LoaderCircle size={13} className="spin" /> : null}
                        {openingPrivacyFile
                          ? tr('打开中…', 'Opening…', '開啟中…')
                          : tr('打开完整隐私说明', 'Open the full notice', '開啟完整隱私說明')}
                      </button>
                      <button className="button button--primary" onClick={() => setPrivacyOpen(false)}>
                        {tr('知道了', 'Got it', '知道了')}
                      </button>
                    </div>
                      </div>,
                      document.body
                    )
                  : null}
              </div>
              <small>
                {tr(
                  'AutoLogin · 本地优先，不含广告与遥测',
                  'AutoLogin · local-first, no ads, no telemetry',
                  'AutoLogin · 本機優先，不含廣告與遙測'
                )}
              </small>
            </div>
          </SettingsPanel>
        )}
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
            >
              {locationConflictBusy === 'load' ? (
                <LoaderCircle size={15} className="spin" />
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
            >
              {locationConflictBusy === 'overwrite' ? (
                <LoaderCircle size={15} className="spin" />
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
            '当前保险库会被所选加密备份替换，应用随后锁定。请使用该备份对应的主密码重新解锁。',
            'The current vault will be replaced by the selected encrypted backup and the app will lock. Unlock with the master password that matches that backup.',
            '目前保險庫會被所選加密備份取代，應用程式隨後鎖定。請使用該備份對應的主密碼重新解鎖。'
          )}
          confirmLabel={tr('确认恢复', 'Restore backup', '確認還原')}
          busy={restoringBackup}
          onConfirm={() => void restoreBackup()}
          onClose={() => setConfirmBackup(null)}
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

function SettingsPanel({
  children
}: {
  icon: React.ReactNode
  title: string
  description: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-panel">
      <div className="settings-panel__body">{children}</div>
    </section>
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
    >
      <i aria-hidden="true" />
      {text}
    </span>
  )
}

function SettingsDomainCard({
  icon,
  title,
  description,
  footer,
  children
}: {
  icon: React.ReactNode
  title: string
  description: string
  footer?: React.ReactNode
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-card settings-card--domain">
      <SettingsCardHeading icon={icon} title={title} description={description} />
      <div className="settings-domain__rows">{children}</div>
      {footer ? <div className="settings-domain__footer">{footer}</div> : null}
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
        {hint ? <small>{hint}</small> : null}
      </div>
      <div className="settings-row__control">{children}</div>
    </div>
  )
}

function SettingsCardHeading({
  icon,
  title,
  description,
  tip,
  action
}: {
  icon: React.ReactNode
  title: string
  description?: string
  tip?: React.ReactNode
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="settings-card__heading">
      {icon}
      <div>
        <h4>
          {title}
          {tip ? <InfoTip>{tip}</InfoTip> : null}
        </h4>
        {description ? <p>{description}</p> : null}
      </div>
      {action}
    </div>
  )
}

function platformLabel(platform: string): string {
  if (platform === 'win32') return 'Windows x64'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return platform
}

async function waitForLoadingFeedback(startedAt: number): Promise<void> {
  const remaining = 500 - (Date.now() - startedAt)
  if (remaining > 0) {
    await new Promise((resolve) => window.setTimeout(resolve, remaining))
  }
}

// 悬浮球图标统一缩成 192px 的正方形 PNG：圆球只有 40px，2 倍屏也够用，
// 存进保险库一个 30~60 KB 的 data URL，不会把库文件撑大。
const HUD_LOGO_SIZE = 192
const HUD_LOGO_MAX_SOURCE_BYTES = 8 * 1024 * 1024

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('无法读取图片'))
    reader.onerror = () => reject(reader.error ?? new Error('无法读取图片'))
    reader.readAsDataURL(file)
  })
}

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('这张图片打不开'))
    image.src = dataUrl
  })
}

async function hudLogoDataUrlFromFile(file: File): Promise<string> {
  const raw = await readFileAsDataUrl(file)
  const image = await loadImageElement(raw)
  const canvas = window.document.createElement('canvas')
  canvas.width = HUD_LOGO_SIZE
  canvas.height = HUD_LOGO_SIZE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('无法处理这张图片')
  context.clearRect(0, 0, HUD_LOGO_SIZE, HUD_LOGO_SIZE)
  const scale = Math.min(
    HUD_LOGO_SIZE / (image.naturalWidth || HUD_LOGO_SIZE),
    HUD_LOGO_SIZE / (image.naturalHeight || HUD_LOGO_SIZE)
  )
  const width = Math.max(1, Math.round((image.naturalWidth || HUD_LOGO_SIZE) * scale))
  const height = Math.max(1, Math.round((image.naturalHeight || HUD_LOGO_SIZE) * scale))
  context.drawImage(
    image,
    (HUD_LOGO_SIZE - width) / 2,
    (HUD_LOGO_SIZE - height) / 2,
    width,
    height
  )
  return canvas.toDataURL('image/png')
}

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
