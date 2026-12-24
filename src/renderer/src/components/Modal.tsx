import { useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Info, X } from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'
import { useI18n } from '../i18n'
import { useFocusTrap } from './useFocusTrap'

export function Modal({
  title,
  eyebrow,
  children,
  onClose,
  width = '560px',
  className = '',
  placement = 'center',
  busy = false,
  closeWhileBusy = false
}: {
  title: string
  eyebrow?: string
  children: React.ReactNode
  onClose: () => void
  width?: string
  className?: string
  placement?: 'center' | 'right'
  busy?: boolean
  closeWhileBusy?: boolean
}): React.JSX.Element {
  const { tr } = useI18n()
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const closeEnabled = !busy || closeWhileBusy
  const requestClose = (): void => {
    if (closeEnabled) onClose()
  }

  useFocusTrap(panelRef, { onEscape: requestClose })

  return createPortal(
    <div
      className={`modal-layer${placement === 'right' ? ' modal-layer--drawer' : ''}`}
      role="presentation"
    >
      <button
        type="button"
        className="modal-backdrop"
        aria-label={tr('关闭', 'Close', '關閉')}
        onClick={requestClose}
        disabled={!closeEnabled}
      />
      <div
        className={'modal-panel ' + className}
        style={{ '--modal-width': width } as React.CSSProperties}
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-labelledby={titleId}
        ref={panelRef}
      >
        <header className="modal-header">
          <div>
            {eyebrow && <span className="eyebrow">{eyebrow}</span>}
            <h2 id={titleId}>{title}</h2>
          </div>
          <button
            className="icon-button"
            onClick={requestClose}
            disabled={!closeEnabled}
            aria-label={tr('关闭', 'Close', '關閉')}
          >
            <X size={18} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body
  )
}

export interface ConfirmPanelProps {
  title: string
  /** 头部标题下的第二行说明（可省略）。 */
  subtitle?: string
  /** 无 children 时显示在正文区的说明文字。 */
  description?: string
  /** 头部图标徽标；默认按 danger 使用警告/信息图标。 */
  icon?: React.ReactNode
  danger?: boolean
  confirmLabel?: string
  confirmIcon?: React.ReactNode
  onConfirm: () => void
  onClose: () => void
  busy?: boolean
  closeWhileBusy?: boolean
  /** 打开时把焦点放到确认按钮（危险操作默认落在取消上更安全，按需开启）。 */
  autofocusConfirm?: boolean
  children?: React.ReactNode
  width?: string
}

/**
 * 统一确认弹窗外壳：头部（徽标 + 标题 + 副标题）、正文、底部（快捷键提示 + 取消/确认）。
 * 「移入回收站」与「关闭两步验证」等确认弹窗共用，避免两套视觉。
 */
export function ConfirmPanel({
  title,
  subtitle,
  description,
  icon,
  danger = false,
  confirmLabel,
  confirmIcon,
  onConfirm,
  onClose,
  busy = false,
  closeWhileBusy = false,
  autofocusConfirm = false,
  children,
  width = '432px'
}: ConfirmPanelProps): React.JSX.Element {
  const { tr } = useI18n()
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const subtitleId = useId()
  const label = confirmLabel ?? tr('确认', 'Confirm', '確認')
  const closeEnabled = !busy || closeWhileBusy
  const requestClose = (): void => {
    if (closeEnabled) onClose()
  }

  useFocusTrap(panelRef, { onEscape: requestClose })

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
    // 焦点在可交互元素上时交给原生行为，避免同一次按键触发两次确认。
    if (
      event.target instanceof HTMLElement &&
      event.target.closest('button, a, input, select, textarea, [contenteditable="true"]')
    ) {
      return
    }
    event.preventDefault()
    if (!busy) onConfirm()
  }

  return createPortal(
    <div className="confirm-layer" role="presentation">
      <button
        type="button"
        className="confirm-backdrop"
        aria-label={tr('关闭', 'Close', '關閉')}
        onClick={requestClose}
        tabIndex={-1}
      />
      <div
        className="confirm-panel"
        style={{ '--confirm-width': width } as React.CSSProperties}
        role="dialog"
        aria-modal="true"
        aria-busy={busy}
        aria-labelledby={titleId}
        aria-describedby={subtitle ? subtitleId : undefined}
        ref={panelRef}
        onKeyDown={handleKeyDown}
      >
        <header className="confirm-panel__header">
          <span
            className={`confirm-panel__badge${danger ? ' is-danger' : ''}`}
            aria-hidden="true"
          >
            {icon ??
              (danger ? (
                <AlertTriangle size={18} strokeWidth={2.2} />
              ) : (
                <Info size={18} strokeWidth={2.2} />
              ))}
          </span>
          <div className="confirm-panel__heading">
            <h2 className="confirm-panel__title" id={titleId}>
              {title}
            </h2>
            {subtitle && (
              <p className="confirm-panel__subtitle" id={subtitleId}>
                {subtitle}
              </p>
            )}
          </div>
          <button
            type="button"
            className="icon-button confirm-panel__close"
            onClick={requestClose}
            disabled={!closeEnabled}
            aria-label={tr('关闭', 'Close', '關閉')}
          >
            <X size={16} />
          </button>
        </header>

        <div className="confirm-panel__body">
          {children ?? (description ? (
            <p className="confirm-panel__description">{description}</p>
          ) : null)}
        </div>

        <footer className="confirm-panel__footer">
          <span className="confirm-panel__hint">
            <kbd>Esc</kbd> {tr('取消', 'Cancel', '取消')} · <kbd>Enter</kbd>{' '}
            {tr('确认', 'Confirm', '確認')}
          </span>
          <div className="confirm-panel__actions">
            <button
              type="button"
              className="button button--ghost"
              onClick={requestClose}
              disabled={!closeEnabled}
            >
              {busy && closeWhileBusy
                ? tr('关闭', 'Close', '關閉')
                : tr('取消', 'Cancel', '取消')}
            </button>
            <button
              type="button"
              className={`button ${
                danger ? 'button--danger' : 'button--primary'
              }${busy ? ' is-loading' : ''}`}
              onClick={onConfirm}
              disabled={busy}
              aria-busy={busy}
              data-autofocus={autofocusConfirm ? true : undefined}
            >
              {busy ? (
                <LoadingSpinner size={14} />
              ) : (
                confirmIcon
              )}
              {busy ? tr('处理中…', 'Working…', '處理中…') : label}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  )
}

export function ConfirmDialog({
  title,
  subtitle,
  description,
  confirmLabel,
  danger = false,
  icon,
  onConfirm,
  onClose,
  busy = false,
  closeWhileBusy = false
}: {
  title: string
  subtitle?: string
  description: string
  confirmLabel?: string
  danger?: boolean
  icon?: React.ReactNode
  onConfirm: () => void
  onClose: () => void
  busy?: boolean
  closeWhileBusy?: boolean
}): React.JSX.Element {
  return (
    <ConfirmPanel
      title={title}
      subtitle={subtitle}
      description={description}
      confirmLabel={confirmLabel}
      danger={danger}
      icon={icon}
      onConfirm={onConfirm}
      onClose={onClose}
      busy={busy}
      closeWhileBusy={closeWhileBusy}
    />
  )
}
