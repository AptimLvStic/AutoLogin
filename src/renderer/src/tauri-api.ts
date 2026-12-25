import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type {
  AccountBatchIconFetchProgress,
  AccountLoginStatus,
  WindowsHelloStatus,
  AccountCreateInput,
  AccountUpdateInput,
  AppSettingsPatch,
  AutologinApi,
  EmbeddedBrowserNewWindowEvent,
  EmbeddedBrowserTab,
  LoginBatchState,
  LoginStartInput,
  LoginViewState,
  SiteInput,
  TrialProgress,
  TrialReport
} from '@shared/types'
import { frontendTimeoutMs } from '@shared/timeouts'

interface BackendEventEnvelope {
  channel: string
  payload: unknown
}

const CALL_LABELS: Record<string, string> = {
  'vault:create': '创建保险库',
  'vault:tab-unlock': '解锁数据库',
  'vault:tab-lock': '锁定数据库',
  'vault:tab-password': '更新数据库密码',
  'sites:save': '保存站点信息',
  'sites:delete': '删除站点',
  'accounts:create': '创建账号',
  'accounts:update': '保存账号修改',
  'accounts:update-recipe': '保存录制步骤',
  'identities:create': '创建统一账号',
  'identities:update': '保存统一账号',
  'identities:remove': '删除统一账号',
  'identities:import': '导入统一账号',
  'identities:apply': '改为引用统一账号',
  'identities:verify': '打开平台验证',
  'identities:verify-confirm': '记录验证结果',
  'identities:verify-cancel': '取消平台验证',
  'login:start': '打开登录站点',
  'login:start-batch': '批量登录',
  'login:retry-accounts': '批量重试登录',
  'login:cancel-batch': '停止批量登录',
  'login:finish-recording': '保存录制流程',
  'login:recording-save-status': '核对录制保存状态',
  'login:cancel-recording': '停止录制',
  'login:clear-session': '清除网站会话',
  'login:close': '关闭登录页面',
  'login:clear-manual-hold': '恢复账号自动登录',
  'login:dismiss-account-status': '移除登录状态记录',
  'login:dismiss-finished-statuses': '清理登录状态记录',
  'browser:current-page': '读取浏览器地址',
  'browser:open-url': '打开站点',
  'settings:update': '保存设置',
  'network:test-proxy': '测试网络连接',
  'app:choose-data-location': '选择数据保存位置',
  'app:choose-recording-draft-directory': '选择录制副本保存位置',
  'app:choose-browser-executable': '选择登录浏览器',
  'app:get-default-browser': '读取默认浏览器',
  'app:get-backup-location': '读取自动备份位置',
  'app:choose-backup-location': '选择自动备份保存位置',
  'app:restore-default-backup-location': '恢复默认自动备份位置',
  'app:open-backup-location': '打开自动备份目录',
  'app:resolve-data-location-conflict': '处理数据位置冲突',
  'app:restore-default-data-location': '恢复默认数据位置',
  'app:open-data-location': '打开数据目录',
  'app:reset-browser-profile': '重置浏览器配置',
  'app:open-recording-draft-directory': '打开录制副本目录',
  'app:clear-all-data': '清除本地数据',
  'app:restart': '重新启动应用',
  'data:export-vault': '导出数据',
  'data:export-csv-template': '下载 CSV 模板',
  'data:import-csv': '导入 CSV',
  'data:import-database': '导入数据库',
  'data:import-kdbx': '导入 KDBX 数据库',
  'data:import-autologin': '导入配置',
  'data:import-bookmarks': '导入书签',
  'data:commit-import': '确认导入',
  'data:cancel-import-preview': '取消导入预览',
  'data:restore-backup': '恢复备份'
}

class CallTimeoutError extends Error {}

function operationLabel(channel: string): string {
  return CALL_LABELS[channel] ?? '操作'
}

function formatElapsed(milliseconds: number): string {
  return `${Math.max(0, milliseconds / 1000).toFixed(1)} 秒`
}

