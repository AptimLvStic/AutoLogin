import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlignJustify,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleDashed,
  Crosshair,
  Download,
  Eraser,
  LayoutPanelLeft,
  LoaderCircle,
  RotateCcw,
  Search,
  UserRound,
  X
} from 'lucide-react'
import type { AccountLoginStatus } from '@shared/types'
// 与统计页共用同一套 CSV 生成（内部走 src/shared/csv.ts 的防公式注入转义）。
import { buildCsv } from '../insights-csv'

type ProductTranslate = (
  zhCN: string,
  en: string,
  zhTW: string,
  variables?: Record<string, string | number>
) => string

interface LoginStatusRailProps {
  open: boolean
  drawerMode: boolean
  statuses: AccountLoginStatus[]
  batchActive: boolean
  tr: ProductTranslate
  locale: string
  onOpenChange: (open: boolean) => void
  onRetry: (accountId: string) => Promise<void>
  onClearManualHold: (accountId: string) => Promise<void>
  /** 移除单条登录状态记录（不发起登录）。 */
  onDismissStatus?: (accountId: string) => Promise<void>
  /** 清理所有已结束的登录状态记录（保留进行中）。 */
  onDismissFinished?: () => Promise<void>
  onLocate?: (accountId: string) => void
}

type RailBucket = 'manual' | 'failed' | 'running' | 'queued' | 'ok' | 'idle'
type RailDensity = 'compact' | 'normal' | 'comfy'
type RailFilter = 'all' | Exclude<RailBucket, 'idle'>

const OPEN_STORAGE_KEY = 'autologin.login-status-rail.open'
const DENSITY_STORAGE_KEY = 'autologin.login-status-rail.density'

/** 已结束记录超过这个数量就收成一行，避免长列表把进行中的记录挤出视野。 */
const FINISHED_COLLAPSE_THRESHOLD = 6
const DENSITIES: RailDensity[] = ['compact', 'normal', 'comfy']

export interface LoginStatusToolbarButtonProps {
  open: boolean
  pending: number
  label: string
  title: string
  onToggle: () => void
}

/**
 * 工具条入口：放在账号列表「+」左侧，仅 accounts 视图渲染。
 * 拆成独立组件便于在单测里验证角标、aria 与来源计数，而不必挂载整页 LibraryScreen。
 */
export function LoginStatusToolbarButton({
  open,
  pending,
  label,
  title,
  onToggle
}: LoginStatusToolbarButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={`library-header__status${open ? ' is-expanded' : ''}`}
      onClick={onToggle}
      aria-expanded={open}
      aria-controls="login-status-rail"
      aria-keyshortcuts="Control+J"
      aria-label={label}
      title={title}
    >
      <LayoutPanelLeft size={15} aria-hidden="true" />
      <span className="library-header__status-label">{label}</span>
      {pending > 0 ? (
        <span className="library-header__status-badge">{pending > 99 ? '99+' : pending}</span>
      ) : null}
    </button>
  )
}
const CHIP_ORDER: Array<Exclude<RailBucket, 'idle'>> = [
  'manual',
  'failed',
  'running',
  'queued',
  'ok'
]
const BAR_ORDER: Array<Exclude<RailBucket, 'idle'>> = [
  'ok',
  'running',
  'queued',
  'manual',
  'failed'
]
const BUCKET_ORDER: RailBucket[] = [
  'manual',
  'failed',
  'running',
  'queued',
  'ok',
  'idle'
]

const BUCKET_LABEL: Record<RailBucket, [string, string, string]> = {
  manual: ['需人工', 'Needs you', '需人工'],
  failed: ['失败', 'Failed', '失敗'],
  running: ['进行中', 'Running', '進行中'],
  queued: ['排队', 'Queued', '排隊'],
  ok: ['已登录', 'Signed in', '已登入'],
  idle: ['未登录', 'Not signed in', '未登入']
}

const DENSITY_LABEL: Record<RailDensity, [string, string, string]> = {
  compact: ['紧凑', 'Compact', '緊湊'],
  normal: ['标准', 'Standard', '標準'],
  comfy: ['宽松', 'Roomy', '寬鬆']
}

