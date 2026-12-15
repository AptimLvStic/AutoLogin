import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Notify } from './Toast'
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  History,  RotateCcw,
  Trash2
} from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'
import type {
  AccountWithSite,
  CredentialHistoryEntry,
  CredentialHistoryField,
  CredentialHistoryReveal
} from '@shared/types'
import { useI18n } from '../i18n'
import { ConfirmDialog, Modal } from './Modal'

type ConfirmAction = 'restore' | 'delete' | 'clear'

export function CredentialHistoryDialog({
  accountId,
  onClose,
  onRestored,
  notify
}: {
  accountId: string
  onClose: () => void
  onRestored: (account: AccountWithSite) => void
  notify: Notify
}): React.JSX.Element {
  const { tr, formatDate } = useI18n()
  const [entries, setEntries] = useState<CredentialHistoryEntry[]>([])
  const [selectedId, setSelectedId] = useState('current')
  const [reveal, setReveal] = useState<CredentialHistoryReveal | null>(null)
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [copiedField, setCopiedField] = useState<CredentialHistoryField | null>(null)
  const [error, setError] = useState('')

  const selectedEntry = useMemo(
    () => entries.find((entry) => entry.id === selectedId) ?? entries[0],
    [entries, selectedId]
  )
  const historicalCount = entries.filter((entry) => !entry.current).length

  const loadHistory = useCallback(async (): Promise<void> => {
    setLoading(true)
    setError('')
    try {
      const nextEntries = await window.autologin.accounts.listCredentialHistory(accountId)
      setEntries(nextEntries)
      setSelectedId((current) =>
        nextEntries.some((entry) => entry.id === current)
          ? current
          : nextEntries[0]?.id ?? 'current'
      )
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : tr('读取历史记录失败', 'Could not load history.', '讀取歷史記錄失敗')
      )
    } finally {
      setLoading(false)
    }
  }, [accountId, tr])

  useEffect(() => {
    void loadHistory()
  }, [loadHistory])

  function selectEntry(entry: CredentialHistoryEntry): void {
    setSelectedId(entry.id)
    setReveal(null)
    setCopiedField(null)
    setError('')
  }

  async function toggleReveal(): Promise<void> {
    if (!selectedEntry) return
    if (reveal) {
      setReveal(null)
      setCopiedField(null)
      return
    }
    setBusy(true)
    setError('')
    try {
      setReveal(
        await window.autologin.accounts.revealCredentialHistory(
          accountId,
          selectedEntry.id
        )
      )
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : tr('无法显示历史凭据', 'Could not reveal credentials.', '無法顯示歷史憑據')
      )
    } finally {
      setBusy(false)
    }
  }

  async function copyField(
    field: CredentialHistoryField,
    value: string
  ): Promise<void> {
    if (!value) return
    try {
      await window.autologin.clipboard.writeSecret(value)
      setCopiedField(field)
      window.setTimeout(() => {
        setCopiedField((current) => (current === field ? null : current))
      }, 1400)
      notify('success', tr('已复制到剪贴板', 'Copied to the clipboard.', '已複製到剪貼簿'))
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : tr('无法写入剪贴板', 'Could not write to the clipboard.', '無法寫入剪貼簿')
      )
    }
  }

  async function confirmSelectedAction(): Promise<void> {
    if (!confirmAction) return
    setBusy(true)
    setError('')
    try {
      if (confirmAction === 'clear') {
        await window.autologin.accounts.clearCredentialHistory(accountId)
        notify(
          'success',
          tr('账号密码历史已全部删除', 'Credential history cleared.', '帳號密碼歷史已全部刪除')
        )
      } else {
        if (!selectedEntry || selectedEntry.current) {
          throw new Error(tr('当前账号密码版本不能执行此操作', 'This action is unavailable for the current version.', '目前帳號密碼版本不能執行此操作'))
        }
        if (confirmAction === 'restore') {
          const restored = await window.autologin.accounts.restoreCredentialHistory(
            accountId,
            selectedEntry.id
          )
          onRestored(restored)
          notify(
            'success',
            tr('历史账号密码已还原', 'Credentials restored.', '歷史帳號密碼已還原')
          )
        } else {
          await window.autologin.accounts.deleteCredentialHistory(
            accountId,
            selectedEntry.id
          )
          notify(
            'success',
            tr('历史记录已删除', 'History entry deleted.', '歷史記錄已刪除')
          )
        }
      }
      setConfirmAction(null)
      setReveal(null)
      setCopiedField(null)
      await loadHistory()
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : tr('操作失败', 'The operation failed.', '操作失敗')
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <Modal
        title={tr('账号密码历史', 'Credential history', '帳號密碼歷史')}
        onClose={() => {
          if (!busy) onClose()
        }}
        width="720px"
        className="credential-history-modal"
      >
        <div className="credential-history-intro">
          <span className="credential-history-count">
            <History size={14} />
            {tr(
              `${historicalCount} 个历史版本`,
              `${historicalCount} historical version${historicalCount === 1 ? '' : 's'}`,
              `${historicalCount} 個歷史版本`
            )}
          </span>
          <span className="credential-history-intro__hint">
            {tr(
              '仅记录用户名和密码发生变化前的版本',
              'Only versions saved before a username or password change are recorded.',
              '僅記錄使用者名稱和密碼發生變更前的版本'
            )}
          </span>
        </div>

        <div className="credential-history-list" role="listbox">
          {entries.map((entry) => (
            <div
              key={entry.id}
              className={`credential-history-item${
                entry.id === selectedEntry?.id ? ' is-selected' : ''
              }`}
              role="option"
              aria-selected={entry.id === selectedEntry?.id}
              tabIndex={0}
              onClick={() => selectEntry(entry)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return
                event.preventDefault()
                selectEntry(entry)
              }}
            >
              <span className="credential-history-item__time">
                {formatTimestamp(entry, formatDate)}
              </span>
              <span className="credential-history-item__chips">
                {entry.current && (
                  <span className="credential-history-chip credential-history-chip--current">
                    {tr('当前', 'Current', '目前')}
                  </span>
                )}
                {entry.changedFields.length > 0 ? (
                  <span className="credential-history-chip">
                    {tr(
                      `变更：${formatChangedFields(entry.changedFields, tr)}`,
                      `Changed: ${formatChangedFields(entry.changedFields, tr)}`,
                      `變更：${formatChangedFields(entry.changedFields, tr)}`
                    )}
                  </span>
                ) : (
                  !entry.current && (
                    <span className="credential-history-chip">
                      {tr('初始版本', 'Initial version', '初始版本')}
                    </span>
                  )
                )}
              </span>
              <span className="credential-history-item__age">
                {formatCredentialAge(
                  entry,
                  tr,
                  entry.validUntil ?? new Date().toISOString()
                )}
              </span>
            </div>
          ))}
          {loading && (
            <div className="credential-history-loading" role="status">
              <LoadingSpinner size={16} />
              {tr('正在读取…', 'Loading…', '正在讀取…')}
            </div>
          )}
        </div>

        {!loading && historicalCount === 0 && (
          <p className="credential-history-note">
            {tr(
              '还没有历史版本：改动用户名或密码后，改动前的版本会自动记录在这里。',
              'No history yet: once you change the username or password, the previous version is kept here.',
              '還沒有歷史版本：變更使用者名稱或密碼後，變更前的版本會自動記錄在這裡。'
            )}
          </p>
        )}

        <section className="credential-history-detail">
          <div className="credential-history-detail__head">
            <span>{tr('选中的版本', 'Selected version', '選取的版本')}</span>
            <span className="credential-history-detail__time">
              {selectedEntry ? formatTimestamp(selectedEntry, formatDate) : '—'}
            </span>
          </div>
          {reveal ? (
            <div className="credential-history-detail__fields">
              <div className="credential-history-field">
                <span>{tr('用户名', 'Username', '使用者名稱')}</span>
                <div className="credential-history-field__value">
                  <code>{reveal.username || '—'}</code>
                  <button
                    type="button"
                    className="icon-button credential-history-field__copy"
                    onClick={() => void copyField('username', reveal.username)}
                    disabled={!reveal.username}
                    aria-label={tr('复制用户名', 'Copy username', '複製使用者名稱')}
                    title={tr('复制用户名', 'Copy username', '複製使用者名稱')}
                  >
                    {copiedField === 'username' ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
              </div>
              <div className="credential-history-field">
                <span>{tr('密码', 'Password', '密碼')}</span>
                <div className="credential-history-field__value">
                  <code>{reveal.password || '—'}</code>
                  <button
                    type="button"
                    className="icon-button credential-history-field__copy"
                    onClick={() => void copyField('password', reveal.password)}
                    disabled={!reveal.password}
                    aria-label={tr('复制密码', 'Copy password', '複製密碼')}
                    title={tr('复制密码', 'Copy password', '複製密碼')}
                  >
                    {copiedField === 'password' ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <p className="credential-history-detail__idle">
              {busy ? <LoadingSpinner size={15} /> : <Eye size={15} />}
              {busy
                ? tr('正在读取…', 'Loading…', '正在讀取…')
                : tr(
                    '点「显示」查看这一版保存的用户名和密码',
                    'Use Show to read the username and password saved in this version.',
                    '點「顯示」查看這一版儲存的使用者名稱和密碼'
                  )}
            </p>
          )}
        </section>

        {error && <p className="form-error">{error}</p>}

        <div className="credential-history-actions">
          <button
            type="button"
            className="button button--ghost button--small credential-history-actions__clear"
            onClick={() => setConfirmAction('clear')}
            disabled={busy || loading || historicalCount === 0}
          >
            <Trash2 size={14} />
            {tr('全部删除', 'Delete all', '全部刪除')}
          </button>
          <div className="credential-history-actions__main">
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => void toggleReveal()}
              disabled={busy || loading || !selectedEntry}
            >
              {reveal ? <EyeOff size={14} /> : <Eye size={14} />}
              {reveal ? tr('隐藏', 'Hide', '隱藏') : tr('显示', 'Show', '顯示')}
            </button>
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => setConfirmAction('delete')}
              disabled={busy || loading || !selectedEntry || selectedEntry.current}
            >
              <Trash2 size={14} />
              {tr('删除', 'Delete', '刪除')}
            </button>
            <button
              type="button"
              className="button button--primary button--small"
              onClick={() => setConfirmAction('restore')}
              disabled={busy || loading || !selectedEntry || selectedEntry.current}
            >
              <RotateCcw size={14} />
              {tr('还原', 'Restore', '還原')}
            </button>
          </div>
        </div>
      </Modal>

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction === 'restore'
              ? tr('还原这组账号密码？', 'Restore these credentials?', '還原這組帳號密碼？')
              : confirmAction === 'delete'
                ? tr('删除这条历史记录？', 'Delete this history entry?', '刪除這條歷史記錄？')
                : tr('删除全部历史记录？', 'Delete all history entries?', '刪除全部歷史記錄？')
          }
          description={
            confirmAction === 'restore'
              ? tr(
                  '当前账号密码也会保存为一个历史版本，然后恢复为所选版本。',
                  'The current credentials are saved as a new history version before restoring the selected version.',
                  '目前帳號密碼也會儲存為一個歷史版本，然後還原為所選版本。'
                )
              : confirmAction === 'delete'
                ? tr(
                    '该历史版本会被永久删除，此操作不可撤销。',
                    'This historical version will be permanently deleted.',
                    '該歷史版本會被永久刪除，此操作無法復原。'
                  )
                : tr(
                    '所有历史账号密码版本都会被永久删除，当前账号密码不受影响。',
                    'All historical credential versions will be permanently deleted. The current credentials are not affected.',
                    '所有歷史帳號密碼版本都會被永久刪除，目前帳號密碼不受影響。'
                  )
          }
          confirmLabel={
            confirmAction === 'restore'
              ? tr('还原', 'Restore', '還原')
              : tr('删除', 'Delete', '刪除')
          }
          danger={confirmAction !== 'restore'}
          busy={busy}
          onConfirm={() => void confirmSelectedAction()}
          onClose={() => {
            if (!busy) setConfirmAction(null)
          }}
        />
      )}
    </>
  )
}

