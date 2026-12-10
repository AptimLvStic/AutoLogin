import { ChevronDown, Copy, Info, Layers3, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import type { OtpCode, OtpConfig } from '@shared/types'
import { useI18n } from '../i18n'
import { OtpRing } from './OtpLiveCode'
import type { OtpBackupControls } from './OtpSecretEditor'

/** 两步验证卡片的状态词：抽屉与统一账号弹框共用同一套（已启用 / 待保存 / 未设置）。 */
export type OtpCardStatus = 'enabled' | 'pending' | 'unset'

export interface OtpCardSecretControls {
  busy: boolean
  shown: boolean
  value: string
  onToggle(): void
  onCopy(): void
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
  onCopyCode,
  secret,
  inheritedLabel,
  onEdit,
  onDisable,
  editor,
  backup,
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
  onCopyCode?(): void
  secret?: OtpCardSecretControls
  inheritedLabel?: string
  onEdit?(): void
  onDisable?(): void
  /** 编辑态面板；给了就显示在卡片里。 */
  editor?: React.ReactNode
  backup?: OtpBackupControls
  infoTitle: string
  className?: string
  sectionProps?: React.HTMLAttributes<HTMLElement>
}): React.JSX.Element {
  const { tr } = useI18n()
  const shown = live?.config ?? config
  const expanded = collapsible ? open : true
  const configured = expanded && !editor && status !== 'unset'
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
          {status !== 'unset' && (
            <p className="otp-card__subtitle">
              <span>{subtitle}</span>
              <span
                className="otp-card__info"
                title={infoTitle}
                aria-label={tr('TOTP 支持说明', 'TOTP support notes', 'TOTP 支援說明')}
                role="img"
              >
                <Info size={13} />
              </span>
            </p>
          )}

          {configured && (
            <>
              <div className="otp-card__code-row">
                <div
                  className="otp-card__digits"
                  aria-label={live ? live.code.split('').join(' ') : undefined}
                >
                  {live ? (
                    live.code.split('').map((digit, index) => <span key={index}>{digit}</span>)
                  ) : (
                    <span className="otp-card__loading">
                      {tr('正在生成…', 'Generating…', '正在產生…')}
                    </span>
                  )}
                </div>
                <span
                  className={'otp-card__countdown' + (live && live.remaining <= 5 ? ' is-expiring' : '')}
                  aria-label={tr('剩余秒数', 'Seconds left', '剩餘秒數')}
                >
                  <OtpRing
                    remaining={live ? live.remaining : 1}
                    period={live ? live.period : shown.period}
                    size={26}
                  />
                  <span>{live ? live.remaining : '--'}</span>
                </span>
                <span
                  className={'otp-card__params' + (configTouched ? ' is-manual' : '')}
                  title={
                    configTouched
                      ? tr('已手动指定参数', 'Parameters set manually', '已手動指定參數')
                      : tr('参数由密钥自动识别', 'Parameters detected from the secret', '參數由密鑰自動辨識')
                  }
                >
                  {shown.algorithm.replace('SHA', 'SHA-')}
                  {' · '}
                  {shown.digits}
                  {tr(' 位', ' digits', ' 位')}
                  {' · '}
                  {shown.period}
                  {tr(' 秒', ' seconds', ' 秒')}
                </span>
                {live && onCopyCode && (
                  <button
                    type="button"
                    className="otp-card__copy"
                    onClick={onCopyCode}
                    title={tr('复制动态码', 'Copy the code', '複製動態碼')}
                    aria-label={tr('复制动态码', 'Copy the code', '複製動態碼')}
                  >
                    <Copy size={13} />
                  </button>
                )}
              </div>

              {secret && (
                <div className="otp-card__secret">
                  <span className="otp-card__secret-label">{tr('密钥', 'Secret', '密鑰')}</span>
                  <code className={'otp-card__secret-box' + (secret.shown ? ' is-revealed' : '')}>
                    {secret.shown && secret.value ? secret.value : '••••••••••••'}
                  </code>
                  <button
                    type="button"
                    className="otp-card__link"
                    onClick={secret.onToggle}
                    disabled={secret.busy}
                  >
                    {secret.busy
                      ? tr('读取中…', 'Loading…', '讀取中…')
                      : secret.shown
                        ? tr('隐藏', 'Hide', '隱藏')
                        : tr('查看', 'View', '檢視')}
                  </button>
                  <button
                    type="button"
                    className="otp-card__icon"
                    onClick={secret.onCopy}
                    aria-label={tr('复制密钥', 'Copy secret', '複製密鑰')}
                    title={tr('复制密钥', 'Copy secret', '複製密鑰')}
                  >
                    <Copy size={12} />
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
              ) : (
                <div className="otp-card__actions">
                  <button
                    type="button"
                    className="button button--primary button--small"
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
                </div>
              )}
            </>
          )}

          {editor}
        </div>
      )}

      {expanded && backup && !editor && (
        <div className="otp-card__backup">
          <button
            type="button"
            className="account-otp__backup-button"
            onClick={backup.onExport}
            disabled={backup.busy || !backup.canExport}
            title={
              backup.canExport
                ? undefined
                : tr('先保存才能导出备份', 'Save first to export', '先儲存才能匯出備份')
            }
          >
            {tr('导出令牌备份', 'Export token backup', '匯出令牌備份')}
          </button>
          {backup.onImport && !inheritedLabel && (
            <label className="account-otp__backup-button">
              {tr('导入令牌备份', 'Import token backup', '匯入令牌備份')}
              <input
                type="file"
                hidden
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ''
                  if (file) backup.onImport(file)
                }}
              />
            </label>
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
