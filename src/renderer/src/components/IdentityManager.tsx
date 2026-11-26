import { useCallback, useEffect, useMemo, useState } from 'react'
import { Check, Download, LoaderCircle, Plus, Trash2 } from 'lucide-react'
import type {
  IdentityImportCandidate,
  IdentityPlatform,
  ReusableIdentityView
} from '@shared/types'
import type { Notify } from './Toast'
import { useI18n } from '../i18n'
import { Modal } from './Modal'

const PLATFORM_OPTIONS: Array<{ value: IdentityPlatform; label: string }> = [
  { value: 'google', label: 'Google' },
  { value: 'github', label: 'GitHub' },
  { value: 'apple', label: 'Apple' },
  { value: 'microsoft', label: 'Microsoft' },
  { value: 'feishu', label: '飞书' },
  { value: 'custom', label: '自定义…' }
]

type EditorState = {
  identityId?: string
  platform: IdentityPlatform
  platformName: string
  username: string
  password: string
  enabled: boolean
  busy: boolean
  error: string
}

type DeleteState = {
  identity: ReusableIdentityView
  mode: '' | 'keep' | 'remove'
  busy: boolean
  error: string
}

function initialFor(identity: { platformName: string }): string {
  const text = identity.platformName.trim()
  return text ? text.slice(0, 1).toUpperCase() : '?'
}

/** 统一账号变更会同步改写引用它的账号，账号库需要重新拉取，避免编辑抽屉拿到旧值后覆盖。 */
function broadcastLibraryChange(): void {
  window.dispatchEvent(new Event('autologin:library-changed'))
}

/**
 * 设置 → 账号管理。统一账号是独立于站点的凭据，引用它的账号不复制密码；
 * 这里负责新建 / 导入历史账号 / 停用 / 删除（删除必须选出口）。
 */
