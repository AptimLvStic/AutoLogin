import {
  app,
  autoUpdater,
  BrowserWindow,
  CancellationToken,
  clipboard,
  dialog,
  ipcMain,
  net,
  session,
  shell,
  type IpcMainEvent,
  type IpcMainInvokeEvent
} from '../tauri/backend-runtime'
import { invalidateSystemProxyCache, requestNative } from '../tauri/backend-runtime'
import { readLimitedResponse } from './limited-response'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, parse, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  accountBatchIconFetchInputSchema,
  accountBatchIconInputSchema,
  accountBatchStrategyInputSchema,
  accountExportInputSchema,
  accountCreateInputSchema,
  accountDeleteManyInputSchema,
  accountDuplicateInputSchema,
  accountMoveInputSchema,
  accountRecipeUpdateInputSchema,
  accountReorderInputSchema,
  accountTabCreateInputSchema,
  accountTabUpdateInputSchema,
  accountUpdateInputSchema,
  appLogDeleteSchema,
  appLogQuerySchema,
  appSettingsPatchSchema,
  autologinSelectionImportSchema,
  clipboardSecretInputSchema,
  csvImportInputSchema,
  csvSelectionImportSchema,
  dataExportInputSchema,
  dataLocationConflictInputSchema,
  embeddedBrowserBoundsSchema,
  favoriteGroupInputSchema,
  groupCreateInputSchema,
  groupDeleteInputSchema,
  groupMoveInputSchema,
  groupRenameInputSchema,
  identityCreateInputSchema,
  identityImportInputSchema,
  identityReferenceInputSchema,
  identityRemoveInputSchema,
  identityUpdateInputSchema,
  importCommitInputSchema,
  importPreviewCancelInputSchema,
  kdbxSelectionImportSchema,
  loginBatchStartSchema,
  loginFinishRecordingSchema,
  loginTrialStartSchema,
  loginLogDeleteSchema,
  loginLogQuerySchema,
  loginStartSchema,
  proxyTestInputSchema,
  selectorTestInputSchema,
  siteIconFetchInputSchema,
  siteInputSchema,
  vaultTabCryptoSchema,
  vaultTabPasswordSchema,
  vaultHelloGateSchema,
  vaultTabUnlockSchema
} from '@shared/schemas'
import {
  ACCOUNT_TAB_COLORS,
  DEFAULT_ACCOUNT_TAB_ID,
  DEFAULT_OTP_CONFIG,
  GROUP_MAX_DEPTH,
  GROUP_PATH_SEPARATOR,
  UNGROUPED_GROUP_KEY
} from '@shared/types'
import {
  databaseFolderForSource,
  databaseFolderForTab,
  databaseExtensionForSource,
  databaseExtensionForTab,
  databaseNameFromFileName,
  databaseFileNameFor,
  isDatabaseNameFileSafe,
  normalizeDatabaseName,
  shouldWriteEncryptedTabSnapshot
} from '@shared/database-files'
import { interfaceScaleToZoom } from '@shared/theme'
import { isTrustedSender } from '@shared/trusted-webviews'
import {
  exportRowsToCsv,
  exportRowsToJson,
  exportRowsToMarkdown,
  filterExportFields,
  type AccountExportRow
} from '@shared/export'
import type {
  AccountBatchIconFetchProgress,
  AccountBatchIconFetchResult,
  AccountBatchIconInput,
  AccountBatchStrategyInput,
  AccountDeleteResult,
  AccountMoveInput,
  AccountRecipeUpdateInput,
  AccountReorderInput,
  AccountTab,
  AccountTabUpdateInput,
  AccountWithSite,
  AboutInfo,
  AppUpdateState,
  AppSettings,
  BackupLocationInfo,
  BackupRecord,
  BookmarkVisitResult,
  BrowserPageSnapshot,
  CredentialHistoryEntry,
  CredentialHistoryReveal,
  CsvFileSelection,
  DatabaseInfo,
  DefaultBrowserInfo,
  BookmarkLibrary,
  BookmarkLibraryEntry,
  DatabaseLibrary,
  DatabaseLibraryEntry,
  DatabaseShelf,
  DatabaseShelfEntry,
  DataImportResult,
  DataExportFormat,
  DataLocationChoiceResult,
  DataLocationConflictAction,
  DataLocationInfo,
  DeletedAccountWithSite,
  ExistingDatabaseSelection,
  FileOperationResult,
  GroupCreateInput,
  GroupDefinition,
  GroupMoveInput,
  GroupMoveResult,
  GroupRenameInput,
  IdentityCreateInput,
  IdentityDeleteResult,
  IdentityImportCandidate,
  IdentityImportInput,
  IdentityPlatform,
  IdentityReferenceInput,
  IdentityUpdateInput,
  ImportPreview,
  KdbxSelection,
  LocalDatabaseFileSelection,
  LocalDatabaseImportResult,
  LocalDatabaseKind,
  LocalDatabaseOpenSelection,
  RecentDatabaseEntry,
  RecentDatabaseRecord,
  LoginLogEntry,
  LoginLogDeleteResult,
  LoginLogQuery,
  LoginMode,
  LoginBatchState,
  LoginViewState,
  EmbeddedBrowserTab,
  OtpCode,
  OtpConfig,
  OtpSecretReveal,
  PasswordReveal,
  ProxySettings,
  ProxyTestResult,
  RecipeStep,
  ReusableIdentity,
  ReusableIdentityView,
  SelectorTestInput,
  SelectorTestResult,
  Site,
  SiteInput,
  StoredAccount,
  TabPurgeInfo,
  TabPurgeOptions,
  UpdateCheckResult,
  VaultCryptoInfo,
  VaultData,
  VaultStatus
} from '@shared/types'
import { kdfParamsFor } from '@shared/vault-crypto'
import { BackupManager } from './backups'
import { DatabaseIndex } from './database-index'
import { generateTotp, normalizeOtpSecret } from './totp'
import {
  appendAppLog,
  clearAppLogs,
  deleteAppLogs,
  readAppLogs,
  removeLegacyAccessLog
} from './app-log'
import { startBlockWatchdog } from './block-watchdog'
import {
  clearCredentialHistory as clearAccountCredentialHistory,
  deleteCredentialHistoryEntry,
  listCredentialHistory as listAccountCredentialHistory,
  recordCredentialSnapshot,
  restoreCredentialHistory as restoreAccountCredentialHistory,
  revealCredentialHistory as revealAccountCredentialHistory
} from './credential-history'
import {
  CSV_TEMPLATE,
  buildImportPreview,
  mergeAutologinSnapshot,
  mergeImportedLogins,
  parseBookmarksImport,
  inspectCsvFile,
  parseCsvImport,
  parseKdbxImport,
  serializeTabAutologinSnapshot,
  serializeTabBookmarks,
  serializeTabCsv,
  serializeTabKdbx,
  type ParsedImport
} from './data-transfer'
import {
  defaultDataDirectoryForExecutable,
  hasManagedDataDirectory,
  migrateLegacyDefaultDataDirectory,
  migrateDataDirectory,
  pathIsInside,
  readBackupDirectory,
  readDataDirectory,
  recoverDataDirectoryFromInstall,
  writeBackupDirectory,
  writeDataDirectory
} from './data-location'
import { repairGroupDefinitions } from './group-definitions'
import {
  deleteLoginLogs,
  failureLogPath,
  LoginBatchManager,
  readLoginLogs
} from './login-batch'
import { AccountLoginStatusStore } from './account-login-status'
import {
  clearManagedSessionDirectories,
  clearManagedSessionDirectoriesWithRetry,
  LoginSessionManager,
  mergePendingRecipes,
  migratePendingRecipeFiles,
  resolveRecordingDraftDirectory
} from './login-session'
import {
  assertChromiumBrowser,
  discoverDefaultBrowser,
  readBrowserIcon
} from './browser-discovery'
import { ExternalBrowserHost } from './external-browser'
import { EmbeddedBrowserController } from './embedded-browser'
import { IdentityVerifier } from './identity-verifier'
import { normalizeIdentitySiteUrl } from '@shared/identity-login'
import { isTrashItemExpired } from './trash-retention'
import { migrateTabDatabaseFiles } from './tab-database-files'
import { buildTabSnapshot, cachedFileStats, indexVaultDataByTab } from './tab-snapshots'
import { removeMissingDatabaseTabs } from './missing-database-tabs'
import {
  createUpdateDownloadProgressTracker,
  DIFFERENTIAL_FALLBACK_MESSAGE,
  trackUpdateDownloadProgress
} from './update-progress'
import { resolveUpdateCdnBaseUrl } from './update-source'
import {
  browserProfileDirectory,
  discoverManagedBrowserProfileIds,
  discoverManagedPartitionIds,
  SessionIndex
} from './session-index'
import { encryptBufferWithPassword, VaultManager } from './vault'

/** 每次发布前更新，用于在日志里识别 Tauri 后台构建版本。 */
const BUILD_TAG = '2026-12-03.v1.0.18'
const backendEntryPath = process.argv[1]
  ? resolve(process.argv[1])
  : 'unknown'

const allowDevelopmentOverrides = !app.isPackaged
const disableSandboxForE2E =
  allowDevelopmentOverrides && process.env.AUTOLOGIN_E2E_DISABLE_SANDBOX === '1'

if (allowDevelopmentOverrides && process.env.AUTOLOGIN_USER_DATA_DIR) {
  app.setPath('userData', resolve(process.env.AUTOLOGIN_USER_DATA_DIR))
}

let mainWindow: BrowserWindow | null = null
let loginManager: LoginSessionManager | null = null
let batchManager: LoginBatchManager | null = null
let accountStatuses: AccountLoginStatusStore | null = null
let identityVerifier: IdentityVerifier | null = null
let closingLoginManagers: Promise<void> | null = null
const LOGIN_MANAGER_CLOSE_TIMEOUT_MS = 5_000
const embeddedBrowserController = new EmbeddedBrowserController((tabs) => {
  sendToRenderer('browser:tabs', tabs)
})
let iconFetchAbortController: AbortController | null = null
let vault: VaultManager
let backupManager: BackupManager
let databaseIndex: DatabaseIndex | null = null
let sessionIndex: SessionIndex
let clipboardClearTimer: NodeJS.Timeout | null = null
let configDirectory = ''
let dataLocationPointerDirectory = ''
let defaultDataDirectory = ''
let dataDirectory = ''
let defaultBackupDirectory = ''
let backupDirectory = ''
let updateState: AppUpdateState = {
  phase: 'idle',
  currentVersion: app.getVersion(),
  interactive: false
}
let updaterInitialized = false
let startupUpdateCheckStarted = false
let updateDownloadToken: CancellationToken | null = null
let updateDownloadCancelled = false
let updateDifferentialFallbackDetected = false
let updateDownloadProgressTracker = createUpdateDownloadProgressTracker()
let lastLoggedBatchId: string | null = null
let diagnosticsRegistered = false
const pendingKdbxSelections = new Map<
  string,
  { path: string; fileName: string; size: number; expiresAt: number }
>()
const pendingAutologinSelections = new Map<
  string,
  { path: string; fileName: string; size: number; expiresAt: number }
>()
const pendingCsvSelections = new Map<
  string,
  {
    path: string
    fileName: string
    size: number
    encrypted: boolean
    mode: 'current' | 'new'
    tabId: string
    expiresAt: number
  }
>()
const pendingDatabaseSelections = new Map<
  string,
  {
    kind: LocalDatabaseKind
    path: string
    fileName: string
    size: number
    expiresAt: number
  }
>()
const pendingImportPreviews = new Map<
  string,
  {
    parsed: ParsedImport
    source: 'csv' | 'kdbx' | 'bookmarks'
    fileName: string
    mode: 'current' | 'new'
    currentTabId?: string
    sourcePath?: string
    tabPassword?: string
    expiresAt: number
  }
>()
const pendingNewDatabaseTabIds = new Set<string>()
const IMPORT_PREVIEW_TTL_MS = 10 * 60 * 1000

function stageImportPreview(input: {
  parsed: ParsedImport
  source: 'csv' | 'kdbx' | 'bookmarks'
  fileName: string
  mode: 'current' | 'new'
  currentTabId?: string
  sourcePath?: string
  tabPassword?: string
}): ImportPreview {
  cleanExpiredImportPreviews()
  const token = randomUUID()
  pendingImportPreviews.set(token, {
    ...input,
    expiresAt: Date.now() + IMPORT_PREVIEW_TTL_MS
  })
  return buildImportPreview(input.parsed, input.source, input.fileName, token, {
    createsDatabase: input.mode === 'new'
  })
}

function cleanExpiredImportPreviews(): void {
  const now = Date.now()
  for (const [token, pending] of pendingImportPreviews) {
    if (pending.expiresAt <= now) {
      pendingImportPreviews.delete(token)
    }
  }
}

const REPOSITORY_URL =
  process.env.AUTOLOGIN_REPOSITORY_URL?.trim() ||
  ['https:', '//github.com', '/AptimLvStic/AutoLogin'].join('')
const RELEASES_URL = `${REPOSITORY_URL}/releases`
const UPDATE_OWNER = process.env.AUTOLOGIN_UPDATE_OWNER?.trim() || 'AptimLvStic'
const UPDATE_REPO = process.env.AUTOLOGIN_UPDATE_REPO?.trim() || 'AutoLogin'
const GITHUB_UPDATE_FEED = {
  provider: 'github' as const,
  owner: UPDATE_OWNER,
  repo: UPDATE_REPO
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

app.whenReady().then(() => {
  configDirectory = app.getPath('userData')
  databaseIndex = new DatabaseIndex(configDirectory)
  dataLocationPointerDirectory =
    allowDevelopmentOverrides && process.env.AUTOLOGIN_DATA_LOCATION_POINTER_DIR
      ? resolve(process.env.AUTOLOGIN_DATA_LOCATION_POINTER_DIR)
      : join(app.getPath('appData'), 'AutoLogin')
  defaultDataDirectory = allowDevelopmentOverrides
    ? resolve(configDirectory)
    : defaultDataDirectoryForExecutable(app.getPath('exe'))
  dataDirectory = readDataDirectory(
    dataLocationPointerDirectory,
    [configDirectory],
    defaultDataDirectory
  )
  dataDirectory = recoverDataDirectoryFromInstall(
    configDirectory,
    dataDirectory,
    dirname(app.getPath('exe')),
    dataLocationPointerDirectory,
    defaultDataDirectory
  )
  if (sameDirectory(dataDirectory, defaultDataDirectory)) {
    dataDirectory = migrateLegacyDefaultDataDirectory(
      dataLocationPointerDirectory,
      configDirectory,
      defaultDataDirectory
    )
  }
  writeDataDirectory(dataLocationPointerDirectory, dataDirectory)
  if (dataLocationPointerDirectory !== configDirectory) {
    writeDataDirectory(configDirectory, dataDirectory)
  }
  initializeBackupLocation()
  initializeDataStores()
  startBlockWatchdog((durationMs, trace) => {
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'startup',
      message: `主进程事件循环阻塞 ${Math.round(durationMs)}ms`,
      details: `阶段：${trace.stage || '未标记'}；通道：${
        trace.channel || '未标记'
      }；距上次标记 ${Math.round((Date.now() - trace.at) / 1000)} 秒`
    })
  })
  appendAppLog(dataDirectory, {
    level: 'info',
    category: 'startup',
    message: `AutoLogin v${app.getVersion()} 已启动`,
    // 构建指纹：用来确认当前运行的二进制是否包含录制实时落盘等修复。
    // 在日志里搜 recording-draft 即可判断。
    details: `build: ${BUILD_TAG}；backend: ${backendEntryPath}`
  })
  registerDiagnosticLogging()
  try {
    backupManager.createFromVault(vault.path)
  } catch {
    // Startup backups are best-effort and must never block unlocking the app.
  }
  initializeAutoUpdater()
  createWindow()
  ensureLoginManagers()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
})

app.on('second-instance', () => {
  mainWindow?.focus()
})

app.on('window-all-closed', () => {
  void closeLoginManagers()
  vault?.lock()
  app.quit()
})

let quitFlushStarted = false
app.on('before-quit', (event) => {
  if (quitFlushStarted) return
  // 外壳写盘已改为异步队列：退出前必须等最后一次排队的写盘落盘，否则刚保存的数据会丢。
  quitFlushStarted = true
  event.preventDefault()
  void closeLoginManagers()
    .catch(() => undefined)
    .then(() => vault?.flushShellWrite())
    .catch(() => undefined)
    .then(() => {
      vault?.lock()
      app.quit()
    })
})

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 960,
    minHeight: 640,
    show: false,
    thickFrame: true,
    backgroundColor: '#F7F8FA',
    title: 'AutoLogin',
    icon: app.isPackaged
      ? join(process.resourcesPath, 'icon.ico')
      : join(__dirname, '../../resources/icon.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#F7F8FA',
      symbolColor: '#1F2328',
      height: 40
    },
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: !disableSandboxForE2E,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false
    }
  })
  mainWindow = window

  // Tauri 主窗口创建后立即可见；直接启动更新检查，不再伪造 ready-to-show 事件。
  scheduleStartupUpdateCheck()

  if (vault) {
    applyInterfaceScale(vault.getSettings().interfaceScale)
  }

  window.on('closed', () => {
    void closeLoginManagers()
    mainWindow = null
  })

  window.webContents.on('will-navigate', (event) => {
    event.preventDefault()
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'error',
      message: '渲染进程异常退出',
      details: `原因：${details.reason}，退出码：${details.exitCode}`
    })
  })

  ensureLoginManagers()

  registerIpc()
}

function registerDiagnosticLogging(): void {
  if (diagnosticsRegistered) return
  diagnosticsRegistered = true
  process.on('uncaughtExceptionMonitor', (error) => {
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'error',
      message: '主进程未捕获异常',
      details: sanitizeLogDetails(`${error.name}: ${error.message}`)
    })
  })
  process.on('unhandledRejection', (reason) => {
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'error',
      message: '主进程未处理 Promise 拒绝',
      details: sanitizeLogDetails(
        reason instanceof Error ? `${reason.name}: ${reason.message}` : String(reason)
      )
    })
  })
}

function initializeDataStores(): void {
  if (removeLegacyAccessLog(dataDirectory)) {
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'migration',
      message: '已删除旧版访问日志数据'
    })
  }
  vault = new VaultManager(dataDirectory, () => {
    const currentVault = vault
    const unlocked = currentVault.status().unlocked
    const closing = closeLoginManagers()
    if (!unlocked) {
      // 全库锁定立即通知界面清空登录区；close() 已静默收口，不会再有旧状态回填。
      sendToRenderer('vault:locked', { unlocked: false })
      return
    }
    // 单库锁定时其他数据库仍可用。等待旧登录运行时完全释放后再重建，
    // 避免旧嵌入浏览器关闭动作误伤新管理器。
    void closing
      .then(async () => {
        if (vault !== currentVault || !vault.status().unlocked) return
        await ensureLoginManagersReady()
        if (vault !== currentVault || !vault.status().unlocked) return
        sendToRenderer('vault:locked', { unlocked: true })
      })
      .catch((error: unknown) => {
        appendAppLog(dataDirectory, {
          level: 'error',
          category: 'error',
          message: '部分数据库锁定后重建登录管理器失败',
          details: sanitizeLogDetails(
            error instanceof Error ? error.message : String(error)
          )
        })
      })
  })
  vault.setBeforeSaveListener((data) => {
    pruneMissingDatabaseTabs(data)
  })
  vault.setSaveListener((data, options) =>
    syncTabSnapshotFiles(data, options?.tabIds)
  )
  backupManager = new BackupManager(backupDirectory)
  sessionIndex = new SessionIndex(dataDirectory)
  // 切换数据目录会重建 VaultManager：统一账号的 DPAPI 封存要重新解一遍。
  void vault.loadSealedIdentities().catch((error: unknown) => {
    console.error('统一账号解封失败', error)
  })
}

/**
 * 统一账号用 Windows DPAPI 封存（vault.identities.dpapi），外壳文件里只剩标记。
 * 启动时必须先解出来，再开始接界面请求，否则统一账号看起来是空的。
 */
export async function prepareVaultSecrets(): Promise<void> {
  if (!vault) return
  await vault.loadSealedIdentities()
}

/**
 * 统一账号是 DPAPI 封存的，外壳里只有 identitiesSealed 标记。
 * 每个统一账号接口都先等一次解封：否则第一个请求看到的是空列表，
 * 随后的写入还会把「空」当成真实状态，把封存文件覆盖掉。
 */
async function ensureVaultSecrets(): Promise<void> {
  try {
    await vault.loadSealedIdentities()
  } catch (error) {
    console.error('统一账号解封失败', error)
  }
}

function initializeBackupLocation(): void {
  defaultBackupDirectory = join(dataDirectory, 'backups')
  backupDirectory = readBackupDirectory(
    dataLocationPointerDirectory,
    [configDirectory],
    defaultBackupDirectory
  )
  writeBackupDirectory(
    dataLocationPointerDirectory,
    backupDirectory,
    defaultBackupDirectory
  )
  if (dataLocationPointerDirectory !== configDirectory) {
    writeBackupDirectory(configDirectory, backupDirectory, defaultBackupDirectory)
  }
}

function syncTabSnapshotFiles(data: VaultData, tabIds?: string[]): void {
  const tabsDirectory = join(dataDirectory, 'tabs')
  try {
    mkdirSync(tabsDirectory, { recursive: true })
  } catch (error) {
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'error',
      message: '无法创建标签页数据库目录',
      details: sanitizeLogDetails(error instanceof Error ? error.message : String(error))
    })
    return
  }

  const dataByTab = indexVaultDataByTab(data)
  // 显式空数组表示「这次保存不动任何库文件」；只有 undefined 才写全部。
  const requestedTabIds = tabIds === undefined ? null : new Set(tabIds)
  const tabs = requestedTabIds
    ? data.tabs.filter((tab) => requestedTabIds.has(tab.id))
    : data.tabs
  for (const tab of tabs) {
    const databasePath = tabDatabasePath(tab)
    try {
      if (shouldWriteEncryptedTabSnapshot(tab)) {
        if (vault.isTabLocked(tab.id)) {
          continue
        }
        if (
          !pendingNewDatabaseTabIds.has(tab.id) &&
          !existsSync(databasePath)
        ) {
          continue
        }
        const snapshot = buildTabSnapshot(
          data,
          tab,
          dataByTab.get(tab.id),
          getTabGroupOrder(data, tab.id)
        )
        vault.writeTabSnapshot(databasePath, tab.id, snapshot)
        pendingNewDatabaseTabIds.delete(tab.id)
      } else if (tab.source === 'bookmarks') {
        if (
          !pendingNewDatabaseTabIds.has(tab.id) &&
          !existsSync(databasePath)
        ) {
          continue
        }
        mkdirSync(dirname(databasePath), { recursive: true })
        writeFileSync(databasePath, serializeTabBookmarks(data, tab.id), {
          encoding: 'utf8',
          mode: 0o600
        })
        pendingNewDatabaseTabIds.delete(tab.id)
      }
    } catch (error) {
      appendAppLog(dataDirectory, {
        level: 'error',
        category: 'error',
        message: `标签页数据库写入失败：${tab.name}`,
        details: sanitizeLogDetails(error instanceof Error ? error.message : String(error))
      })
    }
  }
}

function tabDatabasePath(tab: AccountTab): string {
  return join(
    dataDirectory,
    'tabs',
    databaseFolderForTab(tab),
    tab.databaseFileName ??
      databaseFileNameFor(tab.name, databaseExtensionForTab(tab))
  )
}

function legacyTabDatabasePath(tab: AccountTab): string {
  return join(
    dataDirectory,
    'tabs',
    tab.databaseFileName ??
      databaseFileNameFor(tab.name, databaseExtensionForTab(tab))
  )
}

function tabDatabaseFileExists(tab: AccountTab): boolean {
  return (
    pendingNewDatabaseTabIds.has(tab.id) ||
    existsSync(tabDatabasePath(tab)) ||
    existsSync(legacyTabDatabasePath(tab))
  )
}

function tabRevealDirectory(tab: AccountTab): string {
  const tabsDirectory = join(dataDirectory, 'tabs', databaseFolderForTab(tab))
  const databasePath = tabDatabasePath(tab)
  const legacyPath = legacyTabDatabasePath(tab)
  mkdirSync(tabsDirectory, { recursive: true })
  if (existsSync(databasePath)) return dirname(databasePath)
  if (existsSync(legacyPath)) return dirname(legacyPath)
  return tabsDirectory
}

function pruneMissingDatabaseTabs(data: VaultData): void {
  const result = removeMissingDatabaseTabs(
    data,
    (tab) => tabDatabaseFileExists(tab),
    { hiddenOnly: true }
  )
  if (result.removedTabs.length === 0) return

  for (const accountId of result.removedAccountIds) {
    sessionIndex.remove(accountId)
    clearManagedSessionDirectories(dataDirectory, accountId)
  }
  appendAppLog(dataDirectory, {
    level: 'warning',
    category: 'data',
    message: `已清理 ${result.removedTabs.length} 个文件已丢失的标签页`,
    details: result.removedTabs.map((tab) => tab.name).join('、')
  })
}

function purgeMissingDatabaseTabs(includeVisible = false): void {
  const data = vault.requireData()
  const result = removeMissingDatabaseTabs(
    data,
    (tab) => tabDatabaseFileExists(tab),
    { hiddenOnly: !includeVisible }
  )
  if (result.removedTabs.length === 0) return
  vault.save()

  for (const accountId of result.removedAccountIds) {
    sessionIndex.remove(accountId)
    clearManagedSessionDirectories(dataDirectory, accountId)
  }
  appendAppLog(dataDirectory, {
    level: 'warning',
    category: 'data',
    message: `已清理 ${result.removedTabs.length} 个文件已丢失的标签页`,
    details: result.removedTabs.map((tab) => tab.name).join('、')
  })
}

function reconcileTabDatabaseFiles(): void {
  const data = vault.requireData()
  let result
  try {
    result = migrateTabDatabaseFiles(data, join(dataDirectory, 'tabs'))
  } catch (error) {
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'data',
      message: '数据库文件迁移失败',
      details: sanitizeLogDetails(
        error instanceof Error ? error.message : String(error)
      )
    })
    syncTabSnapshotFiles(data)
    return
  }
  for (const issue of result.issues) {
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'data',
      message: `数据库文件迁移失败：${issue.tabName}`,
      details: sanitizeLogDetails(issue.message)
    })
  }
  if (result.changed) {
    vault.save()
  } else {
    syncTabSnapshotFiles(data)
  }
  purgeMissingDatabaseTabs()
  syncTabSnapshotFiles(data)
}

function nextLocalDatabaseName(data: VaultData): string {
  let highest = 0
  for (const tab of data.tabs) {
    const name = tab.name.trim()
    if (name === '本地数据库') {
      highest = Math.max(highest, 1)
      continue
    }
    const match = /^本地数据库\s*(\d+)$/.exec(name)
    if (!match) continue
    highest = Math.max(highest, Number(match[1]) || 0)
  }
  return highest === 0 ? '本地数据库' : `本地数据库${highest + 1}`
}

function resolveBrowserExecutableOverride(): string | undefined {
  const configured = vault.getSettings().browserExecutablePath?.trim()
  if (configured) {
    return configured
  }
  return allowDevelopmentOverrides ? process.env.AUTOLOGIN_BROWSER_EXECUTABLE : undefined
}

function applyBrowserExecutableOverride(): void {
  const override = resolveBrowserExecutableOverride()
  loginManager?.setBrowserExecutableOverride(override)
  batchManager?.setBrowserExecutableOverride(override)
  identityVerifier?.setBrowserExecutableOverride(override)
}

function ensureAccountStatuses(): AccountLoginStatusStore {
  if (!accountStatuses) {
    accountStatuses = new AccountLoginStatusStore(dataDirectory)
    accountStatuses.onChange((statuses) => sendToRenderer('login:account-statuses', statuses))
  }
  return accountStatuses
}

function ensureLoginManagers(): void {
  if (closingLoginManagers) return
  if (!loginManager) {
    loginManager = new LoginSessionManager(
      vault,
      dataDirectory,
      resolveBrowserExecutableOverride(),
      allowDevelopmentOverrides && process.env.AUTOLOGIN_BROWSER_HEADLESS === '1',
      (state) => sendToRenderer('login:state', state),
      null,
      embeddedBrowserController
    )
  }
  if (loginManager && !loginManager.onTrialProgress) {
    loginManager.onTrialProgress = (progress) =>
      sendToRenderer('login:trial-progress', progress)
  }
  if (!identityVerifier) {
    identityVerifier = new IdentityVerifier(
      vault,
      dataDirectory,
      resolveBrowserExecutableOverride(),
      allowDevelopmentOverrides && process.env.AUTOLOGIN_BROWSER_HEADLESS === '1'
    )
  }
  if (!batchManager) {
    batchManager = new LoginBatchManager(
      vault,
      dataDirectory,
      resolveBrowserExecutableOverride(),
      allowDevelopmentOverrides && process.env.AUTOLOGIN_BROWSER_HEADLESS === '1',
      (state) => {
        sendToRenderer('login:batch-state', state)
        if (!state.active && state.finishedAt && lastLoggedBatchId !== state.batchId) {
          lastLoggedBatchId = state.batchId
          appendAppLog(dataDirectory, {
            level: state.failed > 0 || state.canceled > 0 ? 'warning' : 'success',
            category: 'login',
            message:
              state.canceled > 0
                ? `批量登录已中断：成功 ${state.success}，失败 ${state.failed}，已取消 ${state.canceled}`
                : `批量登录完成：成功 ${state.success}，失败 ${state.failed}，需人工处理 ${state.manual}`,
            details: `批次 ${state.batchId}，共 ${state.total} 个账号`
          })
        }
      },
      embeddedBrowserController,
      ensureAccountStatuses()
    )
  }
}

async function ensureLoginManagersReady(): Promise<void> {
  while (closingLoginManagers) {
    await closingLoginManagers
  }
  ensureLoginManagers()
}

function sendVaultLockedState(): void {
  sendToRenderer('vault:locked', { unlocked: vault.status().unlocked })
}

async function closeLoginManagers(): Promise<void> {
  if (closingLoginManagers) return closingLoginManagers
  const currentLoginManager = loginManager
  const currentBatchManager = batchManager
  const currentVerifier = identityVerifier
  loginManager = null
  batchManager = null
  identityVerifier = null
  accountStatuses = null
  const task = (async () => {
    await Promise.allSettled([
      settleWithin(
        currentVerifier?.dispose() ?? Promise.resolve(),
        LOGIN_MANAGER_CLOSE_TIMEOUT_MS
      ),
      settleWithin(
        currentLoginManager?.close() ?? Promise.resolve(),
        LOGIN_MANAGER_CLOSE_TIMEOUT_MS
      ),
      settleWithin(
        currentBatchManager?.close() ?? Promise.resolve(),
        LOGIN_MANAGER_CLOSE_TIMEOUT_MS
      )
    ])
    embeddedBrowserController.closeAll()
  })()
  closingLoginManagers = task
  void task.finally(() => {
    if (closingLoginManagers === task) closingLoginManagers = null
  })
  return task
}

