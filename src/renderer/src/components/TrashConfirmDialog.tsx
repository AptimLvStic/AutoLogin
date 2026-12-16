import { useEffect, useState } from 'react'
import { KeyRound, LogIn, RotateCcw, Trash2, UserRound } from 'lucide-react'
import { useI18n } from '../i18n'
import { ConfirmPanel } from './Modal'

export interface TrashConfirmDialogProps {
  /** 是否展示；为 false 时不渲染任何节点。 */
  open: boolean
  /** 列表上方的对象说明（例如「3 个账号」），为空时回退到通用文案。 */
  accountLabel: string
  /** 每个待移入回收站账号的展示文案（名称 + 用户名）。 */
  titles: string[]
  clearSession: boolean
  clearSessionDisabled?: boolean
  onToggleClearSession: (next: boolean) => void
  busy?: boolean
  onConfirm: () => void
  onClose: () => void
}

/**
 * 移入回收站确认面板（v1.0.19 需求七）。纯受控：不取数、不保存，
 * 删除/恢复仍由调用方走既有 accounts.delete / restore API。
 */
export function TrashConfirmDialog({
  open,
  accountLabel,
  titles,
  clearSession,
  clearSessionDisabled = false,
  onToggleClearSession,
  busy = false,
  onConfirm,
  onClose
}: TrashConfirmDialogProps): React.JSX.Element | null {
  const { tr } = useI18n()

  if (!open) return null

  const countLabel = tr(`${titles.length} 个账号`, `${titles.length} accounts`, `${titles.length} 個帳號`)

  return (
    <ConfirmPanel
      title={tr('移入回收站', 'Move to Trash', '移至資源回收桶')}
      subtitle={tr(
        '从当前列表移除，30 天内可随时恢复',
        'Removed from this list — restorable anytime within 30 days',
        '從目前清單移除，30 天內可隨時還原'
      )}
      icon={<Trash2 size={18} strokeWidth={2.2} />}
      danger
      busy={busy}
      confirmLabel={tr('移入回收站', 'Move to Trash', '移至資源回收桶')}
      confirmIcon={<Trash2 size={14} aria-hidden="true" />}
      autofocusConfirm
      onConfirm={onConfirm}
      onClose={onClose}
    >
      <div className="trash-dialog__list-head">
        <span className="trash-dialog__list-label">
          {accountLabel || tr('待移入回收站的账号', 'Accounts to move to trash', '將移至回收桶的帳號')}
        </span>
        <span className="trash-dialog__count">{countLabel}</span>
      </div>

      {titles.length === 0 ? (
        <p className="trash-dialog__empty">{tr('没有选中的账号', 'No accounts selected', '未選取帳號')}</p>
      ) : (
        <div className="trash-dialog__list" role="list">
          {titles.map((title, index) => (
            <div className="trash-dialog__row" role="listitem" key={`${index}-${title}`}>
              <span className="trash-dialog__row-icon" aria-hidden="true">
                <UserRound size={14} />
              </span>
              <span className="trash-dialog__row-text">{title}</span>
            </div>
          ))}
        </div>
      )}

      <ul className="trash-dialog__notes">
        <li className="trash-dialog__note">
          <KeyRound size={13} aria-hidden="true" />
          <span>{tr('保留操作日志与 2FA 密钥', 'Keeps activity logs and 2FA secrets', '保留操作日誌與 2FA 金鑰')}</span>
        </li>
        <li className="trash-dialog__note">
          <LogIn size={13} aria-hidden="true" />
          <span>{tr('保留账号会话与登录记录', 'Keeps account sessions and sign-in history', '保留帳號工作階段與登入紀錄')}</span>
        </li>
        <li className="trash-dialog__note">
          <RotateCcw size={13} aria-hidden="true" />
          <span>{tr('30 天内可随时回到当前列表', 'Back in this list anytime within 30 days', '30 天內可隨時回到目前清單')}</span>
        </li>
      </ul>

      <label className="trash-dialog__check">
        <input
          type="checkbox"
          className="trash-dialog__checkbox"
          checked={clearSession}
          disabled={busy || clearSessionDisabled}
          onChange={(event) => onToggleClearSession(event.target.checked)}
        />
        <span>{clearSessionDisabled
          ? tr('登录进行中，暂不能清除浏览器会话', 'Browser sessions cannot be cleared during sign-in', '登入進行中，暫不能清除瀏覽器工作階段')
          : tr('同时清除浏览器会话', 'Also clear browser sessions', '同時清除瀏覽器工作階段')}</span>
      </label>
    </ConfirmPanel>
  )
}

export interface TrashUndoToastProps {
  message: string
  /** 倒计时秒数，默认 10s；归零后调用 onDismiss。 */
  seconds?: number
  onUndo: () => void
  onDismiss: () => void
}

/**
 * 删除成功后的撤销提示（v1.0.19 需求七）。倒计时归零自动收起，
 * 点「撤销」由调用方走 accounts.restore/restoreMany。
 */
export function TrashUndoToast({ message, seconds = 10, onUndo, onDismiss }: TrashUndoToastProps): React.JSX.Element {
  const { tr } = useI18n()
  const [remaining, setRemaining] = useState(seconds)

  useEffect(() => {
    setRemaining(seconds)
  }, [seconds])

  useEffect(() => {
    if (remaining <= 0) {
      onDismiss()
      return
    }
    const timer = window.setTimeout(() => setRemaining((value) => value - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [remaining, onDismiss])

  return (
    <div className="trash-undo-toast" role="status" aria-live="polite">
      <span className="trash-undo-toast__message">{message}</span>
      <span className="trash-undo-toast__count" aria-hidden="true">
        {remaining}s
      </span>
      <button type="button" className="trash-undo-toast__action" onClick={onUndo}>
        {tr('撤销', 'Undo', '復原')}
      </button>
    </div>
  )
}
