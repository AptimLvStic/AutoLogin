import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Check,
  Clock3,
  Download,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Link2,
  LoaderCircle,
  Pencil,
  Plus,
  Power,
  Search,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react'
import type {
  IdentityImportCandidate,
  LoginBatchState,
  IdentityPlatform,
  ReusableIdentityView
} from '@shared/types'
import type { Notify } from './Toast'
import { useI18n } from '../i18n'
import { InfoTip } from './InfoTip'
import { Modal } from './Modal'
import { PLATFORM_TINT, PlatformMark } from './PlatformMark'
import { ThemedSelect } from './ThemedSelect'

const PLATFORM_OPTIONS: Array<{ value: IdentityPlatform; label: string }> = [
  { value: 'google', label: 'Google' },
  { value: 'github', label: 'GitHub' },
  { value: 'apple', label: 'Apple' },
  { value: 'microsoft', label: 'Microsoft' },
  { value: 'feishu', label: '飞书' },
  { value: 'custom', label: '自定义…' }
]

type IdentityFilter = 'all' | 'enabled' | 'disabled' | 'unused'

type EditorState = {
  identityId?: string
  platform: IdentityPlatform
  platformName: string
  username: string
  password: string
  enabled: boolean
  revealPassword: boolean
  /** 密码是从已保存记录里取出来的，收起时清空，避免误把明文提交回去。 */
  passwordFetched: boolean
  busy: boolean
  error: string
}

type DeleteState = {
  identity: ReusableIdentityView
  mode: '' | 'keep' | 'remove'
  busy: boolean
  error: string
}

