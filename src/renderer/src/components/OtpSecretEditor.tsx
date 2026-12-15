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
  ClipboardPaste,
  QrCode,
  StickyNote,
  Trash2,
  Upload
} from 'lucide-react'
import jsQR from 'jsqr'
import type { OtpConfig } from '@shared/types'
import { decodeOtpQrText, normalizeOtpSecretValue } from '@shared/otp-qr'
import type { OtpQrToken } from '@shared/otp-qr'
import { parseOtpauthLink } from '@shared/otp-params'
import type { OtpIssue } from '@shared/otp-params'
import type { Notify } from './Toast'
import { useI18n } from '../i18n'
import { useLiveOtp } from './OtpLiveCode'
import { OtpVerification } from './OtpVerification'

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
  /** 没能导入的令牌及原因；算不了的令牌必须说出来，不能默默少一个。 */
  const [issues, setIssues] = useState<OtpIssue[]>([])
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
    setIssues([])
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
      setIssues([])
      throw new Error(
        tr(
          '没有在这个二维码或导出文件里找到可用的 OTP 令牌',
          'No usable OTP token found in this QR code or export file.',
          '沒有在這個 QR code 或匯出檔案裡找到可用的 OTP 令牌'
        )
      )
    }
    if (payload.kind === 'unsupported') {
      setTokens([])
      setSkipped(0)
      setIssues(payload.issues)
      throw new Error(
        payload.issues[0]?.detail ??
          tr('这个令牌当前版本还处理不了', 'This token is not supported yet.', '這個令牌目前版本還處理不了')
      )
    }
    if (payload.kind === 'otpauth') {
      const parsed = parseOtpauthLink(payload.url)
      if (!parsed.ok) {
        setTokens([])
        setSkipped(0)
        setIssues([parsed.issue])
        throw new Error(parsed.issue.detail)
      }
      const source = normalizeOtpSecretValue(parsed.info.secret) ?? parsed.info.secret
      onChange({
        secret: source,
        issuer: parsed.info.issuer ?? parsed.info.label ?? '',
        config: parsed.info.config,
        configTouched: true
      })
      setTokens([])
      setSkipped(0)
      setIssues([])
      setLocalError('')
      notify(
        'success',
        tr('已从二维码读取 OTP 链接', 'OTP link read from the QR code.', '已從 QR code 讀取 OTP 連結')
      )
      return
    }
    const only = payload.tokens[0]
    if (!only) {
      setTokens([])
      setSkipped(payload.skipped)
      setIssues(payload.issues)
      throw new Error(
        payload.issues[0]?.detail ??
          tr(
            '导出文件里没有可用的 TOTP 令牌',
            'This export holds no usable TOTP token.',
            '匯出檔案裡沒有可用的 TOTP 令牌'
          )
      )
    }
    if (payload.tokens.length === 1) {
      applyToken(only)
      // 只载入一个也要说清楚别的为什么没进来，否则用户以为全都导入了。
      setSkipped(payload.skipped)
      setIssues(payload.issues)
      notify(
        payload.issues.length > 0 ? 'info' : 'success',
        payload.issues.length > 0
          ? tr(
              '已载入 1 个令牌，另有 {count} 个没有导入，原因见下面。',
              'Loaded 1 token. {count} more were skipped — see the reasons below.',
              '已載入 1 個令牌，另有 {count} 個沒有匯入，原因見下方。',
              { count: payload.issues.length }
            )
          : tr(
              '已从身份验证器导出码读取令牌',
              'Token read from the authenticator export.',
              '已從驗證器匯出碼讀取令牌'
            )
      )
      return
    }
    setTokens(payload.tokens)
    setSkipped(payload.skipped)
    setIssues(payload.issues)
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

  // 粘贴处理函数是函数声明，每次渲染引用都会变；用 ref 取最新实现，监听只挂一次。
  const pasteActions = useRef({ importImage, importDecoded, reportError, tr })
  pasteActions.current = { importImage, importDecoded, reportError, tr }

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
        void pasteActions.current.importImage(image)
        return
      }
      const plain = data.getData('text/plain').trim()
      if (/^otpauth(-migration)?:\/\//i.test(plain)) {
        event.preventDefault()
        try {
          pasteActions.current.importDecoded(plain)
        } catch (reason) {
          pasteActions.current.reportError(
            reason,
            pasteActions.current.tr(
              '无法读取二维码',
              'Could not read the QR code.',
              '無法讀取 QR code'
            )
          )
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
    // 回调从 ref 取最新实现，效应只挂一次。
  }, [])


  const shownError = error || localError
  const typedSecret = value.secret.trim()
  const usingSaved = hasSaved && !cleared && !typedSecret
  const liveCode = useLiveOtp({ secret: typedSecret, config: value.config }, Boolean(typedSecret))
  const detected = Boolean(typedSecret) && Boolean(liveCode)
  const [moreOpen, setMoreOpen] = useState(false)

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
      } catch (reason) {
        // 解析失败也要吃掉这段文本：否则链接会被当成密钥存进表单，看起来像是成功了。
        reportError(reason, tr('无法读取这段内容', 'Could not read this text.', '無法讀取這段內容'))
        return true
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

  const summary = typedSecret
    ? [
        value.issuer.trim() || null,
        value.configTouched
          ? tr('参数已手动指定', 'Parameters set manually', '參數已手動指定')
          : tr('参数已自动识别', 'Parameters detected', '參數已自動辨識')
      ]
        .filter(Boolean)
        .join(' · ')
    : tr('名称与参数（可选）', 'Name and parameters (optional)', '名稱與參數（可選）')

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
      {/* 粘贴不再占用输入框外面的一个方块，作为框内右侧的次级动作和眼睛、清除按钮并排。 */}
      <span className="input-shell otp-panel__field">
        <KeyRound size={16} />
        <input
          type={showSecret ? 'text' : 'password'}
          value={value.secret}
          aria-label={tr('两步验证密钥', 'Two-factor secret', '兩步驟驗證密鑰')}
          onChange={(event) => {
            const pasted = (event.nativeEvent as InputEvent | undefined)?.inputType === 'insertFromPaste'
            if (pasted && commitPasted(event.target.value)) return
            patch({ secret: event.target.value, configTouched: false })
          }}
          placeholder={
            usingSaved
              ? tr(
                  '粘贴新密钥，留空保持不变',
                  'Paste a new secret, or leave blank',
                  '貼上新密鑰，留空則保持不變'
                )
              : tr(
                  '粘贴密钥或 otpauth:// 链接',
                  'Paste a secret or otpauth:// link',
                  '貼上密鑰或 otpauth:// 連結'
                )
          }
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="button"
          className="input-action"
          onClick={() => void pasteFromClipboard()}
          title={tr('粘贴', 'Paste', '貼上')}
          aria-label={tr('粘贴密钥', 'Paste the secret', '貼上密鑰')}
        >
          <ClipboardPaste size={15} />
        </button>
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
            aria-label={tr('清除两次验证密钥', 'Remove the two-factor secret', '清除兩步驟驗證密鑰')}
          >
            <Trash2 size={15} />
          </button>
        )}
      </span>

      {detected && (
        <div className="otp-panel__detected">
          <span className="otp-panel__detected-chip">
            <Check size={13} />
            {value.issuer
              ? tr('已识别 {name}', 'Detected {name}', '已辨識 {name}', { name: value.issuer })
              : tr('已识别密钥', 'Secret recognised', '已辨識密鑰')}
          </span>
        </div>
      )}

      {typedSecret && liveCode && (
        <OtpVerification
          live={liveCode}
          config={value.config}
          configTouched={value.configTouched}
        />
      )}

      <div className="otp-panel__import">
        <div className="otp-panel__import-head">
          <span className="otp-panel__import-label">
            {tr('导入已有令牌', 'Import an existing token', '匯入現有令牌')}
          </span>
          <span className="otp-panel__import-hint">
            {tr('支持拖拽或 Ctrl+V 粘贴', 'Drag in or press Ctrl+V', '支援拖曳或 Ctrl+V 貼上')}
          </span>
        </div>
        <div className="otp-panel__import-actions">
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
            {tr('令牌文件', 'Token file', '令牌檔案')}
          </button>
        </div>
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
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) importFile(file)
          }}
        />
      </div>

      {/* 名称与参数平时收成一行摘要，展开后才出现，避免弹窗一展开就要内部滚动。 */}
      <div className="otp-panel__more">
        <div className="otp-panel__more-head">
          <button
            type="button"
            className="otp-panel__more-toggle"
            aria-expanded={moreOpen}
            onClick={() => setMoreOpen((current) => !current)}
          >
            <span>{tr('更多设置', 'More options', '更多設定')}</span>
            <small>{summary}</small>
            <ChevronDown size={13} className="otp-panel__more-chevron" />
          </button>
          {/* 取消紧贴摘要行，不单独占一行，展开编辑时也不用滚动。 */}
          {onCancel && (
            <button type="button" className="otp-panel__cancel" onClick={onCancel}>
              {tr('取消', 'Cancel', '取消')}
            </button>
          )}
        </div>
        {moreOpen && (
          <div className="otp-panel__more-body">
            <label className="field otp-panel__name">
              <span className="field__label">
                {tr('显示名称', 'Display name', '顯示名稱')}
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
            <div className="otp-panel__params">
              <ParamMenu
                label={tr('算法', 'Algorithm', '演算法')}
                value={value.config.algorithm}
                options={[
                  { value: 'SHA1', label: 'SHA-1' },
                  { value: 'SHA256', label: 'SHA-256' },
                  { value: 'SHA512', label: 'SHA-512' }
                ]}
                onChange={(next) => overrideConfig({ algorithm: next as OtpConfig['algorithm'] })}
              />
              <ParamMenu
                label={tr('位数', 'Digits', '位數')}
                value={String(value.config.digits)}
                options={['6', '7', '8'].map((item) => ({ value: item, label: item }))}
                onChange={(next) => overrideConfig({ digits: Number(next) as OtpConfig['digits'] })}
              />
              <ParamMenu
                label={tr('周期', 'Period', '週期')}
                value={String(value.config.period)}
                options={[
                  { value: '30', label: '30s' },
                  { value: '60', label: '60s' },
                  { value: '15', label: '15s' }
                ]}
                onChange={(next) => overrideConfig({ period: Number(next) as OtpConfig['period'] })}
              />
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
          </div>
        )}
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
            {skipped > 0 && issues.length === 0
              ? ' ' +
                tr(
                  '另有 {count} 个令牌无法导入。',
                  '{count} more could not be imported.',
                  '另有 {count} 個令牌無法匯入。',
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

      {issues.length > 0 && (
        <ul className="account-otp__issues">
          {issues.map((issue, index) => (
            <li key={issue.code + ':' + index}>{issue.detail}</li>
          ))}
        </ul>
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

      {/* 清单里已经写了同一条原因就不再重复一遍红色的错误条。 */}
      {shownError && !issues.some((issue) => issue.detail === shownError) && (
        <p className="form-error">{shownError}</p>
      )}

      {onSave && (
        <div className="otp-panel__actions">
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

/**
 * 参数下拉：算法 / 位数 / 周期都是有限选项，做成真正的下拉列表，
 * 不再靠反复点击循环（原来三个按钮点一下换一个值，用户看不出是循环）。
 */
function ParamMenu({
  label,
  value,
  options,
  onChange
}: {
  label: string
  value: string
  options: { value: string; label: string }[]
  onChange(next: string): void
}): React.JSX.Element {
  const { tr } = useI18n()
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointer = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return
      if (boxRef.current?.contains(event.target)) return
      setOpen(false)
    }
    const onEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onEscape)
    }
  }, [open])

  const current = options.find((option) => option.value === value)?.label ?? value

  return (
    <span className="otp-param" ref={boxRef}>
      <button
        type="button"
        className="otp-param__button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="otp-param__label">{label}</span>
        <strong>{current}</strong>
        <ChevronDown size={12} />
      </button>
      {open && (
        <span className="otp-param__menu" role="listbox" aria-label={tr(label, label, label)}>
          {options.map((option) => (
            <button
              key={option.value}
              type="button"
              role="option"
              aria-selected={option.value === value}
              className={'otp-param__option' + (option.value === value ? ' is-active' : '')}
              onClick={() => {
                onChange(option.value)
                setOpen(false)
              }}
            >
              <span className="otp-param__tick">{option.value === value && <Check size={12} />}</span>
              {option.label}
            </button>
          ))}
        </span>
      )}
    </span>
  )
}