function withCallDeadline<T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new CallTimeoutError(message)),
      milliseconds
    )
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (reason: unknown) => {
        window.clearTimeout(timer)
        reject(reason)
      }
    )
  })
}

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const startedAt = Date.now()
  const label = operationLabel(channel)
  const timeout = frontendTimeoutMs(channel)
  try {
    const normalizedArgs = [...args]
    while (
      normalizedArgs.length > 0 &&
      normalizedArgs[normalizedArgs.length - 1] === undefined
    ) {
      normalizedArgs.pop()
    }
    return await withCallDeadline(
      invoke<T>('backend_call', { channel, args: normalizedArgs }),
      timeout,
      `${label}未完成（已等待 ${formatElapsed(timeout)}）`
    )
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const normalized = message.replace(/^Error:\s*/i, '') || '操作失败'
    const elapsed = Date.now() - startedAt
    if (error instanceof CallTimeoutError) {
      if (channel === 'login:clear-session') {
        throw new Error(
          `${normalized}。已停止等待，请关闭对应浏览器窗口后重试`
        )
      }
      throw new Error(
        `${normalized}。操作可能仍在后台执行，请稍候再查看结果`
      )
    }
    throw new Error(
      label === '操作'
        ? normalized
        : `${label}失败（耗时 ${formatElapsed(elapsed)}）：${normalized}`
    )
  }
}

type BackendEventCallback = (payload: unknown) => void

const backendEventSubscribers = new Map<string, Set<BackendEventCallback>>()
let backendEventListener: UnlistenFn | null = null
let backendEventListenerPending = false

function ensureBackendEventListener(): void {
  if (backendEventListener || backendEventListenerPending) return
  backendEventListenerPending = true
  void listen<BackendEventEnvelope>('autologin://backend-event', (event) => {
    const listeners = backendEventSubscribers.get(event.payload.channel)
    if (!listeners) return
    for (const listener of [...listeners]) {
      listener(event.payload.payload)
    }
  }).then((dispose) => {
    backendEventListenerPending = false
    if (backendEventSubscribers.size === 0) {
      dispose()
    } else {
      backendEventListener = dispose
    }
  })
}

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  let listeners = backendEventSubscribers.get(channel)
  if (!listeners) {
    listeners = new Set<BackendEventCallback>()
    backendEventSubscribers.set(channel, listeners)
  }
  const listener = callback as BackendEventCallback
  listeners.add(listener)
  ensureBackendEventListener()
  let active = true
  return () => {
    if (!active) return
    active = false
    const current = backendEventSubscribers.get(channel)
    current?.delete(listener)
    if (current && current.size === 0) {
      backendEventSubscribers.delete(channel)
    }
    if (backendEventSubscribers.size === 0) {
      backendEventListener?.()
      backendEventListener = null
    }
  }
}

