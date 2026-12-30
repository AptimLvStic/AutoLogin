import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Clock3,
  Copy,
  Download,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Link2,
  Pencil,
  Plus,
  Power,
  Search,
  ShieldCheck,
  Trash2,
  UserRound,
  X
} from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'
import type {
  IdentityImportCandidate,
  OtpConfig,
  IdentityPlatform,
  IdentityVerifyState,
  ReusableIdentityView
} from '@shared/types'
import { defaultIdentityLoginUrl } from '@shared/identity-login'
import type { Notify } from './Toast'
import { useI18n } from '../i18n'
import { InfoTip } from './InfoTip'
import { ConfirmDialog, Modal } from './Modal'
import { PLATFORM_TINT, PlatformMark } from './PlatformMark'
import { OtpCard, type OtpCardStatus } from './OtpCard'
import { OtpQrDialog, type OtpQrTarget } from './OtpQrDialog'
import { OtpSecretEditor } from './OtpSecretEditor'
import { parseOtpBackup, serializeOtpBackup } from '@shared/otp-backup'
import { DEFAULT_OTP_CONFIG } from '@shared/types'
import { fileToastActions } from '../toast-actions'
import { OtpLiveCode, OtpRing, formatOtpDigits, useLiveOtpState } from './OtpLiveCode'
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
  siteUrl: string
  /** 二次验证 TOTP 密钥；编辑时留空表示不改。 */
  otpSecret: string
  /** 发行方或账号标签，和密钥一起保存。 */
  otpIssuer: string
  /** TOTP 参数（算法 / 位数 / 周期），默认跟统一配置。 */
  otpConfig: OtpConfig
  /** 参数是用户手动改过的，不再被预览覆盖。 */
  otpConfigTouched: boolean
  /** 已保存的账号原来有没有 2FA 密钥。 */
  hasOtp: boolean
  /** 用户点了「清除」，保存时把已有密钥删掉。 */
  otpClear: boolean
  /** 已保存的密钥按需取回，收起时清空，明文只在内存里。 */
  savedOtpSecret: string
  /** 显示编辑面板（新增 / 更换密钥）还是已保存摘要。 */
  otpEditing: boolean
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
  const [toggleBusyIds, setToggleBusyIds] = useState<Set<string>>(() => new Set())
  const [importCandidatesBusy, setImportCandidatesBusy] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<IdentityFilter>('all')
  const [verifyState, setVerifyState] = useState<IdentityVerifyState | null>(null)
  const [otpBackupBusy, setOtpBackupBusy] = useState(false)
  const [otpBackupAction, setOtpBackupAction] = useState<'export' | 'import' | null>(null)
  const [otpBackupMessage, setOtpBackupMessage] = useState('')
  const [otpSecretBusy, setOtpSecretBusy] = useState(false)
  const [otpCopyBusy, setOtpCopyBusy] = useState(false)
  const [otpQrBusy, setOtpQrBusy] = useState(false)
  const [otpQrTarget, setOtpQrTarget] = useState<OtpQrTarget | null>(null)
  const [otpClearConfirm, setOtpClearConfirm] = useState(false)
  const [editorOtpRevealed, setEditorOtpRevealed] = useState(false)
  const otpQrRequestRef = useRef(0)
  const notifiedVerifyRef = useRef('')
  const toggleBusyIdsRef = useRef(new Set<string>())
  const editorSubmitBusyRef = useRef(false)
  const deleteSubmitBusyRef = useRef(false)
  const importCandidatesBusyRef = useRef(false)
  const importSubmitBusyRef = useRef(false)

  // 编辑弹框里的动态码走和账号行相同的取码 hook：取一次码后本地每秒自减，只读不续期。
  const editorHasSavedOtp = Boolean(editor?.identityId && editor.hasOtp && !editor.otpClear)
  const editorOtpActive = Boolean(editor && (editor.otpSecret.trim() || (editorHasSavedOtp && editorOtpRevealed)))
  const { code: editorOtp, status: editorOtpLoadStatus } = useLiveOtpState(
    {
      secret: editor?.otpSecret.trim() || undefined,
      identityId: editor && !editor.otpSecret.trim() && editorHasSavedOtp ? editor.identityId : undefined
    },
    editorOtpActive
  )

  // 状态词和账号抽屉一致：已启用 / 待保存 / 未设置。
  const editorOtpStatus: OtpCardStatus = editor?.otpSecret.trim()
    ? 'pending'
    : editorHasSavedOtp
      ? 'enabled'
      : 'unset'
  const editorOtpConfig = editorOtp?.config ?? editor?.otpConfig ?? DEFAULT_OTP_CONFIG

  async function copyEditorOtpCode(): Promise<void> {
    if (!editorOtp) return
    // 周期可能不是 30 秒，提示跟着真实周期走。
    const period = editorOtp.period
    try {
      await window.autologin.clipboard.writeSecret(editorOtp.code)
      notify(
        'success',
        tr(
          `验证码已复制，${period} 秒内有效`,
          `Code copied — valid for ${period} seconds`,
          `驗證碼已複製，${period} 秒內有效`
        )
      )
    } catch {
      notify('error', tr('无法写入剪贴板', 'Could not write to the clipboard', '無法寫入剪貼簿'))
    }
  }

  const load = useCallback(async () => {
    try {
      const next = await window.autologin.identities.list()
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

  useEffect(() => {
    otpQrRequestRef.current += 1
    setOtpQrBusy(false)
    setOtpQrTarget(null)
  }, [editor?.identityId])

  useEffect(() => {
    if (!editorOtpRevealed) return
    const timer = window.setTimeout(() => setEditorOtpRevealed(false), 10000)
    return () => window.clearTimeout(timer)
  }, [editorOtpRevealed])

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

  /** 导出令牌备份：和账号抽屉里的两步验证卡使用同一份序列化格式。 */
  async function exportIdentityOtpBackup(): Promise<void> {
    if (!editor?.identityId || otpBackupBusy) return
    setOtpBackupAction('export')
    setOtpBackupBusy(true)
    setOtpBackupMessage('')
    try {
      const reveal = await window.autologin.identities.revealOtp(editor.identityId)
      const content = serializeOtpBackup([
        {
          issuer: reveal.issuer ?? (editor.platformName.trim() || undefined),
          label: editor.platformName.trim() || undefined,
          siteUrl: editor.siteUrl.trim() || undefined,
          username: editor.username.trim() || undefined,
          secret: reveal.secret,
          config: reveal.config,
          accountId: editor.identityId
        }
      ])
      const now = new Date()
      const pad = (value: number): string => String(value).padStart(2, '0')
      const stamp =
        String(now.getFullYear()) +
        pad(now.getMonth() + 1) +
        pad(now.getDate()) +
        pad(now.getHours()) +
        pad(now.getMinutes()) +
        pad(now.getSeconds())
      const label =
        (editor.otpIssuer || editor.platformName || editor.username || 'token')
          .replace(/[\\/:*?"<>|\s]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 40) || 'token'
      const result = await window.autologin.data.saveText({
        content,
        fileName: 'AutoLogin-OTP-' + label + '-' + stamp + '.json',
        extension: 'json'
      })
      if (result.canceled) return
      setOtpBackupMessage('')
      notify(
        'success',
        tr(
          '令牌备份已导出，文件里是明文密钥，请存放在安全的地方。',
          'Token backup exported. The file holds the secret in plain text — keep it somewhere safe.',
          '已匯出令牌備份。檔案裡是明文密鑰，請存放在安全的地方。'
        ),
        fileToastActions(tr, result.filePath, notify)
      )
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : tr('导出令牌备份失败', 'Could not export the token backup.', '匯出令牌備份失敗')
      setOtpBackupMessage(message)
      notify('error', message)
    } finally {
      setOtpBackupBusy(false)
      setOtpBackupAction(null)
    }
  }

  /** 导入令牌备份：先填进表单，点保存才生效。 */
  async function importIdentityOtpBackup(file: File): Promise<void> {
    if (otpBackupBusy) return
    setOtpBackupAction('import')
    setOtpBackupBusy(true)
    setOtpBackupMessage('')
    try {
      const tokens = parseOtpBackup(await file.text())
      const token = tokens[0]
      if (!token) {
        throw new Error(
          tr('备份文件里没有可识别的令牌', 'No token found in the backup.', '備份檔案裡沒有可辨識的令牌')
        )
      }
      setEditor((current) =>
        current
          ? {
              ...current,
              otpSecret: token.secret,
              otpIssuer: token.issuer ?? '',
              otpConfig: token.config,
              otpConfigTouched: true,
              otpClear: false
            }
          : current
      )
      setOtpBackupMessage(
        tokens.length > 1
          ? tr(
              '备份里有 {count} 个令牌，已载入第一个，点「保存」后生效。',
              'The backup holds {count} tokens; the first one is loaded. Use Save to apply it.',
              '備份裡有 {count} 個令牌，已載入第一個，點「儲存」後生效。',
              { count: tokens.length }
            )
          : tr(
              '已载入令牌，点「保存」后生效。',
              'Token loaded. Use Save to apply it.',
              '已載入令牌，點「儲存」後生效。'
            )
      )
      notify('success', tr('已导入令牌', 'Token imported.', '已匯入令牌'))
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : tr('导入令牌备份失败', 'Could not import the token backup.', '匯入令牌備份失敗')
      setOtpBackupMessage(message)
      notify('error', message)
    } finally {
      setOtpBackupBusy(false)
      setOtpBackupAction(null)
    }
  }

  function openCreate(): void {
    closeOtpQr()
    setOtpBackupMessage('')
    setEditor({
      platform: 'github',
      platformName: '',
      username: '',
      password: '',
      siteUrl: '',
      otpSecret: '',
      otpIssuer: '',
      otpConfig: DEFAULT_OTP_CONFIG,
      otpConfigTouched: false,
      hasOtp: false,
      otpClear: false,
      savedOtpSecret: '',
      otpEditing: true,
      enabled: true,
      revealPassword: false,
      passwordFetched: false,
      busy: false,
      error: ''
    })
  }

  function openEdit(identity: ReusableIdentityView): void {
    closeOtpQr()
    setOtpBackupMessage('')
    setEditorOtpRevealed(false)
    setEditor({
      identityId: identity.id,
      platform: identity.platform,
      platformName: identity.platformName,
      username: identity.username,
      password: '',
      siteUrl: identity.siteUrl ?? '',
      otpSecret: '',
      otpIssuer: identity.otpIssuer ?? '',
      otpConfig: identity.otpConfig ?? DEFAULT_OTP_CONFIG,
      otpConfigTouched: false,
      hasOtp: identity.hasOtp,
      otpClear: false,
      savedOtpSecret: '',
      otpEditing: !identity.hasOtp,
      enabled: identity.enabled,
      revealPassword: false,
      passwordFetched: false,
      busy: false,
      error: ''
    })
  }

  /** 已保存的两步验证密钥按需取回：展开时读一次，收起立即清空，明文只在内存里。 */
  async function toggleSavedOtpSecret(): Promise<void> {
    if (!editor || otpSecretBusy || otpCopyBusy) return
    if (editor.savedOtpSecret) {
      setEditor({ ...editor, savedOtpSecret: '' })
      return
    }
    if (!editor.identityId) return
    setOtpSecretBusy(true)
    try {
      const reveal = await window.autologin.identities.revealOtp(editor.identityId)
      setEditor({ ...editor, savedOtpSecret: reveal.secret })
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法读取两步验证密钥', 'Could not read the two-factor secret', '無法讀取兩步驟驗證密鑰')
      )
    } finally {
      setOtpSecretBusy(false)
    }
  }

  async function copyEditorOtpSecret(): Promise<void> {
    if (!editor || !editorHasSavedOtp || otpSecretBusy || otpCopyBusy) return
    setOtpCopyBusy(true)
    try {
      const secret =
        editor.savedOtpSecret ||
        (editor.identityId ? (await window.autologin.identities.revealOtp(editor.identityId)).secret : '')
      if (!secret) return
      await window.autologin.clipboard.writeSecret(secret)
      notify(
        'success',
        tr('密钥已复制，30 秒后自动清除', 'Secret copied and will clear in 30 seconds', '密鑰已複製，30 秒後自動清除')
      )
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('复制失败', 'Copy failed', '複製失敗'))
    } finally {
      setOtpCopyBusy(false)
    }
  }

  async function showEditorOtpQr(): Promise<void> {
    if (!editor?.identityId || !editorHasSavedOtp || otpQrBusy) return
    const identityId = editor.identityId
    const platformName = editor.platformName.trim()
    const fallbackIssuer =
      editor.otpIssuer.trim() ||
      platformName ||
      platformLabel(editor.platform, platformName)
    const username = editor.username.trim()
    const requestId = ++otpQrRequestRef.current
    setOtpQrBusy(true)
    try {
      const reveal = await window.autologin.identities.revealOtp(identityId)
      if (requestId !== otpQrRequestRef.current) return
      setOtpQrTarget({
        secret: reveal.secret,
        issuer: reveal.issuer?.trim() || fallbackIssuer,
        label: platformName || fallbackIssuer,
        username: username || undefined,
        config: reveal.config,
        expiresAt: reveal.expiresAt
      })
    } catch (reason) {
      if (requestId === otpQrRequestRef.current) {
        notify(
          'error',
          reason instanceof Error
            ? reason.message
            : tr('无法读取两步验证密钥', 'Could not read the two-factor secret', '無法讀取兩步驟驗證密鑰')
        )
      }
    } finally {
      if (requestId === otpQrRequestRef.current) setOtpQrBusy(false)
    }
  }

  function closeOtpQr(): void {
    otpQrRequestRef.current += 1
    setOtpQrBusy(false)
    setOtpQrTarget(null)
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
        setEditor((current) => current === editor
          ? { ...editor, password: reveal.password, passwordFetched: true, revealPassword: true }
          : current)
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
   * 到平台做一次真实登录认证：后端用系统浏览器打开该平台的登录页，自动填一次
   * 账号密码。用户确认登录成功后记录验证时间。
   */
  async function startVerify(identity: ReusableIdentityView): Promise<void> {
    if (verifyState?.active) return
    const loginUrl = identity.siteUrl?.trim() || defaultIdentityLoginUrl(identity.platform)
    if (!loginUrl) {
      notify(
        'info',
        tr(
          '这个统一账号还没有登录地址，先在编辑里填上平台登录页地址',
          'This account has no login URL yet — add one in the editor',
          '這個統一帳號還沒有登入網址，先在編輯裡填上平台登入頁網址'
        )
      )
      return
    }
    notifiedVerifyRef.current = ''
    try {
      const next = await window.autologin.identities.verify(identity.id)
      setVerifyState(next)
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('无法打开平台登录页', 'Could not open the platform login page', '無法開啟平台登入頁'))
    }
  }

  function retryVerify(): void {
    const identity = list.find((row) => row.id === verifyState?.identityId)
    if (identity) void startVerify(identity)
  }

  async function confirmVerify(): Promise<void> {
    try {
      setVerifyState(await window.autologin.identities.confirmVerify())
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('记录验证结果失败', 'Could not record the result', '記錄驗證結果失敗'))
    }
  }

  async function cancelVerify(): Promise<void> {
    try {
      const next = await window.autologin.identities.cancelVerify()
      setVerifyState(next && next.status !== 'idle' ? next : null)
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('取消验证失败', 'Could not cancel', '取消驗證失敗'))
    }
  }

  /** 验证在跑的时候轮询后端状态。 */
  useEffect(() => {
    if (!verifyState?.active) return
    const timer = window.setInterval(() => {
      void window.autologin.identities
        .verifyState()
        .then((next) => {
          if (next) setVerifyState(next)
        })
        .catch(() => undefined)
    }, 900)
    return () => window.clearInterval(timer)
  }, [verifyState?.active, verifyState?.identityId])

  /** 有结论时提示一次，并刷新列表把「已验证」时间显示出来。 */
  useEffect(() => {
    if (!verifyState) return
    const { status } = verifyState
    if (status !== 'success' && status !== 'failed' && status !== 'canceled') return
    const key = verifyState.identityId + ':' + status + ':' + (verifyState.finishedAt ?? '')
    if (notifiedVerifyRef.current === key) return
    notifiedVerifyRef.current = key
    if (status === 'success') {
      notify(
        'success',
        tr(
          '验证成功：' + verifyState.platformName + ' 已在浏览器里完成登录',
          'Verified: signed in to ' + verifyState.platformName,
          '驗證成功：' + verifyState.platformName + ' 已在瀏覽器裡完成登入'
        )
      )
      void load()
      broadcastLibraryChange()
    } else if (status === 'failed') {
      notify('error', tr('验证没有完成：' + verifyState.message, 'Verification failed: ' + verifyState.message, '驗證沒有完成：' + verifyState.message))
    }
  }, [verifyState, notify, load, tr])

  async function submitEditor(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (editorSubmitBusyRef.current || !editor) return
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
    const saved = list.find((identity) => identity.id === editor.identityId)
    const passwordChanged = Boolean(editor.password && !editor.passwordFetched)
    if (saved && !passwordChanged && !editor.otpClear && !editor.otpSecret.trim() &&
        editor.platform === saved.platform && editor.platformName.trim() === saved.platformName &&
        username === saved.username && editor.enabled === saved.enabled &&
        editor.siteUrl.trim() === (saved.siteUrl ?? '')) {
      closeEditor()
      return
    }
    editorSubmitBusyRef.current = true
    setEditor({ ...editor, busy: true, error: '' })
    try {
      if (editor.identityId) {
        await window.autologin.identities.update(editor.identityId, {
          platform: editor.platform,
          platformName: editor.platformName.trim() || undefined,
          username,
          ...(passwordChanged ? { password: editor.password } : {}),
          enabled: editor.enabled,
          siteUrl: editor.siteUrl.trim(),
          ...(editor.otpClear
            ? { otpSecret: '' }
            : editor.otpSecret.trim()
              ? {
                  otpSecret: editor.otpSecret.trim(),
                  otpIssuer: editor.otpIssuer.trim() || undefined,
                  otpConfig: editor.otpConfig
                }
              : {})
        })
        notify('success', tr('统一账号已更新', 'Unified account updated', '統一帳號已更新'))
      } else {
        await window.autologin.identities.create({
          tabId,
          platform: editor.platform,
          platformName: editor.platformName.trim() || undefined,
          username,
          password: editor.password,
          enabled: editor.enabled,
          siteUrl: editor.siteUrl.trim() || undefined,
          ...(editor.otpSecret.trim()
            ? {
                otpSecret: editor.otpSecret.trim(),
                otpIssuer: editor.otpIssuer.trim() || undefined,
                otpConfig: editor.otpConfig
              }
            : {})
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
              error: reason instanceof Error ? reason.message : tr('保存失败', 'Could not save', '儲存失敗')
            }
          : current
      )
    } finally {
      editorSubmitBusyRef.current = false
      setEditor((current) => (current?.busy ? { ...current, busy: false } : current))
    }
  }

  async function toggleEnabled(identity: ReusableIdentityView): Promise<void> {
    if (toggleBusyIdsRef.current.has(identity.id)) return
    toggleBusyIdsRef.current.add(identity.id)
    setToggleBusyIds((current) => new Set(current).add(identity.id))
    try {
      await window.autologin.identities.update(identity.id, { enabled: !identity.enabled })
      await load()
      broadcastLibraryChange()
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('操作失败', 'Action failed', '操作失敗'))
    } finally {
      toggleBusyIdsRef.current.delete(identity.id)
      setToggleBusyIds((current) => {
        const next = new Set(current)
        next.delete(identity.id)
        return next
      })
    }
  }

  async function confirmDelete(): Promise<void> {
    if (deleteSubmitBusyRef.current || !deleting) return
    // 没有被引用时不需要选账号出口，按「保留副本」语义走即可（受影响账号为 0）。
    const mode = deleting.mode || (deleting.identity.referenceCount === 0 ? 'keep' : '')
    if (!mode) return
    deleteSubmitBusyRef.current = true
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
              error: reason instanceof Error ? reason.message : tr('删除失败', 'Could not delete', '刪除失敗')
            }
          : current
      )
    } finally {
      deleteSubmitBusyRef.current = false
      setDeleting((current) => (current?.busy ? { ...current, busy: false } : current))
    }
  }

  async function openImport(): Promise<void> {
    if (importCandidatesBusyRef.current || importSubmitBusyRef.current || importOpen) return
    importCandidatesBusyRef.current = true
    setImportCandidatesBusy(true)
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
    } finally {
      importCandidatesBusyRef.current = false
      setImportCandidatesBusy(false)
    }
  }

  async function submitImport(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (importSubmitBusyRef.current || !candidates) return
    const picked = candidates.filter((_, index) => selected.has(index))
    if (picked.length === 0) {
      setImportError(tr('请先选择要导入的账号', 'Select at least one account', '請先選擇要匯入的帳號'))
      return
    }
    importSubmitBusyRef.current = true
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
      importSubmitBusyRef.current = false
      setImportBusy(false)
    }
  }

  const editorDefaultLoginUrl = editor ? defaultIdentityLoginUrl(editor.platform) : ''
  const editorCloseBlocked = Boolean(
    editor?.busy || otpBackupBusy || otpSecretBusy || otpCopyBusy || otpQrBusy
  )

  function closeEditor(): void {
    if (editorSubmitBusyRef.current || editorCloseBlocked) return
    closeOtpQr()
    setEditor(null)
  }

  function closeDelete(): void {
    if (deleteSubmitBusyRef.current || deleting?.busy) return
    setDeleting(null)
  }

  function closeImport(): void {
    if (
      importCandidatesBusyRef.current ||
      importSubmitBusyRef.current ||
      importCandidatesBusy ||
      importBusy
    ) {
      return
    }
    setImportOpen(false)
  }

  return (
    <div className="identity-manager">
      <div className="identity-manager__head">
        <div className="identity-manager__intro">
          <h3>
            {tr('统一账号', 'Unified accounts', '統一帳號')}
            <InfoTip setting={tr('统一账号', 'Unified accounts', '統一帳號')}>
              {tr(
                '跨站点复用一份凭据。账号引用统一账号时不再复制密码，改动会同步到所有引用它的账号。',
                'Reuse one credential across sites. Referencing accounts do not copy the password, and edits sync to every account that references it.',
                '跨站點重用一份憑證。帳號引用統一帳號時不再複製密碼，改動會同步到所有引用它的帳號。'
              )}
            </InfoTip>
          </h3>
          {list.length > 0 && (
            <p>{tr(
              '被 {count} 个账号引用',
              'Referenced by {count} account(s)',
              '被 {count} 個帳號引用',
              { count: stats.referenced }
            )}</p>
          )}
        </div>
        {list.length > 0 && (
        <div className="identity-manager__actions">
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => void openImport()}
            disabled={importCandidatesBusy || importBusy}
            aria-busy={importCandidatesBusy || importBusy}
          >
            {importCandidatesBusy || importBusy ? <LoadingSpinner size={14} /> : <Download size={14} />}
            {tr('从已有账号导入', 'Import from accounts', '從既有帳號匯入')}
          </button>
          <button type="button" className="button button--primary button--small" onClick={openCreate}>
            <Plus size={14} />
            {tr('新建统一账号', 'New unified account', '建立統一帳號')}
          </button>
        </div>
        )}
      </div>

      <p className="identity-manager__scope">
        {tr(
          '数据库锁定保护各库中的账号。统一账号由本机 Windows 用户单独保护，锁定数据库后仍可访问。已保存的动态码会在你主动显示后呈现 10 秒。',
          'Database locks protect the accounts stored in each database. Unified accounts are protected separately by your Windows user account and remain accessible when databases are locked. Saved codes appear for 10 seconds when you reveal them.',
          '資料庫鎖定保護各庫中的帳號。統一帳號由本機 Windows 使用者單獨保護，鎖定資料庫後仍可存取。已儲存的動態碼會在你主動顯示後呈現 10 秒。'
        )}
      </p>
      {error && <p className="form-error">{error}</p>}

      {rows === null && !error && (
        <p className="identity-manager__empty" role="status">
          <LoadingSpinner size={14} /> {tr('加载中…', 'Loading…', '載入中…')}
        </p>
      )}

      {rows !== null && list.length > 0 && (
        <>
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

      {rows !== null && !error && list.length === 0 && (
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
            <button
              type="button"
              className="text-button"
              onClick={() => void openImport()}
              disabled={importCandidatesBusy || importBusy}
              aria-busy={importCandidatesBusy || importBusy}
            >
              {(importCandidatesBusy || importBusy) && <LoadingSpinner size={14} />}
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
                  {identity.verifiedAt && (
                    <span className="identity-chip identity-chip--verified">
                      <ShieldCheck size={11} />
                      {tr('已验证', 'Verified', '已驗證')}
                    </span>
                  )}
                </span>
                <span className="identity-card__meta">
                  {identity.verifiedAt && (
                    <span className="is-verified">
                      <ShieldCheck size={12} />
                      {tr('已验证 ', 'Verified ', '已驗證 ') + formatMoment(identity.verifiedAt)}
                    </span>
                  )}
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
                {identity.hasOtp && identity.enabled && (
                  <OtpLiveCode
                    target={{ identityId: identity.id }}
                    className="identity-chip identity-chip--otp"
                    masked
                    revealLabel={tr('显示动态码', 'Show code', '顯示動態碼')}
                    hideLabel={tr('隐藏动态码', 'Hide code', '隱藏動態碼')}
                  />
                )}
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => void startVerify(identity)}
                  disabled={Boolean(verifyState?.active)}
                  aria-label={tr('到平台验证', 'Verify on the platform', '到平台驗證')}
                  title={
                    identity.verifiedAt
                      ? tr(
                          '已验证于 ' + formatMoment(identity.verifiedAt) + '，点击再验证一次',
                          'Verified ' + formatMoment(identity.verifiedAt) + ' — click to verify again',
                          '已驗證於 ' + formatMoment(identity.verifiedAt) + '，點擊再驗證一次'
                        )
                      : tr(
                          '打开 ' + identity.platformName + ' 登录页完成验证',
                          'Open the ' + identity.platformName + ' login page and verify',
                          '開啟 ' + identity.platformName + ' 登入頁完成驗證'
                        )
                  }
                >
                  {verifyState?.active && verifyState.identityId === identity.id ? (
                    <LoadingSpinner size={14} />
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
                  disabled={toggleBusyIds.has(identity.id)}
                  aria-busy={toggleBusyIds.has(identity.id)}
                  aria-label={identity.enabled ? tr('停用', 'Disable', '停用') : tr('启用', 'Enable', '啟用')}
                  title={identity.enabled ? tr('停用', 'Disable', '停用') : tr('启用', 'Enable', '啟用')}
                >
                  {toggleBusyIds.has(identity.id) ? <LoadingSpinner size={14} /> : <Power size={14} />}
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
          eyebrow={tr('统一账号', 'Unified account', '統一帳號')}
          onClose={closeEditor}
          busy={editorCloseBlocked}
          width="960px"
          className="identity-form-dialog identity-form-dialog--edit"
        >
          <form
            className="identity-form"
            aria-busy={editor.busy}
            onSubmit={(event) => void submitEditor(event)}
          >
            <div className="identity-form__scroll">
              <div className="identity-form__layout">
                <section
                  className="identity-form__section"
                  aria-labelledby="identity-form-credentials-title"
                >
                  <div className="identity-form__section-head">
                    <span className="identity-form__section-mark" aria-hidden="true">
                      <KeyRound size={16} />
                    </span>
                    <h3 id="identity-form-credentials-title">
                      {tr('登录凭据', 'Credentials', '登入憑證')}
                    </h3>
                  </div>

                  <div className="identity-form__grid">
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
                        <span className="field__label">
                          {tr('平台名称', 'Platform name', '平台名稱')}
                        </span>
                        <span className="input-shell">
                          <input
                            value={editor.platformName}
                            onChange={(event) =>
                              setEditor({ ...editor, platformName: event.target.value })
                            }
                            placeholder={tr(
                              '例如 自建 GitLab',
                              'e.g. internal GitLab',
                              '例如 自建 GitLab'
                            )}
                            autoComplete="off"
                          />
                        </span>
                      </label>
                    )}
                    <label className="field">
                      <span className="field__label">
                        {tr('用户名', 'Username', '使用者名稱')}
                      </span>
                      <span className="input-shell">
                        <UserRound size={16} aria-hidden="true" />
                        <input
                          value={editor.username}
                          onChange={(event) =>
                            setEditor({ ...editor, username: event.target.value })
                          }
                          placeholder={tr('邮箱或账号', 'Email or username', '電子郵件或帳號')}
                          autoComplete="off"
                          data-autofocus
                        />
                      </span>
                    </label>
                    <div className="field">
                      <label className="field__label" htmlFor="identity-form-password">
                        {tr('密码', 'Password', '密碼')}
                        {editor.identityId && <small className="identity-form__field-note">{tr('留空不改动', 'Leave blank to keep', '留空不變更')}</small>}
                      </label>
                      <span className="input-shell">
                        <KeyRound size={16} aria-hidden="true" />
                        <input
                          id="identity-form-password"
                          type={editor.revealPassword ? 'text' : 'password'}
                          value={editor.password}
                          onChange={(event) =>
                            setEditor({ ...editor, password: event.target.value, passwordFetched: false })
                          }
                          placeholder={
                            editor.identityId
                              ? tr(
                                  '留空则保持当前密码',
                                  'Leave blank to keep the current password',
                                  '留空則保持目前密碼'
                                )
                              : tr('输入密码', 'Enter password', '輸入密碼')
                          }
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
                    </div>
                    <div className="field">
                      <div className="field__label">
                        <label htmlFor="identity-form-site-url">
                          {tr('登录地址', 'Login URL', '登入網址')}
                        </label>
                      </div>
                      <span className="input-shell">
                        <Link2 size={16} aria-hidden="true" />
                        <input
                          id="identity-form-site-url"
                          value={editor.siteUrl}
                          onChange={(event) =>
                            setEditor({ ...editor, siteUrl: event.target.value })
                          }
                          placeholder={
                            editorDefaultLoginUrl ||
                            tr(
                              'https://example.com/login',
                              'https://example.com/login',
                              'https://example.com/login'
                            )
                          }
                          autoComplete="off"
                        />
                      </span>
                      <small className="identity-form__url-hint">{editorDefaultLoginUrl
                        ? tr('留空则使用平台默认登录页', 'Leave blank to use the platform default', '留空則使用平台預設登入頁')
                        : tr('留空则使用引用账号的登录地址', 'Leave blank to use the linked account URL', '留空則使用引用帳號的登入網址')}</small>
                    </div>
                  </div>

                </section>

                <div className="identity-form__aside">
                  {editorHasSavedOtp && !editor.otpSecret.trim() && (
                    <button
                      type="button"
                      className="button button--ghost"
                      aria-pressed={editorOtpRevealed}
                      onClick={() => setEditorOtpRevealed((current) => !current)}
                    >
                      {editorOtpRevealed
                        ? tr('隐藏动态码', 'Hide code', '隱藏動態碼')
                        : tr('显示动态码', 'Show code', '顯示動態碼')}
                    </button>
                  )}
                  <OtpCard
                    open
                    onToggle={() => undefined}
                    collapsible={false}
                    status={editorOtpStatus}
                    subtitle={
                      editor.otpEditing && editorHasSavedOtp
                        ? tr(
                            '正在编辑：粘贴新密钥会覆盖已保存的',
                            'Editing — a new secret replaces the saved one',
                            '正在編輯：貼上新密鑰會覆蓋已儲存的'
                          )
                        : editorHasSavedOtp
                          ? tr(
                              `每 ${editorOtpConfig.period} 秒刷新`,
                              `Refreshes every ${editorOtpConfig.period} seconds`,
                              `每 ${editorOtpConfig.period} 秒重新整理`
                            )
                          : tr('未设置 · 可选', 'Not set · optional', '未設定 · 可選')
                    }
                    config={editorOtpConfig}
                    configTouched={editor.otpConfigTouched}
                    live={editorOtp}
                    unavailable={editorOtpLoadStatus === 'ready' ? undefined : editorOtpLoadStatus}
                    onCopyCode={() => void copyEditorOtpCode()}
                    secret={
                      editorHasSavedOtp && !editor.otpEditing
                        ? {
                            busy: otpSecretBusy,
                            copyBusy: otpCopyBusy,
                            shown: Boolean(editor.savedOtpSecret),
                            value: editor.savedOtpSecret,
                            onToggle: () => void toggleSavedOtpSecret(),
                            onCopy: () => void copyEditorOtpSecret()
                          }
                        : undefined
                    }
                    qr={
                      editorHasSavedOtp && !editor.otpEditing
                        ? {
                            busy: otpQrBusy,
                            onShow: () => void showEditorOtpQr()
                          }
                        : undefined
                    }
                    onEdit={() => {
                      closeOtpQr()
                      setEditor({ ...editor, otpEditing: true, otpSecret: '' })
                    }}
                    onDisable={() => {
                      closeOtpQr()
                      setOtpClearConfirm(true)
                    }}
                    infoTitle={tr(
                      '支持 {digits} 位、{period} 秒的 {algorithm} TOTP。统一账号密钥由本机 Windows 用户单独保护。',
                      'Supports {digits}-digit, {period}-second {algorithm} TOTP. Unified account secrets are protected by your local Windows user account.',
                      '支援 {digits} 位、{period} 秒的 {algorithm} TOTP。統一帳號密鑰由本機 Windows 使用者單獨保護。',
                      {
                        digits: editorOtpConfig.digits,
                        period: editorOtpConfig.period,
                        algorithm: editorOtpConfig.algorithm.replace('SHA', 'SHA-')
                      }
                    )}
                    backup={{
                      canExport: editorHasSavedOtp,
                      busy: otpBackupBusy,
                      mode: otpBackupAction,
                      onExport: () => void exportIdentityOtpBackup(),
                      onImport: (file) => void importIdentityOtpBackup(file),
                      message: otpBackupMessage
                    }}
                    editor={
                      editor.otpEditing ? (
                        <OtpSecretEditor
                          value={{
                            secret: editor.otpSecret,
                            issuer: editor.otpIssuer,
                            config: editor.otpConfig,
                            configTouched: editor.otpConfigTouched
                          }}
                          onChange={(next) =>
                            setEditor((current) =>
                              current
                                ? {
                                    ...current,
                                    otpSecret: next.secret,
                                    otpIssuer: next.issuer,
                                    otpConfig: next.config,
                                    otpConfigTouched: next.configTouched,
                                    otpClear: next.secret.trim() ? false : current.otpClear
                                  }
                                : current
                            )
                          }
                          hasSaved={editorHasSavedOtp}
                          cleared={editor.otpClear}
                          onClear={() =>
                            setEditor({ ...editor, otpSecret: '', otpClear: true })
                          }
                          onCancel={
                            editor.otpClear
                              ? () => setEditor({ ...editor, otpClear: false })
                              : editorHasSavedOtp
                                ? () =>
                                    setEditor({
                                      ...editor,
                                      otpEditing: false,
                                      otpSecret: ''
                                    })
                                : undefined
                          }
                          onNotify={notify}
                        />
                      ) : undefined
                    }
                  />
                </div>
              </div>

              {editor.error && (
                <p className="form-error identity-form__error" role="alert">
                  {editor.error}
                </p>
              )}
            </div>

            <div className="modal-actions identity-form__footer">
              <div className="identity-toggle">
                <input
                  type="checkbox"
                  role="switch"
                  aria-labelledby="identity-form-enabled-label"
                  aria-describedby="identity-form-enabled-hint"
                  checked={editor.enabled}
                  onChange={(event) => setEditor({ ...editor, enabled: event.target.checked })}
                />
                <span className="identity-toggle__copy">
                  <strong id="identity-form-enabled-label">{tr('启用该统一账号', 'Enable this account', '啟用此統一帳號')}</strong>
                  <small id="identity-form-enabled-hint">{tr('停用后不再出现在复用列表，已有引用仍可使用', 'Disabled accounts disappear from the reuse list; existing references keep working', '停用後不再出現在重用清單，已有引用仍可使用')}</small>
                </span>
              </div>
              <button
                type="button"
                className="button button--ghost"
                onClick={closeEditor}
                disabled={editorCloseBlocked}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className="button button--primary"
                disabled={editor.busy}
                aria-busy={editor.busy}
              >
                {editor.busy ? <LoadingSpinner size={14} /> : <Check size={14} />}
                {editor.busy
                  ? tr('保存中…', 'Saving…', '儲存中…')
                  : tr('保存', 'Save', '儲存')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {otpQrTarget && <OtpQrDialog target={otpQrTarget} onClose={closeOtpQr} />}

      {otpClearConfirm && (
        <ConfirmDialog
          title={tr('关闭两步验证？', 'Turn off two-factor authentication?', '關閉兩步驗證？')}
          description={tr(
            '保存后这个统一账号不再生成动态码，引用它的账号也会一起失去动态码。',
            'After saving, this unified account stops producing codes, and every account that reuses it loses them too.',
            '儲存後這個統一帳號不再產生動態碼，引用它的帳號也會一起失去動態碼。'
          )}
          confirmLabel={tr('关闭两步验证', 'Turn off 2FA', '關閉兩步驗證')}
          danger
          onConfirm={() => {
            setEditor((current) =>
              current ? { ...current, otpSecret: '', otpClear: true, otpEditing: true } : current
            )
            setOtpClearConfirm(false)
          }}
          onClose={() => setOtpClearConfirm(false)}
        />
      )}

      {verifyState && (
        <Modal
          title={tr('验证统一账号', 'Verify unified account', '驗證統一帳號')}
          className="identity-verify-dialog"
          onClose={() => {
            if (!verifyState.active) setVerifyState(null)
          }}
          width="460px"
        >
          <div className="identity-verify">
            <div className={'identity-verify__status is-' + verifyState.status}>
              <span className="identity-verify__icon" aria-hidden="true">
                {verifyState.active ? (
                  <LoadingSpinner size={15} />
                ) : verifyState.status === 'success' ? (
                  <ShieldCheck size={15} />
                ) : (
                  <X size={15} />
                )}
              </span>
              <div className="identity-verify__text">
                <strong>{verifyState.platformName}</strong>
                <p>{verifyState.message}</p>
              </div>
            </div>
            <div className="identity-verify__url" title={verifyState.currentUrl || verifyState.loginUrl}>
              <Link2 size={13} aria-hidden="true" />
              <span>{verifyState.currentUrl || verifyState.loginUrl}</span>
            </div>
            <p className="identity-verify__hint">
              {tr(
                '程序会尝试填写账号密码。请在浏览器中完成验证码或设备确认，确认已登录后点击「我已登录成功」。',
                'The app attempts to enter your credentials. Complete verification or device prompts in the browser, then choose “I have signed in” once you are signed in.',
                '程式會嘗試填入帳號密碼。請在瀏覽器中完成驗證碼或裝置確認，確認已登入後點擊「我已登入成功」。'
              )}
            </p>
            <div className="modal-actions identity-verify__actions">
              {verifyState.active ? (
                <>
                  <button type="button" className="button button--ghost" onClick={() => void cancelVerify()}>
                    {tr('取消验证', 'Cancel', '取消驗證')}
                  </button>
                  <button type="button" className="button button--primary" disabled={verifyState.status !== 'awaiting'} onClick={() => void confirmVerify()}>
                    <Check size={14} />
                    {tr('我已登录成功', 'I have signed in', '我已登入成功')}
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="button button--ghost" onClick={() => setVerifyState(null)}>
                    {tr('关闭', 'Close', '關閉')}
                  </button>
                  {verifyState.status !== 'success' && (
                    <button type="button" className="button button--primary" onClick={retryVerify}>
                      <ShieldCheck size={14} />
                      {tr('重新验证', 'Try again', '重新驗證')}
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </Modal>
      )}

      {deleting && (
        <Modal
          title={tr('删除统一账号', 'Delete unified account', '刪除統一帳號')}
          onClose={closeDelete}
          busy={deleting.busy}
          width="540px"
        >
          <div className="identity-delete" aria-busy={deleting.busy}>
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
                    disabled={deleting.busy}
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
                    disabled={deleting.busy}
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
              <button
                type="button"
                className="button button--ghost"
                onClick={closeDelete}
                disabled={deleting.busy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="button"
                className="button button--danger"
                disabled={deleting.busy || (deleting.identity.referenceCount > 0 && !deleting.mode)}
                onClick={() => void confirmDelete()}
                aria-busy={deleting.busy}
              >
                {deleting.busy ? <LoadingSpinner size={14} /> : <Trash2 size={14} />}
                {tr('删除', 'Delete', '刪除')}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {importOpen && (
        <Modal
          title={tr('从已有账号导入', 'Import from existing accounts', '從既有帳號匯入')}
          onClose={closeImport}
          busy={importCandidatesBusy || importBusy}
          width="620px"
        >
          <form
            className="identity-import"
            aria-busy={importCandidatesBusy || importBusy}
            onSubmit={(event) => void submitImport(event)}
          >
            <p className="modal-description">
              {tr(
                '导入只创建统一账号，历史账号保持原样。需要的话可以顺手把它们改为引用。',
                'Importing only creates unified accounts; existing accounts stay untouched unless you convert them.',
                '匯入只建立統一帳號，歷史帳號保持原樣。需要的話可以順手把它們改為引用。'
              )}
            </p>
            {candidates === null && (
              <p className="identity-manager__empty">
                <LoadingSpinner size={14} /> {tr('正在整理可导入的账号…', 'Collecting accounts…', '正在整理可匯入的帳號…')}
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
                          disabled={importBusy}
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
                    disabled={importBusy}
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
              <button
                type="button"
                className="button button--ghost"
                onClick={closeImport}
                disabled={importCandidatesBusy || importBusy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className="button button--primary"
                disabled={importBusy || !candidates || candidates.length === 0 || selected.size === 0}
                aria-busy={importBusy}
              >
                {importBusy ? <LoadingSpinner size={14} /> : <Download size={14} />}
                {tr('导入 ' + selected.size + ' 个', 'Import ' + selected.size, '匯入 ' + selected.size + ' 個')}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
