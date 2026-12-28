import type {
  VaultCipher,
  VaultCryptoInfo,
  VaultCryptoProfile,
  VaultKdfPreset
} from './vault-crypto'
import type { SmsRelayState } from './sms-relay'
import type { LedgerMapping, LedgerSheet } from './ledger-import'

export const AUTO_LOCK_OPTIONS = [5, 10, 15, 30, 0] as const
export type AutoLockMinutes = (typeof AUTO_LOCK_OPTIONS)[number]

export const COLOR_MODES = ['light', 'dark', 'system'] as const
export type ColorMode = (typeof COLOR_MODES)[number]

export const APP_LANGUAGES = ['zh-CN', 'en', 'zh-TW'] as const
export type AppLanguage = (typeof APP_LANGUAGES)[number]

export const INTERFACE_SCALE_MIN = 80
export const INTERFACE_SCALE_MAX = 125
export const INTERFACE_SCALE_STEP = 5
export const FONT_SIZE_SCALE_MIN = 90
export const FONT_SIZE_SCALE_MAX = 120
export const FONT_SIZE_SCALE_STEP = 5

export const PROXY_PROTOCOLS = ['http', 'https', 'socks5'] as const
export type ProxyProtocol = (typeof PROXY_PROTOCOLS)[number]

export const PROXY_MODES = ['custom', 'system'] as const
export type ProxyMode = (typeof PROXY_MODES)[number]
export const DEFAULT_PROXY_TEST_URL = 'https://www.google.com/'

export const GROUP_PATH_SEPARATOR = ' / '
export const UNGROUPED_GROUP_KEY = '__autologin:ungrouped__'
export const GROUP_NAME_MAX_LENGTH = 20
export const GROUP_PATH_MAX_LENGTH = 120
export const GROUP_MAX_DEPTH = 3
export const TRASH_RETENTION_OPTIONS = [3, 7, 15, 30] as const
export type TrashRetentionDays = (typeof TRASH_RETENTION_OPTIONS)[number]
export const DEFAULT_TRASH_RETENTION_DAYS: TrashRetentionDays = 7

export const ACCOUNT_TAB_SOURCES = [
  'local',
  'csv',
  'kdbx',
  'bookmarks',
  'autologin'
] as const
export type AccountTabSource = (typeof ACCOUNT_TAB_SOURCES)[number]
export const DEFAULT_ACCOUNT_TAB_ID = 'local'
export const CURRENT_CREDENTIAL_VERSION_ID = 'current'
export const CREDENTIAL_HISTORY_MAX_ENTRIES = 200
export const ACCOUNT_TAB_COLORS = [
  '#5C6BFF',
  '#0E7567',
  '#D97706',
  '#D95757',
  '#7C5CE6',
  '#2F80ED',
  '#7A828D'
] as const

export interface AccountTab {
  id: string
  name: string
  color: string
  source: AccountTabSource
  databaseFileName?: string
  /** 这个库是从哪个外部文件复制进数据目录的；库列表据此只显示外部那一条。 */
  sourcePath?: string
  hidden: boolean
  createdAt: string
  updatedAt: string
}

export interface AccountTabCreateInput {
  name?: string
  color?: string
  source?: 'local' | 'bookmarks'
  /** 数据库级密码；source 为 bookmarks 时可省略。 */
  password?: string
  /** 建库时顺带开启「解锁前过 Windows Hello」，需要当场验证一次。 */
  helloGate?: boolean
}

export interface AccountTabUpdateInput {
  name?: string
  color?: string
}

/** 删除数据库前，确认框要显示账号数量，以及可选的最近一次备份路径。 */
export interface TabPurgeInfo {
  accountCount: number
  latestBackupPath: string | null
}

export interface TabPurgeOptions {
  /** 删之前先把这个库的 .autologin 复制到数据目录的 backups 里。 */
  backup?: boolean
}

/** 设置页「已打开的数据库」卡片所需的元信息。 */
export interface DatabaseInfo {
  id: string
  name: string
  color: string
  source: AccountTabSource
  filePath: string
  exists: boolean
  sizeBytes: number
  modifiedAt?: string
  accountCount: number
  groupCount: number
  locked: boolean
}

export interface ProxySettings {
  mode: ProxyMode
  enabled: boolean
  protocol: ProxyProtocol
  host: string
  port: number
  bypassList: string
  testUrl: string
}

export interface ProxyTestResult {
  ok: boolean
  message: string
  latencyMs?: number
}

export const LOGIN_STRATEGIES = ['auto', 'manual'] as const
export type LoginStrategy = (typeof LOGIN_STRATEGIES)[number]

export const LOGIN_BROWSERS = ['standalone', 'builtin'] as const
export type LoginBrowser = (typeof LOGIN_BROWSERS)[number]

export interface ManualLoginSelectors {
  username?: string
  password?: string
  submit?: string
}

export type SelectorTestField = keyof ManualLoginSelectors

export interface SelectorTestInput {
  accountId: string
  field: SelectorTestField
  selector: string
  url?: string
  /** 测试前需要先回放的前置步骤（例如先点击登录入口再测用户名输入框）。 */
  steps?: RecipeStep[]
}

export interface SelectorTestResult {
  found: boolean
  visible: boolean
  count: number
  message: string
}

export interface ThemeColors {
  background: string
  surface: string
  text: string
  accent: string
}

export type LoginStatus =
  | 'idle'
  | 'opening'
  | 'filling'
  | 'awaiting_manual_challenge'
  | 'submitting'
  | 'authenticated'
  | 'needs_action'
  | 'error'

export type LoginMode = 'login' | 'record'

/** 当前生效的登录浏览器（系统默认或用户自定义的可执行文件）。 */
export interface DefaultBrowserInfo {
  name: string
  executablePath: string
  progId: string
  iconDataUrl?: string
}

/** 数据库加密方式的选择（见 shared/vault-crypto）。 */
export type { VaultCipher, VaultCryptoInfo, VaultCryptoProfile, VaultKdfPreset }

export interface VaultTabCryptoInput {
  tabId: string
  password: string
  cipher: VaultCryptoProfile['cipher']
  kdf: VaultCryptoProfile['kdf']
}

