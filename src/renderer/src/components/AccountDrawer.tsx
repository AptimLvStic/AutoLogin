import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Notify } from './Toast'
import { OtpCard, type OtpCardStatus } from './OtpCard'
import { OtpQrDialog, type OtpQrTarget } from './OtpQrDialog'
import { OtpSecretEditor } from './OtpSecretEditor'
import { useAnchoredMenu } from './useAnchoredMenu'
import { useFocusTrap } from './useFocusTrap'
import { fileToastActions } from '../toast-actions'
import jsQR from 'jsqr'
import {
  ArrowRight,
  Check,
  ChevronDown,
  Circle,
  CircleDot,
  CirclePlay,
  Copy,
  Download,
  Eye,
  EyeOff,
  Globe2,
  GripVertical,
  History,
  ImagePlus,
  Info,
  KeyRound,
  Layers3,
  Link2,
  ListChecks,
  Pause,
  Play,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Square,
  StickyNote,
  Trash2,
  Undo2,
  Upload,
  UserRound,
  X
} from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'
import type {
  AccountRecipe,
  AccountWithSite,
  GroupDefinition,
  LoginBrowser,
  LoginStrategy,
  LoginViewState,
  OtpCode,
  OtpConfig,
  RecipeDraftResult,
  RecipeStep,
  RecordingSaveStatus,
  RecordingStepSummary,
  ReusableIdentityView,
  SelectorTestResult,
  Site,
  TrialReport
} from '@shared/types'
import { DEFAULT_OTP_CONFIG } from '@shared/types'
import { parseOtpBackup, serializeOtpBackup } from '@shared/otp-backup'
import { decodeOtpQrText } from '@shared/otp-qr'
import type { OtpQrToken } from '@shared/otp-qr'
import { useI18n } from '../i18n'
import {
  ManualStepEditor,
  MANUAL_STEP_ACTIONS,
  changeManualStepType,
  createManualStep,
  initialManualSteps,
  manualStepActionLabel,
  manualStepSelector,
  manualStepsAreComplete,
  nextManualStepType,
  normalizeManualSteps,
  selectorPlaceholderForAction,
  selectorTestFieldForAction,
  updateManualStepSelector,
  type ManualStepAction
} from './ManualStepEditor'
import {
  normalizeRecipeStepsForSave,
  recipeStepsCanBeSaved
} from './recorder/stepModel'
import { ConfirmDialog, Modal } from './Modal'
import { CredentialHistoryDialog } from './CredentialHistoryDialog'
import { PasswordGeneratorPopover } from './PasswordGenerator'
import { Markdown } from './UpdateDialog'
import { PlatformMark, PLATFORM_TINT } from './PlatformMark'
import { SiteMark } from './SiteMark'
import { ThemedSelect } from './ThemedSelect'
import { InfoTip } from './InfoTip'
import { RecorderFlowEditor } from './recorder/RecorderFlowEditor'
import { frontendTimeoutMs } from '@shared/timeouts'

/** 界面在 Rust 截止前先核对后台状态，留 5 秒余量给状态查询。 */
const RECORDING_FINISH_UI_TIMEOUT_MS =
  frontendTimeoutMs('login:finish-recording') - 5_000
const RECORDING_RETRY_COOLDOWN_MS = 30_000
// 站点/账号的写入等待统一取 Rust 超时 + margin，避免与本地服务各自手写数字。
const SITE_SAVE_UI_TIMEOUT_MS = frontendTimeoutMs('sites:save')
const ACCOUNT_SAVE_UI_TIMEOUT_MS = frontendTimeoutMs('accounts:update')
const ACCOUNT_CREATE_UI_TIMEOUT_MS = frontendTimeoutMs('accounts:create')
const SITE_SAVE_UI_TIMEOUT_SECONDS = Math.round(SITE_SAVE_UI_TIMEOUT_MS / 1000)
const ACCOUNT_SAVE_UI_TIMEOUT_SECONDS = Math.round(
  ACCOUNT_SAVE_UI_TIMEOUT_MS / 1000
)
const ACCOUNT_CREATE_UI_TIMEOUT_SECONDS = Math.round(
  ACCOUNT_CREATE_UI_TIMEOUT_MS / 1000
)

interface AccountDrawerProps {
  tabId: string
  mode: 'create' | 'edit'
  bookmarkMode?: boolean
  account?: AccountWithSite
  defaultLoginBrowser?: LoginBrowser
  /** 设置页里的「纯净浏览器模式」默认值，只用于新建账号。 */
  defaultPureBrowserMode?: boolean
  /** 设置页里的「自动提交」默认值，只用于新建账号。 */
  defaultAutoSubmit?: boolean
  focusField?: 'url' | 'username' | 'password'
  accounts?: AccountWithSite[]
  sites: Site[]
  groups: GroupDefinition[]
  initialSiteId?: string
  onClose: () => void
  onSaved: (account: AccountWithSite, message: string) => void
  onRecord?: (options?: { replaceRecipeId?: string }) => Promise<boolean>
  onChanged: () => Promise<void>
  loginState: LoginViewState | null
  recordingFinishRequest: number
  onRecordingFinishHandled: () => void
  notify: Notify
}