const api: AutologinApi = {
  smsRelay: {
    state: () => call('sms-relay:state'),
    readCode: (id) => call('sms-relay:read-code', id),
    pair: () => call('sms-relay:pair'),
    readPairingKey: () => call('sms-relay:read-pairing-key'),
    retry: () => call('sms-relay:retry'),
    disable: () => call('sms-relay:disable'),
    copy: (id) => call('sms-relay:copy', id),
    onChanged: (callback) => subscribe('sms-relay:changed', callback)
  },
  vault: {
    status: () => call('vault:status'),
    create: () => call('vault:create'),
    lock: () => call('vault:lock'),
    unlockTab: (input) => call('vault:tab-unlock', input),
    lockTab: (tabId) => call('vault:tab-lock', tabId),
    helloStatus: () => call<WindowsHelloStatus>('vault:hello-status'),
    setHelloGate: (input) => call('vault:hello-gate', input),
    changeTabPassword: (input) => call('vault:tab-password', input),
    tabCrypto: (tabId) => call('vault:tab-crypto', tabId),
    changeTabCrypto: (input) => call('vault:tab-crypto-change', input)
  },
  sites: {
    list: (tabId) => call('sites:list', tabId),
    save: (input: SiteInput) => call('sites:save', input),
    delete: (siteId) => call('sites:delete', siteId),
    fetchIcon: (url) => call('sites:fetch-icon', { url })
  },
  tabs: {
    list: () => call('tabs:list'),
    info: () => call('tabs:info'),
    create: (input) => call('tabs:create', input),
    update: (tabId, input) => call('tabs:update', tabId, input),
    fileStatus: (tabId) => call('tabs:file-status', tabId),
    delete: (tabId) => call('tabs:delete', tabId),
    purge: (tabId, options) =>
      call('tabs:purge', tabId, options?.backup ? { backup: true } : undefined),
    purgeInfo: (tabId) => call('tabs:purge-info', tabId),
    reopen: (tabId) => call('tabs:reopen', tabId),
    reveal: async (tabId) => {
      const path = await call<string>('tabs:reveal-path', tabId)
      try {
        await invoke('open_path', { path })
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(message || '无法打开数据库所在文件夹')
      }
    }
  },
  groups: {
    list: (tabId) => call('groups:list', tabId),
    create: (input) => call('groups:create', input),
    move: (input) => call('groups:move', input),
    listFavorites: () => call('groups:list-favorites'),
    setFavorite: (groupName, favorite) =>
      call('groups:set-favorite', { groupName, favorite }),
    rename: (fromName, toName, tabId) =>
      call('groups:rename', { fromName, toName, tabId }),
    delete: (groupName, tabId) => call('groups:delete', { groupName, tabId })
  },
  accounts: {
    list: () => call('accounts:list'),
    create: (input: AccountCreateInput) => call('accounts:create', input),
    update: (accountId, patch: AccountUpdateInput) =>
      call('accounts:update', accountId, patch),
    setStrategyBatch: (input) => call('accounts:set-strategy-batch', input),
    setIconBatch: (input) => call('accounts:set-icon-batch', input),
    fetchIconsBatch: (accountIds) => call('accounts:fetch-icons-batch', accountIds),
    cancelIconFetchBatch: () => call('accounts:cancel-icon-fetch-batch'),
    duplicate: (accountIds) => call('accounts:duplicate', accountIds),
    delete: (accountId) => call('accounts:delete', accountId),
    deleteMany: (accountIds) => call('accounts:delete-many', accountIds),
    listDeleted: (tabId) => call('accounts:list-deleted', tabId),
    restore: (accountId) => call('accounts:restore', accountId),
    restoreMany: (accountIds) => call('accounts:restore-many', accountIds),
    purge: (accountId) => call('accounts:purge', accountId),
    purgeMany: (accountIds) => call('accounts:purge-many', accountIds),
    moveToGroup: (input) => call('accounts:move-to-group', input),
    reorder: (input) => call('accounts:reorder', input),
    reveal: (accountId) => call('accounts:reveal', accountId),
    revealOtp: (accountId) => call('accounts:otp-secret', accountId),
    listCredentialHistory: (accountId) =>
      call('accounts:list-credential-history', accountId),
    revealCredentialHistory: (accountId, historyId) =>
      call('accounts:reveal-credential-history', accountId, historyId),
    restoreCredentialHistory: (accountId, historyId) =>
      call('accounts:restore-credential-history', accountId, historyId),
    deleteCredentialHistory: (accountId, historyId) =>
      call('accounts:delete-credential-history', accountId, historyId),
    clearCredentialHistory: (accountId) =>
      call('accounts:clear-credential-history', accountId),
    copyUsername: (accountId) => call('accounts:copy-username', accountId),
    getOtp: (accountId) => call('accounts:otp', accountId),
    previewOtp: (secret, config) => call('accounts:otp-preview', { secret, config }),
    copy: (accountId) => call('accounts:copy', accountId),
    copyUrl: (accountId) => call('accounts:copy-url', accountId),
    setActiveRecipe: (accountId, recipeId) =>
      call('accounts:set-active-recipe', accountId, recipeId),
    deleteRecipe: (accountId, recipeId) =>
      call('accounts:delete-recipe', accountId, recipeId),
    updateRecipe: (input) => call('accounts:update-recipe', input)
  },
  identities: {
    list: (tabId) => call('identities:list', tabId),
    candidates: (tabId) => call('identities:candidates', tabId),
    reveal: (identityId) => call('identities:reveal', identityId),
    revealOtp: (identityId) => call('identities:otp-secret', identityId),
    getOtp: (identityId) => call('identities:otp', identityId),
    create: (input) => call('identities:create', input),
    update: (identityId, patch) => call('identities:update', identityId, patch),
    remove: (identityId, mode) => call('identities:remove', identityId, { mode }),
    importFrom: (input) => call('identities:import', input),
    applyToAccounts: (input) => call('identities:apply', input),
    verify: (identityId) => call('identities:verify', identityId),
    verifyState: () => call('identities:verify-state'),
    confirmVerify: () => call('identities:verify-confirm'),
    cancelVerify: () => call('identities:verify-cancel')
  },
  login: {
    start: (input: LoginStartInput) => call('login:start', input),
    startBatch: (accountIds) => call('login:start-batch', accountIds),
    cancelBatch: () => call('login:cancel-batch'),
    getBatchState: () => call('login:get-batch-state'),
    focusBatchAccount: (accountId) => call('login:focus-batch-account', accountId),
    confirmManualComplete: (accountId) => call('login:confirm-manual-complete', accountId),
    close: () => call('login:close'),
    retry: () => call('login:retry'),
    trustCurrentOrigin: () => call('login:trust-origin'),
    focusBrowser: () => call('login:focus-browser'),
    finishRecording: (name) => call('login:finish-recording', { name }),
    recordingSaveStatus: () => call('login:recording-save-status'),
    cancelRecording: () => call('login:cancel-recording'),
    undoRecordingStep: () => call('login:undo-recording-step'),
    pauseRecording: () => call('login:pause-recording'),
    resumeRecording: () => call('login:resume-recording'),
    testSelector: (input) => call('login:test-selector', input),
    clearSession: (accountId) => call('login:clear-session', accountId),
    getState: () => call('login:get-state'),
    setEmbeddedBounds: (bounds) => call('login:set-embedded-bounds', bounds),
    setEmbeddedActive: (accountId) => call('login:set-embedded-active', accountId),
    closeEmbeddedTabs: () => call('login:close-embedded-tabs'),
    getAccountStatuses: () => call('login:get-account-statuses'),
    retryAccount: (accountId) => call('login:retry-account', accountId),
    retryAccounts: (accountIds) => call('login:retry-accounts', accountIds),
    clearManualHold: (accountId) => call('login:clear-manual-hold', accountId),
    dismissAccountStatus: (accountId) => call('login:dismiss-account-status', accountId),
    dismissFinishedAccountStatuses: () => call('login:dismiss-finished-statuses'),
    trialStart: (options): Promise<TrialReport> =>
      call('login:trial-start', options ?? {}),
    trialContinue: (): Promise<TrialReport> => call('login:trial-continue'),
    trialCancel: (startedAt) => call('login:trial-cancel', { startedAt })
  },
  browser: {
    currentPage: () => call('browser:current-page'),
    listTabs: () => call('browser:list-tabs'),
    openUrl: (url) => call('browser:open-url', url),
    activate: (label) => call('browser:activate', label),
    close: (label) => call('browser:close', label),
    navigate: (label, url) => call('browser:navigate', { label, url }),
    back: (label) => call('browser:back', label),
    reload: (label) => call('browser:reload', label),
    setBounds: (label, bounds) => call('browser:set-bounds', { label, bounds }),
    hideAll: () => call('browser:hide-all')
  },
  settings: {
    get: () => call('settings:get'),
    update: (settings: AppSettingsPatch) => call('settings:update', settings)
  },
  app: {
    getVersion: () => call('app:get-version'),
    getAbout: () => call('app:get-about'),
    checkForUpdates: () => call('app:check-for-updates'),
    getUpdateState: () => call('app:get-update-state'),
    downloadUpdate: () => call('app:download-update'),
    cancelUpdate: () => call('app:cancel-update'),
    installUpdate: () => call('app:install-update'),
    getDataLocation: () => call('app:get-data-location'),
    chooseDataLocation: () => call('app:choose-data-location'),
    chooseRecordingDraftDirectory: () =>
      call('app:choose-recording-draft-directory'),
    chooseBrowserExecutable: () => call('app:choose-browser-executable'),
    getDefaultBrowser: () => call('app:get-default-browser'),
    getBackupLocation: () => call('app:get-backup-location'),
    chooseBackupLocation: () => call('app:choose-backup-location'),
    restoreDefaultBackupLocation: () =>
      call('app:restore-default-backup-location'),
    openBackupLocation: () => call('app:open-backup-location'),
    resolveDataLocationConflict: (directory, action) =>
      call('app:resolve-data-location-conflict', { directory, action }),
    restoreDefaultDataLocation: () => call('app:restore-default-data-location'),
    openDataLocation: () => call('app:open-data-location'),
    openLogsDirectory: () => call('app:open-logs-directory'),
    openRecordingDraftDirectory: () =>
      call('app:open-recording-draft-directory'),
    openFailureLog: () => call('app:open-failure-log'),
    listLoginLogs: (query) => call('app:list-login-logs', query),
    listFailureLogs: () => call('app:list-failure-logs'),
    deleteLoginLogs: (ids) => call('app:delete-login-logs', ids),
    listAppLogs: (limit) => call('app:list-app-logs', limit),
    deleteAppLogs: (ids) => call('app:delete-app-logs', ids),
    clearAppLogs: () => call('app:clear-app-logs'),
    restart: () => call('app:restart'),
    reportActivity: () => {
      void call('app:activity')
    },
    reportUiFailure: (input) => call('app:report-ui-failure', input),
    clearAllData: () => call('app:clear-all-data'),
    openPrivacyFile: () => call('app:open-privacy-file')
  },
  network: {
    testProxy: (settings) => call('network:test-proxy', settings)
  },
  data: {
    exportTab: (input) => call('data:export-vault', input),
    exportRecords: (input) => call('data:export-records', input),
    saveText: (input) => call('export:save-text', input),
    openExportPath: (path) => call('data:open-path', { path }),
    revealExportPath: (path) => call('data:reveal-export-path', { path }),
    exportCsvTemplate: () => call('data:export-csv-template'),
    chooseCsv: (input) => call('data:choose-csv', input),
    importCsv: (input) => call('data:import-csv', input),
    chooseDatabase: () => call('data:choose-database'),
    openDatabasePath: (path: string) => call('data:open-database-path', { path }),
    databaseShelf: () => call('data:database-shelf'),
    databaseLibrary: () => call('data:database-library'),
    bookmarkLibrary: () => call('data:bookmark-library'),
    openBookmarkFile: (path: string) => call('data:open-bookmark-file', { path }),
    openBookmarksFolder: () => call('data:open-bookmarks-folder'),
    pinDatabase: (input: { path: string; pinned: boolean }) =>
      call('data:pin-database', input),
    forgetRecentDatabase: (path: string) => call('data:forget-recent-database', { path }),
    importDatabase: (input) => call('data:import-database', input),
    chooseKdbx: () => call('data:choose-kdbx'),
    importKdbx: (input) => call('data:import-kdbx', input),
    chooseAutologin: () => call('data:choose-autologin'),
    importAutologin: (input) => call('data:import-autologin', input),
    importBookmarks: () => call('data:import-bookmarks'),
    commitImport: (input) => call('data:commit-import', input),
    cancelImportPreview: (input) => call('data:cancel-import-preview', input),
    listBackups: () => call('data:list-backups'),
    restoreBackup: (backupId) => call('data:restore-backup', backupId)
  },
  clipboard: {
    writeSecret: (value) => call('clipboard:write-secret', { value })
  },
  bookmarks: {
    visit: (accountId) => call('bookmarks:visit', accountId)
  },
  windowControls: {
    updateTheme: (theme) => call('window:update-theme', theme)
  },
  events: {
    onVaultLocked: (callback) => subscribe('vault:locked', callback),
    onLoginState: (callback: (state: LoginViewState) => void) =>
      subscribe('login:state', callback),
    onLoginBatchState: (callback: (state: LoginBatchState) => void) =>
      subscribe('login:batch-state', callback),
    onAccountLoginStatuses: (callback: (statuses: AccountLoginStatus[]) => void) =>
      subscribe('login:account-statuses', callback),
    onTrialProgress: (callback: (progress: TrialProgress) => void) =>
      subscribe('login:trial-progress', callback),
    onBrowserTabs: (callback: (tabs: EmbeddedBrowserTab[]) => void) =>
      subscribe('browser:tabs', callback),
    onBrowserNewWindow: (
      callback: (event: EmbeddedBrowserNewWindowEvent) => void
    ) => subscribe('browser:new-window', callback),
    onAccountBatchIconFetchProgress: (
      callback: (progress: AccountBatchIconFetchProgress) => void
    ) => subscribe('accounts:icon-fetch-progress', callback),
    onUpdateState: (callback) => subscribe('app:update-state', callback)
  }
}

export function installTauriAutologinApi(): void {
  if (!isTauri() || window.autologin) return
  window.autologin = api
}