export interface AppSettings {
  autoLockMinutes: AutoLockMinutes
  trashRetentionDays: TrashRetentionDays
  colorMode: ColorMode
  language: AppLanguage
  interfaceScale: number
  fontSizeScale: number
  /**
   * 连续登录未成功达到该次数后转人工处理。0 表示首次失败就转人工。
   */
  loginFailureThreshold: number
  accountCopyShortcutEnabled: boolean
  /** 复制密码；沿用旧字段名以兼容已有设置。 */
  accountCopyShortcut: string
  accountUsernameCopyShortcut: string
  accountUrlCopyShortcut: string
  hudUsernameShortcut: string
  hudPasswordShortcut: string
  hudOtpShortcut: string
  hudFinishShortcut: string
  proxy: ProxySettings
  recordingDraftDirectory: string
  defaultLoginBrowser: LoginBrowser
  /**
   * 登录时使用的浏览器可执行文件；空字符串表示跟随系统默认浏览器。
   * 配置后会替代自动检测的默认浏览器，用于内置 Chromium 之外的独立浏览器登录。
   */
  browserExecutablePath: string
  pureBrowserMode: boolean
  /**
   * 独立受控浏览器使用的证书 SPKI SHA-256 指纹白名单。
   * 内嵌浏览器使用独立的内网地址证书策略。
   */
  trustedCertificateSpki: string[]
  restoreLastDatabase: boolean
  /** 浏览网页时，按当前地址自动挑出对应的站点账号。 */
  browserUrlMatching: boolean
  /** 桌面上那个圆形悬浮球，关掉后不再出现。 */
  hudEnabled: boolean
  /** 悬浮球上显示的图标：空字符串表示用软件 logo，否则是 data URL。 */
  hudLogo: string
  /** 登录时用本地模型离线识别图形验证码并自动填写，识别不出仍然停下来等人工。 */
  captchaOcrEnabled: boolean
  /** 是否在账号列表持续显示动态码。 */
  showAccountOtp: boolean
  /** 点击登录提交前，自动勾选页面上与用户协议/隐私协议相关的复选框。 */
  autoAcceptAgreements: boolean
  /** 新建账号时「自动提交」开关的默认值；只影响新账号，不改动已有账号。 */
  defaultAutoSubmit: boolean
  /** 新建数据库时使用的加密方式；已有数据库可在「数据库」页单独切换。 */
  databaseCrypto: VaultCryptoProfile
  /** 新建数据库时 Windows Hello 解锁确认的默认值，不影响已有数据库。 */
  defaultDatabaseHello: boolean
  /** 关闭标签后仍保留在库列表中（关闭 = 从标签条移除，记录保留）。 */
  keepClosedDatabases: boolean
  groupOrder: string[]
  groupOrders: Record<string, string[]>
  recentDatabases: RecentDatabaseRecord[]
}

export type AppSettingsPatch = Partial<AppSettings>

export interface LoginLogEntry {
  id: string
  timestamp: string
  batchId: string
  accountId: string
  siteId: string
  accountLabel: string
  siteName: string
  groupName: string
  status: 'success' | 'error' | 'timeout' | 'manual'
  reason: string
}

export type FailureLogEntry = LoginLogEntry

export interface LoginLogQuery {
  date?: string
  siteId?: string
  siteName?: string
  groupName?: string
  status?: LoginLogEntry['status']
}

export interface LoginLogDeleteResult {
  deleted: number
}

export interface AccountDeleteResult {
  deleted: number
}

export type AppLogLevel = 'info' | 'success' | 'warning' | 'error'

export interface AppLogEntry {
  id: string
  timestamp: string
  level: AppLogLevel
  category: string
  message: string
  details?: string
}

export interface AppLogClearResult {
  deleted: number
}

export interface AppLogDeleteResult {
  deleted: number
}

export interface BookmarkVisitResult {
  status: 'success' | 'error'
  reason: string
}

export interface VaultTabState {
  id: string
  locked: boolean
}

export interface VaultStatus {
  initialized: boolean
  unlocked: boolean
  autoLockMinutes: AutoLockMinutes
  /** 解锁前必须先通过 Windows Hello 的库。 */
  helloGates: string[]
  tabs: VaultTabState[]
}

/** 数据库密钥发生变化后的统一通知；unlocked 为 true 表示仍有其他数据库可用。 */
export interface VaultLockedEvent {
  unlocked: boolean
}

/** Windows Hello（PIN / 人脸 / 指纹）的可用性和结果，来自系统接口。 */
export interface WindowsHelloStatus {
  available: boolean
  state: string
  message: string
}

export interface VaultHelloGateInput {
  tabId: string
  enabled: boolean
}

export interface VaultTabUnlockInput {
  tabId: string
  password: string
}

export interface VaultTabPasswordInput {
  tabId: string
  currentPassword: string
  nextPassword: string
}

export interface SelectorSpec {
  candidates: string[]
  text?: string
}

/** 试跑时的容错策略：必须成功才继续，或失败也继续后续步骤。 */
export type RecipeStepPolicy = 'must' | 'continue'

export type RecipeStep =
  | {
      id: string
      type: 'fillUsername' | 'fillPassword'
      selector: SelectorSpec
      policy?: RecipeStepPolicy
      /** 被智能合并掉的原始步骤（撤销合并时恢复）。 */
      mergedFrom?: RecipeStep[]
    }
  | {
      id: string
      type: 'click'
      selector: SelectorSpec
      navigationExpected?: boolean
      policy?: RecipeStepPolicy
      mergedFrom?: RecipeStep[]
    }
  | {
      id: string
      type: 'press'
      selector: SelectorSpec
      key: string
      policy?: RecipeStepPolicy
      mergedFrom?: RecipeStep[]
    }
  | {
      id: string
      type: 'focusChallenge'
      selector?: SelectorSpec
      policy?: RecipeStepPolicy
      mergedFrom?: RecipeStep[]
    }
  | {
      id: string
      type: 'paste'
      selector: SelectorSpec
      source: 'username' | 'password' | 'literal'
      policy?: RecipeStepPolicy
      mergedFrom?: RecipeStep[]
    }
  | {
      id: string
      type: 'acceptCertWarning'
      optional: true
      policy?: RecipeStepPolicy
      mergedFrom?: RecipeStep[]
    }

export interface RecordingStepSummary {
  id: string
  type: RecipeStep['type']
  source?: 'username' | 'password' | 'literal'
  selectorLabel?: string
}