export function AccountDrawer({
  tabId,
  mode,
  bookmarkMode = false,
  account,
  defaultLoginBrowser = 'builtin',
  defaultPureBrowserMode = true,
  defaultAutoSubmit = true,
  focusField,
  accounts = [],
  sites,
  groups,
  initialSiteId,
  onClose,
  onSaved,
  onRecord,
  onChanged,
  loginState,
  recordingFinishRequest,
  onRecordingFinishHandled,
  notify
}: AccountDrawerProps): React.JSX.Element {
  const { tr } = useI18n()
  const isBookmark = bookmarkMode
  const initialSite = sites.find((site) => site.id === (initialSiteId ?? account?.siteId))
  // 新建账号时如果没有指定站点，默认就是「已有站点」列表里的第一个，
  // 所以初始值要跟着这个站点走，否则名称/地址为空会被表单校验拦住。
  const defaultSite = initialSite ?? (account ? undefined : sites[0])
  const [siteMode, setSiteMode] = useState<'existing' | 'new'>(
    account || initialSite || sites.length > 0 ? 'existing' : 'new'
  )
  const [selectedSiteId, setSelectedSiteId] = useState(defaultSite?.id ?? '')
  const [siteName, setSiteName] = useState(
    account?.site.name ?? defaultSite?.name ?? ''
  )
  const [startUrl, setStartUrl] = useState(
    account?.site.startUrl ?? defaultSite?.startUrl ?? 'https://'
  )
  const [siteIcon, setSiteIcon] = useState(
    account?.site.icon ?? defaultSite?.icon ?? ''
  )
  const [autoSubmit, setAutoSubmit] = useState(
    defaultSite?.autoSubmit ?? defaultAutoSubmit
  )
  const [siteGroup, setSiteGroup] = useState(defaultSite?.group ?? '')
  const [username, setUsername] = useState(
    account?.needsUsername ? '' : account?.username ?? ''
  )
  const [note, setNote] = useState(account?.note ?? '')
  const [notePreview, setNotePreview] = useState(false)
  const [otpSecret, setOtpSecret] = useState('')
  const [otpIssuer, setOtpIssuer] = useState(account?.otpIssuer ?? '')
  const [otpConfig, setOtpConfig] = useState<OtpConfig>(
    account?.otpConfig ?? DEFAULT_OTP_CONFIG
  )
  const [otpConfigTouched, setOtpConfigTouched] = useState(false)
  const [otpCode, setOtpCode] = useState<OtpCode | null>(null)
  const [otpError, setOtpError] = useState('')
  const [showOtpSecret, setShowOtpSecret] = useState(false)
  const [otpCleared, setOtpCleared] = useState(false)
  const [otpExpanded, setOtpExpanded] = useState(Boolean(account?.hasOtp))
  const [otpEditing, setOtpEditing] = useState(!account?.hasOtp)
  const [confirmOtpClear, setConfirmOtpClear] = useState(false)
  // 「查看密钥」拿到的明文只在内存里放 30 秒，收起或关抽屉就清掉。
  const [otpSecretShown, setOtpSecretShown] = useState(false)
  const [otpSecretValue, setOtpSecretValue] = useState('')
  const [otpSecretBusy, setOtpSecretBusy] = useState(false)
  const [otpCopyBusy, setOtpCopyBusy] = useState(false)
  const [otpQrBusy, setOtpQrBusy] = useState(false)
  const [otpQrTarget, setOtpQrTarget] = useState<OtpQrTarget | null>(null)
  const otpQrRequestRef = useRef(0)
  const [otpBackupBusy, setOtpBackupBusy] = useState(false)
  const [otpBackupAction, setOtpBackupAction] = useState<'export' | 'import' | null>(null)
  const [otpBackupMessage, setOtpBackupMessage] = useState('')
  // Google 身份验证器的导出码里可能一次带多个令牌，先列出来让用户挑一个载入。
  // 账号引用了带 2FA 的统一账号时，卡片上的动态码来自那个统一账号，账号自己不改密钥。

  // 粘贴处理函数是函数声明，每次渲染引用都会变；用 ref 保存最新实现，监听只随面板开关重挂。
  const otpPasteActions = useRef({ importOtpImage, importOtpQrText, tr, notify })
  otpPasteActions.current = { importOtpImage, importOtpQrText, tr, notify }

  // 验证器截图直接 Ctrl+V：焦点不在输入框里时粘贴事件只会落在 window 上。
  useEffect(() => {
    if (!otpExpanded || !otpEditing) return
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
        void otpPasteActions.current.importOtpImage(image)
        return
      }
      const plain = data.getData('text/plain').trim()
      if (/^otpauth(-migration)?:\/\//i.test(plain)) {
        event.preventDefault()
        try {
          otpPasteActions.current.importOtpQrText(plain)
        } catch (reason) {
          const message =
            reason instanceof Error
              ? reason.message
              : otpPasteActions.current.tr(
                  '无法读取二维码',
                  'Could not read the QR code.',
                  '無法讀取 QR code'
                )
          setOtpError(message)
          otpPasteActions.current.notify('error', message)
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
    // 回调都从 ref 取最新实现，effect 只随面板开关重挂。
  }, [otpExpanded, otpEditing])
  // 「复用统一账号」收成用户名输入框里的一个小按钮，点开才是浮层，不再占表单一行。
  const [reuseOpen, setReuseOpen] = useState(false)
  const [reuseAnchor, setReuseAnchor] = useState<{
    left: number
    top: number
    placement: 'below' | 'above'
    width: number
  } | null>(null)
  const [credentialQuery, setCredentialQuery] = useState('')
  const [identities, setIdentities] = useState<ReusableIdentityView[]>([])
  const [identityChoice, setIdentityChoice] = useState<ReusableIdentityView | null>(null)
  const [identityReleased, setIdentityReleased] = useState(false)
  // 已引用时点「更换」重新进列表；不新增状态的话只能先解除引用再重选。
  const [reusePicking, setReusePicking] = useState(false)
  const identityLinked = Boolean(identityChoice) && !identityReleased
  const identityDirty = identityReleased
    ? Boolean(account?.identityId)
    : Boolean(identityChoice && identityChoice.id !== account?.identityId)
  // 账号自己的 OTP 和主进程解析优先级一致，始终优先于引用统一账号继承来的 OTP。
  const accountOwnHasOtp =
    Boolean(account?.hasOtp && !account?.otpInheritedFrom) && !otpCleared
  const identityHasOtp =
    identityLinked &&
    Boolean(identityChoice?.hasOtp) &&
    !otpCleared &&
    !accountOwnHasOtp
  const accountInheritedHasOtp =
    Boolean(account?.hasOtp && account?.otpInheritedFrom) &&
    !otpCleared &&
    !identityReleased
  // 正在更换引用时以新选择为准；尚未加载出统一账号列表时仍回退到账号侧解析结果。
  const accountHasOtp =
    accountOwnHasOtp || (accountInheritedHasOtp && !identityDirty)
  const inheritedLabel = identityHasOtp
    ? identityChoice?.id === account?.otpInheritedFrom
      ? account?.otpInheritedLabel || identityChoice?.platformName || identityChoice?.username
      : identityChoice?.platformName || identityChoice?.username
    : accountInheritedHasOtp && !identityDirty
      ? account?.otpInheritedLabel
      : undefined
  const otpInherited = Boolean(inheritedLabel) && !otpCleared
  // 状态词与统一账号弹框一致：已启用 / 待保存 / 未设置。填了新密钥还没保存就是「待保存」。
  const otpCardStatus: OtpCardStatus = otpSecret.trim()
    ? 'pending'
    : identityHasOtp || accountHasOtp
      ? 'enabled'
      : 'unset'
  const otpRefreshPeriod = otpCode?.period ?? otpConfig.period
  const otpCardSubtitle =
    otpInherited
      ? tr(
          `来自统一账号 ${inheritedLabel}`,
          `From the unified account “${inheritedLabel}”`,
          `來自統一帳號 ${inheritedLabel}`
        )
      : otpEditing && accountHasOtp
        ? tr('正在编辑：粘贴新密钥会覆盖已保存的', 'Editing — a new secret replaces the saved one', '正在編輯：貼上新密鑰會覆蓋已儲存的')
        : accountHasOtp
          ? tr(
              `每 ${otpRefreshPeriod} 秒刷新`,
              `Refreshes every ${otpRefreshPeriod} seconds`,
              `每 ${otpRefreshPeriod} 秒重新整理`
            )
          : tr('未设置 · 可选', 'Not set · optional', '未設定 · 可選')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [revealedPassword, setRevealedPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{
    siteName?: string
    startUrl?: string
  }>({})
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
  const [credentialHistoryOpen, setCredentialHistoryOpen] = useState(false)
  const [recipes, setRecipes] = useState<AccountRecipe[]>(account?.recipes ?? [])
  const [activeRecipeId, setActiveRecipeId] = useState(account?.activeRecipeId)
  const [loginStrategy, setLoginStrategy] = useState<LoginStrategy>(
    account?.loginStrategy ?? 'auto'
  )
  const [loginBrowser, setLoginBrowser] = useState<LoginBrowser>(
    account?.loginBrowser ?? defaultLoginBrowser
  )
  // 账号级纯净浏览器模式：每个账号存自己的值，新建账号用设置页里的默认值。
  const [pureBrowserMode, setPureBrowserMode] = useState<boolean>(
    account ? account.pureBrowserMode ?? true : defaultPureBrowserMode
  )
  const [manualSteps, setManualSteps] = useState<RecipeStep[]>(() =>
    initialManualSteps(account)
  )
  const [selectorTests, setSelectorTests] = useState<Record<string, SelectorTestResult>>(
    {}
  )
  const [selectorTesting, setSelectorTesting] = useState<string | null>(null)
  const [sitePickerOpen, setSitePickerOpen] = useState(false)
  const [groupPickerOpen, setGroupPickerOpen] = useState(false)
  const [sitePickerQuery, setSitePickerQuery] = useState('')
  const [groupPickerQuery, setGroupPickerQuery] = useState('')
  const [recipeDetails, setRecipeDetails] = useState<AccountRecipe | null>(null)
  const [confirmRecipeDelete, setConfirmRecipeDelete] = useState<AccountRecipe | null>(null)
  const [recipeBusy, setRecipeBusy] = useState(false)
  const [draggedRecipeStepId, setDraggedRecipeStepId] = useState<string | null>(null)
  const [recipeStepTests, setRecipeStepTests] = useState<
    Record<string, SelectorTestResult>
  >({})
  const [recipeStepTesting, setRecipeStepTesting] = useState<string | null>(null)
  const [trialReport, setTrialReport] = useState<TrialReport | null>(null)
  const [trialRunning, setTrialRunning] = useState(false)
  const [recordingNow, setRecordingNow] = useState(Date.now())
  const [recordingStartBusy, setRecordingStartBusy] = useState(false)
  const [recordingStatusBusy, setRecordingStatusBusy] = useState(false)
  const [recordingAction, setRecordingAction] = useState<
    | 'pause'
    | 'resume'
    | 'undo'
    | 'username'
    | 'password'
    | 'trust'
    | 'finish'
    | 'cancel'
    | null
  >(null)
  const [recordingFinishOpen, setRecordingFinishOpen] = useState(false)
  const [replaceRecipeId, setReplaceRecipeId] = useState<string | null>(null)
  const [regenerateRecipe, setRegenerateRecipe] = useState<AccountRecipe | null>(null)
  const [recordingName, setRecordingName] = useState('')
  const [recordingError, setRecordingError] = useState('')
  const [recordingSaveStage, setRecordingSaveStage] = useState('')
  const [recordingSaveFailed, setRecordingSaveFailed] = useState(false)
  const [recordingRetryBlocked, setRecordingRetryBlocked] = useState(false)
  const [iconBusy, setIconBusy] = useState(false)
  const [iconMenuOpen, setIconMenuOpen] = useState(false)
  const revealTimer = useRef<number | null>(null)
  const passwordEditedRef = useRef(false)
  const closedRef = useRef(false)
  const recordingStartBusyRef = useRef(false)
  const recordingSaveStageRef = useRef('')
  const recordingRetryTimerRef = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      if (recordingRetryTimerRef.current !== null) {
        window.clearTimeout(recordingRetryTimerRef.current)
        recordingRetryTimerRef.current = null
      }
    }
  }, [])
  const sitePickerRef = useRef<HTMLDivElement>(null)
  const groupPickerRef = useRef<HTMLDivElement>(null)
  const sitePickerTriggerRef = useRef<HTMLButtonElement>(null)
  const sitePickerMenuRef = useRef<HTMLDivElement>(null)
  const groupPickerTriggerRef = useRef<HTMLButtonElement>(null)
  const groupPickerMenuRef = useRef<HTMLDivElement>(null)
  const sitePickerPosition = useAnchoredMenu(sitePickerOpen, sitePickerTriggerRef, sitePickerMenuRef)
  const groupPickerPosition = useAnchoredMenu(
    groupPickerOpen,
    groupPickerTriggerRef,
    groupPickerMenuRef
  )
  const iconFileRef = useRef<HTMLInputElement>(null)
  const iconMenuRef = useRef<HTMLDivElement>(null)
  const reuseTriggerRef = useRef<HTMLButtonElement>(null)
  const reusePopRef = useRef<HTMLDivElement>(null)
  const otpImageRef = useRef<HTMLInputElement>(null)
  const startUrlRef = useRef<HTMLInputElement>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const recipeDetailsVersionRef = useRef(0)
  const latestRecipeDetailsRef = useRef<AccountRecipe | null>(null)
  const recipeSaveCountRef = useRef(0)
  const recipeSaveQueueRef = useRef<Promise<void>>(Promise.resolve())

  // 未保存改动判定：只比较真正会随「保存」提交的字段，避免把已即时保存的录制流程算进来。
  // 密码单独比对基线：编辑态打开抽屉时会异步回填密码，若把密码放进快照，一进页面就会被判成「有改动」。
  const formSnapshot = JSON.stringify({
    siteMode,
    selectedSiteId,
    siteName,
    startUrl,
    siteIcon,
    autoSubmit,
    siteGroup,
    username,
    note,
    otpSecret,
    otpIssuer,
    otpConfig,
    otpCleared,
    loginStrategy,
    loginBrowser,
    pureBrowserMode,
    manualSteps
  })
  const initialFormSnapshotRef = useRef<string | null>(null)
  if (initialFormSnapshotRef.current === null) {
    initialFormSnapshotRef.current = formSnapshot
  }
  const passwordBaselineRef = useRef('')
  const hasUnsavedChanges =
    formSnapshot !== initialFormSnapshotRef.current ||
    password !== passwordBaselineRef.current ||
    identityDirty

  const selectedSite = useMemo(
    () => sites.find((site) => site.id === selectedSiteId),
    [selectedSiteId, sites]
  )
  const groupOptions = useMemo(
    () => [...groups].sort((left, right) => left.path.localeCompare(right.path)),
    [groups]
  )
  const filteredSiteOptions = useMemo(() => {
    const query = sitePickerQuery.trim().toLocaleLowerCase()
    if (!query) return sites
    return sites.filter((site) =>
      [site.name, site.startUrl, safeHostname(site.startUrl), site.group ?? '']
        .join(' ')
        .toLocaleLowerCase()
        .includes(query)
    )
  }, [sitePickerQuery, sites])
  const filteredGroupOptions = useMemo(() => {
    const query = groupPickerQuery.trim().toLocaleLowerCase()
    if (!query) return groupOptions
    return groupOptions.filter((group) =>
      group.path.toLocaleLowerCase().includes(query)
    )
  }, [groupOptions, groupPickerQuery])
  const credentialQueryText = credentialQuery.trim().toLocaleLowerCase()
  // 这里只列「统一账号」：普通账号要先在 设置 → 账号管理 里转成统一账号才会出现在这块。
  const identityOptions = useMemo(() => {
    const source = identities.filter(
      (entry) =>
        entry.enabled || entry.id === identityChoice?.id || entry.id === account?.identityId
    )
    if (!credentialQueryText) return source
    return source.filter((entry) =>
      [entry.username, entry.platformName]
        .join(' ')
        .toLocaleLowerCase()
        .includes(credentialQueryText)
    )
  }, [account?.identityId, credentialQueryText, identities, identityChoice?.id])
  const identityChoicesVisible =
    !isBookmark &&
    (identityOptions.length > 0 || identities.length > 0 || Boolean(account?.identityId))
  useEffect(() => {
    let cancelled = false
    // 旧版 preload / 单元测试里可能没有 identities 通道，缺失时当作没有统一账号即可。
    void window.autologin.identities
      ?.list(tabId)
      .then((rows) => {
        if (!cancelled) setIdentities(rows)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [tabId])
  useEffect(() => {
    // 换账号时必须重算：否则上一个账号选中的统一账号会残留成「只读」状态。
    if (!account?.identityId || identityReleased) {
      setIdentityChoice(null)
      return
    }
    setIdentityChoice(identities.find((entry) => entry.id === account.identityId) ?? null)
  }, [account?.identityId, identities, identityReleased])
  const recordingThisAccount = Boolean(
    account &&
      loginState?.recording &&
      loginState.accountId === account.id
  )
  const recordingSteps = recordingThisAccount ? (loginState?.recordingSteps ?? []) : []
  const recordingStepCount = recordingThisAccount
    ? (loginState?.recordingStepCount ?? recordingSteps.length)
    : 0
  const recordingElapsed = formatRecordingDuration(loginState, recordingNow)
  const recordingLong = recordingDurationSeconds(loginState, recordingNow) >= 300


  useEffect(() => {
    return () => {
      if (revealTimer.current) window.clearTimeout(revealTimer.current)
    }
  }, [])

  useEffect(() => {
    if (mode !== 'edit' || !account) return
    let cancelled = false
    passwordEditedRef.current = false
    passwordBaselineRef.current = ''
    setPassword('')
    setRevealedPassword('')
    setShowPassword(false)
    void window.autologin.accounts
      .reveal(account.id)
      .then((result) => {
        if (cancelled || passwordEditedRef.current) return
        passwordBaselineRef.current = result.password
        setPassword(result.password)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [account?.id, mode])

  useEffect(() => {
    if (!focusField) return
    const timer = window.setTimeout(() => {
      if (focusField === 'url') startUrlRef.current?.focus()
      else if (focusField === 'username') usernameRef.current?.focus()
      else passwordRef.current?.focus()
    }, 60)
    return () => window.clearTimeout(timer)
  }, [account?.id, focusField])

  useEffect(() => {
    if (!sitePickerOpen) return
    const closeOnPointer = (event: PointerEvent): void => {
      const target = event.target
      if (
        target instanceof Node &&
        (sitePickerRef.current?.contains(target) ||
          sitePickerMenuRef.current?.contains(target))
      ) {
        return
      }
      setSitePickerOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setSitePickerOpen(false)
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [sitePickerOpen])

  useEffect(() => {
    if (!groupPickerOpen) return
    const closeOnPointer = (event: PointerEvent): void => {
      const target = event.target
      if (
        target instanceof Node &&
        (groupPickerRef.current?.contains(target) ||
          groupPickerMenuRef.current?.contains(target))
      ) {
        return
      }
      setGroupPickerOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setGroupPickerOpen(false)
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [groupPickerOpen])

  useEffect(() => {
    if (!iconMenuOpen) return
    const closeOnPointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && iconMenuRef.current?.contains(event.target)) {
        return
      }
      setIconMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setIconMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [iconMenuOpen])

  useEffect(() => {
    if (!recordingThisAccount) return
    const timer = window.setInterval(() => setRecordingNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [recordingThisAccount])
  // 复用账号浮层：挂在 body 上（portal + fixed），避免被卡片的 overflow / 层叠上下文裁掉。
  useLayoutEffect(() => {
    if (!reuseOpen) return
    const place = (): void => {
      const trigger = reuseTriggerRef.current
      if (!trigger) return
      // 浮层贴在用户名输入框正下方，宽度与输入框一致（原来右对齐到触发器按钮，会向左溢出到表单外）。
      const field = trigger.closest('.input-shell') ?? trigger
      const rect = field.getBoundingClientRect()
      // 浮层比输入框略宽，让「用户名 + 平台」一行放得下，别把用户名截成半截
      const width = Math.min(Math.max(268, rect.width), window.innerWidth - 24)
      const left = Math.min(Math.max(12, rect.left), window.innerWidth - width - 12)
      const pop = reusePopRef.current
      const height = pop?.offsetHeight ?? 320
      const fitsBelow = rect.bottom + 8 + height <= window.innerHeight - 12
      setReuseAnchor((current) => {
        const next: { left: number; top: number; placement: 'below' | 'above'; width: number } =
          fitsBelow
            ? { left, top: rect.bottom + 8, placement: 'below', width }
            : { left, top: Math.max(12, rect.top - height - 8), placement: 'above', width }
        if (
          current &&
          Math.abs(current.left - next.left) < 0.5 &&
          Math.abs(current.top - next.top) < 0.5 &&
          Math.abs(current.width - next.width) < 0.5 &&
          current.placement === next.placement
        ) {
          return current
        }
        return next
      })
    }
    const closeOnPointer = (event: PointerEvent): void => {
      if (!(event.target instanceof Node)) return
      if (reusePopRef.current?.contains(event.target)) return
      if (reuseTriggerRef.current?.contains(event.target)) return
      setReuseOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setReuseOpen(false)
    }
    place()
    const frame = window.requestAnimationFrame(place)
    const body = document.querySelector('.account-drawer__body')
    window.addEventListener('resize', place)
    body?.addEventListener('scroll', place, true)
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', place)
      body?.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [reuseOpen])

  const otpConfigKey = JSON.stringify(otpConfig)

  useEffect(() => {
    // 折叠时不轮询，避免后台每秒读取；已配置的账号只在展开后取码。
    if (!otpExpanded) {
      setOtpCode(null)
      return
    }
    const typed = otpSecret.trim()
    if (!typed && !accountHasOtp && !identityHasOtp) {
      setOtpCode(null)
      setOtpError('')
      return
    }
    if (typed && typed.length < 8) {
      setOtpCode(null)
      setOtpError(tr('OTP 密钥至少需要 8 个字符', 'Use at least 8 characters.', 'OTP 密鑰至少需要 8 個字元'))
      return
    }
    let cancelled = false
    let expiresAt = 0
    let timer = 0
    const tick = async (): Promise<void> => {
      try {
        const code = typed
          ? await window.autologin.accounts.previewOtp(typed, otpConfig)
          : identityHasOtp && identityChoice
            ? await window.autologin.identities.getOtp(identityChoice.id)
            : await window.autologin.accounts.getOtp(account!.id)
        if (cancelled) return
        expiresAt = Date.now() + code.remaining * 1000
        setOtpCode((previous) => {
          if (previous && previous.code === code.code && previous.remaining === code.remaining) {
            return previous
          }
          return code
        })
        setOtpError('')
        if (code.config && !otpConfigTouched) {
          const nextKey = JSON.stringify(code.config)
          setOtpConfig((current) => (JSON.stringify(current) === nextKey ? current : code.config!))
        }
      } catch (reason) {
        if (!cancelled) {
          setOtpError(
            reason instanceof Error
              ? reason.message
              : tr('无法生成 OTP 验证码', 'Could not generate the OTP code.', '無法產生 OTP 驗證碼')
          )
        }
      }
    }
    // 本地每秒自减，只在周期边界（或剩余归零）才再走一次 IPC。
    const localTick = (): void => {
      if (!expiresAt) return
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
      setOtpCode((previous) =>
        previous && previous.remaining !== remaining ? { ...previous, remaining } : previous
      )
      if (remaining <= 0) {
        expiresAt = 0
        void tick()
      }
    }
    void tick()
    const interval = window.setInterval(localTick, 1000)
    timer = interval
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [account?.hasOtp, account?.id, accountHasOtp, identityChoice?.id, identityHasOtp, otpCleared, otpConfigKey, otpConfigTouched, otpExpanded, otpSecret, tr])

  // 选中带 2FA 的统一账号后，卡片立即变成「已启用」并展开取码，不用等保存。
  useEffect(() => {
    if (!identityHasOtp) return
    setOtpExpanded(true)
    setOtpEditing(false)
  }, [identityHasOtp])

  useEffect(() => {
    if (!showOtpSecret) return
    const timer = window.setTimeout(() => setShowOtpSecret(false), 5000)
    return () => window.clearTimeout(timer)
  }, [showOtpSecret])

  useEffect(() => {
    otpQrRequestRef.current += 1
    setOtpQrBusy(false)
    setOtpQrTarget(null)
  }, [account?.id])

  useEffect(() => {
    if (!recordingThisAccount) {
      if (recordingAction === 'finish') return
      setRecordingFinishOpen(false)
      setRecordingAction(null)
      setRecordingError('')
      setRecordingSaveStage('')
      recordingSaveStageRef.current = ''
      setRecordingSaveFailed(false)
    }
  }, [recordingAction, recordingThisAccount])

  useEffect(() => {
    if (recordingAction !== 'finish') return
    const message = loginState?.message?.trim()
    if (!message || !isRecordingSaveStage(message)) return
    recordingSaveStageRef.current = message
    setRecordingSaveStage(message)
  }, [loginState?.message, recordingAction])

  useEffect(() => {
    if (!recordingThisAccount || recordingFinishRequest <= 0) return
    setRecordingError('')
    setRecordingSaveFailed(false)
    setRecordingSaveStage('')
    recordingSaveStageRef.current = ''
    setRecordingName((current) => current || defaultRecordingName(recipes.length, tr))
    setRecordingFinishOpen(true)
    onRecordingFinishHandled()
  }, [
    onRecordingFinishHandled,
    recipes.length,
    recordingFinishRequest,
    recordingThisAccount,
    tr
  ])

  useEffect(() => {
    const events = window.autologin?.events
    if (!events?.onTrialProgress) return
    const unsubscribe = events.onTrialProgress((progress) => {
      setTrialReport(progress.report)
      setTrialRunning(progress.running)
    })
    return () => {
      unsubscribe()
    }
  }, [])

  function hideRevealedPassword(): void {
    if (revealTimer.current) {
      window.clearTimeout(revealTimer.current)
      revealTimer.current = null
    }
    setRevealedPassword('')
  }

  function chooseExisting(): void {
    setSiteMode('existing')
    const site = sites[0]
    if (site) {
      setSelectedSiteId(site.id)
      setSiteName(site.name)
      setStartUrl(site.startUrl)
      setSiteIcon(site.icon ?? '')
      setAutoSubmit(site.autoSubmit)
      setSiteGroup(site.group ?? '')
    }
  }

  function chooseNew(): void {
    setSiteMode('new')
    setSiteName('')
    setStartUrl('https://')
    setSiteIcon('')
    setAutoSubmit(defaultAutoSubmit)
    setSiteGroup('')
  }

  function handleSiteChange(siteId: string): void {
    setSelectedSiteId(siteId)
    setSitePickerOpen(false)
    const site = sites.find((entry) => entry.id === siteId)
    if (site) {
      setSiteName(site.name)
      setStartUrl(site.startUrl)
      setSiteIcon(site.icon ?? '')
      setAutoSubmit(site.autoSubmit)
      setSiteGroup(site.group ?? '')
    }
  }

  async function fetchWebsiteIcon(): Promise<void> {
    if (!isValidHttpUrl(startUrl)) {
      notify(
        'error',
        tr(
          '请先填写有效的 http 或 https 登录地址',
          'Enter a valid HTTP or HTTPS sign-in URL first.',
          '請先填寫有效的 HTTP 或 HTTPS 登入網址'
        )
      )
      return
    }
    setIconBusy(true)
    try {
      const icon = await window.autologin.sites.fetchIcon(startUrl.trim())
      setSiteIcon(icon)
      notify(
        'success',
        tr('已获取站点图标', 'Site icon downloaded.', '已取得站點圖示')
      )
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('获取站点图标失败', 'Could not download the site icon.', '取得站點圖示失敗')
      )
    } finally {
      setIconBusy(false)
    }
  }

  async function selectSiteIcon(event: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      notify('error', tr('请选择图片文件', 'Choose an image file.', '請選擇圖片檔案'))
      return
    }
    if (file.size > 512 * 1024) {
      notify(
        'error',
        tr('图标文件不能超过 512 KB', 'The icon must be 512 KB or smaller.', '圖示檔案不能超過 512 KB')
      )
      return
    }
    try {
      setSiteIcon(await readFileAsDataUrl(file))
    } catch {
      notify('error', tr('读取图标失败', 'Could not read the icon.', '讀取圖示失敗'))
    }
  }

  function deriveSiteName(): void {
    if (siteName.trim() || !isValidHttpUrl(startUrl)) return
    try {
      const hostname = new URL(startUrl).hostname.replace(/^www\./, '')
      const base = hostname.split('.')[0]
      if (base) setSiteName(base.charAt(0).toUpperCase() + base.slice(1))
    } catch {
      // URL validation is shown by the form error.
    }
  }

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    // 编辑态未做任何修改时，保存等同于关闭：不写库、不弹「已保存」提示。
    if (mode === 'edit' && !hasUnsavedChanges) {
      closeDrawerNow()
      return
    }
    setError('')
    setFieldErrors({})
    const normalizedStartUrl = normalizeOptionalStartUrl(startUrl)
    const nextFieldErrors: { siteName?: string; startUrl?: string } = {}
    if (!siteName.trim()) {
      nextFieldErrors.siteName = tr(
        '请填写站点名称',
        'Enter a site name.',
        '請填寫站點名稱'
      )
    }
    if (normalizedStartUrl && !isValidHttpUrl(normalizedStartUrl)) {
      nextFieldErrors.startUrl = tr(
        '登录地址需要是有效的 http 或 https 地址',
        'The sign-in URL must be a valid http or https address.',
        '登入網址需要是有效的 http 或 https 位址'
      )
    }
    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors)
      return
    }
    if (siteMode === 'existing' && !selectedSite) {
      setError(tr('请选择站点', 'Select a site.', '請選擇站點'))
      return
    }
    if (
      !isBookmark &&
      loginStrategy === 'manual' &&
      !manualStepsAreComplete(manualSteps)
    ) {
      setError(
        tr(
          '手动配置至少需要包含“输入用户名”和“输入密码”步骤，且每个步骤都要填写 Selector',
          'Manual configuration needs username and password steps with selectors.',
          '手動設定至少需要包含「輸入使用者名稱」和「輸入密碼」步驟，且每個步驟都要填寫 Selector'
        )
      )
      return
    }

    const startedAt = Date.now()
    const saveLabel = isBookmark
      ? tr('保存书签', 'Save bookmark', '儲存書籤')
      : tr('保存账号修改', 'Save account changes', '儲存帳號變更')
    let saveStage = tr('准备保存', 'Preparing to save', '準備儲存')
    setBusy(true)
    try {
      let site: Site
      if (siteMode === 'new') {
        saveStage = tr('写入站点信息', 'Writing site details', '寫入站點資訊')
        site = await withUiTimeout(
          window.autologin.sites.save({
            tabId,
            name: siteName.trim(),
            startUrl: normalizedStartUrl,
            autoSubmit,
            group: siteGroup.trim() || undefined,
            ...(siteIcon ? { icon: siteIcon } : {})
          }),
          SITE_SAVE_UI_TIMEOUT_MS,
          tr(
            `保存站点信息未完成（已等待 ${SITE_SAVE_UI_TIMEOUT_SECONDS} 秒）`,
            `Saving site details did not finish within ${SITE_SAVE_UI_TIMEOUT_SECONDS} seconds.`,
            `儲存站點資訊未完成（已等待 ${SITE_SAVE_UI_TIMEOUT_SECONDS} 秒）`
          )
        )
      } else {
        if (!selectedSite) throw new Error(tr('请选择站点', 'Select a site.', '請選擇站點'))
        const groupChanged = (selectedSite.group ?? '') !== siteGroup.trim()
        const siteChanged =
          selectedSite.name !== siteName.trim() ||
          selectedSite.startUrl !== normalizedStartUrl ||
          selectedSite.autoSubmit !== autoSubmit ||
          (selectedSite.icon ?? '') !== siteIcon ||
          groupChanged
        site =
          !siteChanged
            ? selectedSite
            : await (async () => {
                saveStage = tr('写入站点信息', 'Writing site details', '寫入站點資訊')
                return await withUiTimeout(
                  window.autologin.sites.save({
                    id: selectedSite.id,
                    tabId: selectedSite.tabId,
                    name: siteName.trim(),
                    startUrl: normalizedStartUrl,
                    allowedOrigins: selectedSite.allowedOrigins,
                    autoSubmit,
                    group: siteGroup.trim() || undefined,
                    ...(siteIcon ? { icon: siteIcon } : {})
                  }),
                  SITE_SAVE_UI_TIMEOUT_MS,
                  tr(
                    `保存站点信息未完成（已等待 ${SITE_SAVE_UI_TIMEOUT_SECONDS} 秒）`,
                    `Saving site details did not finish within ${SITE_SAVE_UI_TIMEOUT_SECONDS} seconds.`,
                    `儲存站點資訊未完成（已等待 ${SITE_SAVE_UI_TIMEOUT_SECONDS} 秒）`
                  )
                )
              })()
      }

      if (closedRef.current) return
      let saved: AccountWithSite
      if (mode === 'edit' && account) {
        saveStage = isBookmark
          ? tr('写入书签信息', 'Writing bookmark details', '寫入書籤資訊')
          : tr('写入账号信息', 'Writing account details', '寫入帳號資訊')
        const otpPatch = otpCleared
          ? { otpSecret: '' }
          : otpSecret.trim()
            ? {
                otpSecret: otpSecret.trim(),
                otpIssuer: otpIssuer.trim() || undefined,
                otpConfig
              }
            : otpConfigTouched
              ? { otpConfig }
              : {}
        saved = await withUiTimeout(
          window.autologin.accounts.update(account.id, {
            label: site.name,
            username: username.trim(),
            note: note.trim(),
            ...(password ? { password } : {}),
            ...(identityReleased
              ? { identityId: null }
              : identityChoice
                ? { identityId: identityChoice.id }
                : {}),
            ...(isBookmark
              ? {}
              : {
                  loginStrategy,
                  loginBrowser,
                  pureBrowserMode,
                  manualSteps:
                    loginStrategy === 'manual' ? normalizeManualSteps(manualSteps) : []
                }),
            ...otpPatch
          }),
          ACCOUNT_SAVE_UI_TIMEOUT_MS,
          tr(
            `保存账号信息未完成（已等待 ${ACCOUNT_SAVE_UI_TIMEOUT_SECONDS} 秒）`,
            `Saving account details did not finish within ${ACCOUNT_SAVE_UI_TIMEOUT_SECONDS} seconds.`,
            `儲存帳號資訊未完成（已等待 ${ACCOUNT_SAVE_UI_TIMEOUT_SECONDS} 秒）`
          )
        )
        if (closedRef.current) return
        onSaved(
          saved,
          isBookmark
            ? tr('书签信息已更新', 'Bookmark updated.', '書籤資料已更新')
            : tr('账号信息已更新', 'Account updated.', '帳號資料已更新')
        )
      } else {
        saveStage = isBookmark
          ? tr('创建书签', 'Creating bookmark', '建立書籤')
          : tr('创建账号', 'Creating account', '建立帳號')
        saved = await withUiTimeout(
          window.autologin.accounts.create({
            siteId: site.id,
            label: site.name,
            username: username.trim(),
            password,
            ...(identityChoice ? { identityId: identityChoice.id } : {}),
            note: note.trim(),
            loginStrategy: isBookmark ? 'auto' : loginStrategy,
            loginBrowser: isBookmark ? 'standalone' : loginBrowser,
            ...(isBookmark ? {} : { pureBrowserMode }),
            manualSteps:
              isBookmark || loginStrategy !== 'manual'
                ? []
                : normalizeManualSteps(manualSteps),
            ...(otpCleared
              ? {}
              : otpSecret.trim()
                ? {
                    otpSecret: otpSecret.trim(),
                    otpIssuer: otpIssuer.trim() || undefined,
                    otpConfig
                  }
                : {})
          }),
          ACCOUNT_CREATE_UI_TIMEOUT_MS,
          tr(
            `保存账号信息未完成（已等待 ${ACCOUNT_CREATE_UI_TIMEOUT_SECONDS} 秒）`,
            `Saving account details did not finish within ${ACCOUNT_CREATE_UI_TIMEOUT_SECONDS} seconds.`,
            `儲存帳號資訊未完成（已等待 ${ACCOUNT_CREATE_UI_TIMEOUT_SECONDS} 秒）`
          )
        )
        if (closedRef.current) return
        onSaved(
          saved,
          isBookmark
            ? tr('书签已加入保险库', 'Bookmark added to the vault.', '書籤已加入保險庫')
            : tr('账号已加入保险库', 'Account added to the vault.', '帳號已加入保險庫')
        )
      }
    } catch (reason) {
      if (closedRef.current) return
      const message = describeOperationFailure(
        saveLabel,
        saveStage,
        startedAt,
        reason,
        tr
      )
      setError(message)
      void window.autologin.app
        .reportUiFailure({
          context: saveLabel,
          message,
          durationMs: Date.now() - startedAt
        })
        .catch(() => undefined)
    } finally {
      if (!closedRef.current) setBusy(false)
    }
  }

  async function revealPassword(): Promise<void> {
    if (!account) return
    if (revealedPassword) {
      hideRevealedPassword()
      return
    }
    try {
      const result = await window.autologin.accounts.reveal(account.id)
      setRevealedPassword(result.password)
      revealTimer.current = window.setTimeout(
        hideRevealedPassword,
        Math.max(500, result.expiresAt - Date.now())
      )
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('无法查看密码', 'Could not reveal password.', '無法查看密碼'))
    }
  }

  async function copyUsername(): Promise<void> {
    if (!account) return
    try {
      await window.autologin.accounts.copyUsername(account.id)
      notify('success', tr('用户名已复制', 'Username copied.', '使用者名稱已複製'))
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('复制失败', 'Copy failed.', '複製失敗'))
    }
  }

  async function copyPassword(): Promise<void> {
    if (!account) return
    try {
      await window.autologin.accounts.copy(account.id)
      notify(
        'success',
        recordingThisAccount
          ? tr(
              '密码已复制，录制期间 2 分钟后清除',
              'Password copied and will clear 2 minutes after recording ends.',
              '密碼已複製，錄製期間 2 分鐘後清除'
            )
          : tr(
              '密码已复制，30 秒后自动清除',
              'Password copied and will clear in 30 seconds.',
              '密碼已複製，30 秒後自動清除'
            )
      )
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('复制失败', 'Copy failed.', '複製失敗'))
    }
  }

  function overrideOtpConfig(patch: Partial<OtpConfig>): void {
    setOtpConfigTouched(true)
    setOtpConfig((current) => ({ ...current, ...patch }))
  }

  /** 把一个令牌填进当前账号的表单。 */
  function applyOtpToken(token: OtpQrToken): void {
    setOtpSecret(token.secret)
    setOtpIssuer(token.issuer ?? token.label ?? '')
    setOtpConfig(token.config)
    // 参数来自二维码，别再让预览覆盖它。
    setOtpConfigTouched(true)
    setOtpCleared(false)
    setOtpExpanded(true)
    setOtpEditing(true)
    setOtpSecretShown(false)
    setOtpSecretValue('')
    setOtpError('')
  }

  /** 二维码解出来的文本：otpauth:// 直接填，Google 身份验证器的导出码可能含多个令牌。 */
  function importOtpQrText(decoded: string): void {
    const payload = decodeOtpQrText(decoded)
    if (!payload) {
      throw new Error(
        tr(
          '没有在这个二维码或导出文件里找到可用的 OTP 令牌',
          'No usable OTP token found in this QR code or export file.',
          '沒有在這個 QR code 或匯出檔案裡找到可用的 OTP 令牌'
        )
      )
    }
    // 算不了的令牌（Steam、计数器、参数越界）直接说原因，绝不按 TOTP 硬填一个错密钥。
    if (payload.kind === 'unsupported') {
      throw new Error(
        payload.issues[0]?.detail ??
          tr('这个令牌当前版本还处理不了', 'This token is not supported yet.', '這個令牌目前版本還處理不了')
      )
    }
    if (payload.kind === 'otpauth') {
      setOtpSecret(payload.url)
      setOtpConfigTouched(false)
      setOtpCleared(false)
      setOtpExpanded(true)
      setOtpEditing(true)
      setOtpError('')
      notify(
        'success',
        tr('已从二维码读取 OTP 链接', 'OTP link read from the QR code.', '已從 QR code 讀取 OTP 連結')
      )
      return
    }
    const only = payload.tokens[0]
    if (!only) {
      throw new Error(
        payload.issues[0]?.detail ??
          tr(
            '导出文件里没有可用的 TOTP 令牌',
            'This export holds no usable TOTP token.',
            '匯出檔案裡沒有可用的 TOTP 令牌'
          )
      )
    }
    applyOtpToken(only)
    if (payload.tokens.length > 1) {
      notify(
        'info',
        tr(
          '导出码里有 {count} 个令牌，已载入第一个；要换别的可以在编辑器里挑。',
          'The export holds {count} tokens; the first one is loaded. Open the editor to pick another.',
          '匯出碼裡有 {count} 個令牌，已載入第一個；要換別的可以在編輯器裡挑。',
          { count: payload.tokens.length }
        )
      )
      return
    }
    if (payload.issues.length > 0) {
      notify(
        'info',
        tr(
          '已载入 1 个令牌，另有 {count} 个没有导入：{reason}',
          'Loaded 1 token. {count} more were skipped: {reason}',
          '已載入 1 個令牌，另有 {count} 個沒有匯入：{reason}',
          {
            count: payload.issues.length,
            reason: payload.issues.map((issue) => issue.detail).join(' ')
          }
        )
      )
      return
    }
    notify(
      'success',
      tr(
        '已从身份验证器导出码读取令牌',
        'Token read from the authenticator export.',
        '已從驗證器匯出碼讀取令牌'
      )
    )
  }

  async function importOtpImage(file: File): Promise<void> {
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
      importOtpQrText(decoded)
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : tr('无法读取二维码', 'Could not read the QR code.', '無法讀取 QR code')
      setOtpError(message)
      notify('error', message)
    }
  }

  /** 拖入 / 选中的文件：图片走二维码识别，文本与 JSON 走导出码解析。 */
  function importOtpFile(file: File): void {
    const name = file.name.toLowerCase()
    const looksLikeImage =
      file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|avif)$/.test(name)
    if (looksLikeImage) {
      void importOtpImage(file)
      return
    }
    void file
      .text()
      .then((content) => {
        try {
          importOtpQrText(content)
        } catch (reason) {
          const message =
            reason instanceof Error
              ? reason.message
              : tr('无法读取导出文件', 'Could not read the export file.', '無法讀取匯出檔案')
          setOtpError(message)
          notify('error', message)
        }
      })
      .catch(() => {
        const message = tr('读取文件失败', 'Could not read the file.', '讀取檔案失敗')
        setOtpError(message)
        notify('error', message)
      })
  }

  async function toggleOtpSecret(): Promise<void> {
    if (otpSecretBusy || otpCopyBusy) return
    if (otpSecretShown) {
      setOtpSecretShown(false)
      setOtpSecretValue('')
      return
    }
    if (!account?.hasOtp) return
    setOtpSecretBusy(true)
    try {
      const reveal = await window.autologin.accounts.revealOtp(account.id)
      setOtpSecretValue(reveal.secret)
      setOtpSecretShown(true)
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('无法查看密钥', 'Could not reveal the secret.', '無法檢視密鑰')
      )
    } finally {
      setOtpSecretBusy(false)
    }
  }

  async function copyOtpSecret(): Promise<void> {
    if (!account?.hasOtp || otpSecretBusy || otpCopyBusy) return
    setOtpCopyBusy(true)
    try {
      const secret =
        otpSecretShown && otpSecretValue
          ? otpSecretValue
          : (await window.autologin.accounts.revealOtp(account.id)).secret
      await window.autologin.clipboard.writeSecret(secret)
      notify(
        'success',
        tr(
          '密钥已复制，30 秒后自动清除',
          'Secret copied and will clear in 30 seconds.',
          '密鑰已複製，30 秒後自動清除'
        )
      )
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('复制失败', 'Copy failed.', '複製失敗'))
    } finally {
      setOtpCopyBusy(false)
    }
  }

  async function showOtpQr(): Promise<void> {
    const identitySource = identityHasOtp ? identityChoice : null
    if ((!account?.id && !identitySource) || (!accountHasOtp && !identitySource) || otpQrBusy) {
      return
    }
    const platformName = identitySource?.platformName.trim() || ''
    const fallbackIssuer = identitySource
      ? platformName || siteName.trim() || account?.label || 'AutoLogin'
      : otpIssuer.trim() || siteName.trim() || account?.label || 'AutoLogin'
    const label = identitySource
      ? platformName || siteName.trim() || account?.label || fallbackIssuer
      : siteName.trim() || account?.label || fallbackIssuer
    const accountName = identitySource
      ? identitySource.username.trim() || undefined
      : username.trim() || account?.username.trim() || undefined
    const requestId = ++otpQrRequestRef.current
    setOtpQrBusy(true)
    try {
      const reveal = identitySource
        ? await window.autologin.identities.revealOtp(identitySource.id)
        : await window.autologin.accounts.revealOtp(account!.id)
      if (requestId !== otpQrRequestRef.current) return
      setOtpQrTarget({
        secret: reveal.secret,
        issuer: reveal.issuer?.trim() || fallbackIssuer,
        label,
        username: accountName,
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

  async function copyOtpCode(): Promise<void> {
    const code = otpCode?.code
    if (!code) return
    // 周期可能不是 30 秒（二维码里写了 period），提示要跟着真实周期走。
    const period = otpCode?.period ?? otpConfig.period
    try {
      await window.autologin.clipboard.writeSecret(code)
      notify(
        'success',
        tr(
          `验证码已复制，${period} 秒内有效`,
          `Code copied — valid for ${period} seconds.`,
          `驗證碼已複製，${period} 秒內有效`
        )
      )
    } catch (reason) {
      notify('error', reason instanceof Error ? reason.message : tr('复制失败', 'Copy failed.', '複製失敗'))
    }
  }

  function otpBackupFileName(): string {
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
      (otpIssuer || siteName || username || 'token').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) ||
      'token'
    return 'AutoLogin-OTP-' + label + '-' + stamp + '.json'
  }

  async function exportOtpBackup(): Promise<void> {
    if (!account?.hasOtp || otpBackupBusy) return
    setOtpBackupAction('export')
    setOtpBackupBusy(true)
    setOtpBackupMessage('')
    try {
      const reveal = await window.autologin.accounts.revealOtp(account.id)
      const content = serializeOtpBackup([
        {
          issuer: reveal.issuer ?? (otpIssuer || siteName || undefined),
          label: siteName || undefined,
          siteUrl: startUrl || undefined,
          username: username.trim() || undefined,
          secret: reveal.secret,
          config: reveal.config,
          accountId: account.id
        }
      ])
      const result = await window.autologin.data.saveText({
        content,
        fileName: otpBackupFileName(),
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

  async function importOtpBackup(file: File): Promise<void> {
    if (otpBackupBusy) return
    setOtpBackupAction('import')
    setOtpBackupBusy(true)
    setOtpBackupMessage('')
    try {
      const text = await file.text()
      // 这个按钮也能吃验证器 App 导出的文件（Google 导出码、阿里云 MFA 的 JSON），
      // 它们没有 .json 之类的扩展名，格式也和 AutoLogin 自己的备份不同。
      const exported = decodeOtpQrText(text)
      if (exported && exported.kind === 'unsupported') {
        throw new Error(
          exported.issues[0]?.detail ??
            tr('这个文件里的令牌当前版本还处理不了', 'This file holds an unsupported token.', '這個檔案裡的令牌目前還處理不了')
        )
      }
      const tokens =
        exported && exported.kind === 'migration'
          ? exported.tokens.map((token) => ({
              issuer: token.issuer,
              label: token.label,
              username: token.label,
              secret: token.secret,
              config: token.config
            }))
          : exported && exported.kind === 'otpauth'
            ? parseOtpBackup(exported.url)
            : parseOtpBackup(text)
      const token = tokens[0]
      if (!token) {
        throw new Error(
          tr('备份文件里没有可识别的令牌', 'No token found in the backup.', '備份檔案裡沒有可辨識的令牌')
        )
      }
      setOtpSecret(token.secret)
      setOtpIssuer(token.issuer ?? '')
      setOtpConfig(token.config)
      // 参数来自备份文件，别再让预览覆盖它。
      setOtpConfigTouched(true)
      setOtpCleared(false)
      setOtpExpanded(true)
      setOtpEditing(true)
      setOtpSecretShown(false)
      setOtpSecretValue('')
      setOtpError('')
      setOtpBackupMessage(
        tokens.length > 1
          ? tr(
              '备份里有 {count} 个令牌，已载入第一个，点下方「保存账号」后生效。',
              'The backup holds {count} tokens; the first one is loaded. Use Save account to apply it.',
              '備份裡有 {count} 個令牌，已載入第一個，點下方「儲存帳號」後生效。',
              { count: tokens.length }
            )
          : tr(
              '已载入令牌，点下方「保存账号」后生效。',
              'Token loaded. Use Save account to apply it.',
              '已載入令牌，點下方「儲存帳號」後生效。'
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

  function selectIdentity(entry: ReusableIdentityView): void {
    if (identityChoice?.id === entry.id) {
      // 「更换」面板里点回原来那个，直接收回面板，不要把引用丢掉
      if (reusePicking) {
        setReusePicking(false)
        return
      }
      // 已在引用态的账号要靠「解除引用」退出，避免误点把引用悄悄丢掉
      if (account?.identityId) return
      closeOtpQr()
      setIdentityChoice(null)
      setUsername((current) => (current === entry.username ? '' : current))
      return
    }
    if (!entry.enabled) return
    closeOtpQr()
    setIdentityChoice(entry)
    setIdentityReleased(false)
    setUsername(entry.username)
    setPassword('')
    setShowPassword(false)
    hideRevealedPassword()
    setReuseOpen(false)
    setReusePicking(false)
  }

  function toggleReusePopover(): void {
    setReuseOpen((value) => {
      if (!value) setReusePicking(false)
      return !value
    })
  }

  function releaseIdentity(): void {
    closeOtpQr()
    setIdentityChoice(null)
    setIdentityReleased(Boolean(account?.identityId))
    setReuseOpen(false)
    setReusePicking(false)
    notify(
      'info',
      tr(
        '已解除引用，保存后该账号使用自己的用户名和密码',
        'Reference removed. The account will keep its own username and password after saving.',
        '已解除引用，儲存後該帳號使用自己的使用者名稱和密碼'
      )
    )
  }

  async function applyRestoredCredentials(saved: AccountWithSite): Promise<void> {
    setUsername(saved.username)
    setPassword('')
    setShowPassword(false)
    hideRevealedPassword()
    await onChanged()
  }

  async function activateRecipe(recipeId: string): Promise<void> {
    if (!account) return
    setRecipeBusy(true)
    try {
      const saved = await window.autologin.accounts.setActiveRecipe(account.id, recipeId)
      setRecipes(saved.recipes ?? [])
      setActiveRecipeId(saved.activeRecipeId)
      await onChanged()
      notify(
        'success',
        tr('已切换当前录制流程', 'Active recorded flow updated.', '已切換目前錄製流程')
      )
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('切换录制流程失败', 'Could not switch recorded flow.', '切換錄製流程失敗')
      )
    } finally {
      setRecipeBusy(false)
    }
  }

  async function saveAndEnableRecipe(): Promise<void> {
    if (recipeBusy) return
    const current = latestRecipeDetailsRef.current
    if (!current) return
    await persistRecipeSteps(current, current.recipe.steps)
    await activateRecipe(current.id)
    closeRecipeDetails()
  }

  async function removeRecipe(): Promise<void> {
    if (!account || !confirmRecipeDelete) return
    setRecipeBusy(true)
    try {
      const saved = await window.autologin.accounts.deleteRecipe(
        account.id,
        confirmRecipeDelete.id
      )
      setRecipes(saved.recipes ?? [])
      setActiveRecipeId(saved.activeRecipeId)
      setConfirmRecipeDelete(null)
      await onChanged()
      notify('success', tr('录制流程已删除', 'Recorded flow deleted.', '錄製流程已刪除'))
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('删除录制流程失败', 'Could not delete recorded flow.', '刪除錄製流程失敗')
      )
    } finally {
      setRecipeBusy(false)
    }
  }

  function openRecipeDetails(recipe: AccountRecipe): void {
    const next = structuredClone(recipe)
    recipeDetailsVersionRef.current += 1
    latestRecipeDetailsRef.current = next
    setRecipeDetails(next)
    setRecipeStepTests({})
    setRecipeStepTesting(null)
    setDraggedRecipeStepId(null)
    setTrialReport(null)
    setTrialRunning(false)
  }

  function closeRecipeDetails(): void {
    persistCurrentRecipeDetails(false)
    latestRecipeDetailsRef.current = null
    setRecipeDetails(null)
    setRecipeStepTests({})
    setRecipeStepTesting(null)
    setTrialReport(null)
    setTrialRunning(false)
  }

  function applyRecipeDetails(recipe: AccountRecipe): void {
    recipeDetailsVersionRef.current += 1
    latestRecipeDetailsRef.current = recipe
    setRecipeDetails(recipe)
  }

  function persistCurrentRecipeDetails(notifySuccess = false): void {
    const current = latestRecipeDetailsRef.current
    if (!current) return
    void persistRecipeSteps(current, current.recipe.steps, { notifySuccess })
  }

  /** 流程编辑器回传整组步骤：先落本地草稿，再走既有的串行保存队列。 */
  function applyRecipeSteps(steps: RecipeStep[], invalidatedStepId?: string): void {
    const current = latestRecipeDetailsRef.current
    if (!current) return
    const next: AccountRecipe = {
      ...current,
      recipe: { ...current.recipe, steps }
    }
    recipeDetailsVersionRef.current += 1
    latestRecipeDetailsRef.current = next
    setRecipeDetails(next)
    if (invalidatedStepId) {
      setRecipeStepTests((prev) => {
        if (!(invalidatedStepId in prev)) return prev
        const copy = { ...prev }
        delete copy[invalidatedStepId]
        return copy
      })
    }
    void persistRecipeSteps(next, steps)
  }

  async function runRecipeTrial(options: { openTarget?: boolean } = {}): Promise<void> {
    if (!recipeDetails || trialRunning) return
    setTrialReport(null)
    setTrialRunning(true)
    try {
      const report = await window.autologin.login.trialStart(options)
      setTrialReport(report)
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('试跑登录流程失败', 'Could not test the recorded flow.', '試跑登入流程失敗')
      )
    } finally {
      setTrialRunning(false)
    }
  }

  async function continueRecipeTrial(): Promise<void> {
    if (!trialReport || trialRunning) return
    setTrialRunning(true)
    try {
      const report = await window.autologin.login.trialContinue()
      setTrialReport(report)
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('继续试跑失败', 'Could not continue the test run.', '繼續試跑失敗')
      )
    } finally {
      setTrialRunning(false)
    }
  }

  function persistRecipeSteps(
    recipe: AccountRecipe,
    steps: RecipeStep[],
    options: { notifySuccess?: boolean } = {}
  ): Promise<void> {
    if (!account) return Promise.resolve()
    const normalizedSteps = normalizeRecipeStepsForSave(steps)
    if (!recipeStepsCanBeSaved(normalizedSteps)) return Promise.resolve()
    const version = recipeDetailsVersionRef.current
    const save = async (): Promise<void> => {
      recipeSaveCountRef.current += 1
      setRecipeBusy(true)
      try {
        const saved = await window.autologin.accounts.updateRecipe({
          accountId: account.id,
          recipeId: recipe.id,
          steps: normalizedSteps
        })
        const updatedRecipes = saved.recipes ?? []
        const updatedRecipe =
          updatedRecipes.find((entry) => entry.id === recipe.id) ?? null
        setRecipes(updatedRecipes)
        setActiveRecipeId(saved.activeRecipeId)
        if (
          updatedRecipe &&
          recipeDetailsVersionRef.current === version &&
          latestRecipeDetailsRef.current?.id === recipe.id
        ) {
          latestRecipeDetailsRef.current = updatedRecipe
          setRecipeDetails(updatedRecipe)
        }
        await onChanged()
        if (options.notifySuccess !== false) {
          notify(
            'success',
            tr('录制流程已更新', 'Recorded flow updated.', '錄製流程已更新')
          )
        }
      } catch (reason) {
        notify(
          'error',
          reason instanceof Error
            ? reason.message
            : tr('更新录制流程失败', 'Could not update recorded flow.', '更新錄製流程失敗')
        )
      } finally {
        recipeSaveCountRef.current = Math.max(0, recipeSaveCountRef.current - 1)
        if (recipeSaveCountRef.current === 0) {
          setRecipeBusy(false)
        }
      }
    }
    const queued = recipeSaveQueueRef.current.then(save, save)
    recipeSaveQueueRef.current = queued.then(
      () => undefined,
      () => undefined
    )
    return queued
  }

  function updateRecipeStep(
    stepId: string,
    updater: (step: RecipeStep) => RecipeStep
  ): AccountRecipe | null {
    if (!recipeDetails) return null
    if (!recipeDetails.recipe.steps.some((step) => step.id === stepId)) return null
    const steps = recipeDetails.recipe.steps.map((step) =>
      step.id === stepId ? updater(step) : step
    )
    const updated = {
      ...recipeDetails,
      recipe: { ...recipeDetails.recipe, steps }
    }
    applyRecipeDetails(updated)
    setRecipeStepTests((current) => {
      if (!current[stepId]) return current
      const next = { ...current }
      delete next[stepId]
      return next
    })
    return updated
  }

  function changeRecipeStepType(
    stepId: string,
    action: ManualStepAction
  ): void {
    const updated = updateRecipeStep(stepId, (step) =>
      changeManualStepType(step, action)
    )
    if (updated) {
      void persistRecipeSteps(updated, updated.recipe.steps)
    }
  }

  function updateRecipeStepSelector(stepId: string, value: string): void {
    updateRecipeStep(stepId, (step) => updateManualStepSelector(step, value))
  }

  function updateRecipeStepKey(stepId: string, value: string): void {
    updateRecipeStep(stepId, (step) =>
      step.type === 'press' ? { ...step, key: value } : step
    )
  }

  function addRecipeStep(): void {
    if (!recipeDetails) return
    if (recipeDetails.recipe.steps.length >= 30) {
      notify(
        'info',
        tr(
          '单个录制流程最多包含 30 个步骤',
          'A recorded flow can contain up to 30 steps.',
          '單個錄製流程最多包含 30 個步驟'
        )
      )
      return
    }
    const step = createManualStep(
      nextManualStepType(recipeDetails.recipe.steps)
    )
    const updated = {
      ...recipeDetails,
      recipe: {
        ...recipeDetails.recipe,
        steps: [...recipeDetails.recipe.steps, step]
      }
    }
    applyRecipeDetails(updated)
    void persistRecipeSteps(updated, updated.recipe.steps)
  }

  function removeRecipeStep(stepId: string): void {
    if (!recipeDetails) return
    const next = recipeDetails.recipe.steps.filter((step) => step.id !== stepId)
    const updated = {
      ...recipeDetails,
      recipe: { ...recipeDetails.recipe, steps: next }
    }
    applyRecipeDetails(updated)
    setRecipeStepTests((current) => {
      const updatedTests = { ...current }
      delete updatedTests[stepId]
      return updatedTests
    })
    void persistRecipeSteps(updated, next)
  }

  function moveRecipeStep(sourceId: string, targetId: string): void {
    if (!recipeDetails || sourceId === targetId) return
    const steps = [...recipeDetails.recipe.steps]
    const sourceIndex = steps.findIndex((step) => step.id === sourceId)
    const targetIndex = steps.findIndex((step) => step.id === targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const [moved] = steps.splice(sourceIndex, 1)
    if (!moved) return
    steps.splice(targetIndex, 0, moved)
    const updated = {
      ...recipeDetails,
      recipe: { ...recipeDetails.recipe, steps }
    }
    applyRecipeDetails(updated)
    void persistRecipeSteps(updated, steps)
  }

  async function startRecording(replaceRecipeId?: string): Promise<boolean> {
    if (!onRecord || recordingStartBusyRef.current) return false
    if (!pureBrowserMode) {
      notify(
        'info',
        tr(
          '纯净浏览器模式已关闭，录制流程需要脚本注入，请先打开它',
          'Pure browser mode is off. Recording needs script injection — turn it on first.',
          '純淨瀏覽器模式已關閉，錄製流程需要指令碼注入，請先開啟它'
        )
      )
      return false
    }
    const target = replaceRecipeId
      ? recipes.find((entry) => entry.id === replaceRecipeId)
      : undefined
    if (!target && recipes.length >= 3) {
      notify(
        'info',
        tr(
          '每个账号最多保存三个录制流程，请先删除一个旧流程',
          'Each account can keep up to three recorded flows. Delete one first.',
          '每個帳號最多儲存三個錄製流程，請先刪除一個舊流程'
        )
      )
      return false
    }
    setRecordingError('')
    setRecordingSaveFailed(false)
    setRecordingSaveStage('')
    recordingSaveStageRef.current = ''
    recordingStartBusyRef.current = true
    setRecordingStartBusy(true)
    try {
      const started = await onRecord({ replaceRecipeId: target?.id })
      if (started) {
        setRecordingNow(Date.now())
        setReplaceRecipeId(target?.id ?? null)
        setRecordingName(target?.name ?? defaultRecordingName(recipes.length, tr))
        if (target) {
          notify(
            'info',
            tr(
              `录制完成后将替换「${target.name}」的原步骤`,
              `Completing the recording will replace the steps of "${target.name}".`,
              `錄製完成後將替換「${target.name}」的原步驟`
            )
          )
        }
      }
      return started
    } finally {
      recordingStartBusyRef.current = false
      setRecordingStartBusy(false)
    }
  }

  function closeDrawerNow(): void {
    if (closedRef.current) return
    closeOtpQr()
    if (recordingThisAccount) {
      notify(
        'info',
        tr(
          '编辑页已关闭，录制继续在后台进行；可通过顶部录制浮条继续操作。',
          'The editor is closed. Recording continues in the background from the top recording bar.',
          '編輯頁已關閉，錄製繼續在背景進行；可透過頂部錄製浮條繼續操作。'
        )
      )
    }
    closedRef.current = true
    setDiscardConfirmOpen(false)
    setRecordingFinishOpen(false)
    onClose()
  }

  function requestDrawerClose(): void {
    if (closedRef.current) return
    if (otpQrBusy) return
    // 录制中关闭编辑页是既有流程：录制在后台继续，不做脏检查拦截。
    if (!recordingThisAccount && hasUnsavedChanges) {
      setDiscardConfirmOpen(true)
      return
    }
    closeDrawerNow()
  }

  async function toggleRecordingPause(): Promise<void> {
    if (!recordingThisAccount || recordingAction) return
    const resume = loginState?.recordingPaused === true
    setRecordingAction(resume ? 'resume' : 'pause')
    try {
      if (resume) {
        await window.autologin.login.resumeRecording()
      } else {
        await window.autologin.login.pauseRecording()
      }
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('更新录制状态失败', 'Could not update recording.', '無法更新錄製狀態')
      )
    } finally {
      setRecordingAction(null)
    }
  }

  async function cancelRecordingNow(): Promise<void> {
    if (!recordingThisAccount || recordingAction) return
    setRecordingAction('cancel')
    try {
      await window.autologin.login.cancelRecording()
      // 取消录制后连带关闭录制窗口；窗口已经不在时忽略。
      await window.autologin.login.close().catch(() => undefined)
      notify(
        'info',
        tr(
          '录制已取消，未保存的步骤已丢弃',
          'Recording cancelled; the unsaved steps were discarded.',
          '錄製已取消，未儲存的步驟已捨棄'
        )
      )
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('取消录制失败', 'Could not cancel recording.', '取消錄製失敗')
      )
    } finally {
      setReplaceRecipeId(null)
      setRecordingAction(null)
    }
  }

  async function undoRecordingStep(): Promise<void> {    if (!recordingThisAccount || recordingAction || recordingStepCount === 0) return
    setRecordingAction('undo')
    try {
      await window.autologin.login.undoRecordingStep()
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('撤销失败', 'Could not undo the last step.', '撤銷失敗')
      )
    } finally {
      setRecordingAction(null)
    }
  }

  async function trustCurrentOrigin(): Promise<void> {
    if (!recordingThisAccount || recordingAction) return
    setRecordingAction('trust')
    try {
      await window.autologin.login.trustCurrentOrigin()
      notify(
        'success',
        tr('已信任当前域名并继续录制', 'Origin trusted; recording continues.', '已信任目前網域並繼續錄製')
      )
    } catch (reason) {
      notify(
        'error',
        reason instanceof Error
          ? reason.message
          : tr('无法信任当前域名', 'Could not trust this origin.', '無法信任目前網域')
      )
    } finally {
      setRecordingAction(null)
    }
  }

  async function copyRecordingCredential(kind: 'username' | 'password'): Promise<void> {
    if (recordingAction) return
    setRecordingAction(kind)
    try {
      if (kind === 'username') {
        await copyUsername()
      } else {
        await copyPassword()
      }
    } finally {
      setRecordingAction(null)
    }
  }

  function openRecordingSummary(): void {
    setRecordingError('')
    setRecordingSaveFailed(false)
    setRecordingSaveStage('')
    recordingSaveStageRef.current = ''
    setRecordingName(defaultRecordingName(recipes.length, tr))
    setRecordingFinishOpen(true)
  }

  function completeRecordingSave(
    result: RecipeDraftResult,
    name: string,
    message: string
  ): boolean {
    if (!result.saved || !result.recipeId) return false
    const recipe = { id: result.recipeId, name, recipe: result.recipe }
    setRecipes((current) => [
      ...current.filter((entry) => entry.id !== result.recipeId),
      recipe
    ])
    setActiveRecipeId(result.recipeId)
    setReplaceRecipeId(null)
    setRecordingFinishOpen(false)
    setRecordingSaveFailed(false)
    setRecordingError('')
    setRecordingSaveStage('')
    recordingSaveStageRef.current = ''
    notify('success', message)
    void onChanged().catch(() => undefined)
    return true
  }

  function completeRecordingDraftSave(message: string): void {
    setRecordingFinishOpen(false)
    setRecordingSaveFailed(false)
    setRecordingError('')
    setRecordingSaveStage('')
    recordingSaveStageRef.current = ''
    notify('success', message)
  }

  async function readRecordingSaveStatus(): Promise<RecordingSaveStatus | null> {
    try {
      return await withUiTimeout(
        window.autologin.login.recordingSaveStatus(),
        3_000,
        tr(
          '核对保存结果超时',
          'Checking the save result timed out.',
          '核對儲存結果逾時'
        )
      )
    } catch {
      return null
    }
  }

  async function queryRecordingSaveStatus(): Promise<void> {
    if (recordingStatusBusy || recordingAction !== null) return
    setRecordingStatusBusy(true)
    try {
      const status = await readRecordingSaveStatus()
      if (!status) {
        notify(
          'error',
          tr(
            '暂时无法查询后台保存状态，请稍后重试',
            'Could not query the background save status. Try again later.',
            '暫時無法查詢後台儲存狀態，請稍後重試'
          )
        )
        return
      }
      if (status.state === 'saved' && status.result?.saved) {
        notify(
          'success',
          tr(
            '后台已保存该流程，可以关闭编辑页',
            'The background save finished. You can close the editor.',
            '後台已儲存此流程，可以關閉編輯頁'
          )
        )
        return
      }
      if (status.state === 'draft_saved') {
        notify(
          'info',
          tr(
            '保险库暂未写入，录制草稿已保存；重启后会自动恢复',
            'The vault write did not finish, but the recording draft is saved and will recover after restart.',
            '保險庫暫未寫入，錄製草稿已儲存；重新啟動後會自動恢復'
          )
        )
        return
      }
      if (status.state === 'saving') {
        notify(
          'info',
          tr(
            '保存仍在后台进行，请稍候再查询',
            'The save is still running in the background. Check again shortly.',
            '儲存仍在背景進行，請稍候再查詢'
          )
        )
        return
      }
      if (status.state === 'failed') {
        notify(
          'error',
          status.error ||
            tr(
              '后台保存失败，可以重新提交',
              'The background save failed. You can submit again.',
              '後台儲存失敗，可以重新提交'
            )
        )
        return
      }
      notify(
        'info',
        tr(
          '后台当前没有正在处理的保存请求，可以重新提交',
          'No background save is in progress. You can submit again.',
          '後台目前沒有正在處理的儲存請求，可以重新提交'
        )
      )
    } finally {
      setRecordingStatusBusy(false)
    }
  }

  async function finishRecording(): Promise<void> {
    if (!account || !recordingThisAccount || recordingAction) return
    if (recordingStepCount === 0) {
      setRecordingError(
        tr(
          '当前还没有捕捉到可回放步骤，请继续在浏览器中完成登录',
          'No replayable steps were captured yet. Continue signing in through the browser.',
          '目前還沒有捕捉到可回放步驟，請繼續在瀏覽器中完成登入'
        )
      )
      return
    }
    const name = recordingName.trim()
    if (!name) {
      setRecordingError(tr('请填写流程名称', 'Enter a flow name.', '請填寫流程名稱'))
      return
    }
    if (recipes.some((recipe) => recipe.id !== replaceRecipeId && recipe.name === name)) {
      setRecordingError(
        tr(
          '录制流程名称已存在，请换一个名称',
          'A recorded flow with this name already exists.',
          '錄製流程名稱已存在，請換一個名稱'
        )
      )
      return
    }
    const startedAt = Date.now()
    const initialStage = tr(
      '正在提交保存请求',
      'Submitting the save request',
      '正在提交儲存請求'
    )
    setRecordingAction('finish')
    setRecordingError('')
    setRecordingSaveFailed(false)
    setRecordingRetryBlocked(false)
    if (recordingRetryTimerRef.current !== null) {
      window.clearTimeout(recordingRetryTimerRef.current)
      recordingRetryTimerRef.current = null
    }
    setRecordingSaveStage(initialStage)
    recordingSaveStageRef.current = initialStage
    let saveStatus: RecordingSaveStatus | null = null
    try {
      const result = await withUiTimeout(
        window.autologin.login.finishRecording(name),
        RECORDING_FINISH_UI_TIMEOUT_MS,
        tr(
          `保存录制流程未完成（已等待 ${Math.round(
            RECORDING_FINISH_UI_TIMEOUT_MS / 1000
          )} 秒）`,
          `Saving the recorded flow did not finish within ${Math.round(
            RECORDING_FINISH_UI_TIMEOUT_MS / 1000
          )} seconds.`,
          `儲存錄製流程未完成（已等待 ${Math.round(
            RECORDING_FINISH_UI_TIMEOUT_MS / 1000
          )} 秒）`
        )
      )
      if (result.draftSaved && !result.saved) {
        completeRecordingDraftSave(
          tr(
            '保险库暂未写入，录制草稿已保存；重启后会自动恢复',
            'The vault write did not finish, but the recording draft is safely saved and will recover after restart.',
            '保險庫暫未寫入，錄製草稿已儲存；重新啟動後會自動恢復'
          )
        )
        return
      }
      if (!result.saved || !result.recipeId) {
        setRecordingError(
          tr(
            '没有捕捉到可回放步骤，请返回浏览器完成一次登录操作',
            'No replayable steps were captured. Return to the browser and complete a sign-in.',
            '沒有捕捉到可回放步驟，請返回瀏覽器完成一次登入操作'
          )
        )
        setRecordingSaveFailed(true)
        return
      }
      completeRecordingSave(
        result,
        name,
        tr(
          '录制流程已保存并启用',
          'Recorded flow saved and enabled.',
          '錄製流程已儲存並啟用'
        )
      )
    } catch (reason) {
      let rawMessage =
        reason instanceof Error
          ? reason.message
          : tr('保存录制流程失败', 'Could not save the recorded flow.', '儲存錄製流程失敗')
      const checkingStage = tr(
        '保存请求尚未返回，正在核对本地写入状态…',
        'The save request has not returned; checking the local write status...',
        '儲存請求尚未返回，正在核對本機寫入狀態…'
      )
      let retryBlocked = false
      recordingSaveStageRef.current = checkingStage
      setRecordingSaveStage(checkingStage)
      saveStatus = await readRecordingSaveStatus()
      const statusDeadline = Date.now() + 15_000
      while (
        (saveStatus === null || saveStatus.state === 'saving') &&
        Date.now() < statusDeadline
      ) {
        const detail = saveStatus?.stage
        const writingStage = detail
          ? tr(
              `后台进度：${detail}（请勿重复点击）`,
              `Backend stage: ${detail} (do not submit again)`,
              `後台進度：${detail}（請勿重複點擊）`
            )
          : tr(
              '等待后台响应，请勿重复点击…',
              'Waiting for the backend; do not submit again...',
              '等待後台回應，請勿重複點擊…'
            )
        recordingSaveStageRef.current = writingStage
        setRecordingSaveStage(writingStage)
        await new Promise<void>((resolve) => window.setTimeout(resolve, 750))
        saveStatus = await readRecordingSaveStatus()
      }
      if (saveStatus?.state === 'idle') {
        rawMessage = tr(
          '后台没有收到这次保存请求（可能已与界面断开）。请重启软件后确认流程是否已保存。',
          'The backend never received this save request. Restart the app and check whether the flow was saved.',
          '後台沒有收到這次儲存請求。請重新啟動軟體後確認流程是否已儲存。'
        )
      }
      if (
        saveStatus?.state === 'saved' &&
        saveStatus.result?.saved &&
        saveStatus.result.recipeId
      ) {
        completeRecordingSave(
          saveStatus.result,
          name,
          tr(
            '检测到流程已保存并启用',
            'The recorded flow was saved and enabled.',
            '偵測到流程已儲存並啟用'
          )
        )
        return
      }
      if (saveStatus?.state === 'draft_saved') {
        completeRecordingDraftSave(
          tr(
            '保险库暂未写入，录制草稿已保存；重启后会自动恢复',
            'The vault write did not finish, but the recording draft is safely saved and will recover after restart.',
            '保險庫暫未寫入，錄製草稿已儲存；重新啟動後會自動恢復'
          )
        )
        return
      }
      if (saveStatus?.state === 'failed' && saveStatus.error) {
        rawMessage = saveStatus.error
      } else if (saveStatus?.state === 'saving') {
        const pendingStage = tr(
          '保存仍在后台进行',
          'The save is still running in the background',
          '儲存仍在背景進行'
        )
        recordingSaveStageRef.current = pendingStage
        setRecordingSaveStage(pendingStage)
      }
      if (saveStatus?.state !== 'idle' && saveStatus?.state !== 'failed') {
        retryBlocked = true
        setRecordingRetryBlocked(true)
        if (recordingRetryTimerRef.current !== null) {
          window.clearTimeout(recordingRetryTimerRef.current)
        }
        recordingRetryTimerRef.current = window.setTimeout(() => {
          recordingRetryTimerRef.current = null
          setRecordingRetryBlocked(false)
        }, RECORDING_RETRY_COOLDOWN_MS)
      }
      const stage =
        recordingSaveStageRef.current ||
        tr('提交保存请求', 'Submitting the save request', '提交儲存請求')
      const seconds = Math.max(0, (Date.now() - startedAt) / 1000).toFixed(1)
      const stillSaving = saveStatus?.state === 'saving'
      const message = `${rawMessage} ${tr(
        '当前阶段',
        'Current stage',
        '目前階段'
      )}：${stage}；${tr('已等待', 'Waited', '已等待')} ${seconds} ${
        stillSaving
          ? tr(
              '秒。保存仍在后台进行，请勿重复点击；可关闭编辑页，稍后从顶部录制浮条或通知确认结果。',
              'seconds. The save is still running in the background. Do not submit again; close the editor and confirm later from the top recording bar or notification.',
              '秒。儲存仍在背景進行，請勿重複點擊；可關閉編輯頁，稍後從頂部錄製浮條或通知確認結果。'
            )
          : retryBlocked
            ? tr(
                '秒。请等待 30 秒后再试，或先关闭编辑页并从顶部录制浮条继续。',
                'seconds. Wait 30 seconds before retrying, or close the editor and continue from the top recording bar.',
                '秒。請等待 30 秒後再試，或先關閉編輯頁並從頂部錄製浮條繼續。'
              )
            : tr(
                '秒。当前没有正在进行的后台写入，可以重新提交，或先关闭编辑页并从顶部录制浮条继续。',
                'seconds. No background write is running now. You can submit again, or close the editor and continue from the top recording bar.',
                '秒。目前沒有正在進行的背景寫入，可以重新提交，或先關閉編輯頁並從頂部錄製浮條繼續。'
              )
      }`
      setRecordingSaveFailed(true)
      setRecordingError(message)
      notify('error', message)
      void window.autologin.app
        .reportUiFailure({
          context: tr('保存录制流程', 'Save recorded flow', '儲存錄製流程'),
          message,
          durationMs: Date.now() - startedAt
        })
        .catch(() => undefined)
    } finally {
      setRecordingAction(null)
    }
  }

  async function testManualStep(step: RecipeStep): Promise<void> {
    if (!account) {
      notify(
        'info',
        tr(
          '请先保存账号，再测试页面定位器',
          'Save the account before testing selectors.',
          '請先儲存帳號，再測試頁面定位器'
        )
      )
      return
    }
    const selector = manualStepSelector(step).trim()
    if (!selector) {
      notify(
        'info',
        tr('请先填写定位器', 'Enter a selector first.', '請先填寫定位器')
      )
      return
    }
    const field = selectorTestFieldForAction(step.type)
    setSelectorTesting(step.id)
    try {
      const result = await window.autologin.login.testSelector({
        accountId: account.id,
        field,
        selector,
        url: startUrl.trim() || undefined
      })
      setSelectorTests((current) => ({ ...current, [step.id]: result }))
      notify(result.found ? 'success' : 'error', result.message)
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : tr('定位器测试失败', 'Element test failed.', '定位器測試失敗')
      setSelectorTests((current) => ({
        ...current,
        [step.id]: { found: false, visible: false, count: 0, message }
      }))
      notify('error', message)
    } finally {
      setSelectorTesting(null)
    }
  }

  async function testRecipeStep(step: RecipeStep): Promise<void> {
    if (!account || !recipeDetails) return
    const selector = manualStepSelector(step).trim()
    if (!selector) {
      notify(
        'info',
        tr('请先填写定位器', 'Enter a selector first.', '請先填寫定位器')
      )
      return
    }
    setRecipeStepTesting(step.id)
    try {
      const result = await window.autologin.login.testSelector({
        accountId: account.id,
        field: selectorTestFieldForAction(step.type),
        selector,
        url: recipeDetails.recipe.startUrl || startUrl.trim() || undefined
      })
      setRecipeStepTests((current) => ({ ...current, [step.id]: result }))
      notify(result.found ? 'success' : 'error', result.message)
    } catch (reason) {
      const message =
        reason instanceof Error
          ? reason.message
          : tr('定位器测试失败', 'Element test failed.', '定位器測試失敗')
      setRecipeStepTests((current) => ({
        ...current,
        [step.id]: { found: false, visible: false, count: 0, message }
      }))
      notify('error', message)
    } finally {
      setRecipeStepTesting(null)
    }
  }

  const drawerRef = useRef<HTMLElement>(null)

  // 抽屉打开时把背后的界面设为 inert：Tab 不再走到列表上，读屏也只看得到这一层。
  // 抽屉本身 portal 到 body，所以 inert 加在 #root 上不会把自己也禁掉。
  useEffect(() => {
    const root = document.getElementById('root')
    if (!root) return
    root.setAttribute('inert', '')
    return () => root.removeAttribute('inert')
  }, [])

  useFocusTrap(drawerRef, {
    skipWhenFocusInside: true,
    onEscape: () => {
      // 内嵌弹层（Modal / 站点选择 / 图标菜单 / 复用浮层）自己处理 Esc，这里不抢先关抽屉。
      if (document.querySelector('.modal-layer')) return
      if (
        drawerRef.current?.querySelector(
          '.site-picker__menu, .reuse-pop, .account-drawer__icon-menu'
        )
      ) {
        return
      }
      // 说明气泡 portal 到 body，必须用 document 查：气泡打开时 Esc 只关气泡，不关抽屉。
      if (document.querySelector('.info-tip__bubble')) return
      requestDrawerClose()
    }
  })
  function relativeLastLogin(value: string): string {
    const then = new Date(value).getTime()
    if (!Number.isFinite(then)) return value
    const minutes = Math.floor((Date.now() - then) / 60000)
    if (minutes < 1) return tr('刚刚', 'just now', '剛剛')
    if (minutes < 60) return tr(`${minutes} 分钟前`, `${minutes} min ago`, `${minutes} 分鐘前`)
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return tr(`${hours} 小时前`, `${hours} h ago`, `${hours} 小時前`)
    const days = Math.floor(hours / 24)
    if (days < 30) return tr(`${days} 天前`, `${days} d ago`, `${days} 天前`)
    return new Date(then).toLocaleDateString()
  }

  const profileComplete = Boolean(
    username.trim() && (password.trim().length > 0 || Boolean(account?.id))
  )

  return (
    <>
      {createPortal(
        <div className="account-drawer-layer">
        <button
          type="button"
          className="account-drawer-backdrop"
          aria-hidden="true"
          tabIndex={-1}
          onClick={requestDrawerClose}
        />
        <section
          ref={drawerRef}
          className="account-editor-page account-drawer"
          role="dialog"
          aria-modal="true"
          aria-labelledby="account-drawer-title"
          tabIndex={-1}
        >
          <header className="details-header account-drawer__header">
            <div className="details-identity">
              <div className="account-drawer__icon" ref={iconMenuRef}>
                <button
                  type="button"
                  className="account-drawer__icon-trigger"
                  aria-label={tr('更换账号图标', 'Change account icon', '更換帳號圖示')}
                  title={tr('更换账号图标', 'Change account icon', '更換帳號圖示')}
                  aria-haspopup="menu"
                  aria-expanded={iconMenuOpen}
                  onClick={() => setIconMenuOpen((current) => !current)}
                >
                  <SiteMark
                    site={{
                      id: (account?.siteId ?? selectedSiteId) || 'new-site',
                      name: siteName || selectedSite?.name || account?.site.name || '?',
                      icon: siteIcon || undefined
                    }}
                  />
                  <span className="account-drawer__icon-badge" aria-hidden="true">
                    <ImagePlus size={11} />
                  </span>
                </button>
                <input
                  ref={iconFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml,image/x-icon,.ico"
                  className="site-icon-editor__file-input"
                  hidden
                  aria-label={tr('上传账号图标文件', 'Upload account icon file', '上傳帳號圖示檔案')}
                  onChange={(event) => void selectSiteIcon(event)}
                  disabled={iconBusy}
                />
                {iconMenuOpen && (
                  <div
                    className="account-drawer__icon-menu"
                    role="menu"
                    aria-label={tr('账号图标', 'Account icon', '帳號圖示')}
                  >
                    <span className="account-drawer__icon-menu-hint">
                      {tr(
                        '支持 PNG、JPG、WebP、GIF、SVG、ICO，最大 512 KB',
                        'PNG, JPG, WebP, GIF, SVG or ICO up to 512 KB',
                        '支援 PNG、JPG、WebP、GIF、SVG、ICO，最大 512 KB'
                      )}
                    </span>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setIconMenuOpen(false)
                        iconFileRef.current?.click()
                      }}
                      disabled={iconBusy}
                    >
                      <ImagePlus size={14} />
                      {tr('上传图标', 'Upload icon', '上傳圖示')}
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => void fetchWebsiteIcon()}
                      disabled={iconBusy}
                      aria-busy={iconBusy}
                    >
                      {iconBusy ? (
                        <LoadingSpinner size={14} />
                      ) : (
                        <Download size={14} />
                      )}
                      {iconBusy
                        ? tr('正在获取…', 'Downloading…', '正在取得…')
                        : tr('获取网站图标', 'Get site icon', '取得網站圖示')}
                    </button>
                    {siteIcon && (
                      <button
                        type="button"
                        role="menuitem"
                        className="is-danger"
                        onClick={() => {
                          setSiteIcon('')
                          setIconMenuOpen(false)
                        }}
                        disabled={iconBusy}
                      >
                        <Trash2 size={14} />
                        {tr('移除图标', 'Remove icon', '移除圖示')}
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div>
                <span className="eyebrow">
                  {isBookmark
                    ? mode === 'edit'
                      ? tr('书签详情', 'BOOKMARK DETAILS', '書籤詳情')
                      : tr('新的书签', 'NEW BOOKMARK', '新增書籤')
                    : mode === 'edit'
                      ? tr('站点详情', 'SITE DETAILS', '網站詳情')
                      : tr('新的登录账号', 'NEW CREDENTIAL', '新增登入帳號')}
                </span>
                <h2 id="account-drawer-title">
                  {mode === 'edit'
                    ? siteName || account?.site.name
                    : isBookmark
                      ? tr('添加书签', 'Add bookmark', '新增書籤')
                      : tr('添加登录账号', 'Add account', '新增登入帳號')}
                </h2>
                <span className="domain-label">
                  <Link2 size={13} />
                  {safeHostname(startUrl) ||
                    tr('地址未设置', 'Address not set', '位址未設定')}
                </span>
              </div>
            </div>
            <button
              className="icon-button icon-button--small"
              onClick={requestDrawerClose}
              aria-label={tr('关闭', 'Close', '關閉')}
            >
              <X size={17} />
            </button>
          </header>

          <div
            className="account-drawer__status"
            aria-label={tr('账号状态', 'Account status', '帳號狀態')}
          >
            <span
              className={
                'account-drawer__status-chip' + (profileComplete ? ' is-on' : '')
              }
            >
              {profileComplete ? (
                <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              ) : (
                <Circle size={11} strokeWidth={2.2} aria-hidden="true" />
              )}
              {profileComplete
                ? tr('资料完整', 'Profile complete', '資料完整')
                : tr('资料待补', 'Profile incomplete', '資料待補')}
            </span>
            <span
              className={
                'account-drawer__status-chip' + (otpCardStatus === 'enabled' ? ' is-on' : '')
              }
            >
              {otpCardStatus === 'enabled' ? (
                <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              ) : (
                <Circle size={11} strokeWidth={2.2} aria-hidden="true" />
              )}
              {otpCardStatus === 'enabled'
                ? tr('2FA 已启用', '2FA on', '2FA 已啟用')
                : tr('2FA 未启用', '2FA off', '2FA 未啟用')}
            </span>
            <span
              className={
                'account-drawer__status-chip' + (recipes.length > 0 ? ' is-on' : '')
              }
            >
              {recipes.length > 0 ? (
                <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              ) : (
                <Circle size={11} strokeWidth={2.2} aria-hidden="true" />
              )}
              {recipes.length > 0
                ? tr(
                    `已录制 ${recipes.length} 条流程`,
                    `Flows recorded: ${recipes.length}`,
                    `已錄製 ${recipes.length} 條流程`
                  )
                : tr('未录制流程', 'No flows yet', '尚未錄製流程')}
            </span>
            <span className="account-drawer__status-time">
              {account?.lastUsedAt
                ? tr('上次登录 ', 'Last sign-in ', '上次登入 ') +
                  relativeLastLogin(account.lastUsedAt)
                : tr('尚未登录过', 'Never signed in', '尚未登入過')}
            </span>
          </div>

          <form className="account-form account-drawer__form" onSubmit={submit}>
            <div className="account-drawer__body">
              <section
                className="account-form__section account-form__section--required"
                aria-label={tr('基本信息', 'Basic info', '基本資訊')}
              >
                <div className="account-form__section-head account-form__section-head--plain">
                  <span className="account-form__section-title">
                    {isBookmark
                      ? tr('书签信息', 'Bookmark', '書籤資訊')
                      : tr('账号信息', 'Account', '帳號資訊')}
                  </span>
                  <span className="account-form__section-meta">
                    {isBookmark
                      ? tr('2 项必填', '2 required', '2 項必填')
                      : tr('3 项必填', '3 required', '3 項必填')}
                  </span>
                </div>
                <div className="account-form__section-body">
                  <div className="account-form__grid">
                    {!account && (
                      <div className="account-editor-choice-row account-form__span-2">
                        <span className="account-editor-row-label">
                          {tr('站点来源', 'Site source', '站點來源')}
                        </span>
                        <div
                          className="segmented-control"
                          aria-label={tr('站点来源', 'Site source', '站點來源')}
                        >
                          <button
                            type="button"
                            className={siteMode === 'existing' ? 'is-active' : ''}
                            onClick={chooseExisting}
                            disabled={sites.length === 0}
                          >
                            {tr('已有站点', 'Existing site', '現有站點')}
                          </button>
                          <button
                            type="button"
                            className={siteMode === 'new' ? 'is-active' : ''}
                            onClick={chooseNew}
                          >
                            {tr('新站点', 'New site', '新站點')}
                          </button>
                        </div>
                      </div>
                    )}

                    {!account && siteMode === 'existing' && (
                      <div className="field account-form__span-2">
                        <span className="field__label">{tr('选择站点', 'Select site', '選擇站點')}</span>
                        <div className="site-picker" ref={sitePickerRef}>
                          <button
                            type="button"
                            ref={sitePickerTriggerRef}
                            className={`site-picker__trigger${sitePickerOpen ? ' is-open' : ''}`}
                            aria-label={tr('选择站点', 'Select site', '選擇站點')}
                            aria-haspopup="listbox"
                            aria-expanded={sitePickerOpen}
                            onClick={() => {
                              if (!sitePickerOpen) setSitePickerQuery('')
                              setSitePickerOpen((current) => !current)
                            }}
                          >
                            <Globe2 size={17} />
                            <span>
                              <strong>
                                {selectedSite?.name ??
                                  tr('请选择已有站点', 'Choose an existing site', '請選擇現有站點')}
                              </strong>
                              <small>
                                {selectedSite
                                  ? safeHostname(selectedSite.startUrl) ||
                                    tr('地址未设置', 'Address not set', '位址未設定')
                                  : tr('从本地站点中选择', 'Choose from saved sites', '從本機站點中選擇')}
                              </small>
                            </span>
                            <ChevronDown
                              size={16}
                              className={sitePickerOpen ? 'is-open' : ''}
                            />
                          </button>
                          {sitePickerOpen &&
                            sitePickerPosition &&
                            createPortal(
                              <div
                                ref={sitePickerMenuRef}
                                className="site-picker__menu"
                                role="listbox"
                                aria-label={tr('已有站点列表', 'Saved sites', '現有站點清單')}
                                style={{
                                  left: sitePickerPosition.left,
                                  top: sitePickerPosition.top,
                                  width: sitePickerPosition.width,
                                  maxHeight: sitePickerPosition.maxHeight
                                }}
                              >
                                <label className="site-picker__search">
                                  <Search size={14} />
                                  <input
                                    value={sitePickerQuery}
                                    onChange={(event) => setSitePickerQuery(event.target.value)}
                                    data-app-search
                                    data-app-search-priority={40}
                                    aria-keyshortcuts="Control+F"
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') event.preventDefault()
                                    }}
                                    placeholder={tr('搜索站点名称或地址', 'Search site name or URL', '搜尋站點名稱或網址')}
                                    aria-label={tr('搜索已有站点', 'Search saved sites', '搜尋現有站點')}
                                    autoFocus
                                  />
                                  {sitePickerQuery && (
                                    <button
                                      type="button"
                                      onClick={() => setSitePickerQuery('')}
                                      aria-label={tr('清空搜索', 'Clear search', '清除搜尋')}
                                    >
                                      <X size={13} />
                                    </button>
                                  )}
                                </label>
                                <div className="site-picker__results">
                                {filteredSiteOptions.map((site) => (
                                  <button
                                    type="button"
                                    role="option"
                                    key={site.id}
                                    aria-selected={site.id === selectedSiteId}
                                    className={site.id === selectedSiteId ? 'is-selected' : ''}
                                    onClick={() => handleSiteChange(site.id)}
                                  >
                                    <SiteMark site={site} />
                                    <span>
                                      <strong>{site.name}</strong>
                                      <small>
                                        {safeHostname(site.startUrl) ||
                                          tr('地址未设置', 'Address not set', '位址未設定')}
                                      </small>
                                    </span>
                                    {site.id === selectedSiteId && <Check size={14} />}
                                  </button>
                                ))}
                                {filteredSiteOptions.length === 0 && (
                                  <span className="site-picker__empty">
                                    {tr('没有匹配的站点', 'No matching sites', '沒有符合的站點')}
                                  </span>
                                )}
                                </div>
                              </div>,
                              document.body
                            )}
                        </div>
                      </div>
                    )}


                    <label className={`field${fieldErrors.siteName ? ' is-invalid' : ''}`}>
                      <span className="field__label">
                        {tr('站点名称', 'Site name', '站點名稱')}
                        <span className="field__required" aria-hidden="true">*</span>
                      </span>
                      <span className="input-shell">
                        <Globe2 size={17} />
                        <input
                          value={siteName}
                          onChange={(event) => {
                            setSiteName(event.target.value)
                            if (fieldErrors.siteName) {
                              setFieldErrors((current) => ({ ...current, siteName: undefined }))
                            }
                          }}
                          placeholder={tr('例如：工作台', 'e.g. Workspace', '例如：工作台')}
                          autoFocus={mode === 'edit' && !focusField}
                          aria-invalid={fieldErrors.siteName ? true : undefined}
                        />
                      </span>
                      {fieldErrors.siteName && (
                        <p className="field__error" role="alert">
                          {fieldErrors.siteName}
                        </p>
                      )}
                    </label>

                    <label className={`field${fieldErrors.startUrl ? ' is-invalid' : ''}`}>
                      <span className="field__label">
                        {tr('登录地址', 'Sign-in URL', '登入網址')}
                      </span>
                      <span className="input-shell">
                        <span className="protocol-mark">URL</span>
                        <input
                          ref={startUrlRef}
                          value={startUrl}
                          onChange={(event) => {
                            setStartUrl(event.target.value)
                            if (fieldErrors.startUrl) {
                              setFieldErrors((current) => ({ ...current, startUrl: undefined }))
                            }
                          }}
                          onBlur={deriveSiteName}
                          placeholder="https://example.com/login"
                          spellCheck={false}
                          aria-invalid={fieldErrors.startUrl ? true : undefined}
                        />
                      </span>
                      {fieldErrors.startUrl && (
                        <p className="field__error" role="alert">
                          {fieldErrors.startUrl}
                        </p>
                      )}
                    </label>

                    <div className="field">
                      <span className="field__label">{tr('站点分组', 'Site group', '站點分組')}</span>
                      <div className="site-picker group-picker" ref={groupPickerRef}>
                        <button
                          type="button"
                          ref={groupPickerTriggerRef}
                          className={`site-picker__trigger${groupPickerOpen ? ' is-open' : ''}`}
                          aria-label={tr('站点分组', 'Site group', '站點分組')}
                          aria-haspopup="listbox"
                          aria-expanded={groupPickerOpen}
                          onClick={() => {
                            if (!groupPickerOpen) setGroupPickerQuery('')
                            setGroupPickerOpen((current) => !current)
                          }}
                        >
                          <Layers3 size={17} />
                          <span>
                            <strong>{siteGroup || tr('未分组', 'Ungrouped', '未分組')}</strong>
                          </span>
                          <ChevronDown
                            size={16}
                            className={groupPickerOpen ? 'is-open' : ''}
                          />
                        </button>
                        {groupPickerOpen &&
                          groupPickerPosition &&
                          createPortal(
                            <div
                              ref={groupPickerMenuRef}
                              className="site-picker__menu group-picker__menu"
                              role="listbox"
                              aria-label={tr('站点分组列表', 'Site groups', '站點分組清單')}
                              style={{
                                left: groupPickerPosition.left,
                                top: groupPickerPosition.top,
                                width: groupPickerPosition.width,
                                maxHeight: groupPickerPosition.maxHeight
                              }}
                            >
                              <label className="site-picker__search">
                                <Search size={14} />
                                <input
                                  value={groupPickerQuery}
                                  onChange={(event) => setGroupPickerQuery(event.target.value)}
                                  data-app-search
                                  data-app-search-priority={40}
                                  aria-keyshortcuts="Control+F"
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') event.preventDefault()
                                  }}
                                  placeholder={tr('搜索分组', 'Search groups', '搜尋分組')}
                                  aria-label={tr('搜索站点分组', 'Search site groups', '搜尋站點分組')}
                                  autoFocus
                                />
                                {groupPickerQuery && (
                                  <button
                                    type="button"
                                    onClick={() => setGroupPickerQuery('')}
                                    aria-label={tr('清空搜索', 'Clear search', '清除搜尋')}
                                  >
                                    <X size={13} />
                                  </button>
                                )}
                              </label>
                              <div className="site-picker__results">
                              <button
                                type="button"
                                role="option"
                                aria-selected={siteGroup === ''}
                                className={siteGroup === '' ? 'is-selected' : ''}
                                onClick={() => {
                                  setSiteGroup('')
                                  setGroupPickerOpen(false)
                                }}
                              >
                                <Layers3 size={15} />
                                <span>
                                  <strong>{tr('未分组', 'Ungrouped', '未分組')}</strong>
                                  <small>{tr('不归入站点分组', 'No site group', '不歸入站點分組')}</small>
                                </span>
                                {siteGroup === '' && <Check size={14} />}
                              </button>
                              {filteredGroupOptions.map((group) => (
                                <button
                                  type="button"
                                  role="option"
                                  key={group.path}
                                  aria-selected={group.path === siteGroup}
                                  className={group.path === siteGroup ? 'is-selected' : ''}
                                  onClick={() => {
                                    setSiteGroup(group.path)
                                    setGroupPickerOpen(false)
                                  }}
                                >
                                  <Layers3 size={15} />
                                  <span>
                                    <strong>{group.path}</strong>
                                    <small>{tr('站点分组', 'Site group', '站點分組')}</small>
                                  </span>
                                  {group.path === siteGroup && <Check size={14} />}
                                </button>
                              ))}
                              {filteredGroupOptions.length === 0 && (
                                <span className="site-picker__empty">
                                  {tr('没有匹配的分组', 'No matching groups', '沒有符合的分組')}
                                </span>
                              )}
                              </div>
                            </div>,
                            document.body
                          )}
                      </div>
                    </div>

                    <label className="field">
                      <span className="field__label">
                        {tr('用户名', 'Username', '使用者名稱')}
                        {identityChoice && (
                          <span className="field__badge">{tr('只读', 'Read-only', '唯讀')}</span>
                        )}
                      </span>
                      <span className="input-shell">
                        <UserRound size={17} />
                        <input
                          ref={usernameRef}
                          value={identityChoice ? identityChoice.username : username}
                          onChange={(event) => setUsername(event.target.value)}
                          placeholder={tr('邮箱或账号', 'Email or username', '電子郵件或帳號')}
                          autoComplete="off"
                          readOnly={Boolean(identityChoice)}
                        />
                        {identityChoicesVisible && (
                          <button
                            ref={reuseTriggerRef}
                            type="button"
                            className={`input-action reuse-trigger${identityChoice ? ' is-active' : ''}`}
                            onClick={toggleReusePopover}
                            aria-label={tr('复用统一账号', 'Reuse a unified account', '重用統一帳號')}
                            title={tr('复用统一账号', 'Reuse a unified account', '重用統一帳號')}
                            aria-haspopup="dialog"
                            aria-expanded={reuseOpen}
                          >
                            <Layers3 size={15} />
                          </button>
                        )}
                        {account && (
                          <button
                            type="button"
                            className="input-action"
                            onClick={() => void copyUsername()}
                            aria-label={tr('复制用户名', 'Copy username', '複製使用者名稱')}
                          >
                            <Copy size={15} />
                          </button>
                        )}
                      </span>
                    </label>



                    <label className="field account-form__span-2">
                      <span className="field__label">
                        {tr('登录密码', 'Login password', '登入密碼')}
                        {identityChoice && (
                          <span className="field__badge">{tr('只读', 'Read-only', '唯讀')}</span>
                        )}
                      </span>
                      <span className="input-shell">
                        <KeyRound size={17} />
                        <input
                          ref={passwordRef}
                          className="account-password-input"
                          type={
                            revealedPassword || (password && showPassword)
                              ? 'text'
                              : 'password'
                          }
                          value={
                            identityChoice ? '••••••••••••' : password || revealedPassword
                          }
                          readOnly={Boolean(identityChoice)}
                          onChange={(event) => {
                            hideRevealedPassword()
                            passwordEditedRef.current = true
                            setPassword(event.target.value)
                          }}
                          placeholder={
                            identityChoice
                              ? tr(
                                  '保存时自动使用统一账号的密码',
                                  'The unified account password is applied on save',
                                  '儲存時自動使用統一帳號的密碼'
                                )
                              : mode === 'edit'
                                ? tr(
                                    '已保存密码，输入新密码以替换',
                                    'Password saved. Enter a new one to replace it.',
                                    '已儲存密碼，輸入新密碼以取代'
                                  )
                                : tr('输入登录密码', 'Enter login password', '輸入登入密碼')
                          }
                          autoComplete="new-password"
                        />
                        {!identityChoice && (
                          <PasswordGeneratorPopover
                            notify={notify}
                            onApply={(value) => {
                              hideRevealedPassword()
                              passwordEditedRef.current = true
                              setPassword(value)
                              setShowPassword(true)
                              notify(
                                'success',
                                tr('已填入新密码', 'Generated password applied', '已填入新密碼')
                              )
                            }}
                          />
                        )}
                        {account && (
                          <button
                            type="button"
                            className="input-action"
                            onClick={() => {
                              hideRevealedPassword()
                              setCredentialHistoryOpen(true)
                            }}
                            aria-label={tr(
                              '查看账号密码历史',
                              'View credential history',
                              '查看帳號密碼歷史'
                            )}
                            title={tr(
                              '查看账号密码历史',
                              'View credential history',
                              '查看帳號密碼歷史'
                            )}
                          >
                            <History size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="input-action"
                          onClick={() => {
                            if (password) {
                              setShowPassword((value) => !value)
                              return
                            }
                            void revealPassword()
                          }}
                          aria-label={
                            revealedPassword || (password && showPassword)
                              ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                              : tr('显示密码', 'Show password', '顯示密碼')
                          }
                          title={
                            revealedPassword || (password && showPassword)
                              ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                              : tr('显示密码', 'Show password', '顯示密碼')
                          }
                        >
                          {revealedPassword || (password && showPassword) ? (
                            <EyeOff size={17} />
                          ) : (
                            <Eye size={17} />
                          )}
                        </button>
                        {account && (
                          <button
                            type="button"
                            className="input-action"
                            onClick={() => void copyPassword()}
                            aria-label={tr('复制密码', 'Copy password', '複製密碼')}
                            title={tr('复制密码', 'Copy password', '複製密碼')}
                          >
                            <Copy size={16} />
                          </button>
                        )}
                      </span>
                    </label>

                    <div className="account-form__span-2 account-note-block">
                      <div className="account-note-block__head">
                        <label className="field__label" htmlFor="account-note-field">
                          {tr('备注', 'Notes', '備註')}
                        </label>
                        <button
                          type="button"
                          className={`account-note__toggle${notePreview ? ' is-active' : ''}`}
                          onClick={() => setNotePreview((value) => !value)}
                          aria-pressed={notePreview}
                        >
                          {notePreview
                            ? tr('继续编辑', 'Edit', '繼續編輯')
                            : tr('预览', 'Preview', '預覽')}
                        </button>
                      </div>
                      {notePreview ? (
                        <div className="account-note__preview markdown-content">
                          {note.trim() ? (
                            <Markdown content={note} />
                          ) : (
                            <p className="account-note__empty">
                              {tr('还没有备注内容', 'No notes yet', '還沒有備註內容')}
                            </p>
                          )}
                        </div>
                      ) : (
                        <textarea
                          id="account-note-field"
                          className="account-note-input"
                          aria-label={tr('备注', 'Notes', '備註')}
                          value={note}
                          onChange={(event) => setNote(event.target.value)}
                          maxLength={2000}
                          rows={3}
                          placeholder={tr(
                            '记录用途、恢复方式等，最多 2000 字，支持 Markdown',
                            'Usage hints, recovery notes, up to 2000 characters; Markdown supported',
                            '記錄用途、復原方式等，最多 2000 字，支援 Markdown'
                          )}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </section>

              {error && <p className="form-error">{error}</p>}

              <OtpCard
                collapsible={false}
                open={otpExpanded}
                onToggle={() => {
                  setOtpExpanded((value) => !value)
                  if (!account?.hasOtp || otpCleared) setOtpEditing(true)
                }}
                status={otpCardStatus}
                subtitle={otpCardSubtitle}
                config={otpConfig}
                configTouched={otpConfigTouched}
                live={otpCode}
                onCopyCode={() => void copyOtpCode()}
                secret={
                  accountOwnHasOtp
                    ? {
                        busy: otpSecretBusy,
                        copyBusy: otpCopyBusy,
                        shown: otpSecretShown,
                        value: otpSecretValue,
                        onToggle: () => void toggleOtpSecret(),
                        onCopy: () => void copyOtpSecret()
                      }
                    : undefined
                }
                qr={
                  (account?.id && accountHasOtp) || identityHasOtp
                    ? {
                        busy: otpQrBusy,
                        onShow: () => void showOtpQr()
                      }
                    : undefined
                }
                inheritedLabel={otpInherited && !otpCleared ? inheritedLabel : undefined}
                onEdit={() => {
                  closeOtpQr()
                  setOtpEditing(true)
                  setOtpSecret('')
                }}
                onDisable={() => {
                  closeOtpQr()
                  setConfirmOtpClear(true)
                }}
                infoTitle={tr(
                  '支持 {digits} 位、{period} 秒的 {algorithm} TOTP。密钥只保存在本机加密数据库中，不会上传。',
                  'Supports {digits}-digit, {period}-second {algorithm} TOTP. The secret stays in the local encrypted vault.',
                  '支援 {digits} 位、{period} 秒的 {algorithm} TOTP。密鑰只儲存在本機加密資料庫中，不會上傳。',
                  {
                    digits: otpConfig.digits,
                    period: otpConfig.period,
                    algorithm: otpConfig.algorithm.replace('SHA', 'SHA-')
                  }
                )}
                backup={{
                  canExport: Boolean(account?.hasOtp) && !otpCleared,
                  busy: otpBackupBusy,
                  mode: otpBackupAction,
                  onExport: () => void exportOtpBackup(),
                  onImport: (file) => void importOtpBackup(file),
                  message: otpBackupMessage
                }}
                editor={
                  otpEditing ? (
                    <OtpSecretEditor
                      value={{
                        secret: otpSecret,
                        issuer: otpIssuer,
                        config: otpConfig,
                        configTouched: otpConfigTouched
                      }}
                      onChange={(next) => {
                        setOtpSecret(next.secret)
                        setOtpIssuer(next.issuer)
                        setOtpConfig(next.config)
                        setOtpConfigTouched(next.configTouched)
                        if (next.secret.trim()) setOtpCleared(false)
                      }}
                      hasSaved={Boolean(account?.hasOtp) && !otpCleared}
                      cleared={otpCleared}
                      onClear={() => {
                        closeOtpQr()
                        setOtpSecret('')
                        setOtpCleared(true)
                        setOtpError('')
                      }}
                      onCancel={
                        otpCleared
                          ? () => setOtpCleared(false)
                          : account?.hasOtp
                            ? () => {
                                setOtpEditing(false)
                                setOtpSecret('')
                                setOtpError('')
                              }
                            : undefined
                      }
                      onNotify={notify}
                      error={otpError}
                    />
                  ) : undefined
                }
                className="account-otp-section"
                sectionProps={{
                  onDragOver: (event) => {
                    if (!event.dataTransfer.types.includes('Files')) return
                    // 落在编辑器内部就交给编辑器自己处理（它有多令牌选择器），这里只接管整张卡。
                    if (event.target instanceof Element && event.target.closest('.otp-panel')) return
                    event.preventDefault()
                    event.dataTransfer.dropEffect = 'copy'
                    event.currentTarget.classList.add('is-dragging')
                  },
                  onDragLeave: (event) => {
                    const next = event.relatedTarget
                    if (next instanceof Node && event.currentTarget.contains(next)) return
                    event.currentTarget.classList.remove('is-dragging')
                  },
                  onDrop: (event) => {
                    if (event.target instanceof Element && event.target.closest('.otp-panel')) return
                    event.preventDefault()
                    event.currentTarget.classList.remove('is-dragging')
                    const file = event.dataTransfer.files[0]
                    if (file) importOtpFile(file)
                  }
                }}
              />

              {!isBookmark && (
                <section
                  className="account-form__section account-form__section--automation is-open"
                  aria-labelledby="account-drawer-automation-title"
                >
                    <div className="account-form__section-head account-form__section-head--plain">
                      <span
                        id="account-drawer-automation-title"
                        className="account-form__section-title"
                      >
                        {tr('登录方式', 'Login method', '登入方式')}
                      </span>
                      <span className="account-form__section-meta">
                        {tr('4 项设置', '4 settings', '4 項設定')}
                      </span>
                    </div>
                    <div className="account-form__section-body drawer-setting-rows-body">
                      <div className="drawer-setting-grid">
                        <div className="drawer-setting-cell">
                          <span className="drawer-setting-cell__label">
                            {tr('识别方式', 'Detection', '辨識方式')}
                            <InfoTip>
                              {tr(
                                '自动识别优先，识别不了才回退',
                                'Auto detect first, fall back when unsure',
                                '自動辨識優先，辨識不了才回退'
                              )}
                            </InfoTip>
                          </span>
                          <ThemedSelect
                            value={loginStrategy}
                            options={[
                              { value: 'auto', label: tr('自动识别', 'Auto detect', '自動識別') },
                              { value: 'manual', label: tr('手动配置', 'Manual', '手動設定') }
                            ]}
                            onChange={(value) => setLoginStrategy(value as 'auto' | 'manual')}
                            ariaLabel={tr('识别方式', 'Detection', '辨識方式')}
                          />
                        </div>
                        <div className="drawer-setting-cell">
                          <span className="drawer-setting-cell__label">
                            {tr('打开位置', 'Open in', '開啟位置')}
                            <InfoTip>
                              {tr(
                                '内置浏览器能拿到登录结果',
                                'The built-in browser can read the result',
                                '內建瀏覽器能拿到登入結果'
                              )}
                            </InfoTip>
                          </span>
                          <ThemedSelect
                            value={loginBrowser}
                            options={[
                              { value: 'builtin', label: tr('内置浏览器', 'Built-in', '內建瀏覽器') },
                              { value: 'standalone', label: tr('独立浏览器', 'Standalone', '獨立瀏覽器') }
                            ]}
                            onChange={(value) => setLoginBrowser(value as 'builtin' | 'standalone')}
                            ariaLabel={tr('打开位置', 'Open in', '開啟位置')}
                          />
                        </div>
                        <div className="drawer-setting-cell">
                          <div className="drawer-setting-cell__row">
                            <span className="drawer-setting-cell__label">
                              {tr('纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式')}
                              <InfoTip>
                                {pureBrowserMode
                                  ? tr(
                                      '用带调试端口的 Chromium 打开，可注入脚本自动代填',
                                      'Opens a scriptable Chromium build, so autofill works',
                                      '用帶除錯埠的 Chromium 開啟，可注入指令碼自動代填'
                                    )
                                  : tr(
                                      '用系统默认浏览器普通打开：不注入脚本，也就没有自动代填',
                                      'Opens in your default browser with no injection — no autofill',
                                      '用系統預設瀏覽器一般開啟：不注入指令碼，也就沒有自動代填'
                                    )}
                              </InfoTip>
                            </span>
                            <label className="switch-row__hit">
                              <input
                                type="checkbox"
                                checked={pureBrowserMode}
                                onChange={(event) => setPureBrowserMode(event.target.checked)}
                              />
                              <span className="switch" />
                            </label>
                          </div>
                        </div>
                        <div className="drawer-setting-cell">
                          <div className="drawer-setting-cell__row">
                            <span className="drawer-setting-cell__label">
                              {tr('自动提交', 'Auto submit', '自動提交')}
                              <InfoTip>
                                {autoSubmit
                                  ? tr(
                                      '填好后自动登录；验证码优先本地识别，识别不了才暂停',
                                      'Signs in after filling; captchas are solved locally first',
                                      '填好後自動登入；驗證碼優先本地辨識，辨識不了才暫停'
                                    )
                                  : tr(
                                      '只自动填写，不替你提交；验证码识别后也会先填好',
                                      'Fills only; never submits. Captchas are filled but left to you',
                                      '只自動填寫，不替你提交；驗證碼辨識後也會先填好'
                                    )}
                              </InfoTip>
                            </span>
                            <label className="switch-row__hit">
                              <input
                                type="checkbox"
                                checked={autoSubmit}
                                onChange={(event) => setAutoSubmit(event.target.checked)}
                              />
                              <span className="switch" />
                            </label>
                          </div>
                        </div>
                      </div>

                      {account && loginStrategy === 'auto' && (
                      <section
                        className={`drawer-recipes${recordingThisAccount ? ' is-recording' : ''}`}
                        aria-label={tr('录制流程', 'Recorded flows', '錄製流程')}
                      >
                        <header className="drawer-recipes__header">
                          <div>
                            {recordingThisAccount && (
                              <span
                                className={`drawer-recording-dot${loginState?.recordingPaused ? ' is-paused' : ''}`}
                                aria-hidden="true"
                              />
                            )}
                            <strong>{tr('录制流程', 'Recorded flows', '錄製流程')}</strong>
                            <small className="drawer-recipes__count">
                              {recordingThisAccount
                                ? `${recordingStepCount} ${tr('步', 'steps', '步')} · ${recordingElapsed}`
                                : `${recipes.length} / 3`}
                            </small>
                            {!recordingThisAccount && (
                              <small className="drawer-recipes__state">
                                {recipes.length === 0
                                  ? tr('尚未录制', 'None yet', '尚未錄製')
                                  : tr('已保存', 'saved', '已儲存')}
                              </small>
                            )}
                          </div>
                          {!recordingThisAccount && onRecord && (
                            <button
                              type="button"
                              className={`drawer-recipes__new${
                                recordingStartBusy ? ' is-loading' : ''
                              }`}
                              onClick={() => void startRecording()}
                              disabled={recipes.length >= 3 || recordingStartBusy}
                              aria-busy={recordingStartBusy}
                            >
                              {recordingStartBusy ? (
                                <LoadingSpinner size={13} />
                              ) : (
                                <Plus size={13} />
                              )}
                              {recordingStartBusy
                                ? tr('正在开始…', 'Starting…', '正在開始…')
                                : tr('录制新流程', 'Record new flow', '錄製新流程')}
                            </button>
                          )}
                        </header>

                        {recordingThisAccount ? (
                          <div className="drawer-recording">
                            <p className="drawer-recording__hint">
                              {loginState?.recordingPaused
                                ? tr(
                                    '录制已暂停。点击“继续录制”后，新的页面操作才会被记录。',
                                    'Recording is paused. Resume before performing more page actions.',
                                    '錄製已暫停。點擊「繼續錄製」後，新的頁面操作才會被記錄。'
                                  )
                                : tr(
                                    '浏览器已在前台。建议依次录入：用户名 → 密码 → 提交按钮。',
                                    'The browser is in the foreground. Capture username, password, then submit.',
                                    '瀏覽器已在前景。建議依次錄入：使用者名稱 → 密碼 → 提交按鈕。'
                                  )}
                            </p>
                            {recordingLong && (
                              <p className="drawer-recording__status is-warning">
                                {tr(
                                  '录制已超过 5 分钟，是否仍在录制？如已完成，请点击“完成录制”。',
                                  'Recording has run for more than 5 minutes. Select "Finish recording" when ready.',
                                  '錄製已超過 5 分鐘，是否仍在錄製？如已完成，請點擊「完成錄製」。'
                                )}
                              </p>
                            )}
                            {loginState?.currentUrl.startsWith('http://') && (
                              <p className="drawer-recording__status">
                                {tr(
                                  '当前页面使用 HTTP，浏览器可能阻止自动填充；可使用下方复制账号/密码后手动粘贴。',
                                  'This page uses HTTP, so autofill may be blocked. Copy credentials below and paste manually.',
                                  '目前頁面使用 HTTP，瀏覽器可能阻止自動填寫；可使用下方複製帳號/密碼後手動貼上。'
                                )}
                              </p>
                            )}
                            {!loginState?.originTrusted && loginState?.currentOrigin && (
                              <div className="drawer-recording__status is-warning">
                                <span>
                                  {tr(
                                    `当前域名 ${loginState.currentOrigin} 尚未信任`,
                                    `This origin is not trusted yet: ${loginState.currentOrigin}`,
                                    `目前網域 ${loginState.currentOrigin} 尚未信任`
                                  )}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => void trustCurrentOrigin()}
                                  disabled={recordingAction !== null}
                                >
                                  {recordingAction === 'trust' && (
                                    <LoadingSpinner size={12} />
                                  )}
                                  {tr('信任当前域名', 'Trust origin', '信任目前網域')}
                                </button>
                              </div>
                            )}
                            {recordingSteps.length === 0 ? (
                              <div className="drawer-recording__empty">
                                <span className="drawer-recording-dot" aria-hidden="true" />
                                <span>
                                  {tr(
                                    '等待第一步操作，捕捉后会自动出现在这里',
                                    'Waiting for the first action; captured steps appear here.',
                                    '等待第一步操作，捕捉後會自動出現在這裡'
                                  )}
                                </span>
                              </div>
                            ) : (
                              <ol className="drawer-recording__steps">
                                {recordingSteps.map((step, index) => (
                                  <li key={step.id}>
                                    <span className="drawer-recording__index">
                                      {String(index + 1).padStart(2, '0')}
                                    </span>
                                    <strong>{recordingStepLabel(step, tr)}</strong>
                                    <span className="drawer-recording__target">
                                      {step.selectorLabel ??
                                        (step.type === 'acceptCertWarning'
                                          ? tr('浏览器证书提醒页', 'Browser certificate page', '瀏覽器憑證提醒頁')
                                          : '')}
                                    </span>
                                  </li>
                                ))}
                              </ol>
                            )}
                            {recordingSteps.some((step) => step.type === 'acceptCertWarning') && (
                              <p className="drawer-recording__warning">
                                {tr(
                                  '此流程包含“跳过证书校验”，保存后会在流程列表显式标注。',
                                  'This flow includes a certificate bypass and will be labeled after saving.',
                                  '此流程包含「略過憑證驗證」，儲存後會在流程清單明確標註。'
                                )}
                              </p>
                            )}
                            <div className="drawer-recording__actions">
                              <div className="drawer-recording__actions-main">
                              <button
                                type="button"
                                className={`drawer-recording-action${
                                  recordingAction === 'pause' || recordingAction === 'resume'
                                    ? ' is-loading'
                                    : ''
                                }`}
                                onClick={() => void toggleRecordingPause()}
                                disabled={recordingAction !== null}
                                aria-busy={
                                  recordingAction === 'pause' || recordingAction === 'resume'
                                }
                                title={
                                  loginState?.recordingPaused
                                    ? tr('继续录制', 'Resume recording', '繼續錄製')
                                    : tr('暂停录制', 'Pause recording', '暫停錄製')
                                }
                              >
                                {recordingAction === 'pause' || recordingAction === 'resume' ? (
                                  <LoadingSpinner size={13} />
                                ) : loginState?.recordingPaused ? (
                                  <Play size={13} />
                                ) : (
                                  <Pause size={13} />
                                )}
                                <span className="drawer-recording-action__label">
                                  {recordingAction === 'pause' || recordingAction === 'resume'
                                    ? tr('处理中…', 'Working…', '處理中…')
                                    : loginState?.recordingPaused
                                      ? tr('继续录制', 'Resume', '繼續錄製')
                                      : tr('暂停', 'Pause', '暫停')}
                                </span>
                              </button>
                              <button
                                type="button"
                                className="drawer-recording-action"
                                onClick={() => void copyRecordingCredential('username')}
                                disabled={recordingAction !== null}
                                title={tr('复制账号', 'Copy username', '複製帳號')}
                              >
                                {recordingAction === 'username' ? (
                                  <LoadingSpinner size={13} />
                                ) : (
                                  <UserRound size={13} />
                                )}
                                <span className="drawer-recording-action__label">{tr('复制账号', 'Copy username', '複製帳號')}</span>
                              </button>
                              <button
                                type="button"
                                className="drawer-recording-action"
                                onClick={() => void copyRecordingCredential('password')}
                                disabled={recordingAction !== null}
                                title={tr('复制密码', 'Copy password', '複製密碼')}
                              >
                                {recordingAction === 'password' ? (
                                  <LoadingSpinner size={13} />
                                ) : (
                                  <KeyRound size={13} />
                                )}
                                <span className="drawer-recording-action__label">{tr('复制密码', 'Copy password', '複製密碼')}</span>
                              </button>
                              <button
                                type="button"
                                className="drawer-recording-action"
                                onClick={() => void undoRecordingStep()}
                                disabled={recordingAction !== null || recordingStepCount === 0}
                                title={tr('撤销上一步', 'Undo last step', '撤銷上一步')}
                              >
                                {recordingAction === 'undo' ? (
                                  <LoadingSpinner size={13} />
                                ) : (
                                  <Undo2 size={13} />
                                )}
                                <span className="drawer-recording-action__label">{tr('撤销上一步', 'Undo', '撤銷上一步')}</span>
                              </button>
                              </div>
                              <div className="drawer-recording__actions-end">
                              <button
                                type="button"
                                className="drawer-recording-action drawer-recording-action--cancel"
                                onClick={() => void cancelRecordingNow()}
                                disabled={recordingAction !== null}
                              >
                                {recordingAction === 'cancel' ? (
                                  <LoadingSpinner size={13} />
                                ) : (
                                  <X size={13} />
                                )}
                                <span className="drawer-recording-action__label">{tr('取消录制', 'Cancel recording', '取消錄製')}</span>
                              </button>
                              <button
                                type="button"
                                className="drawer-recording-action drawer-recording-action--finish"
                                onClick={openRecordingSummary}
                                disabled={recordingAction !== null}
                                title={tr('完成录制并预览步骤', 'Finish recording', '完成錄製')}
                              >
                                <Square size={11} aria-hidden="true" />
                                <span className="drawer-recording-action__label">{tr('完成录制', 'Finish recording', '完成錄製')}</span>
                              </button>
                              </div>
                            </div>
                          </div>
                        ) : recipes.length === 0 ? (
                          account.site.recipe ? (
                            <p className="drawer-recipes__empty">
                              {tr(
                                '检测到旧版录制流程，将在下次登录时迁移到此账号。',
                                'A legacy recorded flow will migrate to this account on the next sign-in.',
                                '偵測到舊版錄製流程，將在下次登入時遷移到此帳號。'
                              )}
                            </p>
                          ) : null
                        ) : (
                          <div className="drawer-recipes__list">
                            {recipes.map((recipe) => {
                              const active = recipe.id === activeRecipeId
                              return (
                                <div
                                  className={`drawer-recipe-row${active ? ' is-active' : ''}`}
                                  key={recipe.id}
                                >
                                  <span className="drawer-recipe-row__state" aria-hidden="true">
                                    {active ? <Check size={12} /> : <ListChecks size={13} />}
                                  </span>
                                  <span className="drawer-recipe-row__identity">
                                    <strong>
                                      {recipe.name}
                                      {recipe.recipe.steps.some(
                                        (step) => step.type === 'acceptCertWarning'
                                      ) && (
                                        <em className="drawer-recipe-row__badge">
                                          {tr('含跳过证书校验', 'Certificate bypass', '含略過憑證驗證')}
                                        </em>
                                      )}
                                    </strong>
                                    <small>
                                      {recipe.recipe.steps.length} {tr('个步骤', 'steps', '個步驟')}
                                      {active ? ` · ${tr('当前流程', 'Active', '目前流程')}` : ''}
                                    </small>
                                  </span>
                                  <span className="drawer-recipe-row__actions">
                                    <button
                                      type="button"
                                      className="text-button"
                                      onClick={() => openRecipeDetails(recipe)}
                                    >
                                      {tr('编辑', 'Edit', '編輯')}
                                    </button>
                                    {!active && (
                                      <button
                                        type="button"
                                        className="text-button"
                                        onClick={() => void activateRecipe(recipe.id)}
                                        disabled={recipeBusy}
                                      >
                                        {tr('启用', 'Enable', '啟用')}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="icon-button icon-button--small"
                                      onClick={() => setConfirmRecipeDelete(recipe)}
                                      aria-label={tr('删除录制流程', 'Delete recorded flow', '刪除錄製流程')}
                                    >
                                      <Trash2 size={13} />
                                    </button>
                                  </span>
                                </div>
                              )
                            })}
                          </div>
                        )}
                      </section>
                      )}

                      {loginStrategy === 'manual' && (
                        <section
                          className="drawer-recipes manual-selector-panel"
                          aria-label={tr('手动登录配置', 'Manual login configuration', '手動登入設定')}
                        >
                          <header className="drawer-recipes__header">
                            <div>
                              <strong>{tr('元素定位器', 'Element selectors', '元素定位器')}</strong>
                              <small>
                                {tr(
                                  '仅保存定位规则，不保存输入内容',
                                  'Only selectors are stored',
                                  '僅儲存定位規則，不儲存輸入內容'
                                )}
                              </small>
                            </div>
                          </header>
                          <ManualStepEditor
                            steps={manualSteps}
                            onChange={(nextSteps, invalidatedStepId) => {
                              setManualSteps(nextSteps)
                              if (!invalidatedStepId) return
                              setSelectorTests((current) => {
                                if (!current[invalidatedStepId]) return current
                                const next = { ...current }
                                delete next[invalidatedStepId]
                                return next
                              })
                            }}
                            selectorTests={selectorTests}
                            selectorTesting={selectorTesting}
                            onTest={(step) => void testManualStep(step)}
                          />
                        </section>
                      )}
                    </div>
                </section>
              )}
            </div>

            <div className="account-drawer__footer">
              {hasUnsavedChanges && (
                <span className="account-drawer__dirty">
                  <span className="account-drawer__dirty-dot" aria-hidden="true" />
                  {tr('有未保存的修改', 'Unsaved changes', '有未儲存的修改')}
                </span>
              )}
              <div className="account-drawer__actions">
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={requestDrawerClose}
                >
                  {tr('取消', 'Cancel', '取消')}
                </button>
                <button
                  type="submit"
                  className={`button button--primary${busy ? ' is-loading' : ''}`}
                  disabled={busy || recordingThisAccount}
                  aria-busy={busy}
                >
                  {busy && <LoadingSpinner size={14} />}
                  {busy
                    ? tr('正在保存…', 'Saving…', '正在儲存…')
                    : mode === 'edit'
                      ? tr('保存修改', 'Save changes', '儲存變更')
                      : isBookmark
                        ? tr('添加书签', 'Add bookmark', '新增書籤')
                        : tr('添加账号', 'Add account', '新增帳號')}
                </button>
              </div>
            </div>
          </form>
        </section>
      </div>,
        document.body
      )}


      {identityChoicesVisible &&
        reuseOpen &&
        reuseAnchor &&
        createPortal(
          <div
            ref={reusePopRef}
            className="reuse-pop"
            role="dialog"
            aria-label={tr('复用统一账号', 'Reuse a unified account', '重用統一帳號')}
            data-placement={reuseAnchor.placement}
            style={{
              left: reuseAnchor.left,
              top: reuseAnchor.top,
              width: reuseAnchor.width
            }}
          >
            <div
              className="reuse-pop__head"
              title={tr(
                '密码由统一账号提供，不能手改',
                'The unified account supplies the password',
                '密碼由統一帳號提供，不能手改'
              )}
            >
              <Layers3 size={14} />
              <strong>{tr('复用统一账号', 'Reuse a unified account', '重用統一帳號')}</strong>
            </div>
            {identityChoice && !reusePicking ? (
              <div className="reuse-panel__current">
                <span
                  className="reuse-panel__mark"
                  aria-hidden="true"
                  style={{ '--identity-tint': PLATFORM_TINT[identityChoice.platform] } as React.CSSProperties}
                >
                  <PlatformMark platform={identityChoice.platform} label={identityChoice.platformName} />
                </span>
                <span
                  className="reuse-panel__name"
                  title={`${identityChoice.username} · ${identityChoice.platformName}`}
                >
                  <strong>{identityChoice.username}</strong>
                  <em>{identityChoice.platformName}</em>
                </span>
                <button
                  type="button"
                  className="reuse-panel__icon"
                  onClick={() => setReusePicking(true)}
                  title={tr('更换统一账号', 'Change unified account', '更換統一帳號')}
                  aria-label={tr('更换统一账号', 'Change unified account', '更換統一帳號')}
                >
                  <RefreshCw size={14} />
                </button>
                <button
                  type="button"
                  className="reuse-panel__icon"
                  onClick={releaseIdentity}
                  title={tr('解除引用', 'Unlink', '解除引用')}
                  aria-label={tr('解除引用', 'Unlink', '解除引用')}
                >
                  <X size={14} />
                </button>
              </div>
            ) : (
              <>
                <span className="input-shell reuse-panel__search">
                  <Search size={15} />
                  <input
                    value={credentialQuery}
                    onChange={(event) => setCredentialQuery(event.target.value)}
                    placeholder={tr(
                      '搜索平台或用户名',
                      'Search platform or username',
                      '搜尋平台或使用者名稱'
                    )}
                    autoComplete="off"
                  />
                </span>
                {identityOptions.length > 0 ? (
                  <div className="reuse-panel__chips">
                    {identityOptions.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        className={`reuse-chip${entry.id === account?.identityId ? ' is-active' : ''}`}
                        onClick={() => selectIdentity(entry)}
                        disabled={!entry.enabled}
                        aria-pressed={entry.id === account?.identityId}
                        title={`${entry.username} · ${entry.platformName}`}
                      >
                        <span
                          className="reuse-panel__mark"
                          aria-hidden="true"
                          style={{ '--identity-tint': PLATFORM_TINT[entry.platform] } as React.CSSProperties}
                        >
                          <PlatformMark platform={entry.platform} label={entry.platformName} />
                        </span>
                        <span className="reuse-chip__label">{entry.username}</span>
                        <span className="reuse-chip__platform">{entry.platformName}</span>
                      </button>
                    ))}
                  </div>
                ) : (
                  <p className="reuse-panel__empty">
                    {identities.length === 0
                      ? tr(
                          '还没有统一账号，可在 设置 → 账号管理 中新建或把普通账号转成统一账号',
                          'No unified accounts yet — create one, or convert a regular account, in Settings → Accounts',
                          '還沒有統一帳號，可在 設定 → 帳號管理 中新建或把普通帳號轉成統一帳號'
                        )
                      : tr('没有匹配的统一账号', 'No matching unified account', '沒有符合的統一帳號')}
                  </p>
                )}
              </>
            )}
          </div>,
          document.body
        )}

      {credentialHistoryOpen && account && (
        <CredentialHistoryDialog
          accountId={account.id}
          onClose={() => setCredentialHistoryOpen(false)}
          onRestored={(saved) => void applyRestoredCredentials(saved)}
          notify={notify}
        />
      )}

      {otpQrTarget && <OtpQrDialog target={otpQrTarget} onClose={closeOtpQr} />}

      {confirmOtpClear && (
        <ConfirmDialog
          title={tr('关闭两步验证？', 'Turn off two-factor authentication?', '關閉兩步驗證？')}
          description={tr(
            '关闭后账号仍会保留，但下次登录需要到站点侧重新绑定验证器。',
            'The account stays. You will need to re-bind an authenticator on the site to use codes again.',
            '關閉後帳號仍會保留，但下次登入需要到站點側重新綁定驗證器。'
          )}
          confirmLabel={tr('关闭两步验证', 'Turn off 2FA', '關閉兩步驗證')}
          danger
          icon={<ShieldOff size={18} strokeWidth={2.2} />}
          onConfirm={() => {
            setOtpSecret('')
            setOtpCode(null)
            setOtpCleared(true)
            setOtpEditing(false)
            setOtpExpanded(false)
            setConfirmOtpClear(false)
          }}
          onClose={() => setConfirmOtpClear(false)}
        />
      )}
      {confirmRecipeDelete && (
        <ConfirmDialog
          title={tr('删除这个录制流程？', 'Delete this recorded flow?', '刪除這個錄製流程？')}
          description={tr(
            `“${confirmRecipeDelete.name}”会被永久删除，账号密码和网站会话不会受到影响。`,
            `“${confirmRecipeDelete.name}” will be permanently deleted. Credentials and website sessions are unaffected.`,
            `「${confirmRecipeDelete.name}」會被永久刪除，帳號密碼和網站工作階段不會受到影響。`
          )}
          confirmLabel={tr('删除流程', 'Delete flow', '刪除流程')}
          danger
          icon={<Trash2 size={18} strokeWidth={2.2} />}
          busy={recipeBusy}
          onConfirm={() => void removeRecipe()}
          onClose={() => setConfirmRecipeDelete(null)}
        />
      )}
      {recipeDetails && (
        <Modal
          title={recipeDetails.name}
          eyebrow={tr('录制流程详情', 'RECORDED FLOW', '錄製流程詳情')}
          onClose={closeRecipeDetails}
          width="960px"
          className="recipe-details-modal rec-details-modal"
        >
          <RecorderFlowEditor
            steps={recipeDetails.recipe.steps}
            onChange={applyRecipeSteps}
            selectorTests={recipeStepTests}
            selectorTesting={recipeStepTesting}
            onTest={(step) => void testRecipeStep(step)}
            disabled={recipeBusy}
            busy={recipeBusy}
            recordedAt={recipeDetails.recipe.createdAt}
            trialReport={trialReport}
            trialRunning={trialRunning}
            onTrialRun={(options) => void runRecipeTrial(options)}
            onTrialContinue={() => void continueRecipeTrial()}
            onTrialClose={() => setTrialReport(null)}
            onRegenerate={() => setRegenerateRecipe(recipeDetails)}
            footerText={
              recipeBusy
                ? tr('正在保存…', 'Saving…', '正在儲存…')
                : tr(
                    '修改会自动保存 · 拖拽可调整顺序 · 试跑按当前步骤回放',
                    'Auto-saved · Drag to reorder · Test runs replay the current steps',
                    '修改會自動儲存 · 拖曳可調整順序 · 試跑會依目前步驟回放'
                  )
            }
          />
          <div className="modal-actions recipe-details-actions">
            <small className="recipe-details-actions__hint">
              {recipeDetails.id === activeRecipeId
                ? tr(
                    '这条流程已是当前启用的流程。',
                    'This is the active recorded flow.',
                    '這條流程已是目前啟用的流程。'
                  )
                : tr(
                    '启用后，批量登录会按这条流程回放。',
                    'Once enabled, batch sign-in replays this flow.',
                    '啟用後，批次登入會依這條流程回放。'
                  )}
            </small>
            <button
              type="button"
              className={`button button--primary${recipeBusy ? ' is-loading' : ''}`}
              onClick={() => void saveAndEnableRecipe()}
              disabled={
                recipeBusy ||
                recipeDetails.id === activeRecipeId ||
                recipeDetails.recipe.steps.length === 0
              }
              aria-busy={recipeBusy}
            >
              {recipeBusy ? <LoadingSpinner size={14} /> : <Check size={14} />}
              {recipeBusy
                ? tr('正在保存…', 'Saving…', '正在儲存…')
                : recipeDetails.id === activeRecipeId
                  ? tr('当前已启用', 'Active', '目前啟用')
                  : tr('保存并启用', 'Save and enable', '儲存並啟用')}
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={closeRecipeDetails}
            >
              {tr('关闭', 'Close', '關閉')}
            </button>
          </div>
        </Modal>
      )}

      {discardConfirmOpen && (
        <Modal
          title={tr(
            '放弃未保存的修改？',
            'Discard unsaved changes?',
            '放棄未儲存的變更？'
          )}
          width="460px"
          className="confirm-dialog"
          onClose={() => setDiscardConfirmOpen(false)}
        >
          <p className="modal-description">
            {tr(
              '关闭后，本次填写但尚未保存的站点、账号或登录配置会丢失。',
              'Anything you changed here but have not saved will be lost when you close the editor.',
              '關閉後，本次填寫但尚未儲存的站點、帳號或登入設定會遺失。'
            )}
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="button button--primary"
              onClick={() => setDiscardConfirmOpen(false)}
              data-autofocus
            >
              {tr('继续编辑', 'Keep editing', '繼續編輯')}
            </button>
            <button
              type="button"
              className="button button--danger-ghost"
              onClick={closeDrawerNow}
            >
              {tr('放弃修改', 'Discard changes', '放棄修改')}
            </button>
          </div>
        </Modal>
      )}

      {regenerateRecipe && (
        <Modal
          title={tr('重新生成录制流程？', 'Regenerate the recorded flow?', '重新產生錄製流程？')}
          eyebrow={tr('重新录制', 'RECORD AGAIN', '重新錄製')}
          onClose={() => setRegenerateRecipe(null)}
          width="520px"
          className="confirm-dialog"
        >
          <p className="modal-note">
            {tr(
              `录制的步骤将替换「${regenerateRecipe.name}」现有的步骤，流程名称和编号保持不变。`,
              `The new steps will replace the current steps of "${regenerateRecipe.name}"; its name and id stay the same.`,
              `錄製的步驟將替換「${regenerateRecipe.name}」現有的步驟，流程名稱與編號保持不變。`
            )}
          </p>
          <p className="modal-note">
            {tr(
              '录制开始后，浏览器会切换到前台；请按提示完成一次登录，再回到软件结束录制。',
              'Recording opens the browser in the foreground. Complete one sign-in, then return to finish recording.',
              '錄製開始後，瀏覽器會切換到前景；請依提示完成一次登入，再回到軟體結束錄製。'
            )}
          </p>
          <div className="modal-actions">
            <button
              type="button"
              className="button button--ghost"
              onClick={() => setRegenerateRecipe(null)}
            >
              {tr('取消', 'Cancel', '取消')}
            </button>
            <button
              type="button"
              className={`button button--primary${
                recordingStartBusy ? ' is-loading' : ''
              }`}
              onClick={() => {
                const target = regenerateRecipe
                if (!target || recordingStartBusy) return
                void startRecording(target.id).then((started) => {
                  if (started) setRegenerateRecipe(null)
                })
              }}
              disabled={recordingStartBusy}
              aria-busy={recordingStartBusy}
            >
              {recordingStartBusy && <LoadingSpinner size={14} />}
              {recordingStartBusy
                ? tr('正在开始…', 'Starting…', '正在開始…')
                : tr('开始重新录制', 'Start recording again', '開始重新錄製')}
            </button>
          </div>
        </Modal>
      )}

      {recordingFinishOpen && recordingThisAccount && (
        <Modal
          title={tr('保存录制流程', 'Save recorded flow', '儲存錄製流程')}
          eyebrow={tr('录制流程', 'RECORDING SUMMARY', '錄製流程')}
          width="560px"
          className="recording-summary-dialog"
          onClose={() => {
            setRecordingFinishOpen(false)
            setRecordingError('')
          }}
        >
          <div className="recording-summary">
            <div className="recording-summary__meta">
              <span>
                {recordingStepCount} {tr('个步骤', 'steps', '個步驟')}
              </span>
              <span>{recordingElapsed}</span>
              <span className="recording-summary__safe-status">
                <Check size={11} />
                {tr(
                  '草稿已实时保存到磁盘',
                  'Draft saved to disk in real time',
                  '草稿已即時儲存到磁碟'
                )}
              </span>
            </div>
            {recordingSteps.length === 0 ? (
              <p className="recording-summary__empty">
                {tr(
                  '还没有捕捉到可回放步骤。返回浏览器完成一次登录后再结束录制。',
                  'No replayable steps were captured. Complete a sign-in in the browser first.',
                  '還沒有捕捉到可回放步驟。返回瀏覽器完成一次登入後再結束錄製。'
                )}
              </p>
            ) : (
              <ol className="recording-summary__steps">
                {recordingSteps.map((step, index) => (
                  <li key={step.id}>
                    <span>{String(index + 1).padStart(2, '0')}</span>
                    <strong>{recordingStepLabel(step, tr)}</strong>
                    <small>
                      {step.selectorLabel ??
                        (step.type === 'acceptCertWarning'
                          ? tr('浏览器证书提醒页', 'Browser certificate page', '瀏覽器憑證提醒頁')
                          : tr('页面操作', 'Page action', '頁面操作'))}
                    </small>
                  </li>
                ))}
              </ol>
            )}
            <label className="field recording-summary__name">
              <span className="field__label">
                {tr('流程名称', 'Flow name', '流程名稱')}
              </span>
              <span className="input-shell">
                <ListChecks size={15} />
                <input
                  value={recordingName}
                  onChange={(event) => {
                    setRecordingName(event.target.value)
                    setRecordingError('')
                  }}
                  maxLength={60}
                  autoFocus
                  placeholder={tr('例如：生产环境登录', 'For example: Production sign-in', '例如：生產環境登入')}
                />
              </span>
            </label>
            <p className="recording-summary__privacy">
              {replaceRecipeId
                ? tr(
                    `保存后会替换「${
                      recipes.find((entry) => entry.id === replaceRecipeId)?.name ?? '原流程'
                    }」的原步骤；流程名称仍用上面的输入。`,
                    'Saving replaces the steps of the original flow; the name above is kept.',
                    '儲存後會替換原流程的步驟；流程名稱仍用上面的輸入。'
                  )
                : tr(
                    '摘要只展示步骤类型与定位信息，不包含账号、密码或页面输入的明文。',
                    'The summary only contains step types and selectors, never credentials or entered values.',
                    '摘要只顯示步驟類型與定位資訊，不包含帳號、密碼或頁面輸入的明文。'
                  )}
            </p>
            {recordingAction === 'finish' && (
              <div className="recording-save-progress" role="status" aria-live="polite">
                <LoadingSpinner size={14} />
                <span>
                  <strong>{recordingSaveStage}</strong>
                  <small>
                    {tr(
                      '保存期间可以关闭摘要或编辑页；录制状态会保留在顶部录制浮条。',
                      'You can close this summary or the editor while saving. Recording remains available in the top recording bar.',
                      '儲存期間可以關閉摘要或編輯頁；錄製狀態會保留在頂部錄製浮條。'
                    )}
                  </small>
                </span>
              </div>
            )}
            {recordingError && (
              <p className="form-error" role="alert">
                {recordingError}
              </p>
            )}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="button button--ghost"
              onClick={() => {
                setRecordingFinishOpen(false)
                setRecordingError('')
              }}
              disabled={recordingAction === 'finish'}
            >
              {tr('继续录制', 'Continue recording', '繼續錄製')}
            </button>
            {recordingSaveFailed && (
              <>
                <button
                  type="button"
                  className={`button button--danger-ghost${
                    recordingStatusBusy ? ' is-loading' : ''
                  }`}
                  onClick={() => void queryRecordingSaveStatus()}
                  disabled={recordingStatusBusy || recordingAction !== null}
                  aria-busy={recordingStatusBusy}
                >
                  {recordingStatusBusy && <LoadingSpinner size={14} />}
                  {recordingStatusBusy
                    ? tr('正在查询…', 'Checking…', '正在查詢…')
                    : tr('查询保存状态', 'Check save status', '查詢儲存狀態')}
                </button>
                <button
                  type="button"
                  className="button button--danger-ghost"
                  onClick={requestDrawerClose}
                >
                  {tr('关闭编辑页', 'Close editor', '關閉編輯頁')}
                </button>
              </>
            )}
            <button
              type="button"
              className={`button button--primary${
                recordingAction === 'finish' ? ' is-loading' : ''
              }`}
              onClick={() => void finishRecording()}
              disabled={
                recordingAction !== null ||
                recordingRetryBlocked ||
                recordingStepCount === 0 ||
                !recordingName.trim()
              }
              aria-busy={recordingAction === 'finish'}
            >
              {recordingAction === 'finish' && (
                <LoadingSpinner size={14} />
              )}
              {recordingAction === 'finish'
                ? tr('正在保存…', 'Saving…', '正在儲存…')
                : recordingRetryBlocked
                  ? tr('请稍候…', 'Please wait…', '請稍候…')
                  : tr('完成录制', 'Finish recording', '完成錄製')}
            </button>
          </div>
        </Modal>
      )}
    </>
  )
}

function safeHostname(value: string): string {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function withUiTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), milliseconds)
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (reason: unknown) => {
        window.clearTimeout(timer)
        reject(reason)
      }
    )
  })
}

function isRecordingSaveStage(message: string): boolean {
  return (
    message.startsWith('正在整理录制步骤') ||
    message.startsWith('正在写入录制流程') ||
    message.startsWith('录制流程已保存') ||
    message.startsWith('保存录制流程失败')
  )
}

function normalizeOptionalStartUrl(value: string): string {
  const trimmed = value.trim()
  return trimmed === 'https://' || trimmed === 'http://' ? '' : trimmed
}

function describeOperationFailure(
  operation: string,
  stage: string,
  startedAt: number,
  reason: unknown,
  tr: (zhCN: string, en: string, zhTW: string) => string
): string {
  const raw =
    reason instanceof Error
      ? reason.message
      : tr('操作未完成', 'The operation did not finish.', '操作未完成')
  const seconds = Math.max(0, (Date.now() - startedAt) / 1000).toFixed(1)
  return `${operation}${tr('失败', ' failed', '失敗')}：${raw} ${tr(
    '当前阶段',
    'Current stage',
    '目前階段'
  )}：${stage}；${tr('已等待', 'Waited', '已等待')} ${seconds} ${tr(
    '秒。数据可能已写入，也可能尚未写入；关闭页面后重新打开即可确认。',
    'seconds. The data may or may not have been saved; reopen this page to confirm.',
    '秒。資料可能已寫入，也可能尚未寫入；關閉頁面後重新開啟即可確認。'
  )}`
}

function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      Boolean(url.hostname)
    )
  } catch {
    return false
  }
}

