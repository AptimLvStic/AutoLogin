import { useEffect, useRef, useState } from 'react'
import {
  Database,
  Eye,
  EyeOff,
  Fingerprint,
  KeyRound,  PencilLine,
  ShieldCheck,
  Wand2
} from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'
import { isDatabaseNameFileSafe } from '@shared/database-files'
import {
  DEFAULT_PASSWORD_GENERATOR_OPTIONS,
  generatePassword
} from '@shared/password-generator'
import type { WindowsHelloStatus } from '@shared/types'
import { useI18n } from '../i18n'
import { Modal } from './Modal'
import { PasswordStrength } from './PasswordStrength'

export type DatabasePasswordMode = 'create' | 'unlock' | 'change'

/**
 * 数据库级密码对话框。软件本身不再有全局主密码：
 * - create：新建数据库时设置该库自己的密码
 * - unlock：打开（解锁）一个已锁定的数据库
 * - change：修改当前数据库的密码
 */
export function DatabasePasswordDialog({
  mode,
  databaseName,
  suggestedName,
  takenNames,
  onClose,
  onSubmit,
  defaultHelloGate = true,
  helloRequired = false
}: {
  mode: DatabasePasswordMode
  databaseName?: string
  /** create：预先填好的数据库名称，可直接改。 */
  suggestedName?: string
  /** create：已在用的数据库名称，用来就地提示重名。 */
  takenNames?: string[]
  /** unlock：这个库要求解锁前先过 Windows Hello。 */
  helloRequired?: boolean
  /** create：新数据库的 Windows Hello 默认选项。 */
  defaultHelloGate?: boolean
  onClose: () => void
  onSubmit: (payload: {
    currentPassword?: string
    nextPassword: string
      /** create：用户最终确认的数据库名称。 */
    name?: string
    /** create：建库时同时开启「解锁前过 Windows Hello」。 */
    helloGate?: boolean
  }) => Promise<void>
}): React.JSX.Element {
  const { tr } = useI18n()
  const [name, setName] = useState(mode === 'create' ? (suggestedName ?? '') : '')
  const [currentPassword, setCurrentPassword] = useState('')
  const [nextPassword, setNextPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [helloStatus, setHelloStatus] = useState<WindowsHelloStatus | null>(null)
  const [helloGate, setHelloGate] = useState(defaultHelloGate)
  const nameRef = useRef<HTMLInputElement>(null)

  // 建库时才知道这台电脑能不能用 Windows Hello（有没有设 PIN / 人脸）。
  useEffect(() => {
    if (mode !== 'create') return
    let active = true
    void window.autologin.vault
      .helloStatus()
      .then((status) => {
        if (!active) return
        setHelloStatus(status)
        // 这台电脑没有 Windows Hello：勾着也没意义，取消勾选并禁用。
        if (status.available !== true) setHelloGate(false)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [mode])

  // 新建数据库时把默认名称整段选中：想改名直接输入，不想改就保留建议值。
  useEffect(() => {
    if (mode !== 'create') return
    const input = nameRef.current
    if (!input) return
    input.focus()
    input.select()
  }, [mode])

  const needsCurrent = mode === 'change'
  const needsConfirm = mode !== 'unlock'
  const trimmedName = name.trim()
  const nameIssue =
    mode !== 'create' || trimmedName.length === 0
      ? ''
      : !isDatabaseNameFileSafe(trimmedName)
        ? tr(
            '数据库名称不能包含 < > : " / \\ | ? * 等字符',
            'A database name cannot contain < > : " / \\ | ? *',
            '資料庫名稱不能包含 < > : " / \\ | ? * 等字元'
          )
        : (takenNames ?? []).some(
              (item) => item.trim().toLocaleLowerCase() === trimmedName.toLocaleLowerCase()
            )
          ? tr('这个名称已经用在另一个数据库上', 'Another database already uses this name', '這個名稱已經用在另一個資料庫上')
          : ''
  const nameValid = mode !== 'create' || (trimmedName.length > 0 && !nameIssue)
  const canSubmit =
    !busy &&
    nameValid &&
    (!needsCurrent || currentPassword.length > 0) &&
    nextPassword.length >= 10 &&
    (!needsConfirm || nextPassword === confirmPassword)

  const title =
    mode === 'create'
      ? tr('新建数据库', 'New database', '新增資料庫')
      : mode === 'unlock'
        ? tr('解锁数据库', 'Unlock database', '解鎖資料庫')
        : tr('修改数据库密码', 'Change database password', '修改資料庫密碼')

  const description =
    mode === 'create'
      ? tr(
          '这个密码只保护当前数据库。启动软件不再需要密码，打开或锁定后解锁这个数据库时才需要。',
          'This password protects only this database. AutoLogin no longer asks for a password at launch — you enter it when opening or unlocking this database.',
          '這個密碼只保護目前資料庫。啟動軟體不再需要密碼，開啟或鎖定後解鎖這個資料庫時才需要。'
        )
      : mode === 'unlock'
        ? tr(
            '输入这个数据库的密码。忘记后无法恢复该数据库里的内容。',
            'Enter this database password. It cannot be recovered if you forget it.',
            '輸入這個資料庫的密碼。忘記後無法恢復該資料庫裡的內容。'
          )
        : tr(
            '修改后会用新密码重新加密这个数据库。其他数据库不受影响。',
            'The database is re-encrypted with the new password. Other databases are unaffected.',
            '修改後會用新密碼重新加密這個資料庫。其他資料庫不受影響。'
          )

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!canSubmit) return
    setError('')
    setBusy(true)
    try {
      await onSubmit({
        currentPassword: needsCurrent ? currentPassword : undefined,
        nextPassword,
        ...(mode === 'create' ? { name: trimmedName, helloGate } : {})
      })
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? reason.message
          : tr('操作失败，请重试', 'Something went wrong. Try again.', '操作失敗，請重試')
      )
    } finally {
      setBusy(false)
    }
  }

  /** 一键生成强密码：同时填好两个密码框并切成明文，方便记到自己的密码本里。 */
  function fillGeneratedPassword(): void {
    const generated = generatePassword({ ...DEFAULT_PASSWORD_GENERATOR_OPTIONS, length: 20 })
    setNextPassword(generated)
    setConfirmPassword(generated)
    setShowPassword(true)
  }

  const leadIcon =
    mode === 'create' ? (
      <Database size={18} />
    ) : mode === 'unlock' ? (
      <KeyRound size={18} />
    ) : (
      <ShieldCheck size={18} />
    )
  const passwordSectionTitle =
    mode === 'create'
      ? tr('加密密码', 'Encryption password', '加密密碼')
      : mode === 'unlock'
        ? tr('数据库密码', 'Database password', '資料庫密碼')
        : tr('密码修改', 'Password change', '密碼修改')
  const confirmMismatch = Boolean(confirmPassword) && nextPassword !== confirmPassword

  return (
    <Modal
      title={title}
      width={mode === 'create' ? '520px' : '480px'}
      className={`database-password-dialog database-password-dialog--${mode}`}
      busy={busy}
      onClose={onClose}
    >
      <form className="database-password-form" onSubmit={submit}>
        <div className="db-password-lead">
          <span className="db-password-lead__mark" aria-hidden="true">
            {leadIcon}
          </span>
          <div className="db-password-lead__body">
            {databaseName ? <strong>{databaseName}</strong> : null}
            <p>{description}</p>
          </div>
        </div>

        {mode === 'create' && (
          <section className="db-password-section">
            <header className="db-password-section__head">
              <span className="db-password-section__title">
                {tr('基本信息', 'Basics', '基本資訊')}
              </span>
              <span className="db-password-section__meta">{name.length}/40</span>
            </header>
            <label className={`field${nameIssue ? ' is-invalid' : ''}`}>
              <span className="field__label">
                {tr('数据库名称', 'Database name', '資料庫名稱')}
              </span>
              <span className="input-shell">
                <PencilLine size={17} />
                <input
                  ref={nameRef}
                  type="text"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  data-autofocus
                  placeholder={tr('例如：工作库', 'For example: Work vault', '例如：工作庫')}
                  maxLength={40}
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={Boolean(nameIssue)}
                />
              </span>
              {nameIssue ? (
                <span className="field__error">{nameIssue}</span>
              ) : (
                <span className="db-password-file-hint">
                  {tr('会保存成', 'Saved as', '會儲存成')}{' '}
                  <code>{trimmedName || tr('未命名', 'Untitled', '未命名')}.autologin</code>
                </span>
              )}
            </label>
          </section>
        )}

        <section className="db-password-section">
          {mode !== 'unlock' && (
            <header className="db-password-section__head">
              <span className="db-password-section__title">{passwordSectionTitle}</span>
              {needsConfirm ? (
                <button
                  type="button"
                  className="db-password-generate"
                  onClick={fillGeneratedPassword}
                  disabled={busy}
                >
                  <Wand2 size={14} aria-hidden="true" />
                  {tr('生成强密码', 'Generate a strong one', '產生強密碼')}
                </button>
              ) : (
                <span className="db-password-section__meta">
                  {tr('至少 10 个字符', 'At least 10 characters', '至少 10 個字元')}
                </span>
              )}
            </header>
          )}

          {needsCurrent && (
            <label className="field">
              <span className="field__label">
                {tr('当前数据库密码', 'Current database password', '目前資料庫密碼')}
              </span>
              <span className="input-shell">
                <KeyRound size={17} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  className="input-action"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={
                    showPassword
                      ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                      : tr('显示密码', 'Show password', '顯示密碼')
                  }
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>
          )}

          <label className="field">
            <span className="field__label">
              {mode === 'create'
                ? tr('设置密码', 'Password', '設定密碼')
                : mode === 'unlock'
                  ? tr('数据库密码', 'Database password', '資料庫密碼')
                  : tr('新数据库密码', 'New database password', '新資料庫密碼')}
            </span>
            <span className="input-shell">
              <KeyRound size={17} />
              <input
                type={showPassword ? 'text' : 'password'}
                value={nextPassword}
                onChange={(event) => setNextPassword(event.target.value)}
                placeholder={
                  mode === 'unlock'
                    ? tr('输入密码', 'Enter password', '輸入密碼')
                    : tr('至少 10 个字符', 'At least 10 characters', '至少 10 個字元')
                }
                autoComplete={mode === 'unlock' ? 'current-password' : 'new-password'}
                data-autofocus={mode === 'create' ? undefined : true}
              />
              <button
                type="button"
                className="input-action"
                onClick={() => setShowPassword((current) => !current)}
                aria-label={
                  showPassword
                    ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                    : tr('显示密码', 'Show password', '顯示密碼')
                }
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </span>
          </label>

          {needsConfirm && nextPassword && <PasswordStrength password={nextPassword} />}

          {needsConfirm && (
            <label className={`field${confirmMismatch ? ' is-invalid' : ''}`}>
              <span className="field__label">
                {mode === 'create'
                  ? tr('再输一次', 'Type it again', '再輸入一次')
                  : tr('确认新密码', 'Confirm new password', '確認新密碼')}
              </span>
              <span className="input-shell">
                <ShieldCheck size={17} />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  autoComplete="new-password"
                  aria-invalid={confirmMismatch}
                />
              </span>
              {confirmMismatch && (
                <span className="db-password-file-hint is-warning">
                  {tr('两次输入不一致', 'The two entries do not match', '兩次輸入不一致')}
                </span>
              )}
            </label>
          )}
        </section>

        {mode === 'create' && (
          <label
            className={`db-hello-card${helloGate ? ' is-on' : ''}${
              helloStatus && helloStatus.available !== true ? ' is-unavailable' : ''
            }`}
          >
            <span className="db-hello-card__mark" aria-hidden="true">
              <Fingerprint size={18} />
            </span>
            <span className="db-hello-card__text">
              <span className="db-hello-card__title">
                {tr(
                  '解锁时用 Windows Hello 确认',
                  'Ask Windows Hello on unlock',
                  '解鎖時用 Windows Hello 確認'
                )}
                <span className="db-hello-card__chip">
                  {helloStatus && helloStatus.available !== true
                    ? tr('不可用', 'Unavailable', '不可用')
                    : helloGate
                      ? tr('已开启', 'On', '已開啟')
                      : tr('已关闭', 'Off', '已關閉')}
                </span>
              </span>
              <small>
                {helloStatus && !helloStatus.available
                  ? helloStatus.message
                  : tr(
                      '密码输对之后，还要按指纹、做人脸或输入 PIN 才能打开这个库。这个开关只对这台电脑生效，导出备份里不带。',
                      'After the right password you still press a fingerprint, use your face or type the PIN. The gate stays on this PC and is not part of exported backups.',
                      '密碼輸入正確後，還要按指紋、做人臉或輸入 PIN 才能開啟這個庫。這個開關只對這台電腦生效，匯出備份裡不帶。'
                    )}
              </small>
            </span>
            <input
              type="checkbox"
              checked={helloGate}
              onChange={(event) => setHelloGate(event.target.checked)}
              disabled={busy || helloStatus?.available !== true}
            />
          </label>
        )}

        {mode === 'unlock' && helloRequired && (
          <p className="hello-gate-hint">
            <Fingerprint size={14} aria-hidden="true" />
            {tr(
              '输完密码后，系统还会要求你用 Windows Hello 确认一次。',
              'After the password, Windows Hello will ask you to confirm again.',
              '輸入完密碼後，系統還會要求你用 Windows Hello 確認一次。'
            )}
          </p>
        )}

        {error && <p className="form-error">{error}</p>}

        <div className="modal-actions db-password-actions">
          <span className="db-password-actions__note">
            {mode === 'create'
              ? tr('创建后会自动打开这个数据库', 'The database opens right after it is created', '建立後會自動開啟這個資料庫')
              : mode === 'change'
                ? tr('只会重新加密这一个数据库', 'Only this database gets re-encrypted', '只會重新加密這一個資料庫')
                : ''}
          </span>
          <div className="db-password-actions__buttons">
            <button className="button button--ghost" type="button" onClick={onClose} disabled={busy}>
              {tr('取消', 'Cancel', '取消')}
            </button>
            <button
              className={`button button--primary${busy ? ' is-loading' : ''}`}
              type="submit"
              disabled={!canSubmit}
              aria-busy={busy}
            >
              {busy && <LoadingSpinner size={15} />}
              {mode === 'create'
                ? tr('创建数据库', 'Create database', '建立資料庫')
                : mode === 'unlock'
                  ? tr('解锁', 'Unlock', '解鎖')
                  : tr('更新密码', 'Update password', '更新密碼')}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  )
}
