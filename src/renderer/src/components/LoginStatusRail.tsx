import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  AlignJustify,
  AlertTriangle,
  Ban,
  CheckCircle2,
  ChevronDown,
  CircleDashed,
  Crosshair,
  Download,
  Eraser,
  LayoutPanelLeft,
  RotateCcw,
  Search,
  Square,
  UserRound,
  X
} from 'lucide-react'
import type { AccountLoginStatus, LoginBatchState } from '@shared/types'
import {
  buildLoginStatusView,
  type LoginStatusBucket,
  type LoginStatusViewRow
} from '@shared/login-status-view'
// 与统计页共用同一套 CSV 生成（内部走 src/shared/csv.ts 的防公式注入转义）。
import { buildCsv } from '../insights-csv'
import { LoadingSpinner } from './LoadingSpinner'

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
  batchState?: LoginBatchState | null
  failureThreshold?: number
  tr: ProductTranslate
  locale: string
  onOpenChange: (open: boolean) => void
  onRetry: (accountId: string) => Promise<void>
  onRetryMany?: (accountIds: string[]) => Promise<void>
  onCancelBatch?: () => Promise<void>
  onClearManualHold: (accountId: string) => Promise<void>
  /** 移除单条登录状态记录（不发起登录）。 */
  onDismissStatus?: (accountId: string) => Promise<void>
  /** 清理所有已结束的登录状态记录（保留进行中）。 */
  onDismissFinished?: () => Promise<void>
  onLocate?: (accountId: string) => void
  dockSide?: 'left' | 'right'
  onToggleDockSide?: () => void
}

type RailDensity = 'compact' | 'normal' | 'comfy'
type RailFilter = 'all' | LoginStatusBucket

const OPEN_STORAGE_KEY = 'autologin.login-status-rail.open'
const DENSITY_STORAGE_KEY = 'autologin.login-status-rail.density'

/** 已结束记录超过这个数量就收成一行，避免长列表把当前任务和待处理项挤出视野。 */
const FINISHED_COLLAPSE_THRESHOLD = 6
const DENSITIES: RailDensity[] = ['compact', 'normal', 'comfy']

export interface LoginStatusToolbarButtonProps {
  open: boolean
  pending: number
  label: string
  title: string
  onToggle: () => void
  external?: boolean
}

/**
 * 标题栏入口：全页面常驻，显示与面板完全一致的“需处理”数量。
 */
export function LoginStatusToolbarButton({
  open,
  pending,
  label,
  title,
  onToggle,
  external = false
}: LoginStatusToolbarButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={`library-header__status${open ? ' is-expanded' : ''}`}
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={external ? undefined : 'login-status-rail'}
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

const CHIP_ORDER: LoginStatusBucket[] = [
  'running',
  'queued',
  'manual',
  'failed',
  'canceled',
  'ok',
  'idle'
]
const BAR_ORDER: LoginStatusBucket[] = [
  'ok',
  'running',
  'queued',
  'manual',
  'failed',
  'canceled',
  'idle'
]

const BUCKET_LABEL: Record<LoginStatusBucket, [string, string, string]> = {
  manual: ['需人工', 'Needs you', '需人工'],
  failed: ['失败', 'Failed', '失敗'],
  running: ['进行中', 'Running', '進行中'],
  queued: ['排队', 'Queued', '排隊'],
  canceled: ['已取消', 'Canceled', '已取消'],
  ok: ['已登录', 'Signed in', '已登入'],
  idle: ['未登录', 'Not signed in', '未登入']
}

const DENSITY_LABEL: Record<RailDensity, [string, string, string]> = {
  compact: ['紧凑', 'Compact', '緊湊'],
  normal: ['标准', 'Standard', '標準'],
  comfy: ['宽松', 'Roomy', '寬鬆']
}

const BUCKET_ICON: Record<LoginStatusBucket, typeof CheckCircle2> = {
  manual: UserRound,
  failed: AlertTriangle,
  running: CircleDashed,
  queued: CircleDashed,
  canceled: Ban,
  ok: CheckCircle2,
  idle: CircleDashed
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

function railDateTime(locale: string, value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  try {
    return new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).format(date)
  } catch {
    return value
  }
}

function actionErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim()
  if (typeof error === 'string' && error.trim()) return error.trim()
  return fallback
}