async function settleWithin(promise: Promise<unknown>, milliseconds: number): Promise<void> {
  let timer: NodeJS.Timeout | null = null
  try {
    await Promise.race([
      promise.then(
        () => undefined,
        () => undefined
      ),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, milliseconds)
        timer.unref()
      })
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function registerIpc(): void {
  ipcMain.handle('vault:status', (event) => {
    assertTrustedSender(event)
    return vault.status()
  })
  ipcMain.handle('vault:create', async (event) => {
    assertTrustedSender(event)
    const status = await vault.create()
    for (const tab of vault.requireData().tabs) {
      if (shouldWriteEncryptedTabSnapshot(tab)) {
        pendingNewDatabaseTabIds.add(tab.id)
      }
    }
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'vault',
      message: '本地保险库已创建'
    })
    sessionIndex.replace([])
    await ensureLoginManagersReady()
    applyInterfaceScale(vault.getSettings().interfaceScale)
    await applySystemProxy(vault.getSettings().proxy)
    reconcileTabDatabaseFiles()
    return status
  })
  ipcMain.handle('vault:lock', (event) => {
    assertTrustedSender(event)
    const status = vault.lock()
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'vault',
      message: '保险库已锁定'
    })
    return status
  })
  ipcMain.handle('vault:tab-unlock', async (event, payload: unknown): Promise<VaultStatus> => {
    assertTrustedSender(event)
    const parsed = vaultTabUnlockSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const kdbxTab = vault.peekTab(parsed.data.tabId)
    // 这个库要求二次确认：密码正确也只解到一半，先过 Windows Hello 再说。
    if (vault.requiresHello(parsed.data.tabId)) {
      await requireWindowsHello(`解锁数据库「${kdbxTab?.name ?? '数据库'}」`)
    }
    // 没有载荷时 unlockTab 会直接报错，先从本地副本把数据读回来并建立密钥。
    if (kdbxTab?.source === 'kdbx' && !vault.tabHasStoredData(kdbxTab.id)) {
      await restoreKdbxTabFromCopy(kdbxTab, parsed.data.password)
    }
    const status = await vault.unlockTab(parsed.data.tabId, parsed.data.password)
    syncIdentitiesAfterUnlock()
    if (kdbxTab && kdbxTab.source !== 'bookmarks') {
      rememberRecentDatabase(
        tabDatabasePath(kdbxTab),
        kdbxTab.source === 'kdbx' ? 'kdbx' : 'autologin'
      )
    }
    if (kdbxTab?.source === 'kdbx') {
      const rowCount = vault
        .requireData()
        .accounts.filter((account) => account.tabId === kdbxTab.id).length
      // 每个库只自动恢复一次：用户清空后不应该每次解锁都被副本填满。
      if (rowCount === 0 && !vault.tabRecovered(kdbxTab.id)) {
        try {
          const restored = await restoreKdbxTabFromCopy(kdbxTab, parsed.data.password)
          if (restored.accountsCreated > 0) {
            appendAppLog(dataDirectory, {
              level: 'warning',
              category: 'data',
              message: `已从 KDBX 副本恢复数据库：${kdbxTab.name}`,
              details: `恢复 ${restored.accountsCreated} 个账号、${restored.sitesCreated} 个站点`
            })
          }
        } catch (error) {
          appendAppLog(dataDirectory, {
            level: 'error',
            category: 'data',
            message: `KDBX 数据恢复失败：${kdbxTab.name}`,
            details: sanitizeLogDetails(
              error instanceof Error ? error.message : String(error)
            )
          })
        }
      }
    }
    await ensureLoginManagersReady()
    applyInterfaceScale(vault.getSettings().interfaceScale)
    sessionIndex.replace(vault.requireData().accounts.map((account) => account.id))
    return status
  })
  ipcMain.handle(
    'vault:hello-status',
    async (event): Promise<{ available: boolean; state: string; message: string }> => {
      assertTrustedSender(event)
      return await requestNative('windows-hello-status', {}, 15_000)
    }
  )
  ipcMain.handle(
    'vault:hello-gate',
    async (event, payload: unknown): Promise<{ enabled: boolean }> => {
      assertTrustedSender(event)
      const parsed = vaultHelloGateSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(firstIssue(parsed.error))
      }
      const tab = vault.peekTab(parsed.data.tabId)
      if (!tab) throw new Error('数据库不存在')
      if (tab.source === 'bookmarks') {
        throw new Error('书签库没有密码，不需要二次验证')
      }
      if (parsed.data.enabled) {
        const availability = await windowsHelloAvailability()
        if (!availability.available) {
          throw new Error(
            availability.message || '这台电脑还没有设置 Windows Hello，先到系统设置里配置 PIN 或指纹'
          )
        }
        await requireWindowsHello(`为「${tab.name}」开启 Windows Hello 解锁确认`)
      }
      windowsHelloCache = null
      const enabled = vault.setHelloGate(parsed.data.tabId, parsed.data.enabled)
      appendAppLog(dataDirectory, {
        level: 'info',
        category: 'vault',
        message: enabled
          ? `已开启 Windows Hello 解锁确认：${tab.name}`
          : `已关闭 Windows Hello 解锁确认：${tab.name}`
      })
      return { enabled }
    }
  )
  ipcMain.handle('vault:tab-lock', (event, tabId: unknown): VaultStatus => {
    assertTrustedSender(event)
    const id = requireId(tabId)
    return vault.lockTab(id)
  })
  ipcMain.handle('vault:tab-password', async (event, payload: unknown): Promise<void> => {
    assertTrustedSender(event)
    const parsed = vaultTabPasswordSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    await vault.changeTabPassword(
      parsed.data.tabId,
      parsed.data.currentPassword,
      parsed.data.nextPassword
    )
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'vault',
      message: '数据库密码已更新'
    })
  })

  ipcMain.handle('vault:tab-crypto', (event, tabId: unknown): VaultCryptoInfo | null => {
    assertTrustedSender(event)
    return vault.tabCrypto(requireId(tabId))
  })

  ipcMain.handle('vault:tab-crypto-change', async (event, payload: unknown): Promise<void> => {
    assertTrustedSender(event)
    const parsed = vaultTabCryptoSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const { tabId, password, cipher, kdf } = parsed.data
    await vault.changeTabCrypto(tabId, password, cipher, kdfParamsFor(kdf))
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'vault',
      message: `数据库加密方式已更新（${cipher} · ${kdf}）`
    })
  })

  ipcMain.handle('tabs:list', (event): AccountTab[] => {
    assertTrustedSender(event)
    return structuredClone(vault.requireData().tabs)
  })
  ipcMain.handle('tabs:file-status', (event, tabId: unknown): { exists: boolean } => {
    assertTrustedSender(event)
    const id = requireId(tabId)
    const tab = vault.requireData().tabs.find((entry) => entry.id === id)
    if (!tab) {
      throw new Error('标签页不存在')
    }
    return { exists: tabDatabaseFileExists(tab) }
  })
  ipcMain.handle('tabs:info', (event): DatabaseInfo[] => {
    assertTrustedSender(event)
    const data = vault.requireData()
    const lockedIds = new Set(
      vault
        .status()
        .tabs.filter((entry) => entry.locked)
        .map((entry) => entry.id)
    )
    const dataByTab = indexVaultDataByTab(data)
    return data.tabs
      .filter((tab) => !tab.hidden && tab.source !== 'bookmarks')
      .map((tab) => {
        let filePath = tabDatabasePath(tab)
        let sizeBytes = 0
        let modifiedAt: string | undefined
        for (const candidate of [tabDatabasePath(tab), legacyTabDatabasePath(tab)]) {
          const stats = cachedFileStats(candidate)
          if (!stats) continue
          filePath = candidate
          sizeBytes = stats.sizeBytes
          modifiedAt = stats.modifiedAt
          break
        }
        const collections = dataByTab.get(tab.id)
        return {
          id: tab.id,
          name: tab.name,
          color: tab.color,
          source: tab.source,
          filePath,
          exists: Boolean(modifiedAt) || pendingNewDatabaseTabIds.has(tab.id),
          sizeBytes,
          modifiedAt,
          accountCount: collections?.accounts.length ?? 0,
          groupCount: collections?.groupDefinitions.length ?? 0,
          locked: lockedIds.has(tab.id)
        }
      })
  })
  ipcMain.handle('tabs:create', async (event, payload: unknown): Promise<AccountTab> => {
    assertTrustedSender(event)
    const parsed = accountTabCreateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    // 显式选择优先；未指定时使用新数据库的默认设置。
    const wantsHelloGate = parsed.data?.helloGate ?? vault.getSettings().defaultDatabaseHello
    if (wantsHelloGate && parsed.data?.source !== 'bookmarks') {
      // 先确认身份再落库：用户取消就什么都不创建。
      await requireWindowsHello(`新建数据库「${parsed.data?.name ?? '新数据库'}」`)
    }
    const tab = createAccountTab(parsed.data)
    if (tab.source !== 'bookmarks' && parsed.data?.password) {
      await vault.adoptTabKey(tab.id, parsed.data.password)
      pendingNewDatabaseTabIds.add(tab.id)
      syncTabSnapshotFiles(vault.requireData(), [tab.id])
    }
    if (tab.source !== 'bookmarks') {
      // 默认开启时这里只是清掉可能残留的例外；取消勾选则记录成例外。
      vault.setHelloGate(tab.id, wantsHelloGate)
    }
    if (tab.source !== 'bookmarks') {
      // 新建的库立刻进库列表，否则固定/最近打开里看不到刚建的库。
      rememberRecentDatabase(
        tabDatabasePath(tab),
        tab.source === 'kdbx' ? 'kdbx' : 'autologin'
      )
    }
    return tab
  })
  ipcMain.handle('tabs:update', (event, tabId: unknown, payload: unknown): AccountTab => {
    assertTrustedSender(event)
    const parsed = accountTabUpdateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return updateAccountTab(requireId(tabId), parsed.data)
  })
  ipcMain.handle('tabs:delete', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    await deleteAccountTab(requireId(tabId))
  })
  ipcMain.handle(
    'tabs:purge',
    async (
      event,
      tabId: unknown,
      options: unknown
    ): Promise<void> => {
      assertTrustedSender(event)
      const backup =
        typeof options === 'object' && options !== null
          ? (options as { backup?: unknown }).backup === true
          : false
      await purgeAccountTab(requireId(tabId), { backup })
    }
  )
  ipcMain.handle('tabs:purge-info', (event, tabId: unknown): TabPurgeInfo => {
    assertTrustedSender(event)
    return tabPurgeInfo(requireId(tabId))
  })
  ipcMain.handle(
    'tabs:reopen',
    async (event, tabId: unknown): Promise<AccountTab> => {
      assertTrustedSender(event)
      return reopenAccountTab(requireId(tabId))
    }
  )
  ipcMain.handle('tabs:reveal-path', (event, tabId: unknown): string => {
    assertTrustedSender(event)
    const id = requireId(tabId)
    const tab = vault.requireData().tabs.find((entry) => entry.id === id)
    if (!tab) {
      throw new Error('标签页不存在')
    }
    return tabRevealDirectory(tab)
  })
  ipcMain.handle('tabs:reveal', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(tabId)
    const tab = vault.requireData().tabs.find((entry) => entry.id === id)
    if (!tab) {
      throw new Error('标签页不存在')
    }
    const targetDirectory = tabRevealDirectory(tab)
    const error = await shell.openPath(targetDirectory)
    if (error) {
      throw new Error(`无法打开数据库所在文件夹：${error}`)
    }
  })

  ipcMain.handle('sites:list', (event, tabId: unknown) => {
    assertTrustedSender(event)
    const scopedTabId = requireOptionalTabId(tabId)
    return structuredClone(
      vault
        .requireData()
        .sites.filter((site) => !scopedTabId || site.tabId === scopedTabId)
    )
  })
  ipcMain.handle('sites:fetch-icon', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = siteIconFetchInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return fetchSiteIcon(parsed.data.url)
  })
  ipcMain.handle('sites:save', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = siteInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const site = saveSite(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `${parsed.data.id ? '站点已更新' : '站点已创建'}：${site.name}`,
      details: safeLogUrl(site.startUrl)
    })
    return site
  })
  ipcMain.handle('sites:delete', (event, siteId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(siteId)
    const data = vault.requireData()
    if (data.accounts.some((account) => account.siteId === id)) {
      throw new Error('请先删除该站点下的账号')
    }
    data.sites = data.sites.filter((site) => site.id !== id)
    vault.save()
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'data',
      message: '站点已删除'
    })
  })

  ipcMain.handle('groups:list', (event, tabId: unknown): GroupDefinition[] => {
    assertTrustedSender(event)
    return listGroups(requireOptionalTabId(tabId))
  })
  ipcMain.handle('groups:create', (event, payload: unknown): GroupDefinition => {
    assertTrustedSender(event)
    const parsed = groupCreateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const group = createGroup(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `分组已创建：${group.path}`
    })
    return group
  })
  ipcMain.handle('groups:move', (event, payload: unknown): GroupMoveResult => {
    assertTrustedSender(event)
    const parsed = groupMoveInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const result = moveGroup(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `分组已移动：${result.fromPath} → ${result.toPath}`
    })
    return result
  })
  ipcMain.handle('groups:list-favorites', (event) => {
    assertTrustedSender(event)
    return [...vault.requireData().favoriteGroups]
  })
  ipcMain.handle('groups:set-favorite', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = favoriteGroupInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const data = vault.requireData()
    const groupName = parsed.data.groupName.trim()
    if (parsed.data.favorite) {
      data.favoriteGroups = [...new Set([...data.favoriteGroups, groupName])]
    } else {
      data.favoriteGroups = data.favoriteGroups.filter((entry) => entry !== groupName)
    }
    vault.save()
    return [...data.favoriteGroups]
  })
  ipcMain.handle('groups:rename', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = groupRenameInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    renameGroup(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `分组已重命名：${parsed.data.fromName} → ${parsed.data.toName}`
    })
  })
  ipcMain.handle('groups:delete', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = groupDeleteInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const affected = deleteGroup(parsed.data.groupName, parsed.data.tabId)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `分组已删除：${parsed.data.groupName}`,
      details: `${affected} 个站点已移至未分组`
    })
    return affected
  })

  ipcMain.handle('accounts:list', (event) => {
    assertTrustedSender(event)
    return listAccounts()
  })
  ipcMain.handle('accounts:create', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountCreateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const account = createAccount(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `账号已创建：${account.site.name}`,
      details: `用户名：${safeLogValue(account.username)}`
    })
    return account
  })
  ipcMain.handle('accounts:update', (event, accountId: unknown, payload: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    const parsed = accountUpdateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const account = updateAccount(id, parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `账号已更新：${account.site.name}`,
      details: `用户名：${safeLogValue(account.username)}`
    })
    return account
  })
  ipcMain.handle('identities:list', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    return listIdentities(requireOptionalTabId(tabId))
  })
  ipcMain.handle('identities:candidates', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    return listIdentityCandidates(requireOptionalTabId(tabId))
  })
  ipcMain.handle('identities:reveal', async (event, identityId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const identity = findIdentity(vault.requireData(), requireId(identityId))
    return { username: identity.username, password: identity.password }
  })
  ipcMain.handle('identities:otp-secret', async (event, identityId: unknown): Promise<OtpSecretReveal> => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    // 显式查看密钥和 accounts:otp-secret 一样会续期自动锁定。
    const identity = findIdentity(vault.requireData(), requireId(identityId))
    if (!identity.otpSecret) {
      throw new Error('该统一账号尚未配置 OTP')
    }
    return {
      secret: identity.otpSecret,
      issuer: identity.otpIssuer,
      config: identity.otpConfig ?? DEFAULT_OTP_CONFIG,
      expiresAt: Date.now() + 30_000
    }
  })
  ipcMain.handle('identities:otp', async (event, identityId: unknown): Promise<OtpCode> => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    // 只读路径：和 accounts:otp 一样用 peekData，动态码每秒刷新不会续期自动锁定。
    const data = vault.peekData()
    if (!data) {
      throw new Error('保险库已锁定')
    }
    const identity = findIdentity(data, requireId(identityId))
    if (!identity.otpSecret) {
      throw new Error('该统一账号尚未配置 OTP')
    }
    const code = generateTotp(identity.otpSecret, Date.now(), identity.otpConfig)
    return { ...code, issuer: identity.otpIssuer ?? code.issuer }
  })
  ipcMain.handle('identities:create', async (event, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const parsed = identityCreateInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const identity = createIdentity(parsed.data)
    await vault.flushIdentities()
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `统一账号已创建：${identity.platformName}`,
      details: `用户名：${safeLogValue(identity.username)}`
    })
    return identity
  })
  ipcMain.handle('identities:update', async (event, identityId: unknown, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const id = requireId(identityId)
    const parsed = identityUpdateInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const identity = updateIdentity(id, parsed.data)
    await vault.flushIdentities()
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `统一账号已更新：${identity.platformName}`,
      details: `引用账号 ${identity.referenceCount} 个`
    })
    return identity
  })
  ipcMain.handle('identities:remove', async (event, identityId: unknown, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const id = requireId(identityId)
    const parsed = identityRemoveInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const result = removeIdentity(id, parsed.data.mode)
    await vault.flushIdentities()
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message:
        result.mode === 'remove'
          ? `统一账号已删除，${result.affectedAccounts} 个引用账号移入回收站`
          : `统一账号已删除，${result.affectedAccounts} 个引用账号保留原密码`
    })
    return result
  })
  ipcMain.handle('identities:import', async (event, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const parsed = identityImportInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const identity = importIdentity(parsed.data)
    await vault.flushIdentities()
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `统一账号已导入：${identity.platformName}`,
      details: `用户名：${safeLogValue(identity.username)}`
    })
    return identity
  })
  ipcMain.handle('identities:apply', async (event, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const parsed = identityReferenceInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const accounts = applyIdentityToAccounts(parsed.data)
    await vault.flushIdentities()
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `${accounts.length} 个账号已改为引用统一账号`
    })
    return accounts
  })
  ipcMain.handle('identities:verify', async (event, identityId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const id = requireId(identityId)
    await ensureLoginManagersReady()
    if (!identityVerifier) throw new Error('统一账号验证器尚未准备好')
    return identityVerifier.start(id)
  })
  ipcMain.handle('identities:verify-state', (event) => {
    assertTrustedSender(event)
    return identityVerifier?.getState() ?? null
  })
  ipcMain.handle('identities:verify-confirm', async (event) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    if (!identityVerifier) throw new Error('统一账号验证器尚未准备好')
    const state = identityVerifier.confirm()
    if (state.status === 'success') await vault.flushIdentities()
    if (state.status === 'success') {
      appendAppLog(dataDirectory, {
        level: 'success',
        category: 'data',
        message: `统一账号已验证：${state.platformName}`
      })
    }
    return state
  })
  ipcMain.handle('identities:verify-cancel', async (event) => {
    assertTrustedSender(event)
    if (!identityVerifier) return null
    return identityVerifier.cancel()
  })
  ipcMain.handle('accounts:set-strategy-batch', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountBatchStrategyInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const accounts = setAccountStrategyBatch(parsed.data)
    const extras = [
      parsed.data.autoSubmit === undefined ? null : '自动提交',
      parsed.data.pureBrowserMode === undefined ? null : '纯净浏览器模式'
    ].filter((entry): entry is string => entry !== null)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message:
        extras.length === 0
          ? `批量更新 ${accounts.length} 个账号的登录配置`
          : `批量更新 ${accounts.length} 个账号的登录配置和${extras.join('、')}`
    })
    return accounts
  })
  ipcMain.handle('accounts:set-icon-batch', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountBatchIconInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const accounts = setAccountIconBatch(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `批量更新 ${accounts.length} 个账号的 Logo`
    })
    return accounts
  })
  ipcMain.handle('accounts:fetch-icons-batch', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountBatchIconFetchInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    if (iconFetchAbortController) {
      throw new Error('已有网站图标获取任务正在进行')
    }
    const controller = new AbortController()
    iconFetchAbortController = controller
    try {
      const result = await fetchAccountIconsFromSites(
        parsed.data,
        (progress) => sendToRenderer('accounts:icon-fetch-progress', progress),
        controller.signal
      )
      appendAppLog(dataDirectory, {
        level: result.canceled
          ? 'info'
          : result.failedSites.length > 0
            ? 'warning'
            : 'success',
        category: 'data',
        message: `${result.canceled ? '已中断批量获取站点图标' : '批量获取站点图标'}：更新 ${result.updatedSites} 个站点、${result.updatedAccounts} 个账号`,
        ...(result.failedSites.length > 0
          ? { details: `未获取到图标：${result.failedSites.join('、')}` }
          : {})
      })
      return result
    } finally {
      if (iconFetchAbortController === controller) {
        iconFetchAbortController = null
      }
    }
  })
  ipcMain.handle('accounts:cancel-icon-fetch-batch', (event) => {
    assertTrustedSender(event)
    if (!iconFetchAbortController) return false
    iconFetchAbortController.abort()
    return true
  })
  ipcMain.handle('accounts:duplicate', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountDuplicateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const accounts = duplicateAccounts(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `已复制 ${accounts.length} 个账号`,
      details: accounts.map((account) => account.site.name).join('、')
    })
    return accounts
  })
  ipcMain.handle(
    'accounts:set-active-recipe',
    (event, accountId: unknown, recipeId: unknown) => {
      assertTrustedSender(event)
      const id = requireId(accountId)
      const nextRecipeId = recipeId === undefined ? undefined : requireId(recipeId)
      return setActiveAccountRecipe(id, nextRecipeId)
    }
  )
  ipcMain.handle('accounts:delete-recipe', (event, accountId: unknown, recipeId: unknown) => {
    assertTrustedSender(event)
    return deleteAccountRecipe(requireId(accountId), requireId(recipeId))
  })
  ipcMain.handle('accounts:update-recipe', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountRecipeUpdateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return updateAccountRecipe(parsed.data)
  })
  ipcMain.handle('accounts:reorder', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountReorderInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return reorderAccounts(parsed.data)
  })
  ipcMain.handle('accounts:move-to-group', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountMoveInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return moveAccountsToGroup(parsed.data)
  })
  ipcMain.handle('accounts:delete', async (event, accountId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    const data = vault.requireData()
    const account = data.accounts.find((entry) => entry.id === id)
    if (!account) {
      throw new Error('账号不存在')
    }
    await batchManager?.clearSession(id)
    await loginManager?.clearSession(id)
    await clearManagedSessionDirectoriesWithRetry(dataDirectory, id)
    moveAccountsToTrash([id])
    ensureAccountStatuses().removeMany([id])
    sessionIndex.remove(id)
    appendAppLog(dataDirectory, {
      level: 'warning',
      category: 'data',
      message: '账号已移入回收站'
    })
  })
  ipcMain.handle(
    'accounts:delete-many',
    async (event, payload: unknown): Promise<AccountDeleteResult> => {
      assertTrustedSender(event)
      const parsed = accountDeleteManyInputSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(firstIssue(parsed.error))
      }
      const data = vault.requireData()
      const requestedIds = new Set(parsed.data)
      const existingIds = data.accounts
        .filter((account) => requestedIds.has(account.id))
        .map((account) => account.id)
      if (existingIds.length === 0) {
        return { deleted: 0 }
      }

      for (const id of existingIds) {
        await batchManager?.clearSession(id)
        await loginManager?.clearSession(id)
        clearManagedSessionDirectories(dataDirectory, id)
      }
      const deletedSet = new Set(existingIds)
      moveAccountsToTrash(existingIds)
      ensureAccountStatuses().removeMany(existingIds)
      for (const id of existingIds) sessionIndex.remove(id)
      appendAppLog(dataDirectory, {
        level: 'warning',
        category: 'data',
        message: `已将 ${existingIds.length} 个账号移入回收站`
      })
      return { deleted: existingIds.length }
    }
  )
  ipcMain.handle('accounts:list-deleted', (event, tabId: unknown): DeletedAccountWithSite[] => {
    assertTrustedSender(event)
    return listDeletedAccounts(requireOptionalTabId(tabId))
  })
  ipcMain.handle('accounts:restore', (event, accountId: unknown): AccountWithSite => {
    assertTrustedSender(event)
    const account = restoreDeletedAccount(requireId(accountId))
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `账号已恢复：${account.site.name}`
    })
    return account
  })
  ipcMain.handle('accounts:restore-many', (event, payload: unknown): AccountDeleteResult => {
    assertTrustedSender(event)
    const parsed = accountDeleteManyInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const restored = parsed.data.filter((accountId) => {
      try {
        restoreDeletedAccount(accountId)
        return true
      } catch {
        return false
      }
    }).length
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: `已从回收站恢复 ${restored} 个账号`
    })
    return { deleted: restored }
  })
  ipcMain.handle('accounts:purge', (event, accountId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    purgeDeletedAccount(id)
    ensureAccountStatuses().removeMany([id])
    appendAppLog(dataDirectory, {
      level: 'warning',
      category: 'data',
      message: '账号已从回收站永久删除'
    })
  })
  ipcMain.handle('accounts:purge-many', (event, payload: unknown): AccountDeleteResult => {
    assertTrustedSender(event)
    const parsed = accountDeleteManyInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const deleted = purgeDeletedAccounts(parsed.data)
    ensureAccountStatuses().removeMany(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'warning',
      category: 'data',
      message: `已从回收站永久删除 ${deleted} 个账号`
    })
    return { deleted }
  })
  ipcMain.handle('accounts:reveal', (event, accountId: unknown): PasswordReveal => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    const account = vault.requireData().accounts.find((entry) => entry.id === id)
    if (!account) {
      throw new Error('账号不存在')
    }
    return { password: account.password, expiresAt: Date.now() + 10_000 }
  })
  ipcMain.handle('accounts:otp-secret', (event, accountId: unknown): OtpSecretReveal => {
    assertTrustedSender(event)
    // 显式查看密钥属于读操作，但和 accounts:reveal 一样会续期自动锁定。
    const data = vault.requireData()
    const account = data.accounts.find((entry) => entry.id === requireId(accountId))
    if (!account) {
      throw new Error('账号不存在')
    }
    const otp = resolveAccountOtp(data, account)
    if (!otp) {
      throw new Error('该账号尚未配置 OTP')
    }
    return {
      secret: otp.secret,
      issuer: otp.issuer,
      config: otp.config ?? DEFAULT_OTP_CONFIG,
      expiresAt: Date.now() + 30_000
    }
  })
  ipcMain.handle('accounts:otp', (event, accountId: unknown): OtpCode => {
    assertTrustedSender(event)
    // 只读路径：不能用 requireData()，否则每秒轮询会不断续期自动锁定。
    const data = vault.peekData()
    if (!data) {
      throw new Error('保险库已锁定')
    }
    const account = data.accounts.find((entry) => entry.id === requireId(accountId))
    if (!account) {
      throw new Error('账号不存在')
    }
    const otp = resolveAccountOtp(data, account)
    if (!otp) {
      throw new Error('该账号尚未配置 OTP')
    }
    const code = generateTotp(otp.secret, Date.now(), otp.config)
    return { ...code, issuer: otp.issuer ?? code.issuer }
  })
  ipcMain.handle(
    'accounts:otp-preview',
    (event, payload: unknown): OtpCode => {
      assertTrustedSender(event)
      const input =
        typeof payload === 'string' ? { secret: payload } : (payload as { secret?: unknown; config?: OtpConfig })
      if (!input || typeof input.secret !== 'string' || !input.secret.trim()) {
        throw new Error('请输入 OTP 密钥')
      }
      return generateTotp(input.secret, Date.now(), input.config)
    }
  )
  ipcMain.handle(
    'accounts:list-credential-history',
    (event, accountId: unknown): CredentialHistoryEntry[] => {
      assertTrustedSender(event)
      const { account } = requireAccountAndSite(requireId(accountId))
      return listAccountCredentialHistory(account)
    }
  )
  ipcMain.handle(
    'accounts:reveal-credential-history',
    (event, accountId: unknown, historyId: unknown): CredentialHistoryReveal => {
      assertTrustedSender(event)
      const { account } = requireAccountAndSite(requireId(accountId))
      return revealAccountCredentialHistory(account, requireId(historyId))
    }
  )
  ipcMain.handle(
    'accounts:restore-credential-history',
    (event, accountId: unknown, historyId: unknown): AccountWithSite => {
      assertTrustedSender(event)
      const { account, site } = requireAccountAndSite(requireId(accountId))
      const restored = restoreAccountCredentialHistory(
        account,
        requireId(historyId),
        new Date().toISOString()
      )
      if (!restored) {
        return toPublicAccount(account, site)
      }
      account.updatedAt = new Date().toISOString()
      vault.save()
      appendAppLog(dataDirectory, {
        level: 'success',
        category: 'data',
        message: `账号凭据已从历史版本还原：${site.name}`
      })
      return toPublicAccount(account, site)
    }
  )
  ipcMain.handle(
    'accounts:delete-credential-history',
    (event, accountId: unknown, historyId: unknown) => {
      assertTrustedSender(event)
      const { account, site } = requireAccountAndSite(requireId(accountId))
      if (!deleteCredentialHistoryEntry(account, requireId(historyId))) {
        throw new Error('历史凭据版本不存在')
      }
      account.updatedAt = new Date().toISOString()
      vault.save()
      appendAppLog(dataDirectory, {
        level: 'success',
        category: 'data',
        message: `已删除一条账号历史凭据：${site.name}`
      })
    }
  )
  ipcMain.handle(
    'accounts:clear-credential-history',
    (event, accountId: unknown) => {
      assertTrustedSender(event)
      const { account, site } = requireAccountAndSite(requireId(accountId))
      const removed = clearAccountCredentialHistory(account)
      if (removed === 0) return
      account.updatedAt = new Date().toISOString()
      vault.save()
      appendAppLog(dataDirectory, {
        level: 'success',
        category: 'data',
        message: `已清空账号历史凭据：${site.name}`,
        details: `删除 ${removed} 个历史版本`
      })
    }
  )
  ipcMain.handle('accounts:copy', async (event, accountId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    const account = vault.requireData().accounts.find((entry) => entry.id === id)
    if (!account) {
      throw new Error('账号不存在')
    }
    const recording = loginManager?.getState()
    const recordingThisAccount =
      recording?.recording === true && recording.accountId === account.id
    await copySecret(account.password, recordingThisAccount ? 120_000 : 30_000)
    await loginManager?.rememberClipboardSource(
      account.id,
      'password',
      account.password
    )
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'data',
      message: '账号密码已复制到剪贴板'
    })
  })
  ipcMain.handle('accounts:copy-username', async (event, accountId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    const account = vault.requireData().accounts.find((entry) => entry.id === id)
    if (!account) {
      throw new Error('账号不存在')
    }
    await clipboard.writeText(account.username)
    await loginManager?.rememberClipboardSource(
      account.id,
      'username',
      account.username
    )
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'data',
      message: '账号用户名已复制到剪贴板'
    })
  })
  ipcMain.handle('accounts:copy-url', async (event, accountId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    const data = vault.requireData()
    const account = data.accounts.find((entry) => entry.id === id)
    if (!account) {
      throw new Error('账号不存在')
    }
    const site = data.sites.find((entry) => entry.id === account.siteId)
    if (!site) {
      throw new Error('站点不存在')
    }
    await clipboard.writeText(site.startUrl)
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'data',
      message: '站点 URL 已复制到剪贴板',
      details: safeLogUrl(site.startUrl)
    })
  })
  ipcMain.handle('clipboard:write-secret', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = clipboardSecretInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    try {
      await copySecret(parsed.data.value)
      appendAppLog(dataDirectory, {
        level: 'info',
        category: 'clipboard',
        message: '密码生成器结果已复制到剪贴板'
      })
    } catch (error) {
      appendAppLog(dataDirectory, {
        level: 'error',
        category: 'error',
        message: '复制密码失败',
        details: sanitizeLogDetails(
          error instanceof Error ? error.message : String(error)
        )
      })
      throw new Error('复制密码失败')
    }
  })
  ipcMain.handle(
    'bookmarks:visit',
    async (event, accountId: unknown): Promise<BookmarkVisitResult> => {
      assertTrustedSender(event)
      const id = requireId(accountId)
      const data = vault.requireData()
      const account = data.accounts.find((entry) => entry.id === id)
      const site = account
        ? data.sites.find((entry) => entry.id === account.siteId)
        : null
      const tab = account
        ? data.tabs.find((entry) => entry.id === account.tabId)
        : null
      if (!account || !site || tab?.source !== 'bookmarks') {
        throw new Error('书签不存在')
      }
      let status: 'success' | 'error' = 'success'
      let reason = '已在系统默认浏览器中打开'
      try {
        await shell.openExternal(site.startUrl)
      } catch (error) {
        status = 'error'
        reason =
          error instanceof Error ? error.message : '无法在系统默认浏览器中打开'
      }
      appendAppLog(dataDirectory, {
        level: status === 'success' ? 'info' : 'error',
        category: 'visit',
        message: `书签访问${status === 'success' ? '成功' : '失败'}：${site.name}`,
        details: safeLogUrl(site.startUrl)
      })
      return { status, reason }
    }
  )

  ipcMain.handle('login:start', async (event, payload: unknown): Promise<LoginViewState> => {
    assertTrustedSender(event)
    const parsed = loginStartSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    if (parsed.data.mode !== 'record') {
      throw new Error('普通登录已改为批量打开默认浏览器，请使用批量登录入口')
    }
    await ensureLoginManagersReady()
    if (batchManager?.getState()?.active) {
      throw new Error('批量打开进行中，请等待任务结束后再录制')
    }
    await batchManager?.closeAccount(parsed.data.accountId)
    if (!loginManager) {
      throw new Error('登录窗口尚未准备好')
    }
    return loginManager.start(
      parsed.data.accountId,
      parsed.data.mode as LoginMode,
      parsed.data.replaceRecipeId
    )
  })
  ipcMain.handle('login:start-batch', async (event, payload: unknown): Promise<LoginBatchState> => {
    assertTrustedSender(event)
    const parsed = loginBatchStartSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    await ensureLoginManagersReady()
    if (loginManager?.getState().active) {
      throw new Error('录制进行中，请先结束录制')
    }
    if (!batchManager) {
      throw new Error('批量登录尚未准备好')
    }
    const state = await batchManager.start(parsed.data)
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'login',
      message: `批量登录已启动，共 ${state.total} 个账号`
    })
    return state
  })
  ipcMain.handle('login:trial-start', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = loginTrialStartSchema.safeParse(payload ?? {})
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    await ensureLoginManagersReady()
    if (!loginManager) {
      throw new Error('登录窗口尚未准备好')
    }
    return loginManager.trialStart(parsed.data)
  })
  ipcMain.handle('login:trial-continue', async (event) => {
    assertTrustedSender(event)
    await ensureLoginManagersReady()
    if (!loginManager) {
      throw new Error('登录窗口尚未准备好')
    }
    return loginManager.trialContinue()
  })
  ipcMain.handle('login:get-batch-state', (event) => {
    assertTrustedSender(event)
    return batchManager?.getState() ?? null
  })
  ipcMain.handle('login:get-account-statuses', (event) => {
    assertTrustedSender(event)
    return ensureAccountStatuses().list()
  })
  ipcMain.handle('login:clear-manual-hold', (event, payload: unknown) => {
    assertTrustedSender(event)
    const accountId = requireId(payload)
    const store = ensureAccountStatuses()
    store.clearManualHold(accountId)
    return store.list()
  })
  ipcMain.handle('login:dismiss-account-status', (event, payload: unknown) => {
    assertTrustedSender(event)
    const accountId = requireId(payload)
    return ensureAccountStatuses().dismiss(accountId)
  })
  ipcMain.handle('login:dismiss-finished-statuses', (event) => {
    assertTrustedSender(event)
    return ensureAccountStatuses().dismissFinished()
  })
  ipcMain.handle('login:retry-account', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const accountId = requireId(payload)
    await ensureLoginManagersReady()
    if (loginManager?.getState().active) {
      throw new Error('录制进行中，请先结束录制')
    }
    if (!batchManager) {
      throw new Error('批量登录尚未准备好')
    }
    if (batchManager.getState()?.active) {
      throw new Error('批量登录进行中，请稍后再试')
    }
    const state = await batchManager.start([accountId], { retryHeld: true })
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'login',
      message: `已重新开始单个账号的自动登录：${accountId}`
    })
    return state
  })
  ipcMain.handle('login:retry-accounts', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = loginBatchStartSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    await ensureLoginManagersReady()
    if (loginManager?.getState().active) {
      throw new Error('录制进行中，请先结束录制')
    }
    if (!batchManager) {
      throw new Error('批量登录尚未准备好')
    }
    if (batchManager.getState()?.active) {
      throw new Error('批量登录进行中，请稍后再试')
    }
    const state = await batchManager.start(parsed.data, { retryHeld: true })
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'login',
      message: `已批量重试 ${parsed.data.length} 个账号的自动登录`
    })
    return state
  })
  ipcMain.handle('login:cancel-batch', async (event) => {
    assertTrustedSender(event)
    await ensureLoginManagersReady()
    if (!batchManager) {
      throw new Error('没有可中断的批量登录任务')
    }
    return batchManager.cancel()
  })
  ipcMain.handle('login:close', async (event) => {
    assertTrustedSender(event)
    await closeRecordingManager()
    await ensureLoginManagersReady()
  })
  ipcMain.handle('login:retry', async (event) => {
    assertTrustedSender(event)
    await loginManager?.retry()
  })
  ipcMain.handle('login:trust-origin', async (event) => {
    assertTrustedSender(event)
    await loginManager?.trustCurrentOrigin()
  })
  ipcMain.handle('login:focus-browser', async (event) => {
    assertTrustedSender(event)
    await loginManager?.focusBrowser()
  })
  ipcMain.handle('login:finish-recording', async (event, payload: unknown) => {
    assertTrustedSender(event)
    if (!loginManager) {
      throw new Error('登录窗口尚未准备好')
    }
    const parsed = loginFinishRecordingSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const recordingState = loginManager.getState()
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'login',
      message: '收到登录流程录制保存请求',
      details: `账号：${recordingState.accountLabel || '未知'}；步骤：${recordingState.recordingStepCount}`
    })
    return loginManager.finishRecording(parsed.data?.name)
  })
  ipcMain.handle('login:recording-save-status', (event) => {
    assertTrustedSender(event)
    return loginManager?.getRecordingSaveStatus() ?? { state: 'idle' }
  })
  ipcMain.handle('login:cancel-recording', (event) => {
    assertTrustedSender(event)
    loginManager?.cancelRecording()
  })
  ipcMain.handle('login:undo-recording-step', async (event) => {
    assertTrustedSender(event)
    if (!loginManager) {
      throw new Error('登录窗口尚未准备好')
    }
    return loginManager.undoRecordingStep()
  })
  ipcMain.handle('login:pause-recording', async (event) => {
    assertTrustedSender(event)
    if (!loginManager) {
      throw new Error('登录窗口尚未准备好')
    }
    return loginManager.pauseRecording()
  })
  ipcMain.handle('login:resume-recording', async (event) => {
    assertTrustedSender(event)
    if (!loginManager) {
      throw new Error('登录窗口尚未准备好')
    }
    return loginManager.resumeRecording()
  })
  ipcMain.handle('login:test-selector', async (event, payload: unknown): Promise<SelectorTestResult> => {
    assertTrustedSender(event)
    const parsed = selectorTestInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return testSelector(parsed.data)
  })
  ipcMain.handle('login:clear-session', async (event, accountId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    await batchManager?.clearSession(id)
    await loginManager?.clearSession(id)
    await clearManagedSessionDirectoriesWithRetry(dataDirectory, id)
  })
  ipcMain.handle('login:get-state', (event) => {
    assertTrustedSender(event)
    return loginManager?.getState() ?? null
  })
  ipcMain.handle('login:set-embedded-bounds', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = embeddedBrowserBoundsSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    if (loginManager?.getState().active) {
      loginManager.setEmbeddedBounds(parsed.data)
    } else {
      batchManager?.setEmbeddedBounds(parsed.data)
    }
  })
  ipcMain.handle('login:set-embedded-active', (event, accountId: unknown) => {
    assertTrustedSender(event)
    if (loginManager?.getState().active) {
      loginManager.setEmbeddedActive()
    } else {
      batchManager?.setEmbeddedActive(requireId(accountId))
    }
  })
  ipcMain.handle('login:close-embedded-tabs', (event) => {
    assertTrustedSender(event)
    batchManager?.closeEmbeddedTabs()
  })

  // 外部浏览器的地址栏读不到时返回 null，浮条退回空态，不报错。
  ipcMain.handle(
    'browser:current-page',
    async (event): Promise<BrowserPageSnapshot | null> => {
      assertTrustedSender(event)
      if (process.platform !== 'win32') return null
      try {
        const result = await requestNative<BrowserPageSnapshot | null>(
          'browser-page',
          undefined,
          4000
        )
        if (!result || typeof result.url !== 'string') return null
        return {
          url: result.url,
          title: typeof result.title === 'string' ? result.title : '',
          browser: true
        }
      } catch {
        return null
      }
    }
  )

  ipcMain.handle('browser:list-tabs', (event): EmbeddedBrowserTab[] => {
    assertTrustedSender(event)
    return embeddedBrowserController.list()
  })
  ipcMain.handle('browser:open-url', async (event, value: unknown) => {
    assertTrustedSender(event)
    if (typeof value !== 'string') {
      throw new Error('请输入有效的 http 或 https 地址')
    }
    return embeddedBrowserController.openUrl(normalizeUrl(value))
  })
  ipcMain.handle('browser:activate', (event, label: unknown) => {
    assertTrustedSender(event)
    embeddedBrowserController.activate(requireId(label))
  })
  ipcMain.handle('browser:close', (event, label: unknown) => {
    assertTrustedSender(event)
    const id = requireId(label)
    embeddedBrowserController.close(id)
    loginManager?.forgetEmbeddedLabel(id)
    batchManager?.forgetEmbeddedLabel(id)
  })
  ipcMain.handle('browser:navigate', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = payload as { label?: unknown; url?: unknown } | null
    const label = requireId(parsed?.label)
    if (typeof parsed?.url !== 'string') {
      throw new Error('请输入有效的 http 或 https 地址')
    }
    return embeddedBrowserController.navigate(label, normalizeUrl(parsed.url))
  })
  ipcMain.handle('browser:back', async (event, label: unknown) => {
    assertTrustedSender(event)
    await embeddedBrowserController.back(requireId(label))
  })
  ipcMain.handle('browser:reload', async (event, label: unknown) => {
    assertTrustedSender(event)
    await embeddedBrowserController.reload(requireId(label))
  })
  ipcMain.handle('browser:set-bounds', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = payload as {
      label?: unknown
      bounds?: unknown
    } | null
    const label = requireId(parsed?.label)
    const bounds = embeddedBrowserBoundsSchema.safeParse(parsed?.bounds)
    if (!bounds.success) {
      throw new Error(firstIssue(bounds.error))
    }
    embeddedBrowserController.setBounds(label, bounds.data)
  })
  ipcMain.handle('browser:hide-all', (event) => {
    assertTrustedSender(event)
    embeddedBrowserController.hideAll()
  })

  ipcMain.handle('settings:get', (event) => {
    assertTrustedSender(event)
    return vault.getSettings()
  })
  ipcMain.handle('settings:update', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = appSettingsPatchSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    if (parsed.data.proxy) {
      parsed.data.proxy.enabled = parsed.data.proxy.mode === 'custom'
    }
    const previousSettings = vault.getSettings()
    if (parsed.data.recordingDraftDirectory !== undefined) {
      migratePendingRecipeFiles(
        resolveRecordingDraftDirectory(
          dataDirectory,
          previousSettings.recordingDraftDirectory
        ),
        resolveRecordingDraftDirectory(
          dataDirectory,
          parsed.data.recordingDraftDirectory
        )
      )
    }
    const settings = vault.updateSettings(parsed.data)
    if (parsed.data.browserExecutablePath !== undefined) {
      applyBrowserExecutableOverride()
    }
    if (parsed.data.trashRetentionDays) {
      purgeExpiredDeletedAccounts()
    }
    if (parsed.data.proxy) {
      appendAppLog(dataDirectory, {
        level: 'info',
        category: 'proxy',
        message:
          settings.proxy.mode === 'system'
            ? '网络代理已切换为跟随系统'
            : `网络代理配置已更新（${settings.proxy.enabled ? '自定义代理' : '直连'}）`
      })
    }
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'settings',
      message: '应用设置已更新',
      details: Object.keys(parsed.data).join('、')
    })
    applyInterfaceScale(settings.interfaceScale)
    await applySystemProxy(settings.proxy)
    await syncTrustedCertificateSpki(settings)
    await syncOpenRoots(settings)
    return settings
  })
  ipcMain.handle('network:test-proxy', async (event, payload: unknown): Promise<ProxyTestResult> => {
    assertTrustedSender(event)
    const parsed = proxyTestInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const result = await testProxy(parsed.data)
    appendAppLog(dataDirectory, {
      level: result.ok ? 'success' : 'error',
      category: 'proxy',
      message: `网络代理连通性测试${result.ok ? '成功' : '失败'}：${safeLogUrl(
        parsed.data.testUrl
      )}`,
      details: sanitizeLogDetails(result.message)
    })
    return result
  })

  ipcMain.handle('data:export-vault', async (event, payload: unknown): Promise<FileOperationResult> => {
    assertTrustedSender(event)
    const parsed = dataExportInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const data = vault.requireData()
    const tab = data.tabs.find((entry) => entry.id === parsed.data.tabId)
    if (!tab) {
      throw new Error('导出标签页不存在')
    }
    if (!mainWindow) {
      return { canceled: true }
    }

    const format: DataExportFormat | 'html' =
      parsed.data.format ??
      (tab.source === 'csv'
        ? 'csv'
        : tab.source === 'kdbx'
          ? 'kdbx'
          : tab.source === 'bookmarks'
            ? 'html'
            : 'autologin')
    const filterNames: Record<typeof format, string> = {
      autologin: 'AutoLogin 加密配置',
      csv: 'CSV 账号文件（加密）',
      'csv-plain': 'CSV 账号文件（明文模板）',
      kdbx: 'KeePass KDBX 数据库',
      html: '浏览器书签 HTML'
    }
    const extensions: Record<typeof format, string> = {
      autologin: 'autologin',
      csv: 'csv',
      'csv-plain': 'csv',
      kdbx: 'kdbx',
      html: 'html'
    }
    const requestedBase = parsed.data.fileName
      ? safeFileBaseName(
          parsed.data.fileName.replace(
            new RegExp(`\\.${extensions[format]}$`, 'i'),
            ''
          )
        )
      : ''
    const defaultName = `${requestedBase || `${safeFileBaseName(tab.name)}-${fileDateStamp()}`}.${extensions[format]}`
    const selection = await dialog.showSaveDialog(mainWindow, {
      title:
        format === 'autologin'
          ? '导出 AutoLogin 加密配置'
          : format === 'kdbx'
            ? '导出 KDBX 数据库'
            : format === 'csv'
              ? '导出加密 CSV 账号'
              : format === 'csv-plain'
                ? '导出明文 CSV 账号'
                : '导出浏览器书签',
      buttonLabel: '导出',
      defaultPath: join(app.getPath('documents'), defaultName),
      filters: [{ name: filterNames[format], extensions: [extensions[format]] }]
    })
    if (selection.canceled || !selection.filePath) {
      return { canceled: true }
    }

    if (format === 'autologin') {
      if (!parsed.data.password) {
        throw new Error('导出 AutoLogin 加密配置需要设置导出密码')
      }
      await vault.exportSnapshotEncryptedTo(
        selection.filePath,
        serializeTabAutologinSnapshot(data, tab.id),
        parsed.data.password
      )
    } else if (format === 'csv-plain') {
      writeFileSync(selection.filePath, serializeTabCsv(data, tab.id), {
        encoding: 'utf8',
        mode: 0o600
      })
    } else if (format === 'csv') {
      if (!parsed.data.password) {
        throw new Error('导出 CSV 账号需要设置导出密码')
      }
      const serialized = await encryptBufferWithPassword(
        Buffer.from(serializeTabCsv(data, tab.id), 'utf8'),
        parsed.data.password,
        'autologin-csv'
      )
      writeFileSync(selection.filePath, serialized, {
        encoding: 'utf8',
        mode: 0o600
      })
    } else if (format === 'kdbx') {
      if (!parsed.data.password) {
        throw new Error('导出 KDBX 数据库需要设置数据库主密码')
      }
      if (parsed.data.password.length < 10) {
        throw new Error('数据库主密码至少需要 10 个字符')
      }
      const buffer = await serializeTabKdbx(data, tab.id, parsed.data.password)
      writeFileSync(selection.filePath, Buffer.from(buffer), { mode: 0o600 })
    } else {
      writeFileSync(selection.filePath, serializeTabBookmarks(data, tab.id), {
        encoding: 'utf8',
        mode: 0o600
      })
    }

    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message:
        format === 'autologin'
          ? '加密配置已导出'
          : format === 'kdbx'
            ? 'KDBX 数据库已导出'
            : format === 'csv'
              ? '加密 CSV 账号已导出'
              : format === 'csv-plain'
                ? '明文 CSV 账号已导出'
                : '浏览器书签已导出',
      details: `${tab.name}；${basename(selection.filePath)}`
    })
    return {
      canceled: false,
      fileName: basename(selection.filePath),
      filePath: selection.filePath
    }
  })
  ipcMain.handle('data:export-csv-template', async (event): Promise<FileOperationResult> => {
    assertTrustedSender(event)
    if (!mainWindow) {
      return { canceled: true }
    }
    const selection = await dialog.showSaveDialog(mainWindow, {
      title: '保存 CSV 导入模板',
      buttonLabel: '保存模板',
      defaultPath: join(app.getPath('documents'), 'AutoLogin-import-template.csv'),
      filters: [{ name: 'CSV 模板', extensions: ['csv'] }]
    })
    if (selection.canceled || !selection.filePath) {
      return { canceled: true }
    }
    writeFileSync(selection.filePath, `\uFEFF${CSV_TEMPLATE}\r\n`, {
      encoding: 'utf8',
      mode: 0o600
    })
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'data',
      message: 'CSV 导入模板已保存',
      details: basename(selection.filePath)
    })
    return {
      canceled: false,
      fileName: basename(selection.filePath),
      filePath: selection.filePath
    }
  })

  ipcMain.handle('data:export-records', async (event, payload: unknown): Promise<FileOperationResult> => {
    assertTrustedSender(event)
    const parsed = accountExportInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    if (!mainWindow) return { canceled: true }
    const input = parsed.data
    const data = vault.requireData()
    const allowed = input.accountIds ? new Set(input.accountIds) : null
    const accounts = data.accounts.filter(
      (account) =>
        (!input.tabId || account.tabId === input.tabId) &&
        (!allowed || allowed.has(account.id))
    )
    if (input.includePasswords) {
      if (!input.masterPassword) {
        throw new Error('导出密码前需要输入数据库密码')
      }
      const tabIds = Array.from(new Set(accounts.map((account) => account.tabId)))
      for (const tabId of tabIds) {
        if (!(await vault.verifyTabPassword(tabId, input.masterPassword))) {
          throw new Error('数据库密码不正确，未导出任何文件')
        }
      }
      if (tabIds.length === 0) {
        throw new Error('没有可导出的数据库')
      }
    }
    const sites = new Map(data.sites.map((site) => [site.id, site]))
    const rows: AccountExportRow[] = accounts.map((account) => {
      const site = sites.get(account.siteId)
      return {
        site: site?.name ?? account.label,
        url: site?.startUrl ?? '',
        group: site?.group ?? '',
        username: account.username,
        password: input.includePasswords ? account.password : '',
        note: account.note ?? '',
        otp: resolveAccountOtp(data, account) ? '已启用' : '',
        lastUsedAt: account.lastUsedAt ?? ''
      }
    })
    const fields = filterExportFields(input.fields, input.includePasswords)
    const content =
      input.format === 'csv'
        ? exportRowsToCsv(rows, fields)
        : input.format === 'json'
          ? exportRowsToJson(rows, fields)
          : exportRowsToMarkdown(rows, fields)
    const tab = input.tabId ? data.tabs.find((entry) => entry.id === input.tabId) : undefined
    const baseName = safeFileBaseName(
      input.fileName?.replace(/\.(csv|json|md)$/i, '') || `${tab?.name ?? 'AutoLogin 导出'}-${fileDateStamp()}`
    )
    const extension = input.format
    const selection = await dialog.showSaveDialog(mainWindow, {
      title: '导出账号数据',
      buttonLabel: '导出',
      defaultPath: join(app.getPath('documents'), `${baseName}.${extension}`),
      filters: [
        {
          name: input.format === 'csv' ? 'CSV 文件' : input.format === 'json' ? 'JSON 文件' : 'Markdown 报表',
          extensions: [extension]
        }
      ]
    })
    if (selection.canceled || !selection.filePath) {
      return { canceled: true }
    }
    writeFileSync(selection.filePath, content, { encoding: 'utf8', mode: 0o600 })
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'data',
      message: input.format === 'csv' ? '账号数据已导出为 CSV' : input.format === 'json' ? '账号数据已导出为 JSON' : '账号数据已导出为 Markdown',
      details: `${rows.length} 条；${basename(selection.filePath)}`
    })
    return {
      canceled: false,
      fileName: basename(selection.filePath),
      filePath: selection.filePath
    }
  })

  ipcMain.handle('export:save-text', async (event, payload: unknown): Promise<FileOperationResult> => {
    assertTrustedSender(event)
    const input = payload as { content?: unknown; fileName?: unknown; extension?: unknown }
    if (typeof input?.content !== 'string' || !input.content) {
      throw new Error('没有可导出的内容')
    }
    if (input.content.length > 5_000_000) {
      throw new Error('导出内容过大，请缩小范围')
    }
    if (!mainWindow) return { canceled: true }
    const extension = input.extension === 'json' ? 'json' : input.extension === 'md' ? 'md' : 'csv'
    const baseName = safeFileBaseName(
      typeof input.fileName === 'string' ? input.fileName.replace(/\.(csv|json|md)$/i, '') : `AutoLogin 报表-${fileDateStamp()}`
    )
    const selection = await dialog.showSaveDialog(mainWindow, {
      title: '保存导出文件',
      buttonLabel: '保存',
      defaultPath: join(app.getPath('documents'), `${baseName}.${extension}`),
      filters: [{ name: '导出文件', extensions: [extension] }]
    })
    if (selection.canceled || !selection.filePath) return { canceled: true }
    writeFileSync(selection.filePath, input.content, { encoding: 'utf8', mode: 0o600 })
    return {
      canceled: false,
      fileName: basename(selection.filePath),
      filePath: selection.filePath
    }
  })

  ipcMain.handle('data:open-path', async (event, payload: unknown): Promise<void> => {
    assertTrustedSender(event)
    const input = payload as { path?: unknown }
    if (typeof input?.path !== 'string' || !input.path) {
      throw new Error('缺少文件路径')
    }
    const error = await shell.openPath(input.path)
    if (error) throw new Error(error)
  })

  ipcMain.handle(
    'data:reveal-export-path',
    async (event, payload: unknown): Promise<void> => {
      assertTrustedSender(event)
      const input = payload as { path?: unknown }
      if (typeof input?.path !== 'string' || !input.path) {
        throw new Error('缺少文件路径')
      }
      const error = await shell.showItemInFolder(input.path)
      if (error) throw new Error(error)
    }
  )

  ipcMain.handle('data:choose-csv', async (event, payload: unknown): Promise<CsvFileSelection | null> => {
    assertTrustedSender(event)
    const parsedInput = csvImportInputSchema.safeParse(payload)
    if (!parsedInput.success) {
      throw new Error(firstIssue(parsedInput.error))
    }
    if (!mainWindow) return null
    cleanExpiredCsvSelections()
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: '导入标准 CSV 账号',
      buttonLabel: '导入',
      properties: ['openFile'],
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }]
    })
    const selectedPath = selection.filePaths[0]
    if (selection.canceled || !selectedPath) {
      return null
    }
    const path = normalizeSelectedPath(selectedPath)
    if (!existsSync(path)) {
      throw new Error('所选 CSV 文件已被移动或删除，请重新选择')
    }
    const inspection = await inspectCsvFile(path)
    const token = randomUUID()
    pendingCsvSelections.set(token, {
      path,
      fileName: basename(path),
      size: inspection.size,
      encrypted: inspection.encrypted,
      mode: parsedInput.data.mode,
      tabId: parsedInput.data.tabId,
      expiresAt: Date.now() + 10 * 60 * 1000
    })
    return {
      token,
      fileName: basename(path),
      size: inspection.size,
      encrypted: inspection.encrypted
    }
  })
  ipcMain.handle('data:import-csv', async (event, payload: unknown): Promise<ImportPreview | null> => {
    assertTrustedSender(event)
    const parsedInput = csvSelectionImportSchema.safeParse(payload)
    if (!parsedInput.success) {
      throw new Error(firstIssue(parsedInput.error))
    }
    cleanExpiredCsvSelections()
    const selection = pendingCsvSelections.get(parsedInput.data.token)
    if (!selection) {
      throw new Error('CSV 文件选择已过期，请重新选择文件')
    }
    if (selection.encrypted && !parsedInput.data.password) {
      throw new Error('该 CSV 文件已加密，请输入导出时设置的密码')
    }
    try {
      const parsed = await parseCsvImport(selection.path, parsedInput.data.password)
      const preview = stageImportPreview({
        parsed,
        source: 'csv',
        fileName: selection.fileName,
        mode: selection.mode,
        currentTabId: selection.tabId,
        sourcePath:
          selection.mode === 'new' ? normalizeSelectedPath(selection.path) : undefined
      })
      pendingCsvSelections.delete(parsedInput.data.token)
      return preview
    } catch (error) {
      appendImportFailureLog('CSV 账号', selection.fileName, error)
      throw error
    }
  })
  ipcMain.handle('data:choose-database', async (event): Promise<LocalDatabaseOpenSelection | null> => {
    assertTrustedSender(event)
    if (!mainWindow) return null
    cleanExpiredDatabaseSelections()
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: '打开数据库（.autologin / .kdbx）',
      buttonLabel: '打开数据库',
      // 固定从应用数据目录起步，避免对话框记成上次翻到的无关位置
      ...(existsSync(dataDirectory) ? { defaultPath: dataDirectory } : {}),
      properties: ['openFile'],
      filters: [
        {
          name: 'AutoLogin / KDBX 数据库',
          extensions: ['autologin', 'kdbx']
        }
      ]
    })
    const selectedPath = selection.filePaths[0]
    if (selection.canceled || !selectedPath) {
      return null
    }
    return openDatabaseFile(normalizeSelectedPath(selectedPath))
  })
  ipcMain.handle(
    'data:open-database-path',
    async (event, payload: unknown): Promise<LocalDatabaseOpenSelection | null> => {
      assertTrustedSender(event)
      const input = payload as { path?: unknown }
      if (typeof input?.path !== 'string' || !input.path.trim()) {
        throw new Error('缺少数据库路径')
      }
      return openDatabaseFile(input.path.trim())
    }
  )
  ipcMain.handle('data:database-shelf', (event): DatabaseShelf => {
    assertTrustedSender(event)
    return scanDatabaseShelf()
  })
  ipcMain.handle('data:database-library', (event): DatabaseLibrary => {
    assertTrustedSender(event)
    return buildDatabaseLibrary()
  })

  ipcMain.handle('data:bookmark-library', (event): BookmarkLibrary => {
    assertTrustedSender(event)
    return buildBookmarkLibrary()
  })
  ipcMain.handle('data:open-bookmark-file', async (event, payload: unknown): Promise<DataImportResult> => {
    assertTrustedSender(event)
    const input = payload as { path?: unknown }
    if (typeof input?.path !== 'string' || !input.path.trim()) {
      throw new Error('缺少书签文件路径')
    }
    const filePath = resolve(input.path.trim())
    if (!existsSync(filePath)) {
      throw new Error('书签文件已被移动或删除，请刷新列表')
    }
    const parsed = await parseBookmarksImport(filePath)
    const result = await applyDataImport(parsed, 'bookmarks', basename(filePath))
    appendImportLog(result, basename(filePath))
    return result
  })
  ipcMain.handle('data:open-bookmarks-folder', async (event) => {
    assertTrustedSender(event)
    const directory = bookmarksDirectory()
    mkdirSync(directory, { recursive: true })
    const error = await shell.openPath(directory)
    if (error) {
      throw new Error(`无法打开书签目录：${error}`)
    }
  })
  ipcMain.handle('data:pin-database', (event, payload: unknown): DatabaseLibrary => {
    assertTrustedSender(event)
    const input = payload as { path?: unknown; pinned?: unknown }
    if (typeof input?.path !== 'string' || !input.path.trim()) {
      throw new Error('缺少数据库路径')
    }
    databaseIndex?.setPinned(input.path.trim(), input.pinned === true)
    return buildDatabaseLibrary()
  })
  ipcMain.handle('data:forget-recent-database', (event, payload: unknown): void => {
    assertTrustedSender(event)
    const input = payload as { path?: unknown }
    if (typeof input?.path !== 'string' || !input.path.trim()) {
      throw new Error('缺少数据库路径')
    }
    forgetDatabaseFromLibrary(input.path.trim())
  })
  ipcMain.handle(
    'data:import-database',
    async (event, payload: unknown): Promise<LocalDatabaseImportResult> => {
      assertTrustedSender(event)
      const parsed = autologinSelectionImportSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(firstIssue(parsed.error))
      }
      cleanExpiredDatabaseSelections()
      const selection = pendingDatabaseSelections.get(parsed.data.token)
      if (!selection) {
        throw new Error('数据库选择已过期，请重新选择文件')
      }
      try {
        const databasePath = resolveSelectedDatabasePath(
          selection.path,
          selection.kind
        )
        if (!databasePath) {
          pendingDatabaseSelections.delete(parsed.data.token)
          throw new Error('所选数据库文件已被移动或删除，请重新选择')
        }
        purgeMissingDatabaseTabs(true)
        const existing = findExistingDatabaseTab(
          databasePath,
          selection.kind
        )
        if (existing) {
          const active = activateExistingDatabaseTab(
            existing,
            selection.kind,
            selection.fileName
          )
          pendingDatabaseSelections.delete(parsed.data.token)
          return {
            source: active.source,
            tabId: active.tabId,
            tabName: active.tabName,
            sitesCreated: 0,
            accountsCreated: 0,
            skipped: 0,
            groupsCreated: 0,
            maxDepth: 0,
            groupPaths: [],
            skipDetails: [],
            warnings: []
          }
        }

        if (selection.kind === 'kdbx') {
          const preview = stageImportPreview({
            parsed: await parseKdbxImport(
              databasePath,
              parsed.data.password
            ),
            source: 'kdbx',
            fileName: selection.fileName,
            mode: 'new',
            sourcePath: databasePath,
            tabPassword: parsed.data.password
          })
          pendingDatabaseSelections.delete(parsed.data.token)
          return preview
        }
        const result = await applyAutologinImport(
          await vault.readEncryptedSnapshot(
            databasePath,
            parsed.data.password
          ),
          {
            fileName: selection.fileName,
            sourcePath: databasePath,
            exactFileName: true,
            tabPassword: parsed.data.password
          }
        )
        pendingDatabaseSelections.delete(parsed.data.token)
        const importedTab = vault
          .requireData()
          .tabs.find((tab) => tab.id === result.tabId)
        if (importedTab) {
          // 外部库被复制进数据目录后，列表里只记来源那条，避免同一个库出现两次。
          rememberRecentDatabase(
            importedTab.sourcePath ?? tabDatabasePath(importedTab),
            selection.kind
          )
        }
        appendImportLog(result, selection.fileName)
        return result
      } catch (error) {
        appendImportFailureLog(
          selection.kind === 'kdbx' ? 'KDBX 数据库' : 'AutoLogin 配置',
          selection.fileName,
          error
        )
        throw error
      }
    }
  )
  ipcMain.handle('data:choose-kdbx', async (event): Promise<KdbxSelection | null> => {
    assertTrustedSender(event)
    if (!mainWindow) return null
    cleanExpiredKdbxSelections()
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: '选择 KeePassXC 数据库',
      buttonLabel: '选择数据库',
      properties: ['openFile'],
      filters: [{ name: 'KeePassXC 数据库', extensions: ['kdbx'] }]
    })
    const selectedPath = selection.filePaths[0]
    if (selection.canceled || !selectedPath) {
      return null
    }
    const path = normalizeSelectedPath(selectedPath)
    if (!path.toLocaleLowerCase().endsWith('.kdbx')) {
      throw new Error('请选择 .kdbx 格式的 KeePassXC 数据库')
    }
    if (!existsSync(path)) {
      throw new Error('所选数据库文件已被移动或删除，请重新选择')
    }
    const stats = statSync(path)
    const token = randomUUID()
    const fileName = basename(path)
    pendingKdbxSelections.set(token, {
      path,
      fileName,
      size: stats.size,
      expiresAt: Date.now() + 10 * 60 * 1000
    })
    return { token, fileName, size: stats.size }
  })
  ipcMain.handle(
    'data:import-kdbx',
    async (event, payload: unknown): Promise<ImportPreview> => {
      assertTrustedSender(event)
      const parsed = kdbxSelectionImportSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(firstIssue(parsed.error))
      }
      cleanExpiredKdbxSelections()
      const selection = pendingKdbxSelections.get(parsed.data.token)
      if (!selection) {
        throw new Error('KeePassXC 数据库选择已过期，请重新选择文件')
      }
      try {
        const databasePath = resolveSelectedDatabasePath(
          selection.path,
          'kdbx'
        )
        if (!databasePath) {
          pendingKdbxSelections.delete(parsed.data.token)
          throw new Error('所选数据库文件已被移动或删除，请重新选择')
        }
        const imported = await parseKdbxImport(databasePath, parsed.data.password)
        pendingKdbxSelections.delete(parsed.data.token)
        return stageImportPreview({
          parsed: imported,
          source: 'kdbx',
          fileName: selection.fileName,
          mode: 'new',
          sourcePath: databasePath,
          tabPassword: parsed.data.password
        })
      } catch (error) {
        appendImportFailureLog('KDBX 数据库', selection.fileName, error)
        throw error
      }
    }
  )
  ipcMain.handle('data:choose-autologin', async (event) => {
    assertTrustedSender(event)
    if (!mainWindow) return null
    cleanExpiredAutologinSelections()
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: '选择 AutoLogin 加密配置',
      buttonLabel: '选择配置',
      properties: ['openFile'],
      filters: [{ name: 'AutoLogin 加密配置', extensions: ['autologin'] }]
    })
    const selectedPath = selection.filePaths[0]
    if (selection.canceled || !selectedPath) {
      return null
    }
    const path = normalizeSelectedPath(selectedPath)
    if (!path.toLocaleLowerCase().endsWith('.autologin')) {
      throw new Error('请选择 .autologin 格式的 AutoLogin 配置文件')
    }
    if (!existsSync(path)) {
      throw new Error('所选数据库文件已被移动或删除，请重新选择')
    }
    const stats = statSync(path)
    const token = randomUUID()
    const fileName = basename(path)
    pendingAutologinSelections.set(token, {
      path,
      fileName,
      size: stats.size,
      expiresAt: Date.now() + 10 * 60 * 1000
    })
    return { token, fileName, size: stats.size }
  })
  ipcMain.handle(
    'data:import-autologin',
    async (event, payload: unknown): Promise<DataImportResult> => {
      assertTrustedSender(event)
      const parsed = autologinSelectionImportSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(firstIssue(parsed.error))
      }
      cleanExpiredAutologinSelections()
      const selection = pendingAutologinSelections.get(parsed.data.token)
      if (!selection) {
        throw new Error('AutoLogin 配置文件选择已过期，请重新选择文件')
      }
      const databasePath = resolveSelectedDatabasePath(
        selection.path,
        'autologin'
      )
      if (!databasePath) {
        pendingAutologinSelections.delete(parsed.data.token)
        throw new Error('所选数据库文件已被移动或删除，请重新选择')
      }
      const imported = await vault.readEncryptedSnapshot(
        databasePath,
        parsed.data.password
      )
      const result = await applyAutologinImport(imported, {
        fileName: selection.fileName,
        sourcePath: databasePath,
        // 单库快照导入后标签名取文件名（导出时加的时间戳保留，只做文件名合法化），
        // 同名的库由 applyAutologinImport 自动加序号，不会因此失败。
        exactFileName: true,
        tabPassword: parsed.data.password
      })
      pendingAutologinSelections.delete(parsed.data.token)
      appendImportLog(result, selection.fileName)
      return result
    }
  )
  ipcMain.handle('data:import-bookmarks', async (event): Promise<DataImportResult | null> => {
    assertTrustedSender(event)
    if (!mainWindow) return null
    const selection = await dialog.showOpenDialog(mainWindow, {
      title: '导入浏览器书签',
      buttonLabel: '导入书签',
      properties: ['openFile'],
      filters: [{ name: '浏览器书签 HTML', extensions: ['html', 'htm'] }]
    })
    const path = selection.filePaths[0]
    if (selection.canceled || !path) return null
    try {
      const parsed = await parseBookmarksImport(path)
      const result = await applyDataImport(parsed, 'bookmarks', basename(path))
      appendImportLog(result, basename(path))
      return result
    } catch (error) {
      appendImportFailureLog('浏览器书签', basename(path), error)
      throw error
    }
  })
  ipcMain.handle(
    'data:commit-import',
    async (event, payload: unknown): Promise<DataImportResult> => {
      assertTrustedSender(event)
      const parsed = importCommitInputSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(firstIssue(parsed.error))
      }
      cleanExpiredImportPreviews()
      const pending = pendingImportPreviews.get(parsed.data.token)
      if (!pending) {
        throw new Error('导入预览已过期，请重新选择文件')
      }
      const selectedIndexes = new Set(parsed.data.selectedIndexes)
      const candidates = pending.parsed.candidates.filter((_candidate, index) =>
        selectedIndexes.has(index)
      )
      if (candidates.length === 0) {
        throw new Error('请至少选择一条要导入的记录')
      }
      try {
        const pendingPassword =
          pending.tabPassword ??
          (pending.mode === 'new' ? parsed.data.databasePassword : undefined)
        if (pending.mode === 'new' && !pendingPassword) {
          throw new Error('请先为新的数据库设置密码')
        }
        const result = await applyDataImport(
          { ...pending.parsed, candidates },
          pending.source,
          pending.fileName,
          pending.mode,
          pending.currentTabId,
          {
            ...(pending.sourcePath ? { sourcePath: pending.sourcePath } : {}),
            ...(pendingPassword ? { tabPassword: pendingPassword } : {})
          }
        )
        pendingImportPreviews.delete(parsed.data.token)
        appendImportLog(result, pending.fileName)
        return result
      } catch (error) {
        appendImportFailureLog(
          pending.source === 'kdbx'
            ? 'KDBX 数据库'
            : pending.source === 'csv'
              ? 'CSV 账号'
              : '浏览器书签',
          pending.fileName,
          error
        )
        throw error
      }
    }
  )
  ipcMain.handle(
    'data:cancel-import-preview',
    (event, payload: unknown): void => {
      assertTrustedSender(event)
      const parsed = importPreviewCancelInputSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(firstIssue(parsed.error))
      }
      pendingImportPreviews.delete(parsed.data.token)
    }
  )
  ipcMain.handle('data:list-backups', (event): BackupRecord[] => {
    assertTrustedSender(event)
    return backupManager.list()
  })
  ipcMain.handle('data:restore-backup', async (event, backupId: unknown) => {
    assertTrustedSender(event)
    if (typeof backupId !== 'string') {
      throw new Error('备份文件标识无效')
    }
    const backupPath = backupManager.resolve(backupId)
    await closeLoginManagers()
    vault.lock()
    await vault.restoreEncryptedFrom(backupPath)
    sessionIndex.clear()
    await ensureLoginManagersReady()
    appendAppLog(dataDirectory, {
      level: 'success',
      category: 'backup',
      message: '本地备份已恢复',
      details: backupId
    })
  })

  ipcMain.handle('window:update-theme', (event, payload: unknown) => {
    assertTrustedSender(event)
    if (!mainWindow || !isTitleBarTheme(payload)) {
      throw new Error('窗口主题参数无效')
    }
    mainWindow.setTitleBarOverlay({
      color: payload.backgroundColor,
      symbolColor: payload.symbolColor,
      height: payload.height ?? 40
    })
  })

  ipcMain.handle('app:get-version', (event) => {
    assertTrustedSender(event)
    return app.getVersion()
  })
  ipcMain.handle('app:get-about', (event): AboutInfo => {
    assertTrustedSender(event)
    return {
      version: app.getVersion(),
      platform: process.platform,
      dataDirectory
    }
  })
  ipcMain.handle('app:check-for-updates', async (event): Promise<UpdateCheckResult> => {
    assertTrustedSender(event)
    return checkForUpdates(true)
  })
  ipcMain.handle('app:get-update-state', (event): AppUpdateState => {
    assertTrustedSender(event)
    return getUpdateState()
  })
  ipcMain.handle('app:download-update', async (event): Promise<AppUpdateState> => {
    assertTrustedSender(event)
    return downloadUpdate()
  })
  ipcMain.handle('app:cancel-update', async (event): Promise<AppUpdateState> => {
    assertTrustedSender(event)
    return cancelUpdate()
  })
  ipcMain.handle('app:install-update', async (event): Promise<void> => {
    assertTrustedSender(event)
    await installUpdate()
  })
  ipcMain.handle('app:get-data-location', (event): DataLocationInfo => {
    assertTrustedSender(event)
    return dataLocationInfo()
  })
  ipcMain.handle('app:get-backup-location', (event): BackupLocationInfo => {
    assertTrustedSender(event)
    return backupLocationInfo()
  })
  ipcMain.handle(
    'app:choose-data-location',
    async (event): Promise<DataLocationChoiceResult | null> => {
      assertTrustedSender(event)
      return chooseDataLocation()
    }
  )
  ipcMain.handle(
    'app:choose-backup-location',
    async (event): Promise<BackupLocationInfo | null> => {
      assertTrustedSender(event)
      return chooseBackupLocation()
    }
  )
  ipcMain.handle(
    'app:choose-recording-draft-directory',
    async (event): Promise<string | null> => {
      assertTrustedSender(event)
      return chooseRecordingDraftDirectory()
    }
  )
  ipcMain.handle(
    'app:choose-browser-executable',
    async (event): Promise<string | null> => {
      assertTrustedSender(event)
      return chooseBrowserExecutable()
    }
  )
  ipcMain.handle('app:get-default-browser', (event): Promise<DefaultBrowserInfo | null> => {
    assertTrustedSender(event)
    return describeDefaultBrowser()
  })
  ipcMain.handle('app:open-recording-draft-directory', async (event) => {
    assertTrustedSender(event)
    const directory = resolveRecordingDraftDirectory(
      dataDirectory,
      vault.getSettings().recordingDraftDirectory
    )
    mkdirSync(directory, { recursive: true })
    const error = await shell.openConfiguredDirectory(directory)
    if (error) {
      throw new Error(`无法打开录制副本目录：${error}`)
    }
  })
  ipcMain.handle(
    'app:resolve-data-location-conflict',
    async (event, payload: unknown): Promise<DataLocationInfo> => {
      assertTrustedSender(event)
      const parsed = dataLocationConflictInputSchema.safeParse(payload)
      if (!parsed.success) {
        throw new Error(parsed.error.issues[0]?.message ?? '数据目录选项无效')
      }
      return resolveDataLocationConflict(parsed.data.directory, parsed.data.action)
    }
  )
  ipcMain.handle('app:restore-default-data-location', async (event): Promise<DataLocationInfo> => {
    assertTrustedSender(event)
    return restoreDefaultDataLocation()
  })
  ipcMain.handle(
    'app:restore-default-backup-location',
    (event): BackupLocationInfo => {
      assertTrustedSender(event)
      return restoreDefaultBackupLocation()
    }
  )
  ipcMain.handle('app:open-data-location', async (event) => {
    assertTrustedSender(event)
    mkdirSync(dataDirectory, { recursive: true })
    const error = await shell.openConfiguredDirectory(dataDirectory)
    if (error) {
      throw new Error(`无法打开数据目录：${error}`)
    }
  })
  ipcMain.handle('app:open-logs-directory', async (event) => {
    assertTrustedSender(event)
    const directory = join(dataDirectory, 'logs')
    mkdirSync(directory, { recursive: true })
    const error = await shell.openConfiguredDirectory(directory)
    if (error) {
      throw new Error(`无法打开日志目录：${error}`)
    }
  })
  ipcMain.handle('app:open-backup-location', async (event) => {
    assertTrustedSender(event)
    mkdirSync(backupDirectory, { recursive: true })
    const error = await shell.openConfiguredDirectory(backupDirectory)
    if (error) {
      throw new Error(`无法打开自动备份目录：${error}`)
    }
  })
  ipcMain.handle('app:open-failure-log', async (event) => {
    assertTrustedSender(event)
    const path = failureLogPath(dataDirectory)
    if (!existsSync(path)) {
      if (!mainWindow) {
        return
      }
      await dialog.showMessageBox(mainWindow, {
        type: 'info',
        title: '登录失败日志',
        message: '目前还没有登录失败记录',
        detail: '批量登录出现失败时，AutoLogin 会将安全的失败原因写入本地日志。',
        buttons: ['知道了'],
        noLink: true
      })
      return
    }
    const error = await shell.openPath(path)
    if (error) {
      throw new Error(`无法打开失败日志：${error}`)
    }
  })
  ipcMain.handle('app:list-login-logs', (event, payload: unknown): LoginLogEntry[] => {
    assertTrustedSender(event)
    const parsed = loginLogQuerySchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return readLoginLogs(dataDirectory, parsed.data ?? {}, 1000)
  })
  ipcMain.handle('app:list-failure-logs', (event): LoginLogEntry[] => {
    assertTrustedSender(event)
    return readLoginLogs(dataDirectory, {}, 1000)
  })
  ipcMain.handle('app:delete-login-logs', (event, payload: unknown): LoginLogDeleteResult => {
    assertTrustedSender(event)
    const parsed = loginLogDeleteSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return { deleted: deleteLoginLogs(dataDirectory, parsed.data) }
  })
  ipcMain.handle('app:list-app-logs', (event, payload: unknown): ReturnType<typeof readAppLogs> => {
    assertTrustedSender(event)
    const parsed = appLogQuerySchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return readAppLogs(dataDirectory, parsed.data ?? 200)
  })
  ipcMain.handle('app:delete-app-logs', (event, payload: unknown): { deleted: number } => {
    assertTrustedSender(event)
    const parsed = appLogDeleteSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return { deleted: deleteAppLogs(dataDirectory, parsed.data) }
  })
  ipcMain.handle('app:clear-app-logs', (event): { deleted: number } => {
    assertTrustedSender(event)
    const deleted = clearAppLogs(dataDirectory)
    return { deleted }
  })
  ipcMain.handle('app:restart', async (event) => {
    assertTrustedSender(event)
    await closeLoginManagers()
    vault?.lock()
    app.relaunch()
    app.exit(0)
  })
  ipcMain.on('app:activity', (event) => {
    assertTrustedSender(event)
    vault.touch()
  })
  ipcMain.handle('app:report-ui-failure', (event, payload: unknown) => {
    assertTrustedSender(event)
    if (!payload || typeof payload !== 'object') return
    const record = payload as Record<string, unknown>
    const message =
      typeof record.message === 'string' ? record.message.trim().slice(0, 800) : ''
    if (!message) return
    const context =
      typeof record.context === 'string'
        ? record.context.trim().slice(0, 120)
        : ''
    const durationMs =
      typeof record.durationMs === 'number' && Number.isFinite(record.durationMs)
        ? Math.max(0, Math.round(record.durationMs))
        : 0
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'error',
      message: `界面操作失败：${context || '未指定操作'}`,
      details: sanitizeLogDetails(
        `${durationMs > 0 ? `耗时 ${durationMs} 毫秒；` : ''}${message}`
      )
    })
  })
  ipcMain.handle('app:clear-all-data', async (event) => {
    assertTrustedSender(event)
    const data = vault.peekData()
    const accountIds = new Set([
      ...sessionIndex.list(),
      ...discoverManagedPartitionIds(dataDirectory),
      ...discoverManagedBrowserProfileIds(dataDirectory),
      ...(data?.accounts.map((account) => account.id) ?? [])
    ])
    await closeLoginManagers()
    await Promise.allSettled(
      [...accountIds]
        .filter(isManagedAccountId)
        .map((accountId) => Promise.resolve(clearManagedSessionDirectories(dataDirectory, accountId)))
    )
    sessionIndex.clear()
    vault.clearAllFiles()
    backupManager.clear()
    rmSync(join(dataDirectory, 'tabs'), { recursive: true, force: true })
    await ensureLoginManagersReady()
    appendAppLog(dataDirectory, {
      level: 'warning',
      category: 'data',
      message: '所有本地数据已清除'
    })
  })
  ipcMain.handle('app:open-privacy-file', async (event) => {
    assertTrustedSender(event)
    const privacyPath = findPrivacyFile()
    if (!privacyPath) {
      throw new Error('没有找到隐私说明文件')
    }
    const error = await shell.openPath(privacyPath)
    if (error) {
      throw new Error(`无法打开隐私说明：${error}`)
    }
  })

}