export interface RecipeSuccessCheck {
  exactPath?: boolean
  urlPrefix?: string
  selector?: SelectorSpec
}

export interface LoginRecipe {
  version: 1
  startUrl: string
  allowedOrigins: string[]
  steps: RecipeStep[]
  successCheck?: RecipeSuccessCheck
  manualChallenge?: boolean
  createdAt: string
  updatedAt: string
}

export interface AccountRecipe {
  id: string
  name: string
  recipe: LoginRecipe
}

export interface Site {
  id: string
  tabId: string
  name: string
  startUrl: string
  allowedOrigins: string[]
  autoSubmit: boolean
  group?: string
  icon?: string
  note?: string
  recipe?: LoginRecipe
  needsReview?: boolean
  createdAt: string
  updatedAt: string
}

export type OtpAlgorithm = 'SHA1' | 'SHA256' | 'SHA512'
export type OtpDigits = 6 | 7 | 8
export type OtpPeriod = 15 | 30 | 60

export interface OtpConfig {
  algorithm: OtpAlgorithm
  digits: OtpDigits
  period: OtpPeriod
  type: 'totp'
}

export const DEFAULT_OTP_CONFIG: OtpConfig = {
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  type: 'totp'
}

export interface Account {
  id: string
  tabId: string
  siteId: string
  label: string
  username: string
  needsUsername?: boolean
  needsSecret?: boolean
  favorite: boolean
  loginStrategy: LoginStrategy
  loginBrowser: LoginBrowser
  /**
   * 纯净浏览器模式：true 用带调试端口的 Chromium 打开并可自动代填；
   * false 用系统默认浏览器普通打开、不注入脚本。
   * 缺省表示沿用全局设置（settings.pureBrowserMode）。
   */
  pureBrowserMode?: boolean
  manualSelectors?: ManualLoginSelectors
  manualSteps?: RecipeStep[]
  recipes?: AccountRecipe[]
  activeRecipeId?: string
  note?: string
  /** 引用的统一账号（身份）；有值时用户名与密码由身份同步而来。 */
  identityId?: string
  hasOtp?: boolean
  otpIssuer?: string
  otpConfig?: OtpConfig
  /** 两步验证来自引用的统一账号时，记录来源身份 id（账号自身没有密钥）。 */
  otpInheritedFrom?: string
  /** 上面那个身份的展示名，如「GitHub · name@example.com」。 */
  otpInheritedLabel?: string
  lastUsedAt?: string
  sortOrder?: number
  createdAt: string
  updatedAt: string
}

export interface CredentialVersionSnapshot {
  id: string
  username: string
  password: string
  validFrom: string
  validUntil: string
}

export type CredentialHistoryField = 'username' | 'password'

export interface CredentialHistoryEntry {
  id: string
  current: boolean
  validFrom: string
  validUntil?: string
  changedFields: CredentialHistoryField[]
  sizeBytes: number
}

export interface CredentialHistoryReveal {
  username: string
  password: string
}

export interface StoredAccount extends Account {
  password: string
  otpSecret?: string
  credentialHistory?: CredentialVersionSnapshot[]
  credentialUpdatedAt?: string
}

export interface AccountWithSite extends Account {
  site: Site
  sharesPassword?: boolean
}

export type IdentityPlatform =
  | 'google'
  | 'github'
  | 'apple'
  | 'microsoft'
  | 'feishu'
  | 'custom'

export interface ReusableIdentity {
  id: string
  tabId: string
  platform: IdentityPlatform
  platformName: string
  username: string
  password: string
  enabled: boolean
  createdAt: string
  updatedAt: string
  lastUsedAt?: string
  /** 平台登录地址，留空时用平台默认登录页 */
  siteUrl?: string
  /** 最后一次到平台完成登录认证的时间 */
  verifiedAt?: string
  /** 二次验证（TOTP）密钥，可选：到平台验证时用它自动算验证码 */
  otpSecret?: string
  otpIssuer?: string
  otpConfig?: OtpConfig
}

export interface ReusableIdentityView extends Omit<ReusableIdentity, 'password' | 'otpSecret'> {
  referenceCount: number
  /** 是否保存了二次验证密钥（密钥本身不下发到界面） */
  hasOtp: boolean
}

export interface IdentityCreateInput {
  tabId?: string
  platform: IdentityPlatform
  platformName?: string
  username: string
  password: string
  enabled?: boolean
  siteUrl?: string
  /** 可直接粘贴 Base32 密钥或 otpauth:// 链接；空串表示不配置 */
  otpSecret?: string
  otpIssuer?: string
  otpConfig?: OtpConfig
}

export interface IdentityUpdateInput {
  platform?: IdentityPlatform
  platformName?: string
  username?: string
  password?: string
  enabled?: boolean
  siteUrl?: string
  /** 传空串表示清除已保存的二次验证密钥 */
  otpSecret?: string
  otpIssuer?: string
  otpConfig?: OtpConfig
}

/** 统一账号到平台做一次真实登录认证时的状态。 */
export type IdentityVerifyStatus =
  | 'idle'
  | 'opening'
  | 'awaiting'
  | 'success'
  | 'failed'
  | 'canceled'

export interface IdentityVerifyState {
  identityId: string
  platformName: string
  loginUrl: string
  status: IdentityVerifyStatus
  active: boolean
  message: string
  currentUrl: string
  startedAt?: string
  finishedAt?: string
  verifiedAt?: string
  error?: string
}

export interface IdentityImportCandidate {
  username: string
  password: string
  platformName: string
  siteName: string
  accountIds: string[]
  accountCount: number
}

export interface IdentityImportInput extends IdentityCreateInput {
  accountIds?: string[]
}

export interface IdentityDeleteResult {
  mode: 'keep' | 'remove'
  affectedAccounts: number
}

export interface IdentityReferenceInput {
  identityId: string
  accountIds: string[]
}

export interface GroupDefinition {
  tabId: string
  path: string
  name: string
  createdAt: string
  updatedAt: string
}

export interface GroupCreateInput {
  tabId?: string
  parentPath?: string
  name: string
}

export interface GroupMoveInput {
  tabId?: string
  fromPath: string
  parentPath?: string
}

export interface GroupMoveResult {
  fromPath: string
  toPath: string
}

export interface DeletedAccountRecord {
  account: StoredAccount
  site: Site
  tabId: string
  deletedAt: string
}

