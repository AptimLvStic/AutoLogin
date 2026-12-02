import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState
} from 'react'
import {
  Check,
  ChevronDown,
  Download,
  Eye,
  EyeOff,
  FileUp,
  KeyRound,
  QrCode,
  StickyNote,
  Trash2,
  Upload
} from 'lucide-react'
import jsQR from 'jsqr'
import type { OtpConfig } from '@shared/types'
import { decodeOtpQrText, normalizeOtpSecretValue } from '@shared/otp-qr'
import type { OtpQrToken } from '@shared/otp-qr'
import type { Notify } from './Toast'
import { useI18n } from '../i18n'
import { OtpRing, useLiveOtp } from './OtpLiveCode'
import type { OtpLiveTarget } from './OtpLiveCode'

/** 两步验证编辑表单的值：账号抽屉和统一账号弹框共用同一套字段。 */
export interface OtpEditorValue {
  secret: string
  issuer: string
  config: OtpConfig
  configTouched: boolean
}

/** 令牌备份区的接线：导出要异步读回明文密钥，所以由调用方实现。 */
export interface OtpBackupControls {
  canExport: boolean
  busy: boolean
  onExport(): void
  onImport(file: File): void
  message?: string
}

export interface OtpSecretEditorHandle {
  /** 让外层的拖放区把文件交给这颗编辑器处理（二维码截图 / 验证器导出文件）。 */
  importFile(file: File): void
}

/**
 * 两步验证的编辑区：密钥、发行方、参数、二维码/导出文件导入、令牌挑选、令牌备份。
 * 账号抽屉和「编辑统一账号」弹框共用同一份实现，保证两处功能完全一致。
 */
export const OtpSecretEditor = forwardRef<
  OtpSecretEditorHandle,
  {
    value: OtpEditorValue
    onChange(next: OtpEditorValue): void
    onNotify?: Notify
    /** 已经保存过密钥：输入框留空表示保持不变，并给出清除入口。 */
    hasSaved: boolean
    /** 用户点了清除，保存时会删掉已有密钥。 */
    cleared: boolean
    onClear(): void
    onCancel?(): void
    /** 调用方自己的错误（例如保存时的校验）也要显示在同一处。 */
    error?: string
    backup?: OtpBackupControls
    /** 密钥还没输入时，用已保存的密钥出动态码。 */
    savedTarget?: OtpLiveTarget
    /** 面板里自带的保存按钮；由底部统一保存的宿主（统一账号弹框）不传。 */
    onSave?(): void
    saveLabel?: string
    saveBusy?: boolean
  }