function platformLabel(platform: IdentityPlatform, platformName: string): string {
  if (platform === 'custom') return platformName.trim() || '自定义'
  return PLATFORM_OPTIONS.find((option) => option.value === platform)?.label ?? platform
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
  const { tr, formatDate } = useI18n()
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
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<IdentityFilter>('all')
  const [verifyState, setVerifyState] = useState<{ identityId: string; busy: boolean } | null>(null)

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

  const list = useMemo(() => rows ?? [], [rows])

  const stats = useMemo(() => {
    const enabled = list.filter((row) => row.enabled).length
    const referenced = list.reduce((sum, row) => sum + row.referenceCount, 0)
    return {
      total: list.length,
      enabled,
      disabled: list.length - enabled,
      referenced,
      unused: list.filter((row) => row.referenceCount === 0).length
    }
  }, [list])

  const visible = useMemo(() => {
    const keyword = query.trim().toLowerCase()
    return list
      .filter((row) => {
        if (!keyword) return true
        return (
          row.username.toLowerCase().includes(keyword) ||
          row.platformName.toLowerCase().includes(keyword)
        )
      })
      .filter((row) => {
        if (filter === 'enabled') return row.enabled
        if (filter === 'disabled') return !row.enabled
        if (filter === 'unused') return row.referenceCount === 0
        return true
      })
      .slice()
      .sort(
        (left, right) =>
          Number(right.enabled) - Number(left.enabled) ||
          (right.updatedAt || '').localeCompare(left.updatedAt || '')
      )
  }, [list, query, filter])

  const filterOptions: Array<{ value: IdentityFilter; label: string; count: number }> = [
    { value: 'all', label: tr('全部', 'All', '全部'), count: stats.total },
    { value: 'enabled', label: tr('已启用', 'Enabled', '已啟用'), count: stats.enabled },
    { value: 'disabled', label: tr('已停用', 'Disabled', '已停用'), count: stats.disabled },
    { value: 'unused', label: tr('未被引用', 'Unused', '未被引用'), count: stats.unused }
  ]

  function formatMoment(value?: string): string {
    if (!value) return tr('尚未使用', 'Not used yet', '尚未使用')
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return tr('时间未知', 'Unknown time', '時間未知')
    return formatDate(date, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  }

  function openCreate(): void {
    setEditor({
      platform: 'github',
      platformName: '',
      username: '',
      password: '',
      enabled: true,
      revealPassword: false,
      passwordFetched: false,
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
      revealPassword: false,
      passwordFetched: false,
      busy: false,
      error: ''
    })
  }

  /** 编辑已保存的统一账号时，眼睛按钮要能看到真实密码，而不是只能看刚输入的字符。 */
  async function togglePasswordVisibility(): Promise<void> {
    if (!editor) return
    if (editor.revealPassword) {
      setEditor({
        ...editor,
        revealPassword: false,
        ...(editor.passwordFetched ? { password: '', passwordFetched: false } : {})
      })
      return
    }
    if (editor.identityId && !editor.password) {
      try {
        const reveal = await window.autologin.identities.reveal(editor.identityId)
        setEditor({ ...editor, password: reveal.password, passwordFetched: true, revealPassword: true })
      } catch (reason) {
        notify(
          'error',
          reason instanceof Error ? reason.message : tr('读取已保存的密码失败', 'Could not read the saved password', '讀取已儲存的密碼失敗')
        )
      }
      return
    }
    setEditor({ ...editor, revealPassword: true })
  }

  /**
   * 用一个引用它的账号跑一次登录，验证这份凭据是否还能用。
   * 只取第一个引用账号，走与列表「登录」按钮相同的 startBatch 流程。
   */
  async function verifyIdentity(identity: ReusableIdentityView): Promise<void> {
    if (verifyState?.busy) return
    const referenceHint = tr(
      '还没有账号引用它，先在账号里引用这份凭据再验证',
      'Not referenced yet — link it from an account first',
      '還沒有帳號引用它，先在帳號裡引用這份憑證再驗證'
    )
    if (identity.referenceCount === 0) {
      notify('info', referenceHint)
      return
    }
    try {
      const running = await window.autologin.login.getBatchState()
      if (running?.active) {
        notify(
          'info',
          tr('正在登录其他账号，稍后再验证', 'Another login is running — try again shortly', '正在登入其他帳號，稍後再驗證')
        )
        return
      }
      const accounts = await window.autologin.accounts.list()
      const target = accounts.find((entry) => entry.identityId === identity.id)
      if (!target) {
        notify('info', referenceHint)
        return
      }
      setVerifyState({ identityId: identity.id, busy: true })
      await window.autologin.login.startBatch([target.id])
      const deadline = Date.now() + 120_000
      let state: LoginBatchState | null = null
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 700))
        state = await window.autologin.login.getBatchState()
        if (!state || !state.active) break
      }
      const item = state?.items.find((entry) => entry.accountId === target.id) ?? state?.items[0]
      const siteName = item?.siteName || target.site.name || target.site.startUrl
      const label = platformLabel(identity.platform, identity.platformName) + ' · ' + identity.username
      if (item?.status === 'success') {
        notify(
          'success',
          tr('统一账号可用：' + label + ' 成功登录 ' + siteName, 'Unified account works: ' + label + ' signed in to ' + siteName, '統一帳號可用：' + label + ' 成功登入 ' + siteName)
        )
      } else if (item?.status === 'manual') {
        notify(
          'info',
          tr(
            '凭据已自动填写，' + siteName + ' 需要人工完成验证码或二次验证',
            'Credentials filled in; ' + siteName + ' needs a human to finish the captcha or 2FA',
            '憑證已自動填入，' + siteName + ' 需要人工完成驗證碼或兩步驟驗證'
          )
        )
      } else if (!item || item.status === 'canceled') {
        notify('info', tr('验证已取消', 'Verification cancelled', '驗證已取消'))
      } else {
        notify(
          'error',
          tr(
            '统一账号验证失败：' + (item.message || siteName),
            'Unified account check failed: ' + (item.message || siteName),
            '統一帳號驗證失敗：' + (item.message || siteName)
          )
        )
      }
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('验证失败', 'Verification failed', '驗證失敗'))
    } finally {
      setVerifyState(null)
      try {
        await window.autologin.login.close()
      } catch {
        /* 关闭失败不影响验证结论 */
      }
    }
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
              '已删除统一账号，' + result.affectedAccounts + ' 个账号保留了自己的凭据',
              'Unified account removed; ' + result.affectedAccounts + ' account(s) kept their own credentials',
              '已刪除統一帳號，' + result.affectedAccounts + ' 個帳號保留了自己的憑證'
            )
          : tr(
              '已删除统一账号，' + result.affectedAccounts + ' 个账号移入回收站',
              'Unified account removed; ' + result.affectedAccounts + ' account(s) moved to the recycle bin',
              '已刪除統一帳號，' + result.affectedAccounts + ' 個帳號移入回收筒'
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
        tr(
          '已导入 ' + picked.length + ' 个统一账号',
          'Imported ' + picked.length + ' unified account(s)',
          '已匯入 ' + picked.length + ' 個統一帳號'
        )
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

  const editingReferences =
    editor?.identityId ? (list.find((row) => row.id === editor.identityId)?.referenceCount ?? 0) : 0
  const editorPlatformName = editor ? platformLabel(editor.platform, editor.platformName) : ''

  return (
    <div className="identity-manager">
      <div className="identity-manager__head">
        <div className="identity-manager__intro">
          <h3>
            {tr('统一账号', 'Unified accounts', '統一帳號')}
            <InfoTip>
              {tr(
                '跨站点复用一份凭据。账号引用统一账号时不再复制密码，改动会同步到所有引用它的账号。',
                'Reuse one credential across sites. Referencing accounts do not copy the password, and edits sync to every account that references it.',
                '跨站點重用一份憑證。帳號引用統一帳號時不再複製密碼，改動會同步到所有引用它的帳號。'
              )}
            </InfoTip>
          </h3>
          <p>
            {tr(
              '一处保存，多处复用。改动会自动同步到所有引用它的账号。',
              'Store once, reuse everywhere. Edits sync to every account that references it.',
              '一處儲存，多處重用。改動會自動同步到所有引用它的帳號。'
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

      {rows !== null && list.length > 0 && (
        <>
          <div className="identity-stats">
            <div className="identity-stat">
              <span className="identity-stat__value">{stats.total}</span>
              <span className="identity-stat__label">{tr('统一账号', 'Unified accounts', '統一帳號')}</span>
            </div>
            <div className="identity-stat">
              <span className="identity-stat__value">{stats.enabled}</span>
              <span className="identity-stat__label">{tr('已启用', 'Enabled', '已啟用')}</span>
            </div>
            <div className="identity-stat">
              <span className="identity-stat__value">{stats.disabled}</span>
              <span className="identity-stat__label">{tr('已停用', 'Disabled', '已停用')}</span>
            </div>
            <div className="identity-stat">
              <span className="identity-stat__value">{stats.referenced}</span>
              <span className="identity-stat__label">{tr('被引用账号', 'Referenced accounts', '被引用帳號')}</span>
            </div>
          </div>

          <div className="identity-toolbar">
            <label className="identity-search">
              <Search size={14} />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tr('搜索平台或用户名', 'Search platform or username', '搜尋平台或使用者名稱')}
                aria-label={tr('搜索统一账号', 'Search unified accounts', '搜尋統一帳號')}
              />
              {query && (
                <button
                  type="button"
                  className="identity-search__clear"
                  onClick={() => setQuery('')}
                  aria-label={tr('清除搜索', 'Clear search', '清除搜尋')}
                >
                  <X size={13} />
                </button>
              )}
            </label>
            <div className="identity-filters" role="group" aria-label={tr('筛选统一账号', 'Filter unified accounts', '篩選統一帳號')}>
              {filterOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  className={'identity-filter' + (filter === option.value ? ' is-active' : '')}
                  aria-pressed={filter === option.value}
                  onClick={() => setFilter(option.value)}
                >
                  {option.label}
                  <span>{option.count}</span>
                </button>
              ))}
            </div>
          </div>
        </>
      )}

      {rows !== null && list.length === 0 && (
        <div className="identity-empty">
          <span className="identity-empty__mark" aria-hidden="true">
            <KeyRound size={22} />
          </span>
          <h4>{tr('还没有统一账号', 'No unified accounts yet', '還沒有統一帳號')}</h4>
          <p>
            {tr(
              '把 Google、GitHub、Microsoft 这类跨站点复用的凭据存一次，添加账号时就能直接引用，改密码也只改一处。',
              'Save a credential you reuse across sites once — then reference it when adding accounts, and change the password in one place.',
              '把 Google、GitHub、Microsoft 這類跨站點重用的憑證存一次，新增帳號時就能直接引用，改密碼也只改一處。'
            )}
          </p>
          <div className="identity-empty__actions">
            <button type="button" className="button button--primary button--small" onClick={openCreate}>
              <Plus size={14} />
              {tr('新建统一账号', 'New unified account', '建立統一帳號')}
            </button>
            <button type="button" className="button button--ghost button--small" onClick={() => void openImport()}>
              <Download size={14} />
              {tr('从已有账号导入', 'Import from accounts', '從既有帳號匯入')}
            </button>
          </div>
        </div>
      )}

      {rows !== null && list.length > 0 && visible.length === 0 && (
        <p className="identity-manager__empty">
          {tr(
            '没有匹配的统一账号，换个关键词或筛选试试。',
            'No unified account matches. Try another keyword or filter.',
            '沒有符合的統一帳號，換個關鍵字或篩選試試。'
          )}
        </p>
      )}

      {visible.length > 0 && (
        <ul className="identity-list">
          {visible.map((identity) => (
            <li key={identity.id} className={'identity-card' + (identity.enabled ? '' : ' is-disabled')}>
              <span
                className="identity-card__mark"
                style={{ '--identity-tint': PLATFORM_TINT[identity.platform] } as React.CSSProperties}
                aria-hidden="true"
              >
                <PlatformMark platform={identity.platform} label={identity.platformName} />
              </span>
              <button
                type="button"
                className="identity-card__open"
                onClick={() => openEdit(identity)}
                aria-label={tr('编辑 ', 'Edit ', '編輯 ') + identity.platformName + ' · ' + identity.username}
              >
                <span className="identity-card__title">
                  <strong>{identity.username}</strong>
                  <span className="identity-chip identity-chip--platform">{identity.platformName}</span>
                  {identity.enabled ? (
                    <span className="identity-chip identity-chip--on">{tr('启用', 'Enabled', '啟用')}</span>
                  ) : (
                    <span className="identity-chip identity-chip--off">{tr('已停用', 'Disabled', '已停用')}</span>
                  )}
                </span>
                <span className="identity-card__meta">
                  <span className={identity.referenceCount > 0 ? 'is-linked' : ''}>
                    <Link2 size={12} />
                    {identity.referenceCount > 0
                      ? tr(
                          '被 ' + identity.referenceCount + ' 个账号引用',
                          'Used by ' + identity.referenceCount + ' account(s)',
                          '被 ' + identity.referenceCount + ' 個帳號引用'
                        )
                      : tr('还没有账号引用', 'Not referenced yet', '還沒有帳號引用')}
                  </span>
                  <span>
                    <Clock3 size={12} />
                    {tr('更新于 ', 'Updated ', '更新於 ') + formatMoment(identity.updatedAt)}
                  </span>
                  {identity.lastUsedAt && (
                    <span>
                      <History size={12} />
                      {tr('最近使用 ', 'Last used ', '最近使用 ') + formatMoment(identity.lastUsedAt)}
                    </span>
                  )}
                </span>
              </button>
              <div className="identity-card__actions">
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void verifyIdentity(identity)}
                  disabled={identity.referenceCount === 0 || Boolean(verifyState?.busy)}
                  aria-label={tr('验证可用性', 'Check it works', '驗證可用性')}
                  title={
                    identity.referenceCount === 0
                      ? tr('还没有账号引用它，无法验证', 'Not referenced yet, so there is nothing to sign in to', '還沒有帳號引用它，無法驗證')
                      : tr('用一个引用它的账号试登录', 'Sign in through an account that references it', '用一個引用它的帳號試登入')
                  }
                >
                  {verifyState?.identityId === identity.id && verifyState.busy ? (
                    <LoaderCircle size={14} className="spin" />
                  ) : (
                    <ShieldCheck size={14} />
                  )}
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => openEdit(identity)}
                  aria-label={tr('编辑', 'Edit', '編輯')}
                  title={tr('编辑', 'Edit', '編輯')}
                >
                  <Pencil size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void toggleEnabled(identity)}
                  aria-label={identity.enabled ? tr('停用', 'Disable', '停用') : tr('启用', 'Enable', '啟用')}
                  title={identity.enabled ? tr('停用', 'Disable', '停用') : tr('启用', 'Enable', '啟用')}
                >
                  <Power size={14} />
                </button>
                <button
                  type="button"
                  className="icon-button identity-card__delete"
                  onClick={() => setDeleting({ identity, mode: '', busy: false, error: '' })}
                  aria-label={tr('删除', 'Delete', '刪除')}
                  title={tr('删除', 'Delete', '刪除')}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {editor && (
        <Modal
          title={editor.identityId ? tr('编辑统一账号', 'Edit unified account', '編輯統一帳號') : tr('新建统一账号', 'New unified account', '建立統一帳號')}
          onClose={() => setEditor(null)}
          width="560px"
        >
          <form className="identity-form" onSubmit={(event) => void submitEditor(event)}>
            <div
              className="identity-form__banner"
              style={{ '--identity-tint': PLATFORM_TINT[editor.platform] } as React.CSSProperties}
            >
              <span className="identity-form__banner-mark" aria-hidden="true">
                <PlatformMark platform={editor.platform} label={editorPlatformName} />
              </span>
              <span className="identity-form__banner-text">
                <strong>{editorPlatformName}</strong>
                <small>
                  {editor.identityId
                    ? editingReferences > 0
                      ? tr(
                          '被 ' + editingReferences + ' 个账号引用，保存后同步更新这些账号',
                          'Referenced by ' + editingReferences + ' account(s); saving updates them all',
                          '被 ' + editingReferences + ' 個帳號引用，儲存後同步更新這些帳號'
                        )
                      : tr('还没有账号引用它', 'No account references it yet', '還沒有帳號引用它')
                    : tr('保存后可以在添加账号时直接引用这份凭据', 'Once saved, accounts can reference this credential', '儲存後可以在新增帳號時直接引用這份憑證')}
                </small>
              </span>
            </div>

            <div className="field">
              <span className="field__label">{tr('平台', 'Platform', '平台')}</span>
              <span className="select-shell">
                <ThemedSelect
                  value={editor.platform}
                  options={PLATFORM_OPTIONS}
                  ariaLabel={tr('平台', 'Platform', '平台')}
                  onChange={(value) =>
                    setEditor({ ...editor, platform: value as IdentityPlatform })
                  }
                />
              </span>
            </div>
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
                  type={editor.revealPassword ? 'text' : 'password'}
                  value={editor.password}
                  onChange={(event) => setEditor({ ...editor, password: event.target.value })}
                  placeholder={tr('输入密码', 'Enter password', '輸入密碼')}
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="input-action"
                  onClick={() => void togglePasswordVisibility()}
                  aria-label={
                    editor.revealPassword
                      ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                      : tr('显示密码', 'Show password', '顯示密碼')
                  }
                  title={
                    editor.revealPassword
                      ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                      : tr('显示密码', 'Show password', '顯示密碼')
                  }
                >
                  {editor.revealPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </span>
            </label>
            <label className="identity-toggle">
              <input
                type="checkbox"
                checked={editor.enabled}
                onChange={(event) => setEditor({ ...editor, enabled: event.target.checked })}
              />
              <span>
                <strong>{tr('启用', 'Enabled', '啟用')}</strong>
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
                    deleting.identity.platformName + ' · ' + deleting.identity.username + ' 还没有账号引用，删除它不会影响任何账号。',
                    deleting.identity.platformName + ' · ' + deleting.identity.username + ' is not referenced yet, so deleting it affects no accounts.',
                    deleting.identity.platformName + ' · ' + deleting.identity.username + ' 還沒有帳號引用，刪除它不會影響任何帳號。'
                  )
                : tr(
                    deleting.identity.platformName + ' · ' + deleting.identity.username + ' 正被 ' + deleting.identity.referenceCount + ' 个账号引用，请选择这些账号的出口。',
                    deleting.identity.platformName + ' · ' + deleting.identity.username + ' is referenced by ' + deleting.identity.referenceCount + ' account(s). Choose what happens to them.',
                    deleting.identity.platformName + ' · ' + deleting.identity.username + ' 正被 ' + deleting.identity.referenceCount + ' 個帳號引用，請選擇這些帳號的出口。'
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
                        deleting.identity.referenceCount + ' 个账号会连同站点配置一起移入回收站，可以再恢复。',
                        deleting.identity.referenceCount + ' account(s) move to the recycle bin and can be restored.',
                        deleting.identity.referenceCount + ' 個帳號會連同站點設定一起移入回收筒，可以再恢復。'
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
                    <li key={candidate.username + '-' + index}>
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
                            {tr(
                              candidate.accountCount + ' 个账号',
                              candidate.accountCount + ' account(s)',
                              candidate.accountCount + ' 個帳號'
                            )}
                          </small>
                        </span>
                      </label>
                    </li>
                  ))}
                </ul>
                <label className="identity-toggle">
                  <input
                    type="checkbox"
                    checked={convertAccounts}
                    onChange={(event) => setConvertAccounts(event.target.checked)}
                  />
                  <span>
                    <strong>{tr('导入后把这些账号改为引用', 'Convert these accounts to references', '匯入後把這些帳號改為引用')}</strong>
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
                {tr('导入 ' + selected.size + ' 个', 'Import ' + selected.size, '匯入 ' + selected.size + ' 個')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