function findPrivacyFile(): string | null {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'PRIVACY.md')]
    : [
        join(app.getAppPath(), 'PRIVACY.md'),
        join(process.cwd(), 'PRIVACY.md'),
        join(__dirname, '..', 'PRIVACY.md'),
        join(__dirname, '..', '..', 'PRIVACY.md'),
        join(__dirname, '..', '..', '..', 'PRIVACY.md')
      ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

function renameGroup(input: GroupRenameInput): void {
  const data = vault.requireData()
  const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  ensureGroupDefinitions(data, tabId)
  const fromPath = input.fromName.trim()
  const toName = input.toName.trim()
  const exists = groupPathExists(data, fromPath, tabId)
  if (!exists) throw new Error('分组不存在')
  const parentPath = groupParentPath(fromPath)
  const toPath = parentPath ? `${parentPath}${GROUP_PATH_SEPARATOR}${toName}` : toName
  if (fromPath === toPath) return
  if (
    allGroupPaths(data, tabId).some(
      (path) => path !== fromPath && path === toPath
    )
  ) {
    throw new Error('同级分组名称已存在')
  }

  const now = new Date().toISOString()
  const renamePath = (path: string): string => {
    if (path === fromPath) return toPath
    if (path.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)) {
      return `${toPath}${path.slice(fromPath.length)}`
    }
    return path
  }

  data.groupDefinitions = data.groupDefinitions.map((group) => ({
    ...group,
    path: group.tabId === tabId ? renamePath(group.path) : group.path,
    name: group.tabId === tabId && group.path === fromPath ? toName : group.name,
    updatedAt: now
  }))
  for (const site of data.sites) {
    if (site.tabId !== tabId || !site.group) continue
    const next = renamePath(site.group)
    if (next !== site.group) {
      site.group = next
      site.updatedAt = now
    }
  }
  for (const record of data.deletedAccounts) {
    if (record.tabId === tabId && record.site.group) {
      record.site.group = renamePath(record.site.group)
    }
  }
  setTabGroupOrder(data, tabId, [
    ...new Set(
      getTabGroupOrder(data, tabId).map((path) =>
        path === UNGROUPED_GROUP_KEY ? path : renamePath(path)
      )
    )
  ])
  vault.save({ tabIds: [tabId] })
}