export interface DeletedAccountWithSite extends Account {
  site: Site
  tabId: string
  tabName: string
  source: AccountTabSource
  deletedAt: string
}

export interface VaultData {
  schemaVersion: 1
  tabs: AccountTab[]
  sites: Site[]
  accounts: StoredAccount[]
  groupDefinitions: GroupDefinition[]
  deletedAccounts: DeletedAccountRecord[]
  identities: ReusableIdentity[]
  favoriteGroups: string[]
  settings: AppSettings
}

export interface LoginViewState {
  active: boolean
  accountId?: string
  accountLabel?: string
  siteName?: string
  mode?: LoginMode
  status: LoginStatus
  message: string
  currentUrl: string
  currentOrigin: string
  pageTitle: string
  isLoading: boolean
  originTrusted: boolean
  recording: boolean
  recipeExists: boolean
  recordingStepCount: number
  recordingSteps: RecordingStepSummary[]
  recordingPaused: boolean
  recordingStartedAt?: string
  recordingPausedAt?: string
  browserName: string
}

export interface SiteInput {
  id?: string
  tabId?: string
  name: string
  startUrl: string
  allowedOrigins?: string[]
  autoSubmit: boolean
  group?: string
  icon?: string
  note?: string
}

export interface AccountCreateInput {
  siteId: string
  label: string
  username: string
  password: string
  favorite?: boolean
  loginStrategy?: LoginStrategy
  loginBrowser?: LoginBrowser
  pureBrowserMode?: boolean
  manualSelectors?: ManualLoginSelectors
  manualSteps?: RecipeStep[]
  note?: string
  otpSecret?: string
  otpIssuer?: string
  otpConfig?: OtpConfig
}

export interface AccountUpdateInput {
  label?: string
  username?: string
  password?: string
  favorite?: boolean
  activeRecipeId?: string
  loginStrategy?: LoginStrategy
  loginBrowser?: LoginBrowser
  pureBrowserMode?: boolean
  manualSelectors?: ManualLoginSelectors
  manualSteps?: RecipeStep[]
  note?: string
  otpSecret?: string
  otpIssuer?: string
  otpConfig?: OtpConfig
}

export interface AccountBatchStrategyInput {
  accountIds: string[]
  loginStrategy: LoginStrategy
  loginBrowser?: LoginBrowser
  /** 不传表示不改动各账号的自动提交状态。 */
  autoSubmit?: boolean
  /** 不传表示不改动各账号的纯净浏览器模式。 */
  pureBrowserMode?: boolean
  manualSelectors?: ManualLoginSelectors
  manualSteps?: RecipeStep[]
}

export interface AccountRecipeUpdateInput {
  accountId: string
  recipeId: string
  steps: RecipeStep[]
}

export interface AccountBatchIconInput {
  accountIds: string[]
  icon: string
}

export interface AccountBatchIconFetchResult {
  updatedAccounts: number
  updatedSites: number
  failedSites: string[]
  canceled: boolean
}

export interface AccountBatchIconFetchProgress {
  totalAccounts: number
  completedAccounts: number
  updatedSiteCount: number
  failedSiteCount: number
}

export interface AccountMoveInput {
  accountIds: string[]
  groupPath?: string
  tabId?: string
}

export interface AccountReorderInput {
  accountIds: string[]
  tabId?: string
}

export interface GroupRenameInput {
  tabId?: string
  fromName: string
  toName: string
}

export interface LoginStartInput {
  accountId: string
  mode: LoginMode
  /** 重新生成流程时传入：录制完成会替换这条原流程。 */
  replaceRecipeId?: string
}

export interface EmbeddedBrowserBounds {
  x: number
  y: number
  width: number
  height: number
}

export interface EmbeddedBrowserOpenRequest {
  requestId: string
  accountId: string
  initialUrl: string
  /** 页面配置标识：Rust 侧只在登记的根目录下按它拼接 profile 目录。 */
  tabId: string
}

export interface EmbeddedBrowserOpenResult {
  label: string
  /** Rust 按 tabId 拼出的真实 profile 目录，供后续 CDP 连接使用。 */
  profileDirectory: string
}

/** 外部浏览器当前打开的页面，用于浮条自动挑站点。 */
export interface BrowserPageSnapshot {
  /** http / https 地址；浏览器窗口里的内部页面（edge:// 等）为空。 */
  url: string
  /** 窗口标题，识别不出地址时用它猜站点。 */
  title: string
  /** 是否是我们知道的浏览器（Edge / Chrome / Firefox / Brave）。 */
  browser: boolean
}

export interface EmbeddedBrowserTab {
  label: string
  accountId: string
  siteId: string
  siteName: string
  pageTitle?: string
  pageUrl?: string
  accountLabel: string
  groupName: string
  url: string
  title: string
  isLoading: boolean
  createdAt: string
}

export interface EmbeddedBrowserTabPatch {
  url?: string
  title?: string
  pageTitle?: string
  pageUrl?: string
  isLoading?: boolean
}

export interface EmbeddedBrowserControlEvent {
  action:
    | 'show'
    | 'hide'
    | 'close'
    | 'focus'
    | 'set-bounds'
    | 'navigate'
    | 'back'
    | 'reload'
  label: string
  bounds?: EmbeddedBrowserBounds
  url?: string
}

export interface EmbeddedBrowserNewWindowEvent {
  url: string
}

export type LoginBatchItemStatus =
  | 'queued'
  | 'opening'
  | 'filling'
  | 'submitting'
  | 'manual'
  | 'success'
  | 'failed'
  | 'canceled'

export interface LoginBatchItem {
  accountId: string
  siteId: string
  accountLabel: string
  siteName: string
  groupName: string
  loginBrowser: LoginBrowser
  status: LoginBatchItemStatus
  message: string
  /** 该人工项是否因连续失败阈值而暂停自动重试；批次状态缺失时可据此恢复操作语义。 */
  manualHold?: boolean
  embeddedReady?: boolean
  startedAt?: string
  completedAt?: string
}

export interface LoginBatchState {
  batchId: string
  active: boolean
  total: number
  pending: number
  success: number
  failed: number
  manual: number
  canceled: number
  items: LoginBatchItem[]
  startedAt: string
  finishedAt?: string
}

export type TrialPhase = 'precheck' | 'running' | 'paused' | 'finished'