/** 账号页右侧的登录状态面板：统一视图、实时队列、单次批量重试与停止批次。 */
export function LoginStatusRail({
  open,
  drawerMode,
  statuses,
  batchActive,
  batchState = null,
  failureThreshold = 3,
  tr,
  locale,
  onOpenChange,
  onRetry,
  onRetryMany,
  onCancelBatch,
  onClearManualHold,
  onDismissStatus,
  onDismissFinished,
  onLocate,
  dockSide,
  onToggleDockSide
}: LoginStatusRailProps): React.JSX.Element | null {
  const [density, setDensity] = useState<RailDensity>(readStoredDensity)
  const [query, setQuery] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [filter, setFilter] = useState<RailFilter>('all')
  const [finishedOpen, setFinishedOpen] = useState(false)
  const [busyIds, setBusyIds] = useState<Set<string>>(() => new Set())
  const [flashId, setFlashId] = useState<string | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [cancelBusy, setCancelBusy] = useState(false)
  const [exportBusy, setExportBusy] = useState(false)
  const [clearingFinished, setClearingFinished] = useState(false)
  const [dismissingId, setDismissingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const flashTimerRef = useRef<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const isBatchActive = batchState ? batchState.active : batchActive
  const view = useMemo(
    () => buildLoginStatusView(open ? statuses : [], batchState),
    [open, statuses, batchState]
  )
  const { rows, counts, total, pending } = view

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

  const filteredRows = useMemo(() => {
    const needle = debouncedQuery.trim().toLocaleLowerCase()
    const filtered = rows.filter((row) => {
      if (filter !== 'all' && row.bucket !== filter) return false
      if (!needle) return true
      const haystack = [
        row.siteName,
        row.accountLabel,
        row.groupName,
        row.interrupted
          ? tr('上次运行已中断，请重新尝试', 'Interrupted, please retry', '上次執行已中斷，請重試')
          : row.message
      ]
        .filter(Boolean)
        .join(' ')
        .toLocaleLowerCase()
      return haystack.includes(needle)
    })
    return filtered.sort((left, right) => {
      if (left.bucket !== right.bucket) {
        return CHIP_ORDER.indexOf(left.bucket) - CHIP_ORDER.indexOf(right.bucket)
      }
      if (
        (left.bucket === 'running' || left.bucket === 'queued') &&
        (left.batchOrder !== undefined || right.batchOrder !== undefined)
      ) {
        return (
          (left.batchOrder ?? Number.MAX_SAFE_INTEGER) -
          (right.batchOrder ?? Number.MAX_SAFE_INTEGER)
        )
      }
      return (left.accountLabel || left.siteName).localeCompare(
        right.accountLabel || right.siteName,
        locale
      )
    })
  }, [rows, debouncedQuery, filter, locale, tr])

  const workRows = useMemo(
    () => filteredRows.filter((row) => row.bucket === 'running' || row.bucket === 'queued'),
    [filteredRows]
  )
  const attentionRows = useMemo(
    () =>
      filteredRows.filter(
        (row) =>
          row.bucket === 'manual' || row.bucket === 'failed' || row.bucket === 'canceled'
      ),
    [filteredRows]
  )
  const settledRows = useMemo(
    () => filteredRows.filter((row) => row.bucket === 'ok' || row.bucket === 'idle'),
    [filteredRows]
  )

  // 搜索/筛选时始终展开；只有真正结束且无待处理的记录允许折叠。
  const settledCollapsed =
    settledRows.length > FINISHED_COLLAPSE_THRESHOLD &&
    filter === 'all' &&
    !debouncedQuery.trim()
  const showSettledRows = settledCollapsed && !finishedOpen ? [] : settledRows
  const lastUpdated = view.lastUpdated

  const resetView = useCallback(() => {
    setQuery('')
    setDebouncedQuery('')
    setFilter('all')
  }, [])

  const clearError = (): void => setActionError(null)

  const retryOne = useCallback(
    async (status: LoginStatusViewRow): Promise<void> => {
      if (busyIds.has(status.accountId) || isBatchActive || cancelBusy) return
      clearError()
      setBusyIds((current) => new Set(current).add(status.accountId))
      try {
        await onRetry(status.accountId)
      } catch (error) {
        setActionError(
          actionErrorMessage(
            error,
            tr('重试失败', 'Could not retry the login', '重試失敗')
          )
        )
      } finally {
        setBusyIds((current) => {
          const next = new Set(current)
          next.delete(status.accountId)
          return next
        })
      }
    },
    [busyIds, cancelBusy, isBatchActive, onRetry, tr]
  )

  const retryPending = useCallback(async (): Promise<void> => {
    if (bulkBusy || cancelBusy || isBatchActive || pending === 0 || !onRetryMany) return
    clearError()
    setBulkBusy(true)
    try {
      const pendingIds = rows
        .filter((row) => row.bucket === 'manual' || row.bucket === 'failed')
        .map((row) => row.accountId)
      if (pendingIds.length > 0) await onRetryMany(pendingIds)
    } catch (error) {
      setActionError(
        actionErrorMessage(
          error,
          tr('批量重试失败', 'Could not retry unfinished logins', '批量重試失敗')
        )
      )
    } finally {
      setBulkBusy(false)
    }
  }, [bulkBusy, cancelBusy, isBatchActive, onRetryMany, pending, rows, tr])

  const cancelCurrentBatch = useCallback(async (): Promise<void> => {
    if (!onCancelBatch || cancelBusy) return
    clearError()
    setCancelBusy(true)
    try {
      await onCancelBatch()
    } catch (error) {
      setActionError(
        actionErrorMessage(
          error,
          tr('停止批次失败', 'Could not stop the batch', '停止批次失敗')
        )
      )
    } finally {
      setCancelBusy(false)
    }
  }, [cancelBusy, onCancelBatch, tr])

  const clearManualHold = useCallback(
    async (accountId: string): Promise<void> => {
      if (busyIds.has(accountId)) return
      clearError()
      setBusyIds((current) => new Set(current).add(accountId))
      try {
        await onClearManualHold(accountId)
      } catch (error) {
        setActionError(
          actionErrorMessage(
            error,
            tr('恢复失败', 'Could not restore automatic login', '恢復失敗')
          )
        )
      } finally {
        setBusyIds((current) => {
          const next = new Set(current)
          next.delete(accountId)
          return next
        })
      }
    },
    [busyIds, onClearManualHold, tr]
  )

  const exportCsv = useCallback(async (): Promise<void> => {
    if (exportBusy || filteredRows.length === 0) return
    clearError()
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
        row.interrupted
          ? tr('上次运行已中断，请重新尝试', 'Interrupted, please retry', '上次執行已中斷，請重試')
          : row.message,
        String(row.consecutiveFailures),
        row.updatedAt
      ])
      const content = buildCsv(header, rowsToWrite)
      const stamp = new Date().toISOString().slice(0, 10)
      const fileName = `${tr(
        'AutoLogin-登录状态',
        'AutoLogin-login-status',
        'AutoLogin-登入狀態'
      )}-${stamp}.csv`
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
    } catch (error) {
      setActionError(
        actionErrorMessage(error, tr('导出失败', 'Export failed', '匯出失敗'))
      )
    } finally {
      setExportBusy(false)
    }
  }, [exportBusy, filteredRows, tr])

  const locateRunning = useCallback(() => {
    const target = rows.find((row) => row.bucket === 'running')
    if (!target) return
    if (filter !== 'all' || debouncedQuery.trim()) resetView()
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
  }, [debouncedQuery, filter, onLocate, resetView, rows])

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

  const isRetryableBucket = (bucket: LoginStatusBucket): boolean =>
    bucket === 'manual' || bucket === 'failed' || bucket === 'canceled'

  const renderRetryButton = (row: LoginStatusViewRow): React.JSX.Element => {
    const busy = busyIds.has(row.accountId)
    return (
      <button
        type="button"
        className="login-status-rail__retry"
        disabled={busy || cancelBusy || isBatchActive}
        onClick={(event) => {
          event.stopPropagation()
          void retryOne(row)
        }}
        title={
          cancelBusy
            ? tr('正在停止当前批次…', 'Stopping the current batch…', '正在停止目前批次…')
            : isBatchActive
            ? tr(
                '当前批次进行中，停止或结束后可重试',
                'A batch is running. Stop or finish it before retrying.',
                '目前批次進行中，停止或結束後可重試'
              )
            : tr('重新自动登录', 'Retry automatic login', '重新自動登入')
        }
        aria-label={tr('重新自动登录', 'Retry automatic login', '重新自動登入')}
      >
        {busy ? <LoadingSpinner size={12} /> : <RotateCcw size={12} aria-hidden="true" />}
      </button>
    )
  }

  const renderHandledButton = (row: LoginStatusViewRow): React.JSX.Element | null => {
    if (!row.manualHold) return null
    const busy = busyIds.has(row.accountId)
    return (
      <button
        type="button"
        className="login-status-rail__handled"
        disabled={busy}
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
        {busy ? <LoadingSpinner size={11} /> : null}
        {tr('已处理', 'Handled', '已處理')}
      </button>
    )
  }

  const dismissableCount =
    counts.ok + counts.failed + counts.manual + counts.canceled + counts.idle

  const handleDismissFinished = useCallback(async () => {
    if (!onDismissFinished || clearingFinished || isBatchActive) return
    clearError()
    setClearingFinished(true)
    try {
      await onDismissFinished()
    } catch (error) {
      setActionError(
        actionErrorMessage(
          error,
          tr('清理登录状态记录失败', 'Could not clear finished records', '清理登入狀態記錄失敗')
        )
      )
    } finally {
      setClearingFinished(false)
    }
  }, [clearingFinished, isBatchActive, onDismissFinished, tr])

  const dismissOne = useCallback(
    async (accountId: string): Promise<void> => {
      if (!onDismissStatus || dismissingId === accountId) return
      clearError()
      setDismissingId(accountId)
      try {
        await onDismissStatus(accountId)
      } catch (error) {
        setActionError(
          actionErrorMessage(
            error,
            tr('移除登录状态记录失败', 'Could not remove the login record', '移除登入狀態記錄失敗')
          )
        )
      } finally {
        setDismissingId(null)
      }
    },
    [dismissingId, onDismissStatus, tr]
  )

  const canDismissRow = (row: LoginStatusViewRow): boolean =>
    Boolean(onDismissStatus) &&
    !row.inActiveBatch &&
    (row.bucket === 'ok' ||
      row.bucket === 'failed' ||
      row.bucket === 'manual' ||
      row.bucket === 'canceled' ||
      row.bucket === 'idle')

  const renderDismissButton = (row: LoginStatusViewRow): React.JSX.Element | null => {
    if (!canDismissRow(row)) return null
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
        {busy ? <LoadingSpinner size={11} /> : <X size={11} aria-hidden="true" />}
      </button>
    )
  }

  const renderRow = (row: LoginStatusViewRow): React.JSX.Element => {
    const label = tr(...BUCKET_LABEL[row.bucket])
    const compactLabel =
      row.bucket === 'queued' && row.queuePosition
        ? tr(`排队 ${row.queuePosition}`, `Queue ${row.queuePosition}`, `排隊 ${row.queuePosition}`)
        : label
    const site = row.siteName || tr('未命名站点', 'Unnamed site', '未命名站點')
    const account = row.accountLabel || tr('未命名账号', 'Unnamed account', '未命名帳號')
    const accountText = tr(`账号：${account}`, `Account: ${account}`, `帳號：${account}`)
    const meta = [accountText, row.groupName].filter(Boolean).join(' · ')
    const time = railTime(locale, row.updatedAt)
    const fullTime = railDateTime(locale, row.updatedAt)
    const Icon = BUCKET_ICON[row.bucket]
    const flash = flashId === row.accountId ? ' is-flash' : ''
    const interruptedReason = tr(
      '上次运行已中断，请重新尝试',
      'The last run was interrupted. Try again.',
      '上次執行已中斷，請重試'
    )
    const fallbackReason =
      row.bucket === 'ok'
        ? tr('会话已保存，可直接复用', 'Session saved and reusable', '工作階段已儲存，可直接重用')
        : row.bucket === 'running'
          ? tr('正在执行登录流程', 'Login flow in progress', '正在執行登入流程')
          : row.bucket === 'queued'
            ? tr('等待开始', 'Waiting to start', '等待開始')
            : row.bucket === 'canceled'
              ? tr('任务已取消', 'Task canceled', '任務已取消')
              : row.bucket === 'idle'
                ? tr('尚未登录', 'Not signed in yet', '尚未登入')
                : row.bucket === 'manual'
                  ? tr(
                      `连续 ${Math.max(row.consecutiveFailures, 1)} 次失败，已转人工处理`,
                      `${Math.max(row.consecutiveFailures, 1)} failure(s) in a row, handed to you`,
                      `連續 ${Math.max(row.consecutiveFailures, 1)} 次失敗，已轉人工處理`
                    )
                  : tr(
                      `未记录失败原因（连续失败 ${Math.max(row.consecutiveFailures, 1)} 次）`,
                      `No failure reason recorded (${Math.max(row.consecutiveFailures, 1)} in a row)`,
                      `未記錄失敗原因（連續失敗 ${Math.max(row.consecutiveFailures, 1)} 次）`
                    )
    const reasonText = row.interrupted ? interruptedReason : row.message || fallbackReason
    const detailedReason =
      row.bucket === 'queued' && row.queuePosition
        ? tr(
            `排队第 ${row.queuePosition} 位 · ${reasonText}`,
            `Queue #${row.queuePosition} · ${reasonText}`,
            `排隊第 ${row.queuePosition} 位 · ${reasonText}`
          )
        : reasonText
    const reason =
      row.bucket === 'failed' || row.bucket === 'manual'
        ? tr(`原因：${detailedReason}`, `Reason: ${detailedReason}`, `原因：${detailedReason}`)
        : detailedReason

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
            {row.bucket === 'running' ? <LoadingSpinner size={12} /> : <Icon size={12} />}
          </span>
          <div className="login-status-rail__row-body login-status-rail__row-body--compact">
            <span className="login-status-rail__row-site" title={site}>
              {site}
            </span>
            <span className="login-status-rail__row-meta" title={meta}>
              {meta}
            </span>
          </div>
          <span className={`login-status-rail__pill is-${row.bucket}`} title={reason}>
            {compactLabel}
          </span>
          <time className="login-status-rail__time" dateTime={row.updatedAt} title={fullTime}>
            {time}
          </time>
          {isRetryableBucket(row.bucket) ? renderRetryButton(row) : null}
          {renderDismissButton(row)}
        </li>
      )
    }

    const hasStreak =
      row.consecutiveFailures > 0 && row.bucket !== 'ok' && row.bucket !== 'canceled'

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
            <span className={`login-status-rail__pill is-${row.bucket}`} title={reason}>
              {row.bucket === 'running' ? <LoadingSpinner size={10} /> : null}
              {label}
            </span>
          </div>
          <span className="login-status-rail__row-meta" title={meta}>
            {meta || '—'}
          </span>
          {density === 'comfy' ||
          row.bucket === 'manual' ||
          row.bucket === 'failed' ||
          row.bucket === 'running' ||
          row.bucket === 'queued' ||
          row.bucket === 'canceled' ? (
            <span className="login-status-rail__reason" title={reason}>
              {reason}
            </span>
          ) : null}
          {density === 'comfy' &&
          (hasStreak ||
            isRetryableBucket(row.bucket) ||
            canDismissRow(row) ||
            Boolean(row.manualHold)) ? (
            <span className="login-status-rail__row-footer">
              {hasStreak ? (
                <span className="login-status-rail__streak">
                  {failureThreshold === 0
                    ? tr(
                        '首次失败即转人工',
                        'The first failure is handed to you',
                        '首次失敗即轉人工'
                      )
                    : tr(
                        `连续失败 ${row.consecutiveFailures}/${failureThreshold}，再失败 ${Math.max(
                          0,
                          failureThreshold - row.consecutiveFailures
                        )} 次转人工`,
                        `${row.consecutiveFailures}/${failureThreshold} failures in a row, ${Math.max(
                          0,
                          failureThreshold - row.consecutiveFailures
                        )} more before handing to you`,
                        `連續失敗 ${row.consecutiveFailures}/${failureThreshold}，再失敗 ${Math.max(
                          0,
                          failureThreshold - row.consecutiveFailures
                        )} 次轉人工`
                      )}
                </span>
              ) : (
                <span aria-hidden="true" />
              )}
              <span className="login-status-rail__row-actions">
                {isRetryableBucket(row.bucket) ? (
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
          <time className="login-status-rail__time" dateTime={row.updatedAt} title={fullTime}>
            {time}
          </time>
          {density !== 'comfy' &&
          (isRetryableBucket(row.bucket) ||
            canDismissRow(row) ||
            Boolean(row.manualHold)) ? (
            <span className="login-status-rail__row-actions">
              {isRetryableBucket(row.bucket) ? (
                <>
                  {renderRetryButton(row)}
                  {renderHandledButton(row)}
                </>
              ) : (
                renderHandledButton(row)
              )}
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
        <button type="button" className="login-status-rail__handled" onClick={resetView}>
          {tr('清除搜索与筛选', 'Clear search and filters', '清除搜尋與篩選')}
        </button>
      </div>
    )

  const shellClass = `login-status-rail-shell${open ? ' is-open' : ''}`
  const batchProgress = view.batchProgress
  const completedCount = batchProgress?.completed ?? 0
  const batchTotal = batchProgress?.total ?? 0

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
        className={`login-status-rail${isBatchActive ? ' is-running' : ''}${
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
                  {onToggleDockSide && (
                    <button
                      type="button"
                      className="login-status-rail__icon-button login-status-rail__dock-button"
                      onClick={onToggleDockSide}
                      title={
                        dockSide === 'left'
                          ? tr('停靠到右侧', 'Dock on right', '停靠到右側')
                          : tr('停靠到左侧', 'Dock on left', '停靠到左側')
                      }
                      aria-label={
                        dockSide === 'left'
                          ? tr('停靠到右侧', 'Dock on right', '停靠到右側')
                          : tr('停靠到左侧', 'Dock on left', '停靠到左側')
                      }
                    >
                      {dockSide === 'left'
                        ? tr('靠右', 'Right', '靠右')
                        : tr('靠左', 'Left', '靠左')}
                    </button>
                  )}
                  <button
                    type="button"
                    className="login-status-rail__icon-button"
                    onClick={() => void handleDismissFinished()}
                    disabled={
                      !onDismissFinished ||
                      dismissableCount === 0 ||
                      clearingFinished ||
                      isBatchActive
                    }
                    title={
                      isBatchActive
                        ? tr(
                            '当前批次进行中，结束后可清理已结束记录',
                            'Finish or stop the current batch before clearing records',
                            '目前批次進行中，結束後可清理已結束記錄'
                          )
                        : onDismissFinished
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
                      <LoadingSpinner size={14} />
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
                    <X size={14} aria-hidden="true" />
                  </button>
                </div>
              </div>

              <p className="login-status-rail__kpi">
                {isBatchActive && batchProgress ? (
                  <>
                    <strong className="is-accent">
                      {completedCount}/{batchTotal}
                    </strong>
                    <span>{tr('批次已完成', 'batch done', '批次已完成')}</span>
                    <i aria-hidden="true">·</i>
                    <span>
                      {tr(
                        `进行中 ${counts.running}`,
                        `${counts.running} running`,
                        `進行中 ${counts.running}`
                      )}
                    </span>
                    <i aria-hidden="true">·</i>
                    <span>
                      {tr(
                        `排队 ${counts.queued}`,
                        `${counts.queued} queued`,
                        `排隊 ${counts.queued}`
                      )}
                    </span>
                    {pending > 0 ? (
                      <>
                        <i aria-hidden="true">·</i>
                        <span className="is-attention">
                          {tr(
                            `需处理 ${pending}`,
                            `${pending} need you`,
                            `需處理 ${pending}`
                          )}
                        </span>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <b className={pending > 0 ? 'is-attention' : undefined}>{pending}</b>
                    <span>{tr('项需处理', 'need you', '項需處理')}</span>
                    <i aria-hidden="true">·</i>
                    <span>
                      {tr('共', 'of', '共')} {total}
                    </span>
                    <i aria-hidden="true">·</i>
                    <span>
                      {tr(
                        `进行中 ${counts.running}`,
                        `${counts.running} running`,
                        `進行中 ${counts.running}`
                      )}
                    </span>
                    <i aria-hidden="true">·</i>
                    <span>
                      {tr(
                        `排队 ${counts.queued}`,
                        `${counts.queued} queued`,
                        `排隊 ${counts.queued}`
                      )}
                    </span>
                  </>
                )}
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

            {actionError ? (
              <div className="login-status-rail__error" role="alert">
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{actionError}</span>
                <button
                  type="button"
                  className="login-status-rail__error-close"
                  onClick={() => setActionError(null)}
                  aria-label={tr('关闭提示', 'Dismiss', '關閉提示')}
                >
                  <X size={12} aria-hidden="true" />
                </button>
              </div>
            ) : null}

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
                aria-label={tr('搜索登录记录', 'Search login records', '搜尋登入記錄')}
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

            <div
              className="login-status-rail__chips"
              role="group"
              aria-label={tr('状态筛选', 'Status filters', '狀態篩選')}
            >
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
                {workRows.length > 0 ? (
                  <li className="login-status-rail__section-label">
                    <span>{tr('当前任务', 'Current work', '目前任務')}</span>
                    <span>{workRows.length}</span>
                  </li>
                ) : null}
                {workRows.map(renderRow)}
                {attentionRows.length > 0 ? (
                  <li className="login-status-rail__section-label">
                    <span>{tr('需要处理', 'Needs attention', '需要處理')}</span>
                    <span>{attentionRows.length}</span>
                  </li>
                ) : null}
                {attentionRows.map(renderRow)}
                {settledCollapsed ? (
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
                          `已结束 ${settledRows.length} 条`,
                          `${settledRows.length} finished`,
                          `已結束 ${settledRows.length} 條`
                        )}
                      </span>
                      <span className="login-status-rail__group-summary">
                        {tr(
                          `已登录 ${counts.ok} · 未登录 ${counts.idle}`,
                          `${counts.ok} signed in · ${counts.idle} not signed in`,
                          `已登入 ${counts.ok} · 未登入 ${counts.idle}`
                        )}
                      </span>
                      <span className="login-status-rail__group-action">
                        {finishedOpen
                          ? tr('收起', 'Collapse', '收起')
                          : tr('展开', 'Expand', '展開')}
                      </span>
                    </button>
                  </li>
                ) : settledRows.length > 0 ? (
                  <li className="login-status-rail__section-label">
                    <span>{tr('已结束', 'Finished', '已結束')}</span>
                    <span>{settledRows.length}</span>
                  </li>
                ) : null}
                {showSettledRows.map(renderRow)}
              </ul>
            )}

            <footer className="login-status-rail__footer">
              <div className="login-status-rail__footer-actions">
                {isBatchActive ? (
                  <button
                    type="button"
                    className="login-status-rail__retry-all is-danger"
                    disabled={!onCancelBatch || cancelBusy}
                    onClick={() => void cancelCurrentBatch()}
                  >
                    {cancelBusy ? (
                      <LoadingSpinner size={13} />
                    ) : (
                      <Square size={13} aria-hidden="true" />
                    )}
                    {cancelBusy
                      ? tr('正在停止…', 'Stopping…', '正在停止…')
                      : tr('停止当前批次', 'Stop current batch', '停止目前批次')}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="login-status-rail__retry-all"
                    disabled={pending === 0 || bulkBusy || cancelBusy || !onRetryMany}
                    onClick={() => void retryPending()}
                  >
                    {bulkBusy ? (
                      <LoadingSpinner size={13} />
                    ) : (
                      <RotateCcw size={13} aria-hidden="true" />
                    )}
                    {cancelBusy
                      ? tr('正在清理浏览器…', 'Cleaning up browser…', '正在清理瀏覽器…')
                      : pending > 0
                      ? tr(
                          `重试未完成（${pending}）`,
                          `Retry unfinished (${pending})`,
                          `重試未完成（${pending}）`
                        )
                      : tr('暂无待重试', 'Nothing to retry', '暫無待重試')}
                  </button>
                )}
                <button
                  type="button"
                  className="login-status-rail__export"
                  onClick={() => void exportCsv()}
                  disabled={filteredRows.length === 0 || exportBusy}
                  title={tr('导出结果', 'Export results', '匯出結果')}
                  aria-label={tr('导出结果', 'Export results', '匯出結果')}
                >
                  {exportBusy ? (
                    <LoadingSpinner size={13} />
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

  if (drawerMode) return open ? createPortal(content, document.body) : null
  return <div className={shellClass}>{content}</div>
}