function moveGroup(input: GroupMoveInput): GroupMoveResult {
  const data = vault.requireData()
  const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  ensureGroupDefinitions(data, tabId)
  const fromPath = input.fromPath.trim()
  const parentPath = input.parentPath?.trim() || undefined
  if (!groupPathExists(data, fromPath, tabId)) {
    throw new Error('分组不存在')
  }
  if (parentPath && !groupPathExists(data, parentPath, tabId)) {
    throw new Error('目标分组不存在')
  }
  if (
    parentPath === fromPath ||
    parentPath?.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)
  ) {
    throw new Error('不能将分组移动到自身或其子分组中')
  }

  const currentParent = groupParentPath(fromPath)
  if ((currentParent ?? undefined) === parentPath) {
    return { fromPath, toPath: fromPath }
  }

  const groupName = fromPath.split(GROUP_PATH_SEPARATOR).at(-1) ?? fromPath
  const toPath = parentPath
    ? `${parentPath}${GROUP_PATH_SEPARATOR}${groupName}`
    : groupName
  const paths = allGroupPaths(data, tabId)
  if (paths.some((path) => path === toPath && path !== fromPath)) {
    throw new Error('目标分组下已存在同名分组')
  }

  const movedPaths = paths.filter(
    (path) => path === fromPath || path.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)
  )
  const relativeDepth = Math.max(
    0,
    ...movedPaths.map((path) => groupDepth(path) - groupDepth(fromPath))
  )
  const targetDepth = parentPath ? groupDepth(parentPath) : 0
  if (targetDepth + 1 + relativeDepth > GROUP_MAX_DEPTH) {
    throw new Error(`分组最多支持 ${GROUP_MAX_DEPTH} 级`)
  }

  const now = new Date().toISOString()
  const movePath = (path: string): string => {
    if (path === fromPath) return toPath
    if (path.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)) {
      return `${toPath}${path.slice(fromPath.length)}`
    }
    return path
  }

  data.groupDefinitions = data.groupDefinitions.map((group) => ({
    ...group,
    path: group.tabId === tabId ? movePath(group.path) : group.path,
    updatedAt: now
  }))
  for (const site of data.sites) {
    if (site.tabId !== tabId || !site.group) continue
    const next = movePath(site.group)
    if (next !== site.group) {
      site.group = next
      site.updatedAt = now
    }
  }
  for (const record of data.deletedAccounts) {
    if (record.tabId === tabId && record.site.group) {
      record.site.group = movePath(record.site.group)
    }
  }
  setTabGroupOrder(data, tabId, [
    ...new Set(
      getTabGroupOrder(data, tabId).map((path) =>
        path === UNGROUPED_GROUP_KEY ? path : movePath(path)
      )
    )
  ])
  vault.save({ tabIds: [tabId] })
  return { fromPath, toPath }
}

function deleteGroup(groupName: string, requestedTabId?: string): number {
  const data = vault.requireData()
  const tabId = requestedTabId ?? DEFAULT_ACCOUNT_TAB_ID
  ensureGroupDefinitions(data, tabId)
  const root = groupName.trim()
  if (!groupPathExists(data, root, tabId)) return 0
  const removedPaths = new Set(
    allGroupPaths(data, tabId).filter(
      (path) => path === root || path.startsWith(`${root}${GROUP_PATH_SEPARATOR}`)
    )
  )
  const now = new Date().toISOString()
  let affected = 0
  for (const site of data.sites) {
    if (site.tabId === tabId && site.group && removedPaths.has(site.group)) {
      site.group = undefined
      site.updatedAt = now
      affected += 1
    }
  }
  for (const record of data.deletedAccounts) {
    if (record.tabId === tabId && record.site.group && removedPaths.has(record.site.group)) {
      record.site.group = undefined
    }
  }
  data.groupDefinitions = data.groupDefinitions.filter(
    (entry) => entry.tabId !== tabId || !removedPaths.has(entry.path)
  )
  setTabGroupOrder(
    data,
    tabId,
    getTabGroupOrder(data, tabId).filter((entry) => !removedPaths.has(entry))
  )
  vault.save({ tabIds: [tabId] })
  return affected
}

function listGroups(tabId?: string): GroupDefinition[] {
  const data = vault.requireData()
  const scopedTabId = tabId ?? DEFAULT_ACCOUNT_TAB_ID
  let changed = repairGroupDefinitions(data)
  changed = ensureGroupDefinitions(data, scopedTabId) || changed
  const seen = new Set<string>()
  const deduplicated = data.groupDefinitions.filter((group) => {
    const key = `${group.tabId ?? DEFAULT_ACCOUNT_TAB_ID}\u0000${group.path}`
    if (seen.has(key)) {
      changed = true
      return false
    }
    seen.add(key)
    return true
  })
  if (deduplicated.length !== data.groupDefinitions.length) {
    data.groupDefinitions = deduplicated
  }
  if (changed) vault.save()
  return structuredClone(
    data.groupDefinitions.filter((group) => group.tabId === scopedTabId)
  )
}

function createGroup(input: GroupCreateInput): GroupDefinition {
  const data = vault.requireData()
  const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  ensureGroupDefinitions(data, tabId)
  const name = input.name.trim()
  const parentPath = input.parentPath?.trim() || undefined
  if (parentPath && !groupPathExists(data, parentPath, tabId)) {
    throw new Error('父级分组不存在')
  }
  const depth = parentPath ? groupDepth(parentPath) + 1 : 1
  if (depth > GROUP_MAX_DEPTH) {
    throw new Error(`分组最多支持 ${GROUP_MAX_DEPTH} 级`)
  }
  const path = parentPath ? `${parentPath}${GROUP_PATH_SEPARATOR}${name}` : name
  if (groupPathExists(data, path, tabId)) {
    throw new Error('同级分组名称已存在')
  }

  const now = new Date().toISOString()
  const group: GroupDefinition = {
    tabId,
    path,
    name,
    createdAt: now,
    updatedAt: now
  }
  data.groupDefinitions.push(group)
  const order = getTabGroupOrder(data, tabId)
  if (!order.includes(path)) setTabGroupOrder(data, tabId, [...order, path])
  vault.save({ tabIds: [tabId] })
  return structuredClone(group)
}

function ensureGroupDefinitions(data: VaultData, tabId?: string): boolean {
  const scopedTabId = tabId ?? DEFAULT_ACCOUNT_TAB_ID
  const matchesTab = (entryTabId: string | undefined): boolean =>
    !tabId || (entryTabId ?? DEFAULT_ACCOUNT_TAB_ID) === scopedTabId
  const existing = new Set(
    data.groupDefinitions
      .filter((group) => matchesTab(group.tabId))
      .map((group) => group.path)
  )
  const paths = new Set<string>()
  for (const site of data.sites) {
    if (matchesTab(site.tabId) && site.group?.trim()) paths.add(site.group.trim())
  }
  for (const record of data.deletedAccounts) {
    if (matchesTab(record.tabId) && record.site.group?.trim()) {
      paths.add(record.site.group.trim())
    }
  }
  for (const path of getTabGroupOrder(data, scopedTabId)) {
    if (path.trim() === UNGROUPED_GROUP_KEY) continue
    paths.add(path.trim())
  }

  let changed = false
  for (const path of paths) {
    const segments = path.split(GROUP_PATH_SEPARATOR).map((segment) => segment.trim())
    for (let index = 1; index <= segments.length; index += 1) {
      const prefix = segments.slice(0, index).join(GROUP_PATH_SEPARATOR)
      if (!prefix || existing.has(prefix)) continue
      const now = new Date().toISOString()
      data.groupDefinitions.push({
        tabId: scopedTabId,
        path: prefix,
        name: segments[index - 1] ?? prefix,
        createdAt: now,
        updatedAt: now
      })
      existing.add(prefix)
      changed = true
    }
  }
  return changed
}

function allGroupPaths(data: VaultData, tabId: string): string[] {
  const paths = new Set(
    data.groupDefinitions
      .filter((group) => group.tabId === tabId)
      .map((group) => group.path)
  )
  for (const site of data.sites) {
    if (site.tabId === tabId && site.group?.trim()) paths.add(site.group.trim())
  }
  for (const record of data.deletedAccounts) {
    if (record.tabId === tabId && record.site.group?.trim()) {
      paths.add(record.site.group.trim())
    }
  }
  for (const path of getTabGroupOrder(data, tabId)) {
    if (path === UNGROUPED_GROUP_KEY) continue
    paths.add(path)
  }
  return [...paths]
}

function groupPathExists(data: VaultData, path: string, tabId: string): boolean {
  return allGroupPaths(data, tabId).includes(path)
}

function getTabGroupOrder(data: VaultData, tabId: string): string[] {
  return (
    data.settings.groupOrders[tabId] ??
    (tabId === DEFAULT_ACCOUNT_TAB_ID ? data.settings.groupOrder : [])
  )
}

function setTabGroupOrder(data: VaultData, tabId: string, order: string[]): void {
  data.settings.groupOrders[tabId] = order
  if (tabId === DEFAULT_ACCOUNT_TAB_ID) {
    data.settings.groupOrder = [...order]
  }
}

function groupParentPath(path: string): string | undefined {
  const segments = path.split(GROUP_PATH_SEPARATOR)
  if (segments.length <= 1) return undefined
  return segments.slice(0, -1).join(GROUP_PATH_SEPARATOR)
}

function groupDepth(path: string): number {
  return path.split(GROUP_PATH_SEPARATOR).filter(Boolean).length
}

function listDeletedAccounts(tabId?: string): DeletedAccountWithSite[] {
  const data = vault.requireData()
  purgeExpiredDeletedAccounts()
  const tabs = new Map(data.tabs.map((tab) => [tab.id, tab] as const))
  return [...data.deletedAccounts]
    .filter((record) => !tabId || record.tabId === tabId)
    .sort(
      (left, right) =>
        new Date(right.deletedAt).getTime() - new Date(left.deletedAt).getTime()
    )
    .map((record) => {
      const tab = tabs.get(record.tabId)
      return {
        ...toPublicAccount(record.account, record.site),
        deletedAt: record.deletedAt,
        tabId: record.tabId,
        tabName: tab?.name ?? '本地账号',
        source: tab?.source ?? 'local'
      }
    })
}