export function IdentityManager({
  tabId,
  notify
}: {
  tabId: string
  notify: Notify
}): React.JSX.Element {
  const { tr } = useI18n()
  const [rows, setRows] = useState<ReusableIdentityView[] | null>(null)
  const [error, setError] = useState('')
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [deleting, setDeleting] = useState<DeleteState | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [candidates, setCandidates] = useState<IdentityImportCandidate[] | null>(null)
  const [importError, setImportError] = useState('')
  const [selected, setSelected] = useState<Set<number>>(new Set())
  const [convertAccounts, setConvertAccounts] = useState(false)
  const [importBusy, setImportBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const next = await window.autologin.identities.list(tabId)
      setRows(next)
      setError('')
    } catch (reason) {
      setRows([])
      setError(reason instanceof Error ? reason.message : tr('读取统一账号失败', 'Could not read unified accounts', '讀取統一帳號失敗'))
    }
  }, [tabId, tr])

  useEffect(() => {
    void load()
  }, [load])

  const visible = useMemo(() => rows ?? [], [rows])

  function openCreate(): void {
    setEditor({
      platform: 'github',
      platformName: '',
      username: '',
      password: '',
      enabled: true,
      busy: false,
      error: ''
    })
  }

  function openEdit(identity: ReusableIdentityView): void {
    setEditor({
      identityId: identity.id,
      platform: identity.platform,
      platformName: identity.platformName,
      username: identity.username,
      password: '',
      enabled: identity.enabled,
      busy: false,
      error: ''
    })
  }

  async function submitEditor(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!editor) return
    const username = editor.username.trim()
    if (!username) {
      setEditor({ ...editor, error: tr('请填写用户名', 'Enter a username', '請填寫使用者名稱') })
      return
    }
    if (!editor.identityId && !editor.password) {
      setEditor({ ...editor, error: tr('请填写密码', 'Enter a password', '請填寫密碼') })
      return
    }
    if (editor.platform === 'custom' && !editor.platformName.trim()) {
      setEditor({ ...editor, error: tr('请填写平台名称', 'Enter a platform name', '請填寫平台名稱') })
      return
    }
    setEditor({ ...editor, busy: true, error: '' })
    try {
      if (editor.identityId) {
        await window.autologin.identities.update(editor.identityId, {
          platform: editor.platform,
          platformName: editor.platformName.trim() || undefined,
          username,
          ...(editor.password ? { password: editor.password } : {}),
          enabled: editor.enabled
        })
        notify('success', tr('统一账号已更新', 'Unified account updated', '統一帳號已更新'))
      } else {
        await window.autologin.identities.create({
          tabId,
          platform: editor.platform,
          platformName: editor.platformName.trim() || undefined,
          username,
          password: editor.password,
          enabled: editor.enabled
        })
        notify('success', tr('统一账号已创建', 'Unified account created', '統一帳號已建立'))
      }
      setEditor(null)
      await load()
      broadcastLibraryChange()
    } catch (reason) {
      setEditor((current) =>
        current
          ? {
              ...current,
              busy: false,
              error: reason instanceof Error ? reason.message : tr('保存失败', 'Could not save', '儲存失敗')
            }
          : current
      )
    }
  }

  async function toggleEnabled(identity: ReusableIdentityView): Promise<void> {
    try {
      await window.autologin.identities.update(identity.id, { enabled: !identity.enabled })
      await load()
      broadcastLibraryChange()
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('操作失败', 'Action failed', '操作失敗'))
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleting) return
    // 没有被引用时不需要选账号出口，按「保留副本」语义走即可（受影响账号为 0）。
    const mode = deleting.mode || (deleting.identity.referenceCount === 0 ? 'keep' : '')
    if (!mode) return
    setDeleting({ ...deleting, busy: true, error: '' })
    try {
      const result = await window.autologin.identities.remove(deleting.identity.id, mode)
      notify(
        'success',
        mode === 'keep'
          ? tr(
              `已删除统一账号，${result.affectedAccounts} 个账号保留了自己的凭据`,
              `Unified account removed; ${result.affectedAccounts} account(s) kept their own credentials`,
              `已刪除統一帳號，${result.affectedAccounts} 個帳號保留了自己的憑證`
            )
          : tr(
              `已删除统一账号，${result.affectedAccounts} 个账号移入回收站`,
              `Unified account removed; ${result.affectedAccounts} account(s) moved to the recycle bin`,
              `已刪除統一帳號，${result.affectedAccounts} 個帳號移入回收筒`
            )
      )
      setDeleting(null)
      await load()
      broadcastLibraryChange()
    } catch (reason) {
      setDeleting((current) =>
        current
          ? {
              ...current,
              busy: false,
              error: reason instanceof Error ? reason.message : tr('删除失败', 'Could not delete', '刪除失敗')
            }
          : current
      )
    }
  }

  async function openImport(): Promise<void> {
    setImportOpen(true)
    setCandidates(null)
    setImportError('')
    setSelected(new Set())
    setConvertAccounts(false)
    try {
      const next = await window.autologin.identities.candidates(tabId)
      setCandidates(next)
      // 默认不预选：导入会创建统一账号，让用户明确勾选要收编哪些。
      setSelected(new Set())
    } catch (reason) {
      setCandidates([])
      setImportError(
        reason instanceof Error ? reason.message : tr('读取可导入账号失败', 'Could not read accounts', '讀取可匯入帳號失敗')
      )
    }
  }

  async function submitImport(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!candidates) return
    const picked = candidates.filter((_, index) => selected.has(index))
    if (picked.length === 0) {
      setImportError(tr('请先选择要导入的账号', 'Select at least one account', '請先選擇要匯入的帳號'))
      return
    }
    setImportBusy(true)
    setImportError('')
    try {
      for (const candidate of picked) {
        await window.autologin.identities.importFrom({
          tabId,
          platform: 'custom',
          platformName: candidate.platformName,
          username: candidate.username,
          password: candidate.password,
          ...(convertAccounts ? { accountIds: candidate.accountIds } : {})
        })
      }
      notify(
        'success',
        tr(`已导入 ${picked.length} 个统一账号`, `Imported ${picked.length} unified account(s)`, `已匯入 ${picked.length} 個統一帳號`)
      )
      setImportOpen(false)
      await load()
      broadcastLibraryChange()
    } catch (reason) {
      setImportError(reason instanceof Error ? reason.message : tr('导入失败', 'Import failed', '匯入失敗'))
    } finally {
      setImportBusy(false)
    }
  }

  return (
    <div className="identity-manager">
      <div className="identity-manager__head">
        <div>
          <h3>{tr('统一账号', 'Unified accounts', '統一帳號')}</h3>
          <p>
            {tr(
              '跨站点复用一份凭据。账号引用统一账号时不再复制密码，改动会同步到所有引用它的账号。',
              'Reuse one credential across sites. Referencing accounts do not copy the password, and edits sync to every account that references it.',
              '跨站點重用一份憑證。帳號引用統一帳號時不再複製密碼，改動會同步到所有引用它的帳號。'
            )}
          </p>
        </div>
        <div className="identity-manager__actions">
          <button type="button" className="button button--ghost button--small" onClick={() => void openImport()}>
            <Download size={14} />
            {tr('从已有账号导入', 'Import from accounts', '從既有帳號匯入')}
          </button>
          <button type="button" className="button button--primary button--small" onClick={openCreate}>
            <Plus size={14} />
            {tr('新建统一账号', 'New unified account', '建立統一帳號')}
          </button>
        </div>
      </div>

      {error && <p className="form-error">{error}</p>}
      {rows === null && (
        <p className="identity-manager__empty">
          <LoaderCircle size={14} className="spin" /> {tr('加载中…', 'Loading…', '載入中…')}
        </p>
      )}
      {rows !== null && visible.length === 0 && (
        <p className="identity-manager__empty">
          {tr(
            '还没有统一账号。新建或从已有账号导入后，添加账号时可以直接引用。',
            'No unified accounts yet. Create one or import existing accounts to reference it when adding accounts.',
            '還沒有統一帳號。建立或從既有帳號匯入後，新增帳號時可以直接引用。'
          )}
        </p>
      )}

      <ul className="identity-manager__list">
        {visible.map((identity) => (
          <li key={identity.id} className={`identity-row${identity.enabled ? '' : ' is-disabled'}`}>
            <span className="identity-row__mark" aria-hidden="true">
              {initialFor(identity)}
            </span>
            <span className="identity-row__main">
              <strong>{identity.username}</strong>
              <small>
                {identity.platformName}
                {' · '}
                {identity.referenceCount > 0
                  ? tr(
                      `被 ${identity.referenceCount} 个账号引用`,
                      `Used by ${identity.referenceCount} account(s)`,
                      `被 ${identity.referenceCount} 個帳號引用`
                    )
                  : tr('还没有账号引用', 'Not referenced yet', '還沒有帳號引用')}
                {identity.enabled ? '' : ` · ${tr('已停用', 'Disabled', '已停用')}`}
              </small>
            </span>
            <button type="button" className="button button--ghost button--small" onClick={() => openEdit(identity)}>
              {tr('编辑', 'Edit', '編輯')}
            </button>
            <button type="button" className="button button--ghost button--small" onClick={() => void toggleEnabled(identity)}>
              {identity.enabled ? tr('停用', 'Disable', '停用') : tr('启用', 'Enable', '啟用')}
            </button>
            <button
              type="button"
              className="button button--danger-ghost button--small"
              onClick={() => setDeleting({ identity, mode: '', busy: false, error: '' })}
            >
              <Trash2 size={13} />
              {tr('删除', 'Delete', '刪除')}
            </button>
          </li>
        ))}
      </ul>

      {editor && (
        <Modal
          title={editor.identityId ? tr('编辑统一账号', 'Edit unified account', '編輯統一帳號') : tr('新建统一账号', 'New unified account', '建立統一帳號')}
          onClose={() => setEditor(null)}
          width="520px"
        >
          <form className="identity-form" onSubmit={(event) => void submitEditor(event)}>
            <label className="field">
              <span className="field__label">{tr('平台', 'Platform', '平台')}</span>
              <span className="select-shell">
                <select
                  value={editor.platform}
                  onChange={(event) =>
                    setEditor({ ...editor, platform: event.target.value as IdentityPlatform })
                  }
                >
                  {PLATFORM_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </span>
            </label>
            {editor.platform === 'custom' && (
              <label className="field">
                <span className="field__label">{tr('平台名称', 'Platform name', '平台名稱')}</span>
                <span className="input-shell">
                  <input
                    value={editor.platformName}
                    onChange={(event) => setEditor({ ...editor, platformName: event.target.value })}
                    placeholder={tr('例如 自建 GitLab', 'e.g. internal GitLab', '例如 自建 GitLab')}
                    autoComplete="off"
                  />
                </span>
              </label>
            )}
            <label className="field">
              <span className="field__label">{tr('用户名', 'Username', '使用者名稱')}</span>
              <span className="input-shell">
                <input
                  value={editor.username}
                  onChange={(event) => setEditor({ ...editor, username: event.target.value })}
                  placeholder={tr('邮箱或账号', 'Email or username', '電子郵件或帳號')}
                  autoComplete="off"
                  data-autofocus
                />
              </span>
            </label>
            <label className="field">
              <span className="field__label">
                {tr('密码', 'Password', '密碼')}
                {editor.identityId && (
                  <small>{tr('留空则保持不变', 'Leave blank to keep current', '留空則保持不變')}</small>
                )}
              </span>
              <span className="input-shell">
                <input
                  type="password"
                  value={editor.password}
                  onChange={(event) => setEditor({ ...editor, password: event.target.value })}
                  placeholder={tr('输入密码', 'Enter password', '輸入密碼')}
                  autoComplete="new-password"
                />
              </span>
            </label>
            <label className="identity-form__check">
              <input
                type="checkbox"
                checked={editor.enabled}
                onChange={(event) => setEditor({ ...editor, enabled: event.target.checked })}
              />
              <span>
                {tr('启用', 'Enabled', '啟用')}
                <small>
                  {tr(
                    '停用后不再出现在复用区，已引用的账号照常使用',
                    'Disabled accounts disappear from the reuse list; existing references keep working',
                    '停用後不再出現在重用區，已引用的帳號照常使用'
                  )}
                </small>
              </span>
            </label>
            {editor.error && <p className="form-error">{editor.error}</p>}
            <div className="modal-actions">
              <button type="button" className="button button--ghost" onClick={() => setEditor(null)}>
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button className="button button--primary" disabled={editor.busy}>
                {editor.busy ? <LoaderCircle size={14} className="spin" /> : <Check size={14} />}
                {tr('保存', 'Save', '儲存')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleting && (
        <Modal title={tr('删除统一账号', 'Delete unified account', '刪除統一帳號')} onClose={() => setDeleting(null)} width="540px">
          <div className="identity-delete">
            <p className="modal-description">
              {deleting.identity.referenceCount === 0
                ? tr(
                    `${deleting.identity.platformName} · ${deleting.identity.username} 还没有账号引用，删除它不会影响任何账号。`,
                    `${deleting.identity.platformName} · ${deleting.identity.username} is not referenced yet, so deleting it affects no accounts.`,
                    `${deleting.identity.platformName} · ${deleting.identity.username} 還沒有帳號引用，刪除它不會影響任何帳號。`
                  )
                : tr(
                    `${deleting.identity.platformName} · ${deleting.identity.username} 正被 ${deleting.identity.referenceCount} 个账号引用，请选择这些账号的出口。`,
                    `${deleting.identity.platformName} · ${deleting.identity.username} is referenced by ${deleting.identity.referenceCount} account(s). Choose what happens to them.`,
                    `${deleting.identity.platformName} · ${deleting.identity.username} 正被 ${deleting.identity.referenceCount} 個帳號引用，請選擇這些帳號的出口。`
                  )}
            </p>
            {deleting.identity.referenceCount > 0 && (
            <>
            <label className="identity-choice">
              <input
                type="radio"
                name="identity-delete-mode"
                checked={deleting.mode === 'keep'}
                onChange={() => setDeleting({ ...deleting, mode: 'keep', error: '' })}
              />
              <span>
                <strong>{tr('保留副本到各账号', 'Keep a copy in each account', '保留副本到各帳號')}</strong>
                <small>
                  {tr(
                    '引用账号把当前用户名和密码留成自己的值，之后与统一账号无关。',
                    'Referencing accounts keep the current username and password as their own values.',
                    '引用帳號把目前的使用者名稱和密碼留成自己的值，之後與統一帳號無關。'
                  )}
                </small>
              </span>
            </label>
            <label className="identity-choice">
              <input
                type="radio"
                name="identity-delete-mode"
                checked={deleting.mode === 'remove'}
                onChange={() => setDeleting({ ...deleting, mode: 'remove', error: '' })}
              />
              <span>
                <strong>{tr('一并删除引用账号', 'Delete the referencing accounts too', '一併刪除引用帳號')}</strong>
                <small>
                  {tr(
                    `${deleting.identity.referenceCount} 个账号会连同站点配置一起移入回收站，可以再恢复。`,
                    `${deleting.identity.referenceCount} account(s) move to the recycle bin and can be restored.`,
                    `${deleting.identity.referenceCount} 個帳號會連同站點設定一起移入回收筒，可以再恢復。`
                  )}
                </small>
              </span>
            </label>
            </>
            )}
            {deleting.error && <p className="form-error">{deleting.error}</p>}
            <div className="modal-actions">
              <button type="button" className="button button--ghost" onClick={() => setDeleting(null)}>
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={deleting.busy || (deleting.identity.referenceCount > 0 && !deleting.mode)}
                onClick={() => void confirmDelete()}
              >
                {deleting.busy ? <LoaderCircle size={14} className="spin" /> : <Trash2 size={14} />}
                {tr('删除', 'Delete', '刪除')}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {importOpen && (
        <Modal title={tr('从已有账号导入', 'Import from existing accounts', '從既有帳號匯入')} onClose={() => setImportOpen(false)} width="620px">
          <form className="identity-import" onSubmit={(event) => void submitImport(event)}>
            <p className="modal-description">
              {tr(
                '导入只创建统一账号，历史账号保持原样。需要的话可以顺手把它们改为引用。',
                'Importing only creates unified accounts; existing accounts stay untouched unless you convert them.',
                '匯入只建立統一帳號，歷史帳號保持原樣。需要的話可以順手把它們改為引用。'
              )}
            </p>
            {candidates === null && (
              <p className="identity-manager__empty">
                <LoaderCircle size={14} className="spin" /> {tr('正在整理可导入的账号…', 'Collecting accounts…', '正在整理可匯入的帳號…')}
              </p>
            )}
            {candidates !== null && candidates.length === 0 && (
              <p className="identity-manager__empty">
                {tr('没有可导入的账号（已引用的账号不会重复出现）。', 'Nothing to import — referenced accounts are excluded.', '沒有可匯入的帳號（已引用的帳號不會重複出現）。')}
              </p>
            )}
            {candidates !== null && candidates.length > 0 && (
              <>
                <ul className="identity-import__list">
                  {candidates.map((candidate, index) => (
                    <li key={`${candidate.username}-${index}`}>
                      <label>
                        <input
                          type="checkbox"
                          checked={selected.has(index)}
                          onChange={(event) =>
                            setSelected((current) => {
                              const next = new Set(current)
                              if (event.target.checked) next.add(index)
                              else next.delete(index)
                              return next
                            })
                          }
                        />
                        <span className="identity-row__main">
                          <strong>{candidate.username}</strong>
                          <small>
                            {candidate.platformName}
                            {' · '}
                            {tr(`${candidate.accountCount} 个账号`, `${candidate.accountCount} account(s)`, `${candidate.accountCount} 個帳號`)}
                          </small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <label className="identity-form__check">
                  <input
                    type="checkbox"
                    checked={convertAccounts}
                    onChange={(event) => setConvertAccounts(event.target.checked)}
                  />
                  <span>
                    {tr('导入后把这些账号改为引用', 'Convert these accounts to references', '匯入後把這些帳號改為引用')}
                    <small>
                      {tr(
                        '默认不勾，历史账号不动；勾选后用户名和密码一致的账号才会被改。',
                        'Off by default. When on, only accounts with matching credentials are converted.',
                        '預設不勾，歷史帳號不動；勾選後使用者名稱和密碼一致的帳號才會被改。'
                      )}
                    </small>
                  </span>
                </label>
              </>
            )}
            {importError && <p className="form-error">{importError}</p>}
            <div className="modal-actions">
              <button type="button" className="button button--ghost" onClick={() => setImportOpen(false)}>
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                className="button button--primary"
                disabled={importBusy || !candidates || candidates.length === 0 || selected.size === 0}
              >
                {importBusy ? <LoaderCircle size={14} className="spin" /> : <Download size={14} />}
                {tr(`导入 ${selected.size} 个`, `Import ${selected.size}`, `匯入 ${selected.size} 個`)}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