function defaultRecordingName(
  existingCount: number,
  tr: (zhCN: string, en: string, zhTW: string) => string
): string {
  return tr('录制流程 ', 'Recorded flow ', '錄製流程 ') + String(existingCount + 1)
}

function formatRecordingDuration(
  state: LoginViewState | null,
  now: number
): string {
  const totalSeconds = recordingDurationSeconds(state, now)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function recordingDurationSeconds(state: LoginViewState | null, now: number): number {
  if (!state?.recordingStartedAt) return 0
  const startedAt = new Date(state.recordingStartedAt).getTime()
  const endedAt = state.recordingPausedAt
    ? new Date(state.recordingPausedAt).getTime()
    : now
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return 0
  return Math.max(0, Math.floor((endedAt - startedAt) / 1000))
}

function recordingStepLabel(
  step: RecordingStepSummary,
  tr: (zhCN: string, en: string, zhTW: string) => string
): string {
  switch (step.type) {
    case 'fillUsername':
      return tr('输入账号', 'Enter username', '輸入帳號')
    case 'fillPassword':
      return tr('输入密码', 'Enter password', '輸入密碼')
    case 'paste':
      return step.source === 'password'
        ? tr('粘贴密码', 'Paste password', '貼上密碼')
        : step.source === 'username'
          ? tr('粘贴账号', 'Paste username', '貼上帳號')
          : tr('粘贴文本', 'Paste text', '貼上文字')
    case 'focusChallenge':
      return tr('验证码 / 二次验证', 'Challenge / 2FA', '驗證碼 / 二次驗證')
    case 'acceptCertWarning':
      return tr('跳过证书提醒', 'Bypass certificate warning', '略過憑證提醒')
    case 'press':
      return tr('按键', 'Key press', '按鍵')
    case 'click':
      return tr('点击提交或跳转', 'Click submit or navigation', '點擊提交或跳轉')
    default:
      return tr('页面操作', 'Page action', '頁面操作')
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('无法读取图片'))
    reader.onerror = () => reject(reader.error ?? new Error('无法读取图片'))
    reader.readAsDataURL(file)
  })
}