function purgeExpiredDeletedAccounts(): number {
  const data = vault.requireData()
  const before = data.deletedAccounts.length
  data.deletedAccounts = data.deletedAccounts.filter(
    (record) =>
      !isTrashItemExpired(record.deletedAt, data.settings.trashRetentionDays)
  )
  const removed = before - data.deletedAccounts.length
  if (removed > 0) vault.save()
  return removed
}

function moveAccountsToTrash(accountIds: string[]): void {
  const data = vault.requireData()
  const requested = new Set(accountIds)
  const now = new Date().toISOString()
  const removedSiteIds = new Set<string>()
  const touchedTabIds = new Set<string>()

  for (const account of data.accounts) {
    if (!requested.has(account.id)) continue
    const site = data.sites.find((entry) => entry.id === account.siteId)
    if (!site) continue
    data.deletedAccounts = data.deletedAccounts.filter(
      (record) => record.account.id !== account.id
    )
    data.deletedAccounts.push({
      account: structuredClone(account),
      site: structuredClone(site),
      tabId: account.tabId ?? site.tabId ?? DEFAULT_ACCOUNT_TAB_ID,
      deletedAt: now
    })
    removedSiteIds.add(site.id)
    touchedTabIds.add(account.tabId ?? site.tabId ?? DEFAULT_ACCOUNT_TAB_ID)
  }

  data.accounts = data.accounts.filter((account) => !requested.has(account.id))
  const activeSiteIds = new Set(data.accounts.map((account) => account.siteId))
  data.sites = data.sites.filter(
    (site) => !removedSiteIds.has(site.id) || activeSiteIds.has(site.id)
  )
  vault.save({ tabIds: [...touchedTabIds] })
}

function restoreDeletedAccount(accountId: string): AccountWithSite {
  const data = vault.requireData()
  const record = data.deletedAccounts.find((entry) => entry.account.id === accountId)
  if (!record) throw new Error('回收站中不存在该账号')
  if (data.accounts.some((account) => account.id === record.account.id)) {
    throw new Error('同名账号已被恢复')
  }

  const tabId = record.tabId ?? record.account.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  const tabSites = data.sites.filter((entry) => entry.tabId === tabId)
  const takenNames = new Set(tabSites.map((site) => normalizeSiteName(site.name)))
  let site = tabSites.find((entry) => entry.id === record.site.id)
  if (!site) {
    const sameName = tabSites.find(
      (entry) => normalizeSiteName(entry.name) === normalizeSiteName(record.site.name)
    )
    if (sameName && sameName.startUrl === record.site.startUrl) {
      site = sameName
    } else {
      site = {
        ...structuredClone(record.site),
        tabId,
        name:
          sameName || takenNames.has(normalizeSiteName(record.site.name))
            ? uniqueCopyName(record.site.name, takenNames)
            : record.site.name
      }
      data.sites.push(site)
    }
  }

  const account: StoredAccount = {
    ...structuredClone(record.account),
    tabId,
    siteId: site.id
  }
  data.accounts.push(account)
  data.deletedAccounts = data.deletedAccounts.filter(
    (entry) => entry.account.id !== accountId
  )
  ensureGroupDefinitions(data, tabId)
  vault.save({ tabIds: [tabId] })
  sessionIndex.add(account.id)
  return toPublicAccount(account, site)
}

function purgeDeletedAccount(accountId: string): void {
  const data = vault.requireData()
  const record = data.deletedAccounts.find((entry) => entry.account.id === accountId)
  if (!record) {
    throw new Error('回收站中不存在该账号')
  }
  data.deletedAccounts = data.deletedAccounts.filter(
    (entry) => entry.account.id !== accountId
  )
  vault.save({
    tabIds: [record.tabId ?? record.account.tabId ?? DEFAULT_ACCOUNT_TAB_ID]
  })
}

function purgeDeletedAccounts(accountIds: string[]): number {
  const data = vault.requireData()
  const requested = new Set(accountIds)
  const before = data.deletedAccounts.length
  const touchedTabIds = new Set(
    data.deletedAccounts
      .filter((record) => requested.has(record.account.id))
      .map(
        (record) =>
          record.tabId ?? record.account.tabId ?? DEFAULT_ACCOUNT_TAB_ID
      )
  )
  data.deletedAccounts = data.deletedAccounts.filter(
    (record) => !requested.has(record.account.id)
  )
  const removed = before - data.deletedAccounts.length
  if (removed > 0) vault.save({ tabIds: [...touchedTabIds] })
  return removed
}

function saveSite(input: SiteInput): Site {
  const data = vault.requireData()
  const now = new Date().toISOString()
  const requestedUrl = input.startUrl.trim()
  const startUrl = requestedUrl ? normalizeUrl(requestedUrl) : ''
  const startOrigin = startUrl ? new URL(startUrl).origin : ''
  const requestedName = input.name.trim()
  const normalizedName = normalizeSiteName(requestedName)
  const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  const duplicate = data.sites.find(
    (site) =>
      site.tabId === tabId &&
      site.id !== input.id &&
      normalizeSiteName(site.name) === normalizedName
  )
  if (duplicate) {
    throw new Error('站点名称已存在，请使用其他名称')
  }
  const allowedOrigins = startUrl
    ? [
        ...new Set(
          [startOrigin, ...(input.allowedOrigins ?? [])]
            .map(normalizeOrigin)
            .filter((origin): origin is string => Boolean(origin))
        )
      ]
    : []

  if (input.id) {
    const existing = data.sites.find((site) => site.id === input.id)
    if (!existing) {
      throw new Error('站点不存在')
    }
    if (input.tabId && existing.tabId !== input.tabId) {
      throw new Error('不能将站点移动到其他标签页')
    }
    const previousName = existing.name
    existing.name = requestedName
    existing.startUrl = startUrl
    existing.allowedOrigins = allowedOrigins
    existing.autoSubmit = input.autoSubmit
    existing.group = input.group?.trim() || undefined
    existing.icon = input.icon
    existing.note = input.note?.trim() || undefined
    existing.needsReview = startUrl ? undefined : true
    existing.updatedAt = now
    if (previousName !== requestedName) {
      for (const account of data.accounts) {
        if (account.siteId === existing.id) {
          account.label = requestedName
          account.updatedAt = now
        }
      }
    }
    vault.save({ tabIds: [tabId] })
    return structuredClone(existing)
  }

  const site: Site = {
    id: randomUUID(),
    tabId,
    name: requestedName,
    startUrl,
    allowedOrigins,
    autoSubmit: input.autoSubmit,
    group: input.group?.trim() || undefined,
    icon: input.icon,
    note: input.note?.trim() || undefined,
    needsReview: startUrl ? undefined : true,
    createdAt: now,
    updatedAt: now
  }
  data.sites.push(site)
  vault.save({ tabIds: [tabId] })
  return structuredClone(site)
}

const IDENTITY_PLATFORM_NAMES: Record<IdentityPlatform, string> = {
  google: 'Google',
  github: 'GitHub',
  apple: 'Apple',
  microsoft: 'Microsoft',
  feishu: '飞书',
  custom: '自定义'
}

function resolveIdentityPlatformName(
  platform: IdentityPlatform,
  platformName?: string
): string {
  const custom = platformName?.trim()
  if (custom) return custom.slice(0, 40)
  if (platform === 'custom') {
    throw new Error('请输入统一账号的平台名称')
  }
  return IDENTITY_PLATFORM_NAMES[platform]
}

function findIdentity(data: VaultData, identityId: string): ReusableIdentity {
  const identity = data.identities.find((entry) => entry.id === identityId)
  if (!identity) throw new Error('统一账号不存在')
  return identity
}

function identityReferenceCount(data: VaultData, identityId: string): number {
  return data.accounts.reduce(
    (total, account) => (account.identityId === identityId ? total + 1 : total),
    0
  )
}

function toIdentityView(identity: ReusableIdentity, data: VaultData): ReusableIdentityView {
  const { password: _password, otpSecret: _otpSecret, ...rest } = identity
  return {
    ...structuredClone(rest),
    hasOtp: Boolean(identity.otpSecret),
    referenceCount: identityReferenceCount(data, identity.id)
  }
}

function identitySortKey(identity: ReusableIdentity): string {
  return identity.lastUsedAt ?? identity.updatedAt
}

function listIdentities(_tabId?: string): ReusableIdentityView[] {
  // 统一账号是软件级的全局数据：不管当前在哪个数据库，设置页和账号抽屉都看同一张表。
  const data = vault.requireData()
  return data.identities
    .slice()
    .sort((a, b) => identitySortKey(b).localeCompare(identitySortKey(a)))
    .map((identity) => toIdentityView(identity, data))
}

/** 身份改密/改用户名后，把所有引用账号同步过去（账号自己也存一份值，读密码路径无需改动）。 */
function syncIdentityToAccounts(
  data: VaultData,
  identity: ReusableIdentity,
  now: string
): number {
  let changed = 0
  for (const account of data.accounts) {
    if (account.identityId !== identity.id) continue
    if (
      account.username === identity.username &&
      account.password === identity.password
    ) {
      continue
    }
    recordCredentialSnapshot(account, now)
    account.username = identity.username
    account.password = identity.password
    account.needsUsername = !identity.username
    account.needsSecret = !identity.password
    account.credentialUpdatedAt = now
    account.updatedAt = now
    changed += 1
  }
  return changed
}

/**
 * 数据库解锁后补一次同步：统一账号现在存在外壳明文区，锁定期间也能改，
 * 而引用它的账号行躺在加密载荷里，解锁后要把最新的用户名/密码补回去。
 */
/**
 * 这台电脑现在能不能用 Windows Hello。
 * 结果缓存 30 秒：解锁是高频操作，每次都问一遍没有意义。
 */
let windowsHelloCache: { available: boolean; message: string; at: number } | null = null

async function windowsHelloAvailability(): Promise<{ available: boolean; message: string }> {
  if (windowsHelloCache && Date.now() - windowsHelloCache.at < 30_000) {
    return { available: windowsHelloCache.available, message: windowsHelloCache.message }
  }
  try {
    const status = await requestNative<{ available: boolean; message?: string }>(
      'windows-hello-status',
      {},
      15_000
    )
    const snapshot = {
      available: status.available === true,
      message: status.message ?? '',
      at: Date.now()
    }
    windowsHelloCache = snapshot
    return { available: snapshot.available, message: snapshot.message }
  } catch (error) {
    // 查不到就当不可用：宁可少问一次，也不要把用户锁在库外面。
    appendAppLog(dataDirectory, {
      level: 'error',
      category: 'vault',
      message: '无法查询 Windows Hello 状态，本次跳过二次确认',
      details: sanitizeLogDetails(error instanceof Error ? error.message : String(error))
    })
    return { available: false, message: '' }
  }
}

/**
 * 让系统弹一次 Windows Hello（PIN / 人脸 / 指纹）。
 * 只有真的验证通过才放行；用户取消或验证失败都抛错，调用方保持原状。
 * 这台电脑没设置 Hello 时直接放行（只靠数据库密码），否则会把人锁在门外。
 */
async function requireWindowsHello(scene: string): Promise<void> {
  const availability = await windowsHelloAvailability()
  if (!availability.available) {
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'vault',
      message: `这台电脑没有可用的 Windows Hello，跳过二次确认：${scene}`
    })
    return
  }
  let result: { verified: boolean; message?: string }
  try {
    result = await requestNative<{ verified: boolean; message?: string }>(
      'windows-hello-verify',
      { message: `AutoLogin 请求确认身份：${scene}` },
      60_000
    )
  } catch (error) {
    // 系统对话框没走完（超时 / WinRT 起不来）也当成取消：调用方保持原状。
    throw new Error(
      error instanceof Error && error.message
        ? `${error.message.replace(/。$/, '')}，操作已取消`
        : 'Windows Hello 确认没有完成，操作已取消'
    )
  }
  if (!result.verified) {
    throw new Error(
      (result.message || 'Windows Hello 验证没有通过').replace(/。$/, '') + '，操作已取消'
    )
  }
}

function syncIdentitiesAfterUnlock(): void {
  const data = vault.peekData()
  if (!data) return
  const now = new Date().toISOString()
  let changed = 0
  for (const identity of data.identities) {
    changed += syncIdentityToAccounts(data, identity, now)
  }
  // 统一账号被删掉时引用它的库可能正锁着，解锁后把这些悬空的引用清掉。
  const identityIds = new Set(data.identities.map((identity) => identity.id))
  for (const account of data.accounts) {
    if (!account.identityId || identityIds.has(account.identityId)) continue
    account.identityId = undefined
    changed += 1
  }
  if (changed > 0) {
    vault.save()
  }
}

function createIdentity(input: IdentityCreateInput): ReusableIdentityView {
  const data = vault.requireData()
  const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('数据库不存在')
  if (tab.source === 'bookmarks') throw new Error('书签数据库不支持统一账号')
  const platformName = resolveIdentityPlatformName(input.platform, input.platformName)
  const siteUrl = normalizeIdentitySiteUrl(input.siteUrl ?? '')
  const otp = input.otpSecret?.trim()
    ? normalizeOtpSecret(input.otpSecret, input.otpConfig)
    : null
  const username = input.username.trim()
  if (!username) throw new Error('请输入统一账号的用户名')
  const duplicate = data.identities.find(
    (identity) =>
      identity.platformName === platformName &&
      identity.username === username
  )
  if (duplicate) {
    throw new Error(`统一账号已存在：${platformName} · ${username}`)
  }
  const now = new Date().toISOString()
  const identity: ReusableIdentity = {
    id: randomUUID(),
    tabId,
    platform: input.platform,
    platformName,
    username,
    password: input.password,
    enabled: input.enabled ?? true,
    createdAt: now,
    updatedAt: now,
    ...(siteUrl ? { siteUrl } : {}),
    ...(otp
      ? {
          otpSecret: otp.secret,
          otpIssuer: input.otpIssuer?.trim() || otp.issuer || platformName,
          otpConfig: otp.config
        }
      : {})
  }
  data.identities.push(identity)
  vault.save()
  return toIdentityView(identity, data)
}

function updateIdentity(
  identityId: string,
  patch: IdentityUpdateInput
): ReusableIdentityView {
  const data = vault.requireData()
  const identity = findIdentity(data, identityId)
  const now = new Date().toISOString()
  if (patch.platform !== undefined || patch.platformName !== undefined) {
    const platform = patch.platform ?? identity.platform
    identity.platform = platform
    identity.platformName = resolveIdentityPlatformName(
      platform,
      patch.platformName ?? identity.platformName
    )
  }
  if (patch.username !== undefined) {
    const username = patch.username.trim()
    if (!username) throw new Error('请输入统一账号的用户名')
    identity.username = username
  }
  if (patch.password !== undefined) identity.password = patch.password
  if (patch.enabled !== undefined) identity.enabled = patch.enabled
  if (patch.siteUrl !== undefined) {
    const siteUrl = normalizeIdentitySiteUrl(patch.siteUrl)
    if (siteUrl) identity.siteUrl = siteUrl
    else delete identity.siteUrl
  }
  if (patch.otpSecret !== undefined) {
    const raw = patch.otpSecret.trim()
    if (!raw) {
      delete identity.otpSecret
      delete identity.otpIssuer
      delete identity.otpConfig
    } else {
      const otp = normalizeOtpSecret(raw, patch.otpConfig)
      identity.otpSecret = otp.secret
      identity.otpIssuer = patch.otpIssuer?.trim() || otp.issuer || identity.platformName
      identity.otpConfig = otp.config
    }
  }
  identity.updatedAt = now
  syncIdentityToAccounts(data, identity, now)
  vault.save()
  return toIdentityView(identity, data)
}

function removeIdentity(
  identityId: string,
  mode: 'keep' | 'remove'
): IdentityDeleteResult {
  const data = vault.requireData()
  const identity = findIdentity(data, identityId)
  const referenced = data.accounts.filter((account) => account.identityId === identity.id)
  const now = new Date().toISOString()
  if (mode === 'remove' && referenced.length) {
    for (const account of referenced) {
      account.identityId = undefined
      account.updatedAt = now
    }
    moveAccountsToTrash(referenced.map((account) => account.id))
  } else {
    for (const account of referenced) {
      account.identityId = undefined
      account.updatedAt = now
    }
  }
  data.identities = data.identities.filter((entry) => entry.id !== identity.id)
  vault.save()
  return { mode, affectedAccounts: referenced.length }
}

function listIdentityCandidates(_tabId?: string): IdentityImportCandidate[] {
  const data = vault.requireData()
  const siteMap = new Map(data.sites.map((site) => [site.id, site]))
  const groups = new Map<string, IdentityImportCandidate>()
  for (const account of data.accounts) {
    if (account.identityId) continue
    const username = account.username.trim()
    if (!username) continue
    const site = siteMap.get(account.siteId)
    const key = `${username}\u0000${account.password}`
    const existing = groups.get(key)
    if (existing) {
      existing.accountIds.push(account.id)
      existing.accountCount = existing.accountIds.length
      continue
    }
    groups.set(key, {
      username,
      password: account.password,
      platformName: site?.name?.trim() || username,
      siteName: site?.name ?? '',
      accountIds: [account.id],
      accountCount: 1
    })
  }
  return [...groups.values()].sort((a, b) => b.accountCount - a.accountCount)
}

function importIdentity(input: IdentityImportInput): ReusableIdentityView {
  const view = createIdentity(input)
  if (input.accountIds?.length) {
    applyIdentityToAccounts({ identityId: view.id, accountIds: input.accountIds })
  }
  const data = vault.requireData()
  return toIdentityView(findIdentity(data, view.id), data)
}

function applyIdentityToAccounts(input: IdentityReferenceInput): AccountWithSite[] {
  const data = vault.requireData()
  const identity = findIdentity(data, input.identityId)
  if (!identity.enabled) throw new Error('统一账号已停用，不能新建引用')
  const now = new Date().toISOString()
  const sites = new Map(data.sites.map((site) => [site.id, site]))
  const result: AccountWithSite[] = []
  for (const accountId of input.accountIds) {
    const account = data.accounts.find((entry) => entry.id === accountId)
    if (!account) throw new Error('账号不存在')
    if (
      account.username !== identity.username ||
      account.password !== identity.password
    ) {
      recordCredentialSnapshot(account, now)
    }
    account.identityId = identity.id
    account.username = identity.username
    account.password = identity.password
    account.needsUsername = !identity.username
    account.needsSecret = !identity.password
    account.credentialUpdatedAt = now
    account.updatedAt = now
    const site = sites.get(account.siteId)
    if (site) result.push(toPublicAccount(account, site))
  }
  identity.lastUsedAt = now
  vault.save()
  return result
}

function createAccount(input: {
  siteId: string
  identityId?: string
  label: string
  username: string
  password: string
  favorite?: boolean
  loginStrategy?: 'auto' | 'manual'
  loginBrowser?: 'standalone' | 'builtin'
  pureBrowserMode?: boolean
  manualSelectors?: {
    username?: string
    password?: string
    submit?: string
  }
  manualSteps?: RecipeStep[]
  note?: string
  otpSecret?: string
  otpIssuer?: string
  otpConfig?: OtpConfig
}): AccountWithSite {
  const data = vault.requireData()
  const site = data.sites.find((entry) => entry.id === input.siteId)
  if (!site) {
    throw new Error('站点不存在')
  }
  const tab = data.tabs.find((entry) => entry.id === (site.tabId ?? DEFAULT_ACCOUNT_TAB_ID))
  const isBookmark = tab?.source === 'bookmarks'
  const identity = input.identityId ? findIdentity(data, input.identityId) : undefined
  if (identity) {
    if (!identity.enabled) throw new Error('统一账号已停用，不能新建引用')
  }
  const username = (identity?.username ?? input.username).trim()
  const password = identity?.password ?? input.password
  const loginStrategy = input.loginStrategy ?? 'auto'
  const loginBrowser =
    input.loginBrowser ?? vault.getSettings().defaultLoginBrowser ?? 'builtin'
  // 设置页里的开关只决定新建账号的初始值；建好之后各账号自己保存，批量操作也能改。
  const pureBrowserMode = input.pureBrowserMode ?? vault.getSettings().pureBrowserMode
  const manualSelectors = normalizeManualSelectors(input.manualSelectors)
  const manualSteps = input.manualSteps?.length
    ? structuredClone(input.manualSteps)
    : undefined
  assertManualConfiguration(loginStrategy, manualSelectors, manualSteps)
  const now = new Date().toISOString()
  const otp = input.otpSecret?.trim()
    ? normalizeOtpSecret(input.otpSecret, input.otpConfig)
    : undefined
  const account: StoredAccount = {
    id: randomUUID(),
    tabId: site.tabId,
    siteId: site.id,
    identityId: identity?.id,
    label: site.name,
    username,
    needsUsername: !isBookmark && !username ? true : undefined,
    needsSecret: !isBookmark && !password ? true : undefined,
    password,
    note: input.note?.trim() || undefined,
    otpSecret: otp?.secret,
    otpIssuer: otp?.issuer ?? (input.otpIssuer?.trim() || undefined),
    otpConfig: otp?.config,
    credentialUpdatedAt: now,
    favorite: input.favorite ?? false,
    loginStrategy,
    loginBrowser,
    pureBrowserMode,
    manualSelectors,
    manualSteps,
    sortOrder: nextAccountSortOrder(data, site.tabId),
    createdAt: now,
    updatedAt: now
  }
  data.accounts.push(account)
  if (identity) identity.lastUsedAt = now
  vault.save({ tabIds: [site.tabId ?? DEFAULT_ACCOUNT_TAB_ID] })
  sessionIndex.add(account.id)
  return toPublicAccount(account, site)
}

function nextAccountSortOrder(data: VaultData, tabId: string): number {
  return (
    Math.max(
      -1,
      ...data.accounts
        .filter((account) => account.tabId === tabId)
        .map((account) =>
          typeof account.sortOrder === 'number' ? account.sortOrder : -1
        )
    ) + 1
  )
}

function normalizeManualSelectors(input: {
  username?: string
  password?: string
  submit?: string
} | undefined): {
  username?: string
  password?: string
  submit?: string
} | undefined {
  if (!input) return undefined
  const normalized = {
    username: input.username?.trim() || undefined,
    password: input.password?.trim() || undefined,
    submit: input.submit?.trim() || undefined
  }
  return Object.values(normalized).some(Boolean) ? normalized : undefined
}

