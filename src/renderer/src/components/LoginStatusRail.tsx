import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { SMS_RELAY_CODE_TTL_MS, type SmsRelayState } from '@shared/sms-relay'
import { SmsRelayCodeCard, smsListenerHint, useSmsClock } from './SmsRelayInbox'
import {
  AlertTriangle,
  ChevronDown,
  CircleDashed,
  Crosshair,
  Download,
  Eraser,
  MoreHorizontal,
  LayoutPanelLeft,
  KeyRound,
  Pause,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Square,
  Undo2,
  UserRound,
  X
} from 'lucide-react'
import type { AccountLoginStatus, LoginBatchState, LoginViewState, TrialProgress } from '@shared/types'
import {
  buildLoginStatusView,
  type LoginStatusBucket,
  type LoginStatusViewRow
} from '@shared/login-status-view'
// 与统计页共用同一套 CSV 生成（内部走 src/shared/csv.ts 的防公式注入转义）。
import { buildCsv } from '../insights-csv'
import { LoadingSpinner } from './LoadingSpinner'
import { formatRecordingDuration, recordingDurationSeconds, recordingStepLabel } from './recording-display'
import './recorder/recorder-editor.css'

type ProductTranslate = (
  zhCN: string,
  en: string,
  zhTW: string,
  variables?: Record<string, string | number>
) => string

export type RecordingRailState = Pick<LoginViewState, 'recording' | 'recordingPaused' | 'accountId' | 'accountLabel' | 'siteName' | 'recordingStepCount' | 'recordingSteps' | 'recordingStartedAt' | 'recordingPausedAt' | 'currentUrl' | 'currentOrigin' | 'originTrusted'>
export type RecordingRailAction = 'pause' | 'resume' | 'undo' | 'cancel' | 'username' | 'password' | 'trust' | 'finish'

interface LoginStatusRailProps {
  smsState?: SmsRelayState
  onCopySms?: (id: string) => Promise<void>
  onRetrySms?: () => Promise<void>
  onOpenSmsSettings?: () => Promise<void>
  open: boolean
  drawerMode: boolean
  statuses: AccountLoginStatus[]
  recordingState?: RecordingRailState | null
  trialProgress?: TrialProgress | null
  onDismissTrial?: (startedAt: TrialProgress['report']['startedAt']) => void | Promise<void>
  onRecordingAction?: (action: RecordingRailAction) => Promise<void>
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
  onFocusPage?: (accountId: string) => Promise<void>
  onConfirmComplete?: (accountId: string) => Promise<void>
  accountHosts?: Record<string, string>
}

type RailFilter = 'all' | LoginStatusBucket

const OPEN_STORAGE_KEY = 'autologin.login-status-rail.open'
const HIDDEN_BATCH_ROWS_KEY = 'autologin.login-status-rail.hidden-batch-rows'

export interface LoginStatusToolbarButtonProps {
  open: boolean
  pending: number
  label: string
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
const BUCKET_LABEL: Record<LoginStatusBucket, [string, string, string]> = {
  manual: ['需人工', 'Needs you', '需人工'],
  failed: ['失败', 'Failed', '失敗'],
  running: ['进行中', 'Running', '進行中'],
  queued: ['排队', 'Queued', '排隊'],
  canceled: ['已取消', 'Canceled', '已取消'],
  ok: ['已登录', 'Signed in', '已登入'],
  idle: ['未登录', 'Not signed in', '未登入']
}

function writeStoredValue(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // 隐私模式或存储被禁用时静默降级：只影响记忆，不影响面板本身。
  }
}

function readHiddenBatchRows(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(HIDDEN_BATCH_ROWS_KEY) ?? '{}')
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'))
  } catch {
    return {}
  }
}