>(function OtpSecretEditor(
  {
    value,
    onChange,
    onNotify,
    hasSaved,
    cleared,
    onClear,
    onCancel,
    error,
    backup,
    savedTarget,
    onSave,
    saveLabel,
    saveBusy
  },
  ref
) {
  const { tr } = useI18n()
  const [showSecret, setShowSecret] = useState(false)
  const [tokens, setTokens] = useState<OtpQrToken[]>([])
  const [skipped, setSkipped] = useState(0)
  const [localError, setLocalError] = useState('')
  const imageInputRef = useRef<HTMLInputElement>(null)
  const backupInputRef = useRef<HTMLInputElement>(null)
  const exportInputRef = useRef<HTMLInputElement>(null)
  const latestValue = useRef(value)
  latestValue.current = value

  const notify: Notify = onNotify ?? (() => undefined)

  function patch(next: Partial<OtpEditorValue>): void {
    onChange({ ...latestValue.current, ...next })
  }

  function overrideConfig(next: Partial<OtpConfig>): void {
    patch({ config: { ...value.config, ...next }, configTouched: true })
  }

  /** 把一个令牌填进表单。 */
  function applyToken(token: OtpQrToken): void {
    onChange({
      secret: token.secret,
      issuer: token.issuer ?? token.label ?? '',
      config: token.config,
      configTouched: true
    })
    setTokens([])
    setSkipped(0)
    setLocalError('')
  }

  function reportError(reason: unknown, fallback: string): void {
    const message = reason instanceof Error ? reason.message : fallback
    setLocalError(message)
    notify('error', message)
  }

  /** 二维码解出来的文本：otpauth:// 直接填，导出的迁移码可能含多个令牌。 */
  function importDecoded(decoded: string): void {
    const payload = decodeOtpQrText(decoded)
    if (!payload) {
      setTokens([])
      setSkipped(0)
      throw new Error(
        tr(
          '没有在这个二维码或导出文件里找到可用的 OTP 令牌',
          'No usable OTP token found in this QR code or export file.',
          '沒有在這個 QR code 或匯出檔案裡找到可用的 OTP 令牌'
        )
      )
    }
    if (payload.kind === 'otpauth') {
      onChange({ ...latestValue.current, secret: payload.url, configTouched: false })
      setTokens([])
      setSkipped(0)
      setLocalError('')
      notify(
        'success',
        tr('已从二维码读取 OTP 链接', 'OTP link read from the QR code.', '已從 QR code 讀取 OTP 連結')
      )
      return
    }
    const only = payload.tokens[0]
    if (payload.tokens.length === 1 && only) {
      applyToken(only)
      notify(
        'success',
        tr(
          '已从身份验证器导出码读取令牌',
          'Token read from the authenticator export.',
          '已從驗證器匯出碼讀取令牌'
        )
      )
      return
    }
    setTokens(payload.tokens)
    setSkipped(payload.skipped)
    setLocalError('')
    notify(
      'info',
      tr(
        '导出码里有 {count} 个令牌，点一个载入当前账号。',
        'The export holds {count} tokens. Pick one to load into this account.',
        '匯出碼裡有 {count} 個令牌，點一個載入目前帳號。',
        { count: payload.tokens.length }
      )
    )
  }

  async function importImage(file: File): Promise<void> {
    try {
      if (!file.type.startsWith('image/')) {
        throw new Error(tr('请选择图片文件', 'Choose an image file.', '請選擇圖片檔案'))
      }
      const bitmap = await createImageBitmap(file)
      const decode = (scale: number): string | null => {
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) return null
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        const image = context.getImageData(0, 0, canvas.width, canvas.height)
        const result = jsQR(image.data, image.width, image.height, {
          inversionAttempts: 'attemptBoth'
        })
        return result?.data ?? null
      }
      const decoded = decode(1) ?? decode(2)
      bitmap.close()
      if (!decoded) {
        throw new Error(
          tr(
            '没有在图片中识别到二维码，请换一张更清晰的截图',
            'No QR code found in this image. Try a sharper screenshot.',
            '沒有在圖片中辨識到 QR code，請換一張更清晰的截圖'
          )
        )
      }
      importDecoded(decoded)
    } catch (reason) {
      reportError(reason, tr('无法读取二维码', 'Could not read the QR code.', '無法讀取 QR code'))
    }
  }

  /** 拖入 / 选中的文件：图片走二维码识别，文本与 JSON 走导出码解析。 */
  function importFile(file: File): void {
    const name = file.name.toLowerCase()
    const looksLikeImage =
      file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(name)
    if (looksLikeImage) {
      void importImage(file)
      return
    }
    void file
      .text()
      .then((content) => {
        try {
          importDecoded(content)
        } catch (reason) {
          reportError(
            reason,
            tr('无法读取导出文件', 'Could not read the export file.', '無法讀取匯出檔案')
          )
        }
      })
      .catch(() => {
        reportError(null, tr('读取文件失败', 'Could not read the file.', '讀取檔案失敗'))
      })
  }

  useImperativeHandle(ref, () => ({ importFile }))

  // 直接 Ctrl+V 验证器截图或 otpauth 链接：编辑器展开时挂一次就够。
  useEffect(() => {
    const onPaste = (event: ClipboardEvent): void => {
      const data = event.clipboardData
      if (!data) return
      const image =
        Array.from(data.files).find((entry) => entry.type.startsWith('image/')) ??
        Array.from(data.items)
          .find((item) => item.kind === 'file' && item.type.startsWith('image/'))
          ?.getAsFile() ??
        null
      if (image) {
        event.preventDefault()
        void importImage(image)
        return
      }
      const plain = data.getData('text/plain').trim()
      if (/^otpauth(-migration)?:\/\//i.test(plain)) {
        event.preventDefault()
        try {
          importDecoded(plain)
        } catch (reason) {
          reportError(reason, tr('无法读取二维码', 'Could not read the QR code.', '無法讀取 QR code'))
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
    // 表单值通过 latestValue 取最新的，effect 只需挂一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])


  const shownError = error || localError
  const typedSecret = value.secret.trim()
  const usingSaved = hasSaved && !cleared && !typedSecret
  const liveCode = useLiveOtp(
    typedSecret
      ? { secret: typedSecret, config: value.config }
      : (savedTarget ?? {}),
    Boolean(typedSecret) || (usingSaved && Boolean(savedTarget))
  )
  const detected = Boolean(typedSecret) && Boolean(liveCode)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  /**
   * 粘贴进来的可能不止是 {{SECRET_pw7jzzsa}}：可能是 otpauth 链接、验证器导出的 JSON，
   * 也可能是阿里云 MFA 那种 Base64 原始密钥。这些都在这里各走各的路，别原样塞进密钥框。
   */
  function commitPasted(raw: string): boolean {
    const text = raw.trim()
    if (!text) return false
    if (/^otpauth(-migration)?:\/\//i.test(text) || text.startsWith('[') || text.startsWith('{')) {
      try {
        importDecoded(text)
        return true
      } catch {
        return false
      }
    }
    const normalized = normalizeOtpSecretValue(text)
    const compact = text.replace(/[\s-]+/g, '').toUpperCase()
    if (normalized && normalized !== compact) {
      patch({ secret: normalized, configTouched: false })
      notify(
        'success',
        tr(
          '已把 Base64 密钥转换成 Base32',
          'Converted the Base64 secret to Base32.',
          '已把 Base64 密鑰轉換成 Base32'
        )
      )
      return true
    }
    return false
  }

  async function pasteFromClipboard(): Promise<void> {
    try {
      const text = (await navigator.clipboard.readText()).trim()
      if (!text) throw new Error('empty')
      if (commitPasted(text)) return
      patch({ secret: text, configTouched: false })
      notify(
        'success',
        tr('已粘贴密钥', 'Secret pasted.', '已貼上密鑰')
      )
    } catch {
      notify(
        'info',
        tr(
          '读不到剪贴板，请在输入框里按 Ctrl+V 粘贴',
          'Could not read the clipboard. Press Ctrl+V in the field instead.',
          '讀不到剪貼簿，請在輸入框裡按 Ctrl+V 貼上'
        )
      )
    }
  }

  const digits = liveCode ? liveCode.code : ''
  const periods = liveCode ? liveCode.period : value.config.period

  return (
    <div
      className="otp-panel"
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes('Files')) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        event.currentTarget.classList.add('is-dragging')
      }}
      onDragLeave={(event) => {
        const next = event.relatedTarget
        if (next instanceof Node && event.currentTarget.contains(next)) return
        event.currentTarget.classList.remove('is-dragging')
      }}
      onDrop={(event) => {
        event.preventDefault()
        event.currentTarget.classList.remove('is-dragging')
        const file = event.dataTransfer.files[0]
        if (file) importFile(file)
      }}
    >
      <div className="otp-panel__paste">
        <span className="input-shell">
          <KeyRound size={17} />
          <input
            type={showSecret ? 'text' : 'password'}
            value={value.secret}
            onChange={(event) => {
              const pasted = (event.nativeEvent as InputEvent | undefined)?.inputType === 'insertFromPaste'
              if (pasted && commitPasted(event.target.value)) return
              patch({ secret: event.target.value, configTouched: false })
            }}
            placeholder={
              usingSaved
                ? tr(
                    '粘贴新的 Base32 密钥或 otpauth:// 链接，留空保持不变',
                    'Paste a new Base32 secret or otpauth:// link, or leave blank',
                    '貼上新的 Base32 密鑰或 otpauth:// 連結，留空則保持不變'
                  )
                : tr(
                    '粘贴 Base32 密钥或 otpauth:// 链接',
                    'Paste a Base32 secret or otpauth:// link',
                    '貼上 Base32 密鑰或 otpauth:// 連結'
                  )
            }
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            className="input-action"
            onClick={() => setShowSecret((current) => !current)}
            aria-label={
              showSecret
                ? tr('隐藏密钥', 'Hide secret', '隱藏密鑰')
                : tr('显示密钥', 'Show secret', '顯示密鑰')
            }
          >
            {showSecret ? <EyeOff size={15} /> : <Eye size={15} />}
          </button>
          {hasSaved && (
            <button
              type="button"
              className="input-action"
              onClick={() => {
                setLocalError('')
                onClear()
              }}
              disabled={cleared}
              title={tr('清除已保存的密钥', 'Remove the saved secret', '清除已儲存的密鑰')}
              aria-label={tr(
                '清除两次验证密钥',
                'Remove the two-factor secret',
                '清除兩步驟驗證密鑰'
              )}
            >
              <Trash2 size={15} />
            </button>
          )}
        </span>
        <button
          type="button"
          className="otp-panel__paste-btn"
          onClick={() => void pasteFromClipboard()}
        >
          {tr('粘贴', 'Paste', '貼上')}
        </button>
      </div>

      {detected && (
        <div className="otp-panel__detected">
          <span className="otp-panel__detected-chip">
            <Check size={13} />
            {value.issuer
              ? tr('已识别 {name}', 'Detected {name}', '已辨識 {name}', { name: value.issuer })
              : tr('已识别密钥', 'Secret recognised', '已辨識密鑰')}
          </span>
          <span className="otp-panel__detected-meta">
            {value.config.algorithm.replace('SHA', 'SHA-')}
            {' · '}
            {value.config.digits}
            {tr(' 位', ' digits', ' 位')}
            {' · '}
            {value.config.period}
            {tr(' 秒', ' seconds', ' 秒')}
          </span>
        </div>
      )}

      <div className={liveCode ? 'otp-panel__code' : 'otp-panel__code is-empty'}>
        <div
          className="otp-panel__digits"
          aria-label={liveCode ? liveCode.code.split('').join(' ') : undefined}
        >
          {liveCode ? (
            liveCode.code.split('').map((digit, index) => <span key={index}>{digit}</span>)
          ) : (
            <span className="otp-panel__digits-placeholder">
              {tr('还没有可用的密钥', 'No active secret yet', '還沒有可用的密鑰')}
            </span>
          )}
        </div>
        {liveCode && <OtpRing remaining={liveCode.remaining} period={periods} size={28} />}
        <p className="otp-panel__code-hint">
          {detected ? (
            <>
              {tr('和验证器上的码一致就说明密钥正确', 'If it matches your authenticator, the secret is right', '和驗證器上的碼一致就說明密鑰正確')}
              <br />
              {tr('保存后每 {period} 秒自动刷新', 'Refreshes every {period} seconds once saved', '儲存後每 {period} 秒自動重新整理', { period: value.config.period })}
            </>
          ) : (
            tr('保存后每 {period} 秒自动刷新', 'Refreshes every {period} seconds once saved', '儲存後每 {period} 秒自動重新整理', { period: periods })
          )}
        </p>
      </div>

      <label className="field otp-panel__name">
        <span className="field__label">
          {tr('显示名称', 'Display name', '顯示名稱')}
          <small>{tr('（只影响列表里怎么显示，可留空）', '(only affects how it reads in lists)', '（只影響列表裡怎麼顯示，可留空）')}</small>
        </span>
        <span className="input-shell">
          <StickyNote size={16} />
          <input
            value={value.issuer}
            onChange={(event) => patch({ issuer: event.target.value })}
            maxLength={120}
            placeholder="GitHub / user@example.com"
            autoComplete="off"
          />
        </span>
      </label>

      <div className="otp-panel__advanced">
        <button
          type="button"
          className="otp-panel__advanced-toggle"
          aria-expanded={advancedOpen}
          onClick={() => setAdvancedOpen((current) => !current)}
        >
          <span>{tr('高级参数', 'Advanced parameters', '進階參數')}</span>
          <small>
            {value.configTouched
              ? tr('已手动指定', 'Manual override', '已手動指定')
              : tr('已自动识别，通常不用改', 'Detected automatically', '已自動辨識，通常不用改')}
          </small>
          <ChevronDown size={13} className="otp-panel__advanced-chevron" />
        </button>
        {advancedOpen && (
          <div className="otp-panel__params">
            <button
              type="button"
              className="otp-panel__param"
              onClick={() =>
                overrideConfig({
                  algorithm:
                    value.config.algorithm === 'SHA1'
                      ? 'SHA256'
                      : value.config.algorithm === 'SHA256'
                        ? 'SHA512'
                        : 'SHA1'
                })
              }
            >
              {tr('算法', 'Algorithm', '演算法')}
              <strong>{value.config.algorithm.replace('SHA', 'SHA-')}</strong>
              <ChevronDown size={12} />
            </button>
            <button
              type="button"
              className="otp-panel__param"
              onClick={() =>
                overrideConfig({
                  digits: value.config.digits === 6 ? 7 : value.config.digits === 7 ? 8 : 6
                })
              }
            >
              {tr('位数', 'Digits', '位數')}
              <strong>{value.config.digits}</strong>
              <ChevronDown size={12} />
            </button>
            <button
              type="button"
              className="otp-panel__param"
              onClick={() =>
                overrideConfig({
                  period: value.config.period === 30 ? 60 : value.config.period === 60 ? 15 : 30
                })
              }
            >
              {tr('周期', 'Period', '週期')}
              <strong>{value.config.period}s</strong>
              <ChevronDown size={12} />
            </button>
            {value.configTouched && (
              <button
                type="button"
                className="otp-panel__param-reset"
                onClick={() => patch({ configTouched: false })}
              >
                {tr('恢复自动识别', 'Reset to detected', '恢復自動辨識')}
              </button>
            )}
          </div>
        )}
      </div>

      <div className="otp-panel__import">
        <span className="otp-panel__import-label">{tr('或导入：', 'Or import:', '或匯入：')}</span>
        <button
          type="button"
          className="otp-panel__import-btn"
          onClick={() => imageInputRef.current?.click()}
        >
          <QrCode size={14} />
          {tr('二维码截图', 'QR screenshot', 'QR code 截圖')}
        </button>
        <button
          type="button"
          className="otp-panel__import-btn"
          onClick={() => exportInputRef.current?.click()}
        >
          <FileUp size={14} />
          {tr('备份文件', 'Backup file', '備份檔案')}
        </button>
        {/* 验证器导出的文件常常没有扩展名（阿里云 MFA 就是），这里不放 accept，交给内容判断 */}
        <input
          ref={exportInputRef}
          type="file"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) return
            if (backup) backup.onImport(file)
            else importFile(file)
          }}
        />
        <span className="otp-panel__import-hint">
          {tr('可直接 Ctrl+V 粘贴截图', 'Or press Ctrl+V to paste', '可直接 Ctrl+V 貼上截圖')}
        </span>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*,.json,.txt,application/json,text/plain"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) importFile(file)
          }}
        />
      </div>

      {tokens.length > 0 && (
        <div className="account-otp__tokens">
          <p className="account-otp__tokens-note">
            {tr(
              '导出码里有 {count} 个令牌，点一个载入当前账号。',
              'The export holds {count} tokens. Pick one to load into this account.',
              '匯出碼裡有 {count} 個令牌，點一個載入目前帳號。',
              { count: tokens.length }
            )}
            {skipped > 0
              ? ' ' +
                tr(
                  '另有 {count} 个不支持（计数器或 MD5 令牌）。',
                  '{count} more are unsupported (counter or MD5 tokens).',
                  '另有 {count} 個不支援（計數器或 MD5 令牌）。',
                  { count: skipped }
                )
              : ''}
          </p>
          <div className="account-otp__tokens-list">
            {tokens.map((token, index) => (
              <button
                key={`${token.issuer ?? ''}:${token.label ?? ''}:${index}`}
                type="button"
                className="account-otp__token"
                onClick={() => applyToken(token)}
              >
                <span className="account-otp__token-name">
                  <strong>{token.issuer || token.label || tr('令牌', 'Token', '令牌')}</strong>
                  {token.issuer && token.label && <em>{token.label}</em>}
                </span>
                <span className="account-otp__token-meta">
                  {token.config.algorithm} · {token.config.digits} {tr('位', 'digits', '位')}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {cleared && (
        <p className="field__hint">
          {tr(
            '保存后会清除已保存的二次验证密钥。',
            'Saving will remove the saved two-factor secret.',
            '儲存後會清除已儲存的兩步驟驗證密鑰。'
          )}
        </p>
      )}

      {shownError && <p className="form-error">{shownError}</p>}

      {(onCancel || onSave) && (
        <div className="otp-panel__actions">
          {onCancel && (
            <button type="button" className="button button--ghost button--small" onClick={onCancel}>
              {tr('取消', 'Cancel', '取消')}
            </button>
          )}
          {onSave && (
            <button
              type="button"
              className="button button--primary button--small"
              onClick={onSave}
              disabled={saveBusy}
            >
              {saveLabel ?? tr('保存密钥', 'Save secret', '儲存密鑰')}
            </button>
          )}
        </div>
      )}

      {backup && (
        <>
          <div className="account-otp__backup">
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
              <Download size={13} />
              {tr('导出令牌备份', 'Export token backup', '匯出令牌備份')}
            </button>
            <button
              type="button"
              className="account-otp__backup-button"
              onClick={() => backupInputRef.current?.click()}
              disabled={backup.busy}
            >
              <Upload size={13} />
              {tr('导入令牌备份', 'Import token backup', '匯入令牌備份')}
            </button>
            <input
              ref={backupInputRef}
              type="file"
              
              hidden
              onChange={(event) => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file) backup.onImport(file)
              }}
            />
          </div>
          {backup.message && (
            <p className="account-otp__backup-note" role="status">
              {backup.message}
            </p>
          )}
        </>
      )}
    </div>
  )
})