async function testSelector(input: SelectorTestInput): Promise<SelectorTestResult> {
  const data = vault.requireData()
  const account = data.accounts.find((entry) => entry.id === input.accountId)
  const site = account
    ? data.sites.find((entry) => entry.id === account.siteId)
    : undefined
  if (!account || !site) {
    throw new Error('账号或站点不存在')
  }

  const browser = discoverDefaultBrowser(resolveBrowserExecutableOverride())
  assertChromiumBrowser(browser)
  const testDirectory = join(dataDirectory, 'selector-tests', randomUUID())
  mkdirSync(testDirectory, { recursive: true })
  let host: ExternalBrowserHost | null = null
  try {
    host = await ExternalBrowserHost.launch({
      browser,
      profileDirectory: testDirectory,
      headless: true,
      proxy: vault.getSettings().proxy,
      initialUrl: normalizeUrl(input.url?.trim() || site.startUrl),
      // 选择器测试要靠脚本注入探针，与账号级「纯净浏览器模式」无关。
      pureMode: true
    })
    const page = await host.createPage({
      initialUrl: normalizeUrl(input.url?.trim() || site.startUrl),
      onEvent: () => undefined,
      onClosed: () => undefined
    })
    await page.waitForLoad()
    const result = await page.runAgentCommand({
      type: 'test-selector',
      field: input.field,
      selector: input.selector
    })
    if (!result || typeof result !== 'object') {
      throw new Error('页面未返回元素测试结果')
    }
    const record = result as Partial<SelectorTestResult>
    return {
      found: Boolean(record.found),
      visible: Boolean(record.visible),
      count: typeof record.count === 'number' ? record.count : 0,
      message:
        typeof record.message === 'string' && record.message
          ? record.message
          : record.found
            ? '已找到匹配元素'
            : '未找到匹配元素'
    }
  } finally {
    await host?.close().catch(() => undefined)
    rmSync(testDirectory, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  }
}

function assertManualSelectors(
  strategy: 'auto' | 'manual',
  selectors: { username?: string; password?: string } | undefined
): void {
  if (strategy !== 'manual') return
  if (!selectors?.username || !selectors.password) {
    throw new Error('手动配置需要填写用户名和密码的样式定位器')
  }
}

function hasManualLoginSteps(steps: RecipeStep[] | undefined): boolean {
  if (!steps?.length) return false
  return (
    steps.some((step) => step.type === 'fillUsername') &&
    steps.some((step) => step.type === 'fillPassword')
  )
}

function assertManualConfiguration(
  strategy: 'auto' | 'manual',
  selectors: { username?: string; password?: string } | undefined,
  steps: RecipeStep[] | undefined
): void {
  if (strategy !== 'manual') return
  if (hasManualLoginSteps(steps)) return
  assertManualSelectors(strategy, selectors)
}

function updateAccount(
  accountId: string,
  patch: {
    label?: string
    identityId?: string | null
    username?: string
    password?: string
    favorite?: boolean
    activeRecipeId?: string
    loginStrategy?: 'auto' | 'manual'
    loginBrowser?: 'standalone' | 'builtin'
    pureBrowserMode?: boolean
    manualSelectors?: {
      username?: string
      password?: string
      submit?: string
    }
    manualSteps?: RecipeStep[]
    note?: string
    otpSecret?: string
    otpIssuer?: string
    otpConfig?: OtpConfig
  }
): AccountWithSite {
  const data = vault.requireData()
  const account = data.accounts.find((entry) => entry.id === accountId)
  if (!account) {
    throw new Error('账号不存在')
  }
  const site = data.sites.find((entry) => entry.id === account.siteId)
  if (!site) {
    throw new Error('站点不存在')
  }
  const now = new Date().toISOString()
  let nextUsername =
    patch.username !== undefined ? patch.username.trim() : account.username
  let nextPassword = patch.password !== undefined ? patch.password : account.password
  let usernameTouched = patch.username !== undefined
  let passwordTouched = patch.password !== undefined
  if (patch.identityId === null) {
    account.identityId = undefined
  } else if (patch.identityId) {
    const identity = findIdentity(data, patch.identityId)
    if (!identity.enabled) throw new Error('统一账号已停用，不能新建引用')
    account.identityId = identity.id
    identity.lastUsedAt = now
    nextUsername = identity.username
    nextPassword = identity.password
    usernameTouched = true
    passwordTouched = true
  }
  if (nextUsername !== account.username || nextPassword !== account.password) {
    recordCredentialSnapshot(account, now)
    account.credentialUpdatedAt = now
  }
  if (patch.label !== undefined) account.label = patch.label.trim()
  if (usernameTouched) {
    account.username = nextUsername
    account.needsUsername = !account.username
  }
  if (passwordTouched) {
    account.password = nextPassword
    account.needsSecret = !account.password
  }
  if (patch.note !== undefined) account.note = patch.note.trim() || undefined
  if (patch.otpSecret !== undefined) {
    if (!patch.otpSecret.trim()) {
      account.otpSecret = undefined
      account.otpIssuer = undefined
    } else {
      const otp = normalizeOtpSecret(patch.otpSecret, patch.otpConfig)
      account.otpSecret = otp.secret
      account.otpIssuer = otp.issuer ?? (patch.otpIssuer?.trim() || account.otpIssuer)
      account.otpConfig = otp.config
    }
  } else if (patch.otpIssuer !== undefined) {
    account.otpIssuer = patch.otpIssuer.trim() || undefined
  }
  if (
    patch.otpSecret === undefined &&
    patch.otpConfig !== undefined &&
    account.otpSecret
  ) {
    account.otpConfig = normalizeOtpSecret(account.otpSecret, patch.otpConfig).config
  }
  if (patch.favorite !== undefined) account.favorite = patch.favorite
  if (patch.loginStrategy !== undefined) account.loginStrategy = patch.loginStrategy
  if (patch.loginBrowser !== undefined) account.loginBrowser = patch.loginBrowser
  if (patch.pureBrowserMode !== undefined) account.pureBrowserMode = patch.pureBrowserMode
  if (patch.manualSelectors !== undefined) {
    account.manualSelectors = normalizeManualSelectors({
      ...account.manualSelectors,
      ...patch.manualSelectors
    })
  }
  if (patch.manualSteps !== undefined) {
    account.manualSteps = patch.manualSteps.length
      ? structuredClone(patch.manualSteps)
      : undefined
  }
  if (patch.activeRecipeId !== undefined) {
    if (
      patch.activeRecipeId &&
      !(account.recipes ?? []).some((recipe) => recipe.id === patch.activeRecipeId)
    ) {
      throw new Error('录制流程不存在')
    }
    account.activeRecipeId = patch.activeRecipeId || undefined
  }
  assertManualConfiguration(
    account.loginStrategy,
    account.manualSelectors,
    account.manualSteps
  )
  account.updatedAt = now
  vault.save({ tabIds: [account.tabId] })
  return toPublicAccount(account, site)
}

function setAccountStrategyBatch(
  input: AccountBatchStrategyInput
): AccountWithSite[] {
  const data = vault.requireData()
  const siteMap = new Map(data.sites.map((site) => [site.id, site]))
  const accounts = input.accountIds.map((accountId) => {
    const account = data.accounts.find((entry) => entry.id === accountId)
    if (!account) throw new Error('所选账号中包含不存在的记录')
    if (!siteMap.has(account.siteId)) throw new Error('所选账号包含失效的站点')
    return account
  })
  const sharedSelectors = normalizeManualSelectors(input.manualSelectors)
  const sharedSteps = input.manualSteps?.length
    ? structuredClone(input.manualSteps)
    : undefined

  if (
    input.loginStrategy === 'manual' &&
    !sharedSteps &&
    input.manualSelectors &&
    (!sharedSelectors?.username || !sharedSelectors.password)
  ) {
    throw new Error('批量手动配置需要同时填写用户名和密码定位器')
  }
  if (
    input.loginStrategy === 'manual' &&
    sharedSteps &&
    !hasManualLoginSteps(sharedSteps)
  ) {
    throw new Error('批量手动配置至少需要包含输入用户名和输入密码步骤')
  }
  if (input.loginStrategy === 'manual' && !sharedSelectors && !sharedSteps) {
    const incomplete = accounts.some(
      (account) =>
        !hasManualLoginSteps(account.manualSteps) &&
        (!account.manualSelectors?.username || !account.manualSelectors.password)
    )
    if (incomplete) {
      throw new Error('部分账号尚无完整定位器，请填写统一定位器后再应用')
    }
  }

  const now = new Date().toISOString()
  for (const account of accounts) {
    account.loginStrategy = input.loginStrategy
    account.loginBrowser =
      input.loginBrowser ??
      vault.getSettings().defaultLoginBrowser ??
      'builtin'
    if (input.pureBrowserMode !== undefined) {
      account.pureBrowserMode = input.pureBrowserMode
    }
    if (input.loginStrategy === 'manual' && sharedSteps) {
      account.manualSelectors = undefined
      account.manualSteps = structuredClone(sharedSteps)
    } else if (input.loginStrategy === 'manual' && sharedSelectors) {
      account.manualSelectors = structuredClone(sharedSelectors)
      account.manualSteps = undefined
    }
    account.updatedAt = now
  }
  if (input.autoSubmit !== undefined) {
    for (const siteId of new Set(accounts.map((account) => account.siteId))) {
      const site = siteMap.get(siteId)
      if (!site) continue
      site.autoSubmit = input.autoSubmit
      site.updatedAt = now
    }
  }
  vault.save({ tabIds: [...new Set(accounts.map((account) => account.tabId))] })
  return accounts.map((account) =>
    toPublicAccount(account, siteMap.get(account.siteId)!)
  )
}

function setAccountIconBatch(input: AccountBatchIconInput): AccountWithSite[] {
  const data = vault.requireData()
  const siteMap = new Map(data.sites.map((site) => [site.id, site]))
  const accounts = input.accountIds.map((accountId) => {
    const account = data.accounts.find((entry) => entry.id === accountId)
    if (!account) throw new Error('所选账号中包含不存在的记录')
    if (!siteMap.has(account.siteId)) throw new Error('所选账号包含失效的站点')
    return account
  })
  const siteIds = new Set(accounts.map((account) => account.siteId))
  const now = new Date().toISOString()

  for (const site of data.sites) {
    if (!siteIds.has(site.id)) continue
    site.icon = input.icon
    site.updatedAt = now
  }
  for (const account of accounts) {
    account.updatedAt = now
  }

  vault.save({ tabIds: [...new Set(accounts.map((account) => account.tabId))] })
  return accounts.map((account) =>
    toPublicAccount(account, siteMap.get(account.siteId)!)
  )
}

async function fetchAccountIconsFromSites(
  accountIds: string[],
  onProgress?: (progress: AccountBatchIconFetchProgress) => void,
  signal?: AbortSignal
): Promise<AccountBatchIconFetchResult> {
  const data = vault.requireData()
  const siteMap = new Map(data.sites.map((site) => [site.id, site]))
  const selectedIds = new Set(accountIds)
  const uniqueSites = new Map<string, Site>()
  const accountCountsBySite = new Map<string, number>()

  for (const account of data.accounts) {
    if (!selectedIds.has(account.id)) continue
    const site = siteMap.get(account.siteId)
    if (!site) throw new Error('所选账号包含失效的站点')
    uniqueSites.set(site.id, site)
    accountCountsBySite.set(site.id, (accountCountsBySite.get(site.id) ?? 0) + 1)
  }
  if (uniqueSites.size === 0) throw new Error('所选账号中包含不存在的记录')

  const queue = [...uniqueSites.values()]
  const results = new Map<string, string>()
  const totalAccounts = [...accountCountsBySite.values()].reduce(
    (total, count) => total + count,
    0
  )
  let completedAccounts = 0
  let updatedSiteCount = 0
  let failedSiteCount = 0
  const reportProgress = (): void => {
    onProgress?.({
      totalAccounts,
      completedAccounts,
      updatedSiteCount,
      failedSiteCount
    })
  }
  reportProgress()

  let cursor = 0
  const worker = async (): Promise<void> => {
    while (cursor < queue.length) {
      if (signal?.aborted) return
      const site = queue[cursor]
      cursor += 1
      if (!site) continue
      try {
        const icon = await fetchSiteIcon(site.startUrl, signal)
        if (signal?.aborted) return
        results.set(site.id, icon)
        updatedSiteCount += 1
      } catch {
        if (signal?.aborted) return
        failedSiteCount += 1
      }
      completedAccounts += accountCountsBySite.get(site.id) ?? 0
      reportProgress()
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, () => worker())
  )

  const latestData = vault.requireData()
  const latestSiteMap = new Map(latestData.sites.map((site) => [site.id, site]))
  const updatedSiteIds = new Set(results.keys())
  const now = new Date().toISOString()
  const failedSites: string[] = []
  const updatedAccountIds = new Set<string>()

  for (const site of uniqueSites.values()) {
    const latestSite = latestSiteMap.get(site.id)
    if (!latestSite) {
      updatedSiteIds.delete(site.id)
      continue
    }
    const icon = results.get(site.id)
    if (!icon) {
      failedSites.push(latestSite.name)
      continue
    }
    latestSite.icon = icon
    latestSite.updatedAt = now
  }
  for (const account of latestData.accounts) {
    if (!selectedIds.has(account.id) || !updatedSiteIds.has(account.siteId)) continue
    account.updatedAt = now
    updatedAccountIds.add(account.id)
  }

  if (updatedSiteIds.size > 0) {
    const touchedTabIds = new Set(
      latestData.sites
        .filter((site) => updatedSiteIds.has(site.id))
        .map((site) => site.tabId)
    )
    vault.save({ tabIds: [...touchedTabIds] })
  }
  return {
    updatedAccounts: updatedAccountIds.size,
    updatedSites: updatedSiteIds.size,
    failedSites,
    canceled: signal?.aborted ?? false
  }
}

function duplicateAccounts(accountIds: string[]): AccountWithSite[] {
  const data = vault.requireData()
  const siteMap = new Map(data.sites.map((site) => [site.id, site]))
  const originals = accountIds.map((accountId) => {
    const account = data.accounts.find((entry) => entry.id === accountId)
    if (!account) throw new Error('所选账号中包含不存在的记录')
    const site = siteMap.get(account.siteId)
    if (!site) throw new Error('所选账号包含失效的站点')
    return { account, site }
  })

  const namesByTab = new Map<string, Set<string>>()
  const namesForTab = (tabId: string): Set<string> => {
    const existing = namesByTab.get(tabId)
    if (existing) return existing
    const created = new Set(
      data.sites
        .filter((site) => site.tabId === tabId)
        .map((site) => normalizeSiteName(site.name))
    )
    namesByTab.set(tabId, created)
    return created
  }
  const now = new Date().toISOString()
  const created: Array<{ account: StoredAccount; site: Site }> = []

  for (const original of originals) {
    const tabId = original.site.tabId ?? original.account.tabId ?? DEFAULT_ACCOUNT_TAB_ID
    const copyName = uniqueCopyName(original.site.name, namesForTab(tabId))
    const site: Site = {
      ...structuredClone(original.site),
      id: randomUUID(),
      tabId,
      name: copyName,
      createdAt: now,
      updatedAt: now
    }
    const recipeIds = new Map<string, string>()
    const recipes = (original.account.recipes ?? []).map((recipe) => {
      const id = randomUUID()
      recipeIds.set(recipe.id, id)
      return { ...structuredClone(recipe), id }
    })
    const account: StoredAccount = {
      ...structuredClone(original.account),
      id: randomUUID(),
      tabId,
      siteId: site.id,
      label: copyName,
      favorite: false,
      recipes,
      activeRecipeId: original.account.activeRecipeId
        ? recipeIds.get(original.account.activeRecipeId)
        : undefined,
      lastUsedAt: undefined,
      credentialUpdatedAt: now,
      sortOrder: nextAccountSortOrder(data, tabId),
      createdAt: now,
      updatedAt: now
    }
    data.sites.push(site)
    data.accounts.push(account)
    created.push({ account, site })
  }

  vault.save({ tabIds: [...new Set(created.map((entry) => entry.site.tabId))] })
  for (const entry of created) {
    sessionIndex.add(entry.account.id)
  }
  return created.map((entry) => toPublicAccount(entry.account, entry.site))
}

function uniqueCopyName(baseName: string, takenNames: Set<string>): string {
  const base = baseName.trim()
  let sequence = 1
  while (true) {
    const suffix = sequence === 1 ? ' 副本' : ` 副本 ${sequence}`
    const available = Math.max(1, 80 - suffix.length)
    const candidate = `${base.slice(0, available).trimEnd()}${suffix}`
    const normalized = normalizeSiteName(candidate)
    if (!takenNames.has(normalized)) {
      takenNames.add(normalized)
      return candidate
    }
    sequence += 1
  }
}

function reorderAccounts(input: AccountReorderInput): AccountWithSite[] {
  const data = vault.requireData()
  const accounts = input.accountIds.map((accountId) => {
    const account = data.accounts.find((entry) => entry.id === accountId)
    if (!account) throw new Error('排序列表中包含不存在的账号')
    return account
  })
  const tabId = input.tabId ?? accounts[0]?.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  if (accounts.some((account) => account.tabId !== tabId)) {
    throw new Error('不能跨标签页排序账号')
  }
  accounts.forEach((account, index) => {
    account.sortOrder = index
  })
  vault.save({ tabIds: [tabId] })
  const sites = new Map(data.sites.map((site) => [site.id, site]))
  return accounts.map((account) => toPublicAccount(account, sites.get(account.siteId)!))
}

function moveAccountsToGroup(input: AccountMoveInput): AccountWithSite[] {
  const data = vault.requireData()
  const accounts = input.accountIds.map((accountId) => {
    const account = data.accounts.find((entry) => entry.id === accountId)
    if (!account) throw new Error('所选账号中包含不存在的记录')
    return account
  })
  const tabId = input.tabId ?? accounts[0]?.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  if (accounts.some((account) => account.tabId !== tabId)) {
    throw new Error('不能跨标签页移动账号')
  }
  const groupPath = input.groupPath?.trim() || undefined
  ensureGroupDefinitions(data, tabId)
  if (groupPath && !groupPathExists(data, groupPath, tabId)) {
    throw new Error('目标分组不存在')
  }

  const siteIds = new Set(accounts.map((account) => account.siteId))
  const now = new Date().toISOString()
  for (const site of data.sites) {
    if (site.tabId !== tabId || !siteIds.has(site.id)) continue
    site.group = groupPath
    site.updatedAt = now
  }
  let nextSortOrder = nextAccountSortOrder(data, tabId)
  for (const account of accounts) {
    account.sortOrder = nextSortOrder
    account.updatedAt = now
    nextSortOrder += 1
  }
  vault.save({ tabIds: [tabId] })
  const sites = new Map(data.sites.map((site) => [site.id, site]))
  return accounts.map((account) => toPublicAccount(account, sites.get(account.siteId)!))
}

function listAccounts(): AccountWithSite[] {
  const data = vault.requireData()
  const sites = new Map(data.sites.map((site) => [site.id, site]))
  const passwordCounts = new Map<string, number>()
  for (const account of data.accounts) {
    if (!account.password) continue
    passwordCounts.set(account.password, (passwordCounts.get(account.password) ?? 0) + 1)
  }
  return data.accounts.flatMap((account) => {
    const site = sites.get(account.siteId)
    if (!site) return []
    return [
      {
        ...toPublicAccount(account, site),
        sharesPassword: Boolean(account.password) && (passwordCounts.get(account.password) ?? 0) > 1
      }
    ]
  })
}

function requireAccountAndSite(accountId: string): {
  account: StoredAccount
  site: Site
} {
  const data = vault.requireData()
  const account = data.accounts.find((entry) => entry.id === accountId)
  if (!account) {
    throw new Error('账号不存在')
  }
  const site = data.sites.find((entry) => entry.id === account.siteId)
  if (!site) {
    throw new Error('站点不存在')
  }
  return { account, site }
}

/** 账号可用的两步验证信息：自己的密钥，或从引用的统一账号继承来的。 */
interface ResolvedAccountOtp {
  secret: string
  issuer?: string
  config?: OtpConfig
  inheritedFrom?: string
  inheritedLabel?: string
}

function identityOtpLabel(identity: ReusableIdentity): string {
  const platform = identity.platformName || identity.platform
  return identity.username ? `${platform} · ${identity.username}` : platform
}

/**
 * 账号的两步验证：账号自己的密钥优先；自己没有时，如果它引用了带 2FA 的统一账号，
 * 就用统一账号的密钥——统一账号换密钥或关掉 2FA，所有引用它的账号立刻跟着变。
 */
function resolveAccountOtp(
  data: VaultData | null | undefined,
  account: StoredAccount
): ResolvedAccountOtp | null {
  if (account.otpSecret) {
    return { secret: account.otpSecret, issuer: account.otpIssuer, config: account.otpConfig }
  }
  if (!account.identityId || !data) return null
  const identity = data.identities.find((entry) => entry.id === account.identityId)
  if (!identity?.otpSecret) return null
  return {
    secret: identity.otpSecret,
    issuer: identity.otpIssuer ?? identity.platformName,
    config: identity.otpConfig,
    inheritedFrom: identity.id,
    inheritedLabel: identityOtpLabel(identity)
  }
}

function toPublicAccount(account: StoredAccount, site: Site): AccountWithSite {
  const otp = resolveAccountOtp(vault.peekData(), account)
  return {
    id: account.id,
    tabId: account.tabId,
    siteId: account.siteId,
    label: account.label,
    username: account.username,
    needsUsername: account.needsUsername,
    needsSecret: account.needsSecret,
    favorite: account.favorite,
    loginStrategy: account.loginStrategy ?? 'auto',
    loginBrowser: account.loginBrowser ?? 'standalone',
    pureBrowserMode: account.pureBrowserMode,
    manualSelectors: structuredClone(account.manualSelectors),
    manualSteps: structuredClone(account.manualSteps),
    recipes: structuredClone(account.recipes ?? []),
    activeRecipeId: account.activeRecipeId,
    note: account.note,
    identityId: account.identityId,
    hasOtp: Boolean(otp),
    otpIssuer: otp?.issuer,
    otpInheritedFrom: otp?.inheritedFrom,
    otpInheritedLabel: otp?.inheritedLabel,
    lastUsedAt: account.lastUsedAt,
    sortOrder: account.sortOrder,
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    site: structuredClone(site)
  }
}

function setActiveAccountRecipe(
  accountId: string,
  recipeId: string | undefined
): AccountWithSite {
  const data = vault.requireData()
  const account = data.accounts.find((entry) => entry.id === accountId)
  if (!account) {
    throw new Error('账号不存在')
  }
  if (recipeId && !(account.recipes ?? []).some((recipe) => recipe.id === recipeId)) {
    throw new Error('录制流程不存在')
  }
  account.activeRecipeId = recipeId
  account.updatedAt = new Date().toISOString()
  vault.save({ tabIds: [account.tabId] })
  const site = data.sites.find((entry) => entry.id === account.siteId)
  if (!site) {
    throw new Error('站点不存在')
  }
  return toPublicAccount(account, site)
}

function deleteAccountRecipe(accountId: string, recipeId: string): AccountWithSite {
  const data = vault.requireData()
  const account = data.accounts.find((entry) => entry.id === accountId)
  if (!account) {
    throw new Error('账号不存在')
  }
  const recipes = account.recipes ?? []
  if (!recipes.some((recipe) => recipe.id === recipeId)) {
    throw new Error('录制流程不存在')
  }
  account.recipes = recipes.filter((recipe) => recipe.id !== recipeId)
  if (account.activeRecipeId === recipeId) {
    account.activeRecipeId = account.recipes[0]?.id
  }
  account.updatedAt = new Date().toISOString()
  vault.save({ tabIds: [account.tabId] })
  const site = data.sites.find((entry) => entry.id === account.siteId)
  if (!site) {
    throw new Error('站点不存在')
  }
  return toPublicAccount(account, site)
}

function updateAccountRecipe(input: AccountRecipeUpdateInput): AccountWithSite {
  const data = vault.requireData()
  const account = data.accounts.find((entry) => entry.id === input.accountId)
  if (!account) {
    throw new Error('账号不存在')
  }
  const recipe = (account.recipes ?? []).find((entry) => entry.id === input.recipeId)
  if (!recipe) {
    throw new Error('录制流程不存在')
  }
  if (new Set(input.steps.map((step) => step.id)).size !== input.steps.length) {
    throw new Error('录制流程步骤标识不能重复')
  }
  const now = new Date().toISOString()
  recipe.recipe.steps = structuredClone(input.steps)
  recipe.recipe.updatedAt = now
  account.updatedAt = now
  vault.save({ tabIds: [account.tabId] })
  const site = data.sites.find((entry) => entry.id === account.siteId)
  if (!site) {
    throw new Error('站点不存在')
  }
  appendAppLog(dataDirectory, {
    level: 'info',
    category: 'data',
    message: `录制流程已更新：${recipe.name}`,
    details: `${input.steps.length} 个步骤`
  })
  return toPublicAccount(account, site)
}

function createAccountTab(input?: {
  name?: string
  color?: string
  source?: 'local' | 'bookmarks'
}): AccountTab {
  const data = vault.requireData()
  const source = input?.source ?? 'local'
  const tab = buildAccountTab(
    data,
    input?.name ?? (source === 'bookmarks' ? '新书签标签' : nextLocalDatabaseName(data)),
    source,
    input?.color ??
      ACCOUNT_TAB_COLORS[
        data.tabs.length % ACCOUNT_TAB_COLORS.length
      ] ??
      ACCOUNT_TAB_COLORS[0]
  )
  data.tabs.push(tab)
  try {
    vault.save({ tabIds: [tab.id] })
  } catch (error) {
    data.tabs = data.tabs.filter((entry) => entry.id !== tab.id)
    pendingNewDatabaseTabIds.delete(tab.id)
    throw error
  }
  appendAppLog(dataDirectory, {
    level: 'info',
    category: 'data',
    message: `${source === 'bookmarks' ? '书签' : '账号'}标签页已创建：${tab.name}`
  })
  return structuredClone(tab)
}

function updateAccountTab(tabId: string, input: AccountTabUpdateInput): AccountTab {
  const data = vault.requireData()
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('标签页不存在')
  const previousName = tab.name
  const previousDatabaseFileName = tab.databaseFileName
  let renamedFrom: string | null = null
  let renamedTo: string | null = null
  if (input.name !== undefined) {
    const name = input.name.trim()
    if (!isDatabaseNameFileSafe(name)) {
      throw new Error('数据库名称包含无效文件名字符或格式')
    }
    if (
      data.tabs.some(
        (entry) =>
          entry.id !== tabId &&
          entry.name.toLocaleLowerCase() === name.toLocaleLowerCase()
      )
    ) {
      throw new Error('名称已存在')
    }
    if (name !== tab.name) {
      const oldPath = tabDatabasePath(tab)
      const nextFileName = databaseFileNameFor(
        name,
        databaseExtensionForTab(tab)
      )
      const nextPath = join(
        dataDirectory,
        'tabs',
        databaseFolderForTab(tab),
        nextFileName
      )
      const samePath =
        oldPath.toLocaleLowerCase() === nextPath.toLocaleLowerCase()
      if (existsSync(nextPath) && !samePath) {
        throw new Error('目标数据库文件已存在')
      }
      if (existsSync(oldPath) && !samePath) {
        mkdirSync(dirname(nextPath), { recursive: true })
        renameSync(oldPath, nextPath)
        renamedFrom = oldPath
        renamedTo = nextPath
      }
      tab.databaseFileName = nextFileName
      tab.name = name
    }
  }
  if (input.color !== undefined) tab.color = input.color
  tab.updatedAt = new Date().toISOString()
  try {
    vault.save({ tabIds: [tabId] })
  } catch (error) {
    tab.name = previousName
    if (previousDatabaseFileName === undefined) {
      delete tab.databaseFileName
    } else {
      tab.databaseFileName = previousDatabaseFileName
    }
    if (renamedFrom && renamedTo && existsSync(renamedTo)) {
      try {
        renameSync(renamedTo, renamedFrom)
      } catch {
        // Preserve the original save error; the next sync repairs the file.
      }
    }
    throw error
  }
  appendAppLog(dataDirectory, {
    level: 'info',
    category: 'data',
    message: `账号标签页已更新：${tab.name}`
  })
  return structuredClone(tab)
}

async function deleteAccountTab(tabId: string): Promise<void> {
  const data = vault.requireData()
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('标签页不存在')
  tab.hidden = true
  tab.updatedAt = new Date().toISOString()
  vault.save({ tabIds: [tabId] })
  appendAppLog(dataDirectory, {
    level: 'warning',
    category: 'data',
    message: `标签页已关闭：${tab.name}`
  })
  // 设置里关掉「关闭标签后仍保留在列表中」时，关闭标签就从库索引移除记录；
  // 只动列表，磁盘上的数据库文件不动。
  if (tab.source !== 'bookmarks' && vault.getSettings().keepClosedDatabases === false) {
    forgetDatabaseFromLibrary(resolve(tabDatabasePath(tab)))
  }
}

async function purgeAccountTab(
  tabId: string,
  options: TabPurgeOptions = {}
): Promise<void> {
  const data = vault.requireData()
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('标签页不存在')
  if (options.backup && tab.source !== 'bookmarks') {
    copyDatabaseBackup(tab)
  }

  const siteIds = new Set(
    data.sites
      .filter((site) => site.tabId === tabId)
      .map((site) => site.id)
  )
  const accountIds = new Set(
    data.accounts
      .filter(
        (account) =>
          account.tabId === tabId || siteIds.has(account.siteId)
      )
      .map((account) => account.id)
  )
  const databasePaths = new Set([
    tabDatabasePath(tab),
    legacyTabDatabasePath(tab)
  ])

  data.tabs = data.tabs.filter((entry) => entry.id !== tabId)
  data.sites = data.sites.filter(
    (site) => site.tabId !== tabId && !siteIds.has(site.id)
  )
  data.accounts = data.accounts.filter(
    (account) =>
      account.tabId !== tabId && !accountIds.has(account.id)
  )
  data.groupDefinitions = data.groupDefinitions.filter(
    (group) => group.tabId !== tabId
  )
  data.deletedAccounts = data.deletedAccounts.filter(
    (record) => record.tabId !== tabId && !accountIds.has(record.account.id)
  )
  // 统一账号是软件级的全局数据，删除某个数据库不跟着删，引用也不会悬空。
  const remainingIdentityIds = new Set(data.identities.map((identity) => identity.id))
  for (const account of data.accounts) {
    if (account.identityId && !remainingIdentityIds.has(account.identityId)) {
      account.identityId = undefined
    }
  }
  delete data.settings.groupOrders[tabId]
  if (tabId === DEFAULT_ACCOUNT_TAB_ID) {
    data.settings.groupOrder = []
  }
  vault.save({ tabIds: [tabId] })
  pendingNewDatabaseTabIds.delete(tabId)

  for (const accountId of accountIds) {
    try {
      await batchManager?.clearSession(accountId)
      await loginManager?.clearSession(accountId)
      clearManagedSessionDirectories(dataDirectory, accountId)
      sessionIndex.remove(accountId)
      ensureAccountStatuses().removeMany([accountId])
    } catch (error) {
      appendAppLog(dataDirectory, {
        level: 'warning',
        category: 'error',
        message: '删除数据库时未能完全清理浏览器会话',
        details: sanitizeLogDetails(
          error instanceof Error ? error.message : String(error)
        )
      })
    }
  }

  for (const databasePath of databasePaths) {
    rmSync(databasePath, {
      force: true,
      maxRetries: 3,
      retryDelay: 120
    })
  }

  appendAppLog(dataDirectory, {
    level: 'warning',
    category: 'data',
    message: `${tab.source === 'bookmarks' ? '书签' : '数据库'}已关闭并永久删除：${tab.name}`
  })
}

/** 删除数据库前的备份目录：数据目录下的 backups/，和导出/备份文件放在一起。 */
function databaseBackupDirectory(): string {
  return join(dataDirectory, 'backups')
}

function databaseBackupFilePrefix(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'database'
  return `${safe}-`
}

function databaseBackupFileName(name: string, date = new Date()): string {
  return `${databaseBackupFilePrefix(name)}${date.toISOString().slice(0, 10)}.autologin`
}

function latestDatabaseBackupPath(name: string): string | null {
  const directory = databaseBackupDirectory()
  if (!existsSync(directory)) return null
  const prefix = databaseBackupFilePrefix(name)
  const candidates = readdirSync(directory)
    .filter((fileName) => fileName.startsWith(prefix) && fileName.endsWith('.autologin'))
    .map((fileName) => join(directory, fileName))
    .filter((filePath) => existsSync(filePath))
    .map((filePath) => ({ filePath, time: statSync(filePath).mtimeMs }))
    .sort((left, right) => right.time - left.time)
  return candidates[0]?.filePath ?? null
}

/** 删库前写一份 .autologin 快照，文件坏了也能从这里补回来。 */
function copyDatabaseBackup(tab: AccountTab): void {
  const source = tabDatabasePath(tab)
  if (!existsSync(source)) return
  const directory = databaseBackupDirectory()
  mkdirSync(directory, { recursive: true })
  copyFileSync(source, join(directory, databaseBackupFileName(tab.name)))
}

function tabPurgeInfo(tabId: string): TabPurgeInfo {
  const data = vault.requireData()
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('标签页不存在')
  const siteIds = new Set(
    data.sites.filter((site) => site.tabId === tabId).map((site) => site.id)
  )
  const accountCount = new Set(
    data.accounts
      .filter(
        (account) =>
          account.tabId === tabId || siteIds.has(account.siteId)
      )
      .map((account) => account.id)
  ).size
  return {
    accountCount,
    latestBackupPath:
      tab.source === 'bookmarks' ? null : latestDatabaseBackupPath(tab.name)
  }
}

/** 关闭后从 toast 里点「重新打开」，把隐藏的标签页放回来。 */
async function reopenAccountTab(tabId: string): Promise<AccountTab> {
  const data = vault.requireData()
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('标签页不存在')
  if (tab.hidden) {
    tab.hidden = false
    tab.updatedAt = new Date().toISOString()
    vault.save({ tabIds: [tabId] })
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'data',
      message: `标签页已重新打开：${tab.name}`
    })
  }
  return structuredClone(tab)
}

function buildAccountTab(
  data: VaultData,
  requestedName: string,
  source: AccountTab['source'],
  color: string,
  originalFileName?: string
): AccountTab {
  const baseName = requestedName.trim().slice(0, 40) || '新标签'
  const taken = new Set(data.tabs.map((tab) => tab.name.toLocaleLowerCase()))
  const extension = databaseExtensionForSource(source, originalFileName)
  let databaseFileName = databaseFileNameFor(
    normalizeDatabaseName(baseName),
    extension
  )
  let name = baseName
  let sequence = 2
  name = normalizeDatabaseName(name)
  while (
    taken.has(name.toLocaleLowerCase()) ||
    data.tabs.some(
      (tab) =>
        (
          tab.databaseFileName ??
          databaseFileNameFor(tab.name, databaseExtensionForTab(tab))
        ).toLocaleLowerCase() === databaseFileName.toLocaleLowerCase()
    ) ||
    existsSync(
      join(
        dataDirectory,
        'tabs',
        databaseFolderForSource(source),
        databaseFileName
      )
    )
  ) {
    const suffix = ` ${sequence}`
    name = `${baseName.slice(0, 40 - suffix.length).trimEnd()}${suffix}`
    name = normalizeDatabaseName(name)
    databaseFileName = databaseFileNameFor(name, extension)
    sequence += 1
  }
  const id = randomUUID()
  const now = new Date().toISOString()
  const tab: AccountTab = {
    id,
    name,
    color,
    source,
    databaseFileName,
    hidden: false,
    createdAt: now,
    updatedAt: now
  }
  if (
    shouldWriteEncryptedTabSnapshot(tab) ||
    tab.source === 'bookmarks'
  ) {
    pendingNewDatabaseTabIds.add(tab.id)
  }
  return tab
}

async function applyDataImport(
  parsed: ParsedImport,
  source: 'csv' | 'kdbx' | 'bookmarks',
  fileName: string,
  mode: 'current' | 'new' = 'new',
  currentTabId?: string,
  options: { sourcePath?: string; tabPassword?: string } = {}
): Promise<DataImportResult> {
  const data = vault.requireData()
  const sourceColors: Record<typeof source, string> = {
    csv: '#0E7567',
    kdbx: '#2F80ED',
    bookmarks: '#D97706'
  }
  const fileNameWithoutExtension = fileName.replace(/\.(csv|kdbx|html?|htm)$/i, '')
  const staged = structuredClone(data)
  const targetTab =
    mode === 'current'
      ? staged.tabs.find(
          (tab) => tab.id === (currentTabId ?? DEFAULT_ACCOUNT_TAB_ID) && !tab.hidden
        )
      : source === 'kdbx'
        ? buildOpenedDatabaseTab(
            staged,
            fileName,
            source,
            sourceColors[source]
          )
        : buildAccountTab(
            staged,
            source === 'csv' ? nextLocalDatabaseName(staged) : fileNameWithoutExtension,
            source,
            sourceColors[source],
            fileName
          )
  if (!targetTab) {
    throw new Error('当前数据库不存在，无法导入 CSV')
  }
  // 新库必须先有一把密钥，否则导入的行在 vault.save() 时会因为没有 tabKey 被整份丢弃。
  if (mode === 'new' && targetTab.source !== 'bookmarks' && !options.tabPassword) {
    throw new Error('请先为新的数据库设置密码')
  }
  if (mode === 'new') staged.tabs.push(targetTab)
  const merged = mergeImportedLogins(staged, source, parsed, targetTab.id)
  if (mode === 'new' && options.sourcePath) {
    ensureOpenedDatabaseFileStored(targetTab, options.sourcePath)
  }
  repairGroupDefinitions(merged.data)
  data.tabs = merged.data.tabs
  if (mode === 'new' && options.sourcePath) {
    const stored = data.tabs.find((tab) => tab.id === targetTab.id)
    if (stored) stampDatabaseSource(stored, options.sourcePath)
  }
  data.sites = merged.data.sites
  data.accounts = merged.data.accounts
  data.groupDefinitions = merged.data.groupDefinitions
  data.settings.groupOrders = merged.data.settings.groupOrders
  data.settings.groupOrder = merged.data.settings.groupOrder
  if (mode === 'new' && options.tabPassword && targetTab.source !== 'bookmarks') {
    await vault.adoptTabKey(targetTab.id, options.tabPassword)
  }
  vault.save()
  sessionIndex.replace(data.accounts.map((account) => account.id))
  return merged.result
}

/**
 * 用本地保存的 .kdbx 副本重新读出这个数据库的行，并为它建立密钥。
 * 用于两种情况：早期版本导入后从未建立密钥（行被丢弃），或载荷是空壳。
 */
async function restoreKdbxTabFromCopy(
  tab: AccountTab,
  password: string
): Promise<DataImportResult> {
  const databasePath = tabDatabasePath(tab)
  if (!existsSync(databasePath)) {
    throw new Error('这个数据库的本地副本已丢失；请重新导入原 KDBX 文件')
  }
  const parsed = await parseKdbxImport(databasePath, password)
  if (!vault.peekData()) {
    vault.initShell()
  }
  const data = vault.requireData()
  const merged = mergeImportedLogins(data, 'kdbx', parsed, tab.id)
  repairGroupDefinitions(merged.data)
  data.sites = merged.data.sites
  data.accounts = merged.data.accounts
  data.groupDefinitions = merged.data.groupDefinitions
  data.settings.groupOrders = merged.data.settings.groupOrders
  data.settings.groupOrder = merged.data.settings.groupOrder
  await vault.adoptTabKey(tab.id, password)
  sessionIndex.replace(data.accounts.map((account) => account.id))
  return merged.result
}

