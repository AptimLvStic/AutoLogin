import {
  ChevronDown,
  Copy,
  Download,
  Layers3,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload
} from 'lucide-react'
import { useRef } from 'react'
import type { OtpCode, OtpConfig } from '@shared/types'
import { useI18n } from '../i18n'
import { InfoTip } from './InfoTip'
import type { OtpBackupControls } from './OtpSecretEditor'
import { LoadingSpinner } from './LoadingSpinner'
import { OtpVerification } from './OtpVerification'

/** 两步验证卡片的状态词：抽屉与统一账号弹框共用同一套（已启用 / 待保存 / 未设置）。 */
export type OtpCardStatus = 'enabled' | 'pending' | 'unset'

export interface OtpCardSecretControls {
  busy: boolean
  copyBusy?: boolean
  shown: boolean
  value: string
  onToggle(): void
  onCopy(): void
}

export type OtpCardBackupControls = OtpBackupControls & {
  mode?: 'export' | 'import' | null
}

export interface OtpCardQrControls {
  busy: boolean
  onShow(): void
}

const STATUS_LABEL: Record<OtpCardStatus, [string, string, string]> = {
  enabled: ['已启用', 'Enabled', '已啟用'],
  pending: ['待保存', 'Unsaved', '待儲存'],
  unset: ['未设置', 'Not set', '未設定']
}

/**
 * 两步验证卡片：头部（标题 + 状态徽标 + 折叠）与正文（副标题 + 动态码 + 密钥 + 更换/关闭）
 * 抽成一颗组件，账号抽屉和「编辑统一账号」弹框用完全相同的结构、文案和尺寸。
 * 编辑态由调用方以 editor 传入共用的 OtpSecretEditor，保证两处功能一致。
 * 副标题只在收起时挂在标题下，展开后移到正文首行，头部始终只有四项。
 */