const BUCKET_ICON: Record<
  RailBucket,
  typeof CheckCircle2
> = {
  manual: UserRound,
  failed: AlertTriangle,
  running: LoaderCircle,
  queued: CircleDashed,
  ok: CheckCircle2,
  idle: CircleDashed
}

const RUNNING_STATES = new Set(['queued', 'opening', 'filling', 'submitting'])

function bucketOf(status: AccountLoginStatus): RailBucket {
  if (status.state === 'authenticated') return 'ok'
  if (status.manualHold || status.state === 'needs_action') return 'manual'
  if (status.state === 'failed') return 'failed'
  if (status.state === 'queued') return 'queued'
  if (RUNNING_STATES.has(status.state)) return 'running'
  return 'idle'
}

function readStoredValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStoredValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // 隐私模式或存储被禁用时静默降级：只影响记忆，不影响面板本身。
  }
}

function readStoredDensity(): RailDensity {
  const stored = readStoredValue(DENSITY_STORAGE_KEY)
  return DENSITIES.includes(stored as RailDensity) ? (stored as RailDensity) : 'normal'
}

function railTime(locale: string, value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  try {
    return new Intl.DateTimeFormat(locale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(date)
  } catch {
    return '—'
  }
}

/** 账号页右侧的登录状态面板 v3：工具条入口、并排停靠、搜索/筛选/分页/密度/导出。 */
export function LoginStatusRail({
  open,
  drawerMode,
  statuses,
  batchActive,
  tr,
  locale,
  onOpenChange,
  onRetry,
  onClearManualHold,
  onDismissStatus,
  onDismissFinished,
  onLocate
}: LoginStatusRailProps): React.JSX.Element | null {
  const [density, setDensity] = useState<RailDensity>(readStoredDensity)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [filter, setFilter] = useState<RailFilter>('all')
  const [finishedOpen, setFinishedOpen] = useState(false)
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set())
  const [flashId, setFlashId] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [clearingFinished, setClearingFinished] = useState(false)
  const [dismissingId, setDismissingId] = useState<string | null>(null)
  const flashTimerRef = useRef<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  useEffect(() => {
    writeStoredValue(DENSITY_STORAGE_KEY, density)
  }, [density])

  useEffect(() => {
    writeStoredValue(OPEN_STORAGE_KEY, open ? '1' : '0')
  }, [open])

  // 搜索防抖 120ms：输入框即时回显，过滤在停顿后执行。
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 120)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus({ preventScroll: true })
    }, 250)
    return () => window.clearTimeout(timer)
  }, [open])

  const rows = useMemo(() => {
    if (!open) return []
    return statuses.map((status) => ({ ...status, bucket: bucketOf(status) }))
  }, [open, statuses])

  const counts = useMemo(() => {
    const result: Record<RailBucket, number> = {
      manual: 0,
      failed: 0,
      running: 0,
      queued: 0,
      ok: 0,
      idle: 0
    }
    for (const row of rows) result[row.bucket] += 1
    return result
  }, [rows])

  const total = rows.length
  const pending = counts.manual + counts.failed

  const filteredRows = useMemo(() => {
    const needle = debouncedQuery.trim().toLocaleLowerCase()
    const filtered = rows.filter((row) => {
      if (filter !== 'all' && row.bucket !== filter) return false
      if (!needle) return true
      const haystack = [row.siteName, row.accountLabel, row.groupName, row.message]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
      return haystack.includes(needle)
    })
    return filtered.sort((left, right) => {
      const bucketDelta =
        BUCKET_ORDER.indexOf(left.bucket) - BUCKET_ORDER.indexOf(right.bucket)
      if (bucketDelta !== 0) return bucketDelta
      return (left.accountLabel || left.siteName).localeCompare(
        right.accountLabel || right.siteName,
        locale
      )
    })
  }, [rows, debouncedQuery, filter, locale])

  const finishedRows = useMemo(
    () => filteredRows.filter((row) => row.bucket !== 'running' && row.bucket !== 'queued'),
    [filteredRows]
  )
  const activeRows = useMemo(
    () => filteredRows.filter((row) => row.bucket === 'running' || row.bucket === 'queued'),
    [filteredRows]
  )

  // 已结束的记录超过阈值时收成一行；搜索/筛选时始终展开，避免结果被折叠藏起来。
  const finishedCollapsed =
    finishedRows.length > FINISHED_COLLAPSE_THRESHOLD &&
    filter === 'all' &&
    !debouncedQuery.trim()
  const showFinishedRows = finishedCollapsed ? (finishedOpen ? finishedRows : []) : finishedRows

  const lastUpdated = useMemo(() => {
    let latest = 0
    for (const status of statuses) {
      const time = new Date(status.updatedAt).getTime()
      if (!Number.isNaN(time) && time > latest) latest = time
    }
    return latest > 0 ? new Date(latest).toISOString() : ''
  }, [statuses])

  const resetView = useCallback(() => {
    setQuery('')
    setDebouncedQuery('')
    setFilter('all')
  }, [])

  const retryOne = useCallback(
    async (status: AccountLoginStatus): Promise<void> => {
      if (busyIds.has(status.accountId)) return
      setBusyIds((current) => new Set(current).add(status.accountId))
      try {
        if (status.manualHold) await onClearManualHold(status.accountId)
        await onRetry(status.accountId)
      } finally {
        setBusyIds((current) => {
          const next = new Set(current)
          next.delete(status.accountId)
          return next
        })
      }
    },
    [busyIds, onClearManualHold, onRetry]
  )

  const retryPending = useCallback(async (): Promise<void> => {
    if (bulkBusy || batchActive || pending === 0) return
    setBulkBusy(true)
    try {
      const pendingRows = rows.filter(
        (row) => row.bucket === 'manual' || row.bucket === 'failed'
      )
      for (const row of pendingRows) {
        if (row.manualHold) await onClearManualHold(row.accountId)
        await onRetry(row.accountId)
      }
    } finally {
      setBulkBusy(false)
    }
  }, [batchActive, bulkBusy, onClearManualHold, onRetry, pending, rows])

  const clearManualHold = useCallback(
    async (accountId: string): Promise<void> => {
      setBusyIds((current) => new Set(current).add(accountId))
      try {
        await onClearManualHold(accountId)
      } finally {
        setBusyIds((current) => {
          const next = new Set(current)
          next.delete(accountId)
          return next
        })
      }
    },
    [onClearManualHold]
  )

  const exportCsv = useCallback(async (): Promise<void> => {
    if (exportBusy || filteredRows.length === 0) return
    setExportBusy(true)
    try {
      const header = [
        tr('站点', 'Site', '站點'),
        tr('账号', 'Account', '帳號'),
        tr('分组', 'Group', '分組'),
        tr('状态', 'Status', '狀態'),
        tr('说明', 'Details', '說明'),
        tr('连续失败', 'Failures in a row', '連續失敗'),
        tr('最近更新', 'Last updated', '最近更新')
      ]
      const rowsToWrite = filteredRows.map((row) => [
        row.siteName,
        row.accountLabel,
        row.groupName,
        tr(...BUCKET_LABEL[row.bucket]),
        row.message,
        String(row.consecutiveFailures),
        row.updatedAt
      ])
      const content = buildCsv(header, rowsToWrite)
      const stamp = new Date().toISOString().slice(0, 10)
      const fileName = `${tr('AutoLogin-登录状态', 'AutoLogin-login-status', 'AutoLogin-登入狀態')}-${stamp}.csv`
      const saveText = window.autologin?.data?.saveText
      if (saveText) {
        await saveText({ content, fileName, extension: 'csv' })
      } else {
        const blob = new Blob([content], { type: 'text/csv;charset=utf-8' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = fileName
        anchor.click()
        window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      }
    } finally {
      setExportBusy(false)
    }
  }, [exportBusy, filteredRows, tr])

  const locateRunning = useCallback(() => {
    const target = filteredRows.find((row) => row.bucket === 'running')
    if (!target) return
    onLocate?.(target.accountId)
    setFlashId(target.accountId)
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null
      setFlashId(null)
    }, 1400)
    window.requestAnimationFrame(() => {
      const element = listRef.current?.querySelector<HTMLElement>(
        `[data-account-id="${target.accountId}"]`
      )
      element?.scrollIntoView({ block: 'nearest' })
    })
  }, [filteredRows, onLocate])

  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    },
    []
  )

  const cycleDensity = useCallback(() => {
    setDensity((current) => {
      const index = DENSITIES.indexOf(current)
      return DENSITIES[(index + 1) % DENSITIES.length] ?? 'normal'
    })
  }, [])

  const renderRetryButton = (
    row: (typeof rows)[number]
  ): React.JSX.Element => {
    const busy = busyIds.has(row.accountId)
    return (
      <button
        type="button"
        className="login-status-rail__retry"
        disabled={busy || batchActive}
        onClick={(event) => {
          event.stopPropagation()
          void retryOne(row)
        }}
        title={tr('重新自动登录', 'Retry automatic login', '重新自動登入')}
        aria-label={tr('重新自动登录', 'Retry automatic login', '重新自動登入')}
      >
        {busy ? (
          <LoaderCircle size={12} className="login-status-rail__spinner" aria-hidden="true" />
        ) : (
          <RotateCcw size={12} aria-hidden="true" />
        )}
      </button>
    )
  }

  const renderHandledButton = (
    row: (typeof rows)[number]
  ): React.JSX.Element | null => {
    if (!row.manualHold) return null
    return (
      <button
        type="button"
        className="login-status-rail__handled"
        disabled={busyIds.has(row.accountId)}
        onClick={(event) => {
          event.stopPropagation()
          void clearManualHold(row.accountId)
        }}
        title={tr(
          '我已手动处理，恢复自动登录',
          'I handled it manually, restore automatic login',
          '我已手動處理，恢復自動登入'
        )}
      >
        {tr('已处理', 'Handled', '已處理')}
      </button>
    )
  }

  /** 已结束的记录数量：头部「清理」按钮可用状态与提示都基于它。 */
  const dismissableCount = counts.ok + counts.failed + counts.manual + counts.idle

  const handleDismissFinished = useCallback(async () => {
    if (!onDismissFinished || clearingFinished) return
    setClearingFinished(true)
    try {
      await onDismissFinished()
    } finally {
      setClearingFinished(false)
    }
  }, [clearingFinished, onDismissFinished])

  const dismissOne = useCallback(
    async (accountId: string) => {
      if (!onDismissStatus || dismissingId === accountId) return
      setDismissingId(accountId)
      try {
        await onDismissStatus(accountId)
      } finally {
        setDismissingId(null)
      }
    },
    [dismissingId, onDismissStatus]
  )

  const canDismissRow = (bucket: RailBucket): boolean =>
    Boolean(onDismissStatus) &&
    (bucket === 'ok' || bucket === 'failed' || bucket === 'manual' || bucket === 'idle')

  const renderDismissButton = (
    row: (typeof rows)[number]
  ): React.JSX.Element | null => {
    if (!canDismissRow(row.bucket)) return null
    const busy = dismissingId === row.accountId
    return (
      <button
        type="button"
        className="login-status-rail__dismiss"
        disabled={busy}
        onClick={(event) => {
          event.stopPropagation()
          void dismissOne(row.accountId)
        }}
        title={tr(
          '移除这条登录状态记录（不影响账号本身）',
          'Remove this login status record (the account itself is untouched)',
          '移除這條登入狀態記錄（不影響帳號本身）'
        )}
        aria-label={tr(
          '移除这条登录状态记录',
          'Remove this login status record',
          '移除這條登入狀態記錄'
        )}
      >
        {busy ? (
          <LoaderCircle size={11} className="login-status-rail__spinner" aria-hidden="true" />
        ) : (
          <X size={11} aria-hidden="true" />
        )}
      </button>
    )
  }

  const renderRow = (row: (typeof rows)[number]): React.JSX.Element => {
    const label = tr(...BUCKET_LABEL[row.bucket])
    const site = row.siteName || tr('未命名站点', 'Unnamed site', '未命名站點')
    const account = row.accountLabel || tr('未命名账号', 'Unnamed account', '未命名帳號')
    const accountText = tr(`账号：${account}`, `Account: ${account}`, `帳號：${account}`)
    const meta = [accountText, row.groupName].filter(Boolean).join(' · ')
    const time = railTime(locale, row.updatedAt)
    const Icon = BUCKET_ICON[row.bucket]
    const flash = flashId === row.accountId ? ' is-flash' : ''
    const fallbackReason =
      row.bucket === 'ok'
        ? tr('会话已保存，可直接复用', 'Session saved and reusable', '工作階段已儲存，可直接重用')
        : row.bucket === 'running'
          ? tr('正在执行登录流程', 'Login flow in progress', '正在執行登入流程')
          : row.bucket === 'queued'
            ? tr('等待开始', 'Waiting to start', '等待開始')
            : row.bucket === 'idle'
              ? tr('尚未登录', 'Not signed in yet', '尚未登入')
              : row.bucket === 'manual'
                ? tr(
                    '连续 3 次失败，已转人工处理',
                    '3 failures in a row, handed to you',
                    '連續 3 次失敗，已轉人工處理'
                  )
                : tr(
                    `未记录失败原因（连续失败 ${Math.max(row.consecutiveFailures, 1)} 次）`,
                    `No failure reason recorded (${Math.max(row.consecutiveFailures, 1)} in a row)`,
                    `未記錄失敗原因（連續失敗 ${Math.max(row.consecutiveFailures, 1)} 次）`
                  )
    const reasonText = row.message || fallbackReason
    const reason =
      row.bucket === 'failed' || row.bucket === 'manual'
        ? tr(`原因：${reasonText}`, `Reason: ${reasonText}`, `原因：${reasonText}`)
        : reasonText

    if (density === 'compact') {
      return (
        <li
          key={row.accountId}
          className={`login-status-rail__row login-status-rail__row--compact is-${row.bucket}${flash}`}
          data-state={row.bucket}
          data-account-id={row.accountId}
        >
          <span
            className={`login-status-rail__row-icon is-${row.bucket}`}
            aria-hidden="true"
          >
            <Icon size={12} className={row.bucket === 'running' ? 'login-status-rail__spinner' : undefined} />
          </span>
          <div className="login-status-rail__row-body login-status-rail__row-body--compact">
            <span className="login-status-rail__row-site" title={site}>
              {site}
            </span>
            <span className="login-status-rail__row-meta" title={meta}>
              {meta}
            </span>
          </div>
          <span className={`login-status-rail__pill is-${row.bucket}`}>{label}</span>
          <time className="login-status-rail__time" dateTime={row.updatedAt}>
            {time}
          </time>
          {row.bucket === 'manual' || row.bucket === 'failed'
            ? renderRetryButton(row)
            : null}
          {renderDismissButton(row)}
        </li>
      )
    }

    const hasStreak = row.consecutiveFailures > 0 && row.bucket !== 'ok'

    return (
      <li
        key={row.accountId}
        className={`login-status-rail__row login-status-rail__row--${density} is-${row.bucket}${flash}`}
        data-state={row.bucket}
        data-account-id={row.accountId}
      >
        <span className={`login-status-rail__avatar is-${row.bucket}`} aria-hidden="true">
          {(site || account).trim().slice(0, 1).toLocaleUpperCase(locale)}
        </span>
        <div className="login-status-rail__row-body">
          <div className="login-status-rail__row-line">
            <span className="login-status-rail__row-site" title={site}>
              {site}
            </span>
            <span className={`login-status-rail__pill is-${row.bucket}`}>{label}</span>
          </div>
          <span className="login-status-rail__row-meta" title={meta}>
            {meta || '—'}
          </span>
          {density === 'comfy' || row.bucket === 'manual' || row.bucket === 'failed' ? (
            <span className="login-status-rail__reason" title={reason}>
              {reason}
            </span>
          ) : null}
          {density === 'comfy' &&
          (hasStreak ||
            row.bucket === 'manual' ||
            row.bucket === 'failed' ||
            canDismissRow(row.bucket)) ? (
            <span className="login-status-rail__row-footer">
              {hasStreak ? (
                <span className="login-status-rail__streak">
                  {tr(
                    `连续失败 ${row.consecutiveFailures}/3，再失败 ${Math.max(
                      0,
                      3 - row.consecutiveFailures
                    )} 次转人工`,
                    `${row.consecutiveFailures}/3 failures in a row, ${Math.max(
                      0,
                      3 - row.consecutiveFailures
                    )} more before handing to you`,
                    `連續失敗 ${row.consecutiveFailures}/3，再失敗 ${Math.max(
                      0,
                      3 - row.consecutiveFailures
                    )} 次轉人工`
                  )}
                </span>
              ) : (
                <span aria-hidden="true" />
              )}
              <span className="login-status-rail__row-actions">
                {row.bucket === 'manual' || row.bucket === 'failed' ? (
                  <>
                    {renderRetryButton(row)}
                    {renderHandledButton(row)}
                  </>
                ) : null}
                {renderDismissButton(row)}
              </span>
            </span>
          ) : null}
        </div>
        <div className="login-status-rail__row-side">
          <time className="login-status-rail__time" dateTime={row.updatedAt}>
            {time}
          </time>
          {density !== 'comfy' &&
          (row.bucket === 'manual' ||
            row.bucket === 'failed' ||
            canDismissRow(row.bucket)) ? (
            <span className="login-status-rail__row-actions">
              {row.bucket === 'manual' || row.bucket === 'failed' ? (
                <>
                  {renderRetryButton(row)}
                  {renderHandledButton(row)}
                </>
              ) : null}
              {renderDismissButton(row)}
            </span>
          ) : null}
        </div>
      </li>
    )
  }

  const emptyState =
    total === 0 ? (
      <div className="login-status-rail__empty">
        <CircleDashed size={22} aria-hidden="true" />
        <p>
          {tr(
            '还没有登录记录。选择账号批量登录后，这里会实时显示每个账号的状态。',
            'No login records yet. Run a batch login and every account status shows up here live.',
            '尚無登入記錄。選擇帳號批次登入後，這裡會即時顯示每個帳號的狀態。'
          )}
        </p>
      </div>
    ) : (
      <div className="login-status-rail__empty">
        <Search size={22} aria-hidden="true" />
        <p>
          {debouncedQuery.trim()
            ? tr(
                `没有包含「${debouncedQuery.trim()}」的记录，换个关键词试试。`,
                `No record matches “${debouncedQuery.trim()}”. Try another keyword.`,
                `沒有包含「${debouncedQuery.trim()}」的記錄，換個關鍵字試試。`
              )
            : tr(
                '当前筛选下没有记录，切回「全部」看看。',
                'No records under this filter. Switch back to All.',
                '目前篩選下沒有記錄，切回「全部」看看。'
              )}
        </p>
        <button
          type="button"
          className="login-status-rail__handled"
          onClick={resetView}
        >
          {tr('清除搜索与筛选', 'Clear search and filters', '清除搜尋與篩選')}
        </button>
      </div>
    )

  const shellClass = `login-status-rail-shell${open ? ' is-open' : ''}`

  const content = (
    <>
      {open && drawerMode ? (
        <div
          className="login-status-rail__scrim"
          aria-hidden="true"
          onClick={() => onOpenChange(false)}
        />
      ) : null}
      <aside
        id="login-status-rail"
        className={`login-status-rail${batchActive ? ' is-running' : ''}${
          drawerMode ? ' is-drawer' : ''
        }`}
        aria-label={tr('登录状态', 'Login status', '登入狀態')}
        aria-hidden={!open}
        inert={!open}
      >
        {open ? (
          <>
            <header className="login-status-rail__head">
              <div className="login-status-rail__head-row">
                <h2>{tr('登录状态', 'Login status', '登入狀態')}</h2>
                <div className="login-status-rail__head-tools">
                  <button
                    type="button"
                    className="login-status-rail__icon-button"
                    onClick={() => void handleDismissFinished()}
                    disabled={
                      !onDismissFinished || dismissableCount === 0 || clearingFinished
                    }
                    title={
                      onDismissFinished
                        ? tr(
                            '清理已结束的记录（保留排队与进行中）',
                            'Clear finished records (queued and running are kept)',
                            '清理已結束的記錄（保留排隊與進行中）'
                          )
                        : tr('清理已结束的记录', 'Clear finished records', '清理已結束的記錄')
                    }
                    aria-label={tr(
                      '清理已结束的记录',
                      'Clear finished records',
                      '清理已結束的記錄'
                    )}
                  >
                    {clearingFinished ? (
                      <LoaderCircle
                        size={14}
                        className="login-status-rail__spinner"
                        aria-hidden="true"
                      />
                    ) : (
                      <Eraser size={14} aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    className="login-status-rail__icon-button"
                    onClick={cycleDensity}
                    title={`${tr('行密度', 'Row density', '列密度')}：${tr(
                      ...DENSITY_LABEL[density]
                    )}`}
                    aria-label={`${tr('行密度', 'Row density', '列密度')}：${tr(
                      ...DENSITY_LABEL[density]
                    )}`}
                  >
                    <AlignJustify size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="login-status-rail__icon-button"
                    onClick={locateRunning}
                    disabled={counts.running === 0}
                    title={tr('定位进行中', 'Jump to running', '定位進行中')}
                    aria-label={tr('定位进行中', 'Jump to running', '定位進行中')}
                  >
                    <Crosshair size={14} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="login-status-rail__icon-button"
                    onClick={() => onOpenChange(false)}
                    title={tr('收起登录状态', 'Collapse login status', '收起登入狀態')}
                    aria-label={tr('收起登录状态', 'Collapse login status', '收起登入狀態')}
                  >
                    <ChevronRight size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>
              <p className="login-status-rail__kpi">
                <b className={pending > 0 ? 'is-attention' : undefined}>{pending}</b>
                <span>{tr('项待处理', 'to handle', '項待處理')}</span>
                <i aria-hidden="true">·</i>
                <span>
                  {tr('共', 'of', '共')} {total}
                </span>
                <i aria-hidden="true">·</i>
                <strong>{counts.running}</strong>
                <span>{tr('进行中', 'running', '進行中')}</span>
                <span className="login-status-rail__stamp">
                  {lastUpdated
                    ? `${tr('最近', 'Updated', '最近')} ${railTime(locale, lastUpdated)}`
                    : tr('暂无更新', 'No update yet', '暫無更新')}
                </span>
              </p>
              <div
                className="login-status-rail__bar"
                role="img"
                aria-label={tr('状态占比', 'Status breakdown', '狀態佔比')}
              >
                {BAR_ORDER.filter((bucket) => counts[bucket] > 0).map((bucket) => (
                  <span
                    key={bucket}
                    className={`login-status-rail__bar-seg is-${bucket}`}
                    style={{ flexGrow: counts[bucket] }}
                    title={`${tr(...BUCKET_LABEL[bucket])} ${counts[bucket]}`}
                  />
                ))}
              </div>
            </header>

            <div className="login-status-rail__search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tr(
                  '搜站点 / 账号 / 分组 / 原因',
                  'Search site / account / group / reason',
                  '搜站點 / 帳號 / 分組 / 原因'
                )}
                aria-label={tr(
                  '搜索登录记录',
                  'Search login records',
                  '搜尋登入記錄'
                )}
                autoComplete="off"
              />
              {query ? (
                <button
                  type="button"
                  className="login-status-rail__search-clear"
                  onClick={() => setQuery('')}
                  aria-label={tr('清空搜索', 'Clear search', '清除搜尋')}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="login-status-rail__chips" role="group" aria-label={tr('状态筛选', 'Status filters', '狀態篩選')}>
              <button
                type="button"
                className={`login-status-rail__chip${filter === 'all' ? ' is-active' : ''}`}
                aria-pressed={filter === 'all'}
                onClick={() => setFilter('all')}
              >
                {tr('全部', 'All', '全部')}
                <span className="n">{total}</span>
              </button>
              {CHIP_ORDER.filter((bucket) => counts[bucket] > 0).map((bucket) => (
                <button
                  key={bucket}
                  type="button"
                  className={`login-status-rail__chip${filter === bucket ? ' is-active' : ''}`}
                  aria-pressed={filter === bucket}
                  onClick={() => setFilter(bucket)}
                >
                  <i className={`dot is-${bucket}`} aria-hidden="true" />
                  {tr(...BUCKET_LABEL[bucket])}
                  <span className="n">{counts[bucket]}</span>
                </button>
              ))}
            </div>

            {filteredRows.length === 0 ? (
              emptyState
            ) : (
              <ul
                ref={listRef}
                className={`login-status-rail__list login-status-rail__list--${density}`}
              >
                {activeRows.map(renderRow)}
                {finishedCollapsed ? (
                  <li className="login-status-rail__group">
                    <button
                      type="button"
                      className="login-status-rail__group-toggle"
                      aria-expanded={finishedOpen}
                      onClick={() => setFinishedOpen((current) => !current)}
                    >
                      <ChevronDown
                        size={13}
                        className={`login-status-rail__group-chevron${finishedOpen ? ' is-open' : ''}`}
                        aria-hidden="true"
                      />
                      <span className="login-status-rail__group-title">
                        {tr(
                          `已结束 ${finishedRows.length} 条`,
                          `${finishedRows.length} finished`,
                          `已結束 ${finishedRows.length} 條`
                        )}
                      </span>
                      <span className="login-status-rail__group-summary">
                        {[
                          counts.ok > 0
                            ? tr(`已登录 ${counts.ok}`, `${counts.ok} signed in`, `已登入 ${counts.ok}`)
                            : '',
                          counts.failed > 0
                            ? tr(`失败 ${counts.failed}`, `${counts.failed} failed`, `失敗 ${counts.failed}`)
                            : '',
                          counts.manual > 0
                            ? tr(
                                `需人工 ${counts.manual}`,
                                `${counts.manual} need you`,
                                `需人工 ${counts.manual}`
                              )
                            : ''
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                      <span className="login-status-rail__group-action">
                        {finishedOpen
                          ? tr('收起', 'Collapse', '收起')
                          : tr('展开', 'Expand', '展開')}
                      </span>
                    </button>
                  </li>
                ) : null}
                {showFinishedRows.map(renderRow)}
              </ul>
            )}

            <footer className="login-status-rail__footer">
              <div className="login-status-rail__footer-actions">
                <button
                  type="button"
                  className="login-status-rail__retry-all"
                  disabled={pending === 0 || batchActive || bulkBusy}
                  onClick={() => void retryPending()}
                >
                  {bulkBusy ? (
                    <LoaderCircle size={13} className="login-status-rail__spinner" aria-hidden="true" />
                  ) : (
                    <RotateCcw size={13} aria-hidden="true" />
                  )}
                  {pending > 0
                    ? tr(
                        `重试未完成（${pending}）`,
                        `Retry unfinished (${pending})`,
                        `重試未完成（${pending}）`
                      )
                    : tr('暂无待重试', 'Nothing to retry', '暫無待重試')}
                </button>
                <button
                  type="button"
                  className="login-status-rail__export"
                  onClick={() => void exportCsv()}
                  disabled={filteredRows.length === 0 || exportBusy}
                  title={tr('导出结果', 'Export results', '匯出結果')}
                  aria-label={tr('导出结果', 'Export results', '匯出結果')}
                >
                  {exportBusy ? (
                    <LoaderCircle size={13} className="login-status-rail__spinner" aria-hidden="true" />
                  ) : (
                    <Download size={13} aria-hidden="true" />
                  )}
                  {tr('导出', 'Export', '匯出')}
                </button>
              </div>
            </footer>
          </>
        ) : null}
      </aside>
    </>
  )

  // 抽屉降级必须挂到 body：账号标签栏（z-index 30）与内容区在同一个层叠上下文里，
  // 留在内容区内的 fixed 面板无论 z-index 多大都会被整块盖住。portal 后 120 仍低于
  // 账号抽屉（140）与窗口标题栏（900），保证「定位」打开账号详情时详情在最上层。
  // 抽屉是覆盖层，收起时直接不渲染，避免留下一个 inert 但仍可见的面板。
  if (drawerMode) return open ? createPortal(content, document.body) : null

  return <div className={shellClass}>{content}</div>
}