async function applyAutologinImport(
  imported: VaultData,
  options: {
    fileName?: string
    sourcePath?: string
    exactFileName?: boolean
    tabPassword?: string
  } = {}
): Promise<DataImportResult> {
  const data = vault.requireData()
  const existingTabIds = new Set(data.tabs.map((tab) => tab.id))
  const preferredTabName =
    options.exactFileName && options.fileName
      ? normalizeDatabaseName(databaseNameFromFileName(options.fileName))
      : undefined
  const merged = mergeAutologinSnapshot(data, imported, {
    preferredTabName,
    // 导入永不因为重名失败：同名的库自动加序号，避免把用户挡在门外。
    allowSuffixOnConflict: true
  })
  const targetTab = merged.data.tabs.find((tab) => tab.id === merged.result.tabId)
  for (const tab of merged.data.tabs) {
    if (
      !existingTabIds.has(tab.id) &&
      shouldWriteEncryptedTabSnapshot(tab)
    ) {
      pendingNewDatabaseTabIds.add(tab.id)
    }
  }
  if (options.sourcePath && targetTab) {
    ensureOpenedDatabaseFileStored(targetTab, options.sourcePath)
  }
  repairGroupDefinitions(merged.data)
  data.tabs = merged.data.tabs
  data.sites = merged.data.sites
  data.accounts = merged.data.accounts
  data.groupDefinitions = merged.data.groupDefinitions
  data.settings.groupOrders = merged.data.settings.groupOrders
  data.settings.groupOrder = merged.data.settings.groupOrder
  if (options.sourcePath && targetTab) {
    const stored = data.tabs.find((tab) => tab.id === targetTab.id)
    if (stored) stampDatabaseSource(stored, options.sourcePath)
  }
  // 打开 .autologin 配置时新建的库同样需要密钥，否则行会在 save() 时被丢弃。
  if (options.tabPassword) {
    for (const tab of data.tabs) {
      if (tab.source === 'bookmarks' || existingTabIds.has(tab.id)) continue
      await vault.adoptTabKey(tab.id, options.tabPassword)
    }
  }
  vault.save()
  sessionIndex.replace(data.accounts.map((account) => account.id))
  return merged.result
}

function buildOpenedDatabaseTab(
  data: VaultData,
  fileName: string,
  source: 'kdbx',
  color: string
): AccountTab {
  const baseName =
    normalizeDatabaseName(databaseNameFromFileName(fileName)).slice(0, 40) ||
    'KDBX 数据库'
  const extension = databaseExtensionForSource(source, fileName)
  // 导入同名文件不该把用户挡在门外：名字或文件名撞上已有标签时自动加序号，
  // 和 CSV / 书签的导入保持一致。
  let name = baseName
  let databaseFileName = databaseFileNameFor(name, extension)
  let sequence = 2
  while (
    data.tabs.some(
      (tab) => tab.name.toLocaleLowerCase() === name.toLocaleLowerCase()
    ) ||
    data.tabs.some(
      (tab) =>
        (
          tab.databaseFileName ??
          databaseFileNameFor(tab.name, databaseExtensionForTab(tab))
        ).toLocaleLowerCase() === databaseFileName.toLocaleLowerCase()
    ) ||
    existsSync(
      join(
        dataDirectory,
        'tabs',
        databaseFolderForSource(source),
        databaseFileName
      )
    )
  ) {
    const suffix = ` ${sequence}`
    name = normalizeDatabaseName(
      `${baseName.slice(0, 40 - suffix.length).trimEnd()}${suffix}`
    )
    databaseFileName = databaseFileNameFor(name, extension)
    sequence += 1
  }
  const now = new Date().toISOString()
  return {
    id: randomUUID(),
    name,
    color,
    source,
    databaseFileName,
    hidden: false,
    createdAt: now,
    updatedAt: now
  }
}

function ensureOpenedDatabaseFileStored(
  tab: AccountTab,
  sourcePath: string
): void {
  const databaseFileName =
    tab.databaseFileName ??
    databaseFileNameFor(tab.name, databaseExtensionForTab(tab))
  const targetPath = join(
    dataDirectory,
    'tabs',
    databaseFolderForTab(tab),
    databaseFileName
  )
  if (
    resolve(sourcePath).toLocaleLowerCase() ===
    resolve(targetPath).toLocaleLowerCase()
  ) {
    return
  }
  if (existsSync(targetPath)) {
    // 上一次导入可能中途失败，留下同名副本；内容一致时直接复用，别让用户卡在这里。
    try {
      if (readFileSync(sourcePath).equals(readFileSync(targetPath))) return
    } catch {
      // 读失败按「内容不同」处理，继续报错。
    }
    throw new Error(`数据库文件“${databaseFileName}”已存在，未覆盖原文件`)
  }
  mkdirSync(dirname(targetPath), { recursive: true })
  if (pathIsInside(join(dataDirectory, 'tabs'), sourcePath)) {
    renameSync(sourcePath, targetPath)
  } else {
    copyFileSync(sourcePath, targetPath)
  }
}

/** 记录标签的来源文件；只认数据目录之外的外部文件（内部副本不需要再记一条）。 */
function stampDatabaseSource(tab: AccountTab, sourcePath: string): void {
  const tabsRoot = resolve(join(dataDirectory, 'tabs')).toLocaleLowerCase()
  const normalized = resolve(sourcePath).toLocaleLowerCase()
  if (normalized === tabsRoot || pathIsInside(tabsRoot, normalized)) return
  tab.sourcePath = resolve(sourcePath)
}

const RECENT_DATABASE_LIMIT = 8

/** 旧版「最近打开」：存在加密 vault 的 settings 里，只在解锁后可读。 */
function legacyRecentDatabaseRecords(): RecentDatabaseRecord[] {
  try {
    return vault.getSettings().recentDatabases ?? []
  } catch {
    // 旧版数据或未加载时当作没有记录
    return []
  }
}

/** 从库列表移除一条记录：索引与旧字段同时清，否则 buildDatabaseLibrary 的 merge 会把它加回来。 */
function forgetDatabaseFromLibrary(filePath: string): void {
  const normalized = resolve(filePath).toLocaleLowerCase()
  databaseIndex?.forget(filePath)
  try {
    if (vault.peekData()) {
      const rest = legacyRecentDatabaseRecords().filter(
        (entry) => resolve(entry.path).toLocaleLowerCase() !== normalized
      )
      vault.updateSettings({ recentDatabases: rest.slice(0, RECENT_DATABASE_LIMIT) })
    }
  } catch {
    // 旧字段只是兼容层
  }
}

function recentDatabaseRecords(): RecentDatabaseRecord[] {
  const records = databaseIndex?.records()
  if (records && records.length > 0) {
    return records.map((record) => ({
      path: record.path,
      name: record.name,
      kind: record.kind,
      lastOpenedAt: record.lastOpenedAt
    }))
  }
  return legacyRecentDatabaseRecords()
}

function rememberRecentDatabase(filePath: string, kind: LocalDatabaseKind): void {
  const resolvedPath = resolve(filePath)
  const normalized = resolvedPath.toLocaleLowerCase()
  const record: RecentDatabaseRecord = {
    path: resolvedPath,
    name: databaseNameFromFileName(basename(resolvedPath)),
    kind,
    lastOpenedAt: new Date().toISOString()
  }
  // 索引写在 userData 里，不再等 vault 解锁：冷启动打开外部库也要被记住。
  databaseIndex?.remember(record)
  try {
    if (vault.peekData()) {
      const rest = legacyRecentDatabaseRecords().filter(
        (entry) => entry.path.toLocaleLowerCase() !== normalized
      )
      vault.updateSettings({
        recentDatabases: [record, ...rest].slice(0, RECENT_DATABASE_LIMIT)
      })
    }
  } catch {
    // 旧字段只是兼容层，写失败不影响打开
  }
}

/** 列表只摆数据目录里的库：外部路径的历史记录（含旧版「最近打开」）一律不显示。 */
function isDatabaseInDataDirectory(filePath: string): boolean {
  if (!dataDirectory) return false
  return pathIsInside(dataDirectory, resolve(filePath))
}

/** 库列表：索引 + 当前打开的标签合并，按固定优先、最近打开排序。 */
function buildDatabaseLibrary(): DatabaseLibrary {
  const data = vault.peekData()
  if (data) {
    // 从外部文件复制进来的库只该出现一次：清掉数据目录里副本那一条旧记录。
    for (const tab of data.tabs) {
      if (tab.source === 'bookmarks' || tab.hidden || !tab.sourcePath) continue
      databaseIndex?.forget(tabDatabasePath(tab))
      databaseIndex?.forget(legacyTabDatabasePath(tab))
    }
    // 老标签（本次改动之前建的库）没有索引记录，补进去，固定/最近打开才有得可操作。
    databaseIndex?.merge(
      data.tabs
        .filter(
          (tab) => tab.source !== 'bookmarks' && !tab.hidden && !tab.sourcePath
        )
        .map((tab) => ({
          path: resolve(tabDatabasePath(tab)),
          name: tab.name,
          kind: (tab.source === 'kdbx' ? 'kdbx' : 'autologin') as LocalDatabaseKind,
          lastOpenedAt: tab.updatedAt ?? tab.createdAt
        }))
    )
  }
  databaseIndex?.merge(legacyRecentDatabaseRecords())
  const openTabs = openTabsByDatabasePath(false)
  const lockedTabIds = new Set(
    vault
      .status()
      .tabs.filter((entry) => entry.locked)
      .map((entry) => entry.id)
  )
  // 设置里的库列表要显示大小、最后修改、条目数、锁定态：这些只有文件与内存里才有，
  // 与标签条共用一个数据结构，就地补齐，免得页面再单独取一次 tabs.info()。
  const statsFor = (filePath: string): { sizeBytes?: number; modifiedAt?: string } => {
    try {
      const stats = statSync(filePath)
      if (!stats.isFile()) return {}
      return { sizeBytes: stats.size, modifiedAt: stats.mtime.toISOString() }
    } catch {
      return {}
    }
  }
  const countsFor = (tab: AccountTab | undefined): { accountCount?: number; groupCount?: number } => {
    if (!tab || !data) return {}
    return {
      accountCount: data.accounts.filter((account) => account.tabId === tab.id).length,
      groupCount: data.groupDefinitions.filter((group) => group.tabId === tab.id).length
    }
  }
  const openTabExtras = (
    tab: AccountTab | undefined,
    filePath: string
  ): Pick<
    DatabaseLibraryEntry,
    'openTabId' | 'locked' | 'sizeBytes' | 'modifiedAt' | 'accountCount' | 'groupCount'
  > => {
    const stats = statsFor(filePath)
    if (!tab) return stats
    return {
      openTabId: tab.id,
      locked: lockedTabIds.has(tab.id),
      ...stats,
      ...countsFor(tab)
    }
  }
  const entries = new Map<string, DatabaseLibraryEntry>()
  for (const record of databaseIndex?.records() ?? []) {
    // 数据目录外的历史记录（旧版外部库、别人机器上的路径）不再摆上列表。
    if (!isDatabaseInDataDirectory(record.path) || !existsSync(record.path)) continue
    const key = resolve(record.path).toLocaleLowerCase()
    const openTab = openTabs.get(key)
    entries.set(key, {
      path: record.path,
      name: record.name,
      kind: record.kind,
      lastOpenedAt: record.lastOpenedAt,
      pinned: record.pinned,
      exists: existsSync(record.path),
      ...openTabExtras(openTab, record.path)
    })
  }
  if (data) {
    for (const tab of data.tabs) {
      if (tab.source === 'bookmarks' || tab.hidden) continue
      // 列表只认数据目录里的副本：外部文件打开后会被复制进 tabs/，这里以副本为准。
      const copyPath = resolve(tabDatabasePath(tab))
      const legacyCopyPath = resolve(legacyTabDatabasePath(tab))
      const path = existsSync(copyPath)
        ? copyPath
        : existsSync(legacyCopyPath)
          ? legacyCopyPath
          : tab.sourcePath
            ? resolve(tab.sourcePath)
            : copyPath
      // 文件被移走或改名后这条标签指向的是旧路径：不摆上列表，磁盘上的新文件交给下面的扫描补。
      if (!existsSync(path) && !pendingNewDatabaseTabIds.has(tab.id)) continue
      if (!isDatabaseInDataDirectory(path)) continue
      const key = path.toLocaleLowerCase()
      const existing = entries.get(key)
      if (existing) {
        if (!existing.openTabId) Object.assign(existing, openTabExtras(tab, path))
        continue
      }
      entries.set(key, {
        path,
        name: tab.name,
        kind: tab.source === 'kdbx' ? 'kdbx' : 'autologin',
        lastOpenedAt: tab.updatedAt ?? tab.createdAt,
        pinned: false,
        exists: existsSync(path),
        ...openTabExtras(tab, path)
      })
    }
  }
  // 数据目录里还可能躺着没进索引、也不是标签的库文件（外部拷进来的、在资源管理器里改过名的）：
  // 直接扫磁盘补齐，列表才和「数据目录下真实存在的数据库」一致，外部改名后名字也跟着文件走。
  for (const directory of [
    join(dataDirectory, 'tabs', 'autologin'),
    join(dataDirectory, 'tabs', 'kdbx'),
    join(dataDirectory, 'tabs')
  ]) {
    let fileNames: string[] = []
    try {
      fileNames = readdirSync(directory)
    } catch {
      continue
    }
    for (const fileName of fileNames) {
      const kind = databaseKindForPath(fileName)
      if (!kind) continue
      const filePath = join(directory, fileName)
      let stats
      try {
        stats = statSync(filePath)
      } catch {
        continue
      }
      if (!stats.isFile()) continue
      const key = resolve(filePath).toLocaleLowerCase()
      if (entries.has(key)) continue
      entries.set(key, {
        path: filePath,
        name: databaseNameFromFileName(fileName),
        kind,
        lastOpenedAt: stats.mtime.toISOString(),
        pinned: false,
        exists: true,
        ...openTabExtras(openTabs.get(key), filePath)
      })
    }
  }
  const list = [...entries.values()]
  list.sort((left, right) => {
    if (left.pinned !== right.pinned) return left.pinned ? -1 : 1
    return right.lastOpenedAt.localeCompare(left.lastOpenedAt)
  })
  // 「上次用的是」只认看得见的库：外部的最近打开已从列表里筛掉，别再把它报给界面。
  const lastOpened = databaseIndex?.lastOpenedPath()
  const visibleLastOpened =
    lastOpened &&
    list.some(
      (entry) => resolve(entry.path).toLocaleLowerCase() === resolve(lastOpened).toLocaleLowerCase()
    )
      ? lastOpened
      : undefined
  return {
    directory: dataDirectory,
    ...(visibleLastOpened ? { lastOpenedPath: visibleLastOpened } : {}),
    entries: list
  }
}

/** 数据目录里书签库文件所在的文件夹。 */
function bookmarksDirectory(): string {
  return join(dataDirectory, 'tabs', 'bookmarks')
}

/** 数一数 Netscape 书签文件里有几条书签。 */
function countBookmarksInFile(filePath: string): number {
  try {
    const text = readFileSync(filePath, 'utf8')
    return (text.match(/<\s*dt\b/gi) ?? []).length
  } catch {
    return 0
  }
}

/**
 * 书签库列表：标签页里的书签库（含已关闭的）+ 数据目录 tabs/bookmarks 下扫到的书签文件。
 * 书签存在加密保险库里，文件只是镜像：所以关掉的标签页也能在这里重新打开，
 * 而资源管理器里拷进来的 .html 没有标签页，点一下当作导入载入。
 */
function buildBookmarkLibrary(): BookmarkLibrary {
  const data = vault.peekData()
  const directory = bookmarksDirectory()
  const entries = new Map<string, BookmarkLibraryEntry>()
  if (data) {
    for (const tab of data.tabs) {
      if (tab.source !== 'bookmarks') continue
      const filePath = tabDatabasePath(tab)
      entries.set(resolve(filePath).toLocaleLowerCase(), {
        path: filePath,
        name: tab.name,
        tabId: tab.id,
        open: !tab.hidden,
        exists: existsSync(filePath),
        bookmarkCount: data.accounts.filter((account) => account.tabId === tab.id).length,
        lastOpenedAt: tab.updatedAt ?? tab.createdAt
      })
    }
  }
  let fileNames: string[] = []
  try {
    fileNames = readdirSync(directory)
  } catch {
    fileNames = []
  }
  for (const fileName of fileNames) {
    const lower = fileName.toLocaleLowerCase()
    if (!lower.endsWith('.html') && !lower.endsWith('.htm')) continue
    const filePath = join(directory, fileName)
    let stats
    try {
      stats = statSync(filePath)
    } catch {
      continue
    }
    if (!stats.isFile()) continue
    const key = resolve(filePath).toLocaleLowerCase()
    if (entries.has(key)) continue
    entries.set(key, {
      path: filePath,
      name: databaseNameFromFileName(fileName),
      open: false,
      exists: true,
      bookmarkCount: countBookmarksInFile(filePath),
      lastOpenedAt: stats.mtime.toISOString()
    })
  }
  const list = [...entries.values()]
  // 开着的排前面，其余按最近动过排序。
  list.sort((left, right) => {
    if (left.open !== right.open) return left.open ? -1 : 1
    return right.lastOpenedAt.localeCompare(left.lastOpenedAt)
  })
  return { directory, entries: list }
}

function databaseKindForPath(filePath: string): LocalDatabaseKind | null {
  const lower = filePath.toLocaleLowerCase()
  if (lower.endsWith('.kdbx')) return 'kdbx'
  if (lower.endsWith('.autologin')) return 'autologin'
  return null
}

function openTabsByDatabasePath(
  includeHidden = false
): Map<string, AccountTab> {
  const map = new Map<string, AccountTab>()
  const data = vault.peekData()
  if (!data) return map
  for (const tab of data.tabs) {
    if (tab.source === 'bookmarks') continue
    if (tab.hidden && !includeHidden) continue
    for (const candidate of [
      tabDatabasePath(tab),
      legacyTabDatabasePath(tab),
      ...(tab.sourcePath ? [tab.sourcePath] : [])
    ]) {
      map.set(resolve(candidate).toLocaleLowerCase(), tab)
    }
  }
  return map
}

function scanDatabaseShelf(): DatabaseShelf {
  const root = join(dataDirectory, 'tabs')
  const openTabs = openTabsByDatabasePath()
  const closedTabs = new Map<string, AccountTab>()
  const allTabs = openTabsByDatabasePath(true)
  for (const [key, tab] of allTabs) {
    if (!openTabs.has(key)) closedTabs.set(key, tab)
  }
  const entries: DatabaseShelfEntry[] = []
  for (const folder of ['kdbx', 'autologin'] as const) {
    const directory = join(root, folder)
    let fileNames: string[] = []
    try {
      fileNames = readdirSync(directory)
    } catch {
      continue
    }
    for (const fileName of fileNames) {
      const kind = databaseKindForPath(fileName)
      if (!kind) continue
      const filePath = join(directory, fileName)
      let stats
      try {
        stats = statSync(filePath)
      } catch {
        continue
      }
      if (!stats.isFile()) continue
      const normalizedPath = resolve(filePath).toLocaleLowerCase()
      const openTab = openTabs.get(normalizedPath)
      const closedTab = closedTabs.get(normalizedPath)
      entries.push({
        path: filePath,
        name: databaseNameFromFileName(fileName),
        kind,
        sizeBytes: stats.size,
        modifiedAt: stats.mtime.toISOString(),
        ...(openTab ? { openTabId: openTab.id } : {}),
        ...(closedTab ? { closed: true } : {})
      })
    }
  }
  entries.sort((left, right) => {
    if (Boolean(left.openTabId) !== Boolean(right.openTabId)) {
      return left.openTabId ? -1 : 1
    }
    return right.modifiedAt.localeCompare(left.modifiedAt)
  })
  const recent: RecentDatabaseEntry[] = recentDatabaseRecords().map((entry) => {
    const openTab = openTabs.get(resolve(entry.path).toLocaleLowerCase())
    return {
      ...entry,
      exists: existsSync(entry.path),
      ...(openTab ? { openTabId: openTab.id } : {})
    }
  })
  return { directory: root, entries, recent }
}

async function openDatabaseFile(
  filePath: string
): Promise<LocalDatabaseOpenSelection> {
  const kind = databaseKindForPath(filePath)
  if (!kind) {
    throw new Error('请选择 .autologin 或 .kdbx 格式的本地数据库')
  }
  const path = resolve(filePath)
  if (!existsSync(path)) {
    throw new Error('数据库文件已被移动或删除，请重新定位')
  }
  purgeMissingDatabaseTabs(true)
  const fileName = basename(path)
  const existing = findExistingDatabaseTab(path, kind)
  if (existing) {
    const result = activateExistingDatabaseTab(existing, kind, fileName)
    appendAppLog(dataDirectory, {
      level: 'info',
      category: 'data',
      message: `已打开数据库：${existing.name}`,
      details: fileName
    })
    rememberRecentDatabase(path, kind)
    return result
  }
  const stats = statSync(path)
  const token = randomUUID()
  pendingDatabaseSelections.set(token, {
    kind,
    path,
    fileName,
    size: stats.size,
    expiresAt: Date.now() + 10 * 60 * 1000
  })
  rememberRecentDatabase(path, kind)
  return { kind, token, fileName, size: stats.size }
}

function findExistingDatabaseTab(
  filePath: string,
  kind: LocalDatabaseKind
): AccountTab | null {
  const data = vault.requireData()
  const normalizedPath = resolve(filePath).toLocaleLowerCase()
  const exact = data.tabs.find(
    (tab) =>
      tabMatchesDatabaseKind(tab, kind) &&
      (resolve(tabDatabasePath(tab)).toLocaleLowerCase() === normalizedPath ||
        resolve(legacyTabDatabasePath(tab)).toLocaleLowerCase() === normalizedPath ||
        (tab.sourcePath
          ? resolve(tab.sourcePath).toLocaleLowerCase() === normalizedPath
          : false))
  )
  if (exact) return exact

  const tabsDirectory = resolve(join(dataDirectory, 'tabs')).toLocaleLowerCase()
  if (
    normalizedPath !== tabsDirectory &&
    !pathIsInside(tabsDirectory, normalizedPath)
  ) {
    return null
  }
  const requestedName = normalizeDatabaseName(
    databaseNameFromFileName(basename(filePath))
  )
    .replace(/\s+/g, '')
    .toLocaleLowerCase()
  return (
    data.tabs.find(
      (tab) =>
        tabMatchesDatabaseKind(tab, kind) &&
        normalizeDatabaseName(tab.name)
          .replace(/\s+/g, '')
          .toLocaleLowerCase() === requestedName
    ) ?? null
  )
}

function tabMatchesDatabaseKind(
  tab: AccountTab,
  kind: LocalDatabaseKind
): boolean {
  return kind === 'kdbx'
    ? tab.source === 'kdbx'
    : tab.source === 'local' || tab.source === 'autologin'
}

function activateExistingDatabaseTab(
  tab: AccountTab,
  source: LocalDatabaseKind,
  fileName: string
): ExistingDatabaseSelection {
  if (tab.hidden) {
    tab.hidden = false
    tab.updatedAt = new Date().toISOString()
    vault.save()
  }
  return {
    kind: 'existing',
    source,
    tabId: tab.id,
    tabName: tab.name,
    fileName
  }
}

function appendImportLog(result: DataImportResult, fileName: string): void {
  const warningDetails =
    result.warnings.length > 0
      ? `；警告 ${result.warnings.length} 条：${result.warnings[0]}`
      : ''
  appendAppLog(dataDirectory, {
    level: result.accountsCreated > 0 ? 'success' : 'warning',
    category: 'data',
    message: `账号导入完成：${result.tabName}`,
    details: sanitizeLogDetails(
      `${fileName}；新增 ${result.sitesCreated} 个站点、${result.accountsCreated} 个账号，跳过 ${result.skipped} 条${warningDetails}`
    )
  })
}

function appendImportFailureLog(
  label: string,
  fileName: string,
  error: unknown
): void {
  appendAppLog(dataDirectory, {
    level: 'error',
    category: 'data',
    message: `${label}导入失败`,
    details: sanitizeLogDetails(
      `${fileName}；${error instanceof Error ? error.message : String(error)}`
    )
  })
}

async function copySecret(value: string, clearAfterMilliseconds = 30_000): Promise<void> {
  await clipboard.writeText(value)
  if (clipboardClearTimer) {
    clearTimeout(clipboardClearTimer)
  }
  clipboardClearTimer = setTimeout(() => {
    // 原生侧比对内容后决定是否清空：用户后来复制了别的内容时不要误删。
    void clipboard.clearIfEquals(value).catch(() => undefined)
  }, clearAfterMilliseconds)
  clipboardClearTimer.unref()
}

function cleanExpiredKdbxSelections(): void {
  const now = Date.now()
  for (const [token, selection] of pendingKdbxSelections) {
    if (selection.expiresAt <= now) {
      pendingKdbxSelections.delete(token)
    }
  }
}

function cleanExpiredCsvSelections(): void {
  const now = Date.now()
  for (const [token, selection] of pendingCsvSelections) {
    if (selection.expiresAt <= now) {
      pendingCsvSelections.delete(token)
    }
  }
}

function cleanExpiredDatabaseSelections(): void {
  const now = Date.now()
  for (const [token, selection] of pendingDatabaseSelections) {
    if (selection.expiresAt <= now) {
      pendingDatabaseSelections.delete(token)
    }
  }
}

function normalizeSelectedPath(value: string): string {
  const trimmed = value.trim().replace(/^"(.*)"$/, '$1')
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return resolve(fileURLToPath(trimmed))
    } catch {
      // Fall through to path resolution for malformed file URLs.
    }
  }
  return resolve(trimmed)
}

function resolveSelectedDatabasePath(
  selectedPath: string,
  kind: LocalDatabaseKind
): string | null {
  const normalizedPath = normalizeSelectedPath(selectedPath)
  if (existsSync(normalizedPath)) {
    return normalizedPath
  }

  const tabsRoot = resolve(join(dataDirectory, 'tabs'))
  if (!pathIsInside(tabsRoot, normalizedPath)) {
    return null
  }
  const fileName = basename(normalizedPath)
  const candidates = [
    join(tabsRoot, kind === 'kdbx' ? 'kdbx' : 'autologin', fileName),
    join(tabsRoot, fileName)
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}

function cleanExpiredAutologinSelections(): void {
  const now = Date.now()
  for (const [token, selection] of pendingAutologinSelections) {
    if (selection.expiresAt <= now) {
      pendingAutologinSelections.delete(token)
    }
  }
}

function safeFileBaseName(value: string): string {
  const cleaned = value
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/g, '')
  return cleaned || 'AutoLogin-export'
}

function fileDateStamp(): string {
  return new Date().toISOString().replace(/\D/g, '').slice(0, 14)
}

function isTitleBarTheme(
  value: unknown
): value is { backgroundColor: string; symbolColor: string; height?: number } {
  if (!value || typeof value !== 'object') return false
  const record = value as Record<string, unknown>
  return (
    typeof record.backgroundColor === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(record.backgroundColor) &&
    typeof record.symbolColor === 'string' &&
    /^#[0-9a-fA-F]{6}$/.test(record.symbolColor) &&
    (record.height === undefined ||
      (typeof record.height === 'number' && record.height >= 32 && record.height <= 64))
  )
}

let warnedMissingSenderLabel = false

/**
 * 校验 IPC 调用来源：只接受 capabilities 里声明的窗口标签，
 * 并在主窗口 webContents 仍存在时保留 sender.id 校验。
 */
function assertTrustedSender(event: IpcMainInvokeEvent | IpcMainEvent): void {
  const senderLabel = event.senderLabel
  if (senderLabel === undefined && !warnedMissingSenderLabel) {
    // 迁移期：旧版本地服务不回传 senderLabel，先按 main 处理并提示一次，
    // 下个大版本改为直接拒绝。
    warnedMissingSenderLabel = true
    console.warn('[ipc] 本地服务请求缺少 senderLabel，暂按 main 处理')
  }
  const label = senderLabel ?? 'main'
  const trusted = isTrustedSender({
    senderLabel: label,
    senderId: event.sender.id,
    expectedSenderId: mainWindow?.webContents?.id ?? null
  })
  if (!trusted) {
    throw new Error('不受信任的调用来源')
  }
}

function dataLocationInfo(restartRequired = false): DataLocationInfo {
  return {
    directory: dataDirectory,
    defaultDirectory: defaultDataDirectory,
    isDefault: sameDirectory(dataDirectory, defaultDataDirectory),
    ...(restartRequired ? { restartRequired: true } : {})
  }
}

function backupLocationInfo(): BackupLocationInfo {
  return {
    directory: backupDirectory,
    defaultDirectory: defaultBackupDirectory,
    isDefault: sameDirectory(backupDirectory, defaultBackupDirectory)
  }
}

async function chooseDataLocation(): Promise<DataLocationChoiceResult | null> {
  if (!mainWindow) {
    return null
  }
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: '选择 AutoLogin 数据目录',
    buttonLabel: '使用此文件夹',
    properties: ['openDirectory', 'createDirectory']
  })
  const selected = selection.filePaths[0]
  if (selection.canceled || !selected) {
    return null
  }

  const target = resolve(selected)
  if (sameDirectory(target, dataDirectory)) {
    return { status: 'changed', info: dataLocationInfo() }
  }
  assertDataLocationTarget(target)
  if (hasManagedDataDirectory(target)) {
    return { status: 'occupied', directory: target }
  }

  return {
    status: 'changed',
    info: await applyDataLocationChange(target, 'migrate')
  }
}

async function chooseRecordingDraftDirectory(): Promise<string | null> {
  if (!mainWindow) {
    return null
  }
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: '选择录制副本保存目录',
    buttonLabel: '使用此文件夹',
    properties: ['openDirectory', 'createDirectory']
  })
  const selected = selection.filePaths[0]
  if (selection.canceled || !selected) {
    return null
  }

  const target = resolve(selected)
  ensureWritableDirectory(target)
  return target
}

async function chooseBrowserExecutable(): Promise<string | null> {
  if (!mainWindow) {
    return null
  }
  const configured = vault.getSettings().browserExecutablePath?.trim()
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: '选择登录浏览器',
    buttonLabel: '使用此浏览器',
    properties: ['openFile'],
    filters: [{ name: '浏览器程序', extensions: ['exe'] }],
    defaultPath: configured || undefined
  })
  const selected = selection.filePaths[0]
  if (selection.canceled || !selected) {
    return null
  }
  const target = resolve(selected)
  if (!existsSync(target) || !statSync(target).isFile()) {
    throw new Error('选择的浏览器程序不存在，请重新选择')
  }
  return target
}

async function describeDefaultBrowser(): Promise<DefaultBrowserInfo | null> {
  try {
    const browser = discoverDefaultBrowser(resolveBrowserExecutableOverride())
    return {
      name: browser.name,
      executablePath: browser.executablePath,
      progId: browser.progId,
      iconDataUrl: await readBrowserIcon(browser.executablePath)
    }
  } catch {
    return null
  }
}

async function chooseBackupLocation(): Promise<BackupLocationInfo | null> {
  if (!mainWindow) {
    return null
  }
  const selection = await dialog.showOpenDialog(mainWindow, {
    title: '选择自动备份保存目录',
    buttonLabel: '使用此文件夹',
    properties: ['openDirectory', 'createDirectory']
  })
  const selected = selection.filePaths[0]
  if (selection.canceled || !selected) {
    return null
  }

  const target = resolve(selected)
  assertBackupLocationTarget(target)
  ensureWritableDirectory(target)
  writeBackupDirectory(
    dataLocationPointerDirectory,
    target,
    defaultBackupDirectory
  )
  if (dataLocationPointerDirectory !== configDirectory) {
    writeBackupDirectory(configDirectory, target, defaultBackupDirectory)
  }
  backupDirectory = target
  backupManager = new BackupManager(backupDirectory)
  return backupLocationInfo()
}