export type TrialStepStatus =
  | 'pending'
  | 'running'
  | 'success'
  | 'failed'
  | 'manual'
  | 'skipped'

export interface TrialStepReport {
  index: number
  type: RecipeStep['type']
  label: string
  status: TrialStepStatus
  detail?: string
  /** 最近一次状态变化的时间戳（毫秒）。 */
  at?: number
}

export interface TrialSuccessCheckResult {
  matched: boolean
  expectedPrefix?: string
  currentUrl: string
}

export interface TrialReport {
  phase: TrialPhase
  ok: boolean
  startedAt: number
  finishedAt?: number
  startUrl: string
  currentUrl: string
  openTargetNeeded?: boolean
  blockedReason?: string
  failedIndex?: number
  failureReason?: string
  successCheck?: TrialSuccessCheckResult
  steps: TrialStepReport[]
  log: string[]
}

export interface TrialProgress {
  report: TrialReport
  running: boolean
}

/**
 * 账号页右侧「登录状态」栏的状态。跨批次保留：登录成功清零连续失败次数，
 * 同一账号连续未成功（失败或需人工）达到设置阈值后转为人工处理并暂停自动重试。
 */
export type AccountLoginState =
  | 'idle'
  | 'queued'
  | 'opening'
  | 'filling'
  | 'submitting'
  | 'authenticated'
  | 'failed'
  | 'canceled'
  | 'needs_action'

export interface AccountLoginStatus {
  accountId: string
  accountLabel: string
  siteId: string
  siteName: string
  groupName: string
  state: AccountLoginState
  message: string
  /** 同一账号跨批次连续未成功次数，登录成功清零。 */
  consecutiveFailures: number
  /** 连续失败达到阈值后转人工处理，暂停自动重试。 */
  manualHold: boolean
  updatedAt: string
  /** 最近一次写入该状态的批次。 */
  batchId?: string
}

export interface PasswordReveal {
  password: string
  expiresAt: number
}

/** 查看已保存的 OTP 密钥（30 秒后失效）。 */
export interface OtpSecretReveal {
  secret: string
  issuer?: string
  config: OtpConfig
  expiresAt: number
}

export interface RecipeDraftResult {
  accountId: string
  siteId: string
  recipeId?: string
  recipe: LoginRecipe
  saved: boolean
  /** 保险库写入未完成，但完整副本已经安全落盘。 */
  draftSaved?: boolean
}

export type RecordingSaveState = 'idle' | 'saving' | 'saved' | 'draft_saved' | 'failed'

export interface RecordingSaveStatus {
  state: RecordingSaveState
  startedAt?: number
  finishedAt?: number
  error?: string
  /** 保存流程当前停留在哪一步，用于超时后定位卡点。 */
  stage?: string
  result?: RecipeDraftResult
}

export interface AccountRecipeInput {
  name: string
  recipe: LoginRecipe
}

export interface DataLocationInfo {
  directory: string
  defaultDirectory: string
  isDefault: boolean
  restartRequired?: boolean
}

export interface BackupLocationInfo {
  directory: string
  defaultDirectory: string
  isDefault: boolean
}

export type DataLocationConflictAction = 'load' | 'overwrite'

export type DataLocationChoiceResult =
  | { status: 'changed'; info: DataLocationInfo }
  | { status: 'occupied'; directory: string }

export interface FileOperationResult {
  canceled: boolean
  fileName?: string
  filePath?: string
}

export interface KdbxSelection {
  token: string
  fileName: string
  size: number
}

export interface KdbxImportInput {
  token: string
  password: string
}

export interface AutologinSelection {
  token: string
  fileName: string
  size: number
}

export type LocalDatabaseKind = 'autologin' | 'kdbx'

export interface LocalDatabaseFileSelection {
  kind: LocalDatabaseKind
  token: string
  fileName: string
  size: number
}

export interface ExistingDatabaseSelection {
  kind: 'existing'
  source: LocalDatabaseKind
  tabId: string
  tabName: string
  fileName: string
}

export type LocalDatabaseOpenSelection =
  | LocalDatabaseFileSelection
  | ExistingDatabaseSelection

/** 「最近打开」记录：只存路径与元数据，不存密码。 */
export interface RecentDatabaseRecord {
  path: string
  name: string
  kind: LocalDatabaseKind
  lastOpenedAt: string
}

/** 本机数据库书架条目（扫描 tabs/kdbx 与 tabs/autologin 得到）。 */
export interface DatabaseShelfEntry {
  path: string
  name: string
  kind: LocalDatabaseKind
  sizeBytes: number
  modifiedAt: string
  openTabId?: string
  /** 标签已关闭但文件仍在：列表里标注「已关闭」，点击即可重新打开。 */
  closed?: boolean
}

export interface RecentDatabaseEntry extends RecentDatabaseRecord {
  exists: boolean
  openTabId?: string
}

export interface DatabaseShelf {
  directory: string
  entries: DatabaseShelfEntry[]
  recent: RecentDatabaseEntry[]
}

/** 库列表条目：库索引（databases.json）与当前打开的标签合并后的结果。 */
export interface DatabaseLibraryEntry {
  path: string
  name: string
  kind: LocalDatabaseKind
  lastOpenedAt: string
  pinned: boolean
  exists: boolean
  openTabId?: string
  /** 打开着的标签是否处于锁定态；没有打开标签时为空。 */
  locked?: boolean
  /** 磁盘统计：只有文件存在时才有。 */
  sizeBytes?: number
  modifiedAt?: string
  /** 解锁状态下才有：库里有多少账号、多少分组。 */
  accountCount?: number
  groupCount?: number
}

/** 标签条「库列表」与设置·数据库页共用的数据。 */
export interface DatabaseLibrary {
  directory: string
  lastOpenedPath?: string
  entries: DatabaseLibraryEntry[]
}

/** 书签库列表条目：标签页里的书签库 + 数据目录 tabs/bookmarks 下扫到的书签文件。 */
export interface BookmarkLibraryEntry {
  path: string
  name: string
  /** 已经有标签页时才有：关掉的标签页也带 id，可以直接重新打开。 */
  tabId?: string
  /** 标签页是否正开着。 */
  open: boolean
  exists: boolean
  /** 这个库里有多少条书签。 */
  bookmarkCount: number
  lastOpenedAt: string
}

/** 标签条「书签库」列表的数据。 */
export interface BookmarkLibrary {
  directory: string
  entries: BookmarkLibraryEntry[]
}