export function OtpCard({
  open,
  onToggle,
  collapsible = true,
  status,
  subtitle,
  config,
  configTouched = false,
  live,
  unavailable,
  onCopyCode,
  secret,
  inheritedLabel,
  onEdit,
  onDisable,
  editor,
  backup,
  qr,
  infoTitle,
  className = '',
  sectionProps
}: {
  open: boolean
  onToggle(): void
  /** 为 false 时不显示折叠交互，始终展开。 */
  collapsible?: boolean
  status: OtpCardStatus
  subtitle: React.ReactNode
  config: OtpConfig
  configTouched?: boolean
  live: OtpCode | null
  unavailable?: React.ComponentProps<typeof OtpVerification>['unavailable']
  onCopyCode?(): void
  secret?: OtpCardSecretControls
  inheritedLabel?: string
  onEdit?(): void
  onDisable?(): void
  /** 编辑态面板；给了就显示在卡片里。 */
  editor?: React.ReactNode
  backup?: OtpCardBackupControls
  qr?: OtpCardQrControls
  infoTitle: string
  className?: string
  sectionProps?: React.HTMLAttributes<HTMLElement>
}): React.JSX.Element {
  const { tr } = useI18n()
  const importInputRef = useRef<HTMLInputElement>(null)
  const expanded = collapsible ? open : true
  const configured = expanded && !editor && status !== 'unset'
  const backupExportBusy = Boolean(backup?.busy && backup.mode !== 'import')
  const backupImportBusy = Boolean(backup?.busy && backup.mode !== 'export')
  const [label, labelEn, labelTw] = STATUS_LABEL[status]
  const headerContent = (
    <>
      <span className="otp-card__mark">
        <ShieldCheck size={15} />
      </span>
      <span className="otp-card__titles">
        <strong>{tr('两步验证', 'Two-step verification', '兩步驗證')}</strong>
        {!expanded && <small>{subtitle}</small>}
      </span>
      <span className={'otp-card__badge is-' + status}>{tr(label, labelEn, labelTw)}</span>
      {collapsible && <ChevronDown size={14} className="otp-card__chevron" />}
    </>
  )

  return (
    <section
      {...sectionProps}
      className={'otp-card' + (expanded ? ' is-open' : '') + (className ? ' ' + className : '')}
      aria-label={tr('两步验证', 'Two-step verification', '兩步驗證')}
    >
      <div className="otp-card__head">
        {collapsible ? (
          <button
            type="button"
            className="otp-card__toggle"
            aria-expanded={open}
            onClick={onToggle}
          >
            {headerContent}
          </button>
        ) : (
          <div className="otp-card__toggle is-static">{headerContent}</div>
        )}
      </div>

      {expanded && (
        <div className="otp-card__body">
          <p className="otp-card__subtitle">
            <span>{subtitle}</span>
            <span className="otp-card__info">
              <InfoTip>
                {infoTitle}
              </InfoTip>
            </span>
          </p>

          {configured && (
            <>
              <OtpVerification
                live={live}
                unavailable={unavailable}
                config={config}
                configTouched={configTouched}
                onCopyCode={onCopyCode}
              />

              {secret && (
                <div className="otp-card__secret">
                  <span className="otp-card__secret-label">{tr('密钥', 'Secret', '密鑰')}</span>
                  <code className={'otp-card__secret-box' + (secret.shown ? ' is-revealed' : '')}>
                    {secret.shown && secret.value ? secret.value : '••••••••••••'}
                  </code>
                  <button
                    type="button"
                    className={`otp-card__link${secret.busy ? ' is-loading' : ''}`}
                    onClick={secret.onToggle}
                    disabled={secret.busy || secret.copyBusy}
                    aria-busy={secret.busy}
                  >
                    {secret.busy && <LoadingSpinner size={12} />}
                    {secret.busy
                      ? tr('读取中…', 'Loading…', '讀取中…')
                      : secret.shown
                        ? tr('隐藏', 'Hide', '隱藏')
                        : tr('显示', 'Show', '顯示')}
                  </button>
                  <button
                    type="button"
                    className="otp-card__icon"
                    onClick={secret.onCopy}
                    disabled={secret.busy || secret.copyBusy}
                    aria-busy={secret.copyBusy}
                    aria-label={
                      secret.copyBusy
                        ? tr('正在复制密钥', 'Copying secret', '正在複製密鑰')
                        : tr('复制密钥', 'Copy secret', '複製密鑰')
                    }
                  >
                    {secret.copyBusy ? <LoadingSpinner size={12} /> : <Copy size={12} />}
                  </button>
                  <small className="otp-card__secret-hint">
                    {secret.shown
                      ? tr('明文只留在内存，收起即清空', 'Shown from memory only', '明文只留在記憶體，收起即清空')
                      : tr('已加密保存，需要时可查看', 'Encrypted locally; view on demand', '已加密儲存，需要時可檢視')}
                  </small>
                </div>
              )}

              {inheritedLabel ? (
                <p className="account-otp__inherited">
                  <Layers3 size={13} aria-hidden="true" />
                  <span>
                    {tr(
                      `两步验证来自统一账号「${inheritedLabel}」。要换密钥或关闭，请到 设置 → 账号管理。`,
                      `This code comes from the unified account “${inheritedLabel}”. To change or turn it off, open Settings → Accounts.`,
                      `兩步驗證來自統一帳號「${inheritedLabel}」。要更換密鑰或關閉，請到 設定 → 帳號管理。`
                    )}
                  </span>
                </p>
              ) : null}

              <div className="otp-card__actions">
                {qr && (
                  <button
                    type="button"
                    className={`otp-card__qr-action button button--small${
                      qr.busy ? ' is-loading' : ''
                    }`}
                    onClick={qr.onShow}
                    disabled={qr.busy}
                    aria-busy={qr.busy}
                  >
                    {qr.busy ? <LoadingSpinner size={13} /> : <QrCode size={13} />}
                    {qr.busy
                      ? tr('正在读取密钥…', 'Reading secret…', '正在讀取密鑰…')
                      : tr('手机导入二维码', 'Show QR for phone', '手機匯入 QR code')}
                  </button>
                )}
                {!inheritedLabel && (
                  <>
                  <button
                    type="button"
                    className="button button--ghost button--small"
                    onClick={onEdit}
                  >
                    <RefreshCw size={13} />
                    {tr('更换密钥', 'Replace secret', '更換密鑰')}
                  </button>
                  <button
                    type="button"
                    className="button button--danger-ghost button--small"
                    onClick={onDisable}
                  >
                    <Trash2 size={13} />
                    {tr('关闭两步验证…', 'Turn off 2FA…', '關閉兩步驗證…')}
                  </button>
                  </>
                )}
              </div>
            </>
          )}

          {editor}
        </div>
      )}

      {expanded && backup && !editor && (
        <div className="otp-card__backup">
          <button
            type="button"
            className={`account-otp__backup-button${
              backupExportBusy ? ' is-loading' : ''
            }`}
            onClick={backup.onExport}
            disabled={backup.busy || !backup.canExport}
            aria-busy={backupExportBusy}
            title={
              backup.canExport
                ? undefined
                : tr('先保存才能导出备份', 'Save first to export', '先儲存才能匯出備份')
            }
          >
            {backupExportBusy ? <LoadingSpinner size={12} /> : <Download size={13} />}
            {backupExportBusy
              ? tr('正在导出…', 'Exporting…', '正在匯出…')
              : tr('导出令牌备份', 'Export token backup', '匯出令牌備份')}
          </button>
          {backup.onImport && !inheritedLabel && (
            <>
              <button
                type="button"
                className={`account-otp__backup-button${
                  backupImportBusy ? ' is-loading' : ''
                }`}
                onClick={() => importInputRef.current?.click()}
                disabled={backup.busy}
                aria-busy={backupImportBusy}
              >
                {backupImportBusy ? <LoadingSpinner size={12} /> : <Upload size={13} />}
                {backupImportBusy
                  ? tr('正在导入…', 'Importing…', '正在匯入…')
                  : tr('导入令牌备份', 'Import token backup', '匯入令牌備份')}
              </button>
              <input
                ref={importInputRef}
                type="file"
                hidden
                disabled={backup.busy}
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file && !backup.busy) backup.onImport?.(file)
                }}
              />
            </>
          )}
          {backup.message && (
            <p className="account-otp__backup-note" role="status">
              {backup.message}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