function formatTimestamp(
  entry: CredentialHistoryEntry,
  formatDate: ReturnType<typeof useI18n>['formatDate']
): string {
  return formatDate(entry.validUntil ?? entry.validFrom, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function formatChangedFields(
  fields: CredentialHistoryField[],
  tr: ReturnType<typeof useI18n>['tr']
): string {
  if (fields.length === 0) return '—'
  return fields
    .map((field) =>
      field === 'username' ? tr('用户名', 'Username', '使用者名稱') : tr('密码', 'Password', '密碼')
    )
    .join(tr('、', ', ', '、'))
}

function formatCredentialAge(
  entry: CredentialHistoryEntry,
  tr: ReturnType<typeof useI18n>['tr'],
  endValue: string
): string {
  const start = Date.parse(entry.validFrom)
  const end = Date.parse(endValue)
  const duration = formatDuration(
    Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0,
    tr
  )
  return entry.current
    ? tr(`已使用 ${duration}`, `In use ${duration}`, `已使用 ${duration}`)
    : tr(`存在 ${duration}`, `Kept ${duration}`, `存在 ${duration}`)
}

function formatDuration(milliseconds: number, tr: ReturnType<typeof useI18n>['tr']): string {
  const minutes = Math.floor(milliseconds / 60_000)
  if (minutes < 1) return tr('不到1分钟', 'less than a minute', '不到1分鐘')
  if (minutes < 60) return tr(`${minutes}分钟`, `${minutes} min`, `${minutes}分鐘`)
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return tr(`${hours}小时`, `${hours} hr`, `${hours}小時`)
  const days = Math.floor(hours / 24)
  if (days < 30) return tr(`${days}天`, `${days} days`, `${days}天`)
  const months = Math.floor(days / 30)
  if (months < 12) return tr(`${months}个月`, `${months} months`, `${months}個月`)
  return tr(`${Math.floor(months / 12)}年`, `${Math.floor(months / 12)} yr`, `${Math.floor(months / 12)}年`)
}