export interface AutologinImportInput {
  token: string
  password: string
}

export interface LocalDatabaseImportInput {
  token: string
  password: string
}

export interface DataExportInput {
  tabId: string
  format?: DataExportFormat
  password?: string
  fileName?: string
}

export type DataExportFormat = 'autologin' | 'csv' | 'csv-plain' | 'kdbx'

export interface AccountExportInput {
  tabId?: string
  accountIds?: string[]
  format: 'csv' | 'json' | 'md'
  fields: Array<
    'site' | 'url' | 'group' | 'username' | 'password' | 'note' | 'otp' | 'lastUsedAt'
  >
  includePasswords?: boolean
  masterPassword?: string
  fileName?: string
}

export interface OtpCode {
  code: string
  remaining: number
  period: number
  issuer?: string
  label?: string
  config?: OtpConfig
}

export interface ImportSkipDetail {
  rowNumber: number
  title: string
  reason: string
}

export type ImportMissingField = 'startUrl' | 'username' | 'password'

export interface ImportPreviewCandidate {
  index: number
  rowNumber: number
  siteName: string
  startUrl: string
  username: string
  siteGroup?: string
  missingFields: ImportMissingField[]
  defaultSelected: boolean
}

export interface ImportPreview {
  token: string
  source: 'csv' | 'kdbx' | 'bookmarks'
  fileName: string
  readyCount: number
  selectableCount: number
  blockedCount: number
  candidates: ImportPreviewCandidate[]
  skipDetails: ImportSkipDetail[]
  warnings: string[]
  /** 提交后是否会新建一个数据库（新建时必须同时提供它的密码）。 */
  createsDatabase: boolean
}

export interface ImportCommitInput {
  token: string
  selectedIndexes: number[]
  /** 新建数据库时用户设置的密码；KDBX 导入沿用原文件密码。 */
  databasePassword?: string
}

export interface ImportPreviewCancelInput {
  token: string
}

export type LocalDatabaseImportResult = DataImportResult | ImportPreview

export interface DataImportResult {
  source: 'csv' | 'kdbx' | 'bookmarks' | 'autologin'
  tabId: string
  tabName: string
  sitesCreated: number
  accountsCreated: number
  skipped: number
  groupsCreated: number
  maxDepth: number
  groupPaths: string[]
  skipDetails: ImportSkipDetail[]
  warnings: string[]
}

export type CsvImportMode = 'current' | 'new'

export interface CsvImportInput {
  mode: CsvImportMode
  tabId: string
}

export interface CsvFileSelection {
  token: string
  fileName: string
  size: number
  encrypted: boolean
  sheets?: LedgerSheet[]
}

export interface CsvImportSelectionInput {
  token: string
  password?: string
  mapping?: LedgerMapping
}

export interface BackupRecord {
  id: string
  fileName: string
  createdAt: string
  size: number
}

export interface AboutInfo {
  version: string
  platform: string
  dataDirectory: string
}

export interface UpdateCheckResult {
  status: 'available' | 'up-to-date' | 'unavailable'
  currentVersion: string
  latestVersion?: string
  releaseUrl?: string
  message: string
}

export type AppUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'downloaded'
  | 'up-to-date'
  | 'error'

export interface AppUpdateState {
  phase: AppUpdatePhase
  currentVersion: string
  latestVersion?: string
  releaseName?: string
  releaseDate?: string
  releaseNotes?: string
  releaseUrl?: string
  message?: string
  interactive: boolean
  percent?: number
  bytesPerSecond?: number
  transferred?: number
  total?: number
  downloadMode?: 'differential' | 'full'
}

