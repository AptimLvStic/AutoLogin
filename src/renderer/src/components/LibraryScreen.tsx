import {
  forwardRef,
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { Notify } from './Toast'
import { createPortal } from 'react-dom'
import {
  ArrowUpRight,
  ArchiveRestore,
  BarChart3,
  Bookmark,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsUpDown,
  Copy,
  Database,
  Eye,
  EyeOff,
  FileClock,
  FileText,
  Fingerprint,
  FolderOpen,
  Globe2,
  GripVertical,
  ImagePlus,
  KeyRound,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Maximize2,
  MoreHorizontal,
  MoveHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  ScrollText,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  UserRound,
  Wrench,
  X
} from 'lucide-react'
import {
  ACCOUNT_TAB_COLORS,
  DEFAULT_ACCOUNT_TAB_ID,
  GROUP_MAX_DEPTH,
  GROUP_PATH_SEPARATOR,
  UNGROUPED_GROUP_KEY,
  type AccountBatchIconFetchProgress,
  type AccountLoginStatus,
  type AccountTab,
  type AccountWithSite,
  type AppSettings,
  type AppUpdateState,
  type DataImportResult,
  type DeletedAccountWithSite,
  type GroupDefinition,
  type LoginBatchState,
  type LoginBrowser,
  type LoginStrategy,
  type LocalDatabaseOpenSelection,
  type LoginViewState,
  type RecipeStep,
  type SelectorTestResult,
  type Site,
  type VaultTabState
} from '@shared/types'
import { matchesKeyboardShortcut } from '@shared/shortcuts'
import { frontendTimeoutMs } from '@shared/timeouts'
import {
  collapseGroupSubtree,
  flattenGroupTree,
  groupLevel,
  groupParentPath,
  type GroupSummary
} from '@shared/group-tree'
import {
  ACCOUNT_TAG_KEYS,
  accountTags,
  type AccountTagKey
} from '@shared/tags'
import { useI18n } from '../i18n'
import databaseMarkUrl from '../assets/database-mark.png'
import type { InsightLibrary } from './AccountInsights'
import { AccountTabs } from './AccountTabs'
import { AccountTransferControls } from './AccountTransferControls'
import { DatabaseLibraryMenu } from './DatabaseLibraryMenu'
import { BookmarkLibraryMenu } from './BookmarkLibraryMenu'
import { OtpLiveCode } from './OtpLiveCode'
import { DatabaseShelf } from './DatabaseShelf'
import type { SettingsModule } from './SettingsPage'
import {
  BookmarkImportButton,
  BookmarkTransferControls
} from './BookmarkImportButton'
import { CollectionPageHeader } from './CollectionPageHeader'
import {
  CollectionSearchField,
  useCollectionSearch
} from './CollectionSearchField'
import { CollectionFilterSelect } from './CollectionFilterSelect'
import { ImportResultDialog } from './ImportResultDialog'
import { LoadingSpinner } from './LoadingSpinner'
import {
  emptyLogDateRange,
  LogDateFilter,
  matchesLogDateRange
} from './LogDateFilter'
import { LoginStatusRail, LoginStatusToolbarButton } from './LoginStatusRail'
import {
  ManualStepEditor,
  manualSelectorsToSteps,
  manualStepSelector,
  manualStepsAreComplete,
  normalizeManualSteps,
  selectorTestFieldForAction
} from './ManualStepEditor'
import { ConfirmDialog, Modal } from './Modal'
import { TrashConfirmDialog, TrashUndoToast } from './TrashConfirmDialog'
import { PageSizePicker } from './PageSizePicker'
import { SiteMark } from './SiteMark'

// PERF-09：页面级组件改为异步 chunk。账号列表首屏只保留列表骨架，
// 设置页 / 抽屉 / 日志 / 浏览器 / 洞察 / 导出等模块在真正打开时才下载。
const AccountDrawer = lazy(() =>
  import('./AccountDrawer').then((module) => ({ default: module.AccountDrawer }))
)
const AccountInsights = lazy(() =>
  import('./AccountInsights').then((module) => ({ default: module.AccountInsights }))
)
const AppLogsPage = lazy(() =>
  import('./AppLogsPage').then((module) => ({ default: module.AppLogsPage }))
)
const BrowserWorkspace = lazy(() =>
  import('./BrowserWorkspace').then((module) => ({ default: module.BrowserWorkspace }))
)
const DatabasePasswordDialog = lazy(() =>
  import('./DatabasePasswordDialog').then((module) => ({ default: module.DatabasePasswordDialog }))
)
const ExportDialog = lazy(() =>
  import('./ExportDialog').then((module) => ({ default: module.ExportDialog }))
)
const LoginLogsPage = lazy(() =>
  import('./LoginLogsPage').then((module) => ({ default: module.LoginLogsPage }))
)
const PasswordGenerator = lazy(() =>
  import('./PasswordGenerator').then((module) => ({ default: module.PasswordGenerator }))
)
const SettingsPage = lazy(() =>
  import('./SettingsPage').then((module) => ({ default: module.SettingsPage }))
)

type LibraryView =
  | 'accounts'
  | 'bookmarks'
  | 'insights'
  | 'browser'
  | 'tools'
  | 'passwordGenerator'
  | 'loginLogs'
  | 'appLogs'
  | 'trash'
  | 'settings'
type GroupDropPosition = 'before' | 'after' | 'inside'
type ColumnDropPosition = 'before' | 'after'
type DrawerState =
  | { mode: 'create'; siteId?: string }
  | {
      mode: 'edit'
      accountId: string
      focusField?: 'url' | 'username' | 'password'
    }
type AccountMenuState =
  {
    kind: 'account'
    account: AccountWithSite
    anchorX: number
    anchorY: number
    left: number
    top: number
  }
type AccountColumnSizing = 'content' | 'window' | 'manual'
type AccountPageSize = 10 | 20 | 50 | 100 | 200
const ACCOUNT_COLUMN_KEYS = ['username', 'group', 'updated', 'url'] as const
const ACCOUNT_PAGE_SIZES: AccountPageSize[] = [10, 20, 50, 100, 200]
type AccountColumnKey = (typeof ACCOUNT_COLUMN_KEYS)[number]
// 窗口变窄时按此顺序收起可选列，始终保留「站点」与「操作」两列。
const ACCOUNT_COLUMN_FIT_PRIORITY: AccountColumnKey[] = ['url', 'group', 'updated', 'username']
type AccountColumnResizeKey = 'site' | AccountColumnKey | 'actions'
const ACCOUNT_COLUMN_STORAGE_KEY = 'autologin.account.visibleColumns'
const ACCOUNT_COLUMN_ORDER_STORAGE_KEY = 'autologin.account.columnOrder'
const ACCOUNT_COLUMN_SIZING_STORAGE_KEY = 'autologin.account.columnSizing'
const ACCOUNT_COLUMN_WIDTH_STORAGE_KEY = 'autologin.account.columnWidths'
const ACCOUNT_ACTIVE_TAB_STORAGE_KEY = 'autologin.account.activeTab'
const BOOKMARK_ACTIVE_TAB_STORAGE_KEY = 'autologin.bookmark.activeTab'
const LOGIN_STATUS_RAIL_OPEN_STORAGE_KEY = 'autologin.login-status-rail.open'
const LOGIN_STATUS_RAIL_NARROW_QUERY = '(max-width: 1039px)'
const SESSION_CLEAR_UI_TIMEOUT_MS = frontendTimeoutMs('login:clear-session')
const ACCOUNT_COLUMN_DEFAULT_WIDTHS: Record<AccountColumnResizeKey, number> = {
  site: 250,
  username: 150,
  group: 90,
  updated: 96,
  url: 180,
  actions: 128
}
const ACCOUNT_COLUMN_MIN_WIDTHS: Record<AccountColumnResizeKey, number> = {
  site: 90,
  username: 58,
  group: 40,
  updated: 54,
  url: 68,
  actions: 84
}

function withSessionClearTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timeoutMs = SESSION_CLEAR_UI_TIMEOUT_MS
    const timer = window.setTimeout(
      () =>
        reject(
          new Error(
            `清除网站会话超时（已等待 ${Math.round(
              timeoutMs / 1000
            )} 秒），请关闭对应浏览器窗口后重试`
          )
        ),
      timeoutMs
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

/** 录制状态是"有/没有"的互斥状态，只用于筛选；行内标签只给已录制的账号挂。 */
type RecordingFilterTag = 'recorded' | 'unrecorded'
/** 两步验证同样是"有/没有"，只用于筛选，行内靠 2FA 徽标表达。 */
type OtpFilterTag = 'otp-on' | 'otp-off'
type AccountFilterTag = AccountTagKey | RecordingFilterTag | OtpFilterTag

const RECORDING_FILTER_TAGS: RecordingFilterTag[] = ['recorded', 'unrecorded']
const OTP_FILTER_TAGS: OtpFilterTag[] = ['otp-on', 'otp-off']
const ALL_FILTER_TAGS: AccountFilterTag[] = [
  ...ACCOUNT_TAG_KEYS,
  ...RECORDING_FILTER_TAGS,
  ...OTP_FILTER_TAGS
]

function isRecordingFilterTag(tag: AccountFilterTag): tag is RecordingFilterTag {
  return tag === 'recorded' || tag === 'unrecorded'
}

function isOtpFilterTag(tag: AccountFilterTag): tag is OtpFilterTag {
  return tag === 'otp-on' || tag === 'otp-off'
}

function isCompletionFilterTag(tag: AccountFilterTag): tag is AccountTagKey {
  return !isRecordingFilterTag(tag) && !isOtpFilterTag(tag)
}

function workflowStepCount(account: AccountWithSite): number {
  const activeRecipe = account.activeRecipeId
    ? account.recipes?.find((recipe) => recipe.id === account.activeRecipeId)?.recipe
    : account.site.recipe
  if (activeRecipe?.steps.length) return activeRecipe.steps.length
  return account.manualSteps?.length ?? 0
}

function siteDomain(startUrl: string): string {
  try {
    return new URL(startUrl).hostname.replace(/^www\./i, '')
  } catch {
    return startUrl.replace(/^https?:\/\//i, '').split('/')[0] ?? startUrl
  }
}

function batchManualStepsSignature(steps: RecipeStep[]): string {
  return JSON.stringify(
    steps.map((step) => ({
      type: step.type,
      selector: manualStepSelector(step).trim(),
      key: step.type === 'press' ? step.key.trim() : ''
    }))
  )
}

const ACCOUNT_COLUMN_TRACKS = {
  wide: {
    checkbox: '22px',
    site: 'minmax(190px, 1.45fr)',
    username: 'minmax(110px, 0.9fr)',
    group: 'minmax(82px, 0.62fr)',
    // 「最后更新」是整列最短的可读单元：14px 字号下中文约 97px、120% 字号中文约
    // 117px、英文约 121px、"2023-12-10 15:30" 约 110px。给 128px 下限并允许随实际
    // 文本增长（max-content），「适应窗口」模式下不再截断日期。
    updated: 'minmax(128px, max-content)',
    url: 'minmax(120px, 0.9fr)',
    actions: 'max-content'
  },
  medium: {
    checkbox: '20px',
    site: 'minmax(150px, 1.35fr)',
    username: 'minmax(92px, 0.88fr)',
    group: 'minmax(72px, 0.62fr)',
    updated: 'minmax(128px, max-content)',
    url: 'minmax(104px, 0.85fr)',
    actions: 'max-content'
  },
  compact: {
    checkbox: '20px',
    site: 'minmax(132px, 1.25fr)',
    username: 'minmax(72px, 0.78fr)',
    group: 'minmax(56px, 0.58fr)',
    updated: 'minmax(128px, max-content)',
    url: 'minmax(90px, 0.78fr)',
    actions: 'max-content'
  },
  narrow: {
    checkbox: '18px',
    site: 'minmax(110px, 1.2fr)',
    username: 'minmax(62px, 0.72fr)',
    group: 'minmax(48px, 0.52fr)',
    updated: 'minmax(128px, max-content)',
    url: 'minmax(70px, 0.72fr)',
    actions: 'max-content'
  }
} as const

type AccountColumnTrackKey = keyof (typeof ACCOUNT_COLUMN_TRACKS)['wide']

function accountColumnDensityForWidth(
  width: number
): keyof typeof ACCOUNT_COLUMN_TRACKS {
  if (width >= 1180) return 'wide'
  if (width >= 1040) return 'medium'
  if (width >= 620) return 'compact'
  return 'narrow'
}

function accountColumnTrackMinimum(track: string): number {
  if (track === 'max-content') return 0
  const minmax = /minmax\(\s*(\d+(?:\.\d+)?)px/i.exec(track)
  if (minmax) return Number(minmax[1])
  const fixed = /^(\d+(?:\.\d+)?)px$/i.exec(track.trim())
  return fixed ? Number(fixed[1]) : 0
}

function fittedAccountColumns(
  visibleColumns: Set<AccountColumnKey>,
  availableWidth: number
): Set<AccountColumnKey> {
  const columns = new Set(visibleColumns)
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return columns
  const tracks = ACCOUNT_COLUMN_TRACKS[accountColumnDensityForWidth(availableWidth)]
  const requiredWidth = (keys: Set<AccountColumnKey>): number => {
    const cells: AccountColumnTrackKey[] = [
      'checkbox',
      'site',
      ...keys,
      'actions'
    ]
    const minimum = cells.reduce((total, key) => {
      if (key === 'checkbox') return total + Number.parseFloat(tracks.checkbox)
      if (key === 'actions') return total + ACCOUNT_COLUMN_MIN_WIDTHS.actions
      return total + accountColumnTrackMinimum(tracks[key])
    }, 0)
    // 左右内边距 32px + 安全余量 24px（表头右缩进与滚动条占位）+ 列间距 12px。
    return minimum + 32 + 24 + 12 * (cells.length - 1)
  }
  while (columns.size > 0 && requiredWidth(columns) > availableWidth) {
    const drop = ACCOUNT_COLUMN_FIT_PRIORITY.find((key) => columns.has(key))
    if (!drop) break
    columns.delete(drop)
  }
  return columns
}
type Translate = (
  zhCN: string,
  en: string,
  zhTW: string,
  variables?: Record<string, string | number>
) => string

const UNGROUPED_KEY = UNGROUPED_GROUP_KEY
const ACCOUNT_SUBNAV_DEFAULT_WIDTH = 224
const ACCOUNT_SUBNAV_MIN_WIDTH = 148
const ACCOUNT_SUBNAV_MAX_WIDTH = 320
const ACCOUNT_SUBNAV_HIDE_THRESHOLD = 132

function accountColumnTemplate(
  visibleColumns: Set<AccountColumnKey>,
  columnOrder: readonly AccountColumnKey[],
  density: keyof typeof ACCOUNT_COLUMN_TRACKS,
  sizing: AccountColumnSizing,
  manualWidths: Record<AccountColumnResizeKey, number>,
  fitContentWidths: Record<AccountColumnResizeKey, number>
): string {
  if (sizing === 'content') {
    return [
      '22px',
      `${fitContentWidths.site}px`,
      ...columnOrder.filter((key) => visibleColumns.has(key)).map(
        (key) => `${fitContentWidths[key]}px`
      ),
      `${fitContentWidths.actions}px`
    ].join(' ')
  }
  const tracks = ACCOUNT_COLUMN_TRACKS[density]
  if (sizing === 'manual') {
    return [
      tracks.checkbox,
      `${manualWidths.site}px`,
      ...columnOrder.filter((key) => visibleColumns.has(key)).map(
        (key) => `${manualWidths[key]}px`
      ),
      `${manualWidths.actions}px`
    ].join(' ')
  }
  return [
    tracks.checkbox,
    tracks.site,
    ...columnOrder.filter((key) => visibleColumns.has(key)).map(
      (key) => tracks[key]
    ),
    tracks.actions
  ].join(' ')
}

function normalizeAccountColumnOrder(value: unknown): AccountColumnKey[] {
  const valid = Array.isArray(value)
    ? value.filter(
        (entry): entry is AccountColumnKey =>
          typeof entry === 'string' &&
          ACCOUNT_COLUMN_KEYS.includes(entry as AccountColumnKey)
      )
    : []
  return [
    ...new Set(valid),
    ...ACCOUNT_COLUMN_KEYS.filter((key) => !valid.includes(key))
  ]
}

function accountColumnOrderStyle(
  columnOrder: readonly AccountColumnKey[],
  key: AccountColumnResizeKey
): number {
  if (key === 'site') return 1
  if (key === 'actions') return columnOrder.length + 2
  const index = columnOrder.indexOf(key)
  return index < 0 ? columnOrder.length + 1 : index + 2
}

function measureAccountColumnWidths(
  header: HTMLElement,
  rows: HTMLElement[],
  visibleColumns: Set<AccountColumnKey>
): Record<AccountColumnResizeKey, number> {
  const widths = { ...ACCOUNT_COLUMN_DEFAULT_WIDTHS }
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:fixed;left:-10000px;top:0;display:flex;flex-direction:column;align-items:flex-start;width:max-content;visibility:hidden;pointer-events:none;'
  document.body.append(probe)

  const measure = (source: HTMLElement | null): number => {
    if (!source) return 0
    const clone = source.cloneNode(true) as HTMLElement
    clone
      .querySelectorAll('.account-column-resizer')
      .forEach((node) => node.remove())
    clone.style.cssText =
      'display:flex;width:max-content;min-width:0;max-width:none;align-items:center;'
    probe.append(clone)
    const width = clone.getBoundingClientRect().width
    clone.remove()
    return width
  }

  try {
    for (const key of ['site', ...ACCOUNT_COLUMN_KEYS, 'actions'] as const) {
      if (key !== 'site' && key !== 'actions' && !visibleColumns.has(key)) {
        continue
      }
      const cells = [
        header.querySelector<HTMLElement>(`[data-column-key="${key}"]`),
        ...rows.map((row) =>
          row.querySelector<HTMLElement>(`[data-column-key="${key}"]`)
        )
      ]
      const contentWidth = Math.max(0, ...cells.map(measure))
      const horizontalRoom = key === 'actions' ? 8 : 18
      widths[key] = Math.max(
        ACCOUNT_COLUMN_MIN_WIDTHS[key],
        Math.min(520, Math.ceil(contentWidth + horizontalRoom))
      )
    }
  } finally {
    probe.remove()
  }

  return widths
}

export function LibraryScreen({
  accounts: allAccounts,
  sites: allSites,
  settings,
  appVersion,
  updateState,
  batchState,
  loginState,
  recordingFinishRequest,
  onRefresh,
  onLock,
  vaultTabs,
  onUnlockTab,
  onLockTab,
  onVaultStatusChange,
  onStartBatch,
  onRecord,
  onRecordingFinishHandled,
  onDownloadUpdate,
  onCancelUpdate,
  onInstallUpdate,
  onCleared,
  notify,
  accountStatuses,
  onRetryAccountLogin,
  onClearAccountManualHold,
  onDismissAccountStatus,
  onDismissFinishedAccountStatuses
}: {
  accounts: AccountWithSite[]
  sites: Site[]
  settings: AppSettings
  appVersion: string
  updateState: AppUpdateState | null
  batchState: LoginBatchState | null
  loginState: LoginViewState | null
  recordingFinishRequest: number
  onRefresh: () => Promise<void>
  onLock: () => Promise<void>
  vaultTabs: VaultTabState[]
  onUnlockTab: (tabId: string, password: string) => Promise<void>
  onLockTab: (tabId: string) => Promise<void>
  onVaultStatusChange: () => Promise<void>
  onStartBatch: (accountIds: string[]) => Promise<boolean>
  onRecord: (
    account: AccountWithSite,
    options?: { replaceRecipeId?: string }
  ) => Promise<boolean>
  onRecordingFinishHandled: () => void
  onDownloadUpdate: () => Promise<void>
  onCancelUpdate: () => Promise<void>
  onInstallUpdate: () => Promise<void>
  onCleared: () => void
  notify: Notify
  accountStatuses: AccountLoginStatus[]
  onRetryAccountLogin: (accountId: string) => Promise<void>
  onClearAccountManualHold: (accountId: string) => Promise<void>
  onDismissAccountStatus: (accountId: string) => Promise<void>
  onDismissFinishedAccountStatuses: () => Promise<void>
}): React.JSX.Element {
  const { tr, language, locale, formatDate } = useI18n()
  // PERF-09：行内「最后更新」格式化回调保持引用稳定，配合 AccountListRow 的 memo
  // 避免翻页/勾选时每一行都因为新函数引用而重渲染。
  const rowFormatLastUsed = useCallback(
    (value?: string) => formatLastUsed(value, tr, formatDate),
    [formatDate, tr]
  )
  const [tabs, setTabs] = useState<AccountTab[]>([])
  const [accountTabId, setAccountTabId] = useState(() => {
    // 「启动时恢复上次打开的数据库」关掉时不采用上次的标签页，回落到默认库。
    if (settings.restoreLastDatabase === false) return ''
    const stored = window.localStorage.getItem(ACCOUNT_ACTIVE_TAB_STORAGE_KEY)
    return stored?.trim() || ''
  })
  const [bookmarkTabId, setBookmarkTabId] = useState(() =>
    settings.restoreLastDatabase === false
      ? ''
      : window.localStorage.getItem(BOOKMARK_ACTIVE_TAB_STORAGE_KEY)?.trim() || ''
  )
  const [importResult, setImportResult] = useState<DataImportResult | null>(null)
  const [createDatabaseOpen, setCreateDatabaseOpen] = useState(false)
  const [view, setView] = useState<LibraryView>('accounts')
  const activeTabId = view === 'bookmarks' ? bookmarkTabId : accountTabId
  const accountTabs = useMemo(
    () => tabs.filter((tab) => !tab.hidden && tab.source !== 'bookmarks'),
    [tabs]
  )
  const bookmarkTabs = useMemo(
    () => tabs.filter((tab) => !tab.hidden && tab.source === 'bookmarks'),
    [tabs]
  )
  const visibleTabs = view === 'bookmarks' ? bookmarkTabs : accountTabs
  const isAccountCollectionView = view === 'accounts' || view === 'bookmarks'
  const showDatabaseEmptyState =
    isAccountCollectionView && visibleTabs.length === 0
  const activeTab = useMemo(
    () => visibleTabs.find((tab) => tab.id === activeTabId) ?? null,
    [activeTabId, visibleTabs]
  )
  const lockedTabIds = useMemo(
    () => new Set(vaultTabs.filter((tab) => tab.locked).map((tab) => tab.id)),
    [vaultTabs]
  )
  const activeTabLocked = Boolean(activeTab && lockedTabIds.has(activeTab.id))
  const isLogView = view === 'loginLogs' || view === 'appLogs'
  const bookmarkTabIds = useMemo(
    () => new Set(bookmarkTabs.map((tab) => tab.id)),
    [bookmarkTabs]
  )
  const bookmarkAccounts = useMemo(
    () => allAccounts.filter((account) => bookmarkTabIds.has(account.tabId)),
    [allAccounts, bookmarkTabIds]
  )
  const bookmarkSites = useMemo(
    () => allSites.filter((site) => bookmarkTabIds.has(site.tabId)),
    [allSites, bookmarkTabIds]
  )
  const accounts = useMemo(
    () => allAccounts.filter((account) => account.tabId === activeTabId),
    [activeTabId, allAccounts]
  )
  // 统计页的数据库切换器：列出全部未隐藏的库（含书签库），锁定状态取自 vault 状态。
  const insightLibraries = useMemo<InsightLibrary[]>(
    () =>
      tabs
        .filter((tab) => !tab.hidden)
        .map((tab) => ({
          id: tab.id,
          name: tab.name,
          color: tab.color,
          source: tab.source,
          locked: lockedTabIds.has(tab.id),
          ...(tab.databaseFileName ? { fileName: tab.databaseFileName } : {})
        })),
    [lockedTabIds, tabs]
  )
  const sites = useMemo(
    () => allSites.filter((site) => site.tabId === activeTabId),
    [activeTabId, allSites]
  )
  const [groupFilter, setGroupFilter] = useState<string | null>(null)
  const [settingsModule, setSettingsModule] = useState<SettingsModule>('general')
  const sidebarCollapsed = true
  const [rowEntryEnabled, setRowEntryEnabled] = useState(true)
  const [search, setSearch] = useState('')
  const [searchExpanded, setSearchExpanded] = useState(false)
  const [statusFilter, setStatusFilter] = useState<Set<AccountFilterTag>>(
    () => new Set()
  )
  const [statusFilterOpen, setStatusFilterOpen] = useState(false)
  const [statusFilterAnchor, setStatusFilterAnchor] = useState({ left: 0, top: 0 })
  const [visibleAccountColumns, setVisibleAccountColumns] = useState<
    Set<AccountColumnKey>
  >(() => {
    try {
      const stored = window.localStorage.getItem(ACCOUNT_COLUMN_STORAGE_KEY)
      if (!stored) {
        return new Set<AccountColumnKey>(['username', 'group', 'updated'])
      }
      const values = JSON.parse(stored) as unknown
      if (!Array.isArray(values)) {
        return new Set<AccountColumnKey>(['username', 'group', 'updated'])
      }
      return new Set(
        values.filter(
          (value): value is AccountColumnKey =>
            typeof value === 'string' &&
            ACCOUNT_COLUMN_KEYS.includes(value as AccountColumnKey)
        )
      )
    } catch {
      return new Set<AccountColumnKey>(['username', 'group', 'updated'])
    }
  })
  const availableAccountColumnKeys = ACCOUNT_COLUMN_KEYS
  const [accountColumnOrder, setAccountColumnOrder] = useState<AccountColumnKey[]>(
    () => {
      try {
        const stored = window.localStorage.getItem(ACCOUNT_COLUMN_ORDER_STORAGE_KEY)
        return normalizeAccountColumnOrder(stored ? JSON.parse(stored) : null)
      } catch {
        return [...ACCOUNT_COLUMN_KEYS]
      }
    }
  )
  const [accountColumnWidths, setAccountColumnWidths] = useState<
    Record<AccountColumnResizeKey, number>
  >(() => {
    try {
      const stored = window.localStorage.getItem(ACCOUNT_COLUMN_WIDTH_STORAGE_KEY)
      const values = stored ? (JSON.parse(stored) as unknown) : null
      if (!values || typeof values !== 'object') return { ...ACCOUNT_COLUMN_DEFAULT_WIDTHS }
      const record = values as Record<string, unknown>
      return Object.fromEntries(
        Object.entries(ACCOUNT_COLUMN_DEFAULT_WIDTHS).map(([key, fallback]) => {
          const value = record[key]
          return [
            key,
            typeof value === 'number' && Number.isFinite(value)
              ? Math.max(
                  ACCOUNT_COLUMN_MIN_WIDTHS[key as AccountColumnResizeKey],
                  Math.min(520, value)
                )
              : fallback
          ]
        })
      ) as Record<AccountColumnResizeKey, number>
    } catch {
      return { ...ACCOUNT_COLUMN_DEFAULT_WIDTHS }
    }
  })
  const [accountFitContentWidths, setAccountFitContentWidths] = useState<
    Record<AccountColumnResizeKey, number>
  >(() => ({ ...ACCOUNT_COLUMN_DEFAULT_WIDTHS }))
  const [accountColumnSizing, setAccountColumnSizing] =
    useState<AccountColumnSizing>(() => {
      return 'window'
    })
  const [accountTableWidth, setAccountTableWidth] = useState(0)
  const [accountTableFrame, setAccountTableFrame] = useState<HTMLDivElement | null>(null)
  const [columnMenuOpen, setColumnMenuOpen] = useState(false)
  const [columnMenuPosition, setColumnMenuPosition] = useState({ left: 0, top: 0 })
  const [draggedColumnKey, setDraggedColumnKey] = useState<AccountColumnKey | null>(
    null
  )
  const [columnDropTarget, setColumnDropTarget] = useState<{
    key: AccountColumnKey
    position: ColumnDropPosition
  } | null>(null)
  const [groupSearch, setGroupSearch] = useState('')
  const [groupSearchOpen, setGroupSearchOpen] = useState(false)
  const groupSearchWrapRef = useRef<HTMLDivElement>(null)
  const groupSearchToggleRef = useRef<HTMLButtonElement>(null)
  const groupSearchInputRef = useRef<HTMLInputElement>(null)

  // 分组筛选框：点标题行的小按钮展开，点击空白处或按 Esc 收起。
  useEffect(() => {
    if (!groupSearchOpen) return
    const frame = window.requestAnimationFrame(() => {
      groupSearchInputRef.current?.focus()
      groupSearchInputRef.current?.select()
    })
    const handlePointerDown = (event: MouseEvent): void => {
      const target = event.target as Node | null
      if (!target) return
      if (groupSearchWrapRef.current?.contains(target)) return
      if (groupSearchToggleRef.current?.contains(target)) return
      setGroupSearchOpen(false)
      setGroupSearch('')
    }
    document.addEventListener('mousedown', handlePointerDown)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('mousedown', handlePointerDown)
    }
  }, [groupSearchOpen])
  const [collapsedGroupPaths, setCollapsedGroupPaths] = useState<Set<string>>(() => {
    try {
      const stored = window.localStorage.getItem('autologin.account.groups.collapsedPaths')
      const values = stored ? (JSON.parse(stored) as unknown) : []
      return new Set(
        Array.isArray(values)
          ? values.filter((value): value is string => typeof value === 'string')
          : []
      )
    } catch {
      return new Set()
    }
  })
  const [accountSubnavWidth, setAccountSubnavWidth] = useState(() => {
    const savedValue = window.localStorage.getItem('autologin.account.subnav.width')
    const saved = savedValue === null ? Number.NaN : Number(savedValue)
    return Number.isFinite(saved)
      ? Math.max(ACCOUNT_SUBNAV_MIN_WIDTH, Math.min(ACCOUNT_SUBNAV_MAX_WIDTH, saved))
      : ACCOUNT_SUBNAV_DEFAULT_WIDTH
  })
  const [accountSubnavHidden, setAccountSubnavHidden] = useState(
    () => window.localStorage.getItem('autologin.account.subnav.hidden') === '1'
  )
  const [groupDefinitionState, setGroupDefinitionState] = useState<{
    tabId: string
    groups: GroupDefinition[]
  }>({ tabId: '', groups: [] })
  const groupDefinitions =
    groupDefinitionState.tabId === activeTabId ? groupDefinitionState.groups : []
  const [deletedAccounts, setDeletedAccounts] = useState<DeletedAccountWithSite[]>([])
  const [trashSection, setTrashSection] = useState<'accounts' | 'bookmarks'>(
    'accounts'
  )
  const sectionDeletedAccounts = useMemo(
    () =>
      deletedAccounts.filter((record) =>
        trashSection === 'bookmarks'
          ? record.source === 'bookmarks'
          : record.source !== 'bookmarks'
      ),
    [deletedAccounts, trashSection]
  )
  const {
    searchInput: trashSearchInput,
    search: trashSearch,
    searchRef: trashSearchRef,
    setSearchInput: setTrashSearchInput,
    clearSearch: clearTrashSearch
  } = useCollectionSearch(language)
  const [trashDateRange, setTrashDateRange] = useState(emptyLogDateRange)
  const [trashGroup, setTrashGroup] = useState('all')
  const [trashSource, setTrashSource] = useState('all')
  const [groupCreateState, setGroupCreateState] = useState<{
    parent: GroupSummary | null
  } | null>(null)
  const [groupCreateName, setGroupCreateName] = useState('')
  const [groupCreateError, setGroupCreateError] = useState('')
  const [groupCreateBusy, setGroupCreateBusy] = useState(false)
  const [accountMenu, setAccountMenu] = useState<AccountMenuState | null>(null)
  const [tabMenu, setTabMenu] = useState<{
    tab: AccountTab
    left: number
    top: number
  } | null>(null)
  const [tabDeletePrompt, setTabDeletePrompt] = useState<{
    tab: AccountTab
    accountCount: number
    latestBackupPath: string | null
    backup: boolean
    busy: boolean
  } | null>(null)
  const [renameTabTarget, setRenameTabTarget] = useState<AccountTab | null>(null)
  const [renameTabValue, setRenameTabValue] = useState('')
  const [tabBusy, setTabBusy] = useState(false)
  const [databaseOpenRequest, setDatabaseOpenRequest] = useState(0)
  const [openSelectionRequest, setOpenSelectionRequest] = useState<{
    nonce: number
    selection: LocalDatabaseOpenSelection
  } | null>(null)
  const databaseMoreButtonRef = useRef<HTMLButtonElement | null>(null)
  const [missingTabFileTarget, setMissingTabFileTarget] =
    useState<AccountTab | null>(null)
  const [restoringAccountId, setRestoringAccountId] = useState<string | null>(null)
  const [trashSelection, setTrashSelection] = useState<Set<string>>(() => new Set())
  const [purgeTargets, setPurgeTargets] = useState<string[] | null>(null)
  const [trashActionBusy, setTrashActionBusy] = useState(false)
  const [trashPageSize, setTrashPageSize] = useState<AccountPageSize>(20)
  const [trashPage, setTrashPage] = useState(1)
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set())
  const [accountPageSize, setAccountPageSize] = useState<AccountPageSize>(20)
  // 登录状态面板 v3：展开态持久化；窗口 <1040px 时退化为覆盖抽屉。
  const [loginRailOpen, setLoginRailOpen] = useState(() => {
    try {
      return (
        window.localStorage.getItem(LOGIN_STATUS_RAIL_OPEN_STORAGE_KEY) === '1'
      )
    } catch {
      return false
    }
  })
  const [loginRailNarrow, setLoginRailNarrow] = useState(false)
  const effectiveVisibleAccountColumns = useMemo(
    () =>
      accountColumnSizing === 'window' &&
      !(loginRailOpen && !loginRailNarrow && view === 'accounts')
        ? fittedAccountColumns(visibleAccountColumns, accountTableWidth)
        : visibleAccountColumns,
    [
      accountColumnSizing,
      accountTableWidth,
      loginRailNarrow,
      loginRailOpen,
      view,
      visibleAccountColumns
    ]
  )

  useEffect(() => {
    try {
      window.localStorage.setItem(
        LOGIN_STATUS_RAIL_OPEN_STORAGE_KEY,
        loginRailOpen ? '1' : '0'
      )
    } catch {
      // 存储被禁用时只丢失记忆，不影响面板。
    }
  }, [loginRailOpen])

  useEffect(() => {
    const query = window.matchMedia?.(LOGIN_STATUS_RAIL_NARROW_QUERY)
    if (!query) return
    const sync = (): void => setLoginRailNarrow(query.matches)
    sync()
    query.addEventListener('change', sync)
    return () => query.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    if (view !== 'accounts') return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (matchesKeyboardShortcut(event, 'Ctrl+J')) {
        event.preventDefault()
        setLoginRailOpen((current) => !current)
        return
      }
      if (event.key === 'Escape') setLoginRailOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [view])

  const loginRailPendingCount = useMemo(
    () =>
      accountStatuses.filter(
        (status) => status.state === 'failed' || status.state === 'needs_action'
      ).length,
    [accountStatuses]
  )
  const accountSort: AccountSortKey = 'recent'
  const [exportOpen, setExportOpen] = useState(false)
  const [exportTargets, setExportTargets] = useState<string[] | null>(null)
  const [accountPage, setAccountPage] = useState(1)
  const [drawer, setDrawer] = useState<DrawerState | null>(null)
  const [draggedGroupPath, setDraggedGroupPath] = useState<string | null>(null)
  const [groupDropTarget, setGroupDropTarget] = useState<{
    path: string
    position: GroupDropPosition
  } | null>(null)
  const [settledGroupPath, setSettledGroupPath] = useState<string | null>(null)
  const [groupMenu, setGroupMenu] = useState<{
    group: GroupSummary
    left: number
    top: number
  } | null>(null)
  const [renameGroupTarget, setRenameGroupTarget] = useState<GroupSummary | null>(null)
  const [renameGroupValue, setRenameGroupValue] = useState('')
  const [deleteGroupTarget, setDeleteGroupTarget] = useState<GroupSummary | null>(null)
  const [groupActionBusy, setGroupActionBusy] = useState(false)
  const [batchStrategyOpen, setBatchStrategyOpen] = useState(false)
  const [batchStrategy, setBatchStrategy] = useState<LoginStrategy>('auto')
  const [batchBrowser, setBatchBrowser] = useState<LoginBrowser>('standalone')
  /** 批量改「自动提交」：keep = 不动，on/off = 统一改成开/关。 */
  const [batchAutoSubmit, setBatchAutoSubmit] = useState<'keep' | 'on' | 'off'>('keep')
  /** 批量改「纯净浏览器模式」：keep = 不动，on/off = 统一改成开/关。 */
  const [batchPureBrowserMode, setBatchPureBrowserMode] = useState<'keep' | 'on' | 'off'>(
    'keep'
  )
  const [batchSteps, setBatchSteps] = useState<RecipeStep[]>([])
  const [batchStepTests, setBatchStepTests] = useState<
    Record<string, SelectorTestResult>
  >({})
  const [batchStepTesting, setBatchStepTesting] = useState<string | null>(null)
  const [batchStrategyError, setBatchStrategyError] = useState('')
  const [batchStrategyBusy, setBatchStrategyBusy] = useState(false)
  const [batchSessionClearConfirm, setBatchSessionClearConfirm] = useState(false)
  const [batchSessionClearBusy, setBatchSessionClearBusy] = useState(false)
  const [batchIcon, setBatchIcon] = useState<string | null>(null)
  const [batchIconBusy, setBatchIconBusy] = useState(false)
  const [batchIconFetchBusy, setBatchIconFetchBusy] = useState(false)
  const [batchIconFetchProgress, setBatchIconFetchProgress] =
    useState<AccountBatchIconFetchProgress | null>(null)
  const [batchIconFetchCancelBusy, setBatchIconFetchCancelBusy] = useState(false)
  const [duplicateBusy, setDuplicateBusy] = useState(false)
  const [accountClipboardIds, setAccountClipboardIds] = useState<string[]>([])
  const [keyboardDuplicateBusy, setKeyboardDuplicateBusy] = useState(false)
  const [bookmarkBatchOpenBusy, setBookmarkBatchOpenBusy] = useState(false)
  const [manualRefreshing, setManualRefreshing] = useState(false)
  const [deleteSelectedOpen, setDeleteSelectedOpen] = useState(false)
  const [deleteClearSession, setDeleteClearSession] = useState(true)
  const [trashUndo, setTrashUndo] = useState<{ ids: string[]; count: number } | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const statusFilterButtonRef = useRef<HTMLButtonElement>(null)
  const statusFilterPanelRef = useRef<HTMLDivElement>(null)
  const selectAllRef = useRef<HTMLInputElement>(null)
  const selectionAnchorRef = useRef<string | null>(null)
  const trashSelectAllRef = useRef<HTMLInputElement>(null)
  const groupCreateInputRef = useRef<HTMLInputElement>(null)
  const batchIconInputRef = useRef<HTMLInputElement>(null)
  const columnMenuRef = useRef<HTMLDivElement>(null)
  const accountMenuRef = useRef<HTMLDivElement>(null)
  const columnResizeCleanupRef = useRef<(() => void) | null>(null)
  const columnDragCleanupRef = useRef<(() => void) | null>(null)
  const groupDragCleanupRef = useRef<(() => void) | null>(null)
  const suppressColumnClickRef = useRef(false)
  const suppressGroupClickRef = useRef(false)
  const accountListRef = useRef<HTMLElement>(null)
  const accountTableScrollRef = useRef<HTMLDivElement>(null)
  const accountTableScrollTimerRef = useRef<number | null>(null)
  const accountLayoutRef = useRef<HTMLDivElement>(null)
  const draggedGroupPathRef = useRef<string | null>(null)
  const subnavResizeRef = useRef<{
    startX: number
    startWidth: number
    latestWidth: number
    pendingWidth: number
    frameId: number | null
  } | null>(null)
  const subnavResizeCleanupRef = useRef<(() => void) | null>(null)
  const subnavResizeMovedRef = useRef(false)
  const suppressSubnavToggleRef = useRef(false)

  const groups = useMemo<GroupSummary[]>(() => {
    const grouped = new Map<string, GroupSummary>()
    const ensureGroup = (path: string, name?: string): GroupSummary => {
      const current = grouped.get(path) ?? {
        key: path,
        name: name || path.split(GROUP_PATH_SEPARATOR).at(-1) || path,
        actualName: path,
        parentPath: groupParentPath(path),
        level: groupLevel(path),
        count: 0,
        accounts: []
      }
      grouped.set(path, current)
      return current
    }
    for (const definition of groupDefinitions) {
      if (definition.tabId !== activeTabId) continue
      ensureGroup(definition.path, definition.name)
    }
    for (const site of sites) {
      const actualName = site.group?.trim() || null
      if (!actualName) continue
      ensureGroup(actualName)
    }
    for (const account of accounts) {
      const actualName = account.site.group?.trim() || null
      const key = actualName ?? UNGROUPED_KEY
      const current =
        key === UNGROUPED_KEY
          ? grouped.get(key) ?? {
              key,
              name: tr('未分组', 'Ungrouped', '未分組'),
              actualName: null,
              parentPath: null,
              level: 1,
              count: 0,
              accounts: []
            }
          : ensureGroup(key)
      current.accounts.push(account)
      current.count += 1
      grouped.set(key, current)
    }
    if (!grouped.has(UNGROUPED_KEY)) {
      grouped.set(UNGROUPED_KEY, {
        key: UNGROUPED_KEY,
        name: tr('未分组', 'Ungrouped', '未分組'),
        actualName: null,
        parentPath: null,
        level: 1,
        count: 0,
        accounts: []
      })
    }

    const scopedGroupOrder =
      settings.groupOrders?.[activeTabId] ??
      (activeTabId === DEFAULT_ACCOUNT_TAB_ID ? settings.groupOrder : [])
    const order = new Map(scopedGroupOrder.map((name, index) => [name, index]))
    const values = [...grouped.values()].map((group) => ({
      ...group,
      accounts: [...group.accounts].sort(compareAccounts)
    }))
    return flattenGroupTree(values, order, language)
  }, [
    accounts,
    activeTabId,
    groupDefinitions,
    language,
    settings.groupOrder,
    settings.groupOrders,
    sites,
    tr
  ])
  const namedGroups = useMemo(
    () => groups.filter((group) => group.actualName !== null),
    [groups]
  )
  const groupTotals = useMemo(() => {
    const totals = new Map<string, number>()
    for (const group of namedGroups) {
      const path = group.actualName
      if (!path) continue
      let total = 0
      for (const candidate of namedGroups) {
        const candidatePath = candidate.actualName
        if (!candidatePath) continue
        if (
          candidatePath === path ||
          candidatePath.startsWith(`${path}${GROUP_PATH_SEPARATOR}`)
        ) {
          total += candidate.count
        }
      }
      totals.set(path, total)
    }
    return totals
  }, [namedGroups])
  const groupsWithChildren = useMemo(
    () =>
      new Set(
        namedGroups
          .map((group) => group.actualName)
          .filter((path): path is string => Boolean(path) && groups.some(
            (candidate) => candidate.parentPath === path
          ))
      ),
    [groups, namedGroups]
  )
  const allGroupsCollapsed = useMemo(
    () =>
      groupsWithChildren.size > 0 &&
      [...groupsWithChildren].every((path) => collapsedGroupPaths.has(path)),
    [collapsedGroupPaths, groupsWithChildren]
  )
  const visibleTreeGroups = useMemo(
    () => {
      const query = groupSearch.trim().toLocaleLowerCase(language)
      if (query) {
        const matchingPaths = new Set<string>()
        for (const group of groups) {
          if (!group.actualName) {
            if (group.name.toLocaleLowerCase(language).includes(query)) {
              matchingPaths.add('')
            }
            continue
          }
          if (
            !group.actualName.toLocaleLowerCase(language).includes(query) &&
            !group.name.toLocaleLowerCase(language).includes(query)
          ) {
            continue
          }
          const segments = group.actualName.split(GROUP_PATH_SEPARATOR)
          for (let index = 1; index <= segments.length; index += 1) {
            matchingPaths.add(segments.slice(0, index).join(GROUP_PATH_SEPARATOR))
          }
        }
        return groups.filter(
          (group) => !group.actualName || matchingPaths.has(group.actualName)
        )
      }
      return groups.filter((group) => {
        if (!group.actualName) return true
        const segments = group.actualName.split(GROUP_PATH_SEPARATOR)
        return segments
          .slice(0, -1)
          .every(
            (_, index) =>
              !collapsedGroupPaths.has(
                segments.slice(0, index + 1).join(GROUP_PATH_SEPARATOR)
              )
          )
      })
    },
    [collapsedGroupPaths, groupSearch, groups, language]
  )

  const currentGroup = groupFilter
    ? groups.find((group) => group.key === groupFilter) ?? null
    : null
  const currentBreadcrumb = useMemo(() => {
    if (!currentGroup) {
      return [
        {
          label:
            view === 'bookmarks'
              ? tr('全部书签', 'All bookmarks', '全部書籤')
              : tr('全部账号', 'All accounts', '全部帳號'),
          path: null as string | null
        }
      ]
    }
    if (!currentGroup.actualName) {
      return [
        {
          label: tr('未分组', 'Ungrouped', '未分組'),
          path: null as string | null
        }
      ]
    }
    const segments = currentGroup.actualName.split(GROUP_PATH_SEPARATOR).filter(Boolean)
    return segments.map((label, index) => ({
      label,
      path: segments.slice(0, index + 1).join(GROUP_PATH_SEPARATOR)
    }))
  }, [currentGroup, tr, view])
  const baseFilteredAccounts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase(language)
    return accounts
      .filter((account) => {
        if (groupFilter) {
          const accountGroup = groupKeyFor(account)
          const isDirect = accountGroup === groupFilter
          const isDescendant =
            groupFilter !== UNGROUPED_KEY &&
            accountGroup.startsWith(`${groupFilter}${GROUP_PATH_SEPARATOR}`)
          if (!isDirect && !isDescendant) return false
        }
        if (!query) return true
        return [
          account.label,
          account.username,
          account.site.name,
          account.site.startUrl,
          account.site.group ?? ''
        ]
          .join(' ')
          .toLocaleLowerCase(language)
          .includes(query)
      })
      .sort((left, right) => {
        if (query) {
          const leftScore = accountSearchScore(left, query)
          const rightScore = accountSearchScore(right, query)
          if (leftScore !== rightScore) return leftScore - rightScore
        }
        return compareAccountsBy(left, right, accountSort)
      })
  }, [accountSort, accounts, groupFilter, language, search])
  const accountStatusTags = useMemo(() => {
    const tagsByAccount = new Map<string, AccountFilterTag[]>()
    if (view !== 'accounts') return tagsByAccount
    for (const account of baseFilteredAccounts) {
      tagsByAccount.set(account.id, [
        ...accountTags(account.site, account),
        workflowStepCount(account) > 0 ? 'recorded' : 'unrecorded',
        account.hasOtp ? 'otp-on' : 'otp-off'
      ])
    }
    return tagsByAccount
  }, [baseFilteredAccounts, view])
  const statusFilterCounts = useMemo(() => {
    const counts: Record<AccountFilterTag, number> = {
      'needs-url': 0,
      'needs-username': 0,
      'needs-password': 0,
      recorded: 0,
      unrecorded: 0,
      'otp-on': 0,
      'otp-off': 0
    }
    for (const tags of accountStatusTags.values()) {
      for (const tag of tags) counts[tag] += 1
    }
    return counts
  }, [accountStatusTags])
  const incompleteAccountCount = useMemo(
    () =>
      [...accountStatusTags.values()].filter((tags) =>
        tags.some((tag) => isCompletionFilterTag(tag))
      ).length,
    [accountStatusTags]
  )
  const statusFilterVisible = view === 'accounts'
  const filteredAccounts = useMemo(() => {
    if (view !== 'accounts' || statusFilter.size === 0) {
      return baseFilteredAccounts
    }
    return baseFilteredAccounts.filter((account) =>
      (accountStatusTags.get(account.id) ?? []).some((tag) =>
        statusFilter.has(tag)
      )
    )
  }, [accountStatusTags, baseFilteredAccounts, statusFilter, view])

  const accountPageCount = Math.max(
    1,
    Math.ceil(filteredAccounts.length / accountPageSize)
  )
  const currentAccountPage = Math.min(accountPage, accountPageCount)
  const pagedAccounts = useMemo(
    () =>
      filteredAccounts.slice(
        (currentAccountPage - 1) * accountPageSize,
        currentAccountPage * accountPageSize
      ),
    [accountPageSize, currentAccountPage, filteredAccounts]
  )
  const visibleSelectedIds = useMemo(
    () =>
      filteredAccounts.filter((account) => selectedIds.has(account.id)).map((account) => account.id),
    [filteredAccounts, selectedIds]
  )

  // 从登录状态面板「定位进行中」跳到账号列表里的同一行；行不在当前分页时先翻页。
  function locateAccountFromStatusRail(accountId: string): void {
    const index = filteredAccounts.findIndex((account) => account.id === accountId)
    if (index >= 0) setAccountPage(Math.floor(index / accountPageSize) + 1)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const row = accountListRef.current?.querySelector<HTMLElement>(
          `.account-row[data-account-id="${accountId}"]`
        )
        if (!row) return
        row.scrollIntoView({ block: 'center' })
        row.focus({ preventScroll: true })
      })
    })
  }
  const trashGroupOptions = useMemo(() => {
    const values = new Set<string>()
    for (const record of sectionDeletedAccounts) {
      values.add(trashGroupKey(record))
    }
    return [...values].sort((left, right) => {
      if (left === '__ungrouped__') return 1
      if (right === '__ungrouped__') return -1
      return left.localeCompare(right, language)
    })
  }, [language, sectionDeletedAccounts])
  const trashSourceOptions = useMemo(() => {
    const values = new Set<string>()
    for (const record of sectionDeletedAccounts) {
      values.add(record.tabName.trim() || record.tabId)
    }
    return [...values].sort((left, right) => left.localeCompare(right, language))
  }, [language, sectionDeletedAccounts])
  const normalizedTrashSearch = trashSearch
  const visibleDeletedAccounts = useMemo(
    () =>
      sectionDeletedAccounts.filter((record) => {
        if (normalizedTrashSearch) {
          const haystack = [
            record.site.name,
            record.username,
            displayGroup(record, tr),
            record.tabName
          ]
            .join(' ')
            .toLocaleLowerCase(language)
          if (!haystack.includes(normalizedTrashSearch)) return false
        }
        if (!matchesLogDateRange(record.deletedAt, trashDateRange)) return false
        if (trashGroup !== 'all' && trashGroupKey(record) !== trashGroup) return false
        if (
          trashSource !== 'all' &&
          (record.tabName.trim() || record.tabId) !== trashSource
        ) {
          return false
        }
        return true
      }),
    [
      language,
      normalizedTrashSearch,
      sectionDeletedAccounts,
      trashDateRange,
      trashGroup,
      trashSource,
      tr
    ]
  )
  const trashPageCount = Math.max(
    1,
    Math.ceil(visibleDeletedAccounts.length / trashPageSize)
  )
  const currentTrashPage = Math.min(trashPage, trashPageCount)
  const pagedDeletedAccounts = useMemo(
    () =>
      visibleDeletedAccounts.slice(
        (currentTrashPage - 1) * trashPageSize,
        currentTrashPage * trashPageSize
      ),
    [currentTrashPage, trashPageSize, visibleDeletedAccounts]
  )
  const trashPageSelectedCount = pagedDeletedAccounts.filter((account) =>
    trashSelection.has(account.id)
  ).length
  const allTrashPageSelected =
    pagedDeletedAccounts.length > 0 &&
    trashPageSelectedCount === pagedDeletedAccounts.length
  const someTrashPageSelected =
    trashPageSelectedCount > 0 && !allTrashPageSelected
  const pageSelectedIds = useMemo(
    () => pagedAccounts.filter((account) => selectedIds.has(account.id)).map((account) => account.id),
    [pagedAccounts, selectedIds]
  )
  const allPageSelected =
    pagedAccounts.length > 0 && pageSelectedIds.length === pagedAccounts.length
  const somePageSelected = pageSelectedIds.length > 0 && !allPageSelected
  const selectedAccountCount = selectedIds.size
  const selectedAccounts = useMemo(
    () => accounts.filter((account) => selectedIds.has(account.id)),
    [accounts, selectedIds]
  )
  const drawerAccount =
    drawer?.mode === 'edit'
      ? accounts.find((account) => account.id === drawer.accountId) ?? null
      : null
  const accountEditorOpen = Boolean(
    drawer && (drawer.mode === 'create' || drawerAccount)
  )
  const accountGridStyle = useMemo(
    () =>
      ({
        '--account-columns-wide': accountColumnTemplate(
          effectiveVisibleAccountColumns,
          accountColumnOrder,
          'wide',
          accountColumnSizing,
          accountColumnWidths,
          accountFitContentWidths
        ),
        '--account-columns-medium': accountColumnTemplate(
          effectiveVisibleAccountColumns,
          accountColumnOrder,
          'medium',
          accountColumnSizing,
          accountColumnWidths,
          accountFitContentWidths
        ),
        '--account-columns-compact': accountColumnTemplate(
          effectiveVisibleAccountColumns,
          accountColumnOrder,
          'compact',
          accountColumnSizing,
          accountColumnWidths,
          accountFitContentWidths
        ),
        '--account-columns-narrow': accountColumnTemplate(
          effectiveVisibleAccountColumns,
          accountColumnOrder,
          'narrow',
          accountColumnSizing,
          accountColumnWidths,
          accountFitContentWidths
        )
      }) as React.CSSProperties,
    [
      accountFitContentWidths,
      accountColumnOrder,
      accountColumnSizing,
      accountColumnWidths,
      effectiveVisibleAccountColumns
    ]
  )

  useEffect(() => {
    if (!accountTableFrame || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0
      setAccountTableWidth((current) =>
        Math.abs(current - width) < 1 ? current : width
      )
    })
    observer.observe(accountTableFrame)
    return () => observer.disconnect()
  }, [accountTableFrame])

  useEffect(() => {
    let cancelled = false
    void Promise.all([
      window.autologin.tabs.list(),
      window.autologin.accounts.listDeleted()
    ])
      .then(([nextTabs, nextDeleted]) => {
        if (cancelled) return
        setTabs(nextTabs)
        const nextAccountTabs = nextTabs.filter(
          (tab) => !tab.hidden && tab.source !== 'bookmarks'
        )
        if (!nextAccountTabs.some((tab) => tab.id === accountTabId)) {
          setAccountTabId(
            nextAccountTabs.find((tab) => tab.id === DEFAULT_ACCOUNT_TAB_ID)?.id ??
              nextAccountTabs[0]?.id ??
              ''
          )
        }
        const nextBookmarkTabs = nextTabs.filter(
          (tab) => !tab.hidden && tab.source === 'bookmarks'
        )
        if (!nextBookmarkTabs.some((tab) => tab.id === bookmarkTabId)) {
          setBookmarkTabId(nextBookmarkTabs[0]?.id ?? '')
        }
        setDeletedAccounts(nextDeleted)
      })
      .catch(() => {
        if (cancelled) return
        setTabs([])
        setDeletedAccounts([])
      })
    return () => {
      cancelled = true
    }
  }, [accountTabId, activeTabId, bookmarkTabId])

  useEffect(() => {
    let cancelled = false
    setGroupFilter(null)
    setSearch('')
    setSelectedIds(new Set())
    selectionAnchorRef.current = null
    setDrawer(null)
    setGroupDefinitionState({ tabId: activeTabId, groups: [] })
    if (!activeTabId) {
      return () => {
        cancelled = true
      }
    }
    void window.autologin.groups
      .list(activeTabId)
      .then((nextGroups) => {
        if (!cancelled) {
          setGroupDefinitionState({ tabId: activeTabId, groups: nextGroups })
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGroupDefinitionState({ tabId: activeTabId, groups: [] })
        }
      })
    return () => {
      cancelled = true
    }
  }, [activeTabId])

  useEffect(() => {
    if (accountTabId) {
      window.localStorage.setItem(ACCOUNT_ACTIVE_TAB_STORAGE_KEY, accountTabId)
    } else {
      window.localStorage.removeItem(ACCOUNT_ACTIVE_TAB_STORAGE_KEY)
    }
  }, [accountTabId])

  useEffect(() => {
    if (bookmarkTabId) {
      window.localStorage.setItem(BOOKMARK_ACTIVE_TAB_STORAGE_KEY, bookmarkTabId)
    } else {
      window.localStorage.removeItem(BOOKMARK_ACTIVE_TAB_STORAGE_KEY)
    }
  }, [bookmarkTabId])

  useEffect(() => {
    setSelectedIds((current) => {
      const accountIds = new Set(accounts.map((account) => account.id))
      const next = new Set([...current].filter((id) => accountIds.has(id)))
      return next.size === current.size ? current : next
    })
  }, [accounts])

  useEffect(() => {
    setTrashSelection((current) => {
      const available = new Set(
        visibleDeletedAccounts.map((account) => account.id)
      )
      const next = new Set([...current].filter((id) => available.has(id)))
      return next.size === current.size ? current : next
    })
  }, [visibleDeletedAccounts])

  useEffect(() => {
    if (view !== 'trash') return
    let cancelled = false
    void window.autologin.accounts.listDeleted().then((next) => {
      if (!cancelled) setDeletedAccounts(next)
    })
    return () => {
      cancelled = true
    }
  }, [view])

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = somePageSelected
    }
  }, [somePageSelected])

  useEffect(() => {
    setAccountPage(1)
  }, [accountPageSize, activeTabId, groupFilter, search])

  useEffect(() => {
    if (trashSelectAllRef.current) {
      trashSelectAllRef.current.indeterminate = someTrashPageSelected
    }
  }, [someTrashPageSelected])

  useEffect(() => {
    setTrashPage(1)
  }, [
    trashDateRange,
    trashGroup,
    trashPageSize,
    trashSearchInput,
    trashSection,
    trashSource
  ])

  useEffect(() => {
    setTrashPage((current) => Math.min(current, trashPageCount))
  }, [trashPageCount])

  useEffect(() => {
    if (!isAccountCollectionView) {
      setSelectedIds(new Set())
      selectionAnchorRef.current = null
    }
  }, [isAccountCollectionView])

  useEffect(() => {
    if (!tabMenu) return
    const close = (): void => setTabMenu(null)
    const closeOnPointer = (event: PointerEvent): void => {
      if (event.target instanceof Element && event.target.closest('.account-tab-menu')) {
        return
      }
      close()
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('blur', close)
    }
  }, [tabMenu])

  useEffect(() => {
    if (!groupMenu) return
    const closeMenu = (): void => setGroupMenu(null)
    const closeOnPointer = (event: PointerEvent): void => {
      // 右键按下不在这里关：紧接着的 contextmenu 会重新打开，菜单就永远关不掉。
      if (event.button === 2) return
      if (
        event.target instanceof Element &&
        event.target.closest(
          '.group-context-menu, .account-subnav__group-more'
        )
      ) {
        return
      }
      closeMenu()
    }
    const closeOnContextMenu = (event: MouseEvent): void => {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest('.group-context-menu, .account-subnav__group-row')
      ) {
        return
      }
      closeMenu()
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setGroupMenu(null)
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('contextmenu', closeOnContextMenu)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('blur', closeMenu)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('contextmenu', closeOnContextMenu)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('blur', closeMenu)
    }
  }, [groupMenu])

  useEffect(() => {
    if (view !== 'accounts' && statusFilter.size > 0) {
      setStatusFilter(new Set())
    }
  }, [statusFilter.size, view])

  useEffect(() => {
    if (!statusFilterVisible) setStatusFilterOpen(false)
  }, [statusFilterVisible])

  useEffect(() => {
    if (!statusFilterOpen) return
    const closeOnPointer = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        (statusFilterButtonRef.current?.contains(event.target) ||
          statusFilterPanelRef.current?.contains(event.target))
      ) {
        return
      }
      setStatusFilterOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      setStatusFilterOpen(false)
      statusFilterButtonRef.current?.focus()
    }
    const closeOnBlur = (): void => setStatusFilterOpen(false)
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('blur', closeOnBlur)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('blur', closeOnBlur)
    }
  }, [statusFilterOpen])

  useEffect(() => {
    const openFromKeyboard = (event: KeyboardEvent): void => {
      if (
        !statusFilterVisible ||
        !(event.ctrlKey || event.metaKey) ||
        !event.shiftKey ||
        event.key.toLocaleLowerCase() !== 'f'
      ) {
        return
      }
      event.preventDefault()
      setStatusFilterOpen(true)
    }
    document.addEventListener('keydown', openFromKeyboard)
    return () => document.removeEventListener('keydown', openFromKeyboard)
  }, [statusFilterVisible])

  useEffect(() => {
    if (!statusFilterOpen) return
    window.requestAnimationFrame(() => {
      statusFilterPanelRef.current
        ?.querySelector<HTMLButtonElement>('[role="checkbox"]')
        ?.focus()
    })
  }, [statusFilterOpen])

  // 面板走 portal 渲染到 body：既不会被表格的行盖住（穿模），也不会被滚动容器裁掉。
  // 打开的那一次点击就先把位置算好，避免面板闪一帧在左上角再跳过去。
  useEffect(() => {
    if (!statusFilterOpen) return
    placeStatusFilterPanel()
    const updateAnchor = (): void => placeStatusFilterPanel()
    window.addEventListener('resize', updateAnchor)
    window.addEventListener('scroll', updateAnchor, true)
    return () => {
      window.removeEventListener('resize', updateAnchor)
      window.removeEventListener('scroll', updateAnchor, true)
    }
  }, [statusFilterOpen])

  useEffect(() => {
    if (!accountMenu) return
    const close = (): void => setAccountMenu(null)
    const closeOnPointer = (event: PointerEvent): void => {
      if (event.target instanceof Element && event.target.closest('.account-context-menu')) {
        return
      }
      close()
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('resize', close)
    window.addEventListener('scroll', close, true)
    window.addEventListener('wheel', close, { passive: true })
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('resize', close)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('wheel', close)
    }
  }, [accountMenu])

  useLayoutEffect(() => {
    if (!accountMenu) return
    const menu = accountMenuRef.current
    if (!menu) return
    const rect = menu.getBoundingClientRect()
    const margin = 8
    const left = Math.max(
      margin,
      Math.min(accountMenu.anchorX, window.innerWidth - rect.width - margin)
    )
    const top =
      accountMenu.anchorY + rect.height + margin <= window.innerHeight
        ? accountMenu.anchorY
        : Math.max(margin, accountMenu.anchorY - rect.height - margin)
    if (
      Math.abs(left - accountMenu.left) < 0.5 &&
      Math.abs(top - accountMenu.top) < 0.5
    ) {
      return
    }
    setAccountMenu((current) =>
      current ? { ...current, left, top } : current
    )
  }, [accountMenu])

  useEffect(() => {
    if (!columnMenuOpen) return
    const closeOnPointer = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        columnMenuRef.current?.contains(event.target)
      ) {
        return
      }
      // 点齿轮本身不在这里关：交给 click 里的开关逻辑，否则会出现「点了还是打开」。
      if (
        event.target instanceof Element &&
        event.target.closest('.table-column-settings')
      ) {
        return
      }
      setColumnMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setColumnMenuOpen(false)
    }
    const close = (): void => setColumnMenuOpen(false)
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [columnMenuOpen])

  useEffect(() => {
    setRowEntryEnabled(true)
    const timer = window.setTimeout(() => setRowEntryEnabled(false), 760)
    return () => window.clearTimeout(timer)
  }, [activeTabId, view])

  useEffect(() => {
    window.localStorage.setItem(
      ACCOUNT_COLUMN_WIDTH_STORAGE_KEY,
      JSON.stringify(accountColumnWidths)
    )
  }, [accountColumnWidths])

  useEffect(() => {
    window.localStorage.setItem(ACCOUNT_COLUMN_SIZING_STORAGE_KEY, accountColumnSizing)
  }, [accountColumnSizing])

  useEffect(() => {
    if (accountColumnSizing !== 'content') return
    const list = accountListRef.current
    const header = list?.querySelector<HTMLElement>('.account-list__header')
    if (!list || !header) return
    const rows = [...list.querySelectorAll<HTMLElement>('.account-row')]
    const frame = window.requestAnimationFrame(() => {
      const next = measureAccountColumnWidths(
        header,
        rows,
        effectiveVisibleAccountColumns
      )
      setAccountFitContentWidths((current) =>
        Object.entries(next).every(
          ([key, value]) =>
            current[key as AccountColumnResizeKey] === value
        )
          ? current
          : next
      )
    })
    return () => window.cancelAnimationFrame(frame)
  }, [
    accountColumnSizing,
    accountColumnOrder,
    pagedAccounts,
    settings.fontSizeScale,
    effectiveVisibleAccountColumns
  ])

  useEffect(() => {
    window.localStorage.setItem(
      ACCOUNT_COLUMN_ORDER_STORAGE_KEY,
      JSON.stringify(accountColumnOrder)
    )
  }, [accountColumnOrder])

  useEffect(() => () => subnavResizeCleanupRef.current?.(), [])
  useEffect(() => () => columnResizeCleanupRef.current?.(), [])
  useEffect(() => () => columnDragCleanupRef.current?.(), [])
  useEffect(() => () => groupDragCleanupRef.current?.(), [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (
        !isAccountCollectionView ||
        accountEditorOpen ||
        batchState?.active ||
        batchStrategyOpen ||
        batchSessionClearConfirm ||
        deleteSelectedOpen
      ) {
        return
      }
      const target = event.target instanceof Element ? event.target : null
      if (
        target?.closest(
          'textarea, select, input:not([type="checkbox"]):not([type="radio"]), [contenteditable="true"]'
        )
      ) {
        return
      }
      const modifier = event.ctrlKey || event.metaKey
      if (
        settings.accountCopyShortcutEnabled &&
        matchesKeyboardShortcut(event, settings.accountCopyShortcut)
      ) {
        if (visibleSelectedIds.length === 0) return
        event.preventDefault()
        setAccountClipboardIds([...visibleSelectedIds])
        notify(
          'info',
          tr(
            `已复制 ${visibleSelectedIds.length} 个账号，按 Ctrl+V 粘贴`,
            `Copied ${visibleSelectedIds.length} account${visibleSelectedIds.length === 1 ? '' : 's'}. Press Ctrl+V to paste.`,
            `已複製 ${visibleSelectedIds.length} 個帳號，按 Ctrl+V 貼上`
          )
        )
        return
      }
      if (modifier && event.key.toLowerCase() === 'v') {
        if (accountClipboardIds.length === 0 || keyboardDuplicateBusy) return
        event.preventDefault()
        void pasteAccountClipboard()
        return
      }
      if (!modifier && event.key === 'Delete' && selectedIds.size > 0) {
        event.preventDefault()
        setDeleteSelectedOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    accountClipboardIds,
    accountEditorOpen,
    batchState?.active,
    batchStrategyOpen,
    batchSessionClearConfirm,
    deleteSelectedOpen,
    keyboardDuplicateBusy,
    notify,
    selectedIds.size,
    settings.accountCopyShortcut,
    settings.accountCopyShortcutEnabled,
    tr,
    isAccountCollectionView,
    visibleSelectedIds
  ])

  async function refreshAll(): Promise<void> {
    const [, nextTabs, nextGroups, nextDeleted] = await Promise.all([
      onRefresh(),
      window.autologin.tabs.list(),
      activeTabId ? window.autologin.groups.list(activeTabId) : Promise.resolve([]),
      window.autologin.accounts.listDeleted()
    ])
    setTabs(nextTabs)
    setGroupDefinitionState({ tabId: activeTabId, groups: nextGroups })
    setDeletedAccounts(nextDeleted)
  }

  const refreshAllRef = useRef(refreshAll)
  refreshAllRef.current = refreshAll

  // 选中账号后，点页面里任意空白处都算“取消选择”，只保留行、表头、批量条与表单控件的点击。
  // 只在表格内部监听时，点表格外（侧栏、工具栏、分页）不会清空，用户会觉得“怎么都取消不掉”。
  useEffect(() => {
    if (selectedIds.size === 0) return
    function handlePointerDown(event: PointerEvent): void {
      const target = event.target
      if (target instanceof Element) {
        const keep = target.closest(
          '.account-row, .account-list__header, .selection-dock, .modal-layer, [role="menu"], [role="dialog"], button, a, input, label, select, textarea, [contenteditable="true"]'
        )
        if (keep) return
      }
      setSelectedIds(new Set())
      selectionAnchorRef.current = null
    }
    document.addEventListener('pointerdown', handlePointerDown, true)
    return () => document.removeEventListener('pointerdown', handlePointerDown, true)
  }, [selectedIds.size])

  // 搜索框展开后，点页面上任意其它地方都收回成图标；有查询词时保留，免得把生效中的筛选和结果藏起来。
  useEffect(() => {
    if (!searchExpanded) return
    function collapseOnOutsidePointer(event: PointerEvent): void {
      const target = event.target
      if (target instanceof Node && searchContainerRef.current?.contains(target)) return
      if (search) return
      setSearchExpanded(false)
      searchRef.current?.blur()
    }
    document.addEventListener('pointerdown', collapseOnOutsidePointer, true)
    return () =>
      document.removeEventListener('pointerdown', collapseOnOutsidePointer, true)
  }, [search, searchExpanded])

  // 统一账号改动会同步到引用它的账号，设置页保存后广播这里重新拉取，避免编辑抽屉拿到旧用户名覆盖新值。
  useEffect(() => {
    function handleLibraryChanged(): void {
      void refreshAllRef.current()
    }
    window.addEventListener('autologin:library-changed', handleLibraryChanged)
    return () => window.removeEventListener('autologin:library-changed', handleLibraryChanged)
  }, [])

  function handleDataImported(result: DataImportResult): void {
    if (
      result.accountsCreated > 0 ||
      result.sitesCreated > 0 ||
      result.skipped > 0
    ) {
      setImportResult(result)
    }
    void refreshImportedView(result)
  }

  async function refreshImportedView(result: DataImportResult): Promise<void> {
    const tabId = result.tabId
    const [nextTabs] = await Promise.all([
      window.autologin.tabs.list(),
      onRefresh()
    ])
    setTabs(nextTabs)
    const importedTab = nextTabs.find((tab) => tab.id === tabId)
    if (importedTab?.source === 'bookmarks') {
      setBookmarkTabId(tabId)
      setView('bookmarks')
    } else {
      setAccountTabId(tabId)
      setView('accounts')
    }
    setGroupDefinitionState({
      tabId,
      groups: (await window.autologin.groups.list(tabId)) ?? []
    })
    setGroupFilter(result.groupPaths.find((path) => path.trim()) ?? null)
    setSearch('')
    setSelectedIds(new Set())
  }

  function switchView(next: LibraryView): void {
    setView(next)
    setDrawer(null)
    setSearch('')
    setSearchExpanded(false)
    setGroupSearch('')
    setColumnMenuOpen(false)
    setGroupFilter(null)
    setSelectedIds(new Set())
    selectionAnchorRef.current = null
  }

  function toggleAccountColumn(key: AccountColumnKey): void {
    setVisibleAccountColumns((current) => {
      const next = new Set(current)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      window.localStorage.setItem(
        ACCOUNT_COLUMN_STORAGE_KEY,
        JSON.stringify(ACCOUNT_COLUMN_KEYS.filter((column) => next.has(column)))
      )
      return next
    })
  }

  function beginAccountColumnPointerDrag(
    event: React.PointerEvent<HTMLButtonElement>,
    sourceKey: AccountColumnKey
  ): void {
    if (event.button !== 0) return
    columnDragCleanupRef.current?.()
    const source = event.currentTarget
    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    let active = false
    let latestTarget: {
      key: AccountColumnKey
      position: ColumnDropPosition
    } | null = null
    try {
      source.setPointerCapture(pointerId)
    } catch {
      // Document listeners below still provide pointer dragging without capture.
    }

    const cleanup = (): void => {
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('pointercancel', onPointerCancel)
      window.removeEventListener('blur', onPointerCancel)
      if (source.hasPointerCapture(pointerId)) {
        source.releasePointerCapture(pointerId)
      }
      document.body.classList.remove('is-dragging-account-column')
      if (columnDragCleanupRef.current === cleanup) {
        columnDragCleanupRef.current = null
      }
    }

    const clearDragState = (): void => {
      setDraggedColumnKey(null)
      setColumnDropTarget(null)
    }

    const onPointerMove = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return
      if (
        !active &&
        Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 5
      ) {
        return
      }
      if (!active) {
        active = true
        suppressColumnClickRef.current = true
        setDraggedColumnKey(sourceKey)
        document.body.classList.add('is-dragging-account-column')
      }
      moveEvent.preventDefault()
      const target = (
        document.elementFromPoint(moveEvent.clientX, moveEvent.clientY) as Element | null
      )?.closest<HTMLElement>('[data-column-menu-key]')
      const targetKey = target?.dataset.columnMenuKey as AccountColumnKey | undefined
      if (
        !target ||
        !targetKey ||
        targetKey === sourceKey ||
        !ACCOUNT_COLUMN_KEYS.includes(targetKey)
      ) {
        latestTarget = null
        setColumnDropTarget(null)
        return
      }
      const rect = target.getBoundingClientRect()
      const position: ColumnDropPosition =
        moveEvent.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      latestTarget = { key: targetKey, position }
      setColumnDropTarget({ key: targetKey, position })
    }

    const onPointerUp = (upEvent: PointerEvent): void => {
      if (upEvent.pointerId !== pointerId) return
      upEvent.preventDefault()
      cleanup()
      const target = latestTarget
      clearDragState()
      if (active && target) {
        moveAccountColumn(sourceKey, target.key, target.position)
      }
      if (active) {
        window.setTimeout(() => {
          suppressColumnClickRef.current = false
        }, 0)
      }
    }

    const onPointerCancel = (): void => {
      cleanup()
      clearDragState()
      suppressColumnClickRef.current = false
    }

    columnDragCleanupRef.current = cleanup
    document.addEventListener('pointermove', onPointerMove, { passive: false })
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointercancel', onPointerCancel)
    window.addEventListener('blur', onPointerCancel)
  }

  function moveAccountColumn(
    source: AccountColumnKey,
    target: AccountColumnKey,
    position: ColumnDropPosition
  ): void {
    if (source === target) return
    setAccountColumnOrder((current) => {
      if (!current.includes(source) || !current.includes(target)) return current
      const next = current.filter((key) => key !== source)
      const targetIndex = next.indexOf(target)
      if (targetIndex < 0) return current
      next.splice(targetIndex + (position === 'after' ? 1 : 0), 0, source)
      return next
    })
  }

  function openColumnMenu(event: React.MouseEvent<HTMLElement>): void {
    event.preventDefault()
    event.stopPropagation()
    // 右键会 stopPropagation，分组菜单要在这里主动收起，避免两个菜单叠着。
    setGroupMenu(null)
    const menuWidth = 214
    const menuHeight = 386
    setColumnMenuPosition({
      left: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
      top:
        event.clientY + menuHeight + 8 <= window.innerHeight
          ? event.clientY
          : Math.max(8, event.clientY - menuHeight)
    })
    setColumnMenuOpen(true)
  }

  function openColumnMenuFromButton(event: React.MouseEvent<HTMLElement>): void {
    event.preventDefault()
    event.stopPropagation()
    // 同一个齿轮再点一次要收起，形成开关式交互。
    if (columnMenuOpen) {
      setColumnMenuOpen(false)
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    const menuWidth = 214
    const menuHeight = 386
    setColumnMenuPosition({
      left: Math.max(
        8,
        Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8)
      ),
      top:
        rect.bottom + menuHeight + 8 <= window.innerHeight
          ? rect.bottom + 6
          : Math.max(8, rect.top - menuHeight - 6)
    })
    setColumnMenuOpen(true)
  }

  function chooseAccountColumnSizing(sizing: AccountColumnSizing): void {
    setAccountColumnSizing(sizing)
    window.localStorage.setItem(ACCOUNT_COLUMN_SIZING_STORAGE_KEY, sizing)
    setColumnMenuOpen(false)
  }

  function beginAccountColumnResize(
    event: React.PointerEvent<HTMLSpanElement>,
    key: AccountColumnResizeKey
  ): void {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    setColumnMenuOpen(false)
    const header = event.currentTarget.closest<HTMLElement>('.account-list__header')
    if (!header) return
    const measuredWidths = { ...ACCOUNT_COLUMN_DEFAULT_WIDTHS }
    for (const cell of header.querySelectorAll<HTMLElement>(':scope > [data-column-key]')) {
      const columnKey = cell.dataset.columnKey as AccountColumnResizeKey | undefined
      const width = cell.getBoundingClientRect().width
      if (columnKey && width > 0) measuredWidths[columnKey] = Math.round(width)
    }
    const startX = event.clientX
    const startWidth = measuredWidths[key]
    setAccountColumnSizing('manual')
    setAccountColumnWidths(measuredWidths)
    columnResizeCleanupRef.current?.()
    document.body.classList.add('is-resizing-account-column')
    const onPointerMove = (moveEvent: PointerEvent): void => {
      const nextWidth = Math.max(
        ACCOUNT_COLUMN_MIN_WIDTHS[key],
        Math.min(520, startWidth + moveEvent.clientX - startX)
      )
      setAccountColumnWidths((current) => ({ ...current, [key]: nextWidth }))
    }
    const cleanup = (): void => {
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerup', cleanup)
      document.removeEventListener('pointercancel', cleanup)
      document.body.classList.remove('is-resizing-account-column')
      if (columnResizeCleanupRef.current === cleanup) {
        columnResizeCleanupRef.current = null
      }
    }
    columnResizeCleanupRef.current = cleanup
    document.addEventListener('pointermove', onPointerMove)
    document.addEventListener('pointerup', cleanup)
    document.addEventListener('pointercancel', cleanup)
  }

  function accountColumnResizer(
    key: AccountColumnResizeKey,
    label: string
  ): React.JSX.Element {
    return (
      <span
        className="account-column-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label={tr(`调整${label}列宽`, `Resize ${label} column`, `調整${label}欄寬`)}
        onPointerDown={(event) => beginAccountColumnResize(event, key)}
      />
    )
  }

  function accountColumnLabel(key: AccountColumnKey): string {
    if (key === 'username') return tr('用户名', 'Username', '使用者名稱')
    if (key === 'group') return tr('分组', 'Group', '分組')
    if (key === 'updated') return tr('最后更新', 'Last updated', '最後更新')
    return tr('站点 URL', 'Site URL', '站點 URL')
  }

  function chooseAllAccounts(): void {
    setView('accounts')
    setGroupFilter(null)
    setSearch('')
    setSelectedIds(new Set())
  }

  function openAccountsFromBrowser(): void {
    chooseAllAccounts()
    setSearchExpanded(true)
    window.requestAnimationFrame(() => searchRef.current?.focus())
  }


  // 统计页只读：点账号/书签只跳到对应的库并定位那一行，不在统计页里开编辑抽屉。


  function openLibraryEntry(account: AccountWithSite): void {
    const isBookmark = bookmarkTabIds.has(account.tabId)
    if (isBookmark) {
      setBookmarkTabId(account.tabId)
      switchView('bookmarks')
    } else {
      setAccountTabId(account.tabId)
      switchView('accounts')
    }
    setStatusFilter(new Set())
    let attempts = 0
    const reveal = (): void => {
      attempts += 1
      const row = accountListRef.current?.querySelector<HTMLElement>(
        `.account-row[data-account-id="${account.id}"]`
      )
      if (!row) {
        if (attempts < 20) window.setTimeout(reveal, 90)
        return
      }
      setSelectedIds(new Set([account.id]))
      row.scrollIntoView({ block: 'center' })
      row.focus({ preventScroll: true })
    }
    window.requestAnimationFrame(reveal)
  }

  function chooseGroup(group: GroupSummary): void {
    setView(view === 'bookmarks' ? 'bookmarks' : 'accounts')
    // 点当前分组再点一次＝取消筛选，回到“全部账号”。
    setGroupFilter((current) => (current === group.key ? null : group.key))
    setSearch('')
    setSelectedIds(new Set())
  }

  function chooseBookmarks(): void {
    const targetId =
      bookmarkTabs.find((tab) => tab.id === bookmarkTabId)?.id ??
      bookmarkTabs[0]?.id ??
      ''
    setBookmarkTabId(targetId)
    switchView('bookmarks')
  }

  function chooseLogView(next: 'loginLogs' | 'appLogs'): void {
    switchView(next)
  }

  function chooseSettingsModule(next: SettingsModule): void {
    setView('settings')
    setSettingsModule(next)
    setSearch('')
    setSelectedIds(new Set())
  }

  function openSettings(): void {
    chooseSettingsModule(settingsModule)
  }

  async function selectTab(tab: AccountTab): Promise<void> {
    if (tabBusy) return
    try {
      const status = await window.autologin.tabs.fileStatus(tab.id)
      if (!status.exists) {
        setMissingTabFileTarget(tab)
        return
      }
      if (view === 'bookmarks') {
        setBookmarkTabId(tab.id)
      } else {
        setAccountTabId(tab.id)
      }
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法检查标签页文件', 'Could not check the tab file.', '無法檢查標籤頁檔案')
      )
    }
  }

  async function deleteMissingTabPage(): Promise<void> {
    const tab = missingTabFileTarget
    if (!tab || tabBusy) return
    setTabBusy(true)
    try {
      await window.autologin.tabs.delete(tab.id)
      const nextTabs = tabs.map((entry) =>
        entry.id === tab.id ? { ...entry, hidden: true } : entry
      )
      setTabs(nextTabs)
      if (activeTabId === tab.id) {
        if (tab.source === 'bookmarks') {
          const nextBookmarkTab = nextTabs.find(
            (entry) => !entry.hidden && entry.source === 'bookmarks'
          )
          setBookmarkTabId(nextBookmarkTab?.id ?? '')
        } else {
          const nextAccountTab =
            nextTabs.find(
              (entry) => !entry.hidden && entry.id === DEFAULT_ACCOUNT_TAB_ID
            ) ??
            nextTabs.find(
              (entry) => !entry.hidden && entry.source !== 'bookmarks'
            )
          setAccountTabId(nextAccountTab?.id ?? '')
        }
      }
      setMissingTabFileTarget(null)
      await onRefresh()
      notify(
        'success',
        tab.source === 'bookmarks'
          ? tr('已删除失效的书签页面', 'Missing bookmark page removed.', '已刪除失效的書籤頁面')
          : tr('已删除失效的数据库页面', 'Missing database page removed.', '已刪除失效的資料庫頁面')
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('删除失效页面失败', 'Could not remove the missing page.', '刪除失效頁面失敗')
      )
    } finally {
      setTabBusy(false)
    }
  }

  /** 与主进程 nextLocalDatabaseName 一致：给新建对话框预填一个不重名的默认名称。 */
  function suggestDatabaseName(): string {
    let highest = 0
    for (const tab of tabs) {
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

  async function createTab(
    source: 'local' | 'bookmarks' = 'local',
    password?: string,
    name?: string,
    helloGate?: boolean
  ): Promise<AccountTab | null> {
    if (tabBusy) return null
    // 新数据库要先有自己的密码：先弹密码对话框，再带着密码创建。
    if (source === 'local' && !password) {
      setCreateDatabaseOpen(true)
      return null
    }
    setTabBusy(true)
    try {
      const tab = await window.autologin.tabs.create(
        source === 'bookmarks'
          ? {
              name: tr('新书签标签', 'New bookmark tab', '新書籤標籤'),
              source
            }
          : {
              source,
              password,
              ...(name ? { name } : {}),
              ...(helloGate === undefined ? {} : { helloGate })
            }
      )
      setTabs((current) => [...current, tab])
      if (source === 'local') {
        await onVaultStatusChange()
      }
      if (source === 'bookmarks') {
        setBookmarkTabId(tab.id)
        setView('bookmarks')
      } else {
        setAccountTabId(tab.id)
        setView('accounts')
      }
      notify(
        'success',
        source === 'bookmarks'
          ? tr('书签标签页已创建', 'Bookmark tab created.', '書籤標籤頁已建立')
          : tr('数据库已创建', 'Database created.', '資料庫已建立')
      )
      return tab
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : source === 'bookmarks'
            ? tr('创建书签标签页失败', 'Could not create bookmark tab.', '建立書籤標籤頁失敗')
            : tr('创建数据库失败', 'Could not create database.', '建立資料庫失敗')
      )
      return null
    } finally {
      setTabBusy(false)
    }
  }

  function openTabMenu(
    event: React.MouseEvent<HTMLElement>,
    tab: AccountTab
  ): void {
    event.preventDefault()
    event.stopPropagation()
    setGroupMenu(null)
    const width = 224
    const height = 218
    setTabMenu({
      tab,
      left: Math.max(8, Math.min(event.clientX, window.innerWidth - width - 8)),
      top:
        event.clientY + height + 8 <= window.innerHeight
          ? event.clientY
          : Math.max(8, event.clientY - height)
    })
  }

  function beginRenameTab(tab: AccountTab): void {
    setTabMenu(null)
    setRenameTabTarget(tab)
    setRenameTabValue(tab.name)
  }

  async function saveTabName(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!renameTabTarget || !renameTabValue.trim() || tabBusy) return
    setTabBusy(true)
    try {
      const updated = await window.autologin.tabs.update(renameTabTarget.id, {
        name: renameTabValue.trim()
      })
      setTabs((current) =>
        current.map((tab) => (tab.id === updated.id ? updated : tab))
      )
      setRenameTabTarget(null)
      notify(
        'success',
        renameTabTarget.source === 'bookmarks'
          ? tr('标签页名称已保存', 'Tab renamed.', '標籤頁已重新命名')
          : tr('数据库名称已保存', 'Database renamed.', '資料庫已重新命名')
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : renameTabTarget?.source === 'bookmarks'
            ? tr('重命名标签页失败', 'Could not rename tab.', '重新命名標籤頁失敗')
            : tr('重命名数据库失败', 'Could not rename database.', '重新命名資料庫失敗')
      )
    } finally {
      setTabBusy(false)
    }
  }

  async function setTabColor(tab: AccountTab, color: string): Promise<void> {
    if (tabBusy) return
    setTabBusy(true)
    try {
      const updated = await window.autologin.tabs.update(tab.id, { color })
      setTabs((current) =>
        current.map((entry) => (entry.id === updated.id ? updated : entry))
      )
      setTabMenu(null)
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('设置标签页颜色失败', 'Could not update tab color.', '設定標籤頁顏色失敗')
      )
    } finally {
      setTabBusy(false)
    }
  }

  /** 右键里的「删除数据库」：先跟主进程要账号数量与最近备份，再弹确认框。 */
  function openTabDeletePrompt(tab: AccountTab): void {
    setTabMenu(null)
    setTabDeletePrompt({
      tab,
      accountCount: 0,
      latestBackupPath: null,
      // 默认勾上：删库不可逆，先留一份快照更稳妥。
      backup: true,
      busy: false
    })
    void window.autologin.tabs
      .purgeInfo(tab.id)
      .then((info) => {
        setTabDeletePrompt((current) =>
          current && current.tab.id === tab.id
            ? {
                ...current,
                accountCount: info.accountCount,
                latestBackupPath: info.latestBackupPath
              }
            : current
        )
      })
      .catch(() => undefined)
  }

  async function closeTab(
    tab: AccountTab,
    mode: 'close' | 'purge' = 'close',
    options: { backup?: boolean } = {}
  ): Promise<void> {
    if (tabBusy) return
    setTabDeletePrompt(null)
    setTabBusy(true)
    try {
      if (mode === 'purge') {
        await window.autologin.tabs.purge(tab.id, { backup: options.backup })
      } else {
        await window.autologin.tabs.delete(tab.id)
      }
      const nextTabs =
        mode === 'purge'
          ? tabs.filter((entry) => entry.id !== tab.id)
          : tabs.map((entry) =>
              entry.id === tab.id ? { ...entry, hidden: true } : entry
            )
      setTabs(nextTabs)
      if (activeTabId === tab.id) {
        if (tab.source === 'bookmarks') {
          const nextBookmarkTab = nextTabs.find(
            (entry) => !entry.hidden && entry.source === 'bookmarks'
          )
          setBookmarkTabId(nextBookmarkTab?.id ?? '')
        } else {
          const nextAccountTab =
            nextTabs.find(
              (entry) =>
                !entry.hidden && entry.id === DEFAULT_ACCOUNT_TAB_ID
            ) ??
            nextTabs.find(
              (entry) => !entry.hidden && entry.source !== 'bookmarks'
            )
          setAccountTabId(nextAccountTab?.id ?? '')
        }
      }
      setTabMenu(null)
      await onRefresh()
      if (mode === 'purge') {
        setDeletedAccounts(await window.autologin.accounts.listDeleted())
      }
      if (mode === 'purge') {
        notify(
          'success',
          tab.source === 'bookmarks'
            ? tr('书签已关闭并永久删除', 'Bookmark tab and data deleted.', '書籤已關閉並永久刪除')
            : tr('数据库已关闭并永久删除', 'Database and file deleted.', '資料庫已關閉並永久刪除')
        )
      } else {
        // 关闭不删文件，顺手给一个「重新打开」，避免关了就得去库列表里翻。
        notify(
          'success',
          tab.source === 'bookmarks'
            ? tr(
                '已关闭「' + tab.name + '」标签页',
                'Closed “' + tab.name + '”',
                '已關閉「' + tab.name + '」標籤頁'
              )
            : tr(
                '已关闭「' + tab.name + '」，文件仍在库列表中',
                'Closed “' + tab.name + '”; the file stays in the library',
                '已關閉「' + tab.name + '」，檔案仍在資料庫清單中'
              ),
          [
            {
              label: tr('重新打开', 'Reopen', '重新開啟'),
              onClick: () => {
                void (async () => {
                  try {
                    await window.autologin.tabs.reopen(tab.id)
                    // 重新打开后把标签条与当前库都拉回来：只调 onRefresh 不会更新本组件的 tabs 状态，
                    // 标签条会一直空着，看上去像“点了没反应”。
                    setTabs((current) =>
                      current.map((entry) =>
                        entry.id === tab.id ? { ...entry, hidden: false } : entry
                      )
                    )
                    if (tab.source === 'bookmarks') {
                      setBookmarkTabId(tab.id)
                      setView('bookmarks')
                    } else {
                      setAccountTabId(tab.id)
                      setView('accounts')
                    }
                    await refreshAllRef.current()
                  } catch (error) {
                    notify(
                      'error',
                      error instanceof Error
                        ? error.message
                        : tr('重新打开失败', 'Could not reopen', '重新開啟失敗')
                    )
                  }
                })()
              }
            }
          ]
        )
      }
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tab.source === 'bookmarks'
            ? tr('关闭标签页失败', 'Could not close tab.', '關閉標籤頁失敗')
            : tr('关闭数据库失败', 'Could not close database.', '關閉資料庫失敗')
      )
    } finally {
      setTabBusy(false)
    }
  }

  async function revealTabDatabase(tab: AccountTab): Promise<void> {
    setTabMenu(null)
    try {
      await window.autologin.tabs.reveal(tab.id)
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法打开数据库文件夹', 'Could not open the database folder.', '無法開啟資料庫資料夾')
      )
    }
  }

  function toggleGroupExpanded(path: string): void {
    setCollapsedGroupPaths((current) => {
      if (current.has(path)) {
        // 展开只移除父级本身；子级保持各自收起状态，不反向展开。
        const next = new Set(current)
        next.delete(path)
        persistCollapsedGroupPaths(next)
        return next
      }
      // 收起时把父级与全部「有子分组」的后代一起标记，
      // 这样再次展开父级时子级默认是收起的（历史残留问题）。
      const next = collapseGroupSubtree(current, path, groupsWithChildren)
      if (next === current) return current
      persistCollapsedGroupPaths(next)
      return next
    })
  }

  /** 只展开、不收起：选中分组时顺手展开子级。 */
  function expandGroup(path: string): void {
    setCollapsedGroupPaths((current) => {
      if (!current.has(path)) return current
      const next = new Set(current)
      next.delete(path)
      persistCollapsedGroupPaths(next)
      return next
    })
  }

  /** 只收起、不影响筛选：再点一次已选中的父分组时使用。 */
  function collapseGroup(path: string): void {
    setCollapsedGroupPaths((current) => {
      // 与 toggle 的收起分支一致：父级 + 全部「有子分组」后代一起标记，
      // 集合没有实际变化时返回原引用，不重写 localStorage。
      const next = collapseGroupSubtree(current, path, groupsWithChildren)
      if (next === current) return current
      persistCollapsedGroupPaths(next)
      return next
    })
  }

  function persistCollapsedGroupPaths(paths: Set<string>): void {
    window.localStorage.setItem(
      'autologin.account.groups.collapsedPaths',
      JSON.stringify([...paths])
    )
  }

  function setAllGroupsExpanded(expanded: boolean): void {
    setCollapsedGroupPaths((current) => {
      const next = new Set(expanded ? [] : current)
      if (!expanded) {
        for (const path of groupsWithChildren) next.add(path)
      }
      persistCollapsedGroupPaths(next)
      return next
    })
  }

  function expandGroupAncestors(path: string | undefined): void {
    if (!path) return
    setCollapsedGroupPaths((current) => {
      const next = new Set(current)
      const segments = path.split(GROUP_PATH_SEPARATOR)
      for (let index = 1; index <= segments.length; index += 1) {
        next.delete(segments.slice(0, index).join(GROUP_PATH_SEPARATOR))
      }
      persistCollapsedGroupPaths(next)
      return next
    })
  }

  function toggleAccountSubnav(): void {
    // 展开/收起时用同一个冻结窗口：动画期间分组栏内容保持当前宽度，
    // 由外层裁切来「拉开/收起」，避免每一帧重新排版把文字挤扁。
    const layout = accountLayoutRef.current
    if (layout) {
      layout.classList.add('is-subnav-animating')
      window.setTimeout(() => layout.classList.remove('is-subnav-animating'), 260)
    }
    setAccountSubnavHidden((current) => {
      const next = !current
      if (!next && accountSubnavWidth < ACCOUNT_SUBNAV_MIN_WIDTH) {
        setAccountSubnavWidth(ACCOUNT_SUBNAV_MIN_WIDTH)
        window.localStorage.setItem(
          'autologin.account.subnav.width',
          String(ACCOUNT_SUBNAV_MIN_WIDTH)
        )
      }
      window.localStorage.setItem('autologin.account.subnav.hidden', next ? '1' : '0')
      return next
    })
  }

  function handleSubnavToggle(): void {
    if (suppressSubnavToggleRef.current) {
      suppressSubnavToggleRef.current = false
      return
    }
    toggleAccountSubnav()
  }

  function beginSubnavResize(
    event: React.PointerEvent<HTMLElement>,
    preserveClick = false
  ): void {
    if (event.button !== 0) return
    if (!preserveClick) event.preventDefault()
    subnavResizeMovedRef.current = false
    subnavResizeRef.current = {
      startX: event.clientX,
      startWidth: accountSubnavWidth,
      latestWidth: accountSubnavWidth,
      pendingWidth: accountSubnavWidth,
      frameId: null
    }
    document.body.classList.add('is-resizing-account-subnav')
    subnavResizeCleanupRef.current?.()

    const cleanup = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      const drag = subnavResizeRef.current
      if (drag?.frameId !== null && drag?.frameId !== undefined) {
        window.cancelAnimationFrame(drag.frameId)
        drag.frameId = null
      }
      subnavResizeRef.current = null
      subnavResizeCleanupRef.current = null
      document.body.classList.remove('is-resizing-account-subnav')
    }
    const finish = (): void => {
      const drag = subnavResizeRef.current
      const moved = subnavResizeMovedRef.current
      if (drag) {
        if (drag.frameId !== null) {
          window.cancelAnimationFrame(drag.frameId)
          drag.frameId = null
        }
        accountLayoutRef.current?.style.setProperty(
          '--account-subnav-width',
          `${Math.max(ACCOUNT_SUBNAV_MIN_WIDTH, drag.latestWidth)}px`
        )
      }
      cleanup()
      if (!drag) return
      if (moved) {
        suppressSubnavToggleRef.current = true
        window.setTimeout(() => {
          suppressSubnavToggleRef.current = false
        }, 0)
      }
      if (drag.latestWidth <= ACCOUNT_SUBNAV_HIDE_THRESHOLD) {
        // 拖到阈值以下时同样进入过渡状态，避免折叠动画把分组文字挤变形。
        const layout = accountLayoutRef.current
        if (layout) {
          layout.classList.add('is-subnav-animating')
          window.setTimeout(() => {
            layout.classList.remove('is-subnav-animating')
          }, 260)
        }
        setAccountSubnavHidden(true)
        window.localStorage.setItem('autologin.account.subnav.hidden', '1')
        return
      }
      const persisted = Math.max(
        ACCOUNT_SUBNAV_MIN_WIDTH,
        Math.min(ACCOUNT_SUBNAV_MAX_WIDTH, drag.latestWidth)
      )
      setAccountSubnavWidth(persisted)
      window.localStorage.setItem('autologin.account.subnav.width', String(persisted))
    }
    const onMove = (moveEvent: PointerEvent): void => {
      const drag = subnavResizeRef.current
      if (!drag) return
      const delta = moveEvent.clientX - drag.startX
      if (Math.abs(delta) > 4) {
        subnavResizeMovedRef.current = true
        if (accountSubnavHidden) {
          // 从收起状态拖出时也会播放展开过渡；同样冻结内容宽度，
          // 否则过渡中间几帧宽度不足会把“分组”标题挤成两行。
          const layout = accountLayoutRef.current
          if (layout) {
            layout.classList.add('is-subnav-animating')
            window.setTimeout(() => {
              layout.classList.remove('is-subnav-animating')
            }, 260)
          }
          setAccountSubnavHidden(false)
          window.localStorage.setItem('autologin.account.subnav.hidden', '0')
        }
      }
      const rawWidth = Math.max(
        96,
        Math.min(ACCOUNT_SUBNAV_MAX_WIDTH, drag.startWidth + delta)
      )
      // 拖拽预览不跟随指针无限变窄：低于最小宽度时先停在可读宽度，
      // 分组文字保持单行省略，不会被挤成一两个字。
      // 继续向左拖到底（松手时低于隐藏阈值）仍走原有「拖拽收起」行为。
      drag.latestWidth = rawWidth
      drag.pendingWidth = Math.max(ACCOUNT_SUBNAV_MIN_WIDTH, rawWidth)
      if (drag.frameId !== null) return
      drag.frameId = window.requestAnimationFrame(() => {
        const activeDrag = subnavResizeRef.current
        if (!activeDrag) return
        activeDrag.frameId = null
        accountLayoutRef.current?.style.setProperty(
          '--account-subnav-width',
          `${activeDrag.pendingWidth}px`
        )
      })
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', finish, { once: true })
    window.addEventListener('pointercancel', finish, { once: true })
    subnavResizeCleanupRef.current = cleanup
  }

  function showGroupCreate(parent: GroupSummary | null): void {
    if (parent && groupLevel(parent.actualName ?? parent.key) >= GROUP_MAX_DEPTH) return
    setGroupMenu(null)
    setGroupCreateState({ parent })
    setGroupCreateName('')
    setGroupCreateError('')
  }

  function openGroupCreate(
    event: React.MouseEvent<HTMLButtonElement>,
    parent: GroupSummary | null
  ): void {
    event.preventDefault()
    event.stopPropagation()
    showGroupCreate(parent)
  }

  function openGroupCreateFromMenu(group: GroupSummary): void {
    showGroupCreate(group)
  }

  function closeGroupCreate(): void {
    if (groupCreateBusy) return
    setGroupCreateState(null)
    setGroupCreateError('')
  }

  function selectGroupParent(parent: GroupSummary | null): void {
    setGroupCreateState((current) => (current ? { ...current, parent } : current))
    if (groupCreateError) setGroupCreateError('')
  }

  function validateNewGroupName(name: string): string | null {
    const value = name.trim()
    if (value.length < 1) return tr('请输入分组名称', 'Enter a group name.', '請輸入分組名稱')
    if (value.length > 20) {
      return tr('分组名称最多 20 个字符', 'Group names are limited to 20 characters.', '分組名稱最多 20 個字元')
    }
    if (!/^[\p{L}\p{N} _-]+$/u.test(value)) {
      return tr('分组名称不能包含特殊字符', 'Special characters are not allowed.', '分組名稱不能包含特殊字元')
    }
    const parentPath = groupCreateState?.parent?.actualName ?? null
    if (
      groups.some(
        (group) =>
          group.parentPath === parentPath &&
          group.name.localeCompare(value, language, { sensitivity: 'accent' }) === 0
      )
    ) {
      return tr('同级分组名称已存在', 'A sibling group with this name already exists.', '同級分組名稱已存在')
    }
    return null
  }

  async function submitNewGroup(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const validation = validateNewGroupName(groupCreateName)
    if (validation) {
      setGroupCreateError(validation)
      return
    }
    setGroupCreateBusy(true)
    setGroupCreateError('')
    try {
      await window.autologin.groups.create({
        tabId: activeTabId,
        ...(groupCreateState?.parent?.actualName
          ? { parentPath: groupCreateState.parent.actualName }
          : {}),
        name: groupCreateName.trim()
      })
      await refreshAll()
      setGroupCreateState(null)
      setGroupCreateName('')
      notify('success', tr('分组已创建', 'Group created.', '分組已建立'))
    } catch (error) {
      setGroupCreateError(
        error instanceof Error
          ? error.message
          : tr('创建分组失败', 'Could not create group.', '建立分組失敗')
      )
    } finally {
      setGroupCreateBusy(false)
    }
  }

  function openAccountMenu(
    event: React.MouseEvent<HTMLElement>,
    account: AccountWithSite
  ): void {
    event.preventDefault()
    event.stopPropagation()
    setGroupMenu(null)
    const pointer = event.nativeEvent
    openAccountMenuAt(account, pointer.clientX, pointer.clientY)
  }

  function openAccountMenuAt(
    account: AccountWithSite,
    anchorX: number,
    anchorY: number
  ): void {
    const menuWidth = 196
    setAccountMenu({
      kind: 'account',
      account,
      anchorX,
      anchorY,
      left: Math.max(8, Math.min(anchorX, window.innerWidth - menuWidth - 8)),
      top: Math.max(8, Math.min(anchorY, window.innerHeight - 8))
    })
  }

  async function copyAccountUsername(account: AccountWithSite): Promise<void> {
    setAccountMenu(null)
    try {
      await window.autologin.accounts.copyUsername(account.id)
      notify('success', tr('用户名已复制', 'Username copied.', '使用者名稱已複製'))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('复制用户名失败', 'Could not copy username.', '複製使用者名稱失敗')
      )
    }
  }

  async function copyAccountPassword(account: AccountWithSite): Promise<void> {
    setAccountMenu(null)
    try {
      await window.autologin.accounts.copy(account.id)
      notify('success', tr('密码已复制', 'Password copied.', '密碼已複製'))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('复制密码失败', 'Could not copy password.', '複製密碼失敗')
      )
    }
  }

  async function copyAccountOtp(account: AccountWithSite): Promise<void> {
    setAccountMenu(null)
    try {
      const code = await window.autologin.accounts.getOtp(account.id)
      await window.autologin.clipboard.writeSecret(code.code)
      notify(
        'success',
        tr(
          `OTP 验证码已复制，${code.remaining} 秒后失效`,
          `OTP code copied, valid for ${code.remaining}s.`,
          `OTP 驗證碼已複製，${code.remaining} 秒後失效`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法读取 OTP', 'Could not read the OTP code.', '無法讀取 OTP')
      )
    }
  }

  async function copyAccountUrl(account: AccountWithSite): Promise<void> {
    setAccountMenu(null)
    try {
      await window.autologin.accounts.copyUrl(account.id)
      notify('success', tr('站点 URL 已复制', 'Site URL copied.', '站點 URL 已複製'))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('复制站点 URL 失败', 'Could not copy site URL.', '複製站點 URL 失敗')
      )
    }
  }

  async function pasteAccountClipboard(): Promise<void> {
    if (accountClipboardIds.length === 0 || keyboardDuplicateBusy) return
    setKeyboardDuplicateBusy(true)
    try {
      const created = await window.autologin.accounts.duplicate(accountClipboardIds)
      await refreshAll()
      setSelectedIds(new Set(created.map((account) => account.id)))
      notify(
        'success',
        tr(
          `已粘贴 ${created.length} 个账号`,
          `Pasted ${created.length} account${created.length === 1 ? '' : 's'}.`,
          `已貼上 ${created.length} 個帳號`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('粘贴账号失败', 'Could not paste accounts.', '貼上帳號失敗')
      )
    } finally {
      setKeyboardDuplicateBusy(false)
    }
  }

  async function restoreAccount(accountId: string): Promise<void> {
    setRestoringAccountId(accountId)
    try {
      await window.autologin.accounts.restore(accountId)
      await refreshAll()
      notify(
        'success',
        trashSection === 'bookmarks'
          ? tr('书签已恢复', 'Bookmark restored.', '書籤已恢復')
          : tr('账号已恢复', 'Account restored.', '帳號已恢復')
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('恢复账号失败', 'Could not restore account.', '恢復帳號失敗')
      )
    } finally {
      setRestoringAccountId(null)
    }
  }

  function toggleTrashSelection(accountId: string): void {
    setTrashSelection((current) => {
      const next = new Set(current)
      if (next.has(accountId)) next.delete(accountId)
      else next.add(accountId)
      return next
    })
  }

  function toggleAllTrashSelection(): void {
    const pageIds = pagedDeletedAccounts.map((account) => account.id)
    setTrashSelection((current) => {
      const next = new Set(current)
      const removePage = pageIds.length > 0 && pageIds.every((id) => next.has(id))
      for (const id of pageIds) {
        if (removePage) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }

  async function restoreSelectedAccounts(): Promise<void> {
    if (trashSelection.size === 0 || trashActionBusy) return
    setTrashActionBusy(true)
    try {
      const result = await window.autologin.accounts.restoreMany([...trashSelection])
      setTrashSelection(new Set())
      await refreshAll()
      notify(
        'success',
        trashSection === 'bookmarks'
          ? tr(
              `已恢复 ${result.deleted} 个书签`,
              `Restored ${result.deleted} bookmark${result.deleted === 1 ? '' : 's'}.`,
              `已恢復 ${result.deleted} 個書籤`
            )
          : tr(
              `已恢复 ${result.deleted} 个账号`,
              `Restored ${result.deleted} account${result.deleted === 1 ? '' : 's'}.`,
              `已恢復 ${result.deleted} 個帳號`
            )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('批量恢复失败', 'Could not restore accounts.', '批次恢復失敗')
      )
    } finally {
      setTrashActionBusy(false)
    }
  }

  async function purgeSelectedAccounts(): Promise<void> {
    if (!purgeTargets || purgeTargets.length === 0 || trashActionBusy) return
    setTrashActionBusy(true)
    try {
      const result = await window.autologin.accounts.purgeMany(purgeTargets)
      setPurgeTargets(null)
      setTrashSelection(new Set())
      await refreshAll()
      notify(
        'success',
        trashSection === 'bookmarks'
          ? tr(
              `已永久删除 ${result.deleted} 个书签`,
              `Permanently deleted ${result.deleted} bookmark${result.deleted === 1 ? '' : 's'}.`,
              `已永久刪除 ${result.deleted} 個書籤`
            )
          : tr(
              `已永久删除 ${result.deleted} 个账号`,
              `Permanently deleted ${result.deleted} account${result.deleted === 1 ? '' : 's'}.`,
              `已永久刪除 ${result.deleted} 個帳號`
            )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('永久删除失败', 'Could not permanently delete accounts.', '永久刪除失敗')
      )
    } finally {
      setTrashActionBusy(false)
    }
  }

  async function saveGroupOrder(groupOrder: string[]): Promise<void> {
    try {
      await window.autologin.settings.update({
        groupOrders: {
          ...settings.groupOrders,
          [activeTabId]: groupOrder
        },
        ...(activeTabId === DEFAULT_ACCOUNT_TAB_ID ? { groupOrder } : {})
      })
      await onRefresh()
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('分组顺序保存失败', 'Could not save group order.', '分組順序儲存失敗')
      )
      await onRefresh()
    }
  }

  function groupDragPath(group: GroupSummary): string | null {
    return group.actualName ?? (group.key === UNGROUPED_KEY ? UNGROUPED_KEY : null)
  }

  function groupSiblingPaths(parentPath: string | null): string[] {
    return groups
      .filter((group) => (group.parentPath ?? null) === parentPath)
      .map(groupDragPath)
      .filter((path): path is string => Boolean(path))
  }

  function reorderSiblingPaths(
    draggedPath: string,
    targetPath: string,
    position: 'before' | 'after',
    parentPath: string | null
  ): string[] | null {
    const siblings = groupSiblingPaths(parentPath)
    const nextSiblings = siblings.filter((path) => path !== draggedPath)
    const targetIndex = nextSiblings.indexOf(targetPath)
    if (targetIndex < 0) return null
    nextSiblings.splice(
      targetIndex + (position === 'after' ? 1 : 0),
      0,
      draggedPath
    )
    return nextSiblings
  }

  function groupAtPointer(
    clientX: number,
    clientY: number
  ): { group: GroupSummary; row: HTMLElement } | null {
    const groupList = document.querySelector<HTMLElement>(
      '.account-subnav__group-list'
    )
    if (!groupList) return null
    const listRect = groupList.getBoundingClientRect()
    if (
      clientX < listRect.left - 8 ||
      clientX > listRect.right + 8 ||
      clientY < listRect.top - 8 ||
      clientY > listRect.bottom + 8
    ) {
      return null
    }

    const directRow = (
      document.elementFromPoint(clientX, clientY) as Element | null
    )?.closest<HTMLElement>('.account-subnav__group-row')
    let row =
      directRow && groupList.contains(directRow) ? directRow : null
    if (!row) {
      let nearestDistance = Number.POSITIVE_INFINITY
      for (const candidate of groupList.querySelectorAll<HTMLElement>(
        ':scope > .account-subnav__group-row'
      )) {
        const rect = candidate.getBoundingClientRect()
        const distance =
          clientY < rect.top
            ? rect.top - clientY
            : clientY > rect.bottom
              ? clientY - rect.bottom
              : 0
        if (distance < nearestDistance) {
          nearestDistance = distance
          row = candidate
        }
      }
    }

    const path = row?.dataset.groupPath
    if (!row || !path) return null
    const group = groups.find((candidate) => groupDragPath(candidate) === path)
    return group ? { group, row } : null
  }

  function beginGroupPointerDrag(
    event: React.PointerEvent<HTMLElement>,
    group: GroupSummary
  ): void {
    if (event.button !== 0) return
    const dragPath = groupDragPath(group)
    if (!dragPath) return

    groupDragCleanupRef.current?.()
    const sourceRow = event.currentTarget
    const pointerId = event.pointerId
    const startX = event.clientX
    const startY = event.clientY
    let active = false
    let latestTarget: {
      group: GroupSummary
      position: GroupDropPosition
    } | null = null
    let latestTargetSignature: string | null = null
    let hoverExpandTimer: number | null = null
    let hoverExpandPath: string | null = null
    let ghost: HTMLDivElement | null = null
    const clearHoverExpand = (): void => {
      if (hoverExpandTimer !== null) window.clearTimeout(hoverExpandTimer)
      hoverExpandTimer = null
      hoverExpandPath = null
    }
    const cleanup = (): void => {
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerup', onPointerUp)
      document.removeEventListener('pointercancel', onPointerCancel)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('blur', onPointerCancel)
      clearHoverExpand()
      ghost?.remove()
      ghost = null
      if (sourceRow.hasPointerCapture(pointerId)) {
        sourceRow.releasePointerCapture(pointerId)
      }
      document.body.classList.remove('is-dragging-group')
      if (groupDragCleanupRef.current === cleanup) {
        groupDragCleanupRef.current = null
      }
    }
    const onKeyDown = (keyEvent: KeyboardEvent): void => {
      if (keyEvent.key === 'Escape') {
        keyEvent.preventDefault()
        onPointerCancel()
      }
    }

    const clearDragState = (): void => {
      draggedGroupPathRef.current = null
      setDraggedGroupPath(null)
      setGroupDropTarget(null)
    }

    const onPointerMove = (moveEvent: PointerEvent): void => {
      if (moveEvent.pointerId !== pointerId) return
      if (
        !active &&
        Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 4
      ) {
        return
      }
      if (!active) {
        active = true
        suppressGroupClickRef.current = true
        draggedGroupPathRef.current = dragPath
        setDraggedGroupPath(dragPath)
        document.body.classList.add('is-dragging-group')
        const ghostGroupPath = group.actualName ?? ''
        const ghostCount = groupsWithChildren.has(ghostGroupPath)
          ? (groupTotals.get(ghostGroupPath) ?? group.count)
          : group.count
        ghost = document.createElement('div')
        ghost.className = 'account-subnav__group-drag-ghost'
        ghost.textContent = `${group.name}  ${ghostCount}`
        document.body.appendChild(ghost)
        try {
          sourceRow.setPointerCapture(pointerId)
        } catch {
          // Document listeners still handle the drag when capture is unavailable.
        }
      }
      moveEvent.preventDefault()
      if (ghost) {
        ghost.style.transform = `translate(${moveEvent.clientX + 14}px, ${moveEvent.clientY + 10}px) rotate(-1.5deg)`
      }
      const listEl = document.querySelector<HTMLElement>('.account-subnav__group-list')
      if (listEl) {
        const listRect = listEl.getBoundingClientRect()
        const outsideX = Math.max(
          listRect.left - moveEvent.clientX,
          moveEvent.clientX - listRect.right,
          0
        )
        const outsideY = Math.max(
          listRect.top - moveEvent.clientY,
          moveEvent.clientY - listRect.bottom,
          0
        )
        if (outsideX > 120 || outsideY > 120) {
          onPointerCancel()
          return
        }
        const scrollRegion =
          listEl.scrollHeight > listEl.clientHeight
            ? listEl
            : listEl.parentElement
        if (
          scrollRegion &&
          scrollRegion.scrollHeight > scrollRegion.clientHeight
        ) {
          const scrollRect = scrollRegion.getBoundingClientRect()
          if (moveEvent.clientY < scrollRect.top + 24) {
            scrollRegion.scrollTop -= 6
          } else if (moveEvent.clientY > scrollRect.bottom - 24) {
            scrollRegion.scrollTop += 6
          }
        }
      }
      const hit = groupAtPointer(moveEvent.clientX, moveEvent.clientY)
      if (!hit) {
        if (latestTarget) {
          latestTarget = null
          latestTargetSignature = null
          setGroupDropTarget(null)
        }
        return
      }
      const rect = hit.row.getBoundingClientRect()
      const offset = (moveEvent.clientY - rect.top) / Math.max(1, rect.height)
      const targetHasChildren = groupsWithChildren.has(hit.group.actualName ?? '')
      // 中间 50% 始终表示“移入该分组”，这样叶子分组也能成为父级；
      // 顶部/底部 25% 仍用于同级重排。
      const requested: GroupDropPosition =
        offset < 0.25 ? 'before' : offset > 0.75 ? 'after' : 'inside'
      const targetHoverPath = hit.group.actualName
      if (
        targetHasChildren &&
        targetHoverPath &&
        collapsedGroupPaths.has(targetHoverPath)
      ) {
        const expandPath = targetHoverPath
        if (hoverExpandPath !== expandPath) {
          clearHoverExpand()
          hoverExpandPath = expandPath
          hoverExpandTimer = window.setTimeout(() => {
            hoverExpandTimer = null
            setCollapsedGroupPaths((current) => {
              if (!current.has(expandPath)) return current
              const next = new Set(current)
              next.delete(expandPath)
              persistCollapsedGroupPaths(next)
              return next
            })
          }, 600)
        }
      } else if (hoverExpandTimer !== null) {
        clearHoverExpand()
      }
      const position = resolveGroupDropPosition(dragPath, hit.group, requested)
      const targetPath = groupDragPath(hit.group)
      if (!position || !targetPath) {
        if (latestTarget) {
          latestTarget = null
          latestTargetSignature = null
          setGroupDropTarget(null)
        }
        return
      }
      const targetSignature = `${targetPath}\u0000${position}`
      if (targetSignature === latestTargetSignature) return
      latestTargetSignature = targetSignature
      latestTarget = { group: hit.group, position }
      setGroupDropTarget({ path: targetPath, position })
    }

    const onPointerUp = (upEvent: PointerEvent): void => {
      if (upEvent.pointerId !== pointerId) return
      if (!active) {
        cleanup()
        clearDragState()
        return
      }
      upEvent.preventDefault()
      cleanup()
      clearDragState()
      const target = latestTarget
      if (target) {
        void moveGroupToTarget(dragPath, target.group, target.position).then(
          (settledPath) => {
            if (!settledPath) return
            setSettledGroupPath(settledPath)
            window.setTimeout(() => {
              setSettledGroupPath((current) =>
                current === settledPath ? null : current
              )
            }, 260)
          }
        )
      }
      window.setTimeout(() => {
        suppressGroupClickRef.current = false
      }, 0)
    }

    const onPointerCancel = (): void => {
      cleanup()
      clearDragState()
      suppressGroupClickRef.current = false
    }

    groupDragCleanupRef.current = cleanup
    document.addEventListener('pointermove', onPointerMove, { passive: false })
    document.addEventListener('pointerup', onPointerUp)
    document.addEventListener('pointercancel', onPointerCancel)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('blur', onPointerCancel)
  }

  function resolveGroupDropPosition(
    draggedPath: string,
    target: GroupSummary,
    position: GroupDropPosition
  ): GroupDropPosition | null {
    const targetPath =
      target.actualName ?? (target.key === UNGROUPED_KEY ? UNGROUPED_KEY : null)
    if (!targetPath || targetPath === draggedPath) return null
    const draggedIsUngrouped = draggedPath === UNGROUPED_KEY
    const targetIsUngrouped = targetPath === UNGROUPED_KEY
    let resolvedPosition = position
    if (draggedIsUngrouped || targetIsUngrouped) {
      if (draggedIsUngrouped && target.parentPath !== null) return null
      if (targetIsUngrouped && groupParentPath(draggedPath) !== null) return null
      // 「未分组」固定在最上面，别的分组不能拖到它前面去。
      if (targetIsUngrouped && resolvedPosition === 'before') return null
      if (resolvedPosition === 'inside') resolvedPosition = 'after'
    }
    if (targetPath.startsWith(`${draggedPath}${GROUP_PATH_SEPARATOR}`)) return null

    if (resolvedPosition === 'inside') {
      if (groupParentPath(draggedPath) === targetPath) return null
      const source = groups.find((group) => group.actualName === draggedPath)
      if (!source) return null
      const sourceLevel = groupLevel(draggedPath)
      const sourceMaxLevel = Math.max(
        sourceLevel,
        ...groups
          .filter(
            (group) =>
              group.actualName === draggedPath ||
              group.actualName?.startsWith(`${draggedPath}${GROUP_PATH_SEPARATOR}`)
          )
          .map((group) => groupLevel(group.actualName ?? group.key))
      )
      const resultDepth = groupLevel(targetPath) + 1 + (sourceMaxLevel - sourceLevel)
      return resultDepth <= GROUP_MAX_DEPTH ? 'inside' : null
    }

    const targetParent = groupParentPath(targetPath)
    if (targetParent?.startsWith(`${draggedPath}${GROUP_PATH_SEPARATOR}`)) return null
    if (targetParent === groupParentPath(draggedPath)) {
      const siblings = groupSiblingPaths(targetParent)
      const nextSiblings = reorderSiblingPaths(
        draggedPath,
        targetPath,
        resolvedPosition,
        targetParent
      )
      if (
        nextSiblings &&
        nextSiblings.join('\u0000') === siblings.join('\u0000')
      ) {
        return null
      }
    }
    return resolvedPosition
  }

  async function moveGroupToTarget(
    draggedPath: string,
    target: GroupSummary,
    position: GroupDropPosition
  ): Promise<string | null> {
    const targetPath = groupDragPath(target)
    if (!targetPath) return null
    const destinationParent =
      position === 'inside'
        ? target.actualName ?? null
        : target.actualName
          ? groupParentPath(target.actualName)
          : null
    const currentParent = groupParentPath(draggedPath)

    if (destinationParent === currentParent) {
      const siblings = groupSiblingPaths(destinationParent)
      const nextSiblings = reorderSiblingPaths(
        draggedPath,
        targetPath,
        position === 'after' ? 'after' : 'before',
        destinationParent
      )
      if (!nextSiblings || nextSiblings.join('\u0000') === siblings.join('\u0000')) {
        return null
      }
      const nextOrder = groups
        .map(groupDragPath)
        .filter((path): path is string => Boolean(path))
      const siblingSet = new Set(siblings)
      let siblingIndex = 0
      for (let index = 0; index < nextOrder.length; index += 1) {
        const currentPath = nextOrder[index]
        if (!currentPath || !siblingSet.has(currentPath)) continue
        const replacement = nextSiblings[siblingIndex]
        if (replacement) nextOrder[index] = replacement
        siblingIndex += 1
      }
      await saveGroupOrder(nextOrder)
      return draggedPath
    }

    setGroupActionBusy(true)
    try {
      const result = await window.autologin.groups.move({
        tabId: activeTabId,
        fromPath: draggedPath,
        ...(destinationParent ? { parentPath: destinationParent } : {})
      })
      expandGroupAncestors(result.toPath)
      setGroupFilter(result.toPath)
      await refreshAll()
      notify(
        'success',
        tr(
          `分组已移动到“${destinationParent ?? tr('顶层分组', 'Top level', '第一層分組')}”`,
          `Group moved to “${destinationParent ?? 'top level'}”.`,
          `分組已移動到「${destinationParent ?? '第一層分組'}」`
        )
      )
      return result.toPath
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('移动分组失败', 'Could not move group.', '移動分組失敗')
      )
      await refreshAll()
    } finally {
      setGroupActionBusy(false)
    }
    return null
  }

  function openGroupMenu(
    event: React.MouseEvent<HTMLElement>,
    group: GroupSummary
  ): void {
    event.preventDefault()
    event.stopPropagation()
    const path = groupDragPath(group)
    const left = Math.max(8, Math.min(event.clientX, window.innerWidth - 196))
    const top = Math.max(8, Math.min(event.clientY, window.innerHeight - 198))
    // Toggle：同一个分组再次右键 = 关闭，换分组才重新定位。
    setGroupMenu((current) =>
      current && path && groupDragPath(current.group) === path
        ? null
        : { group, left, top }
    )
  }

  function openGroupMenuFromKeyboard(
    event: React.KeyboardEvent<HTMLButtonElement>,
    group: GroupSummary
  ): void {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) {
      return
    }
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    setGroupMenu({
      group,
      left: Math.max(8, Math.min(rect.right + 6, window.innerWidth - 196)),
      top: Math.max(8, Math.min(rect.top, window.innerHeight - 198))
    })
  }

  // 方向键在“拖动点 / 分组名 / 展开 / 更多”四个控件之间移动焦点。
  function focusGroupRowControl(current: HTMLElement, selector: string): void {
    const target = current
      .closest('.account-subnav__group-row')
      ?.querySelector<HTMLElement>(selector)
    target?.focus()
  }

  async function renameSelectedGroup(): Promise<void> {
    if (!renameGroupTarget?.actualName) return
    const nextName = renameGroupValue.trim()
    if (!nextName || nextName === renameGroupTarget.actualName) {
      setRenameGroupTarget(null)
      return
    }
    setGroupActionBusy(true)
    try {
      await window.autologin.groups.rename(
        renameGroupTarget.actualName,
        nextName,
        activeTabId
      )
      const nextPath = renameGroupTarget.parentPath
        ? `${renameGroupTarget.parentPath}${GROUP_PATH_SEPARATOR}${nextName}`
        : nextName
      if (groupFilter === renameGroupTarget.key) setGroupFilter(nextPath)
      await refreshAll()
      setRenameGroupTarget(null)
      notify('success', tr('分组已重命名', 'Group renamed.', '分組已重新命名'))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('重命名分组失败', 'Could not rename group.', '重新命名分組失敗')
      )
    } finally {
      setGroupActionBusy(false)
    }
  }

  async function deleteSelectedGroup(): Promise<void> {
    if (!deleteGroupTarget?.actualName) return
    setGroupActionBusy(true)
    try {
      const count = await window.autologin.groups.delete(
        deleteGroupTarget.actualName,
        activeTabId
      )
      if (groupFilter === deleteGroupTarget.key) setGroupFilter(null)
      await refreshAll()
      setDeleteGroupTarget(null)
      notify(
        'success',
        tr(
          `分组已删除，${count} 个站点已移至未分组`,
          `Group deleted. ${count} sites moved to Ungrouped.`,
          `分組已刪除，${count} 個站點已移至未分組`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('删除分组失败', 'Could not delete group.', '刪除分組失敗')
      )
    } finally {
      setGroupActionBusy(false)
    }
  }

  function openBatchStrategy(): void {
    if (selectedAccounts.length === 0) return
    const strategies = new Set(selectedAccounts.map((account) => account.loginStrategy))
    const sharedStrategy =
      strategies.size === 1 ? selectedAccounts[0]?.loginStrategy ?? 'auto' : 'auto'
    const browsers = new Set(selectedAccounts.map((account) => account.loginBrowser))
    const sharedBrowser =
      browsers.size === 1 ? selectedAccounts[0]?.loginBrowser ?? 'standalone' : 'standalone'
    const firstAccount = selectedAccounts[0]
    const autoSubmits = new Set(selectedAccounts.map((account) => account.site.autoSubmit))
    setBatchAutoSubmit(
      autoSubmits.size === 1 ? (selectedAccounts[0]?.site.autoSubmit ? 'on' : 'off') : 'keep'
    )
    const pureModes = new Set(
      selectedAccounts.map((account) => account.pureBrowserMode ?? true)
    )
    setBatchPureBrowserMode(
      pureModes.size === 1
        ? (selectedAccounts[0]?.pureBrowserMode ?? true)
          ? 'on'
          : 'off'
        : 'keep'
    )
    const candidateSteps = firstAccount?.manualSteps?.length
      ? structuredClone(firstAccount.manualSteps)
      : manualSelectorsToSteps(firstAccount?.manualSelectors)
    const candidateSignature = batchManualStepsSignature(candidateSteps)
    const sharedSteps = selectedAccounts.every((account) => {
      const steps = account.manualSteps?.length
        ? account.manualSteps
        : manualSelectorsToSteps(account.manualSelectors)
      return batchManualStepsSignature(steps) === candidateSignature
    })
      ? candidateSteps
      : []
    setBatchStrategy(sharedStrategy)
    setBatchBrowser(sharedBrowser)
    setBatchSteps(sharedSteps)
    setBatchStepTests({})
    setBatchStepTesting(null)
    setBatchIcon(null)
    setBatchIconFetchProgress(null)
    setBatchStrategyError('')
    setBatchStrategyOpen(true)
  }

  function closeBatchStrategy(): void {
    if (
      batchStrategyBusy ||
      batchSessionClearBusy ||
      batchIconBusy ||
      batchIconFetchBusy
    ) {
      return
    }
    setBatchStrategyOpen(false)
    setBatchSteps([])
    setBatchStepTests({})
    setBatchStepTesting(null)
    setBatchIcon(null)
    setBatchIconFetchProgress(null)
    setBatchIconFetchCancelBusy(false)
  }

  async function testBatchManualStep(step: RecipeStep): Promise<void> {
    const account = selectedAccounts[0]
    const selector = manualStepSelector(step).trim()
    if (!account || !selector) {
      notify(
        'info',
        selector
          ? tr('请先选择账号', 'Select an account first.', '請先選擇帳號')
          : tr('请先填写定位器', 'Enter a selector first.', '請先填寫定位器')
      )
      return
    }
    setBatchStepTesting(step.id)
    try {
      const result = await window.autologin.login.testSelector({
        accountId: account.id,
        field: selectorTestFieldForAction(step.type),
        selector,
        url: account.site.startUrl
      })
      setBatchStepTests((current) => ({ ...current, [step.id]: result }))
      notify(result.found ? 'success' : 'error', result.message)
    } catch (error) {
      const message =
        error instanceof Error
          ? error.message
          : tr('定位器测试失败', 'Element test failed.', '定位器測試失敗')
      setBatchStepTests((current) => ({
        ...current,
        [step.id]: { found: false, visible: false, count: 0, message }
      }))
      notify('error', message)
    } finally {
      setBatchStepTesting(null)
    }
  }

  async function applyBatchStrategy(): Promise<void> {
    if (batchSessionClearBusy || batchIconFetchBusy) return
    const normalizedSteps = normalizeManualSteps(batchSteps)
    const stepsProvided = normalizedSteps.length > 0
    if (
      batchStrategy === 'manual' &&
      stepsProvided &&
      !manualStepsAreComplete(normalizedSteps)
    ) {
      setBatchStrategyError(
        tr(
          '手动配置至少需要包含“输入用户名”和“输入密码”步骤，且每个步骤都要填写 Selector',
          'Manual configuration needs username and password steps with selectors.',
          '手動設定至少需要包含「輸入使用者名稱」和「輸入密碼」步驟，且每個步驟都要填寫 Selector'
        )
      )
      return
    }

    setBatchStrategyBusy(true)
    setBatchStrategyError('')
    try {
      await window.autologin.accounts.setStrategyBatch({
        accountIds: [...selectedIds],
        loginStrategy: batchStrategy,
        loginBrowser: batchBrowser,
        ...(batchAutoSubmit === 'keep' ? {} : { autoSubmit: batchAutoSubmit === 'on' }),
        ...(batchPureBrowserMode === 'keep'
          ? {}
          : { pureBrowserMode: batchPureBrowserMode === 'on' }),
        ...(batchStrategy === 'manual' && stepsProvided
          ? { manualSteps: normalizedSteps }
          : {})
      })
      await onRefresh()
      setBatchStrategyOpen(false)
      setBatchSteps([])
      setBatchStepTests({})
      setBatchStepTesting(null)
      setSelectedIds(new Set())
      const changedZh: string[] = []
      const changedEn: string[] = []
      const changedTw: string[] = []
      if (batchAutoSubmit !== 'keep') {
        changedZh.push('自动提交')
        changedEn.push('auto submit')
        changedTw.push('自動提交')
      }
      if (batchPureBrowserMode !== 'keep') {
        changedZh.push('纯净浏览器模式')
        changedEn.push('pure browser mode')
        changedTw.push('純淨瀏覽器模式')
      }
      notify(
        'success',
        tr(
          `已更新 ${selectedAccountCount} 个账号的登录配置和登录方式${changedZh.length > 0 ? `，并调整了${changedZh.join('、')}` : ''}`,
          `Updated login configuration and method for ${selectedAccountCount} accounts${changedEn.length > 0 ? `, including ${changedEn.join(' and ')}` : ''}.`,
          `已更新 ${selectedAccountCount} 個帳號的登入設定和登入方式${changedTw.length > 0 ? `，並調整了${changedTw.join('、')}` : ''}`
        )
      )
    } catch (error) {
      setBatchStrategyError(
        error instanceof Error
          ? error.message
          : tr('批量设置失败', 'Could not apply settings.', '批次設定失敗')
      )
    } finally {
      setBatchStrategyBusy(false)
    }
  }

  async function selectBatchIcon(
    event: React.ChangeEvent<HTMLInputElement>
  ): Promise<void> {
    if (batchSessionClearBusy || batchIconFetchBusy) return
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      notify('error', tr('请选择图片文件', 'Choose an image file.', '請選擇圖片檔案'))
      return
    }
    if (file.size > 512 * 1024) {
      notify(
        'error',
        tr(
          'Logo 文件不能超过 512 KB',
          'The logo must be 512 KB or smaller.',
          'Logo 檔案不能超過 512 KB'
        )
      )
      return
    }
    try {
      setBatchIcon(await readFileAsDataUrl(file))
    } catch {
      notify('error', tr('读取 Logo 失败', 'Could not read the logo.', '讀取 Logo 失敗'))
    }
  }

  async function applyBatchIcon(): Promise<void> {
    if (
      !batchIcon ||
      selectedIds.size === 0 ||
      batchSessionClearBusy ||
      batchIconBusy ||
      batchIconFetchBusy
    ) {
      return
    }
    const count = selectedIds.size
    setBatchIconBusy(true)
    try {
      await window.autologin.accounts.setIconBatch({
        accountIds: [...selectedIds],
        icon: batchIcon
      })
      await onRefresh()
      setBatchStrategyOpen(false)
      setBatchIcon(null)
      setSelectedIds(new Set())
      notify(
        'success',
        tr(
          `已更新 ${count} 个账号的 Logo`,
          `Updated the logo for ${count} accounts.`,
          `已更新 ${count} 個帳號的 Logo`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('批量更新 Logo 失败', 'Could not update logos.', '批次更新 Logo 失敗')
      )
    } finally {
      setBatchIconBusy(false)
    }
  }

  async function fetchBatchSiteIcons(): Promise<void> {
    if (
      selectedIds.size === 0 ||
      batchSessionClearBusy ||
      batchIconBusy ||
      batchIconFetchBusy
    ) {
      return
    }
    setBatchIconFetchBusy(true)
    setBatchStrategyError('')
    setBatchIconFetchProgress({
      totalAccounts: selectedIds.size,
      completedAccounts: 0,
      updatedSiteCount: 0,
      failedSiteCount: 0
    })
    const unsubscribeProgress =
      window.autologin.events.onAccountBatchIconFetchProgress(
        setBatchIconFetchProgress
      )
    try {
      const result = await window.autologin.accounts.fetchIconsBatch([
        ...selectedIds
      ])
      if (result.updatedAccounts > 0) await onRefresh()
      if (result.canceled) {
        notify(
          'info',
          result.updatedAccounts > 0
            ? tr(
                `已中断获取网站图标，已更新 ${result.updatedAccounts} 个账号`,
                `Icon download stopped after updating ${result.updatedAccounts} accounts.`,
                `已中斷取得網站圖示，已更新 ${result.updatedAccounts} 個帳號`
              )
            : tr(
                '已中断获取网站图标',
                'Site icon download stopped.',
                '已中斷取得網站圖示'
              )
        )
        return
      }
      if (result.failedSites.length === 0) {
        setBatchStrategyOpen(false)
        setBatchIcon(null)
        setSelectedIds(new Set())
        notify(
          'success',
          tr(
            `已获取并更新 ${result.updatedAccounts} 个账号的网站图标`,
            `Downloaded and updated site icons for ${result.updatedAccounts} accounts.`,
            `已取得並更新 ${result.updatedAccounts} 個帳號的網站圖示`
          )
        )
        return
      }
      const failed = result.failedSites.slice(0, 3).join('、')
      const remaining = Math.max(0, result.failedSites.length - 3)
      const details = remaining > 0 ? `${failed} 等 ${result.failedSites.length} 个站点` : failed
      setBatchStrategyError(
        tr(
          `已更新 ${result.updatedAccounts} 个账号；${details}未获取到图标。`,
          `Updated ${result.updatedAccounts} accounts; icons were unavailable for ${details}.`,
          `已更新 ${result.updatedAccounts} 個帳號；${details}未取得圖示。`
        )
      )
      notify(
        'info',
        tr(
          '部分站点图标未获取成功',
          'Some site icons could not be downloaded.',
          '部分站點圖示未取得成功'
        )
      )
    } catch (error) {
      setBatchStrategyError(
        error instanceof Error
          ? error.message
          : tr(
              '批量获取网站图标失败',
              'Could not download site icons.',
              '批次取得網站圖示失敗'
            )
      )
    } finally {
      unsubscribeProgress()
      setBatchIconFetchBusy(false)
      setBatchIconFetchProgress(null)
      setBatchIconFetchCancelBusy(false)
    }
  }

  async function cancelBatchIconFetch(): Promise<void> {
    if (!batchIconFetchBusy || batchIconFetchCancelBusy) return
    setBatchIconFetchCancelBusy(true)
    try {
      const canceled = await window.autologin.accounts.cancelIconFetchBatch()
      if (!canceled) setBatchIconFetchCancelBusy(false)
    } catch (error) {
      setBatchIconFetchCancelBusy(false)
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr(
              '中断获取网站图标失败',
              'Could not stop the site icon download.',
              '中斷取得網站圖示失敗'
            )
      )
    }
  }

  async function duplicateSelectedAccounts(): Promise<void> {
    if (selectedIds.size === 0 || batchSessionClearBusy) return
    const count = selectedIds.size
    setDuplicateBusy(true)
    try {
      await window.autologin.accounts.duplicate([...selectedIds])
      setSelectedIds(new Set())
      setBatchStrategyOpen(false)
      await onRefresh()
      notify(
        'success',
        tr(
          `已复制 ${count} 个账号`,
          `Copied ${count} accounts.`,
          `已複製 ${count} 個帳號`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('复制账号失败', 'Could not copy accounts.', '複製帳號失敗')
      )
    } finally {
      setDuplicateBusy(false)
    }
  }

  async function refreshAccounts(): Promise<void> {
    if (manualRefreshing) return
    const startedAt = Date.now()
    setManualRefreshing(true)
    try {
      await refreshAll()
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('刷新账号失败', 'Could not refresh accounts.', '重新整理帳號失敗')
      )
    } finally {
      const remaining = 500 - (Date.now() - startedAt)
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining))
      }
      setManualRefreshing(false)
    }
  }

  async function deleteSelectedAccounts(): Promise<void> {
    if (selectedIds.size === 0) return
    const count = selectedIds.size
    const ids = [...selectedIds]
    try {
      if (deleteClearSession) {
        await Promise.allSettled(
          ids.map((accountId) =>
            withSessionClearTimeout(window.autologin.login.clearSession(accountId))
          )
        )
      }
      const result = await window.autologin.accounts.deleteMany(ids)
      setDeleteSelectedOpen(false)
      setDeleteClearSession(false)
      setSelectedIds(new Set())
      selectionAnchorRef.current = null
      await refreshAll()
      if (result.deleted > 0) setTrashUndo({ ids, count: result.deleted })
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('批量删除账号失败', 'Could not delete selected accounts.', '批次刪除帳號失敗')
      )
    } finally {
      if (count === 0) setDeleteSelectedOpen(false)
    }
  }

  async function undoDeletedAccounts(): Promise<void> {
    if (!trashUndo) return
    const ids = trashUndo.ids
    setTrashUndo(null)
    try {
      await window.autologin.accounts.restoreMany(ids)
      await refreshAll()
      notify(
        'success',
        tr(
          `已恢复 ${ids.length} 个账号`,
          `Restored ${ids.length} account${ids.length === 1 ? '' : 's'}.`,
          `已還原 ${ids.length} 個帳號`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('恢复账号失败', 'Could not restore accounts.', '還原帳號失敗')
      )
    }
  }

  async function clearSelectedAccountSessions(): Promise<void> {
    if (selectedIds.size === 0) return
    const ids = [...selectedIds]
    setBatchSessionClearBusy(true)
    try {
      const results = await Promise.allSettled(
        ids.map((accountId) =>
          withSessionClearTimeout(window.autologin.login.clearSession(accountId))
        )
      )
      const cleared = results.filter((result) => result.status === 'fulfilled').length
      const failed = results.length - cleared
      if (failed === 0) {
        notify(
          'success',
          tr(
            `已清除 ${cleared} 个账号的网站会话`,
            `Cleared website sessions for ${cleared} account${cleared === 1 ? '' : 's'}.`,
            `已清除 ${cleared} 個帳號的網站工作階段`
          )
        )
      } else {
        const firstFailure = results.find(
          (result): result is PromiseRejectedResult => result.status === 'rejected'
        )
        const reason =
          firstFailure?.reason instanceof Error
            ? firstFailure.reason.message
            : String(firstFailure?.reason ?? '')
        notify(
          'error',
          tr(
            `已清除 ${cleared} 个账号，${failed} 个账号清除失败${
              reason ? `：${reason}` : ''
            }`,
            `Cleared ${cleared}; ${failed} account${failed === 1 ? '' : 's'} failed.${
              reason ? ` ${reason}` : ''
            }`,
            `已清除 ${cleared} 個帳號，${failed} 個帳號清除失敗${
              reason ? `：${reason}` : ''
            }`
          )
        )
      }
    } finally {
      setBatchSessionClearConfirm(false)
      setBatchSessionClearBusy(false)
    }
  }

  function toggleAccountSelection(accountId: string, shiftKey = false): void {
    if (shiftKey && selectionAnchorRef.current) {
      const anchorIndex = pagedAccounts.findIndex(
        (account) => account.id === selectionAnchorRef.current
      )
      const targetIndex = pagedAccounts.findIndex((account) => account.id === accountId)
      if (anchorIndex >= 0 && targetIndex >= 0) {
        const start = Math.min(anchorIndex, targetIndex)
        const end = Math.max(anchorIndex, targetIndex)
        const rangeIds = pagedAccounts
          .slice(start, end + 1)
          .map((account) => account.id)
        setSelectedIds((current) => new Set([...current, ...rangeIds]))
        return
      }
    }
    setSelectedIds((current) => {
      const next = new Set(current)
      if (next.has(accountId)) next.delete(accountId)
      else next.add(accountId)
      return next
    })
    selectionAnchorRef.current = accountId
  }

  function toggleSelectAll(): void {
    setSelectedIds((current) => {
      const next = new Set(current)
      if (allPageSelected) {
        for (const account of pagedAccounts) next.delete(account.id)
        selectionAnchorRef.current = null
      } else {
        for (const account of pagedAccounts) next.add(account.id)
        selectionAnchorRef.current = pagedAccounts[0]?.id ?? null
      }
      return next
    })
  }

  // 关抽屉后把焦点还给打开它的那一行：抽屉是 portal + 焦点锁，卸载时只会把焦点
  // 还给打开前的元素（鼠标双击时那是 body），这里补一次「回到触发行」。
  function closeAccountDrawer(): void {
    const accountId = drawer?.mode === 'edit' ? drawerAccount?.id : undefined
    setDrawer(null)
    if (!accountId) return
    window.requestAnimationFrame(() => {
      accountListRef.current
        ?.querySelector<HTMLElement>(`.account-row[data-account-id="${accountId}"]`)
        ?.focus()
    })
  }

  // 点列表空白处也取消选中：不用非得到底部批量条按「取消」。
  // 行、表头、按钮这些自己能处理点击的地方一律放过，避免和行选择/排序/菜单打架。
  function handleTableBackgroundClick(event: React.MouseEvent<HTMLDivElement>): void {
    if (selectedIds.size === 0) return
    const target = event.target
    if (!(target instanceof HTMLElement)) return
    if (
      target.closest(
        '.account-row, .account-list__header, button, a, input, select, textarea, [role="menu"], [role="dialog"]'
      )
    ) {
      return
    }
    setSelectedIds(new Set())
    selectionAnchorRef.current = null
  }

  async function openSelected(): Promise<void> {
    if (selectedIds.size === 0) return
    const usesBuiltinBrowser = selectedAccounts.some(
      (account) => account.loginBrowser === 'builtin'
    )
    const opened = await onStartBatch([...selectedIds])
    if (opened) {
      setSelectedIds(new Set())
      selectionAnchorRef.current = null
      if (usesBuiltinBrowser) setView('browser')
    }
  }

  async function openSelectedBookmarks(): Promise<void> {
    if (view !== 'bookmarks' || selectedIds.size === 0 || bookmarkBatchOpenBusy) {
      return
    }
    const ids = [...selectedIds]
    setBookmarkBatchOpenBusy(true)
    try {
      const results = await Promise.allSettled(
        ids.map((accountId) => window.autologin.bookmarks.visit(accountId))
      )
      const failedIds: string[] = []
      results.forEach((result, index) => {
        const accountId = ids[index]
        if (result.status === 'rejected' || result.value.status !== 'success') {
          if (accountId) failedIds.push(accountId)
        }
      })
      const openedCount = ids.length - failedIds.length
      const failedCount = failedIds.length
      if (openedCount > 0) {
        notify(
          failedCount === 0 ? 'success' : 'info',
          failedCount === 0
            ? tr(
                `已打开 ${openedCount} 个书签`,
                `Opened ${openedCount} bookmark${openedCount === 1 ? '' : 's'}.`,
                `已開啟 ${openedCount} 個書籤`
              )
            : tr(
                `已打开 ${openedCount} 个书签，${failedCount} 个失败`,
                `Opened ${openedCount} bookmark${openedCount === 1 ? '' : 's'}; ${failedCount} failed.`,
                `已開啟 ${openedCount} 個書籤，${failedCount} 個失敗`
              )
        )
      } else {
        notify(
          'error',
          tr(
            `打开 ${failedCount} 个书签失败`,
            `Could not open ${failedCount} bookmark${failedCount === 1 ? '' : 's'}.`,
            `開啟 ${failedCount} 個書籤失敗`
          )
        )
      }
      if (failedCount === 0) {
        setSelectedIds(new Set())
        selectionAnchorRef.current = null
      } else {
        setSelectedIds(new Set(failedIds))
        selectionAnchorRef.current = failedIds.at(-1) ?? null
      }
    } finally {
      setBookmarkBatchOpenBusy(false)
    }
  }

  function toggleStatusFilterOption(tag: AccountFilterTag): void {
    setStatusFilter((current) => {
      const next = new Set(current)
      if (next.has(tag)) next.delete(tag)
      else next.add(tag)
      return next
    })
    setAccountPage(1)
  }

  function renderStatusFilterOption(tag: AccountFilterTag): React.JSX.Element {
    const checked = statusFilter.has(tag)
    const count = statusFilterCounts[tag]
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={checked}
        className={`account-status-filter__option${checked ? ' is-checked' : ''}${
          count === 0 ? ' is-zero' : ''
        }${isRecordingFilterTag(tag) ? ' is-recording' : ''}`}
        key={tag}
        onClick={() => toggleStatusFilterOption(tag)}
      >
        <span className="account-status-filter__check" aria-hidden="true">
          {checked && <Check size={11} />}
        </span>
        <span>{statusTagLabel(tag, tr)}</span>
        <small>{count}</small>
      </button>
    )
  }

  function placeStatusFilterPanel(): void {
    const button = statusFilterButtonRef.current
    if (!button) return
    const rect = button.getBoundingClientRect()
    const width = 252
    setStatusFilterAnchor((current) => {
      const next = {
        left: Math.max(
          12,
          Math.min(rect.right - width, window.innerWidth - width - 12)
        ),
        top: rect.bottom + 6
      }
      return current.left === next.left && current.top === next.top
        ? current
        : next
    })
  }

  function clearStatusFilters(): void {
    setStatusFilter(new Set())
    setAccountPage(1)
  }

  function handleStatusFilterKeyDown(
    event: React.KeyboardEvent<HTMLDivElement>
  ): void {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const options = [
      ...(statusFilterPanelRef.current?.querySelectorAll<HTMLButtonElement>(
        '[role="checkbox"]'
      ) ?? [])
    ]
    if (options.length === 0) return
    event.preventDefault()
    const currentIndex = options.indexOf(
      event.target as HTMLButtonElement
    )
    const offset = event.key === 'ArrowDown' ? 1 : -1
    const nextIndex =
      currentIndex < 0
        ? 0
        : (currentIndex + offset + options.length) % options.length
    options[nextIndex]?.focus()
  }

  async function openAccount(account: AccountWithSite): Promise<void> {
    if (view === 'bookmarks') {
      setDrawer(null)
      try {
        const entry = await window.autologin.bookmarks.visit(account.id)
        if (entry.status === 'success') {
          notify(
            'success',
            tr(
              `已在默认浏览器中访问“${account.site.name}”`,
              `Opened “${account.site.name}” in your default browser.`,
              `已在預設瀏覽器中造訪「${account.site.name}」`
            )
          )
        } else {
          notify(
            'error',
            entry.reason ||
              tr('无法打开书签', 'Could not open the bookmark.', '無法開啟書籤')
          )
        }
      } catch (error) {
        notify(
          'error',
          error instanceof Error
            ? error.message
            : tr('访问书签失败', 'Could not visit the bookmark.', '造訪書籤失敗')
        )
      }
      return
    }
    const tags = accountTags(account.site, account)
    if (tags.includes('needs-url')) {
      setDrawer({
        mode: 'edit',
        accountId: account.id,
        focusField: 'url'
      })
      notify(
        'info',
        tr(
          `“${account.site.name}”需要先补全登录地址，补全后即可登录`,
          `Add a sign-in URL for “${account.site.name}” to continue.`,
          `「${account.site.name}」需要先補全登入位址，補全後即可登入`
        )
      )
      return
    }
    if (tags.includes('needs-username')) {
      setDrawer({
        mode: 'edit',
        accountId: account.id,
        focusField: 'username'
      })
      notify(
        'info',
        tr(
          `“${account.site.name}”需要先补全用户名，补全后即可登录`,
          `Add a username for “${account.site.name}” to continue.`,
          `「${account.site.name}」需要先補全使用者名稱，補全後即可登入`
        )
      )
      return
    }
    if (tags.includes('needs-password')) {
      setDrawer({
        mode: 'edit',
        accountId: account.id,
        focusField: 'password'
      })
      notify(
        'info',
        tr(
          `“${account.site.name}”需要先补全密码，补全后即可登录`,
          `Add a password for “${account.site.name}” to continue.`,
          `「${account.site.name}」需要先補全密碼，補全後即可登入`
        )
      )
      return
    }
    const pureBrowserMode = account.pureBrowserMode ?? true
    const opened = await onStartBatch([account.id])
    if (opened) {
      setDrawer(null)
      if (!pureBrowserMode) {
        // 关闭纯净模式后只剩「普通打开」：没有内置浏览器可切，提示用户自己完成登录。
        notify(
          'info',
          tr(
            `“${account.site.name}”已用默认浏览器打开，请在浏览器里手动登录`,
            `“${account.site.name}” is open in your default browser — sign in there.`,
            `「${account.site.name}」已用預設瀏覽器開啟，請在瀏覽器中手動登入`
          )
        )
        return
      }
      if (account.loginBrowser === 'builtin') setView('browser')
    }
  }

  function handleSaved(_account: AccountWithSite, message: string): void {
    setDrawer(null)
    void refreshAll()
    notify('success', message)
  }

  return (
    <div
      className={`app-shell${sidebarCollapsed ? ' is-sidebar-collapsed' : ''}`}
    >
      <aside className={`sidebar${sidebarCollapsed ? ' is-collapsed' : ''}`}>
        <nav className="sidebar-nav sidebar-nav--grouped" aria-label={tr('主导航', 'Main navigation', '主導覽')}>
          <section className="sidebar-section">
            <button
              className={`sidebar-nav__item${view === 'accounts' ? ' is-active' : ''}`}
              onClick={chooseAllAccounts}
              aria-label={tr('账号', 'Accounts', '帳號')}
              title={tr('账号', 'Accounts', '帳號')}
            >
              <KeyRound size={17} />
              <span>{tr('账号', 'Accounts', '帳號')}</span>
            </button>
            <button
              className={`sidebar-nav__item${view === 'bookmarks' ? ' is-active' : ''}`}
              onClick={chooseBookmarks}
              aria-label={tr('书签', 'Bookmarks', '書籤')}
              title={tr('书签', 'Bookmarks', '書籤')}
            >
              <Bookmark size={17} />
              <span>{tr('书签', 'Bookmarks', '書籤')}</span>
            </button>
            <button
              className={`sidebar-nav__item${view === 'insights' ? ' is-active' : ''}`}
              onClick={() => switchView('insights')}
              aria-label={tr('统计', 'Insights', '統計')}
              title={tr('统计', 'Insights', '統計')}
            >
              <BarChart3 size={17} />
              <span>{tr('统计', 'Insights', '統計')}</span>
            </button>
            <button
              className={`sidebar-nav__item${view === 'browser' ? ' is-active' : ''}`}
              onClick={() => switchView('browser')}
              aria-label={tr('浏览器', 'Browser', '瀏覽器')}
              title={tr('浏览器', 'Browser', '瀏覽器')}
            >
              <Globe2 size={17} />
              <span>{tr('浏览器', 'Browser', '瀏覽器')}</span>
            </button>
            <button
              className={`sidebar-nav__item${
                view === 'tools' || view === 'passwordGenerator' ? ' is-active' : ''
              }`}
              onClick={() => switchView('tools')}
              aria-label={tr('工具', 'Tools', '工具')}
              title={tr('工具', 'Tools', '工具')}
            >
              <Wrench size={17} />
              <span>{tr('工具', 'Tools', '工具')}</span>
            </button>
            <button
              className={`sidebar-nav__item${
                view === 'loginLogs' || view === 'appLogs'
                  ? ' is-active'
                  : ''
              }`}
              onClick={() => chooseLogView('loginLogs')}
              aria-label={tr('日志', 'Logs', '日誌')}
              title={tr('日志', 'Logs', '日誌')}
            >
              <FileClock size={17} />
              <span>{tr('日志', 'Logs', '日誌')}</span>
            </button>
            <button
              className={`sidebar-nav__item${view === 'trash' ? ' is-active' : ''}`}
              onClick={() => switchView('trash')}
              aria-label={tr('回收站', 'Recycle Bin', '回收站')}
              title={tr('回收站', 'Recycle Bin', '回收站')}
            >
              <ArchiveRestore size={17} />
              <span>{tr('回收站', 'Recycle Bin', '回收站')}</span>
            </button>
          </section>
        </nav>


        <div className="sidebar-bottom">
          {updateState &&
            (updateState.phase === 'downloading' || updateState.phase === 'downloaded') && (
              <button
                type="button"
                className={`sidebar-update-progress is-${updateState.phase}`}
                onClick={() => chooseSettingsModule('about')}
                aria-label={
                  updateState.phase === 'downloaded'
                    ? tr(
                        '更新已下载，打开关于与更新',
                        'Update downloaded. Open About & updates.',
                        '更新已下載，開啟關於與更新'
                      )
                    : tr(
                        `更新下载进度 ${Math.round(updateState.percent ?? 0)}%，打开关于与更新`,
                        `Update download ${Math.round(updateState.percent ?? 0)}%. Open About & updates.`,
                        `更新下載進度 ${Math.round(updateState.percent ?? 0)}%，開啟關於與更新`
                      )
                }
              >
                <span className="sidebar-update-progress__label">
                  {updateState.phase === 'downloaded' ? (
                    <Check size={14} aria-hidden="true" />
                  ) : (
                    <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  )}
                  <span>
                    {updateState.phase === 'downloaded'
                      ? tr('更新已就绪', 'Update ready', '更新已就緒')
                      : updateState.downloadMode === 'full'
                        ? tr(
                            '正在下载完整安装包',
                            'Downloading full installer',
                            '正在下載完整安裝包'
                          )
                        : tr('正在下载更新', 'Downloading update', '正在下載更新')}
                  </span>
                  <strong>
                    {Math.round(
                      updateState.phase === 'downloaded' ? 100 : updateState.percent ?? 0
                    )}
                    %
                  </strong>
                </span>
                <span
                  className="sidebar-update-progress__track"
                  role="progressbar"
                  aria-label={tr('更新下载进度', 'Update download progress', '更新下載進度')}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(
                    updateState.phase === 'downloaded' ? 100 : updateState.percent ?? 0
                  )}
                >
                  <span
                    style={{
                      width: `${Math.max(
                        0,
                        Math.min(
                          100,
                          updateState.phase === 'downloaded'
                            ? 100
                            : updateState.percent ?? 0
                        )
                      )}%`
                    }}
                  />
                </span>
              </button>
            )}
          <div className="sidebar-actions">
            <button
              type="button"
              className="sidebar-action sidebar-action--icon"
              onClick={() => void onLock()}
              aria-label={tr('立即锁定', 'Lock now', '立即鎖定')}
              title={tr('立即锁定', 'Lock now', '立即鎖定')}
              data-tip-placement="right"
            >
              <LockKeyhole size={17} />
              <span>{tr('锁定', 'Lock', '鎖定')}</span>
            </button>
            <button
              type="button"
              className={`sidebar-action sidebar-action--icon${
                view === 'settings' ? ' is-active' : ''
              }`}
              onClick={openSettings}
              aria-label={tr('设置', 'Settings', '設定')}
              title={tr('设置', 'Settings', '設定')}
              data-tip-placement="right"
            >
              <Settings size={17} />
              <span>{tr('设置', 'Settings', '設定')}</span>
            </button>
          </div>
        </div>
      </aside>

      {tabMenu && (
        <div
          className="account-tab-menu"
          role="menu"
          aria-label={tr('标签页操作', 'Tab actions', '標籤頁操作')}
          style={{ left: tabMenu.left, top: tabMenu.top }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => beginRenameTab(tabMenu.tab)}
          >
            <Pencil size={14} />
            {tabMenu.tab.source === 'bookmarks'
              ? tr('重命名标签页', 'Rename tab', '重新命名標籤頁')
              : tr('重命名数据库', 'Rename database', '重新命名資料庫')}
          </button>
          <div className="account-tab-menu__colors">
            <span>{tr('标签颜色', 'Tab color', '標籤顏色')}</span>
            <div>
              {ACCOUNT_TAB_COLORS.map((color) => (
                <button
                  type="button"
                  className={`account-tab-color${
                    tabMenu.tab.color.toLocaleLowerCase() === color.toLocaleLowerCase()
                      ? ' is-active'
                      : ''
                  }`}
                  key={color}
                  style={{ '--tab-color': color } as React.CSSProperties}
                  onClick={() => void setTabColor(tabMenu.tab, color)}
                  aria-label={tr(`选择颜色 ${color}`, `Choose color ${color}`, `選擇顏色 ${color}`)}
                  title={color}
                >
                  {tabMenu.tab.color.toLocaleLowerCase() === color.toLocaleLowerCase() && (
                    <Check size={11} />
                  )}
                </button>
              ))}
            </div>
          </div>
          <div className="account-context-menu__divider" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            onClick={() => void revealTabDatabase(tabMenu.tab)}
          >
            <FolderOpen size={14} />
            {tabMenu.tab.source === 'bookmarks'
              ? tr('打开标签页所在文件夹', 'Open tab folder', '開啟標籤頁資料夾')
              : tr('打开数据库所在文件夹', 'Open database folder', '開啟資料庫資料夾')}
          </button>
          {tabMenu.tab.source !== 'bookmarks' &&
            !lockedTabIds.has(tabMenu.tab.id) && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = tabMenu.tab
                  setTabMenu(null)
                  void onLockTab(target.id)
                }}
              >
                <LockKeyhole size={14} />
                {tr('锁定数据库', 'Lock database', '鎖定資料庫')}
              </button>
            )}
          <div className="account-context-menu__divider" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => openTabDeletePrompt(tabMenu.tab)}
          >
            <Trash2 size={14} />
            {tabMenu.tab.source === 'bookmarks'
              ? tr('删除书签', 'Delete bookmarks', '刪除書籤')
              : tr('删除数据库', 'Delete database', '刪除資料庫')}
          </button>
        </div>
      )}

      {tabDeletePrompt && (
        <Modal
          title={
            tabDeletePrompt.tab.source === 'bookmarks'
              ? tr(
                  '删除「' + tabDeletePrompt.tab.name + '」？',
                  'Delete “' + tabDeletePrompt.tab.name + '”?',
                  '刪除「' + tabDeletePrompt.tab.name + '」？'
                )
              : tr(
                  '删除「' + tabDeletePrompt.tab.name + '」？',
                  'Delete “' + tabDeletePrompt.tab.name + '”?',
                  '刪除「' + tabDeletePrompt.tab.name + '」？'
                )
          }
          onClose={() => {
            if (!tabDeletePrompt.busy) setTabDeletePrompt(null)
          }}
          width="460px"
          className="tab-delete-dialog"
        >
          <p className="modal-description tab-delete-dialog__lede">
            {tabDeletePrompt.tab.source === 'bookmarks'
              ? tr(
                  '这个书签标签和它的浏览记录会永久删除，无法恢复。',
                  'This bookmark tab and its history are removed for good.',
                  '這個書籤標籤和它的瀏覽紀錄會永久刪除，無法復原。'
                )
              : tr(
                  '这个数据库和它的 ' +
                    tabDeletePrompt.accountCount +
                    ' 个账号会从磁盘永久删除，无法恢复。',
                  'This database and its ' +
                    tabDeletePrompt.accountCount +
                    ' accounts are removed from disk for good.',
                  '這個資料庫和它的 ' +
                    tabDeletePrompt.accountCount +
                    ' 個帳號會從磁碟永久刪除，無法復原。'
                )}
          </p>
          <p className="tab-delete-dialog__hint">
            {tabDeletePrompt.tab.source === 'bookmarks'
              ? tr(
                  '关闭标签页不会删除数据，只有这里会。',
                  'Closing a tab keeps the data; only this does not.',
                  '關閉標籤頁不會刪除資料，只有這裡會。'
                )
              : tr(
                  '关闭数据库不会删除文件，只有这里会。',
                  'Closing a database keeps the file; only this does not.',
                  '關閉資料庫不會刪除檔案，只有這裡會。'
                )}
          </p>
          {(tabDeletePrompt.latestBackupPath ||
            tabDeletePrompt.tab.source !== 'bookmarks') && (
            <div className="tab-delete-dialog__options">
              {tabDeletePrompt.latestBackupPath && (
                <p className="tab-delete-dialog__backup" title={tabDeletePrompt.latestBackupPath}>
                  <span>{tr('最近备份', 'Latest backup', '最近備份')}</span>
                  <code>{tabDeletePrompt.latestBackupPath}</code>
                </p>
              )}
              {tabDeletePrompt.tab.source !== 'bookmarks' && (
                <label className="tab-delete-dialog__option">
                  <input
                    type="checkbox"
                    checked={tabDeletePrompt.backup}
                    onChange={(event) =>
                      setTabDeletePrompt({
                        ...tabDeletePrompt,
                        backup: event.target.checked
                      })
                    }
                    disabled={tabDeletePrompt.busy}
                  />
                  <span>
                    {tr(
                      '删除前先写一份新备份',
                      'Write a fresh backup first',
                      '刪除前先寫一份新備份'
                    )}
                  </span>
                </label>
              )}
            </div>
          )}
          <div className="modal-actions tab-delete-dialog__actions">
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setTabDeletePrompt(null)}
              disabled={tabDeletePrompt.busy}
            >
              {tr('取消', 'Cancel', '取消')}
            </button>
            <button
              type="button"
              className="button button--danger"
              disabled={tabDeletePrompt.busy}
              onClick={() =>
                void closeTab(tabDeletePrompt.tab, 'purge', {
                  backup: tabDeletePrompt.backup
                })
              }
            >
              {tabDeletePrompt.busy && <LoaderCircle size={14} className="spin" />}
              {tabDeletePrompt.tab.source === 'bookmarks'
                ? tr('删除书签', 'Delete bookmarks', '刪除書籤')
                : tr('删除数据库', 'Delete database', '刪除資料庫')}
            </button>
          </div>
        </Modal>
      )}

      {groupMenu && (
        <div
          className="group-context-menu"
          role="menu"
          aria-label={tr('分组操作', 'Group actions', '分組操作')}
          style={{ left: groupMenu.left, top: groupMenu.top }}
        >
          {groupLevel(groupMenu.group.actualName ?? groupMenu.group.key) <
            GROUP_MAX_DEPTH && (
            <button
              type="button"
              role="menuitem"
              onClick={() =>
                  openGroupCreateFromMenu(groupMenu.group)
                }
            >
              <Plus size={14} />
              {tr('新增子分组', 'Add subgroup', '新增子分組')}
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setRenameGroupTarget(groupMenu.group)
              setRenameGroupValue(groupMenu.group.name)
              setGroupMenu(null)
            }}
          >
            <Pencil size={14} />
            {tr('重命名分组', 'Rename group', '重新命名分組')}
          </button>
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => {
              setDeleteGroupTarget(groupMenu.group)
              setGroupMenu(null)
            }}
          >
            <Trash2 size={14} />
            {tr('删除分组', 'Delete group', '刪除分組')}
          </button>
        </div>
      )}

      {groupCreateState && (
        <Modal
          title={tr('新建分组', 'New group', '新增分組')}
          onClose={closeGroupCreate}
          width="400px"
          className="group-create-modal"
        >
          <form
            className="group-create-form"
            onSubmit={(event) => void submitNewGroup(event)}
          >
            <div className="field">
              <span className="field__label" id="group-parent-label">
                {tr('父级分组', 'Parent group', '父群組')}
              </span>
              <GroupParentPicker
                groups={namedGroups}
                value={groupCreateState.parent}
                onChange={selectGroupParent}
                tr={tr}
                language={language}
              />
            </div>
            <label className="field">
              <span className="field__label">{tr('分组名称', 'Group name', '分組名稱')}</span>
              <input
                ref={groupCreateInputRef}
                className="filter-control"
                value={groupCreateName}
                onChange={(event) => {
                  setGroupCreateName(event.target.value)
                  if (groupCreateError) setGroupCreateError('')
                }}
                maxLength={20}
                placeholder={tr('1–20 个字符', '1–20 characters', '1–20 個字元')}
                autoComplete="off"
              />
            </label>
            {groupCreateError && <p className="form-error">{groupCreateError}</p>}
            <div className="group-create-form__actions">
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={closeGroupCreate}
                disabled={groupCreateBusy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className="button button--primary button--small"
                disabled={groupCreateBusy}
              >
                {groupCreateBusy ? (
                  <LoaderCircle size={13} className="spin" />
                ) : (
                  <Plus size={13} />
                )}
                {tr('创建', 'Create', '建立')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {accountMenu?.kind === 'account' &&
        createPortal(
        <div
          ref={accountMenuRef}
          className="account-context-menu"
          role="menu"
          aria-label={
            view === 'bookmarks'
              ? tr('书签操作', 'Bookmark actions', '書籤操作')
              : tr('账号操作', 'Account actions', '帳號操作')
          }
          style={{ left: accountMenu.left, top: accountMenu.top }}
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const accountId = accountMenu.account.id
              setAccountMenu(null)
              setDrawer({ mode: 'edit', accountId })
            }}
          >
            <Pencil size={14} />
            {view === 'bookmarks'
              ? tr('编辑书签', 'Edit bookmark', '編輯書籤')
              : tr('编辑账号', 'Edit account', '編輯帳號')}
          </button>
          <div className="account-context-menu__divider" aria-hidden="true" />
          {view !== 'bookmarks' && (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => void copyAccountUsername(accountMenu.account)}
              >
                <UserRound size={14} />
                {tr('复制用户名', 'Copy username', '複製使用者名稱')}
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => void copyAccountPassword(accountMenu.account)}
              >
                <KeyRound size={14} />
                {tr('复制密码', 'Copy password', '複製密碼')}
              </button>
              {accountMenu.account.hasOtp && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void copyAccountOtp(accountMenu.account)}
                >
                  <ShieldCheck size={14} />
                  {tr('复制 OTP 验证码', 'Copy OTP code', '複製 OTP 驗證碼')}
                </button>
              )}
            </>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => void copyAccountUrl(accountMenu.account)}
          >
            <Globe2 size={14} />
            {tr('复制 URL', 'Copy URL', '複製 URL')}
          </button>
          <div className="account-context-menu__divider" aria-hidden="true" />
          <button
            type="button"
            role="menuitem"
            className="is-danger"
            onClick={() => {
              const account = accountMenu.account
              setAccountMenu(null)
              setSelectedIds(new Set([account.id]))
              setDeleteSelectedOpen(true)
            }}
          >
            <Trash2 size={14} />
            {view === 'bookmarks'
              ? tr('删除书签', 'Delete bookmark', '刪除書籤')
              : tr('删除账号', 'Delete account', '刪除帳號')}
          </button>
        </div>,
        document.body
      )}

      {batchStrategyOpen && (
        <Modal
          title={tr('批量操作', 'Batch actions', '批次操作')}
          onClose={closeBatchStrategy}
          width="620px"
          className="batch-strategy-modal batch-strategy-drawer"
          placement="right"
        >
          <form
            className="batch-strategy-form"
            onSubmit={(event) => {
              event.preventDefault()
              void applyBatchStrategy()
            }}
          >
            <div className="batch-strategy-form__body">
              <p className="batch-strategy-form__scope">
                {tr(
                  `已选 ${selectedIds.size} 个账号 · 修改会应用到所有选中账号`,
                  `${selectedIds.size} selected · changes apply to every selected account`,
                  `已選 ${selectedIds.size} 個帳號 · 修改會套用到所有所選帳號`
                )}
              </p>
              <section
                className="account-form__section"
                aria-label={tr('账号 Logo', 'Account logo', '帳號 Logo')}
              >
                <div className="account-form__section-head">
                  <span className="account-form__section-title">
                    <ImagePlus size={15} />
                    <span>
                      {tr('账号 Logo', 'Account logo', '帳號 Logo')}
                      <small>
                        {tr(
                          '统一换成同一张图片，或按站点自动抓取图标。',
                          'Use one local image for all, or fetch each site icon.',
                          '統一換成同一張圖片，或按站點自動抓取圖示。'
                        )}
                      </small>
                    </span>
                  </span>
                </div>
                <div className="account-form__section-body">
                  <div className="batch-icon-row">
                    <div className="batch-icon-editor__actions">
                      <input
                        ref={batchIconInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,.ico"
                        className="batch-icon-editor__file-input"
                        aria-label={tr('选择批量 Logo 文件', 'Choose batch logo file', '選擇批次 Logo 檔案')}
                        onChange={(event) => void selectBatchIcon(event)}
                      />
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => batchIconInputRef.current?.click()}
                        disabled={batchSessionClearBusy || batchIconBusy || batchIconFetchBusy}
                      >
                        <ImagePlus size={14} />
                        {tr('选择图片', 'Choose image', '選擇圖片')}
                      </button>
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => void fetchBatchSiteIcons()}
                        disabled={batchSessionClearBusy || batchIconBusy || batchIconFetchBusy}
                        aria-busy={batchIconFetchBusy}
                      >
                        {batchIconFetchBusy ? (
                          <LoaderCircle size={14} className="spin" />
                        ) : (
                          <Globe2 size={14} />
                        )}
                        {batchIconFetchBusy
                          ? tr('正在获取…', 'Downloading…', '正在取得…')
                          : tr('获取网站图标', 'Get site icons', '取得網站圖示')}
                      </button>
                      <button
                        type="button"
                        className="button button--soft button--small"
                        onClick={() => void applyBatchIcon()}
                        disabled={
                          !batchIcon ||
                          batchSessionClearBusy ||
                          batchIconBusy ||
                          batchIconFetchBusy
                        }
                      >
                        {batchIconBusy ? (
                          <LoaderCircle size={14} className="spin" />
                        ) : (
                          <Check size={14} />
                        )}
                        {batchIconBusy
                          ? tr('正在更新…', 'Updating…', '正在更新…')
                          : tr('应用 Logo', 'Apply logo', '套用 Logo')}
                      </button>
                    </div>
                    <div className={`batch-icon-editor__preview${batchIcon ? ' has-image' : ''}`}>
                      {batchIcon ? (
                        <img src={batchIcon} alt="" />
                      ) : (
                        <ImagePlus size={22} aria-hidden="true" />
                      )}
                    </div>
                  </div>
                  {batchIconFetchBusy && batchIconFetchProgress && (
                    <div className="batch-icon-fetch-progress">
                      <div className="batch-icon-fetch-progress__content">
                        <div className="batch-icon-fetch-progress__meta">
                          <span>
                            {tr(
                              '正在获取网站图标',
                              'Downloading site icons',
                              '正在取得網站圖示'
                            )}
                          </span>
                          <strong>
                            {batchIconFetchProgress.completedAccounts} /{' '}
                            {batchIconFetchProgress.totalAccounts}
                          </strong>
                        </div>
                        <div
                          className="batch-icon-fetch-progress__track"
                          role="progressbar"
                          aria-label={tr(
                            '网站图标获取进度',
                            'Site icon download progress',
                            '網站圖示取得進度'
                          )}
                          aria-valuemin={0}
                          aria-valuemax={Math.max(
                            1,
                            batchIconFetchProgress.totalAccounts
                          )}
                          aria-valuenow={batchIconFetchProgress.completedAccounts}
                          aria-valuetext={tr(
                            `已处理 ${batchIconFetchProgress.completedAccounts} / ${batchIconFetchProgress.totalAccounts} 个账号`,
                            `${batchIconFetchProgress.completedAccounts} of ${batchIconFetchProgress.totalAccounts} accounts processed`,
                            `已處理 ${batchIconFetchProgress.completedAccounts} / ${batchIconFetchProgress.totalAccounts} 個帳號`
                          )}
                        >
                          <span
                            style={{
                              width: `${
                                batchIconFetchProgress.totalAccounts > 0
                                  ? Math.min(
                                      100,
                                      (batchIconFetchProgress.completedAccounts /
                                        batchIconFetchProgress.totalAccounts) *
                                        100
                                    )
                                  : 0
                              }%`
                            }}
                          />
                        </div>
                      </div>
                      <button
                        type="button"
                        className="batch-icon-fetch-progress__cancel"
                        onClick={() => void cancelBatchIconFetch()}
                        disabled={batchIconFetchCancelBusy}
                      >
                        {batchIconFetchCancelBusy ? (
                          <LoaderCircle size={13} className="spin" />
                        ) : (
                          <X size={13} />
                        )}
                        {batchIconFetchCancelBusy
                          ? tr('正在中断…', 'Stopping…', '正在中斷…')
                          : tr('中断获取', 'Stop', '中斷取得')}
                      </button>
                    </div>
                  )}
                </div>
              </section>
              <section
                className="account-form__section"
                aria-label={tr('网站会话', 'Website sessions', '網站工作階段')}
              >
                <div className="account-form__section-head">
                  <span className="account-form__section-title">
                    <RefreshCw size={15} />
                    <span>
                      {tr('网站会话', 'Website sessions', '網站工作階段')}
                      <small>
                        {tr(
                          '下次登录需要重新验证，账号数据不受影响。',
                          'These accounts sign in again next time. Stored data is untouched.',
                          '下次登入需要重新驗證，帳號資料不受影響。'
                        )}
                      </small>
                    </span>
                  </span>
                  <button
                    type="button"
                    className="button button--ghost button--small"
                    onClick={() => setBatchSessionClearConfirm(true)}
                    disabled={batchSessionClearBusy || batchStrategyBusy}
                  >
                    {batchSessionClearBusy ? (
                      <LoaderCircle size={14} className="spin" />
                    ) : (
                      <RefreshCw size={14} />
                    )}
                    {batchSessionClearBusy
                      ? tr('正在清除…', 'Clearing…', '正在清除…')
                      : tr('清除会话', 'Clear sessions', '清除工作階段')}
                  </button>
                </div>
              </section>
              <section
                className="account-form__section"
                aria-label={tr('登录方式', 'Login method', '登入方式')}
              >
                <div className="account-form__section-head">
                  <span className="account-form__section-title">
                    <SlidersHorizontal size={15} />
                    <span>
                      {tr('登录方式', 'Login method', '登入方式')}
                      <small>
                        {tr(
                          `当前：${batchStrategy === 'manual' ? '手动配置' : '自动识别'} · ${batchBrowser === 'standalone' ? '独立浏览器' : '内置浏览器'}`,
                          `Current: ${batchStrategy === 'manual' ? 'manual' : 'auto detect'} · ${batchBrowser === 'standalone' ? 'standalone browser' : 'built-in browser'}`,
                          `目前：${batchStrategy === 'manual' ? '手動設定' : '自動識別'} · ${batchBrowser === 'standalone' ? '獨立瀏覽器' : '內建瀏覽器'}`
                        )}
                      </small>
                    </span>
                  </span>
                </div>
                <div className="account-form__section-body">
                  <div className="drawer-setting-rows">
                    <div className="drawer-setting-row">
                      <span className="drawer-setting-row__label">
                        {tr('识别方式', 'Detection', '辨識方式')}
                        <small>
                          {batchStrategy === 'manual'
                            ? tr(
                                '按顺序配置输入、点击和验证码步骤',
                                'Order input, click and challenge steps explicitly',
                                '按順序設定輸入、點擊和驗證碼步驟'
                              )
                            : tr(
                                '优先回放已录制流程，失败时自动识别表单',
                                'Replay recorded flows, then fall back to form detection',
                                '優先回放已錄製流程，失敗時自動辨識表單'
                              )}
                        </small>
                      </span>
                      <div
                        className="segmented-control drawer-setting-row__control"
                        role="group"
                        aria-label={tr('识别方式', 'Detection', '辨識方式')}
                      >
                        <button
                          type="button"
                          className={batchStrategy === 'auto' ? 'is-active' : undefined}
                          aria-pressed={batchStrategy === 'auto'}
                          onClick={() => {
                            setBatchStrategy('auto')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('自动识别', 'Auto detect', '自動識別')}
                        </button>
                        <button
                          type="button"
                          className={batchStrategy === 'manual' ? 'is-active' : undefined}
                          aria-pressed={batchStrategy === 'manual'}
                          onClick={() => {
                            setBatchStrategy('manual')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('手动配置', 'Manual', '手動設定')}
                        </button>
                      </div>
                    </div>
                    <div className="drawer-setting-row">
                      <span className="drawer-setting-row__label">
                        {tr('打开位置', 'Open in', '開啟位置')}
                        <small>
                          {batchBrowser === 'standalone'
                            ? tr(
                                '在系统默认浏览器中打开独立会话',
                                'Open isolated sessions in the system default browser',
                                '在系統預設瀏覽器中開啟獨立工作階段'
                              )
                            : tr(
                                '在 AutoLogin 内按账号打开多个标签页',
                                'Open multiple account tabs inside AutoLogin',
                                '在 AutoLogin 內依帳號開啟多個分頁'
                              )}
                        </small>
                      </span>
                      <div
                        className="segmented-control drawer-setting-row__control"
                        role="group"
                        aria-label={tr('打开位置', 'Open in', '開啟位置')}
                      >
                        <button
                          type="button"
                          className={batchBrowser === 'builtin' ? 'is-active' : undefined}
                          aria-pressed={batchBrowser === 'builtin'}
                          onClick={() => {
                            setBatchBrowser('builtin')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('内置浏览器', 'Built-in', '內建瀏覽器')}
                        </button>
                        <button
                          type="button"
                          className={batchBrowser === 'standalone' ? 'is-active' : undefined}
                          aria-pressed={batchBrowser === 'standalone'}
                          onClick={() => {
                            setBatchBrowser('standalone')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('独立浏览器', 'Standalone', '獨立瀏覽器')}
                        </button>
                      </div>
                    </div>
                    <div className="drawer-setting-row">
                      <span className="drawer-setting-row__label">
                        {tr('自动提交', 'Auto submit', '自動提交')}
                        <small>
                          {batchAutoSubmit === 'keep'
                            ? tr(
                                '保持各账号现有的自动提交设置',
                                'Keep each account’s current auto-submit setting',
                                '保持各帳號現有的自動提交設定'
                              )
                            : batchAutoSubmit === 'on'
                              ? tr(
                                  '填好账号密码/验证码后自动点提交',
                                  'Click submit automatically after filling credentials or captcha',
                                  '填好帳號密碼/驗證碼後自動按提交'
                                )
                              : tr(
                                  '只自动填写，不替你提交',
                                  'Only fill, never submit for you',
                                  '只自動填寫，不替你提交'
                                )}
                        </small>
                      </span>
                      <div
                        className="segmented-control drawer-setting-row__control"
                        role="group"
                        aria-label={tr('自动提交', 'Auto submit', '自動提交')}
                      >
                        <button
                          type="button"
                          className={batchAutoSubmit === 'keep' ? 'is-active' : undefined}
                          aria-pressed={batchAutoSubmit === 'keep'}
                          onClick={() => {
                            setBatchAutoSubmit('keep')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('保持不动', 'Keep', '保持不動')}
                        </button>
                        <button
                          type="button"
                          className={batchAutoSubmit === 'on' ? 'is-active' : undefined}
                          aria-pressed={batchAutoSubmit === 'on'}
                          onClick={() => {
                            setBatchAutoSubmit('on')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('开启', 'On', '開啟')}
                        </button>
                        <button
                          type="button"
                          className={batchAutoSubmit === 'off' ? 'is-active' : undefined}
                          aria-pressed={batchAutoSubmit === 'off'}
                          onClick={() => {
                            setBatchAutoSubmit('off')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('关闭', 'Off', '關閉')}
                        </button>
                      </div>
                    </div>
                    <div className="drawer-setting-row">
                      <span className="drawer-setting-row__label">
                        {tr('纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式')}
                        <small>
                          {batchPureBrowserMode === 'keep'
                            ? tr(
                                '保持各账号现有的纯净浏览器模式设置',
                                'Keep each account’s current pure browser mode setting',
                                '保持各帳號現有的純淨瀏覽器模式設定'
                              )
                            : batchPureBrowserMode === 'on'
                              ? tr(
                                  '用带调试端口的 Chromium 打开，可自动代填',
                                  'Open a scriptable Chromium build, so autofill works',
                                  '用帶除錯埠的 Chromium 開啟，可自動代填'
                                )
                              : tr(
                                  '只用系统默认浏览器普通打开，不注入脚本，也就没有自动代填',
                                  'Plain open in the default browser — no injection, no autofill',
                                  '只用系統預設瀏覽器一般開啟，不注入指令碼，也就沒有自動代填'
                                )}
                        </small>
                      </span>
                      <div
                        className="segmented-control drawer-setting-row__control"
                        role="group"
                        aria-label={tr('纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式')}
                      >
                        <button
                          type="button"
                          className={batchPureBrowserMode === 'keep' ? 'is-active' : undefined}
                          aria-pressed={batchPureBrowserMode === 'keep'}
                          onClick={() => {
                            setBatchPureBrowserMode('keep')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('保持不动', 'Keep', '保持不動')}
                        </button>
                        <button
                          type="button"
                          className={batchPureBrowserMode === 'on' ? 'is-active' : undefined}
                          aria-pressed={batchPureBrowserMode === 'on'}
                          onClick={() => {
                            setBatchPureBrowserMode('on')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('开启', 'On', '開啟')}
                        </button>
                        <button
                          type="button"
                          className={batchPureBrowserMode === 'off' ? 'is-active' : undefined}
                          aria-pressed={batchPureBrowserMode === 'off'}
                          onClick={() => {
                            setBatchPureBrowserMode('off')
                            setBatchStrategyError('')
                          }}
                        >
                          {tr('关闭', 'Off', '關閉')}
                        </button>
                      </div>
                    </div>
                  </div>
                  {batchStrategy === 'manual' && (
                    <section
                      className="drawer-recipes manual-selector-panel batch-manual-selector"
                      aria-label={tr('批量手动配置', 'Batch manual configuration', '批次手動設定')}
                    >
                      <header className="drawer-recipes__header">
                        <div>
                          <strong>{tr('元素定位器', 'Element selectors', '元素定位器')}</strong>
                          <small>
                            {tr(
                              '这些步骤会应用到所有所选账号；留空则保留各账号现有配置',
                              'These steps apply to every selected account. Leave empty to keep existing setup.',
                              '這些步驟會套用到所有所選帳號；留空則保留各帳號現有設定'
                            )}
                          </small>
                        </div>
                      </header>
                      <ManualStepEditor
                        steps={batchSteps}
                        onChange={(nextSteps, invalidatedStepId) => {
                          setBatchSteps(nextSteps)
                          if (!invalidatedStepId) return
                          setBatchStepTests((current) => {
                            if (!current[invalidatedStepId]) return current
                            const next = { ...current }
                            delete next[invalidatedStepId]
                            return next
                          })
                        }}
                        selectorTests={batchStepTests}
                        selectorTesting={batchStepTesting}
                        onTest={(step) => void testBatchManualStep(step)}
                        disabled={
                          batchSessionClearBusy ||
                          batchStrategyBusy || batchIconBusy || batchIconFetchBusy
                        }
                        emptyText={tr(
                          '留空会保留各账号现有手动配置；需要统一配置时，点击下方“添加步骤”。',
                          'Leave empty to keep each account’s manual setup, or add steps to apply one shared flow.',
                          '留空會保留各帳號現有手動設定；需要統一設定時，點擊下方「新增步驟」。'
                        )}
                        footerText={tr(
                          '按从上到下的顺序执行，可拖拽调整',
                          'Steps run top to bottom and can be reordered',
                          '步驟由上到下執行，可拖曳調整'
                        )}
                      />
                    </section>
                  )}
                </div>
              </section>
              {batchStrategyError && <p className="form-error">{batchStrategyError}</p>}
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="button button--ghost"
                onClick={() => void duplicateSelectedAccounts()}
                disabled={
                  duplicateBusy ||
                  batchStrategyBusy ||
                  batchIconBusy ||
                  batchIconFetchBusy
                }
              >
                {duplicateBusy ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Copy size={15} />
                )}
                {duplicateBusy
                  ? tr('正在复制…', 'Copying…', '正在複製…')
                  : tr('复制所选账号', 'Copy selected', '複製所選帳號')}
              </button>
              <button
                type="button"
                className="button button--ghost"
                onClick={closeBatchStrategy}
                disabled={
                  batchSessionClearBusy ||
                  batchStrategyBusy ||
                  batchIconBusy ||
                  batchIconFetchBusy
                }
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className="button button--primary"
                disabled={
                  batchSessionClearBusy ||
                  batchStrategyBusy ||
                  batchIconBusy ||
                  batchIconFetchBusy
                }
              >
                {batchStrategyBusy ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Check size={15} />
                )}
                {batchStrategyBusy
                  ? tr('正在应用…', 'Applying…', '正在套用…')
                  : tr('应用设置', 'Apply', '套用設定')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {renameTabTarget && (
        <Modal
          title={
            renameTabTarget.source === 'bookmarks'
              ? tr('重命名标签页', 'Rename tab', '重新命名標籤頁')
              : tr('重命名数据库', 'Rename database', '重新命名資料庫')
          }
          eyebrow={renameTabTarget.source === 'bookmarks' ? tr('书签标签', 'BOOKMARK TAB', '書籤標籤') : tr('数据库', 'DATABASE', '資料庫')}
          onClose={() => {
            if (!tabBusy) setRenameTabTarget(null)
          }}
          width="440px"
        >
          <form className="group-rename-form" onSubmit={(event) => void saveTabName(event)}>
            <label className="field">
              <span className="field__label">
                {renameTabTarget.source === 'bookmarks'
                  ? tr('标签页名称', 'Tab name', '標籤頁名稱')
                  : tr('数据库名称', 'Database name', '資料庫名稱')}
              </span>
              <span className="input-shell">
                <Layers3 size={16} />
                <input
                  data-autofocus
                  value={renameTabValue}
                  onChange={(event) => setRenameTabValue(event.target.value)}
                  maxLength={40}
                />
              </span>
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="button button--ghost"
                onClick={() => setRenameTabTarget(null)}
                disabled={tabBusy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className="button button--primary"
                disabled={tabBusy || !renameTabValue.trim()}
              >
                {tabBusy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
                {tabBusy
                  ? tr('正在保存…', 'Saving…', '正在儲存…')
                  : tr('保存名称', 'Save name', '儲存名稱')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {renameGroupTarget && (
        <Modal
          title={tr('重命名分组', 'Rename group', '重新命名分組')}
          onClose={() => setRenameGroupTarget(null)}
          width="440px"
          className="group-rename-modal"
        >
          <form
            className="group-rename-form"
            onSubmit={(event) => {
              event.preventDefault()
              void renameSelectedGroup()
            }}
          >
            <label className="field">
              <span className="field__label">{tr('分组名称', 'Group name', '分組名稱')}</span>
              <span className="input-shell">
                <Layers3 size={16} />
                <input
                  data-autofocus
                  value={renameGroupValue}
                  onChange={(event) => setRenameGroupValue(event.target.value)}
                  maxLength={20}
                  placeholder={tr('输入新的分组名称', 'Enter a new group name', '輸入新的分組名稱')}
                />
              </span>
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="button button--ghost"
                onClick={() => setRenameGroupTarget(null)}
                disabled={groupActionBusy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className="button button--primary"
                disabled={
                  groupActionBusy ||
                  !renameGroupValue.trim() ||
                  renameGroupValue.trim() === renameGroupTarget.name
                }
              >
                {groupActionBusy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
                {groupActionBusy
                  ? tr('正在保存…', 'Saving…', '正在儲存…')
                  : tr('保存名称', 'Save name', '儲存名稱')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleteGroupTarget && (
        <ConfirmDialog
          title={tr('删除这个分组？', 'Delete this group?', '刪除這個分組？')}
          description={tr(
            `“${deleteGroupTarget.name}”中的站点会移至未分组，账号、密码和录制流程不会被删除。`,
            `Sites in “${deleteGroupTarget.name}” will move to Ungrouped. Accounts, passwords and recorded flows will be kept.`,
            `「${deleteGroupTarget.name}」中的站點會移至未分組，帳號、密碼和錄製流程不會被刪除。`
          )}
          confirmLabel={tr('删除分组', 'Delete group', '刪除分組')}
          danger
          busy={groupActionBusy}
          onConfirm={() => void deleteSelectedGroup()}
          onClose={() => setDeleteGroupTarget(null)}
        />
      )}

      <TrashConfirmDialog
        open={deleteSelectedOpen}
        accountLabel={tr(
          `${selectedAccountCount} 个账号`,
          `${selectedAccountCount} accounts`,
          `${selectedAccountCount} 個帳號`
        )}
        titles={selectedAccounts.map((account) =>
          account.username ? `${account.site.name} · ${account.username}` : account.site.name
        )}
        clearSession={deleteClearSession}
        onToggleClearSession={setDeleteClearSession}
        onConfirm={() => void deleteSelectedAccounts()}
        onClose={() => setDeleteSelectedOpen(false)}
      />

      {trashUndo && (
        <TrashUndoToast
          message={tr(
            `已将 ${trashUndo.count} 个账号移入回收站`,
            `Moved ${trashUndo.count} account${trashUndo.count === 1 ? '' : 's'} to Recycle Bin.`,
            `已將 ${trashUndo.count} 個帳號移至回收站`
          )}
          onUndo={() => void undoDeletedAccounts()}
          onDismiss={() => setTrashUndo(null)}
        />
      )}

      {batchSessionClearConfirm && (
        <ConfirmDialog
          title={tr(
            '清除所选账号的网站会话？',
            'Clear selected website sessions?',
            '清除所選帳號的網站工作階段？'
          )}
          description={tr(
            `将清除 ${selectedAccountCount} 个账号的独立网站会话，下次登录需要重新验证。账号密码和历史记录不会受到影响。`,
            `Website sessions for ${selectedAccountCount} account${selectedAccountCount === 1 ? '' : 's'} will be cleared and require sign-in again. Credentials and history are not affected.`,
            `將清除 ${selectedAccountCount} 個帳號的獨立網站工作階段，下次登入需要重新驗證。帳號密碼和歷史記錄不會受到影響。`
          )}
          confirmLabel={tr('清除会话', 'Clear sessions', '清除工作階段')}
          busy={batchSessionClearBusy}
          closeWhileBusy
          onConfirm={() => void clearSelectedAccountSessions()}
          onClose={() => setBatchSessionClearConfirm(false)}
        />
      )}

      {purgeTargets && (
        <ConfirmDialog
          title={tr('永久删除所选账号？', 'Permanently delete selected accounts?', '永久刪除所選帳號？')}
          description={tr(
            `将永久删除 ${purgeTargets.length} 个账号及其站点配置，无法再恢复。登录记录和软件日志不会被删除。`,
            `${purgeTargets.length} account${purgeTargets.length === 1 ? '' : 's'} and site configurations will be permanently deleted and cannot be restored. Login history and app logs are kept.`,
            `將永久刪除 ${purgeTargets.length} 個帳號及其站點設定，無法再恢復。登入記錄和軟體日誌不會被刪除。`
          )}
          confirmLabel={tr('永久删除', 'Delete permanently', '永久刪除')}
          danger
          busy={trashActionBusy}
          onConfirm={() => void purgeSelectedAccounts()}
          onClose={() => setPurgeTargets(null)}
        />
      )}

      {missingTabFileTarget && (
        <ConfirmDialog
          title={
            missingTabFileTarget.source === 'bookmarks'
              ? tr('这个书签已被删除', 'This bookmark was deleted', '這個書籤已被刪除')
              : tr('这个数据库已被删除', 'This database was deleted', '這個資料庫已被刪除')
          }
          description={
            missingTabFileTarget.source === 'bookmarks'
              ? tr(
                  '磁盘上的书签文件已不存在。是否删除该页面？',
                  'The bookmark file no longer exists on disk. Remove this page?',
                  '磁碟上的書籤檔案已不存在。是否刪除該頁面？'
                )
              : tr(
                  '磁盘上的数据库文件已不存在。是否删除该页面？',
                  'The database file no longer exists on disk. Remove this page?',
                  '磁碟上的資料庫檔案已不存在。是否刪除該頁面？'
                )
          }
          confirmLabel={tr('删除页面', 'Remove page', '刪除頁面')}
          danger
          busy={tabBusy}
          onConfirm={() => void deleteMissingTabPage()}
          onClose={() => {
            if (!tabBusy) setMissingTabFileTarget(null)
          }}
        />
      )}

      <main className="library-main">
        <div
          className={`library-content-scroll${
            isAccountCollectionView ? ' library-content-scroll--accounts' : ''
          }${isLogView ? ' library-content-scroll--logs' : ''}${
            view === 'settings' ? ' library-content-scroll--settings' : ''
          }${
            view === 'passwordGenerator'
              ? ' library-content-scroll--password-generator'
              : ''
          }${view === 'trash' ? ' library-content-scroll--trash' : ''
          }${view === 'browser' ? ' library-content-scroll--browser' : ''
          }${view === 'insights' ? ' library-content-scroll--insights' : ''
          }${view === 'tools' ? ' library-content-scroll--tools' : ''
          }${isAccountCollectionView && activeTabLocked ? ' library-content-scroll--locked' : ''}`}
        >
          {isAccountCollectionView && (
            <div className="account-workspace">
            {!showDatabaseEmptyState && (
              <>
              <AccountTabs
                tabs={visibleTabs}
                activeTabId={activeTabId}
                bookmarkMode={view === 'bookmarks'}
                busy={tabBusy}
                leading={
                  view === 'bookmarks' ? (
                    <BookmarkLibraryMenu
                      onSelectTabId={(tabId) => {
                        setBookmarkTabId(tabId)
                        void refreshAll()
                      }}
                      onImported={(result) => void handleDataImported(result)}
                      notify={notify}
                    />
                  ) : view === 'accounts' ? (
                    <DatabaseLibraryMenu
                      onOpenFile={() => setDatabaseOpenRequest((value) => value + 1)}
                      onSwitchTab={(tabId) => {
                        const target = tabs.find((tab) => tab.id === tabId)
                        if (target) void selectTab(target)
                      }}
                      onOpenSelection={(selection) =>
                        setOpenSelectionRequest({ nonce: Date.now(), selection })
                      }
                      notify={notify}
                    />
                  ) : null
                }
                onSelect={(tab) => void selectTab(tab)}
                onOpenMenu={openTabMenu}
                onClose={(tab) => void closeTab(tab, 'close')}
                controls={
                  <>
                    {view === 'accounts' && (
                      <AccountTransferControls
                        tabId={activeTabId}
                        onCreateTab={async () => {
                          await createTab('local')
                        }}
                        creatingTab={tabBusy}
                        openDatabaseRequest={databaseOpenRequest}
                        onImported={(result) => void handleDataImported(result)}
                        onExportRecords={() => {
                                        setExportTargets(null)
                          setExportOpen(true)
                        }}
                        moreButtonRef={databaseMoreButtonRef}
                        onCreateDatabase={() => {
                          void createTab('local')
                        }}
                        tabLocked={activeTabLocked}
                        notify={notify}
                      />
                    )}
                    {view === 'bookmarks' && !activeTabLocked && (
                      <BookmarkTransferControls
                        tabId={activeTabId}
                        creating={tabBusy}
                        onCreate={async () => {
                          await createTab('bookmarks')
                        }}
                        onImported={(result) => void handleDataImported(result)}
                        notify={notify}
                      />
                    )}
                  </>
                }
              />
              </>
            )}
            {showDatabaseEmptyState ? (
              <DatabaseWorkspaceEmptyState
                bookmarkMode={view === 'bookmarks'}
                creating={tabBusy}
                onCreate={async () => {
                  await createTab(view === 'bookmarks' ? 'bookmarks' : 'local')
                }}
                onImported={(result) => void handleDataImported(result)}
                onSwitchTab={(tabId) => {
                  const target = tabs.find((tab) => tab.id === tabId)
                  if (target) void selectTab(target)
                }}
                onOpenSelection={(selection) =>
                  setOpenSelectionRequest({ nonce: Date.now(), selection })
                }
                notify={notify}
              />
            ) : activeTabLocked && activeTab ? (
              <DatabaseLockedState
                tab={activeTab}
                notify={notify}
                onUnlock={(password) => onUnlockTab(activeTab.id, password)}
                onCreate={() => setCreateDatabaseOpen(true)}
                onImported={(result) => void handleDataImported(result)}
              />
            ) : (
            <div
              ref={accountLayoutRef}
              className={`library-view-layout library-view-layout--accounts${
                accountSubnavHidden ? ' is-account-subnav-hidden' : ''
              }`}
              style={
                {
                  '--account-subnav-width': `${accountSubnavWidth}px`
                } as React.CSSProperties
              }
            >
              {(
                <div className="account-subnav-shell">
                {!accountSubnavHidden && (
                <aside
                  className="account-subnav"
                  aria-label={tr('账号分组', 'Account groups', '帳號分組')}
                >
                  <div
                    className={
                      groupSearchOpen
                        ? 'account-subnav__groups-heading is-searching'
                        : 'account-subnav__groups-heading'
                    }
                  >
                    {groupSearchOpen ? (
                      <div
                        className="account-subnav__heading-search"
                        role="search"
                        ref={groupSearchWrapRef}
                      >
                        <Search size={14} aria-hidden="true" />
                        <input
                          ref={groupSearchInputRef}
                          id="account-group-search"
                          value={groupSearch}
                          onChange={(event) => setGroupSearch(event.target.value)}
                          data-app-search
                          data-app-search-priority={10}
                          aria-keyshortcuts="Control+F"
                          autoComplete="off"
                          autoFocus
                          onKeyDown={(event) => {
                            if (event.key !== 'Escape') return
                            setGroupSearch('')
                            setGroupSearchOpen(false)
                          }}
                          placeholder={tr('筛选分组', 'Filter groups', '篩選分組')}
                          aria-label={tr('筛选分组', 'Filter groups', '篩選分組')}
                        />
                        <button
                          type="button"
                          className="account-subnav__heading-search-clear"
                          onClick={() => {
                            setGroupSearch('')
                            setGroupSearchOpen(false)
                          }}
                          aria-label={tr('关闭筛选', 'Close filter', '關閉篩選')}
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ) : (
                      <>
                        <span className="account-subnav__groups-heading-label">
                          <span>{tr('分组', 'Groups', '分組')}</span>
                        </span>
                        <div
                          className="account-subnav__groups-heading-actions"
                          role="toolbar"
                          aria-label={tr('分组展开控制', 'Group expansion controls', '分組展開控制')}
                        >
                          <button
                            type="button"
                            ref={groupSearchToggleRef}
                            className="account-subnav__search-toggle"
                            onClick={() => setGroupSearchOpen(true)}
                            aria-label={tr('筛选分组', 'Filter groups', '篩選分組')}
                            aria-expanded={groupSearchOpen}
                            title={tr('筛选分组', 'Filter groups', '篩選分組')}
                          >
                            <Search size={14} />
                          </button>
                          <button
                            type="button"
                            className="account-subnav__expand-all"
                            onClick={() => {
                              if (groupsWithChildren.size === 0) return
                              setAllGroupsExpanded(allGroupsCollapsed)
                            }}
                            aria-label={
                              allGroupsCollapsed
                                ? tr('全部展开分组', 'Expand all groups', '全部展開分組')
                                : tr('全部收缩分组', 'Collapse all groups', '全部收合分組')
                            }
                            title={
                              allGroupsCollapsed
                                ? tr('全部展开分组', 'Expand all groups', '全部展開分組')
                                : tr('全部收缩分组', 'Collapse all groups', '全部收合分組')
                            }
                          >
                            <ChevronsUpDown size={14} />
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                  <div className="account-subnav__groups-accordion is-expanded">
                    <div className="account-subnav__groups-inner">
                      <section className="account-subnav__groups">
                        <div className="account-subnav__group-list">
                          {visibleTreeGroups.map((group) => {
                            const isUngrouped = !group.actualName
                            const groupPath = group.actualName ?? group.key
                            const dropPosition =
                              groupDropTarget?.path === groupPath
                                ? groupDropTarget.position
                                : null
                            const hasChildren = groupsWithChildren.has(
                              group.actualName ?? ''
                            )
                            const isCollapsed = collapsedGroupPaths.has(
                              group.actualName ?? ''
                            )
                            const displayCount = hasChildren
                              ? (groupTotals.get(group.actualName ?? '') ?? group.count)
                              : group.count
                            return (
                              <div
                                key={group.key}
                                className={[
                                  'account-subnav__group-row',
                                  isUngrouped
                                    ? 'account-subnav__group-row--ungrouped'
                                    : '',
                                  hasChildren
                                    ? 'account-subnav__group-row--parent has-children'
                                    : '',
                                  group.level > 1
                                    ? 'account-subnav__group-row--child'
                                    : '',
                                  groupFilter === group.key ? 'is-active' : '',
                                  dropPosition ? `is-drop-${dropPosition}` : '',
                                  draggedGroupPath === groupPath ? 'is-dragging' : '',
                                  settledGroupPath === groupPath ? 'is-settled' : ''
                                ]
                                  .filter(Boolean)
                                  .join(' ')}
                                data-group-path={groupPath}
                                data-group-level={group.level}
                                data-has-children={hasChildren ? 'true' : undefined}
                                onPointerDown={
                                  isUngrouped
                                    ? undefined
                                    : (event) => {
                                        const target = event.target
                                        if (
                                          target instanceof Element &&
                                          target.closest(
                                            '.account-subnav__group-more, .account-subnav__group-toggle'
                                          )
                                        ) {
                                          return
                                        }
                                        beginGroupPointerDrag(event, group)
                                      }
                                }
                                onContextMenu={(event) => {
                                  if (isUngrouped) {
                                    event.preventDefault()
                                    setGroupMenu(null)
                                    return
                                  }
                                  openGroupMenu(event, group)
                                }}
                                style={
                                  isUngrouped
                                    ? undefined
                                    : ({
                                        '--group-depth': Math.max(0, group.level - 1)
                                      } as React.CSSProperties)
                                }
                              >
                                {isUngrouped && (
                                  <span
                                    className="account-subnav__group-toggle-slot"
                                    aria-hidden="true"
                                  />
                                )}
                                {!isUngrouped && !hasChildren && group.level <= 1 && (
                                  <span
                                    className="account-subnav__group-grip"
                                    role="button"
                                    tabIndex={-1}
                                    aria-label={tr(
                                      `拖动“${group.name}”`,
                                      `Drag “${group.name}”`,
                                      `拖動「${group.name}」`
                                    )}
                                    title={tr(
                                      '拖动调整分组',
                                      'Drag to move group',
                                      '拖動調整分組'
                                    )}
                                    onKeyDown={(event) => {
                                      if (event.key === 'ArrowRight') {
                                        event.preventDefault()
                                        focusGroupRowControl(
                                          event.currentTarget,
                                          '.account-subnav__item--group'
                                        )
                                      }
                                    }}
                                  >
                                    <span
                                      className="account-subnav__group-grip-glyph"
                                      aria-hidden="true"
                                    >
                                      ⠿
                                    </span>
                                  </span>
                                )}
                                {hasChildren && (
                                  <button
                                    type="button"
                                    className="account-subnav__group-toggle"
                                    tabIndex={-1}
                                    aria-expanded={!isCollapsed}
                                    aria-label={
                                      isCollapsed
                                        ? tr('展开分组', 'Expand group', '展開分組')
                                        : tr('收起分组', 'Collapse group', '收起分組')
                                    }
                                    title={
                                      isCollapsed
                                        ? tr(
                                            `展开“${group.name}”的子分组`,
                                            `Expand subgroups of “${group.name}”`,
                                            `展開「${group.name}」的子分組`
                                          )
                                        : tr(
                                            `收起“${group.name}”的子分组`,
                                            `Collapse subgroups of “${group.name}”`,
                                            `收起「${group.name}」的子分組`
                                          )
                                    }
                                    onClick={(event) => {
                                      event.stopPropagation()
                                      if (group.actualName) toggleGroupExpanded(group.actualName)
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === 'ArrowRight') {
                                        event.preventDefault()
                                        focusGroupRowControl(
                                          event.currentTarget,
                                          '.account-subnav__item--group'
                                        )
                                      }
                                    }}
                                  >
                                    {isCollapsed ? (
                                      <ChevronRight size={14} strokeWidth={2} />
                                    ) : (
                                      <ChevronDown size={14} strokeWidth={2} />
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  className={`account-subnav__item account-subnav__item--group account-subnav__item--text-only${
                                    groupFilter === group.key ? ' is-active' : ''
                                  }`}
                                  onClick={() => {
                                    if (suppressGroupClickRef.current) return
                                    // 父分组的行主体像文件夹：折叠时点一下=选中+展开，
                                    // 已选中的再点一下=收起，筛选保持不变。
                                    // 这样展开/收起都不必去瞄 24px 的小箭头，
                                    // 也不会出现"点一下就收起"的误触。
                                    if (hasChildren && group.actualName) {
                                      if (groupFilter !== group.key) {
                                        chooseGroup(group)
                                        expandGroup(group.actualName)
                                        return
                                      }
                                      if (isCollapsed) expandGroup(group.actualName)
                                      else collapseGroup(group.actualName)
                                      return
                                    }
                                    chooseGroup(group)
                                  }}
                                  onKeyDown={(event) => {
                                    if (isUngrouped) return
                                    if (event.key === 'ArrowLeft') {
                                      event.preventDefault()
                                      focusGroupRowControl(
                                        event.currentTarget,
                                        hasChildren
                                          ? '.account-subnav__group-toggle'
                                          : '.account-subnav__group-grip'
                                      )
                                      return
                                    }
                                    if (event.key === 'ArrowRight') {
                                      event.preventDefault()
                                      if (hasChildren && isCollapsed && group.actualName) {
                                        expandGroup(group.actualName)
                                        return
                                      }
                                      focusGroupRowControl(
                                        event.currentTarget,
                                        '.account-subnav__group-more'
                                      )
                                      return
                                    }
                                    openGroupMenuFromKeyboard(event, group)
                                  }}
                                  aria-haspopup={isUngrouped ? undefined : 'menu'}
                                  aria-current={
                                    groupFilter === group.key ? 'true' : undefined
                                  }
                                  aria-level={group.level}
                                  aria-label={
                                    isUngrouped
                                      ? tr(
                                          `未分组，${displayCount} 个账号`,
                                          `Ungrouped, ${displayCount} accounts`,
                                          `未分組，${displayCount} 個帳號`
                                        )
                                      : hasChildren
                                        ? tr(
                                            `按“${group.name}”筛选，共 ${displayCount} 个账号${
                                              isCollapsed ? '，点按展开子分组' : '，再点收起子分组'
                                            }`,
                                            `Filter by “${group.name}”, ${displayCount} accounts in total${
                                              isCollapsed ? ', press to expand subgroups' : ', press again to collapse'
                                            }`,
                                            `按「${group.name}」篩選，共 ${displayCount} 個帳號${
                                              isCollapsed ? '，點按展開子分組' : '，再點收合子分組'
                                            }`
                                          )
                                        : tr(
                                            `${group.name}，${displayCount} 个账号`,
                                            `${group.name}, ${displayCount} accounts`,
                                            `${group.name}，${displayCount} 個帳號`
                                          )
                                  }
                                  title={group.actualName ?? group.name}
                                >
                                  <span className="account-subnav__group-label">
                                    <span className="account-subnav__group-name">
                                      {group.name}
                                    </span>
                                  </span>
                                </button>
                                {!isUngrouped && (
                                  <button
                                    type="button"
                                    className="account-subnav__group-more"
                                    tabIndex={-1}
                                    aria-haspopup="menu"
                                    aria-label={tr(
                                      `“${group.name}”更多操作`,
                                      `More actions for “${group.name}”`,
                                      `「${group.name}」更多操作`
                                    )}
                                    title={tr('更多操作', 'More actions', '更多操作')}
                                    onClick={(event) => {
                                      if (
                                        groupMenu &&
                                        groupDragPath(groupMenu.group) ===
                                          groupDragPath(group)
                                      ) {
                                        setGroupMenu(null)
                                        return
                                      }
                                      openGroupMenu(event, group)
                                    }}
                                    onKeyDown={(event) => {
                                      if (event.key === 'ArrowLeft') {
                                        event.preventDefault()
                                        focusGroupRowControl(
                                          event.currentTarget,
                                          '.account-subnav__item--group'
                                        )
                                      }
                                    }}
                                  >
                                    <MoreHorizontal size={14} />
                                  </button>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </section>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="account-subnav__new-group"
                    onClick={(event) => openGroupCreate(event, null)}
                  >
                    <Plus size={14} />
                    <span>{tr('新建分组', 'New group', '新增分組')}</span>
                  </button>
                </aside>
                )}
                {!accountSubnavHidden && (
                  <div
                    className="account-subnav__resizer"
                    role="separator"
                    aria-orientation="vertical"
                    aria-label={tr('调整账号侧边栏宽度', 'Resize account sidebar', '調整帳號側邊欄寬度')}
                    onPointerDown={beginSubnavResize}
                  />
                )}
                </div>
              )}
              <div className="library-view-main">
              <header className="library-header page-breadcrumb-bar">
                <div className="library-header__leading">
                  <button
                    type="button"
                    className={`account-subnav-collapse-toggle${
                      accountSubnavHidden ? ' is-collapsed' : ''
                    }`}
                    onClick={handleSubnavToggle}
                    aria-label={
                      accountSubnavHidden
                        ? tr('展开账号侧边栏', 'Expand account sidebar', '展開帳號側邊欄')
                        : tr('隐藏账号侧边栏', 'Hide account sidebar', '隱藏帳號側邊欄')
                    }
                    aria-expanded={!accountSubnavHidden}
                    title={
                      accountSubnavHidden
                        ? tr('展开账号侧边栏', 'Expand account sidebar', '展開帳號側邊欄')
                        : tr('隐藏账号侧边栏', 'Hide account sidebar', '隱藏帳號側邊欄')
                    }
                  >
                    {accountSubnavHidden ? (
                      <PanelLeftOpen size={16} strokeWidth={1.9} />
                    ) : (
                      <PanelLeftClose size={16} strokeWidth={1.9} />
                    )}
                  </button>
                  <nav
                    className="page-breadcrumb"
                    aria-label={tr('面包屑', 'Breadcrumb', '麵包屑')}
                  >
                    <span>
                      {view === 'bookmarks'
                        ? tr('书签', 'Bookmarks', '書籤')
                        : tr('账号', 'Accounts', '帳號')}
                    </span>
                    {currentBreadcrumb.map((crumb, index) => {
                      const isLast = index === currentBreadcrumb.length - 1
                      return (
                        <span
                          className="page-breadcrumb__segment"
                          key={crumb.path ?? 'all'}
                        >
                          <ChevronRight size={12} />
                          {isLast ? (
                            <h1 title={crumb.path ?? undefined}>{crumb.label}</h1>
                          ) : (
                            <span
                              className="page-breadcrumb__crumb page-breadcrumb__crumb--static"
                              title={crumb.path ?? undefined}
                            >
                              {crumb.label}
                            </span>
                          )}
                        </span>
                      )
                    })}
                  </nav>
                </div>
                <div className="library-header__actions">
                  {!activeTabLocked && (
                    <div
                      ref={searchContainerRef}
                      className={`library-header__search search-field search-field--expandable${
                        searchExpanded ? ' is-expanded' : ''
                      }`}
                    >
                      <button
                        type="button"
                        className="search-field__toggle"
                        onClick={() => {
                          if (searchExpanded && !search) {
                            setSearchExpanded(false)
                            searchRef.current?.blur()
                            return
                          }
                          setSearchExpanded(true)
                          window.requestAnimationFrame(() => searchRef.current?.focus())
                        }}
                        aria-label={
                          searchExpanded
                            ? tr('收起搜索', 'Collapse search', '收合搜尋')
                            : tr('展开搜索', 'Expand search', '展開搜尋')
                        }
                        aria-expanded={searchExpanded}
                      >
                        <Search size={16} />
                      </button>
                      <input
                        ref={searchRef}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        onFocus={() => setSearchExpanded(true)}
                        data-app-search
                        data-app-search-priority={20}
                        aria-keyshortcuts="Control+F"
                        autoComplete="off"
                        spellCheck={false}
                        placeholder={tr(
                          view === 'bookmarks'
                            ? '搜索书签、用户名或分组'
                            : '搜索站点、账号、用户名或分组',
                          view === 'bookmarks'
                            ? 'Search bookmarks, usernames or groups'
                            : 'Search sites, accounts, usernames or groups',
                          view === 'bookmarks'
                            ? '搜尋書籤、使用者名稱或分組'
                            : '搜尋站點、帳號、使用者名稱或分組'
                        )}
                        aria-label={tr('搜索账号', 'Search accounts', '搜尋帳號')}
                        tabIndex={searchExpanded ? 0 : -1}
                        onKeyDown={(event) => {
                          if (event.key !== 'Escape') return
                          if (search) {
                            setSearch('')
                          } else {
                            setSearchExpanded(false)
                            event.currentTarget.blur()
                          }
                        }}
                      />
                      {search ? (
                        <span className="search-field__count" role="status">
                          {tr(
                            '找到 {match} / 共 {total}',
                            '{match} of {total}',
                            '找到 {match} / 共 {total}',
                            { match: filteredAccounts.length, total: accounts.length }
                          )}
                        </span>
                      ) : (
                        <kbd aria-hidden="true">Ctrl F</kbd>
                      )}
                    </div>
                  )}
                  {view === 'accounts' && statusFilterVisible && (
                    <div className="account-status-filter">
                      <button
                        ref={statusFilterButtonRef}
                        type="button"
                        className={`account-status-filter__button${
                          statusFilter.size > 0
                            ? ' is-active'
                            : incompleteAccountCount > 0
                              ? ' is-attention'
                              : ''
                        }`}
                        aria-expanded={statusFilterOpen}
                        aria-controls="account-status-filter-panel"
                        onClick={() => {
                          if (!statusFilterOpen) placeStatusFilterPanel()
                          setStatusFilterOpen((current) => !current)
                        }}
                        aria-label={tr(
                          '按补全状态、录制状态和两步验证筛选',
                          'Filter by completion, recording and two-factor status',
                          '依補全狀態、錄製狀態與兩步驗證篩選'
                        )}
                        title={tr(
                          '筛选',
                          'Filter',
                          '篩選'
                        )}
                      >
                        <SlidersHorizontal size={14} />
                      </button>
                      {statusFilterOpen &&
                        createPortal(
                          <div
                            ref={statusFilterPanelRef}
                            id="account-status-filter-panel"
                            className="account-status-filter__panel"
                            role="group"
                            aria-label={tr(
                              '按状态筛选',
                              'Filter by status',
                              '依狀態篩選'
                            )}
                            style={{
                              left: statusFilterAnchor.left,
                              top: statusFilterAnchor.top
                            }}
                            onKeyDown={handleStatusFilterKeyDown}
                          >
                            <div className="account-status-filter__heading">
                              <span>{tr('按状态筛选', 'Filter by status', '依狀態篩選')}</span>
                              <small>
                                {tr(
                                  `当前 ${baseFilteredAccounts.length} 个`,
                                  `${baseFilteredAccounts.length} here`,
                                  `目前 ${baseFilteredAccounts.length} 個`
                                )}
                              </small>
                            </div>
                            <span className="account-status-filter__group">
                              {tr('补全状态', 'Completion', '補全狀態')}
                            </span>
                            <div className="account-status-filter__options">
                              {ACCOUNT_TAG_KEYS.map((tag) =>
                                renderStatusFilterOption(tag)
                              )}
                            </div>
                            <span className="account-status-filter__group">
                              {tr('录制状态', 'Recording', '錄製狀態')}
                            </span>
                            <div className="account-status-filter__options">
                              {RECORDING_FILTER_TAGS.map((tag) =>
                                renderStatusFilterOption(tag)
                              )}
                            </div>
                            <span className="account-status-filter__group">
                              {tr('两步验证', 'Two-factor', '兩步驗證')}
                            </span>
                            <div className="account-status-filter__options">
                              {OTP_FILTER_TAGS.map((tag) =>
                                renderStatusFilterOption(tag)
                              )}
                            </div>
                            <div className="account-status-filter__footer">
                              <span>
                                {tr(
                                  '多选取并集 · Ctrl+Shift+F',
                                  'Multiple selections use OR · Ctrl+Shift+F',
                                  '多選取聯集 · Ctrl+Shift+F'
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={clearStatusFilters}
                                disabled={statusFilter.size === 0}
                              >
                                {tr('清空', 'Clear', '清空')}
                              </button>
                            </div>
                          </div>,
                          document.body
                        )}
                    </div>
                  )}
                  <button
                    type="button"
                    className="library-header__refresh"
                    onClick={() => void refreshAccounts()}
                    disabled={manualRefreshing}
                    aria-label={tr('刷新', 'Refresh', '重新整理')}
                    title={tr('刷新', 'Refresh', '重新整理')}
                    aria-busy={manualRefreshing}
                  >
                    {manualRefreshing ? (
                      <LoadingSpinner size={15} />
                    ) : (
                      <RefreshCw size={15} />
                    )}
                  </button>
                  <span
                    className="library-header__divider"
                    aria-hidden="true"
                  />
                  {view === 'accounts' ? (
                    <LoginStatusToolbarButton
                      open={loginRailOpen}
                      pending={loginRailPendingCount}
                      label={tr('登录状态', 'Login status', '登入狀態')}
                      title={tr(
                        '登录状态（Ctrl+J）',
                        'Login status (Ctrl+J)',
                        '登入狀態（Ctrl+J）'
                      )}
                      onToggle={() => setLoginRailOpen((current) => !current)}
                    />
                  ) : null}
                  <button
                    type="button"
                    className="library-header__add"
                    onClick={() => setDrawer({ mode: 'create' })}
                    aria-label={
                      view === 'bookmarks'
                        ? tr('添加书签', 'Add bookmark', '新增書籤')
                        : tr('添加账号', 'Add account', '新增帳號')
                    }
                    title={
                      view === 'bookmarks'
                        ? tr('添加书签', 'Add bookmark', '新增書籤')
                        : tr('添加账号', 'Add account', '新增帳號')
                    }
                  >
                    <Plus size={16} />
                  </button>
                </div>
              </header>

              {view === 'accounts' && statusFilter.size > 0 && (
                <div
                  className="account-status-filter-bar"
                  role="status"
                  aria-live="polite"
                >
                  <span className="account-status-filter-bar__label">
                    {tr('已筛选', 'Filtered', '已篩選')}
                  </span>
                  <div className="account-status-filter-bar__chips">
                    {ALL_FILTER_TAGS.filter((tag) => statusFilter.has(tag)).map(
                      (tag) => (
                        <button
                          type="button"
                          key={tag}
                          className={`account-status-filter-bar__chip${
                            isRecordingFilterTag(tag) ? ' is-recording' : ''
                          }`}
                          onClick={() => toggleStatusFilterOption(tag)}
                          title={tr(
                            `移除“${statusTagLabel(tag, tr)}”筛选`,
                            `Remove “${statusTagLabel(tag, tr)}” filter`,
                            `移除「${statusTagLabel(tag, tr)}」篩選`
                          )}
                        >
                          {statusTagLabel(tag, tr)}
                          <X size={11} />
                        </button>
                      )
                    )}
                  </div>
                  <span className="account-status-filter-bar__count">
                    {tr(
                      `${filteredAccounts.length} / ${accounts.length} 条`,
                      `${filteredAccounts.length} / ${accounts.length} shown`,
                      `${filteredAccounts.length} / ${accounts.length} 筆`
                    )}
                  </span>
                  <span className="account-status-filter-bar__hint">
                    {tr(
                      '按状态过滤，不影响左侧分组',
                      'Status filters do not change the group tree',
                      '依狀態篩選，不影響左側分組'
                    )}
                  </span>
                  <button
                    type="button"
                    className="account-status-filter-bar__clear"
                    onClick={clearStatusFilters}
                  >
                    {tr('清空', 'Clear', '清空')}
                  </button>
                </div>
              )}

              <div className="account-table-frame" style={accountGridStyle} ref={setAccountTableFrame}>
                  <div
                    ref={accountTableScrollRef}
                    className={`account-table-scroll${
                      accountColumnSizing === 'content' ? ' is-fit-content' : ''
                    }`}
                    onClick={handleTableBackgroundClick}
                    onScroll={(event) => {
                      const element = event.currentTarget
                      element.classList.add('is-scrolling')
                      if (accountTableScrollTimerRef.current !== null) {
                        window.clearTimeout(accountTableScrollTimerRef.current)
                      }
                      accountTableScrollTimerRef.current = window.setTimeout(() => {
                        element.classList.remove('is-scrolling')
                        accountTableScrollTimerRef.current = null
                      }, 900)
                    }}
                  >
                  <div
                    className="account-list__header accounts-table__header"
                    onContextMenu={openColumnMenu}
                  >
                    <SelectionCheckbox
                      ref={selectAllRef}
                      checked={allPageSelected}
                      label={tr(
                        '选择当前页全部账号',
                        'Select all accounts on this page',
                        '選擇目前頁全部帳號'
                      )}
                      onChange={toggleSelectAll}
                      disabled={pagedAccounts.length === 0}
                    />
                    <span
                      className="account-col--site"
                      data-column-key="site"
                      style={{ order: accountColumnOrderStyle(accountColumnOrder, 'site') }}
                    >
                      {tr('站点', 'Site', '站點')}
                      {accountColumnResizer('site', tr('站点', 'site', '站點'))}
                    </span>
                    <span
                      className={`account-col--username${
                        effectiveVisibleAccountColumns.has('username')
                          ? ''
                          : ' is-column-hidden'
                      }`}
                      data-column-key="username"
                      style={{
                        order: accountColumnOrderStyle(accountColumnOrder, 'username')
                      }}
                    >
                      {tr('用户名', 'Username', '使用者名稱')}
                      {accountColumnResizer('username', tr('用户名', 'username', '使用者名稱'))}
                    </span>
                    <span
                      className={`account-col--group${
                        effectiveVisibleAccountColumns.has('group') ? '' : ' is-column-hidden'
                      }`}
                      data-column-key="group"
                      style={{
                        order: accountColumnOrderStyle(accountColumnOrder, 'group')
                      }}
                    >
                      {tr('分组', 'Group', '分組')}
                      {accountColumnResizer('group', tr('分组', 'group', '分組'))}
                    </span>
                    <span
                      className={`account-col--updated${
                        effectiveVisibleAccountColumns.has('updated')
                          ? ''
                          : ' is-column-hidden'
                      }`}
                      data-column-key="updated"
                      style={{
                        order: accountColumnOrderStyle(accountColumnOrder, 'updated')
                      }}
                    >
                      {tr('最后更新', 'Last updated', '最後更新')}
                      {accountColumnResizer('updated', tr('最后更新', 'updated', '最後更新'))}
                    </span>
                    <span
                      className={`account-col--url${
                        effectiveVisibleAccountColumns.has('url') ? '' : ' is-column-hidden'
                      }`}
                      data-column-key="url"
                      style={{
                        order: accountColumnOrderStyle(accountColumnOrder, 'url')
                      }}
                    >
                      {tr('站点 URL', 'Site URL', '站點 URL')}
                      {accountColumnResizer('url', tr('站点 URL', 'site URL', '站點 URL'))}
                    </span>
                    <div
                      className="account-col--actions"
                      data-column-key="actions"
                      style={{
                        order: accountColumnOrderStyle(accountColumnOrder, 'actions')
                      }}
                    >
                      <span>{tr('操作', 'Actions', '操作')}</span>
                      <button
                        type="button"
                        className="account-column-settings table-column-settings"
                        onClick={openColumnMenuFromButton}
                        aria-label={tr('列设置', 'Column settings', '欄位設定')}
                        title={tr(
                          '列设置（也可右键表头）',
                          'Column settings (or right-click the header)',
                          '欄位設定（也可右鍵表頭）'
                        )}
                      >
                        <Settings size={13} />
                      </button>
                      {columnMenuOpen &&
                        createPortal(
                          <div
                            className="account-column-menu"
                            role="menu"
                            aria-label={tr(
                              '账号列表显示列',
                              'Account list columns',
                              '帳號列表顯示欄位'
                            )}
                            ref={columnMenuRef}
                            style={{
                              left: columnMenuPosition.left,
                              top: columnMenuPosition.top
                            }}
                          >
                            <span className="account-column-menu__label">
                              {tr('列尺寸', 'Column sizing', '欄位尺寸')}
                            </span>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={accountColumnSizing === 'content'}
                              className={
                                accountColumnSizing === 'content'
                                  ? 'is-checked'
                                  : undefined
                              }
                              onClick={() => chooseAccountColumnSizing('content')}
                            >
                              <span className="account-column-menu__icon">
                                <Maximize2 size={14} />
                              </span>
                              <span>{tr('适应内容', 'Fit content', '適應內容')}</span>
                            </button>
                            <button
                              type="button"
                              role="menuitemradio"
                              aria-checked={accountColumnSizing === 'window'}
                              className={
                                accountColumnSizing === 'window'
                                  ? 'is-checked'
                                  : undefined
                              }
                              onClick={() => chooseAccountColumnSizing('window')}
                            >
                              <span className="account-column-menu__icon">
                                <MoveHorizontal size={14} />
                              </span>
                              <span>{tr('适应窗口', 'Fit window', '適應視窗')}</span>
                            </button>
                            {accountColumnSizing === 'manual' && (
                              <button
                                type="button"
                                role="menuitemradio"
                                aria-checked="true"
                                className="is-checked"
                              >
                                <span className="account-column-menu__icon">
                                  <SlidersHorizontal size={14} />
                                </span>
                                <span>
                                  {tr('自定义列宽', 'Custom widths', '自訂欄寬')}
                                </span>
                              </button>
                            )}
                            <div
                              className="account-column-menu__divider"
                              aria-hidden="true"
                            />
                            <span className="account-column-menu__label">
                              {tr('显示列', 'Visible columns', '顯示欄位')}
                            </span>
                            {accountColumnOrder
                              .filter((key) =>
                                availableAccountColumnKeys.includes(key)
                              )
                              .map((key) => {
                              const checked = effectiveVisibleAccountColumns.has(key)
                              return (
                                <button
                                  type="button"
                                  role="menuitemcheckbox"
                                  aria-checked={checked}
                                  className={[
                                    checked ? 'is-checked' : '',
                                    draggedColumnKey === key ? 'is-dragging' : '',
                                    columnDropTarget?.key === key
                                      ? `is-drop-${columnDropTarget.position}`
                                      : ''
                                  ]
                                    .filter(Boolean)
                                    .join(' ')}
                                  key={key}
                                  data-column-menu-key={key}
                                  onClick={() => {
                                    if (suppressColumnClickRef.current) return
                                    toggleAccountColumn(key)
                                  }}
                                  onPointerDown={(event) =>
                                    beginAccountColumnPointerDrag(event, key)
                                  }
                                  title={tr(
                                    '拖动调整列顺序',
                                    'Drag to reorder columns',
                                    '拖曳調整欄位順序'
                                  )}
                                >
                                  <span
                                    className="account-column-menu__drag"
                                    aria-hidden="true"
                                  >
                                    <GripVertical size={12} />
                                  </span>
                                  <span className="account-column-menu__check">
                                    {checked && <Check size={12} />}
                                  </span>
                                  <span>{accountColumnLabel(key)}</span>
                                </button>
                              )
                            })}
                          </div>,
                          document.body
                        )}
                  </div>
                </div>

                    <section
                      ref={accountListRef}
                      className={`account-list${
                        accountColumnSizing === 'content' ? ' is-fit-content' : ''
                      }${rowEntryEnabled ? ' is-row-entry-enabled' : ''}${
                        filteredAccounts.length === 0 ? ' is-empty' : ''
                      }`}
                      aria-live="polite"
                    >

                  {pagedAccounts.map((account, index) => (
                    <AccountListRow
                      key={account.id}
                      account={account}
                      bookmark={view === 'bookmarks'}
                      checked={selectedIds.has(account.id)}
                      index={index}
                      tr={tr}
                      query={search}
                      visibleColumns={effectiveVisibleAccountColumns}
                      columnOrder={accountColumnOrder}
                      formatLastUsed={rowFormatLastUsed}
                      onToggleSelection={(shiftKey) =>
                        toggleAccountSelection(account.id, shiftKey)
                      }
                      onShiftSelect={() => toggleAccountSelection(account.id, true)}
                      onEdit={() => setDrawer({ mode: 'edit', accountId: account.id })}
                      onContextMenu={(event) => openAccountMenu(event, account)}
                      onKeyboardMenu={(x, y) => openAccountMenuAt(account, x, y)}
                      onMore={(event) => openAccountMenu(event, account)}
                      onLogin={() => void openAccount(account)}
                      onCopyOtp={() => void copyAccountOtp(account)}
                      recorded={workflowStepCount(account) > 0}
                      showCompleteAction={
                        view === 'accounts' &&
                        [...statusFilter].some((tag) =>
                          isCompletionFilterTag(tag)
                        )
                      }
                    />
                  ))}

                  {accounts.length === 0 && (
                    <EmptyState
                      bookmark={view === 'bookmarks'}
                      title={
                        view === 'bookmarks'
                          ? tr('导入第一份浏览器书签', 'Import your first bookmarks', '匯入第一份瀏覽器書籤')
                          : tr(
                              '把第一个账号交给 AutoLogin',
                              'Add your first account',
                              '把第一個帳號交給 AutoLogin'
                            )
                      }
                      description={
                        view === 'bookmarks'
                          ? tr(
                              '书签会独立保存在这里，可整理分组并通过系统默认浏览器访问。',
                              'Bookmarks stay separate here, with groups and default-browser access.',
                              '書籤會獨立保存在這裡，可整理分組並透過系統預設瀏覽器造訪。'
                            )
                          : tr(
                              '添加站点和账号，之后只需一次点击即可在默认浏览器中完成登录。',
                              'Add a site and account, then open it in your default browser with one click.',
                              '新增站點和帳號，之後只需一次點擊即可在預設瀏覽器中完成登入。'
                            )
                      }
                      action={
                        view === 'bookmarks' ? (
                          <BookmarkImportButton
                            showLabel
                            onImported={(result) => void handleDataImported(result)}
                            notify={notify}
                          />
                        ) : (
                          <button
                            className="button button--primary"
                            onClick={() => setDrawer({ mode: 'create' })}
                          >
                            <Plus size={17} />
                            {tr('添加第一个账号', 'Add first account', '新增第一個帳號')}
                          </button>
                        )
                      }
                    />
                  )}

                  {accounts.length > 0 && filteredAccounts.length === 0 && (
                    <EmptyState
                      bookmark={view === 'bookmarks'}
                      eyebrow={
                        view === 'bookmarks'
                          ? tr(
                              'NO MATCHING BOOKMARKS',
                              'NO MATCHING BOOKMARKS',
                              'NO MATCHING BOOKMARKS'
                            )
                          : tr(
                              'NO MATCHING ACCOUNTS',
                              'NO MATCHING ACCOUNTS',
                              'NO MATCHING ACCOUNTS'
                            )
                      }
                      title={
                        view === 'bookmarks'
                          ? tr('没有匹配的书签', 'No matching bookmarks', '沒有符合的書籤')
                          : tr('没有匹配的账号', 'No matching accounts', '沒有符合的帳號')
                      }
                      description={tr(
                        statusFilter.size > 0
                          ? '没有符合当前筛选的账号，清空筛选或调整关键词后再试。'
                          : '尝试更换关键词或切换左侧分组。',
                        statusFilter.size > 0
                          ? 'No accounts match the current filters. Clear them or adjust your search.'
                          : 'Try another search or group.',
                        statusFilter.size > 0
                          ? '沒有符合目前篩選的帳號，清空篩選或調整關鍵字後再試。'
                          : '嘗試更換關鍵字或切換左側分組。'
                      )}
                      action={
                        <button
                          type="button"
                          className="button button--primary"
                          onClick={() => {
                            setSearch('')
                            setGroupFilter(null)
                            setStatusFilter(new Set())
                            setAccountPage(1)
                          }}
                        >
                          <RotateCcw size={16} />
                          {statusFilter.size > 0
                            ? tr('清空筛选', 'Clear filters', '清空篩選')
                            : view === 'bookmarks'
                              ? tr('查看全部书签', 'View all bookmarks', '查看全部書籤')
                              : tr('查看全部账号', 'View all accounts', '查看全部帳號')}
                        </button>
                      }
                    />
                  )}
              </section>
                  </div>
                </div>
              <footer className="account-pagination">
                  <span aria-live="polite">
                    {tr(
                      view === 'bookmarks'
                        ? selectedAccountCount > 0
                          ? '已选择 {selected} 个书签，共 {count} 个书签，第 {page}/{pages} 页'
                          : '共 {count} 个书签，第 {page}/{pages} 页'
                        : selectedAccountCount > 0
                          ? '已选择 {selected} 个账号，共 {count} 个账号，第 {page}/{pages} 页'
                          : '共 {count} 个账号，第 {page}/{pages} 页',
                      view === 'bookmarks'
                        ? selectedAccountCount > 0
                          ? '{selected} bookmarks selected, {count} total, page {page} of {pages}'
                          : '{count} bookmarks, page {page} of {pages}'
                        : selectedAccountCount > 0
                          ? '{selected} accounts selected, {count} total, page {page} of {pages}'
                          : '{count} accounts, page {page} of {pages}',
                      view === 'bookmarks'
                        ? selectedAccountCount > 0
                          ? '已選取 {selected} 個書籤，共 {count} 個書籤，第 {page}/{pages} 頁'
                          : '共 {count} 個書籤，第 {page}/{pages} 頁'
                        : selectedAccountCount > 0
                          ? '已選取 {selected} 個帳號，共 {count} 個帳號，第 {page}/{pages} 頁'
                          : '共 {count} 個帳號，第 {page}/{pages} 頁',
                      {
                        selected: selectedAccountCount,
                        count: filteredAccounts.length,
                        page: currentAccountPage,
                        pages: accountPageCount
                      }
                    )}
                  </span>
                  <div className="account-pagination__controls">
                    <PageSizePicker
                      ariaLabel={tr(
                        '账号每页条数',
                        'Accounts per page',
                        '帳號每頁筆數'
                      )}
                      value={accountPageSize}
                      options={ACCOUNT_PAGE_SIZES}
                      onChange={(nextPageSize) =>
                        setAccountPageSize(nextPageSize as AccountPageSize)
                      }
                    />
                    <div className="account-pagination__nav">
                      <button
                        type="button"
                        className="icon-button icon-button--small"
                        onClick={() =>
                          setAccountPage((value) => Math.max(1, value - 1))
                        }
                        disabled={currentAccountPage <= 1}
                        aria-label={tr('上一页', 'Previous page', '上一頁')}
                      >
                        <ChevronLeft size={16} />
                      </button>
                      {accountPageCount > 1 && (
                        <nav
                          className="account-pagination__pages"
                          aria-label={tr('分页', 'Pagination', '分頁')}
                        >
                          {accountPageItems(currentAccountPage, accountPageCount).map(
                            (item, index) =>
                              item === 'gap' ? (
                                <span
                                  key={`gap-${index}`}
                                  className="account-pagination__gap"
                                  aria-hidden="true"
                                >
                                  …
                                </span>
                              ) : (
                                <button
                                  key={item}
                                  type="button"
                                  className={`account-pagination__page${
                                    item === currentAccountPage ? ' is-active' : ''
                                  }`}
                                  onClick={() => setAccountPage(item)}
                                  aria-current={
                                    item === currentAccountPage ? 'page' : undefined
                                  }
                                >
                                  {item}
                                </button>
                              )
                          )}
                        </nav>
                      )}
                      <button
                        type="button"
                        className="icon-button icon-button--small"
                        onClick={() =>
                          setAccountPage((value) =>
                            Math.min(accountPageCount, value + 1)
                          )
                        }
                        disabled={currentAccountPage >= accountPageCount}
                        aria-label={tr('下一页', 'Next page', '下一頁')}
                      >
                        <ChevronRight size={16} />
                      </button>
                    </div>
                  </div>
              </footer>
              </div>
              <LoginStatusRail
                open={view === 'accounts' && loginRailOpen}
                drawerMode={loginRailNarrow}
                statuses={accountStatuses}
                batchActive={Boolean(batchState?.active)}
                tr={tr}
                locale={locale}
                onOpenChange={setLoginRailOpen}
                onRetry={onRetryAccountLogin}
                onClearManualHold={onClearAccountManualHold}
                onDismissStatus={onDismissAccountStatus}
                onDismissFinished={onDismissFinishedAccountStatuses}
                onLocate={locateAccountFromStatusRail}
              />
            </div>
            )}
            </div>
          )}

          {view === 'insights' && (
            <AccountInsights
              accounts={allAccounts.filter((item) => !bookmarkTabIds.has(item.tabId))}
              bookmarks={bookmarkAccounts}
              libraries={insightLibraries}
              activeLibraryId={activeTabId}
              onSelectLibrary={(tabId) => {
                const tab = tabs.find((item) => item.id === tabId)
                if (!tab) return
                if (tab.source === 'bookmarks') setBookmarkTabId(tabId)
                else setAccountTabId(tabId)
              }}
              onUnlockLibrary={onUnlockTab}
              onOpenAccount={openLibraryEntry}
              onOpenAccounts={() => switchView('accounts')}
              onOpenBookmarks={() => switchView('bookmarks')}
              notify={notify}
            />
          )}

          {view === 'tools' && (
            <section className="page-section tools-page" aria-label={tr('工具', 'Tools', '工具')}>
              <div className="tools-page__layout">
                <aside className="tools-page__nav" aria-label={tr('工具', 'Tools', '工具')}>
                  <div className="tools-page__nav-heading">
                    {tr('工具', 'TOOLS', '工具')}
                  </div>
                  <button type="button" className="tools-page__nav-item is-active">
                    <Sparkles size={15} aria-hidden="true" />
                    <span>{tr('密码生成器', 'Password generator', '密碼產生器')}</span>
                  </button>
                </aside>
                <div className="tools-page__workspace">
                  <header className="tools-page__workspace-header">
                    <h2>{tr('密码生成器', 'Password generator', '密碼產生器')}</h2>
                    <p>
                      {tr(
                        '在本地生成强随机密码，可调长度与字符类型。',
                        'Generate strong random passwords locally, with length and character sets.',
                        '在本機產生強隨機密碼，可調長度與字元類型。'
                      )}
                    </p>
                  </header>
                  <div className="tools-page__workspace-body">
                    <Suspense fallback={null}>
                      <PasswordGenerator notify={notify} />
                    </Suspense>
                  </div>
                </div>
              </div>
            </section>
          )}

          {view === 'passwordGenerator' && (
            <section className="page-section password-generator-page">
              <div className="tools-tool-view">
                <button
                  type="button"
                  className="tools-back"
                  onClick={() => switchView('tools')}
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  <span>{tr('返回工具', 'Back to tools', '返回工具')}</span>
                </button>
                <Suspense fallback={null}>
                  <PasswordGenerator notify={notify} />
                </Suspense>
              </div>
            </section>
          )}

          {view === 'browser' && (
            <Suspense fallback={null}>
              <BrowserWorkspace
                notify={notify}
                onOpenAccounts={openAccountsFromBrowser}
              />
            </Suspense>
          )}

          {isLogView && (
            <div className="page-split">
              <aside className="page-split__nav">
                <div className="page-split__nav-heading">{tr('日志', 'Logs', '日誌')}</div>
                <button
                  type="button"
                  className={`page-split__nav-item${view === 'loginLogs' ? ' is-active' : ''}`}
                  onClick={() => chooseLogView('loginLogs')}
                >
                  <FileText size={16} aria-hidden="true" />
                  <span>{tr('登录日志', 'Login logs', '登入日誌')}</span>
                </button>
                <button
                  type="button"
                  className={`page-split__nav-item${view === 'appLogs' ? ' is-active' : ''}`}
                  onClick={() => chooseLogView('appLogs')}
                >
                  <ScrollText size={16} aria-hidden="true" />
                  <span>{tr('软件日志', 'App logs', '軟體日誌')}</span>
                </button>
              </aside>
              <div className="page-split__workspace">
                {view === 'loginLogs' ? (
                  <Suspense fallback={null}>
                    <LoginLogsPage
                      sites={allSites}
                      notify={notify}
                      onNavigate={chooseLogView}
                    />
                  </Suspense>
                ) : (
                  <Suspense fallback={null}>
                    <AppLogsPage notify={notify} onNavigate={chooseLogView} />
                  </Suspense>
                )}
              </div>
            </div>
          )}

          {view === 'trash' && (
            <div className="page-split">
              <aside className="page-split__nav">
                <div className="page-split__nav-heading">{tr('回收站', 'Recycle Bin', '回收站')}</div>
                <button
                  type="button"
                  className={`page-split__nav-item${trashSection === 'accounts' ? ' is-active' : ''}`}
                  onClick={() => {
                    setTrashSection('accounts')
                    setTrashSelection(new Set())
                    clearTrashSearch()
                    setTrashDateRange(emptyLogDateRange())
                    setTrashGroup('all')
                    setTrashSource('all')
                  }}
                >
                  <UserRound size={16} aria-hidden="true" />
                  <span>{tr('账号', 'Accounts', '帳號')}</span>
                </button>
                <button
                  type="button"
                  className={`page-split__nav-item${trashSection === 'bookmarks' ? ' is-active' : ''}`}
                  onClick={() => {
                    setTrashSection('bookmarks')
                    setTrashSelection(new Set())
                    clearTrashSearch()
                    setTrashDateRange(emptyLogDateRange())
                    setTrashGroup('all')
                    setTrashSource('all')
                  }}
                >
                  <Bookmark size={16} aria-hidden="true" />
                  <span>{tr('书签', 'Bookmarks', '書籤')}</span>
                </button>
              </aside>
              <div className="page-split__workspace">
                <section className="page-section trash-page">
                  <CollectionPageHeader
                title={tr('回收站', 'Recycle Bin', '回收站')}
                actions={
                  <>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => void refreshAccounts()}
                      disabled={manualRefreshing}
                    >
                      <RefreshCw
                        size={14}
                        className={manualRefreshing ? 'spin' : undefined}
                      />
                      {tr('刷新', 'Refresh', '重新整理')}
                    </button>
                  </>
                }
                tabs={
                  <nav
                    className="settings-tabs trash-tabs"
                    role="tablist"
                    aria-label={tr('回收站分类', 'Recycle Bin sections', '回收站分類')}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={trashSection === 'accounts'}
                      className={trashSection === 'accounts' ? 'is-active' : ''}
                      onClick={() => {
                        setTrashSection('accounts')
                        setTrashSelection(new Set())
                        clearTrashSearch()
                        setTrashDateRange(emptyLogDateRange())
                        setTrashGroup('all')
                        setTrashSource('all')
                      }}
                    >
                      <UserRound size={14} />
                      {tr('账号', 'Accounts', '帳號')}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={trashSection === 'bookmarks'}
                      className={trashSection === 'bookmarks' ? 'is-active' : ''}
                      onClick={() => {
                        setTrashSection('bookmarks')
                        setTrashSelection(new Set())
                        clearTrashSearch()
                        setTrashDateRange(emptyLogDateRange())
                        setTrashGroup('all')
                        setTrashSource('all')
                      }}
                    >
                      <Bookmark size={14} />
                      {tr('书签', 'Bookmarks', '書籤')}
                    </button>
                  </nav>
                }
                filters={
                  <div className="collection-filter-bar">
                    <CollectionSearchField
                      searchRef={trashSearchRef}
                      value={trashSearchInput}
                      onChange={setTrashSearchInput}
                      onClear={clearTrashSearch}
                      placeholder={
                        trashSection === 'bookmarks'
                          ? tr('搜索已删除的书签', 'Search deleted bookmarks', '搜尋已刪除的書籤')
                          : tr('搜索已删除的账号', 'Search deleted accounts', '搜尋已刪除的帳號')
                      }
                      ariaLabel={tr('搜索回收站', 'Search Recycle Bin', '搜尋回收站')}
                    />
                    <LogDateFilter
                      value={trashDateRange}
                      onChange={setTrashDateRange}
                    />
                    <CollectionFilterSelect
                      value={trashGroup}
                      onChange={setTrashGroup}
                      ariaLabel={tr('分组', 'Group', '分組')}
                      searchable
                      searchPlaceholder={tr('搜索分组', 'Search groups', '搜尋分組')}
                      options={[
                        {
                          value: 'all',
                          label: tr('全部分组', 'All groups', '全部分組')
                        },
                        ...trashGroupOptions.map((value) => ({
                          value,
                          label:
                            value === '__ungrouped__'
                              ? tr('未分组', 'Ungrouped', '未分組')
                              : value
                        }))
                      ]}
                    />
                    <CollectionFilterSelect
                      value={trashSource}
                      onChange={setTrashSource}
                      ariaLabel={tr('来源', 'Source', '來源')}
                      options={[
                        {
                          value: 'all',
                          label: tr('全部来源', 'All sources', '全部來源')
                        },
                        ...trashSourceOptions.map((value) => ({
                          value,
                          label: value
                        }))
                      ]}
                    />
                    <button
                      type="button"
                      className="collection-filter-reset"
                      onClick={() => {
                        clearTrashSearch()
                        setTrashDateRange(emptyLogDateRange())
                        setTrashGroup('all')
                        setTrashSource('all')
                      }}
                    >
                      <RotateCcw size={14} />
                      {tr('重置', 'Reset', '重設')}
                    </button>
                  </div>
                }
              />

              {trashSelection.size > 0 && (
                <div
                  className="selection-dock selection-dock--page"
                  role="toolbar"
                  aria-label={tr('回收站批量操作', 'Recycle Bin batch actions', '回收站批次操作')}
                >
                  <span className="selection-dock__count">
                    {tr(
                      `已选 ${trashSelection.size} 项`,
                      `${trashSelection.size} selected`,
                      `已選 ${trashSelection.size} 項`
                    )}
                  </span>
                  <button
                    type="button"
                    className="selection-dock__primary"
                    onClick={() => void restoreSelectedAccounts()}
                    disabled={trashActionBusy}
                  >
                    {trashActionBusy ? (
                      <LoaderCircle size={15} className="spin" />
                    ) : (
                      <Undo2 size={15} />
                    )}
                    {tr('批量恢复', 'Restore selected', '批次恢復')}
                  </button>
                  <button
                    type="button"
                    className="selection-dock__danger"
                    onClick={() => setPurgeTargets([...trashSelection])}
                    disabled={trashActionBusy}
                  >
                    <Trash2 size={15} />
                    {tr('批量删除', 'Delete selected', '批次刪除')}
                  </button>
                  <button
                    type="button"
                    className="selection-dock__cancel"
                    onClick={() => setTrashSelection(new Set())}
                    disabled={trashActionBusy}
                  >
                    {tr('取消', 'Cancel', '取消')}
                  </button>
                </div>
              )}

              <div
                className="trash-content"
                onClick={(event) => {
                  const target = event.target as HTMLElement
                  if (
                    target.closest(
                      '.trash-row, .trash-list__header, button, input, a, label, select, textarea'
                    )
                  ) {
                    return
                  }
                  if (trashSelection.size > 0) setTrashSelection(new Set())
                }}
              >
                {visibleDeletedAccounts.length === 0 ? (
                  <CompactEmptyState
                    className="trash-empty-state"
                    icon={<Trash2 size={30} strokeWidth={1.7} />}
                    title={
                      trashSection === 'bookmarks'
                        ? tr('没有已删除的书签', 'No deleted bookmarks', '沒有已刪除的書籤')
                        : tr('没有已删除的账号', 'No deleted accounts', '沒有已刪除的帳號')
                    }
                    description={tr(
                      `在${trashSection === 'bookmarks' ? '书签库' : '账号库'}中选中${
                        trashSection === 'bookmarks' ? '书签' : '账号'
                      }后按 Delete，会先移到这里并保留 ${settings.trashRetentionDays} 天，期间可随时恢复。`,
                      `Select ${trashSection === 'bookmarks' ? 'bookmarks' : 'accounts'} in the ${
                        trashSection === 'bookmarks' ? 'bookmark library' : 'account library'
                      } and press Delete. They stay here for ${settings.trashRetentionDays} days and can be restored.`,
                      `在${trashSection === 'bookmarks' ? '書籤庫' : '帳號庫'}中選取${
                        trashSection === 'bookmarks' ? '書籤' : '帳號'
                      }後按 Delete，會先移到這裡並保留 ${settings.trashRetentionDays} 天，期間可隨時恢復。`
                    )}
                    actions={
                      <>
                        <button
                          type="button"
                          className="button button--soft button--small"
                          onClick={() =>
                            switchView(trashSection === 'bookmarks' ? 'bookmarks' : 'accounts')
                          }
                        >
                          <ArchiveRestore size={15} />
                          {trashSection === 'bookmarks'
                            ? tr('返回书签库', 'Back to bookmarks', '返回書籤庫')
                            : tr('返回账号库', 'Back to accounts', '返回帳號庫')}
                        </button>
                      </>
                    }
                  />
                ) : (
                  <div
                    className={`trash-list${
                      trashSection === 'bookmarks' ? ' trash-list--bookmarks' : ''
                    }`}
                    role="table"
                    aria-label={
                      trashSection === 'bookmarks'
                        ? tr('已删除书签', 'Deleted bookmarks', '已刪除書籤')
                        : tr('已删除账号', 'Deleted accounts', '已刪除帳號')
                    }
                  >
                    <div className="trash-list__header" role="row">
                      <SelectionCheckbox
                        ref={trashSelectAllRef}
                        checked={allTrashPageSelected}
                        disabled={pagedDeletedAccounts.length === 0}
                        label={
                          trashSection === 'bookmarks'
                            ? tr('选择回收站全部书签', 'Select all deleted bookmarks', '選取回收站全部書籤')
                            : tr('选择回收站全部账号', 'Select all deleted accounts', '選取回收站全部帳號')
                        }
                        onChange={toggleAllTrashSelection}
                      />
                      <span>{tr('站点', 'Site', '站點')}</span>
                      {trashSection === 'accounts' && (
                        <span>{tr('用户名', 'Username', '使用者名稱')}</span>
                      )}
                      <span>{tr('分组', 'Group', '分組')}</span>
                      <span>{tr('标签', 'Tab', '標籤')}</span>
                      <span>{tr('删除时间', 'Deleted', '刪除時間')}</span>
                      <span>{tr('操作', 'Actions', '操作')}</span>
                    </div>
                    {pagedDeletedAccounts.map((account) => (
                      <div
                        className={`trash-row${
                          trashSelection.has(account.id) ? ' is-selected' : ''
                        }`}
                        role="row"
                        key={account.id}
                        tabIndex={0}
                        aria-selected={trashSelection.has(account.id)}
                        onClick={(event) => {
                          const target = event.target as HTMLElement
                          if (
                            target.closest(
                              'button, input, a, label, select, textarea'
                            )
                          ) {
                            return
                          }
                          toggleTrashSelection(account.id)
                        }}
                        onKeyDown={(event) => {
                          if (event.key !== 'Enter' && event.key !== ' ') return
                          if (
                            (event.target as HTMLElement).closest(
                              'button, input, a, label, select, textarea'
                            )
                          ) {
                            return
                          }
                          event.preventDefault()
                          toggleTrashSelection(account.id)
                        }}
                      >
                        <SelectionCheckbox
                          checked={trashSelection.has(account.id)}
                          label={tr(
                            `选择 ${account.site.name}`,
                            `Select ${account.site.name}`,
                            `選取 ${account.site.name}`
                          )}
                          onChange={() => toggleTrashSelection(account.id)}
                        />
                        <div className="account-identity">
                          <SiteMark site={account.site} />
                          <div>
                            <strong>{account.site.name}</strong>
                          </div>
                        </div>
                        {trashSection === 'accounts' && (
                          <div className="account-username">
                            <UserRound size={14} />
                            <strong>{account.username}</strong>
                          </div>
                        )}
                        <div className="account-group-cell">
                          <Layers3 size={13} />
                          <span>{displayGroup(account, tr)}</span>
                        </div>
                        <div className="trash-tab-cell">
                          <Database size={13} />
                          <span title={account.tabName}>{account.tabName}</span>
                        </div>
                        <time className="account-updated" dateTime={account.deletedAt}>
                          {formatDate(account.deletedAt, {
                            year: 'numeric',
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit'
                          })}
                        </time>
                        <div className="trash-row__actions">
                          <button
                            type="button"
                            className="button button--ghost button--small button--icon-only"
                            onClick={() => void restoreAccount(account.id)}
                            disabled={restoringAccountId === account.id || trashActionBusy}
                            aria-label={
                              trashSection === 'bookmarks'
                                ? tr('恢复书签', 'Restore bookmark', '恢復書籤')
                                : tr('恢复账号', 'Restore account', '恢復帳號')
                            }
                            title={
                              trashSection === 'bookmarks'
                                ? tr('恢复书签', 'Restore bookmark', '恢復書籤')
                                : tr('恢复账号', 'Restore account', '恢復帳號')
                            }
                          >
                            {restoringAccountId === account.id ? (
                              <LoaderCircle size={14} className="spin" />
                            ) : (
                              <Undo2 size={14} />
                            )}
                          </button>
                          <button
                            type="button"
                            className="button button--danger-ghost button--small button--icon-only"
                            onClick={() => setPurgeTargets([account.id])}
                            disabled={trashActionBusy}
                            aria-label={
                              trashSection === 'bookmarks'
                                ? tr('永久删除书签', 'Delete bookmark permanently', '永久刪除書籤')
                                : tr('永久删除账号', 'Delete account permanently', '永久刪除帳號')
                            }
                            title={
                              trashSection === 'bookmarks'
                                ? tr('永久删除书签', 'Delete bookmark permanently', '永久刪除書籤')
                                : tr('永久删除账号', 'Delete account permanently', '永久刪除帳號')
                            }
                          >
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <footer className="account-pagination trash-pagination">
                <span aria-live="polite">
                  {tr(
                    trashSection === 'bookmarks'
                      ? trashSelection.size > 0
                        ? '已选择 {selected} 个书签 · 共 {count} 个书签 · 第 {page}/{pages} 页'
                        : '共 {count} 个书签 · 第 {page}/{pages} 页'
                      : trashSelection.size > 0
                        ? '已选择 {selected} 个账号 · 共 {count} 个账号 · 第 {page}/{pages} 页'
                        : '共 {count} 个账号 · 第 {page}/{pages} 页',
                    trashSection === 'bookmarks'
                      ? trashSelection.size > 0
                        ? '{selected} bookmarks selected · {count} total · page {page} of {pages}'
                        : '{count} bookmarks · page {page} of {pages}'
                      : trashSelection.size > 0
                        ? '{selected} accounts selected · {count} total · page {page} of {pages}'
                        : '{count} accounts · page {page} of {pages}',
                    trashSection === 'bookmarks'
                      ? trashSelection.size > 0
                        ? '已選取 {selected} 個書籤 · 共 {count} 個書籤 · 第 {page}/{pages} 頁'
                        : '共 {count} 個書籤 · 第 {page}/{pages} 頁'
                      : trashSelection.size > 0
                        ? '已選取 {selected} 個帳號 · 共 {count} 個帳號 · 第 {page}/{pages} 頁'
                        : '共 {count} 個帳號 · 第 {page}/{pages} 頁',
                    {
                      selected: trashSelection.size,
                      count: visibleDeletedAccounts.length,
                      page: currentTrashPage,
                      pages: trashPageCount
                    }
                  )}
                </span>
                <div className="account-pagination__controls">
                  <PageSizePicker
                    ariaLabel={tr(
                      '回收站每页条数',
                      'Recycle Bin items per page',
                      '回收站每頁筆數'
                    )}
                    value={trashPageSize}
                    options={ACCOUNT_PAGE_SIZES}
                    onChange={(nextPageSize) =>
                      setTrashPageSize(nextPageSize as AccountPageSize)
                    }
                  />
                  <div className="account-pagination__nav">
                    <button
                      type="button"
                      className="icon-button icon-button--small"
                      onClick={() => setTrashPage((page) => Math.max(1, page - 1))}
                      disabled={currentTrashPage <= 1}
                      aria-label={tr('上一页', 'Previous page', '上一頁')}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon-button icon-button--small"
                      onClick={() =>
                        setTrashPage((page) => Math.min(trashPageCount, page + 1))
                      }
                      disabled={currentTrashPage >= trashPageCount}
                      aria-label={tr('下一页', 'Next page', '下一頁')}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              </footer>
                </section>
              </div>
            </div>
          )}

          {view === 'settings' && (
            <Suspense fallback={null}>
              <SettingsPage
                module={settingsModule}
                settings={settings}
                appVersion={appVersion}
                updateState={updateState}
                onModuleChange={chooseSettingsModule}
                onSettingsChange={async (patch) => {
                  await window.autologin.settings.update(patch)
                  await onRefresh()
                }}
                onRefresh={onRefresh}
                activeTabId={activeTabId}
                activeTabName={activeTab?.name ?? ''}
                onDownloadUpdate={onDownloadUpdate}
                onCancelUpdate={onCancelUpdate}
                onInstallUpdate={onInstallUpdate}
                onVaultStatusChange={onVaultStatusChange}
                onDatabasesChanged={refreshAll}
                onUnlockDatabase={onUnlockTab}
                notify={notify}
            />
            </Suspense>
          )}
        </div>
        {accountEditorOpen && drawer && (
          <Suspense fallback={null}>
            <AccountDrawer
              tabId={activeTabId}
              mode={drawer.mode}
              bookmarkMode={view === 'bookmarks'}
              account={drawer.mode === 'edit' ? drawerAccount ?? undefined : undefined}
              defaultLoginBrowser={settings.defaultLoginBrowser}
              defaultPureBrowserMode={settings.pureBrowserMode}
              defaultAutoSubmit={settings.defaultAutoSubmit}
              focusField={drawer.mode === 'edit' ? drawer.focusField : undefined}
              accounts={accounts}
              sites={sites}
              groups={groupDefinitions}
              initialSiteId={drawer.mode === 'create' ? drawer.siteId : undefined}
              onClose={closeAccountDrawer}
              onSaved={handleSaved}
              onRecord={
                drawerAccount
                  ? (options) => onRecord(drawerAccount, options)
                  : undefined
              }
              onChanged={refreshAll}
              loginState={loginState}
              recordingFinishRequest={recordingFinishRequest}
              onRecordingFinishHandled={onRecordingFinishHandled}
              notify={notify}
            />
          </Suspense>
        )}
      </main>
      {exportOpen && (
        <Suspense fallback={null}>
          <ExportDialog
            accounts={exportTargets ? accounts.filter((item) => exportTargets.includes(item.id)) : filteredAccounts}
            scopeLabel={
              exportTargets
                ? tr(`已选择的 ${exportTargets.length} 个账号`, `${exportTargets.length} selected accounts`, `已選擇的 ${exportTargets.length} 個帳號`)
                : tr('当前筛选结果', 'Current results', '目前篩選結果')
            }
            tabId={exportTargets ? undefined : activeTabId}
            vaultTabId={activeTabId}
            accountIds={exportTargets ?? undefined}
            defaultName={`${activeTab?.name ?? 'AutoLogin 导出'}-${new Date().toISOString().slice(0, 10)}`}
            otpCount={(exportTargets ? accounts.filter((item) => exportTargets.includes(item.id)) : filteredAccounts).filter((item) => item.hasOtp).length}
            onClose={() => {
              setExportOpen(false)
              setExportTargets(null)
            }}
            notify={notify}
          />
        </Suspense>
      )}
      {createDatabaseOpen && (
        <Suspense fallback={null}>
          <DatabasePasswordDialog
            mode="create"
            suggestedName={suggestDatabaseName()}
            takenNames={tabs
              .filter((tab) => tab.source !== 'bookmarks')
              .map((tab) => tab.name)}
            onClose={() => {
              if (!tabBusy) setCreateDatabaseOpen(false)
            }}
            onSubmit={async ({ nextPassword, name, helloGate }) => {
              // helloGate：默认勾选（= 解锁要过 Windows Hello）；取消勾选则显式传 false 记成例外。
              const tab = await createTab('local', nextPassword, name, helloGate)
              // 创建成功才关对话框；失败时 createTab 已经用 toast 说明原因，
              // 保留对话框让用户直接改密码重试。
              if (tab) setCreateDatabaseOpen(false)
            }}
          />
        </Suspense>
      )}
      <AccountTransferControls
        tabId={activeTabId}
        renderControls={false}
        openSelectionRequest={openSelectionRequest}
        onCreateTab={async () => {
          await createTab('local')
        }}
        onImported={(result) => void handleDataImported(result)}
        notify={notify}
      />
      {isAccountCollectionView &&
        !showDatabaseEmptyState &&
        !accountEditorOpen &&
        !batchState?.active &&
        selectedAccountCount > 0 && (
          <div className="selection-dock" role="toolbar" aria-label={tr('批量操作', 'Batch actions', '批次操作')}>
            <span className="selection-dock__count">
              {tr(
                `已选 ${selectedAccountCount} 项`,
                `${selectedAccountCount} selected`,
                `已選 ${selectedAccountCount} 項`
              )}
            </span>
            {view === 'accounts' ? (
              <>
                <button
                  type="button"
                  className="selection-dock__primary"
                  onClick={() => void openSelected()}
                  disabled={Boolean(batchState?.active)}
                >
                  <Layers3 size={15} />
                  {tr('批量登录', 'Batch sign in', '批次登入')}
                </button>
                <button
                  type="button"
                  onClick={openBatchStrategy}
                  disabled={Boolean(batchState?.active)}
                >
                  <SlidersHorizontal size={15} />
                  {tr('批量操作', 'Batch actions', '批次操作')}
                </button>
                <button
                  type="button"
                  onClick={() => setBatchSessionClearConfirm(true)}
                  disabled={Boolean(batchState?.active) || batchSessionClearBusy}
                >
                  {batchSessionClearBusy ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <RefreshCw size={15} />
                  )}
                  {tr('清除会话', 'Clear sessions', '清除工作階段')}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="selection-dock__primary"
                onClick={() => void openSelectedBookmarks()}
                disabled={bookmarkBatchOpenBusy}
              >
                {bookmarkBatchOpenBusy ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Globe2 size={15} />
                )}
                {tr('批量打开', 'Open selected', '批次開啟')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setDeleteSelectedOpen(true)}
              disabled={Boolean(batchState?.active) || bookmarkBatchOpenBusy}
            >
              <Trash2 size={15} />
              {tr('移入回收站', 'Move to Recycle Bin', '移至回收站')}
            </button>
            <button
              type="button"
              className="selection-dock__cancel"
              onClick={() => {
                setSelectedIds(new Set())
                selectionAnchorRef.current = null
              }}
            >
              {tr('取消', 'Cancel', '取消')}
            </button>
          </div>
        )}
      {importResult && (
        <ImportResultDialog
          result={importResult}
          onClose={() => setImportResult(null)}
          onView={() => setImportResult(null)}
        />
      )}
    </div>
  )
}

function GroupParentPicker({
  groups,
  value,
  onChange,
  tr,
  language
}: {
  groups: GroupSummary[]
  value: GroupSummary | null
  onChange: (group: GroupSummary | null) => void
  tr: Translate
  language: AppSettings['language']
}): React.JSX.Element {
  const listboxId = useId()
  const triggerRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const availableParents = useMemo(
    () =>
      groups
        .filter(
          (group) =>
            group.actualName &&
            groupLevel(group.actualName ?? group.key) < GROUP_MAX_DEPTH
        )
        .sort((left, right) =>
          (left.actualName ?? '').localeCompare(right.actualName ?? '', language, {
            sensitivity: 'accent'
          })
        ),
    [groups, language]
  )
  const options = useMemo<(GroupSummary | null)[]>(
    () => [null, ...availableParents],
    [availableParents]
  )
  const filteredOptions = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase(language)
    if (!normalizedQuery) return options
    return options.filter((option) =>
      (option?.actualName ?? tr('无（一级分组）', 'None (top-level group)', '無（第一層分組）'))
        .toLocaleLowerCase(language)
        .includes(normalizedQuery)
    )
  }, [language, options, query, tr])
  const selectedPath = value?.actualName ?? ''
  const selectedLabel =
    value?.actualName ??
    tr('无（一级分组）', 'None (top-level group)', '無（第一層分組）')

  useEffect(() => {
    if (!open) return
    const focusFrame = window.requestAnimationFrame(() => searchRef.current?.focus())
    const closeOnOutsidePointer = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        !triggerRef.current?.parentElement?.contains(event.target)
      ) {
        setOpen(false)
        setQuery('')
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => {
      window.cancelAnimationFrame(focusFrame)
      document.removeEventListener('pointerdown', closeOnOutsidePointer)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    setActiveIndex((current) =>
      filteredOptions.length === 0 ? 0 : Math.min(current, filteredOptions.length - 1)
    )
  }, [filteredOptions.length, open])

  useEffect(() => {
    if (!open || filteredOptions.length === 0) return
    listRef.current
      ?.querySelector<HTMLElement>(`[data-parent-option-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, filteredOptions.length, open])

  function openMenu(): void {
    const selectedIndex = options.findIndex(
      (option) => (option?.actualName ?? '') === selectedPath
    )
    setQuery('')
    setActiveIndex(selectedIndex >= 0 ? selectedIndex : 0)
    setOpen(true)
  }

  function closeMenu(restoreFocus = true): void {
    setOpen(false)
    setQuery('')
    if (restoreFocus) {
      window.requestAnimationFrame(() => triggerRef.current?.focus())
    }
  }

  function chooseParent(option: GroupSummary | null): void {
    onChange(option)
    closeMenu()
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (!open) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      closeMenu()
      return
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (filteredOptions.length === 0) return
      const direction = event.key === 'ArrowDown' ? 1 : -1
      setActiveIndex(
        (current) =>
          (current + direction + filteredOptions.length) % filteredOptions.length
      )
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      if (filteredOptions.length === 0) return
      setActiveIndex(event.key === 'Home' ? 0 : filteredOptions.length - 1)
      return
    }
    if (event.key === 'Enter' && filteredOptions.length > 0) {
      event.preventDefault()
      chooseParent(filteredOptions[activeIndex] ?? null)
    }
  }

  return (
    <div
      className={`group-parent-picker${open ? ' is-open' : ''}`}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={triggerRef}
        type="button"
        className="group-parent-picker__trigger"
        onClick={() => (open ? closeMenu(false) : openMenu())}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
            event.preventDefault()
            openMenu()
          }
        }}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-labelledby="group-parent-label"
      >
        <span>{selectedLabel}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="group-parent-picker__menu">
          <label className="group-parent-picker__search">
            <Search size={13} aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              data-app-search
              data-app-search-priority={40}
              aria-keyshortcuts="Control+F"
              onChange={(event) => {
                setQuery(event.target.value)
                setActiveIndex(0)
              }}
              placeholder={tr('搜索父级分组', 'Search parent groups', '搜尋父群組')}
              aria-label={tr('搜索父级分组', 'Search parent groups', '搜尋父群組')}
              autoComplete="off"
            />
          </label>
          <div
            ref={listRef}
            id={listboxId}
            className="group-parent-picker__options"
            role="listbox"
            aria-labelledby="group-parent-label"
            aria-activedescendant={
              filteredOptions.length > 0
                ? `${listboxId}-option-${activeIndex}`
                : undefined
            }
            tabIndex={-1}
          >
            {filteredOptions.map((option, index) => {
              const optionPath = option?.actualName ?? ''
              const isSelected = optionPath === selectedPath
              return (
                <button
                  type="button"
                  role="option"
                  id={`${listboxId}-option-${index}`}
                  data-parent-option-index={index}
                  className={`group-parent-picker__option${
                    index === activeIndex ? ' is-active' : ''
                  }${isSelected ? ' is-selected' : ''}`}
                  key={option?.key ?? '__top-level__'}
                  aria-selected={isSelected}
                  tabIndex={-1}
                  onPointerEnter={() => setActiveIndex(index)}
                  onClick={() => chooseParent(option)}
                >
                  <span>
                    {option?.actualName ??
                      tr(
                        '无（一级分组）',
                        'None (top-level group)',
                        '無（第一層分組）'
                      )}
                  </span>
                  {isSelected && <Check size={13} aria-hidden="true" />}
                </button>
              )
            })}
            {filteredOptions.length === 0 && (
              <p className="group-parent-picker__empty">
                {tr('没有匹配的分组', 'No matching groups', '沒有相符的群組')}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function RowHighlight({ text, query }: { text: string; query: string }): React.JSX.Element {
  const needle = query.trim().toLowerCase()
  if (!needle) return <>{text}</>
  const index = text.toLowerCase().indexOf(needle)
  if (index < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, index)}
      <mark className="row-highlight">{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  )
}

// PERF-09：账号行是列表里最热的组件，导出成 memo 组件；配合下面 useCallback 化的
// tr / formatLastUsed，翻页与勾选时未变化的行不再重新渲染。
const AccountListRow = memo(function AccountListRowInner({
  account,
  bookmark,
  checked,
  index,
  tr,
  query = '',
  visibleColumns,
  columnOrder,
  formatLastUsed,
  onToggleSelection,
  onShiftSelect,
  onEdit,
  onContextMenu,
  onKeyboardMenu,
  onMore,
  onLogin,
  onCopyOtp,
  recorded = false,
  showCompleteAction = false
}: {
  account: AccountWithSite
  bookmark: boolean
  checked: boolean
  index: number
  tr: Translate
  query?: string
  visibleColumns: Set<AccountColumnKey>
  columnOrder: AccountColumnKey[]
  formatLastUsed: (value?: string) => string
  onToggleSelection?: (shiftKey: boolean) => void
  onShiftSelect?: () => void
  onEdit: () => void
  onContextMenu: (event: React.MouseEvent<HTMLElement>) => void
  onKeyboardMenu?: (x: number, y: number) => void
  onMore: (event: React.MouseEvent<HTMLButtonElement>) => void
  onLogin: () => void
  onCopyOtp?: () => void
  recorded?: boolean
  showCompleteAction?: boolean
}): React.JSX.Element {
  const actionLabel = bookmark
    ? tr('访问', 'Visit', '造訪')
    : showCompleteAction
      ? tr('补全', 'Complete', '補全')
      : tr('登录', 'Sign in', '登入')
  const rowClickHandledRef = useRef(false)

  return (
    <article
      tabIndex={0}
      data-account-id={account.id}
      aria-label={tr(
        `账号 ${account.site.name}${account.username ? ` · ${account.username}` : ''}`,
        `Account ${account.site.name}${account.username ? ` · ${account.username}` : ''}`,
        `帳號 ${account.site.name}${account.username ? ` · ${account.username}` : ''}`
      )}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') {
          event.preventDefault()
          onEdit()
          return
        }
        if (event.key === ' ') {
          event.preventDefault()
          onToggleSelection?.(event.shiftKey)
          return
        }
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          const rect = event.currentTarget.getBoundingClientRect()
          onKeyboardMenu?.(rect.left + 24, rect.top + rect.height / 2)
          return
        }
        if (
          event.key === 'ArrowUp' ||
          event.key === 'ArrowDown' ||
          event.key === 'Home' ||
          event.key === 'End'
        ) {
          const list = event.currentTarget.parentElement
          const rows = Array.from(
            list?.querySelectorAll<HTMLElement>('.account-row') ?? []
          )
          if (rows.length < 2) return
          const current = rows.indexOf(event.currentTarget)
          const next =
            event.key === 'Home'
              ? rows[0]
              : event.key === 'End'
                ? rows[rows.length - 1]
                : rows[current + (event.key === 'ArrowDown' ? 1 : -1)]
          if (!next || next === event.currentTarget) return
          event.preventDefault()
          next.focus()
        }
      }}
      className={`account-row${checked ? ' is-selected' : ''}${
        account.site.needsReview ? ' needs-review' : ''
      }${account.needsSecret ? ' needs-secret' : ''}`}
      style={{ '--row-index': Math.min(index, 8) } as React.CSSProperties}
      title={tr(
        '双击编辑，右键查看更多操作',
        'Double-click to edit, right-click for more actions',
        '雙擊編輯，右鍵查看更多操作'
      )}
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.closest('button, input, label')) {
          return
        }
        if (rowClickHandledRef.current) {
          rowClickHandledRef.current = false
          onToggleSelection?.(false)
        }
        onEdit()
      }}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('button, input, label')
        ) {
          rowClickHandledRef.current = false
          return
        }
        if (event.detail > 1) {
          return
        }
        event.preventDefault()
        rowClickHandledRef.current = true
        onToggleSelection?.(event.shiftKey)
      }}
      onContextMenu={onContextMenu}
    >
      <SelectionCheckbox
        checked={checked}
        label={tr(
          `选择站点 ${account.site.name}`,
          `Select ${account.site.name}`,
          `選擇站點 ${account.site.name}`
        )}
        onChange={(shiftKey) => onToggleSelection?.(shiftKey)}
      />
      <div
        className="account-identity"
        data-column-key="site"
        style={{ order: accountColumnOrderStyle(columnOrder, 'site') }}
      >
        <SiteMark site={account.site} />
        <div>
          <div className="account-name-line">
            <strong title={account.site.name}>
              <RowHighlight text={account.site.name} query={query} />
            </strong>
            {account.site.needsReview && (
              <span className="account-needs-badge">
                {tr('待补全', 'Needs review', '待補全')}
              </span>
            )}
            {account.needsUsername && (
              <span className="account-needs-badge">
                {tr('缺用户名', 'No username', '缺使用者名稱')}
              </span>
            )}
            {account.needsSecret && (
              <span className="account-needs-badge is-secret">
                {tr('缺密码', 'No password', '缺密碼')}
              </span>
            )}
            {account.hasOtp && onCopyOtp && (
              <OtpLiveCode
                target={{ accountId: account.id }}
                onCopy={onCopyOtp}
                className="account-otp-badge"
                label="2FA"
                title={tr(
                  '两步验证动态码，每 30 秒刷新，点击复制',
                  'Two-factor code, refreshes every 30 seconds — click to copy',
                  '兩步驟驗證動態碼，每 30 秒刷新，點擊複製'
                )}
                ariaLabel={tr('复制两步验证动态码', 'Copy two-factor code', '複製兩步驟驗證動態碼')}
              />
            )}

          </div>
          <small className="account-site-domain" title={account.site.startUrl}>
            <span className="account-site-domain__text">
              {account.site.startUrl
                ? siteDomain(account.site.startUrl)
                : tr('尚未填写登录地址', 'No sign-in URL', '尚未填寫登入位址')}
            </span>
            {recorded && (
              <span
                className="account-needs-badge is-recorded"
                title={tr(
                  '已保存录制流程，登录时优先回放',
                  'A recorded flow is saved and replayed on sign-in',
                  '已儲存錄製流程，登入時優先回放'
                )}
              >
                <Check size={10} aria-hidden="true" />
                {tr('已录制', 'Recorded', '已錄製')}
              </span>
            )}
          </small>
        </div>
      </div>
      <div
        className={`account-username${
          visibleColumns.has('username') ? '' : ' is-column-hidden'
        }`}
        data-column-key="username"
        style={{ order: accountColumnOrderStyle(columnOrder, 'username') }}
      >
        <strong className={account.needsUsername ? 'is-placeholder' : ''}>
          {account.needsUsername ? (
            '—'
          ) : (
            <RowHighlight text={account.username} query={query} />
          )}
        </strong>
      </div>
      <div
        className={`account-group-cell${
          visibleColumns.has('group') ? '' : ' is-column-hidden'
        }`}
        data-column-key="group"
        style={{ order: accountColumnOrderStyle(columnOrder, 'group') }}
      >
        <span>{displayGroup(account, tr)}</span>
      </div>
      <time
        className={`account-updated${
          visibleColumns.has('updated') ? '' : ' is-column-hidden'
        }`}
        data-column-key="updated"
        style={{ order: accountColumnOrderStyle(columnOrder, 'updated') }}
        dateTime={account.updatedAt}
      >
        {formatLastUsed(account.updatedAt)}
      </time>
      <div
        className={`account-site-url${
          visibleColumns.has('url') ? '' : ' is-column-hidden'
        }`}
        data-column-key="url"
        style={{ order: accountColumnOrderStyle(columnOrder, 'url') }}
        title={account.site.startUrl}
      >
        {account.site.startUrl}
      </div>
      <div
        className="account-actions"
        data-column-key="actions"
        style={{ order: accountColumnOrderStyle(columnOrder, 'actions') }}
      >
        <button
          className="row-login-button"
          onClick={(event) => {
            event.stopPropagation()
            onLogin()
          }}
          aria-label={actionLabel}
          title={actionLabel}
        >
          {bookmark ? (
            <Globe2 size={15} />
          ) : showCompleteAction ? (
            <Pencil size={15} />
          ) : null}
          <span>{actionLabel}</span>
          <ArrowUpRight size={15} />
        </button>
        <button
          type="button"
          className="row-more-button"
          onClick={(event) => {
            event.stopPropagation()
            onMore(event)
          }}
          aria-label={tr('更多操作', 'More actions', '更多操作')}
          title={tr('更多操作', 'More actions', '更多操作')}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
    </article>
  )
})

/** 分页条页码：页数不多时全展示，多了就首尾 + 当前页附近，中间用省略号。 */
function accountPageItems(page: number, totalPages: number): Array<number | 'gap'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1)
  }
  const items: Array<number | 'gap'> = [1]
  const start = Math.max(2, page - 1)
  const end = Math.min(totalPages - 1, page + 1)
  if (start > 2) {
    items.push('gap')
  }
  for (let index = start; index <= end; index += 1) {
    items.push(index)
  }
  if (end < totalPages - 1) {
    items.push('gap')
  }
  items.push(totalPages)
  return items
}

const SelectionCheckbox = forwardRef<
  HTMLInputElement,
  {
    checked: boolean
    label: string
    onChange: (shiftKey: boolean) => void
    disabled?: boolean
  }
>(function SelectionCheckbox({ checked, label, onChange, disabled }, ref): React.JSX.Element {
  return (
    <label
      className={`selection-checkbox${checked ? ' is-checked' : ''}`}
      onClick={(event) => event.stopPropagation()}
    >
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) =>
          onChange(Boolean((event.nativeEvent as MouseEvent).shiftKey))
        }
        aria-label={label}
      />
      <span aria-hidden="true">
        <Check size={12} />
      </span>
    </label>
  )
})

function EmptyState({
  title,
  description,
  action,
  bookmark = false,
  eyebrow,
  icon
}: {
  title: string
  description: string
  action?: React.ReactNode
  bookmark?: boolean
  eyebrow?: string
  icon?: React.ReactNode
}): React.JSX.Element {
  const { tr } = useI18n()
  return (
    <div className="empty-state">
      <div className="empty-state__art" aria-hidden="true">
        <span />
        <span />
        <span>
          {icon ? (
            icon
          ) : bookmark ? (
            <Bookmark size={27} strokeWidth={1.6} />
          ) : (
            <KeyRound size={27} strokeWidth={1.6} />
          )}
        </span>
      </div>
      <span className="eyebrow">
        {eyebrow ??
          (bookmark
            ? tr('导入浏览器书签', 'IMPORT YOUR BROWSERS', '匯入瀏覽器書籤')
            : tr('第一份登录账号', 'YOUR FIRST LOGIN', '第一份登入帳號'))}
      </span>
      <h2>{title}</h2>
      <p>{description}</p>
      {action}
    </div>
  )
}

function DatabaseLockedState({
  tab,
  notify,
  onUnlock,
  onCreate,
  onImported
}: {
  tab: AccountTab
  notify: Notify
  onUnlock: (password: string) => Promise<void>
  onCreate: () => void
  onImported: (result: DataImportResult) => void
}): React.JSX.Element {
  const { tr } = useI18n()
  const [password, setPassword] = useState('')
  const [reveal, setReveal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openDatabaseRequest, setOpenDatabaseRequest] = useState(0)
  const [openingDatabase, setOpeningDatabase] = useState(false)
  /** 这个库开了 Windows Hello 解锁确认：输完密码还要过一次系统验证。 */
  const [helloGated, setHelloGated] = useState(false)

  useEffect(() => {
    let cancelled = false
    void window.autologin.vault
      .status()
      .then((status) => {
        if (!cancelled) setHelloGated(status.helloGates.includes(tab.id))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [tab.id])

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (busy || password.length === 0) return
    setBusy(true)
    setError('')
    try {
      await onUnlock(password)
      setPassword('')
      notify('success', tr('数据库已解锁', 'Database unlocked.', '資料庫已解鎖'))
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? reason.message
          : tr(
              '数据库密码不正确',
              'That database password is wrong.',
              '資料庫密碼不正確'
            )
      )
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="empty-state library-database-empty-state library-database-locked-state"
      aria-label={tr('数据库已锁定', 'Database locked', '資料庫已鎖定')}
    >
      <span className="library-database-locked-state__mark" aria-hidden="true">
        <img src={databaseMarkUrl} alt="" />
      </span>
      <h2>{tab.name}</h2>
      <p>
        {tr(
          '这个数据库已锁定。输入它自己的密码即可继续，其他数据库不受影响。',
          'This database is locked. Enter its own password to continue; other databases are unaffected.',
          '這個資料庫已鎖定。輸入它自己的密碼即可繼續，其他資料庫不受影響。'
        )}
      </p>
      {helloGated ? (
        <p className="library-database-locked-state__hello">
          <Fingerprint size={14} />
          <span>
            {tr(
              '输完密码还要用 Windows Hello 确认一次。',
              'After the password, Windows Hello verifies it is you.',
              '輸完密碼還要用 Windows Hello 確認一次。'
            )}
          </span>
        </p>
      ) : null}
      <form className="library-database-locked-state__form" onSubmit={(event) => void submit(event)}>
        <div className={`input-shell${error ? ' is-error' : ''}`}>
          <LockKeyhole size={16} />
          <input
            type={reveal ? 'text' : 'password'}
            value={password}
            autoComplete="current-password"
            data-autofocus
            placeholder={tr('数据库密码', 'Database password', '資料庫密碼')}
            aria-label={tr('数据库密码', 'Database password', '資料庫密碼')}
            aria-invalid={error ? true : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="button"
            className="input-text-action"
            aria-label={
              reveal
                ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                : tr('显示密码', 'Show password', '顯示密碼')
            }
            onClick={() => setReveal((value) => !value)}
          >
            {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
            <span>
              {reveal
                ? tr('隐藏', 'Hide', '隱藏')
                : tr('显示', 'Show', '顯示')}
            </span>
          </button>
        </div>
        <button
          type="submit"
          className={`button button--primary${busy ? ' is-loading' : ''}`}
          disabled={busy || password.length === 0}
          aria-busy={busy}
        >
          {busy ? (
            <LoaderCircle size={16} className="spin" />
          ) : (
            <LockKeyhole size={16} />
          )}
          {tr('解锁数据库', 'Unlock database', '解鎖資料庫')}
        </button>
      </form>
      {error ? <p className="form-error">{error}</p> : null}
      <AccountTransferControls
        tabId=""
        renderControls={false}
        openDatabaseRequest={openDatabaseRequest}
        onDatabaseBusyChange={setOpeningDatabase}
        onCreateTab={async () => onCreate()}
        onImported={onImported}
        notify={notify}
      />
    </section>
  )
}

function DatabaseWorkspaceEmptyState({
  bookmarkMode = false,
  creating,
  onCreate,
  onImported,
  onSwitchTab,
  onOpenSelection,
  notify
}: {
  bookmarkMode?: boolean
  creating: boolean
  onCreate: () => Promise<void>
  onImported: (result: DataImportResult) => void
  /** 点启动页的库卡片：已经在标签条上的直接切过去。 */
  onSwitchTab: (tabId: string) => void
  /** 外部库要密码：交给上层弹解锁框。 */
  onOpenSelection: (selection: LocalDatabaseOpenSelection) => void
  notify: Notify
}): React.JSX.Element {
  const { tr } = useI18n()
  const [openDatabaseRequest, setOpenDatabaseRequest] = useState(0)
  const [openingDatabase, setOpeningDatabase] = useState(false)
  const busy = creating || openingDatabase

  return (
    <section
      className="empty-state library-database-empty-state"
      aria-label={
        bookmarkMode
          ? tr(
              '没有打开的书签标签页',
              'No bookmark tab is open',
              '沒有開啟的書籤標籤頁'
            )
          : tr('没有打开的数据库', 'No database is open', '沒有開啟的資料庫')
      }
    >
      <h2>
        {bookmarkMode
          ? tr('还没有书签标签页', 'No bookmark tabs yet', '尚未有書籤標籤頁')
          : tr(
              '打开一个数据库开始使用',
              'Open a database to get started',
              '開啟資料庫開始使用'
            )}
      </h2>
      <p>
        {bookmarkMode
          ? tr(
              '新建一个书签标签页，或导入浏览器书签开始使用。',
              'Create a bookmark tab or import browser bookmarks to get started.',
              '建立一個書籤標籤頁，或匯入瀏覽器書籤開始使用。'
            )
          : tr(
              '所有数据库标签页都已关闭。新建本地数据库，或选择已有的 AutoLogin、KDBX 文件继续。',
              'All database tabs are closed. Create a local database or open an existing AutoLogin or KDBX file.',
              '所有資料庫分頁都已關閉。建立本機資料庫，或選擇既有的 AutoLogin、KDBX 檔案繼續。'
            )}
      </p>
      {!bookmarkMode && (
        <DatabaseShelf
          onOpenFile={() => setOpenDatabaseRequest((value) => value + 1)}
          onSwitchTab={onSwitchTab}
          onOpenSelection={onOpenSelection}
          notify={notify}
        />
      )}
      <div className="library-database-empty-state__actions">
        <button
          type="button"
          className={`button button--primary${creating ? ' is-loading' : ''}`}
          onClick={() => void onCreate()}
          // 打开本地文件时不禁用主按钮：系统文件对话框本身是模态的，
          // 禁用只会让两个空状态页的主按钮看起来不是同一种按钮。
          disabled={creating}
          aria-busy={creating}
        >
          {creating ? (
            <LoaderCircle size={16} className="spin" />
          ) : (
            <Plus size={16} />
          )}
          {creating
            ? tr('正在创建…', 'Creating…', '正在建立…')
            : bookmarkMode
              ? tr('新建书签标签页', 'New bookmark tab', '新增書籤標籤頁')
              : tr('新建数据库', 'New database', '新增資料庫')}
        </button>
        {bookmarkMode ? (
          <BookmarkImportButton
            showLabel
            buttonClassName="button button--ghost"
            onImported={onImported}
            notify={notify}
          />
        ) : (
          <button
            type="button"
            className="button button--ghost"
            onClick={() => setOpenDatabaseRequest((value) => value + 1)}
            disabled={busy}
            aria-busy={openingDatabase}
          >
            {openingDatabase ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <FolderOpen size={16} />
            )}
            {openingDatabase
              ? tr('正在打开…', 'Opening…', '正在開啟…')
              : tr('打开其他数据库', 'Open another database', '開啟其他資料庫')}
          </button>
        )}
      </div>
      {!bookmarkMode && (
        <AccountTransferControls
          tabId=""
          renderControls={false}
          openDatabaseRequest={openDatabaseRequest}
          onDatabaseBusyChange={setOpeningDatabase}
          onCreateTab={onCreate}
          onImported={onImported}
          notify={notify}
        />
      )}
    </section>
  )
}

function CompactEmptyState({
  title,
  description,
  icon,
  actions,
  className = ''
}: {
  title: string
  description: string
  icon?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={`empty-state empty-state--compact ${className}`.trim()}>
      {icon ?? <Globe2 size={26} />}
      <h2>{title}</h2>
      <p>{description}</p>
      {actions ? <div className="empty-state__actions">{actions}</div> : null}
    </div>
  )
}

function compareAccounts(left: AccountWithSite, right: AccountWithSite): number {
  const leftOrder = left.sortOrder
  const rightOrder = right.sortOrder
  if (typeof leftOrder === 'number' && typeof rightOrder === 'number') {
    return leftOrder - rightOrder
  }
  if (typeof leftOrder === 'number') return -1
  if (typeof rightOrder === 'number') return 1
  return (
    new Date(right.lastUsedAt ?? right.updatedAt).getTime() -
    new Date(left.lastUsedAt ?? left.updatedAt).getTime()
  )
}

type AccountSortKey = 'recent' | 'site' | 'group' | 'status'

function accountSearchScore(account: AccountWithSite, query: string): number {
  const fields = [
    account.site.name,
    account.username,
    account.label,
    account.site.group ?? '',
    account.site.startUrl ?? ''
  ]
  let best = Number.POSITIVE_INFINITY
  for (const field of fields) {
    const index = field.toLocaleLowerCase().indexOf(query)
    if (index >= 0) best = Math.min(best, index)
  }
  return best
}

function accountStatusRank(account: AccountWithSite): number {
  return (
    (account.site.needsReview ? 8 : 0) +
    (account.needsSecret ? 4 : 0) +
    (account.needsUsername ? 2 : 0)
  )
}

function compareAccountsBy(
  left: AccountWithSite,
  right: AccountWithSite,
  key: AccountSortKey
): number {
  if (key === 'site') {
    return (
      left.site.name.localeCompare(right.site.name, 'zh-Hans-CN') ||
      left.username.localeCompare(right.username, 'zh-Hans-CN') ||
      compareAccounts(left, right)
    )
  }
  if (key === 'group') {
    return (
      groupKeyFor(left).localeCompare(groupKeyFor(right), 'zh-Hans-CN') ||
      left.site.name.localeCompare(right.site.name, 'zh-Hans-CN')
    )
  }
  if (key === 'status') {
    return accountStatusRank(right) - accountStatusRank(left) || compareAccounts(left, right)
  }
  return compareAccounts(left, right)
}

function groupKeyFor(account: AccountWithSite): string {
  return account.site.group?.trim() || UNGROUPED_KEY
}

function statusTagLabel(tag: AccountFilterTag, tr: Translate): string {
  switch (tag) {
    case 'needs-url':
      return tr('待补全', 'Needs review', '待補全')
    case 'needs-username':
      return tr('缺用户名', 'No username', '缺使用者名稱')
    case 'needs-password':
      return tr('缺密码', 'No password', '缺密碼')
    case 'recorded':
      return tr('已录制', 'Recorded', '已錄製')
    case 'unrecorded':
      return tr('未录制', 'Not recorded', '未錄製')
    case 'otp-on':
      return tr('已启用 2FA', '2FA on', '已啟用 2FA')
    case 'otp-off':
      return tr('未启用 2FA', 'No 2FA', '未啟用 2FA')
  }
}

function displayGroup(account: AccountWithSite, tr: Translate): string {
  return account.site.group?.trim() || tr('未分组', 'Ungrouped', '未分組')
}

function trashGroupKey(account: DeletedAccountWithSite): string {
  return account.site.group?.trim() || '__ungrouped__'
}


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

function formatLastUsed(
  value: string | undefined,
  tr: Translate,
  formatDate: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string
): string {
  if (!value) return tr('尚未使用', 'Not used yet', '尚未使用')
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return tr('时间未知', 'Unknown time', '時間未知')
  const now = new Date()
  if (date.toDateString() === now.toDateString()) {
    return tr(
      `今天 ${formatDate(date, { hour: '2-digit', minute: '2-digit' })}`,
      `Today ${formatDate(date, { hour: '2-digit', minute: '2-digit' })}`,
      `今天 ${formatDate(date, { hour: '2-digit', minute: '2-digit' })}`
    )
  }
  return formatDate(date, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  })
}