function batchRowKey(row: LoginStatusViewRow, batch: LoginBatchState | null | undefined): string | null {
  if (!batch?.active || !row.inActiveBatch) return null
  const item = batch.items.find((entry) => entry.accountId === row.accountId)
  return item ? JSON.stringify([batch.batchId, item.status]) : null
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

function avatarChar(value: string): string {
  const trimmed = value.trim()
  const stripped = trimmed.replace(/^[【\[（(《<"“'·•-]+/, '').trim()
  return (stripped || trimmed).slice(0, 1).toLocaleUpperCase()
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
  smsState,
  onCopySms,
  onRetrySms,
  onOpenSmsSettings,
  open,
  drawerMode,
  statuses,
  recordingState = null,
  trialProgress = null,
  onDismissTrial,
  onRecordingAction,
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
  onFocusPage,
  onConfirmComplete,
  accountHosts = {}
}: LoginStatusRailProps): React.JSX.Element | null {
  const tabId = useId()
  const [selectedTab, setActiveTab] = useState<'login' | 'recording' | 'sms'>('login')
  const activeTab = selectedTab === 'sms' && !onCopySms ? 'login' : selectedTab
  const [hiddenSmsIds, setHiddenSmsIds] = useState<string[]>([])
  const [smsRetry, setSmsRetry] = useState<'idle' | 'pending' | 'error'>('idle')
  const [smsSettingsError, setSmsSettingsError] = useState(false)
  const smsKey = (entry: { id: string; receivedAt: number }): string => `${entry.id}:${entry.receivedAt}`
  const smsNow = useSmsClock(smsState?.entries)
  const liveSmsEntries = smsState?.entries.filter((entry) => entry.expiresAt > smsNow) ?? []
  const smsEntries = liveSmsEntries.filter((entry) => !hiddenSmsIds.includes(smsKey(entry)))
  const hiddenSmsCount = liveSmsEntries.length - smsEntries.length
  const [recordingNow, setRecordingNow] = useState(Date.now())
  const [recordingBusy, setRecordingBusy] = useState(false)
  const [recordingError, setRecordingError] = useState('')
  const trialStartedAt = trialProgress?.report.startedAt
  useEffect(() => {
    if (trialStartedAt !== undefined) setActiveTab('recording')
  }, [trialStartedAt])
  const trialReport = trialProgress?.report
  const [dismissingTrial, setDismissingTrial] = useState(false)
  const trialPassed = trialReport?.steps.filter((step) => step.status === 'success').length ?? 0
  const trialTone = trialReport?.phase === 'finished' ? (trialReport.ok ? 'ok' : 'failed')
    : trialReport?.phase === 'running' ? 'running' : 'manual'
  const trialLabel = trialReport?.phase === 'finished'
    ? trialReport.ok ? tr('试跑通过', 'Test passed', '試跑通過') : tr('试跑未通过', 'Test failed', '試跑未通過')
    : trialReport?.phase === 'paused' ? tr('等待人工操作', 'Waiting for manual action', '等待人工操作')
      : trialReport?.phase === 'precheck' ? tr('试跑预检', 'Test precheck', '試跑預檢')
        : tr('试跑中', 'Testing', '試跑中')
  useEffect(() => {
    if (!recordingState?.recording) return
    setRecordingNow(Date.now())
    const timer = window.setInterval(() => setRecordingNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [recordingState?.recording])
  async function runRecordingAction(action: RecordingRailAction): Promise<void> {
    if (!onRecordingAction || recordingBusy) return
    setRecordingBusy(true)
    setRecordingError('')
    try { await onRecordingAction(action) }
    catch (error) { setRecordingError(actionErrorMessage(error, tr('录制操作失败', 'Recording action failed', '錄製操作失敗'))) }
    finally { setRecordingBusy(false) }
  }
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
  const [clearMenuOpen, setClearMenuOpen] = useState(false)
  const [headMenuOpen, setHeadMenuOpen] = useState(false)
  const [clearBuckets, setClearBuckets] = useState<Set<LoginStatusBucket>>(() => new Set())
  const [selectedManualIds, setSelectedManualIds] = useState<Set<string>>(() => new Set())
  const [markingComplete, setMarkingComplete] = useState(false)
  const [hiddenBatchRows, setHiddenBatchRows] = useState(readHiddenBatchRows)
  const [dismissingId, setDismissingId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const flashTimerRef = useRef<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const isBatchActive = batchState ? batchState.active : batchActive
  const view = useMemo(() => {
    const result = buildLoginStatusView(open ? statuses : [], batchState)
    const rows = result.rows.filter((row) => {
      const key = batchRowKey(row, batchState)
      return !key || hiddenBatchRows[row.accountId] !== key
    })
    const counts = { ...result.counts }
    for (const row of result.rows) if (!rows.includes(row)) counts[row.bucket] -= 1
    return { ...result, rows, counts, total: rows.length, pending: counts.manual + counts.failed, activeCount: counts.running + counts.queued }
  }, [open, statuses, batchState, hiddenBatchRows])
  const { rows, counts, total, pending } = view

  useEffect(() => {
    const manualIds = new Set(rows.filter((row) => row.bucket === 'manual').map((row) => row.accountId))
    setSelectedManualIds((current) => {
      const next = new Set([...current].filter((id) => manualIds.has(id)))
      return next.size === current.size ? current : next
    })
  }, [rows])

  useEffect(() => {
    writeStoredValue(OPEN_STORAGE_KEY, open ? '1' : '0')
  }, [open])

  useEffect(() => {
    const sync = (event: StorageEvent): void => {
      if (event.key === HIDDEN_BATCH_ROWS_KEY) setHiddenBatchRows(readHiddenBatchRows())
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  // 搜索防抖 120ms：输入框即时回显，过滤在停顿后执行。
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 120)
    return () => window.clearTimeout(timer)
  }, [query])

  useEffect(() => {
    if (filter !== 'all' || debouncedQuery.trim()) setFinishedOpen(true)
  }, [debouncedQuery, filter])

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
        accountHosts[row.accountId],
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
  }, [rows, debouncedQuery, filter, locale, tr, accountHosts])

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

  // 已结束记录默认收起；搜索或筛选会自动展开，用户仍可手动收起当前结果。
  const showSettledRows = finishedOpen ? settledRows : []
  const settledOkCount = settledRows.filter((row) => row.bucket === 'ok').length
  const settledIdleCount = settledRows.length - settledOkCount
  const lastUpdated = view.lastUpdated
  const visibleManualIds = filteredRows.filter((row) => row.bucket === 'manual').map((row) => row.accountId)
  const selectedManualRows = rows.filter((row) => row.bucket === 'manual' && selectedManualIds.has(row.accountId))
  const allVisibleManualSelected = visibleManualIds.length > 0 && visibleManualIds.every((id) => selectedManualIds.has(id))

  async function markSelectedComplete(): Promise<void> {
    if (!onConfirmComplete || markingComplete || selectedManualRows.length === 0) return
    setMarkingComplete(true)
    setActionError(null)
    let failures = 0
    const completed = new Set<string>()
    for (const row of selectedManualRows) {
      try {
        await onConfirmComplete(row.accountId)
        completed.add(row.accountId)
      } catch {
        failures += 1
      }
    }
    setSelectedManualIds((current) => new Set([...current].filter((id) => !completed.has(id))))
    if (failures) setActionError(tr(`${failures} 条记录标记失败，请重试`, `${failures} record(s) could not be marked complete.`, `${failures} 條記錄標記失敗，請重試`))
    setMarkingComplete(false)
  }

  const resetView = useCallback(() => {
    setQuery('')
    setDebouncedQuery('')
    setFilter('all')
    setFinishedOpen(false)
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

  useEffect(() => {
    if (!headMenuOpen && !clearMenuOpen) return
    const closeOnOutsidePointerDown = (event: PointerEvent): void => {
      const target = event.target
      if (
        target instanceof Element &&
        target.closest(
          '.login-status-rail__head-menu, .login-status-rail__clear-options'
        )
      ) {
        return
      }
      setHeadMenuOpen(false)
      setClearMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointerDown, true)
    return () =>
      document.removeEventListener('pointerdown', closeOnOutsidePointerDown)
  }, [clearMenuOpen, headMenuOpen])

  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current)
    },
    []
  )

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

  const renderManualActions = (row: LoginStatusViewRow): React.JSX.Element | null => {
    const run = (action: ((id: string) => Promise<void>) | undefined): void => {
      if (!action) return
      clearError()
      void action(row.accountId).catch((error: unknown) => setActionError(actionErrorMessage(error, tr('操作失败', 'Action failed', '操作失敗'))))
    }
    return <>
      {onFocusPage && <button type="button" className="login-status-rail__handled" onClick={() => run(onFocusPage)} title={tr('切换到已打开的页面；页面关闭后重新打开站点', 'Focus the open page, or reopen the site if it was closed', '切換到已開啟的頁面；頁面關閉後重新開啟站點')}>{tr('打开页面', 'Open page', '開啟頁面')}</button>}
      {row.bucket === 'manual' && onConfirmComplete && <button type="button" className="login-status-rail__handled" onClick={() => run(onConfirmComplete)} title={tr('确认已在网站完成登录', 'Confirm you signed in on the site', '確認已在網站完成登入')}>{tr('标记已完成', 'Mark complete', '標記已完成')}</button>}
    </>
  }

  const dismissableCount = rows.length

  const handleDismissFinished = useCallback(async () => {
    if (!onDismissStatus || clearingFinished) return
    const selected = rows.filter((row) => clearBuckets.has(row.bucket))
    if (!selected.length) return
    clearError()
    setClearingFinished(true)
    try {
      const hidden = { ...hiddenBatchRows }
      for (const row of selected) {
        const key = batchRowKey(row, batchState)
        if (key) hidden[row.accountId] = key
        else await onDismissStatus(row.accountId)
      }
      setHiddenBatchRows(hidden)
      writeStoredValue(HIDDEN_BATCH_ROWS_KEY, JSON.stringify(hidden))
      setClearMenuOpen(false)
      setClearBuckets(new Set())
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
  }, [clearingFinished, onDismissStatus, rows, clearBuckets, tr, batchState, hiddenBatchRows])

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
    const site = row.siteName || tr('未命名站点', 'Unnamed site', '未命名站點')
    const account = row.accountLabel || tr('未命名账号', 'Unnamed account', '未命名帳號')
    const meta = [account, row.groupName].filter(Boolean).join(' · ')
    const time = railTime(locale, row.updatedAt)
    const fullTime = railDateTime(locale, row.updatedAt)
    const flash = flashId === row.accountId ? ' is-flash' : ''
    const interruptedReason = tr(
      '上次运行已中断，请重新尝试',
      'The last run was interrupted. Try again.',
      '上次執行已中斷，請重試'
    )
    const fallbackReason =
      row.bucket === 'ok' || row.bucket === 'idle'
        ? ''
        : row.bucket === 'running'
          ? tr('正在执行登录流程', 'Login flow in progress', '正在執行登入流程')
          : row.bucket === 'queued'
            ? tr('等待开始', 'Waiting to start', '等待開始')
            : row.bucket === 'canceled'
              ? tr('任务已取消', 'Task canceled', '任務已取消')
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
    const reason = detailedReason

    const hasStreak =
      row.consecutiveFailures > 0 && row.bucket !== 'ok' && row.bucket !== 'canceled'

    return (
      <li
        key={row.accountId}
        className={`login-status-rail__row login-status-rail__row--comfy is-${row.bucket}${flash}`}
        data-state={row.bucket}
        data-account-id={row.accountId}
      >
        {row.bucket === 'manual' && onConfirmComplete && visibleManualIds.length >= 2 ? (
          <input
            type="checkbox"
            className="login-status-rail__select"
            aria-label={tr(`选择 ${account}`, `Select ${account}`, `選擇 ${account}`)}
            checked={selectedManualIds.has(row.accountId)}
            disabled={markingComplete}
            onChange={(event) => setSelectedManualIds((current) => {
              const next = new Set(current)
              if (event.target.checked) next.add(row.accountId)
              else next.delete(row.accountId)
              return next
            })}
          />
        ) : null}
        <span className={`login-status-rail__avatar is-${row.bucket}`} aria-hidden="true">
          {avatarChar(site || account)}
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
          <div className="login-status-rail__row-details">
            <span className="login-status-rail__row-meta" title={meta}>
              {meta || '—'}
            </span>
            <time className="login-status-rail__time" dateTime={row.updatedAt} title={fullTime}>
              {time}
            </time>
          </div>
          {reason ? (
            <span className="login-status-rail__reason" title={reason}>
              {reason}
            </span>
          ) : null}
          {(Boolean(onFocusPage) || hasStreak ||
            isRetryableBucket(row.bucket) ||
            canDismissRow(row) ||
            Boolean(row.manualHold)) ? (
            <span className="login-status-rail__row-footer">
              {hasStreak && row.bucket !== 'manual' ? (
                <span
                  className="login-status-rail__streak"
                  title={
                    failureThreshold === 0
                      ? tr('首次失败即转人工', 'The first failure is handed to you', '首次失敗即轉人工')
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
                        )
                  }
                >
                  {failureThreshold === 0
                    ? tr('首次失败即转人工', 'The first failure is handed to you', '首次失敗即轉人工')
                    : tr(
                        `连续失败 ${row.consecutiveFailures}/${failureThreshold}`,
                        `${row.consecutiveFailures}/${failureThreshold} failures in a row`,
                        `連續失敗 ${row.consecutiveFailures}/${failureThreshold}`
                      )}
                </span>
              ) : (
                <span aria-hidden="true" />
              )}
              <span className="login-status-rail__row-actions">
                {renderManualActions(row)}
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
      </li>
    )
  }

  const emptyState =
    total === 0 && filter === 'all' && !debouncedQuery.trim() ? (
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
        aria-label={tr('任务状态', 'Task status', '任務狀態')}
        aria-hidden={!open}
        inert={!open}
      >
        {open ? (
          <>
            <header className="login-status-rail__head">
              <div className="login-status-rail__head-row">
                <h2>{tr('任务状态', 'Task status', '任務狀態')}</h2>
                <div className="login-status-rail__head-tools">
                  {activeTab === 'login' && isBatchActive && batchProgress ? (
                    <span className="login-status-rail__batch-stamp">
                      {completedCount}/{batchTotal}
                    </span>
                  ) : null}
                  {activeTab === 'login' && <span className="login-status-rail__stamp">
                    {lastUpdated
                      ? `${tr('最近', 'Updated', '最近')} ${railTime(locale, lastUpdated)}`
                      : tr('暂无更新', 'No update yet', '暫無更新')}
                  </span>}
                  {activeTab === 'login' && <button
                    type="button"
                    className="login-status-rail__icon-button"
                    aria-haspopup="menu"
                    aria-expanded={headMenuOpen}
                    aria-label={tr('更多操作', 'More actions', '更多操作')}
                    title={tr('更多操作', 'More actions', '更多操作')}
                    onClick={() => {
                      setHeadMenuOpen((current) => !current)
                      if (!headMenuOpen) setClearMenuOpen(false)
                    }}
                  >
                    {clearingFinished ? (
                      <LoadingSpinner size={14} />
                    ) : (
                      <MoreHorizontal size={14} aria-hidden="true" />
                    )}
                  </button>}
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

              {activeTab === 'login' && headMenuOpen && <div className="login-status-rail__head-menu" role="menu" aria-label={tr('更多操作', 'More actions', '更多操作')}>
                <button type="button" role="menuitem" disabled={counts.running === 0} onClick={() => { setHeadMenuOpen(false); locateRunning() }}>
                  <Crosshair size={13} aria-hidden="true" />
                  <span>{tr('定位进行中', 'Jump to running', '定位進行中')}</span>
                  {counts.running === 0 && <small>{tr('没有进行中的任务', 'No running tasks', '沒有進行中的任務')}</small>}
                </button>
                <button type="button" role="menuitem" disabled={!onDismissStatus || dismissableCount === 0 || clearingFinished} onClick={() => { setClearMenuOpen(true); setHeadMenuOpen(false) }}>
                  <Eraser size={13} aria-hidden="true" />
                  <span>{tr('选择要清理的状态', 'Choose statuses to clear', '選擇要清理的狀態')}</span>
                </button>
                <button type="button" role="menuitem" disabled={filteredRows.length === 0 || exportBusy} onClick={() => { void exportCsv(); setHeadMenuOpen(false) }}>
                  {exportBusy ? <LoadingSpinner size={13} /> : <Download size={13} aria-hidden="true" />}
                  <span>{tr('导出 CSV', 'Export CSV', '匯出 CSV')}</span>
                </button>
              </div>}

              {activeTab === 'login' && clearMenuOpen && <div className="login-status-rail__clear-options" role="group" aria-label={tr('选择清理状态', 'Choose statuses', '選擇清理狀態')}>
                <span>{tr('选择要清理的状态', 'Choose statuses to clear', '選擇要清理的狀態')}</span>
                {(['ok', 'failed', 'manual', 'queued', 'running', 'canceled', 'idle'] as LoginStatusBucket[]).map((bucket) => (
                  <label key={bucket}><input type="checkbox" checked={clearBuckets.has(bucket)} onChange={(event) => setClearBuckets((current) => { const next = new Set(current); if (event.target.checked) next.add(bucket); else next.delete(bucket); return next })} /> {tr(...BUCKET_LABEL[bucket])}</label>
                ))}
                <small>{tr('正在进行的任务仅隐藏当前状态；状态变化后会再次显示。', 'Active tasks continue; their status reappears when it changes.', '進行中的任務僅隱藏目前狀態；狀態變化後會再次顯示。')}</small>
                <button type="button" className="login-status-rail__handled" disabled={clearingFinished || !rows.some((row) => clearBuckets.has(row.bucket))} onClick={() => void handleDismissFinished()}>{tr('清理所选状态', 'Clear selected statuses', '清理所選狀態')}</button>
              </div>}
            </header>

            <div className="login-status-rail__tabs" role="tablist" aria-label={tr('任务类型', 'Task type', '任務類型')}
              onKeyDown={(event) => {
                const tabs = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
                const index = tabs.indexOf(event.target as HTMLButtonElement)
                if (index < 0) return
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
                  : event.key === 'ArrowLeft' ? (index - 1 + tabs.length) % tabs.length
                  : event.key === 'ArrowRight' ? (index + 1) % tabs.length : -1
                if (next < 0) return
                event.preventDefault()
                tabs[next]?.focus()
                tabs[next]?.click()
              }}>
              <button type="button" role="tab" id={`${tabId}-tab-login`} aria-controls={`${tabId}-panel-login`} tabIndex={activeTab === 'login' ? 0 : -1} aria-selected={activeTab === 'login'} className={activeTab === 'login' ? 'is-active' : ''} onClick={() => setActiveTab('login')}>
                {tr('登录状态', 'Login status', '登入狀態')}
              </button>
              <button type="button" role="tab" id={`${tabId}-tab-recording`} aria-controls={`${tabId}-panel-recording`} tabIndex={activeTab === 'recording' ? 0 : -1} aria-selected={activeTab === 'recording'} className={activeTab === 'recording' ? 'is-active' : ''} onClick={() => setActiveTab('recording')}>
                {tr('录制状态', 'Recording status', '錄製狀態')}
                {(recordingState?.recording || trialReport) ? ` · ${Number(Boolean(recordingState?.recording)) + Number(Boolean(trialReport))}` : ''}
              </button>
              {onCopySms && <button type="button" role="tab" id={`${tabId}-tab-sms`} aria-controls={`${tabId}-panel-sms`} tabIndex={activeTab === 'sms' ? 0 : -1} aria-selected={activeTab === 'sms'} className={activeTab === 'sms' ? 'is-active' : ''} onClick={() => setActiveTab('sms')}>
                {tr('短信验证码', 'SMS codes', '簡訊驗證碼')}
                {smsEntries.length > 0 && <span className="login-status-sms-count">{smsEntries.length}</span>}
              </button>}
            </div>

            {(['login', 'recording', ...(onCopySms ? ['sms'] : [])]).filter((tab) => tab !== activeTab).map((tab) => (
              <div key={tab} role="tabpanel" id={`${tabId}-panel-${tab}`} aria-labelledby={`${tabId}-tab-${tab}`} hidden />
            ))}
            <div className="login-status-rail__tabpanel" role="tabpanel" id={`${tabId}-panel-${activeTab}`} aria-labelledby={`${tabId}-tab-${activeTab}`} tabIndex={0}>
            {activeTab === 'sms' ? (
              <div className="login-status-rail__recording login-status-sms">
                {smsState?.listening && <div className="login-status-sms__summary">
                  <span>{tr('正在接收', 'Listening', '正在接收')}</span>
                  <span>{tr('验证码保留 {minutes} 分钟', 'Codes last {minutes} minutes', '驗證碼保留 {minutes} 分鐘', { minutes: SMS_RELAY_CODE_TTL_MS / 60_000 })}</span>
                </div>}
                {!smsEntries.length && <p>{smsState?.enabled
                  ? smsState.listening
                      ? tr('暂无验证码。', 'No codes received.', '暫無驗證碼。')
                      : smsListenerHint(smsState.listenerError, tr) ?? tr('监听未启动。', 'The listener is not running.', '監聽未啟動。')
                  : smsState
                    ? tr('请在设置中开启短信接收。', 'Enable SMS reception in Settings.', '請在設定中開啟簡訊接收。')
                    : tr('接收状态暂不可用。', 'Reception status is unavailable.', '接收狀態暫不可用。')}</p>}
                {smsState?.enabled && !smsState.listening && onRetrySms && (
                  <button type="button" className="button" disabled={smsRetry === 'pending'} onClick={() => {
                    setSmsRetry('pending')
                    void onRetrySms().then(() => setSmsRetry('idle'), () => setSmsRetry('error'))
                  }}>{smsRetry === 'pending' ? tr('正在重试…', 'Retrying…', '正在重試…') : tr('重试监听', 'Retry listener', '重試監聽')}</button>
                )}
                {smsRetry === 'error' && !smsState?.listening && <p role="alert">{tr('重试失败，请在设置中查看诊断。', 'Retry failed. See diagnostics in Settings.', '重試失敗，請在設定中查看診斷。')}</p>}
                {smsState?.enabled === false && onOpenSmsSettings && (
                  <button type="button" className="button" onClick={() => {
                    setSmsSettingsError(false)
                    void onOpenSmsSettings().catch(() => setSmsSettingsError(true))
                  }}>{tr('打开短信设置', 'Open SMS settings', '開啟簡訊設定')}</button>
                )}
                {smsSettingsError && smsState?.enabled === false && <p role="alert">{tr('无法打开设置，请从主窗口进入。', 'Cannot open Settings. Use the main window.', '無法開啟設定，請從主視窗進入。')}</p>}
                {hiddenSmsCount > 0 && <button type="button" className="button button--ghost" onClick={() => setHiddenSmsIds([])}>
                  {tr(`恢复 ${hiddenSmsCount} 条隐藏验证码`, `Restore ${hiddenSmsCount} hidden codes`, `恢復 ${hiddenSmsCount} 條隱藏驗證碼`)}
                </button>}
                {smsEntries.reverse().map((entry) => (
                  <SmsRelayCodeCard key={entry.id} entry={entry} locale={locale} tr={tr}
                    onCopy={() => onCopySms?.(entry.id) ?? Promise.reject()}
                    onDismiss={() => setHiddenSmsIds((ids) => [
                      ...ids.filter((id) => liveSmsEntries.some((item) => smsKey(item) === id)),
                      smsKey(entry)
                    ])} />
                ))}
              </div>
            ) : activeTab === 'recording' ? (
              recordingState?.recording || trialReport ? (
                <div className="login-status-rail__recording">
                  {trialReport && (
                    <section className="rec-trial login-status-rail__trial" aria-label={tr('试跑状态', 'Test run status', '試跑狀態')}>
                      <div role="status">
                        <div className="login-status-rail__recording-heading">
                          <strong>{tr('录制流程试跑', 'Recording test run', '錄製流程試跑')}</strong>
                          <span className={`login-status-rail__pill is-${trialTone}`}>{trialLabel}</span>
                        </div>
                        <div className="rec-trial__head">
                          <span className="rec-trial__progress">{tr('已通过 {passed}/{total} 步', '{passed}/{total} steps passed', '已通過 {passed}/{total} 步', { passed: trialPassed, total: trialReport.steps.length })}</span>
                          {trialReport.currentUrl && <span className="rec-trial__url" title={trialReport.currentUrl}>{trialReport.currentUrl}</span>}
                        </div>
                      </div>
                      {(trialReport.phase === 'finished' || trialReport.phase === 'paused') && !trialProgress?.running && onDismissTrial && (
                        <div>
                          <button
                            type="button"
                            className="login-status-rail__handled"
                            disabled={dismissingTrial}
                            onClick={async () => {
                              setActionError(null)
                              setDismissingTrial(true)
                              try {
                                await onDismissTrial(trialReport.startedAt)
                              } catch (error) {
                                setActionError(actionErrorMessage(error, tr('无法关闭试跑', 'Could not dismiss test run', '無法關閉試跑')))
                              } finally {
                                setDismissingTrial(false)
                              }
                            }}
                          >
                            <Eraser size={13} aria-hidden="true" />
                            {trialReport.phase === 'paused'
                              ? tr('结束试跑', 'End test run', '結束試跑')
                              : tr('清除结果', 'Clear result', '清除結果')}
                          </button>
                        </div>
                      )}
                      {(trialReport.failureReason || trialReport.blockedReason || trialReport.successCheck?.matched) && (
                        <div className={`rec-note ${trialReport.failureReason ? 'rec-note--error' : trialReport.successCheck?.matched ? 'rec-note--success' : 'rec-note--info'}`}>
                          <ShieldCheck size={15} aria-hidden="true" />
                          <span>{trialReport.failureReason || trialReport.blockedReason || tr('登录结果校验通过', 'Login verification passed', '登入結果校驗通過')}</span>
                        </div>
                      )}
                      <ol className="rec-trial__steps" aria-label={tr('试跑步骤', 'Test steps', '試跑步驟')}>
                        {trialReport.steps.map((step) => (
                          <li key={step.index} className={`rec-trial__step is-${step.status}`}>
                            <span className="rec-trial__dot" aria-hidden="true" />
                            <span className="rec-trial__index">{String(step.index + 1).padStart(2, '0')}</span>
                            <span className="rec-trial__label">{step.label}</span>
                            <span className="rec-trial__status">{{
                              pending: tr('待执行', 'Pending', '待執行'),
                              running: tr('执行中', 'Running', '執行中'),
                              success: tr('已通过', 'Passed', '已通過'),
                              failed: tr('失败', 'Failed', '失敗'),
                              manual: tr('需人工', 'Manual', '需人工'),
                              skipped: tr('跳过', 'Skipped', '略過')
                            }[step.status]}</span>
                            {step.detail && <span className="rec-trial__detail">{step.detail}</span>}
                          </li>
                        ))}
                      </ol>
                      {trialReport.phase === 'paused' && (
                        <p className="rec-trial__hint">{tr('完成网页中的人工操作后，在流程编辑器顶部点「继续试跑」。', 'After completing the action in the browser, select Continue test at the top of the flow editor.', '完成網頁中的人工操作後，在流程編輯器頂部點「繼續試跑」。')}</p>
                      )}
                      {trialReport.log.length > 0 && (
                        <details>
                          <summary>{tr('试跑日志', 'Test log', '試跑日誌')}</summary>
                          <ol className="rec-trial__log">{trialReport.log.slice(-60).map((line, index) => <li key={index}>{line}</li>)}</ol>
                        </details>
                      )}
                    </section>
                  )}
                  {recordingState?.recording && <div aria-live="polite">
                  <div className="login-status-rail__recording-heading">
                    <strong>{recordingState.siteName || tr('未命名站点', 'Unnamed site', '未命名站點')}</strong>
                    <span className="login-status-rail__pill is-running">{recordingState.recordingPaused ? tr('已暂停', 'Paused', '已暫停') : tr('录制中', 'Recording', '錄製中')}</span>
                  </div>
                  {recordingState.accountLabel && recordingState.accountLabel !== recordingState.siteName && <p className="login-status-rail__recording-account">{recordingState.accountLabel}</p>}
                  <section className="drawer-recipes is-recording" aria-label={tr('录制流程', 'Recorded flows', '錄製流程')}>
                    <header className="drawer-recipes__header"><div>
                      <span className={`drawer-recording-dot${recordingState.recordingPaused ? ' is-paused' : ''}`} aria-hidden="true" />
                      <strong>{tr('录制流程', 'Recorded flows', '錄製流程')}</strong>
                      <small className="drawer-recipes__count">{recordingState.recordingStepCount} {tr('步', 'steps', '步')} · {formatRecordingDuration(recordingState, recordingNow)}</small>
                    </div></header>
                    <div className="drawer-recording">
                      <p className="drawer-recording__hint">{recordingState.recordingPaused ? tr('录制已暂停。点击“继续录制”后，新的页面操作才会被记录。', 'Recording is paused. Resume before performing more page actions.', '錄製已暫停。點擊「繼續錄製」後，新的頁面操作才會被記錄。') : tr('浏览器已在前台。建议依次录入：用户名 → 密码 → 提交按钮。', 'The browser is in the foreground. Capture username, password, then submit.', '瀏覽器已在前景。建議依次錄入：使用者名稱 → 密碼 → 提交按鈕。')}</p>
                      {recordingDurationSeconds(recordingState, recordingNow) >= 300 && <p className="drawer-recording__status is-warning">{tr('录制已超过 5 分钟，是否仍在录制？如已完成，请点击“完成录制”。', 'Recording has run for more than 5 minutes. Select "Finish recording" when ready.', '錄製已超過 5 分鐘，是否仍在錄製？如已完成，請點擊「完成錄製」。')}</p>}
                      {recordingState.currentUrl.startsWith('http://') && <p className="drawer-recording__status">{tr('当前页面使用 HTTP，浏览器可能阻止自动填充；可使用下方复制账号/密码后手动粘贴。', 'This page uses HTTP, so autofill may be blocked. Copy credentials below and paste manually.', '目前頁面使用 HTTP，瀏覽器可能阻止自動填寫；可使用下方複製帳號/密碼後手動貼上。')}</p>}
                      {!recordingState.originTrusted && recordingState.currentOrigin && <div className="drawer-recording__status is-warning"><span>{tr(`当前域名 ${recordingState.currentOrigin} 尚未信任`, `This origin is not trusted yet: ${recordingState.currentOrigin}`, `目前網域 ${recordingState.currentOrigin} 尚未信任`)}</span><button type="button" disabled={recordingBusy || !onRecordingAction} onClick={() => void runRecordingAction('trust')}>{tr('信任当前域名', 'Trust origin', '信任目前網域')}</button></div>}
                      {recordingState.recordingSteps.length === 0 ? <div className="drawer-recording__empty"><span className="drawer-recording-dot" aria-hidden="true" /><span>{tr('等待第一步操作，捕捉后会自动出现在这里', 'Waiting for the first action; captured steps appear here.', '等待第一步操作，捕捉後會自動出現在這裡')}</span></div> : <ol className="drawer-recording__steps">{recordingState.recordingSteps.map((step, index) => <li key={step.id}><span className="drawer-recording__index">{String(index + 1).padStart(2, '0')}</span><strong>{recordingStepLabel(step, tr)}</strong><span className="drawer-recording__target">{step.selectorLabel ?? (step.type === 'acceptCertWarning' ? tr('浏览器证书提醒页', 'Browser certificate page', '瀏覽器憑證提醒頁') : '')}</span></li>)}</ol>}
                      {recordingState.recordingSteps.some((step) => step.type === 'acceptCertWarning') && <p className="drawer-recording__warning">{tr('此流程包含“跳过证书校验”，保存后会在流程列表显式标注。', 'This flow includes a certificate bypass and will be labeled after saving.', '此流程包含「略過憑證驗證」，儲存後會在流程清單明確標註。')}</p>}
                      {recordingError && <p className="drawer-recording__status is-warning" role="alert">{recordingError}</p>}
                      <div className="drawer-recording__actions"><div className="drawer-recording__actions-main">
                        <button type="button" className="drawer-recording-action" title={recordingState.recordingPaused ? tr('继续录制', 'Resume recording', '繼續錄製') : tr('暂停录制', 'Pause recording', '暫停錄製')} disabled={recordingBusy || !onRecordingAction} onClick={() => void runRecordingAction(recordingState.recordingPaused ? 'resume' : 'pause')}>{recordingState.recordingPaused ? <Play size={13} /> : <Pause size={13} />}<span className="drawer-recording-action__label">{recordingState.recordingPaused ? tr('继续录制', 'Resume', '繼續錄製') : tr('暂停', 'Pause', '暫停')}</span></button>
                        <button type="button" className="drawer-recording-action" title={tr('复制账号', 'Copy username', '複製帳號')} disabled={recordingBusy || !onRecordingAction} onClick={() => void runRecordingAction('username')}><UserRound size={13} /><span className="drawer-recording-action__label">{tr('复制账号', 'Copy username', '複製帳號')}</span></button>
                        <button type="button" className="drawer-recording-action" title={tr('复制密码', 'Copy password', '複製密碼')} disabled={recordingBusy || !onRecordingAction} onClick={() => void runRecordingAction('password')}><KeyRound size={13} /><span className="drawer-recording-action__label">{tr('复制密码', 'Copy password', '複製密碼')}</span></button>
                        <button type="button" className="drawer-recording-action" title={tr('撤销上一步', 'Undo last step', '撤銷上一步')} disabled={recordingBusy || !onRecordingAction || recordingState.recordingStepCount === 0} onClick={() => void runRecordingAction('undo')}><Undo2 size={13} /><span className="drawer-recording-action__label">{tr('撤销上一步', 'Undo', '撤銷上一步')}</span></button>
                      </div><div className="drawer-recording__actions-end">
                        <button type="button" className="drawer-recording-action drawer-recording-action--cancel" disabled={recordingBusy || !onRecordingAction} onClick={() => void runRecordingAction('cancel')}><X size={13} /><span className="drawer-recording-action__label">{tr('取消录制', 'Cancel recording', '取消錄製')}</span></button>
                        <button type="button" className="drawer-recording-action drawer-recording-action--finish" disabled={recordingBusy || !onRecordingAction} onClick={() => void runRecordingAction('finish')}><Square size={11} /><span className="drawer-recording-action__label">{tr('完成录制', 'Finish recording', '完成錄製')}</span></button>
                      </div></div>
                    </div>
                  </section>
                  </div>}
                </div>
              ) : (
                <div className="login-status-rail__empty"><CircleDashed size={22} aria-hidden="true" /><p>{tr('当前没有正在进行的录制。', 'No recording is in progress.', '目前沒有進行中的錄製。')}</p></div>
              )
            ) : <>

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
                  '搜站点 / IP / 账号 / 分组 / 原因',
                  'Search site / IP / account / group / reason',
                  '搜站點 / IP / 帳號 / 分組 / 原因'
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
              {CHIP_ORDER.filter((bucket) => counts[bucket] > 0 || filter === bucket).map((bucket) => (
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

            {onConfirmComplete && visibleManualIds.length >= 2 ? (
              <div className="login-status-rail__bulk-mark">
                <label>
                  <input type="checkbox" checked={allVisibleManualSelected} disabled={markingComplete || visibleManualIds.length === 0} onChange={(event) => setSelectedManualIds((current) => {
                    const next = new Set(current)
                    for (const id of visibleManualIds) event.target.checked ? next.add(id) : next.delete(id)
                    return next
                  })} />
                  {tr('全选当前需人工', 'Select visible manual records', '全選目前需人工')}
                </label>
                <button type="button" className="login-status-rail__handled" disabled={markingComplete || selectedManualRows.length === 0} onClick={() => void markSelectedComplete()}>
                  {markingComplete ? tr('正在标记…', 'Marking…', '正在標記…') : tr(`标记已完成（${selectedManualRows.length}）`, `Mark complete (${selectedManualRows.length})`, `標記已完成（${selectedManualRows.length}）`)}
                </button>
              </div>
            ) : null}

            {filteredRows.length === 0 ? (
              emptyState
            ) : (
              <ul
                ref={listRef}
                className="login-status-rail__list login-status-rail__list--comfy"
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
                {settledRows.length > 0 ? (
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
                          `已结束 · ${settledRows.length}`,
                          `Finished · ${settledRows.length}`,
                          `已結束 · ${settledRows.length}`
                        )}
                      </span>
                      <span className="login-status-rail__group-summary">
                        {tr(
                          `● 已登录 ${settledOkCount}${settledIdleCount > 0 ? ` · 未登录 ${settledIdleCount}` : ''}`,
                          `● Signed in ${settledOkCount}${settledIdleCount > 0 ? ` · not signed in ${settledIdleCount}` : ''}`,
                          `● 已登入 ${settledOkCount}${settledIdleCount > 0 ? ` · 未登入 ${settledIdleCount}` : ''}`
                        )}
                      </span>
                      <span className="login-status-rail__group-action">
                        {finishedOpen
                          ? tr('收起', 'Collapse', '收起')
                          : tr('展开', 'Expand', '展開')}
                      </span>
                    </button>
                  </li>
                ) : null}
                {showSettledRows.map(renderRow)}
              </ul>
            )}

            {isBatchActive || pending >= 2 ? (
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
                        : tr(
                            `重试未完成（${pending}）`,
                            `Retry unfinished (${pending})`,
                            `重試未完成（${pending}）`
                          )}
                    </button>
                  )}
                </div>
              </footer>
            ) : null}
            </>}
            </div>
          </>
        ) : null}
      </aside>
    </>
  )

  if (drawerMode) return open ? createPortal(content, document.body) : null
  return <div className={shellClass}>{content}</div>
}