function ensureWritableDirectory(target: string): void {
  mkdirSync(target, { recursive: true })
  const probe = join(target, `.autologin-write-test-${randomUUID()}`)
  try {
    writeFileSync(probe, '', { encoding: 'utf8', mode: 0o600 })
  } finally {
    rmSync(probe, { force: true })
  }
}

async function resolveDataLocationConflict(
  directory: string,
  action: DataLocationConflictAction
): Promise<DataLocationInfo> {
  const target = resolve(directory)
  if (sameDirectory(target, dataDirectory)) {
    return dataLocationInfo()
  }
  assertDataLocationTarget(target)
  if (action === 'load' && !hasManagedDataDirectory(target)) {
    throw new Error('目标目录中的旧数据已不存在，请重新选择目录')
  }
  return applyDataLocationChange(target, action)
}

function assertDataLocationTarget(target: string): void {
  if (pathIsInside(dirname(app.getPath('exe')), target)) {
    throw new Error('数据目录不能位于 AutoLogin 安装目录内，以免升级时丢失')
  }
}

function assertBackupLocationTarget(target: string): void {
  if (sameDirectory(target, parse(target).root)) {
    throw new Error('不能直接使用磁盘根目录作为自动备份目录')
  }
  if (pathIsInside(dirname(app.getPath('exe')), target)) {
    throw new Error('自动备份目录不能位于 AutoLogin 安装目录内，以免升级时丢失')
  }
}

async function applyDataLocationChange(
  targetDirectory: string,
  mode: 'migrate' | 'load' | 'overwrite'
): Promise<DataLocationInfo> {
  const target = resolve(targetDirectory)
  assertDataLocationTarget(target)
  await closeLoginManagers()
  vault.lock()
  try {
    if (mode === 'load') {
      writeDataDirectory(dataLocationPointerDirectory, target)
    } else {
      migrateDataDirectory(dataLocationPointerDirectory, dataDirectory, target, {
        replaceExisting: mode === 'overwrite'
      })
    }
    writeDataDirectory(configDirectory, target)
    dataDirectory = target
    initializeBackupLocation()
    initializeDataStores()
    await ensureLoginManagersReady()
    sendVaultLockedState()
    return dataLocationInfo(true)
  } catch (error) {
    // A failed migration may still have committed the location pointer. Reload
    // from the pointer so the running app never keeps using a removed source.
    dataDirectory = readDataDirectory(
      dataLocationPointerDirectory,
      [configDirectory],
      defaultDataDirectory
    )
    initializeBackupLocation()
    initializeDataStores()
    await ensureLoginManagersReady()
    sendVaultLockedState()
    throw error
  }
}

async function restoreDefaultDataLocation(): Promise<DataLocationInfo> {
  const target = resolve(defaultDataDirectory)
  if (sameDirectory(target, dataDirectory)) {
    return dataLocationInfo()
  }

  await closeLoginManagers()
  vault.lock()
  try {
    migrateDataDirectory(dataLocationPointerDirectory, dataDirectory, target)
    writeDataDirectory(configDirectory, target)
    dataDirectory = target
    initializeBackupLocation()
    initializeDataStores()
    await ensureLoginManagersReady()
    sendVaultLockedState()
    return dataLocationInfo(true)
  } catch (error) {
    dataDirectory = readDataDirectory(
      dataLocationPointerDirectory,
      [configDirectory],
      defaultDataDirectory
    )
    initializeBackupLocation()
    initializeDataStores()
    await ensureLoginManagersReady()
    sendVaultLockedState()
    throw error
  }
}

function restoreDefaultBackupLocation(): BackupLocationInfo {
  const target = resolve(defaultBackupDirectory)
  writeBackupDirectory(
    dataLocationPointerDirectory,
    target,
    defaultBackupDirectory
  )
  if (dataLocationPointerDirectory !== configDirectory) {
    writeBackupDirectory(configDirectory, target, defaultBackupDirectory)
  }
  backupDirectory = target
  backupManager = new BackupManager(backupDirectory)
  return backupLocationInfo()
}

function initializeAutoUpdater(): void {
  if (updaterInitialized) return
  updaterInitialized = true
  autoUpdater.setFeedURL(GITHUB_UPDATE_FEED)
  autoUpdater.logger = {
    info(message) {
      appendUpdaterLog('info', message)
    },
    warn(message) {
      appendUpdaterLog('warning', message)
    },
    error(message) {
      appendUpdaterLog('error', message)
      if (String(message).includes('Cannot download differentially, fallback to full download')) {
        markDifferentialFallback()
      }
    }
  }
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.allowDowngrade = false

  autoUpdater.on('download-progress', (progress) => {
    const fallbackDetected =
      updateDifferentialFallbackDetected ||
      trackUpdateDownloadProgress(updateDownloadProgressTracker, {
        transferred: progress.transferred,
        total: progress.total
      })
    if (fallbackDetected) {
      updateDifferentialFallbackDetected = true
    }
    publishUpdateState({
      ...updateState,
      phase: 'downloading',
      message: fallbackDetected
        ? DIFFERENTIAL_FALLBACK_MESSAGE
        : '正在下载更新…',
      percent: progress.percent,
      bytesPerSecond: progress.bytesPerSecond,
      transferred: progress.transferred,
      total: progress.total,
      downloadMode: fallbackDetected ? 'full' : 'differential'
    })
  })
  autoUpdater.on('update-downloaded', (info) => {
    updateDownloadCancelled = false
    updateDownloadToken = null
    publishUpdateState({
      ...updateState,
      phase: 'downloaded',
      latestVersion: info.version,
      releaseNotes: updateState.releaseNotes ?? normalizeReleaseNotes(info.releaseNotes),
      message: '更新已下载，重启后即可安装',
      percent: 100
    })
  })
  autoUpdater.on('error', (error) => {
    if (updateDownloadCancelled || updateDownloadToken?.cancelled) return
    if (updateState.phase === 'idle' || updateState.phase === 'up-to-date') return
    publishUpdateState({
      ...updateState,
      phase: 'error',
      message: updateErrorMessage(error)
    })
  })
}

function appendUpdaterLog(
  level: 'info' | 'warning' | 'error',
  message: unknown
): void {
  appendAppLog(dataDirectory, {
    level,
    category: 'update',
    message: '应用更新器日志',
    details: sanitizeLogDetails(String(message))
  })
}

function markDifferentialFallback(): void {
  if (updateDifferentialFallbackDetected) return
  updateDifferentialFallbackDetected = true
  appendAppLog(dataDirectory, {
    level: 'warning',
    category: 'update',
    message: '增量更新失败，已降级为完整安装包下载'
  })
  if (updateState.phase === 'downloading') {
    publishUpdateState({
      ...updateState,
      downloadMode: 'full',
      message: DIFFERENTIAL_FALLBACK_MESSAGE
    })
  }
}

function configureUpdateFeed(source: 'cdn' | 'github'): void {
  if (source === 'cdn') {
    autoUpdater.setFeedURL({
      provider: 'generic',
      url: resolveUpdateCdnBaseUrl({
        environmentUrl: process.env.AUTOLOGIN_UPDATE_CDN_URL,
        configPath: join(process.resourcesPath, 'update-config.json')
      })
    })
    return
  }
  autoUpdater.setFeedURL(GITHUB_UPDATE_FEED)
}

async function selectPrimaryUpdateSource(): Promise<'cdn' | 'github'> {
  if (process.env.AUTOLOGIN_DISABLE_UPDATE_CDN === '1') {
    configureUpdateFeed('github')
    return 'github'
  }

  const cdnBaseUrl = resolveUpdateCdnBaseUrl({
    environmentUrl: process.env.AUTOLOGIN_UPDATE_CDN_URL,
    configPath: join(process.resourcesPath, 'update-config.json')
  })
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 6_000)
  timer.unref()
  try {
    const response = await net.fetch(new URL('latest.yml', cdnBaseUrl).toString(), {
      headers: {
        'Cache-Control': 'no-cache',
        'User-Agent': `AutoLogin/${app.getVersion()}`
      },
      signal: controller.signal
    })
    const contents = await response.text()
    if (response.ok && /(?:^|\n)version:\s*\S+/.test(contents)) {
      configureUpdateFeed('cdn')
      appendAppLog(dataDirectory, {
        level: 'info',
        category: 'update',
        message: '已使用 CDN 更新源',
        details: cdnBaseUrl
      })
      return 'cdn'
    }
    appendUpdaterLog(
      'warning',
      `CDN 更新源不可用：HTTP ${response.status} ${cdnBaseUrl}`
    )
  } catch (error) {
    appendUpdaterLog(
      'warning',
      `CDN 更新源连接失败：${error instanceof Error ? error.message : String(error)}`
    )
  } finally {
    clearTimeout(timer)
  }

  configureUpdateFeed('github')
  return 'github'
}

function scheduleStartupUpdateCheck(): void {
  if (startupUpdateCheckStarted || !app.isPackaged) return
  startupUpdateCheckStarted = true
  const timer = setTimeout(() => {
    void checkForUpdates(false)
  }, 2_500)
  timer.unref()
}

async function checkForUpdates(interactive = true): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion()
  if (!app.isPackaged) {
    const message = '自动更新仅在安装版中启用'
    publishUpdateState({
      phase: interactive ? 'error' : 'idle',
      currentVersion,
      interactive,
      message: interactive ? message : undefined
    })
    return { status: 'unavailable', currentVersion, message }
  }

  if (updateState.phase === 'downloading' || updateState.phase === 'downloaded') {
    return {
      status: 'available',
      currentVersion,
      latestVersion: updateState.latestVersion,
      releaseUrl: updateState.releaseUrl,
      message:
        updateState.phase === 'downloading' ? '更新正在下载' : '更新已下载，等待重启安装'
    }
  }

  updateDownloadCancelled = false
  publishUpdateState({
    phase: 'checking',
    currentVersion,
    interactive,
    message: '正在检查更新…'
  })

  const primarySource = await selectPrimaryUpdateSource()
  const sources: Array<'cdn' | 'github'> =
    primarySource === 'cdn' ? ['cdn', 'github'] : ['github']

  try {
    let lastError: unknown
    for (const source of sources) {
      try {
        configureUpdateFeed(source)
        return await checkForUpdatesWithActiveFeed(
          currentVersion,
          interactive
        )
      } catch (error) {
        lastError = error
        if (source === 'cdn') {
          appendUpdaterLog(
            'warning',
            `CDN 更新检查失败，切换到 GitHub：${
              error instanceof Error ? error.message : String(error)
            }`
          )
          publishUpdateState({
            phase: 'checking',
            currentVersion,
            interactive,
            message: 'CDN 更新源不可用，正在切换备用源…'
          })
        }
      }
    }
    throw lastError
  } catch (error) {
    const message = updateErrorMessage(error)
    publishUpdateState({
      phase: interactive ? 'error' : 'idle',
      currentVersion,
      interactive,
      message: interactive ? message : undefined
    })
    return { status: 'unavailable', currentVersion, message }
  }
}

async function checkForUpdatesWithActiveFeed(
  currentVersion: string,
  interactive: boolean
): Promise<UpdateCheckResult> {
  const result = await autoUpdater.checkForUpdates()
  const info = result?.updateInfo
  if (!info?.version) {
    const message = '当前没有可用的发布版本'
    publishUpdateState({
      phase: 'up-to-date',
      currentVersion,
      interactive,
      message
    })
    return { status: 'up-to-date', currentVersion, message }
  }

  const latestVersion = info.version.replace(/^v/i, '').trim()
  if (!parseVersion(latestVersion)) {
    throw new Error('更新版本号无效')
  }

  const metadata = await fetchReleaseMetadata(latestVersion, info.releaseNotes)
  if (compareVersions(latestVersion, currentVersion) > 0) {
    const nextState: AppUpdateState = {
      phase: 'available',
      currentVersion,
      latestVersion,
      releaseName: metadata.name ?? `AutoLogin v${latestVersion}`,
      releaseDate: metadata.date,
      releaseNotes: metadata.notes,
      releaseUrl:
        metadata.url ??
        `${REPOSITORY_URL}/releases/tag/v${encodeURIComponent(latestVersion)}`,
      interactive,
      message: `发现新版本 v${latestVersion}`
    }
    publishUpdateState(nextState)
    return {
      status: 'available',
      currentVersion,
      latestVersion,
      releaseUrl: nextState.releaseUrl,
      message: nextState.message ?? ''
    }
  }

  const message = '当前已是最新版本'
  publishUpdateState({
    phase: 'up-to-date',
    currentVersion,
    latestVersion,
    releaseName: metadata.name,
    releaseDate: metadata.date,
    releaseUrl: metadata.url ?? RELEASES_URL,
    interactive,
    message
  })
  return {
    status: 'up-to-date',
    currentVersion,
    latestVersion,
    releaseUrl: metadata.url ?? RELEASES_URL,
    message
  }
}

async function downloadUpdate(): Promise<AppUpdateState> {
  if (!app.isPackaged) {
    throw new Error('自动更新仅在安装版中启用')
  }
  if (updateState.phase === 'downloaded') {
    return getUpdateState()
  }
  if (updateState.phase !== 'available' && updateState.phase !== 'error') {
    throw new Error('当前没有可下载的更新')
  }

  publishUpdateState({
    ...updateState,
    phase: 'downloading',
    interactive: true,
    percent: 0,
    message: '正在下载更新…',
    downloadMode: undefined
  })
  updateDownloadCancelled = false
  updateDifferentialFallbackDetected = false
  updateDownloadProgressTracker = createUpdateDownloadProgressTracker()
  const token = new CancellationToken()
  updateDownloadToken = token
  try {
    await autoUpdater.downloadUpdate(token)
  } catch (error) {
    if (token.cancelled) {
      if (updateDownloadToken === token) {
        publishUpdateState({
          ...getUpdateState(),
          phase: 'available',
          percent: 0,
          bytesPerSecond: undefined,
          transferred: undefined,
          total: undefined,
          message: '更新下载已取消',
          downloadMode: undefined
        })
      }
      return getUpdateState()
    }
    const current = getUpdateState()
    publishUpdateState({
      ...current,
      phase: 'error',
      message: updateErrorMessage(error)
    })
    throw error
  } finally {
    if (updateDownloadToken === token) {
      updateDownloadToken = null
    }
  }
  const current = getUpdateState()
  if (current.phase !== 'downloaded') {
    publishUpdateState({
      ...current,
      phase: 'downloaded',
      percent: 100,
      message: '更新已下载，重启后即可安装'
    })
  }
  return getUpdateState()
}

async function cancelUpdate(): Promise<AppUpdateState> {
  if (updateState.phase !== 'downloading' || !updateDownloadToken) {
    return getUpdateState()
  }
  updateDownloadCancelled = true
  updateDownloadToken.cancel()
  publishUpdateState({
    ...getUpdateState(),
    phase: 'available',
    percent: 0,
    bytesPerSecond: undefined,
    transferred: undefined,
    total: undefined,
    message: '更新下载已取消',
    downloadMode: undefined
  })
  return getUpdateState()
}

async function installUpdate(): Promise<void> {
  if (!app.isPackaged) {
    throw new Error('自动更新仅在安装版中启用')
  }
  if (updateState.phase !== 'downloaded') {
    throw new Error('更新尚未下载完成')
  }
  await closeLoginManagers()
  vault?.lock()
  await autoUpdater.quitAndInstall(false, true)
}

function getUpdateState(): AppUpdateState {
  return { ...updateState }
}

function publishUpdateState(next: AppUpdateState): void {
  updateState = next
  sendToRenderer('app:update-state', getUpdateState())
}

async function fetchReleaseMetadata(
  version: string,
  fallbackNotes: unknown
): Promise<{ name?: string; date?: string; notes?: string; url?: string }> {
  const fallback = {
    notes: normalizeReleaseNotes(fallbackNotes),
    url: `${REPOSITORY_URL}/releases/tag/v${encodeURIComponent(version)}`
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8_000)
  timer.unref()
  try {
    const response = await net.fetch(
      `https://api.github.com/repos/${UPDATE_OWNER}/${UPDATE_REPO}/releases/tags/v${encodeURIComponent(version)}`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `AutoLogin/${app.getVersion()}`
        },
        signal: controller.signal
      }
    )
    if (!response.ok) return fallback
    const payload: unknown = await response.json()
    if (!payload || typeof payload !== 'object') return fallback
    const record = payload as Record<string, unknown>
    const body = typeof record.body === 'string' ? record.body.trim() : ''
    return {
      name: typeof record.name === 'string' ? record.name : undefined,
      date:
        typeof record.published_at === 'string'
          ? record.published_at
          : typeof record.created_at === 'string'
            ? record.created_at
            : undefined,
      notes: body || fallback.notes,
      url:
        typeof record.html_url === 'string' && isHttpUrl(record.html_url)
          ? record.html_url
          : fallback.url
    }
  } catch {
    return fallback
  } finally {
    clearTimeout(timer)
  }
}

function normalizeReleaseNotes(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const notes = value.trim()
    return notes || undefined
  }
  if (!Array.isArray(value)) return undefined
  const notes = value
    .map((entry) => {
      if (!entry || typeof entry !== 'object') return ''
      const record = entry as Record<string, unknown>
      const version = typeof record.version === 'string' ? `## v${record.version}` : ''
      const note = typeof record.note === 'string' ? record.note.trim() : ''
      return [version, note].filter(Boolean).join('\n\n')
    })
    .filter(Boolean)
    .join('\n\n')
  return notes || undefined
}

function updateErrorMessage(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error)
  return detail.trim() ? `更新失败：${detail}` : '更新失败，请稍后重试'
}

interface ParsedVersion {
  numbers: [number, number, number]
  prerelease: string[]
}

function parseVersion(value: string): ParsedVersion | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(value.trim())
  if (!match) {
    return null
  }
  return {
    numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
    prerelease: match[4] ? match[4].split('.') : []
  }
}

function compareVersions(left: string, right: string): number {
  const parsedLeft = parseVersion(left)
  const parsedRight = parseVersion(right)
  if (!parsedLeft || !parsedRight) {
    return 0
  }
  for (let index = 0; index < 3; index += 1) {
    const difference = parsedLeft.numbers[index]! - parsedRight.numbers[index]!
    if (difference !== 0) {
      return difference
    }
  }
  if (parsedLeft.prerelease.length === 0 && parsedRight.prerelease.length > 0) {
    return 1
  }
  if (parsedRight.prerelease.length === 0 && parsedLeft.prerelease.length > 0) {
    return -1
  }
  const count = Math.max(parsedLeft.prerelease.length, parsedRight.prerelease.length)
  for (let index = 0; index < count; index += 1) {
    const leftPart = parsedLeft.prerelease[index]
    const rightPart = parsedRight.prerelease[index]
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1
    if (leftPart === rightPart) continue
    const leftNumber = /^\d+$/.test(leftPart) ? Number(leftPart) : null
    const rightNumber = /^\d+$/.test(rightPart) ? Number(rightPart) : null
    if (leftNumber !== null && rightNumber !== null) {
      return leftNumber - rightNumber
    }
    if (leftNumber !== null) return -1
    if (rightNumber !== null) return 1
    return leftPart.localeCompare(rightPart)
  }
  return 0
}

function sameDirectory(left: string, right: string): boolean {
  return resolve(left).toLowerCase() === resolve(right).toLowerCase()
}

async function closeRecordingManager(): Promise<void> {
  const current = loginManager
  loginManager = null
  await current?.close()
}

function isManagedAccountId(value: string): boolean {
  return /^[a-zA-Z0-9_-]{1,128}$/.test(value)
}

function sendToRenderer(channel: string, payload?: unknown): void {
  if (mainWindow) {
    mainWindow.webContents.send(channel, payload)
  }
}

function applyInterfaceScale(interfaceScale: number): void {
  if (!mainWindow) {
    return
  }
  mainWindow.webContents.setZoomFactor(interfaceScaleToZoom(interfaceScale))
}

function requireId(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length === 0 ||
    value.length > 128 ||
    !/^[a-zA-Z0-9_-]+$/.test(value)
  ) {
    throw new Error('无效的标识')
  }
  return value
}

function requireOptionalTabId(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  return requireId(value)
}

function safeLogValue(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return '（空）'
  if (trimmed.includes('@')) {
    const [name, domain] = trimmed.split('@', 2)
    return `${(name ?? '').slice(0, 2)}***@${domain ?? ''}`
  }
  return trimmed.length <= 2 ? '***' : `${trimmed.slice(0, 1)}***${trimmed.slice(-1)}`
}

function firstIssue(error: { issues: Array<{ message: string }> }): string {
  return error.issues[0]?.message ?? '输入内容无效'
}

function normalizeUrl(value: string): string {
  const url = new URL(value.trim())
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('只支持 http 或 https 地址')
  }
  return url.toString()
}

function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}

function normalizeSiteName(value: string): string {
  return value.trim().toLocaleLowerCase()
}

const SITE_ICON_MAX_BYTES = 512 * 1024
const PAGE_ICON_SCAN_MAX_BYTES = 1024 * 1024

async function fetchSiteIcon(
  pageUrl: string,
  externalSignal?: AbortSignal
): Promise<string> {
  const startUrl = new URL(normalizeUrl(pageUrl))
  const controller = new AbortController()
  const abortFromExternal = (): void => controller.abort()
  if (externalSignal?.aborted) {
    controller.abort()
  } else {
    externalSignal?.addEventListener('abort', abortFromExternal, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), 10_000)
  timer.unref()
  const candidates = new Set<string>()
  try {
    let pageBaseUrl = startUrl.toString()
    try {
      const pageResponse = await net.fetch(startUrl.toString(), {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': `AutoLogin/${app.getVersion()}`
        },
        signal: controller.signal
      })
      if (pageResponse.url && isHttpUrl(pageResponse.url)) {
        pageBaseUrl = pageResponse.url
      }
      const contentType = pageResponse.headers.get('content-type') ?? ''
      const contentLength = Number(pageResponse.headers.get('content-length') ?? 0)
      if (
        pageResponse.ok &&
        contentType.toLowerCase().includes('html') &&
        (!Number.isFinite(contentLength) || contentLength <= PAGE_ICON_SCAN_MAX_BYTES)
      ) {
        const htmlBuffer = await readLimitedResponse(pageResponse.body, PAGE_ICON_SCAN_MAX_BYTES)
        if (htmlBuffer.byteLength <= PAGE_ICON_SCAN_MAX_BYTES) {
          const html = new TextDecoder().decode(htmlBuffer)
          for (const iconUrl of extractDeclaredIconUrls(html, pageBaseUrl)) {
            candidates.add(iconUrl)
          }
        }
      } else {
        await pageResponse.body?.cancel().catch(() => undefined)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
    }

    candidates.add(new URL('/favicon.ico', pageBaseUrl).toString())
    candidates.add(new URL('/apple-touch-icon.png', pageBaseUrl).toString())

    for (const candidate of [...candidates].slice(0, 6)) {
      if (!isHttpUrl(candidate)) continue
      try {
        const response = await net.fetch(candidate, {
          headers: {
            Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*,*/*;q=0.8',
            'User-Agent': `AutoLogin/${app.getVersion()}`
          },
          signal: controller.signal
        })
        if (!response.ok) continue
        const contentLength = Number(response.headers.get('content-length') ?? 0)
        if (Number.isFinite(contentLength) && contentLength > SITE_ICON_MAX_BYTES) {
          await response.body?.cancel().catch(() => undefined)
          continue
        }
        const mime = resolveIconMime(
          response.headers.get('content-type'),
          response.url || candidate
        )
        if (!mime) {
          await response.body?.cancel().catch(() => undefined)
          continue
        }
        const iconBuffer = await readLimitedResponse(response.body, SITE_ICON_MAX_BYTES)
        if (iconBuffer.byteLength === 0 || iconBuffer.byteLength > SITE_ICON_MAX_BYTES) {
          continue
        }
        return `data:${mime};base64,${iconBuffer.toString('base64')}`
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
      }
    }
  } catch (error) {
    if (externalSignal?.aborted) {
      throw new Error('已中断获取网站图标')
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('获取站点图标超时，请稍后重试或上传本地图片')
    }
    throw new Error('无法从该站点获取图标，请上传本地图片')
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', abortFromExternal)
  }
  throw new Error('该站点没有可用的图标，请上传本地图片')
}

function extractDeclaredIconUrls(html: string, baseUrl: string): string[] {
  const results: string[] = []
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = readHtmlAttribute(tag, 'rel')?.trim().toLowerCase() ?? ''
    if (!/(?:^|\s)(?:icon|apple-touch-icon(?:-precomposed)?)(?:\s|$)/i.test(rel)) {
      continue
    }
    const href = readHtmlAttribute(tag, 'href')
      ?.replaceAll('&amp;', '&')
      .replaceAll('&quot;', '"')
      .trim()
    if (!href) continue
    try {
      const resolved = new URL(href, baseUrl).toString()
      if (isHttpUrl(resolved) && !results.includes(resolved)) results.push(resolved)
    } catch {
      // Ignore malformed icon links and continue with favicon fallbacks.
    }
  }
  return results
}

function readHtmlAttribute(tag: string, name: string): string | null {
  const match = tag.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))`, 'i')
  )
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null
}

function resolveIconMime(contentType: string | null, url: string): string | null {
  const normalized = contentType?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (normalized.startsWith('image/')) return normalized
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    if (pathname.endsWith('.svg')) return 'image/svg+xml'
    if (pathname.endsWith('.png')) return 'image/png'
    if (pathname.endsWith('.webp')) return 'image/webp'
    if (pathname.endsWith('.gif')) return 'image/gif'
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return 'image/jpeg'
    if (pathname.endsWith('.ico')) return 'image/x-icon'
  } catch {
    return null
  }
  return null
}

async function applySystemProxy(proxy: ProxySettings): Promise<void> {
  invalidateSystemProxyCache()
  if (proxy.mode === 'system') {
    await session.defaultSession.setProxy({ mode: 'system' })
  } else if (proxy.enabled && proxy.host.trim()) {
    await session.defaultSession.setProxy({
      mode: 'fixed_servers',
      proxyRules: `${proxy.protocol}://${proxy.host.trim()}:${proxy.port}`,
      proxyBypassRules: proxy.bypassList
    })
  } else {
    await session.defaultSession.setProxy({ mode: 'direct' })
  }
  await session.defaultSession.closeAllConnections()
}

/**
 * 把证书信任表同步给 Rust 侧的证书错误处理器。旧版本地服务不认识这个通道时
 * 保持默认的严格校验，不能因为同步失败而影响解锁或设置保存。
 */
async function syncTrustedCertificateSpki(settings: AppSettings): Promise<void> {
  try {
    await requestNative('set-trusted-spki', { list: settings.trustedCertificateSpki })
  } catch {
    // 未升级的本地服务没有该通道，证书校验保持严格即可。
  }
}

/**
 * 把本进程亲自使用过、或用户亲自选择过的目录登记给原生打开守卫（Rust 侧缓存）。
 * 旧版本地服务不认识这个通道时忽略：守卫会退回只认内置的数据目录/下载/桌面/文档。
 */
async function registerOpenRoots(paths: Array<string | null | undefined>): Promise<void> {
  for (const path of new Set(paths.filter((entry): entry is string => Boolean(entry?.trim())))) {
    try {
      await requestNative('register-open-root', { path })
    } catch {
      // 未升级的本地服务没有该通道。
    }
  }
}

/** 解锁或目录设置变化后，把当前真实使用的目录登记为可打开根目录。 */
async function syncOpenRoots(settings: AppSettings): Promise<void> {
  const directories = [
    dataDirectory,
    backupDirectory,
    resolveRecordingDraftDirectory(dataDirectory, settings.recordingDraftDirectory),
    bookmarksDirectory()
  ]
  for (const directory of directories) {
    try {
      mkdirSync(directory, { recursive: true })
    } catch {
      // 目录不可写时登记会失败，打开守卫自然会拒绝。
    }
  }
  const privacyFile = findPrivacyFile()
  await registerOpenRoots([...directories, privacyFile ? dirname(privacyFile) : null])
  // 内置浏览器的 profile 由 Rust 侧在登记的根目录下按 tabId 拼接，禁止渲染层直接给路径。
  try {
    await requestNative('register-profile-root', { path: dataDirectory })
  } catch {
    // 未升级的本地服务没有该通道：内置浏览器会退回应用数据目录。
  }
}

async function testProxy(settings: ProxySettings): Promise<ProxyTestResult> {
  if (settings.mode === 'system') {
    const testSession = session.fromPartition(`autologin-proxy-test-${randomUUID()}`)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8_000)
    const startedAt = Date.now()
    try {
      await testSession.setProxy({ mode: 'system' })
      const response = await testSession.fetch(settings.testUrl, {
        headers: {
          Accept: 'text/plain',
          'User-Agent': `AutoLogin/${app.getVersion()}`
        },
        signal: controller.signal
      })
      const latencyMs = Date.now() - startedAt
      if (!response.ok) {
        return {
          ok: false,
          latencyMs,
          message: `已使用系统代理，但测试请求返回 HTTP ${response.status}`
        }
      }
      return {
        ok: true,
        latencyMs,
        message: `系统代理连接正常，延迟 ${latencyMs} ms`
      }
    } catch (error) {
      const message =
        error instanceof Error && error.name === 'AbortError'
          ? '系统代理连接超时'
          : error instanceof Error
            ? `系统代理连接失败：${error.message}`
            : '系统代理连接失败'
      return { ok: false, message }
    } finally {
      clearTimeout(timer)
      await testSession.closeAllConnections().catch(() => undefined)
    }
  }
  if (!settings.enabled) {
    return { ok: false, message: '请先启用代理配置' }
  }
  if (!settings.host.trim()) {
    return { ok: false, message: '请输入代理服务器地址' }
  }

  const testSession = session.fromPartition(`autologin-proxy-test-${randomUUID()}`)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 8_000)
  const startedAt = Date.now()
  try {
    await testSession.setProxy({
      mode: 'fixed_servers',
      proxyRules: `${settings.protocol}://${settings.host.trim()}:${settings.port}`,
      proxyBypassRules: settings.bypassList
    })
    const response = await testSession.fetch(settings.testUrl, {
      headers: {
        Accept: 'text/plain',
        'User-Agent': `AutoLogin/${app.getVersion()}`
      },
      signal: controller.signal
    })
    const latencyMs = Date.now() - startedAt
    if (!response.ok) {
      return {
        ok: false,
        latencyMs,
        message: `代理已连接，但测试请求返回 HTTP ${response.status}`
      }
    }
    return {
      ok: true,
      latencyMs,
      message: `代理连接正常，延迟 ${latencyMs} ms`
    }
  } catch (error) {
    const message =
      error instanceof Error && error.name === 'AbortError'
        ? '代理连接超时'
        : error instanceof Error
          ? `代理连接失败：${error.message}`
          : '代理连接失败'
    return { ok: false, message }
  } finally {
    clearTimeout(timer)
    await testSession.closeAllConnections().catch(() => undefined)
  }
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function safeLogUrl(value: string): string {
  try {
    const url = new URL(value)
    return `${url.origin}${url.pathname}`
  } catch {
    return '无效地址'
  }
}

function sanitizeLogDetails(value: string): string {
  return value.replace(/https?:\/\/[^\s]+/gi, (url) => safeLogUrl(url))
}