export interface AutologinApi {
  smsRelay: {
    state: () => Promise<SmsRelayState>
    readCode: (id: string) => Promise<string | null>
    pair: () => Promise<string>
    readPairingKey: () => Promise<string | null>
    retry: () => Promise<void>
    disable: () => Promise<void>
    copy: (id: string) => Promise<boolean>
    onChanged: (callback: (receivedId?: string) => void) => () => void
  }
  vault: {
    status: () => Promise<VaultStatus>
    create: () => Promise<VaultStatus>
    lock: () => Promise<VaultStatus>
    unlockTab: (input: VaultTabUnlockInput) => Promise<VaultStatus>
    lockTab: (tabId: string) => Promise<VaultStatus>
    /** 这台电脑是否支持 Windows Hello，以及支持到什么程度。 */
    helloStatus: () => Promise<WindowsHelloStatus>
    /** 打开/关闭某个库的二次身份确认；开启时当场验证一次。 */
    setHelloGate: (input: VaultHelloGateInput) => Promise<{ enabled: boolean }>
    changeTabPassword: (input: VaultTabPasswordInput) => Promise<void>
    tabCrypto: (tabId: string) => Promise<VaultCryptoInfo | null>
    changeTabCrypto: (input: VaultTabCryptoInput) => Promise<void>
  }
  sites: {
    list: (tabId?: string) => Promise<Site[]>
    save: (input: SiteInput) => Promise<Site>
    delete: (siteId: string) => Promise<void>
    fetchIcon: (url: string) => Promise<string>
  }
  tabs: {
    list: () => Promise<AccountTab[]>
    info: () => Promise<DatabaseInfo[]>
    create: (input?: AccountTabCreateInput) => Promise<AccountTab>
    update: (tabId: string, input: AccountTabUpdateInput) => Promise<AccountTab>
    fileStatus: (tabId: string) => Promise<{ exists: boolean }>
    delete: (tabId: string) => Promise<void>
    purge: (tabId: string, options?: TabPurgeOptions) => Promise<void>
    purgeInfo: (tabId: string) => Promise<TabPurgeInfo>
    reopen: (tabId: string) => Promise<AccountTab>
    reveal: (tabId: string) => Promise<void>
  }
  groups: {
    list: (tabId?: string) => Promise<GroupDefinition[]>
    create: (input: GroupCreateInput) => Promise<GroupDefinition>
    move: (input: GroupMoveInput) => Promise<GroupMoveResult>
    listFavorites: () => Promise<string[]>
    setFavorite: (groupName: string, favorite: boolean) => Promise<string[]>
    rename: (fromName: string, toName: string, tabId?: string) => Promise<void>
    delete: (groupName: string, tabId?: string) => Promise<number>
  }
  accounts: {
    list: () => Promise<AccountWithSite[]>
    create: (input: AccountCreateInput) => Promise<AccountWithSite>
    update: (accountId: string, patch: AccountUpdateInput) => Promise<AccountWithSite>
    setStrategyBatch: (input: AccountBatchStrategyInput) => Promise<AccountWithSite[]>
    setIconBatch: (input: AccountBatchIconInput) => Promise<AccountWithSite[]>
    fetchIconsBatch: (accountIds: string[]) => Promise<AccountBatchIconFetchResult>
    cancelIconFetchBatch: () => Promise<boolean>
    duplicate: (accountIds: string[]) => Promise<AccountWithSite[]>
    delete: (accountId: string) => Promise<void>
    deleteMany: (accountIds: string[]) => Promise<AccountDeleteResult>
    listDeleted: (tabId?: string) => Promise<DeletedAccountWithSite[]>
    restore: (accountId: string) => Promise<AccountWithSite>
    restoreMany: (accountIds: string[]) => Promise<AccountDeleteResult>
    purge: (accountId: string) => Promise<void>
    purgeMany: (accountIds: string[]) => Promise<AccountDeleteResult>
    moveToGroup: (input: AccountMoveInput) => Promise<AccountWithSite[]>
    reorder: (input: AccountReorderInput) => Promise<AccountWithSite[]>
    reveal: (accountId: string) => Promise<PasswordReveal>
    revealOtp: (accountId: string) => Promise<OtpSecretReveal>
    listCredentialHistory: (accountId: string) => Promise<CredentialHistoryEntry[]>
    revealCredentialHistory: (
      accountId: string,
      historyId: string
    ) => Promise<CredentialHistoryReveal>
    restoreCredentialHistory: (
      accountId: string,
      historyId: string
    ) => Promise<AccountWithSite>
    deleteCredentialHistory: (accountId: string, historyId: string) => Promise<void>
    clearCredentialHistory: (accountId: string) => Promise<void>
    copyUsername: (accountId: string) => Promise<void>
    getOtp: (accountId: string) => Promise<OtpCode>
    previewOtp: (secret: string, config?: OtpConfig) => Promise<OtpCode>
    copy: (accountId: string) => Promise<void>
    copyUrl: (accountId: string) => Promise<void>
    setActiveRecipe: (accountId: string, recipeId?: string) => Promise<AccountWithSite>
    deleteRecipe: (accountId: string, recipeId: string) => Promise<AccountWithSite>
    updateRecipe: (input: AccountRecipeUpdateInput) => Promise<AccountWithSite>
  }
  identities: {
    list: (tabId?: string) => Promise<ReusableIdentityView[]>
    candidates: (tabId?: string) => Promise<IdentityImportCandidate[]>
    reveal: (identityId: string) => Promise<PasswordReveal>
    revealOtp: (identityId: string) => Promise<OtpSecretReveal>
    getOtp: (identityId: string) => Promise<OtpCode>
    create: (input: IdentityCreateInput) => Promise<ReusableIdentityView>
    update: (identityId: string, patch: IdentityUpdateInput) => Promise<ReusableIdentityView>
    remove: (identityId: string, mode: 'keep' | 'remove') => Promise<IdentityDeleteResult>
    importFrom: (input: IdentityImportInput) => Promise<ReusableIdentityView>
    applyToAccounts: (input: IdentityReferenceInput) => Promise<AccountWithSite[]>
    verify: (identityId: string) => Promise<IdentityVerifyState>
    verifyState: () => Promise<IdentityVerifyState>
    confirmVerify: () => Promise<IdentityVerifyState>
    cancelVerify: () => Promise<IdentityVerifyState>
  }
  login: {
    start: (input: LoginStartInput) => Promise<LoginViewState>
    startBatch: (accountIds: string[]) => Promise<LoginBatchState>
    cancelBatch: () => Promise<LoginBatchState>
    getBatchState: () => Promise<LoginBatchState | null>
    focusBatchAccount: (accountId: string) => Promise<'embedded' | 'external'>
    confirmManualComplete: (accountId: string) => Promise<void>
    close: () => Promise<void>
    retry: () => Promise<void>
    trustCurrentOrigin: () => Promise<void>
    focusBrowser: () => Promise<void>
    finishRecording: (name?: string) => Promise<RecipeDraftResult>
    recordingSaveStatus: () => Promise<RecordingSaveStatus>
    cancelRecording: () => Promise<void>
    undoRecordingStep: () => Promise<LoginViewState>
    pauseRecording: () => Promise<LoginViewState>
    resumeRecording: () => Promise<LoginViewState>
    testSelector: (input: SelectorTestInput) => Promise<SelectorTestResult>
    trialStart: (options?: { openTarget?: boolean; accountId?: string }) => Promise<TrialReport>
    trialContinue: () => Promise<TrialReport>
    trialCancel: (startedAt: number) => Promise<void>
    clearSession: (accountId: string) => Promise<void>
    getState: () => Promise<LoginViewState>
    setEmbeddedBounds: (bounds: EmbeddedBrowserBounds) => Promise<void>
    setEmbeddedActive: (accountId: string) => Promise<void>
    closeEmbeddedTabs: () => Promise<void>
    /** 账号页右侧「登录状态」栏的数据源。 */
    getAccountStatuses: () => Promise<AccountLoginStatus[]>
    /** 清除人工处理标记并立即重试单个账号。 */
    retryAccount: (accountId: string) => Promise<LoginBatchState>
    /** 清除人工处理标记并只启动一个批量任务重试多个账号。 */
    retryAccounts: (accountIds: string[]) => Promise<LoginBatchState>
    /** 只清除人工处理标记（人工已处理，不立刻重试）。 */
    clearManualHold: (accountId: string) => Promise<AccountLoginStatus[]>
    /** 移除一条登录状态记录（只清展示，不发起登录）。 */
    dismissAccountStatus: (accountId: string) => Promise<AccountLoginStatus[]>
    /** 清理已结束的登录状态记录（保留排队/进行中），返回被清理的条数。 */
    dismissFinishedAccountStatuses: () => Promise<number>
  }
  browser: {
    /** 当前前台浏览器窗口打开的页面；没有可识别的浏览器窗口时返回 null。 */
    currentPage: () => Promise<BrowserPageSnapshot | null>
    listTabs: () => Promise<EmbeddedBrowserTab[]>
    openUrl: (url: string) => Promise<EmbeddedBrowserTab>
    activate: (label: string) => Promise<void>
    close: (label: string) => Promise<void>
    navigate: (label: string, url: string) => Promise<EmbeddedBrowserTab>
    back: (label: string) => Promise<void>
    reload: (label: string) => Promise<void>
    setBounds: (label: string, bounds: EmbeddedBrowserBounds) => Promise<void>
    hideAll: () => Promise<void>
  }
  settings: {
    get: () => Promise<AppSettings>
    update: (settings: AppSettingsPatch) => Promise<AppSettings>
  }
  app: {
    getVersion: () => Promise<string>
    getAbout: () => Promise<AboutInfo>
    checkForUpdates: () => Promise<UpdateCheckResult>
    getUpdateState: () => Promise<AppUpdateState>
    downloadUpdate: () => Promise<AppUpdateState>
    cancelUpdate: () => Promise<AppUpdateState>
    installUpdate: () => Promise<void>
    getDataLocation: () => Promise<DataLocationInfo>
    chooseDataLocation: () => Promise<DataLocationChoiceResult | null>
    chooseRecordingDraftDirectory: () => Promise<string | null>
    /** 选择用于登录的浏览器可执行文件；取消返回 null。 */
    chooseBrowserExecutable: () => Promise<string | null>
    /** 读取当前生效的登录浏览器；读取失败返回 null。 */
    getDefaultBrowser: () => Promise<DefaultBrowserInfo | null>
    getBackupLocation: () => Promise<BackupLocationInfo>
    chooseBackupLocation: () => Promise<BackupLocationInfo | null>
    restoreDefaultBackupLocation: () => Promise<BackupLocationInfo>
    openBackupLocation: () => Promise<void>
    resolveDataLocationConflict: (
      directory: string,
      action: DataLocationConflictAction
    ) => Promise<DataLocationInfo>
    restoreDefaultDataLocation: () => Promise<DataLocationInfo>
    openDataLocation: () => Promise<void>
    openLogsDirectory: () => Promise<void>
    openRecordingDraftDirectory: () => Promise<void>
    openFailureLog: () => Promise<void>
    listLoginLogs: (query?: LoginLogQuery) => Promise<LoginLogEntry[]>
    listFailureLogs: () => Promise<LoginLogEntry[]>
    deleteLoginLogs: (ids: string[]) => Promise<LoginLogDeleteResult>
    listAppLogs: (limit?: number) => Promise<AppLogEntry[]>
    deleteAppLogs: (ids: string[]) => Promise<AppLogDeleteResult>
    clearAppLogs: () => Promise<AppLogClearResult>
    restart: () => Promise<void>
    reportActivity: () => void
    reportUiFailure: (input: {
      message: string
      context?: string
      durationMs?: number
    }) => Promise<void>
    clearAllData: () => Promise<void>
    openPrivacyFile: () => Promise<void>
  }
  network: {
    testProxy: (settings: ProxySettings) => Promise<ProxyTestResult>
  }
  data: {
    exportTab: (input: DataExportInput) => Promise<FileOperationResult>
    exportRecords: (input: AccountExportInput) => Promise<FileOperationResult>
    saveText: (input: {
      content: string
      fileName?: string
      extension?: 'csv' | 'json' | 'md'
    }) => Promise<FileOperationResult>
    openExportPath: (path: string) => Promise<void>
    revealExportPath: (path: string) => Promise<void>
    exportCsvTemplate: () => Promise<FileOperationResult>
    chooseCsv: (input: CsvImportInput) => Promise<CsvFileSelection | null>
    importCsv: (input: CsvImportSelectionInput) => Promise<ImportPreview | null>
    chooseDatabase: () => Promise<LocalDatabaseOpenSelection | null>
    openDatabasePath: (path: string) => Promise<LocalDatabaseOpenSelection | null>
    databaseShelf: () => Promise<DatabaseShelf>
    forgetRecentDatabase: (path: string) => Promise<void>
  databaseLibrary: () => Promise<DatabaseLibrary>
  bookmarkLibrary: () => Promise<BookmarkLibrary>
  openBookmarkFile: (path: string) => Promise<DataImportResult>
  openBookmarksFolder: () => Promise<void>
  pinDatabase: (input: { path: string; pinned: boolean }) => Promise<DatabaseLibrary>
    importDatabase: (
      input: LocalDatabaseImportInput
    ) => Promise<LocalDatabaseImportResult>
    chooseKdbx: () => Promise<KdbxSelection | null>
    importKdbx: (input: KdbxImportInput) => Promise<ImportPreview>
    chooseAutologin: () => Promise<AutologinSelection | null>
    importAutologin: (input: AutologinImportInput) => Promise<DataImportResult>
    importBookmarks: () => Promise<DataImportResult | null>
    commitImport: (input: ImportCommitInput) => Promise<DataImportResult>
    cancelImportPreview: (input: ImportPreviewCancelInput) => Promise<void>
    listBackups: () => Promise<BackupRecord[]>
    restoreBackup: (backupId: string) => Promise<void>
  }
  clipboard: {
    writeSecret: (value: string) => Promise<void>
  }
  bookmarks: {
    visit: (accountId: string) => Promise<BookmarkVisitResult>
  }
  windowControls: {
    updateTheme: (theme: {
      backgroundColor: string
      symbolColor: string
      height?: number
    }) => Promise<void>
  }
  events: {
    onVaultLocked: (callback: (event?: VaultLockedEvent) => void) => () => void
    onLoginState: (callback: (state: LoginViewState) => void) => () => void
    onLoginBatchState: (callback: (state: LoginBatchState) => void) => () => void
    onTrialProgress: (callback: (progress: TrialProgress) => void) => () => void
    onAccountLoginStatuses: (
      callback: (statuses: AccountLoginStatus[]) => void
    ) => () => void
    onBrowserTabs: (callback: (tabs: EmbeddedBrowserTab[]) => void) => () => void
    onBrowserNewWindow: (
      callback: (event: EmbeddedBrowserNewWindowEvent) => void
    ) => () => void
    onAccountBatchIconFetchProgress: (
      callback: (progress: AccountBatchIconFetchProgress) => void
    ) => () => void
    onUpdateState: (callback: (state: AppUpdateState) => void) => () => void
  }
}
