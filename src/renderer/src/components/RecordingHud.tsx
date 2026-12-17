import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'
import {
  Check,
  EyeOff,
  KeyRound,
  Link2,
  LogIn,
  ShieldCheck,
  Square,
  Undo2,
  UserRound,
  X
} from 'lucide-react'
import type {
  AccountWithSite,
  AppLanguage,
  AppSettings,
  LoginBatchItem,
  LoginBatchState,
  LoginViewState,
  OtpCode
} from '@shared/types'
import { matchAccountsForUrl } from '@shared/site-match'
import { I18nProvider, useI18n } from '../i18n'
import appLogoUrl from '../assets/app-logo.png'
import { normalizeHudLogoDataUrl } from '../hud-logo'
import { LoadingSpinner } from './LoadingSpinner'

interface ShortcutPayload {
  action?: 'copy-username' | 'copy-password' | 'copy-otp' | 'finish-recording'
}

// 前台窗口换了页面要能跟上，但不必太勤：读地址栏本身要跨进程问一次。
const PAGE_POLL_MS = 1500
const HUD_MENU_WIDTH = 260
// 右键菜单只显示少量操作，不需要完整菜单宽度。
const HUD_MENU_WIDTH_COMPACT = 200
// .recording-hud-root 的四周留白，窗口尺寸要把它算进去。
const HUD_ROOT_PADDING = 4
// 收起时就是一个圆球，窗口比它大一圈留给投影。
const HUD_WINDOW_SIZE = 48
// 按住圆球移动超过这个距离才算拖动，否则当成一次点击。
const HUD_DRAG_THRESHOLD = 4
// 鼠标离开后留一点时间让用户把指针移到菜单上。
const HUD_CLOSE_DELAY = 700
// 复制完先让提示停一下再收起菜单。
const HUD_ACTION_HOLD = 900
// 菜单开久了没人管就自己收起来，免得一直占着屏幕。
const HUD_AUTO_CLOSE = 12000
// 批量打开时可能同时有三个页面在跑，优先展示最需要用户关注的那个账号。
const BATCH_FOCUS_ORDER: LoginBatchItem['status'][] = [
  'manual',
  'filling',
  'submitting',
  'opening',
  'queued',
  'success',
  'failed',
  'canceled'
]

interface MenuItem {
  key: string
  label: string
  icon: React.JSX.Element
  hint?: string
  danger?: boolean
  disabled?: boolean
  onSelect: () => void
}

export function RecordingHud(): React.JSX.Element {
  const [language, setLanguage] = useState<AppLanguage>('zh-CN')
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [systemDark, setSystemDark] = useState(
    () => window.matchMedia('(prefers-color-scheme: dark)').matches
  )

  useEffect(() => {
    document.documentElement.classList.add('recording-hud-window')
    return () => document.documentElement.classList.remove('recording-hud-window')
  }, [])

  useEffect(() => {
    const query = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (): void => setSystemDark(query.matches)
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  // 浮条是独立窗口，主窗口那套主题 effect 跑不到这里，所以自己按设置算一遍配色。
  const colorMode =
    settings === null
      ? systemDark
        ? 'dark'
        : 'light'
      : settings.colorMode === 'system'
        ? systemDark
          ? 'dark'
          : 'light'
        : settings.colorMode

  useEffect(() => {
    document.documentElement.style.setProperty(
      '--al-font-scale',
      String((settings?.fontSizeScale ?? 100) / 100)
    )
    document.documentElement.dataset.colorMode = colorMode
  }, [settings, colorMode])

  return (
    <I18nProvider language={language}>
      <RecordingHudContent
        settings={settings}
        onSettings={(next) => {
          setSettings((current) =>
            current && sameSettings(current, next) ? current : next
          )
          setLanguage(next.language)
        }}
      />
    </I18nProvider>
  )
}

function sameSettings(left: AppSettings, right: AppSettings): boolean {
  return (
    left.language === right.language &&
    left.colorMode === right.colorMode &&
    left.fontSizeScale === right.fontSizeScale &&
    left.hudLogo === right.hudLogo &&
    left.hudUsernameShortcut === right.hudUsernameShortcut &&
    left.hudPasswordShortcut === right.hudPasswordShortcut &&
    left.hudOtpShortcut === right.hudOtpShortcut &&
    left.hudFinishShortcut === right.hudFinishShortcut &&
    left.browserUrlMatching === right.browserUrlMatching
  )
}

function RecordingHudContent({
  settings,
  onSettings
}: {
  settings: AppSettings | null
  onSettings: (next: AppSettings) => void
}): React.JSX.Element {
  const { tr } = useI18n()
  const [state, setState] = useState<LoginViewState | null>(null)
  const [batch, setBatch] = useState<LoginBatchState | null>(null)
  const [accounts, setAccounts] = useState<AccountWithSite[]>([])
  const [now, setNow] = useState(Date.now())
  const [temporaryMessage, setTemporaryMessage] = useState('')
  const [busy, setBusy] = useState<'username' | 'password' | 'otp' | 'undo' | null>(null)
  const [open, setOpen] = useState(false)
  const [menuKind, setMenuKind] = useState<'actions' | 'context'>('actions')
  const [placement, setPlacement] = useState<'below' | 'above'>('below')
  // 同一个站点底下可能存着好几个账号，这里保留整份命中列表，菜单里可以切。
  const [pageAccounts, setPageAccounts] = useState<AccountWithSite[]>([])
  const [pageAccountId, setPageAccountId] = useState('')
  const [pageHost, setPageHost] = useState('')
  const [pageUrl, setPageUrl] = useState('')
  const [otp, setOtp] = useState<OtpCode | null>(null)
  // 圆球上的图标：默认用软件 logo，设置里换过就是那张图的 data URL。
  const customHudLogo = settings?.hudLogo?.trim() ? settings.hudLogo : ''
  const isCustomHudLogo = Boolean(customHudLogo)
  const storedHudLogo = customHudLogo || appLogoUrl
  const [hudLogo, setHudLogo] = useState(storedHudLogo)
  // 图片读不出来时退回站点首字母，不要把圆球留成空白。
  const [logoBroken, setLogoBroken] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const anchorRef = useRef<HTMLDivElement | null>(null)
  // 收起时窗口宽度跟着「站点标签 + 圆球」一起变，记下上次设过的宽度，避免反复调 Rust。
  const hudWidthRef = useRef(HUD_WINDOW_SIZE)
  const closeTimer = useRef(0)
  const autoCloseTimer = useRef(0)
  const dragOrigin = useRef<{ x: number; y: number } | null>(null)
  // 按下时如果菜单是开着的，先在按下那一下收起来；抬起后那声 click 不该再把它打开。
  const closedOnPress = useRef(false)
  // 定时器回调里也要拿到最新值，用 ref 存一份，免得闭包停在旧状态。
  const openedRef = useRef(false)
  const onSettingsRef = useRef(onSettings)
  onSettingsRef.current = onSettings

  useEffect(() => {
    openedRef.current = open
  }, [open])

  useEffect(() => {
    let active = true
    setHudLogo(storedHudLogo)
    setLogoBroken(false)
    if (!settings?.hudLogo?.trim()) {
      return () => {
        active = false
      }
    }
    void normalizeHudLogoDataUrl(storedHudLogo).then(
      (next) => {
        if (active) setHudLogo(next)
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [settings?.hudLogo, storedHudLogo])

  // 窗口尺寸由 Rust 端建窗时的尺寸决定，但系统对无边框窗口有个最小宽度，
  // 所以这里显式把浮条收成圆形窗口大小，保证载入后就是个圆球。
  useEffect(() => {
    if (!isTauri()) return
    void invoke('set_hud_size', { width: HUD_WINDOW_SIZE, height: HUD_WINDOW_SIZE }).catch(
      () => undefined
    )
  }, [])

  useEffect(() => {
    let disposed = false
    void window.autologin.login
      .getState()
      .then((next) => {
        if (!disposed) setState(next)
      })
      .catch(() => undefined)
    void window.autologin.login
      .getBatchState()
      .then((next) => {
        if (!disposed) setBatch(next)
      })
      .catch(() => undefined)
    const unsubscribeLogin = window.autologin.events.onLoginState((next) => {
      if (!disposed) setState(next)
    })
    const unsubscribeBatch = window.autologin.events.onLoginBatchState((next) => {
      if (!disposed) setBatch(next)
    })
    return () => {
      disposed = true
      unsubscribeLogin()
      unsubscribeBatch()
    }
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!temporaryMessage) return
    const timer = window.setTimeout(() => setTemporaryMessage(''), 1800)
    return () => window.clearTimeout(timer)
  }, [temporaryMessage])

  // 没有登录会话时，浮条跟着前台浏览器窗口的地址走：识别出站点就显示那个
  // 站点的账号，认不出来就保持空态。设置每一轮都重读一次：设置页里关掉
  // 「按网页自动匹配」或换了主题，浮条马上跟着变。
  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    let timer = 0
    const tick = async (): Promise<void> => {
      if (disposed) return
      try {
        const next = await window.autologin.settings.get()
        if (disposed) return
        onSettingsRef.current(next)
        const list = await window.autologin.accounts.list()
        if (disposed) return
        setAccounts(list)
        if (!next.browserUrlMatching || !next.hudEnabled) {
          setPageAccounts((current) => (current.length ? [] : current))
          setPageHost('')
          setPageUrl('')
        } else {
          const page = await window.autologin.browser.currentPage()
          if (disposed) return
          const matched = page ? matchAccountsForUrl(page.url, list) : []
          // 1.5 秒一轮，账号没变就别换数组，免得浮条一直重渲染。
          setPageAccounts((current) =>
            current.length === matched.length &&
            current.every((entry, index) => entry.id === matched[index]?.id)
              ? current
              : matched
          )
          setPageHost(page ? siteHostOf(page.url) : '')
          setPageUrl(page?.url ?? '')
        }
      } catch {
        if (!disposed) {
          setPageAccounts((current) => (current.length ? [] : current))
          setPageHost('')
          setPageUrl('')
        }
      }
      if (!disposed) timer = window.setTimeout(() => void tick(), PAGE_POLL_MS)
    }
    void tick()
    return () => {
      disposed = true
      window.clearTimeout(timer)
    }
  }, [])

  const pageAccount = useMemo(
    () =>
      pageAccounts.find((entry) => entry.id === pageAccountId) ??
      pageAccounts[0] ??
      null,
    [pageAccounts, pageAccountId]
  )
  const recording = state?.recording === true
  const loginActive = state?.active === true && !recording
  // 跑完的批量任务别再占着浮条：它还挂着「正在登录」的旧提示时，
  // 浮条就永远认不出你刚打开的那个网站。
  const batchItem =
    batch && (batch.active || (batch.manual > 0 && !batch.finishedAt))
      ? focusBatchItem(batch)
      : null
  // 同一个站点底下可能存着好几个账号：会话里那个账号先定住站点，再把这个站点下的
  // 账号全挑出来，浮条菜单里才能从正在登录的那一个切到别的账号。
  const siteAccounts = useMemo(() => {
    if (recording) return []
    const anchorId = loginActive ? state?.accountId : batchItem?.accountId
    const anchor = anchorId
      ? (accounts.find((entry) => entry.id === anchorId) ?? null)
      : null
    const bySite = anchor
      ? accounts.filter((entry) => entry.site.id === anchor.site.id)
      : []
    if (bySite.length > 1) {
      return [...bySite].sort((left, right) =>
        (right.lastUsedAt ?? '').localeCompare(left.lastUsedAt ?? '')
      )
    }
    const byUrl =
      loginActive && state?.currentUrl
        ? matchAccountsForUrl(state.currentUrl, accounts)
        : []
    if (byUrl.length > 1) return byUrl
    return bySite.length > 0 ? bySite : pageAccounts
  }, [
    recording,
    loginActive,
    state?.accountId,
    state?.currentUrl,
    batchItem?.accountId,
    accounts,
    pageAccounts
  ])
  const pickedAccount = useMemo(
    () => siteAccounts.find((entry) => entry.id === pageAccountId) ?? null,
    [siteAccounts, pageAccountId]
  )
  const accountId = recording
    ? state?.accountId
    : (pickedAccount?.id ??
        (loginActive ? state?.accountId : (batchItem?.accountId ?? pageAccount?.id)))
  // 换了正在登录的账号、换了批量任务，选择收回默认（自动盯住当前那个账号），
  // 免得上一轮在别的站点挑过的账号还挂在这儿。
  useEffect(() => {
    setPageAccountId('')
  }, [state?.accountId, batch?.batchId])
  const mode: 'record' | 'login' | 'batch' | 'page' | 'idle' = recording
    ? 'record'
    : batchItem
      ? 'batch'
      : loginActive
        ? 'login'
        : pageAccount
          ? 'page'
          : 'idle'
  const account = useMemo(
    () => accounts.find((entry) => entry.id === accountId) ?? null,
    [accounts, accountId]
  )
  const hasOtp = account?.hasOtp === true

  // 快捷键订阅只注册一次；回调通过 ref 取最新实现，账号与忙碌状态在触发时读取。
  const shortcutActions = useRef({ copyCredential, copyOtp })
  shortcutActions.current = { copyCredential, copyOtp }

  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<ShortcutPayload>('autologin://recording-shortcut', (event) => {
      if (disposed) return
      if (event.payload.action === 'copy-username')
        void shortcutActions.current.copyCredential('username')
      if (event.payload.action === 'copy-password')
        void shortcutActions.current.copyCredential('password')
      if (event.payload.action === 'copy-otp')
        void shortcutActions.current.copyOtp()
    }).then((dispose) => {
      if (disposed) dispose()
      else unlisten = dispose
    })
    return () => {
      disposed = true
      unlisten?.()
    }
    // 回调都从 ref 取最新实现，无需随账号变化重新登记。
  }, [])

  // 菜单里的验证码要跟着倒计时走：打开时取一次，之后定期刷新剩余秒数。
  useEffect(() => {
    if (!open || !hasOtp || !accountId) {
      setOtp(null)
      return
    }
    let disposed = false
    const load = async (): Promise<void> => {
      try {
        const next = await window.autologin.accounts.getOtp(accountId)
        if (!disposed) setOtp(next)
      } catch {
        if (!disposed) setOtp(null)
      }
    }
    void load()
    const timer = window.setInterval(() => void load(), 5000)
    return () => {
      disposed = true
      window.clearInterval(timer)
    }
  }, [open, hasOtp, accountId])

  const lastStep = state?.recordingSteps.at(-1)
  const lastAction = useMemo(
    () =>
      lastStep
        ? recordingStepLabel(lastStep, tr)
        : tr('等待第一步', 'Waiting for the first step', '等待第一步'),
    [lastStep, tr]
  )
  const elapsed = formatElapsed(state, now)
  const longRecording = recordingElapsedSeconds(state, now) >= 300
  const siteName =
    (recording || loginActive ? state?.siteName : batchItem?.siteName) ??
    pageAccount?.site.name ??
    ''
  // 右上角小圆点：当前网页能对上站点就亮绿，对不上就亮红。
  // 录制中另有红/灰配色（表示正在录制），不参与这套站点配色。
  const siteMatched = siteAccounts.length > 0
  const title =
    mode === 'record'
      ? state?.recordingPaused
        ? tr('录制已暂停', 'Recording paused', '錄製已暫停')
        : tr('正在录制', 'Recording', '正在錄製')
      : mode === 'batch'
        ? batch && batch.total > 1
          ? tr(
              String(batch.total) + ' 个账号正在登录',
              String(batch.total) + ' accounts signing in',
              String(batch.total) + ' 個帳號正在登入'
            )
          : tr('正在登录', 'Signing in', '正在登入')
        : mode === 'login'
          ? state?.status === 'awaiting_manual_challenge' ||
            state?.status === 'needs_action'
            ? tr('需要手动完成', 'Manual step needed', '需要手動完成')
            : tr('正在登录', 'Signing in', '正在登入')
          : mode === 'page'
            ? siteName || pageHost || tr('当前网页', 'Current page', '目前網頁')
            : tr('AutoLogin', 'AutoLogin', 'AutoLogin')
  const recordSummary =
    String(state?.recordingStepCount ?? 0) +
    ' 步 · ' +
    elapsed +
    ' · ' +
    lastAction +
    (longRecording
      ? ' · ' +
        tr(
          '已超过 5 分钟，是否仍在录制？',
          'Over 5 minutes; still recording?',
          '已超過 5 分鐘，是否仍在錄製？'
        )
      : '')
  const subtitle =
    temporaryMessage ||
    (mode === 'record'
      ? recordSummary
      : mode === 'batch' && batch
        ? batch.total > 1
          ? tr(
              '已完成 ' + String(batch.success) + ' / ' + String(batch.total),
              String(batch.success) + ' of ' + String(batch.total) + ' done',
              '已完成 ' + String(batch.success) + ' / ' + String(batch.total)
            )
          : (batchItem?.message ??
            tr('正在打开登录页面', 'Opening the sign-in page', '正在開啟登入頁面'))
        : mode === 'login'
          ? (state?.message ??
            tr('正在打开登录页面', 'Opening the sign-in page', '正在開啟登入頁面'))
          : mode === 'page'
            ? pageUrl || pageHost || siteName
            : tr(
                '浏览器里没有可匹配的站点',
                'No matching site in the browser',
                '瀏覽器裡沒有可匹配的站點'
              ))
  // 圆球里就一个字母：有站点名取首字，没有就取标题首字。
  const bubbleInitial = (Array.from((siteName || title).trim())[0] ?? 'A').toUpperCase()
  const bubbleLabel = subtitle ? title + ' · ' + subtitle : title

  const closeMenu = useCallback((): void => {
    window.clearTimeout(closeTimer.current)
    window.clearTimeout(autoCloseTimer.current)
    openedRef.current = false
    setOpen(false)
    setOtp(null)
    if (isTauri()) void invoke('close_hud_menu').catch(() => undefined)
  }, [])

  const openMenu = useCallback((): void => {
    window.clearTimeout(closeTimer.current)
    window.clearTimeout(autoCloseTimer.current)
    openedRef.current = true
    setOpen(true)
    autoCloseTimer.current = window.setTimeout(() => closeMenu(), HUD_AUTO_CLOSE)
  }, [closeMenu])

  // 菜单先按真实高度量一次，再把窗口撑到刚好装下它（屏幕底部放不下就翻到上方）。
  // 用 ResizeObserver 盯住菜单本身：换字号、站点多出一个账号、验证码出现，都会重新量。
  useLayoutEffect(() => {
    if (!open) return
    const menu = menuRef.current
    if (!menu || !isTauri()) return
    let disposed = false
    const apply = (): void => {
      if (disposed) return
      const rect = menu.getBoundingClientRect()
      // .recording-hud-root 四周各留 4px，窗口要把这圈留白算进去。
      const width = (Math.round(rect.width) || HUD_MENU_WIDTH) + HUD_ROOT_PADDING * 2
      const height = Math.round(rect.height)
      if (height < 1) return
      void invoke<string>('open_hud_menu', { width, height })
        .then((next) => {
          if (!disposed && (next === 'above' || next === 'below')) setPlacement(next)
        })
        .catch(() => undefined)
    }
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(menu)
    return () => {
      disposed = true
      observer.disconnect()
    }
  }, [open])

  // 收起时窗口就是圆球本身：换字号或换站点重排后重新量一次宽度。
  // 用 ResizeObserver 盯住内容宽度，换站点、换字号都会重新量一次。
  useEffect(() => {
    if (!isTauri() || open) return
    const anchor = anchorRef.current
    if (!anchor) return
    const apply = () => {
      const rect = anchor.getBoundingClientRect()
      // 量出来是 0 说明这一帧还没排版好，等下一次再量。
      if (rect.width < 1) return
      const width = Math.max(
        HUD_WINDOW_SIZE,
        Math.ceil(rect.width) + HUD_ROOT_PADDING * 2
      )
      if (width === hudWidthRef.current) return
      hudWidthRef.current = width
      void invoke('set_hud_size', { width, height: HUD_WINDOW_SIZE }).catch(
        () => undefined
      )
    }
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(anchor)
    return () => observer.disconnect()
  }, [open])

  useEffect(
    () => () => {
      window.clearTimeout(closeTimer.current)
      window.clearTimeout(autoCloseTimer.current)
    },
    []
  )

  function holdMenu(): void {
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => closeMenu(), HUD_ACTION_HOLD)
  }

  function scheduleClose(): void {
    if (!openedRef.current) return
    window.clearTimeout(closeTimer.current)
    closeTimer.current = window.setTimeout(() => closeMenu(), HUD_CLOSE_DELAY)
  }

  function cancelClose(): void {
    window.clearTimeout(closeTimer.current)
  }

  // 同一站点多账号时，从这个菜单直接切到另一个账号去登录。
  async function signInAs(target: AccountWithSite): Promise<void> {
    if (busy) return
    try {
      if (batch?.active) await window.autologin.login.cancelBatch()
      await window.autologin.login.startBatch([target.id])
      setPageAccountId('')
      setTemporaryMessage(
        tr(
          '正在用“' + target.label + '”登录',
          'Signing in as “' + target.label + '”',
          '正在用「' + target.label + '」登入'
        )
      )
    } catch (error) {
      setTemporaryMessage(
        error instanceof Error
          ? error.message
          : tr(
              '无法用这个账号登录',
              'Could not sign in with this account',
              '無法用這個帳號登入'
            )
      )
    }
  }

  async function copyCredential(kind: 'username' | 'password'): Promise<void> {
    if (!accountId || busy) return
    setBusy(kind)
    try {
      if (kind === 'username') {
        await window.autologin.accounts.copyUsername(accountId)
      } else {
        await window.autologin.accounts.copy(accountId)
      }
      setTemporaryMessage(
        kind === 'username'
          ? tr('账号已复制', 'Username copied', '帳號已複製')
          : tr(
              '密码已复制，2 分钟后清除',
              'Password copied; clears in 2 minutes',
              '密碼已複製，2 分鐘後清除'
            )
      )
      holdMenu()
    } catch (error) {
      setTemporaryMessage(
        error instanceof Error ? error.message : tr('复制失败', 'Copy failed', '複製失敗')
      )
    } finally {
      setBusy(null)
    }
  }

  async function copyOtp(): Promise<void> {
    if (!accountId || busy) return
    setBusy('otp')
    try {
      const code = await window.autologin.accounts.getOtp(accountId)
      await window.autologin.clipboard.writeSecret(code.code)
      setOtp(code)
      setTemporaryMessage(
        tr(
          '验证码已复制，' + String(code.remaining) + ' 秒后失效',
          'Code copied; expires in ' + String(code.remaining) + 's',
          '驗證碼已複製，' + String(code.remaining) + ' 秒後失效'
        )
      )
      holdMenu()
    } catch (error) {
      setTemporaryMessage(
        error instanceof Error ? error.message : tr('复制失败', 'Copy failed', '複製失敗')
      )
    } finally {
      setBusy(null)
    }
  }

  async function undo(): Promise<void> {
    if (busy) return
    setBusy('undo')
    try {
      setState(await window.autologin.login.undoRecordingStep())
      setTemporaryMessage(tr('已撤销上一步', 'Last step removed', '已撤銷上一步'))
      holdMenu()
    } catch (error) {
      setTemporaryMessage(
        error instanceof Error ? error.message : tr('撤销失败', 'Undo failed', '撤銷失敗')
      )
    } finally {
      setBusy(null)
    }
  }

  async function finish(): Promise<void> {
    closeMenu()
    if (!isTauri()) {
      await window.autologin.login.finishRecording()
      return
    }
    await invoke('request_recording_finish')
  }

  async function cancelRecording(): Promise<void> {
    closeMenu()
    try {
      await window.autologin.login.cancelRecording()
      await window.autologin.login.close().catch(() => undefined)
    } catch {
      // 录制可能已经结束，忽略即可。
    }
  }

  // 圆球没有标题栏，拖动交给 Rust 端：按下就开始盯着指针（见 drag_hud_window）。
  // 不能等页面里的 mousemove：圆球只有 40px，鼠标一快就跑到窗口外，页面再也
  // 收不到移动事件，窗口就永远不动了（用户报的「悬浮球不能拖动」就是这个）。
  // 这里只管记下按下点，拖动还是点击交给 handleBubbleClick 一起判断。
  function beginDrag(event: React.MouseEvent<HTMLDivElement>): void {
    if (!isTauri() || event.button !== 0) return
    event.preventDefault()
    // 菜单开着也能拖：先把菜单收起（窗口缩回圆球大小），Rust 端会按收起后的
    // 矩形当拖动起点，否则起点会是「圆球 + 菜单」那个大窗口的左上角。
    if (openedRef.current) {
      closeMenu()
      closedOnPress.current = true
    }
    dragOrigin.current = { x: event.clientX, y: event.clientY }
    void invoke('start_hud_drag').catch(() => undefined)
  }

  async function handleBubbleClick(
    event: React.MouseEvent<HTMLDivElement>
  ): Promise<void> {
    const origin = dragOrigin.current
    dragOrigin.current = null
    const closedAtPress = closedOnPress.current
    closedOnPress.current = false
    // 拖动的是窗口本身：窗口跟着指针走，鼠标相对窗口几乎不动，页面里量不出
    // 位移。这一下到底算拖动还是点击，以 Rust 那边的记账为准。
    // 先无条件取一次：记账结果只在这次点击里有效，留着不取会把下一次点击吞掉。
    let dragged = false
    if (isTauri()) {
      dragged = await invoke<boolean>('take_hud_drag_moved').catch(
        () => false
      )
    }
    if (
      !dragged &&
      origin &&
      Math.hypot(event.clientX - origin.x, event.clientY - origin.y) >
        HUD_DRAG_THRESHOLD
    ) {
      dragged = true
    }
    if (dragged) return
    // 按下那一下已经把菜单收掉了：这一声 click 就是「关掉菜单」本身，别再打开。
    if (closedAtPress) return
    if (openedRef.current) closeMenu()
    else {
      setMenuKind('actions')
      openMenu()
    }
  }

  // 右键菜单里的「隐藏悬浮球」：写进设置（下次启动也不再出现），再把窗口收掉。
  // 想找回来就去 设置 → 悬浮球 重新打开。
  const hideHud = useCallback(async (): Promise<void> => {
    setOpen(false)
    try {
      const next = await window.autologin.settings.update({ hudEnabled: false })
      onSettingsRef.current(next)
      void emit('autologin://settings-changed', null).catch(() => undefined)
    } catch {
      // 设置没写成也要把球收起来，至少这一次先藏掉
    }
    try {
      await invoke('set_recording_hud_visible', { visible: false, focusMain: false })
    } catch {
      // 主窗口已经关掉时这里会失败，忽略即可
    }
  }, [])

  const items: MenuItem[] = []
  // 选中的不是正在登录的那个账号时，给一条「用选中的账号登录」。
  const canSignInAs =
    pickedAccount !== null &&
    ((loginActive && pickedAccount.id !== state?.accountId) ||
      (batchItem !== null && pickedAccount.id !== batchItem.accountId))
  if (pickedAccount && canSignInAs) {
    items.push({
      key: 'signin',
      label: tr(
        '用选中的账号登录',
        'Sign in with the selected account',
        '用選取的帳號登入'
      ),
      icon: <LogIn size={13} />,
      disabled: busy !== null,
      onSelect: () => void signInAs(pickedAccount)
    })
  }
  if (accountId) {
    items.push({
      key: 'username',
      label: tr('复制用户名', 'Copy username', '複製使用者名稱'),
      icon: busy === 'username' ? <Check size={13} /> : <UserRound size={13} />,
      hint: settings?.hudUsernameShortcut ?? 'Ctrl+Shift+U',
      disabled: busy !== null,
      onSelect: () => void copyCredential('username')
    })
    items.push({
      key: 'password',
      label: tr('复制密码', 'Copy password', '複製密碼'),
      icon: busy === 'password' ? <Check size={13} /> : <KeyRound size={13} />,
      hint: settings?.hudPasswordShortcut ?? 'Ctrl+Shift+P',
      disabled: busy !== null,
      onSelect: () => void copyCredential('password')
    })
    if (hasOtp) {
      items.push({
        key: 'otp',
        label: tr('复制2FA', 'Copy 2FA', '複製 2FA'),
        icon:
          busy === 'otp' ? (
            <LoadingSpinner size={13} />
          ) : (
            <ShieldCheck size={13} />
          ),
        hint: otp ? otp.code + ' · ' + String(otp.remaining) + 's' : (settings?.hudOtpShortcut ?? 'Ctrl+Shift+O'),
        disabled: busy !== null,
        onSelect: () => void copyOtp()
      })
    }
  }
  if (recording) {
    items.push({
      key: 'undo',
      label: tr('撤销上一步', 'Undo last step', '撤銷上一步'),
      icon: <Undo2 size={13} />,
      disabled: busy !== null || !state?.recordingStepCount,
      onSelect: () => void undo()
    })
    items.push({
      key: 'finish',
      label: tr('结束录制', 'Finish recording', '結束錄製'),
      icon: <Square size={11} fill="currentColor" />,
      hint: settings?.hudFinishShortcut ?? 'Ctrl+Shift+Enter',
      danger: true,
      onSelect: () => void finish()
    })
    items.push({
      key: 'cancel',
      label: tr('取消录制', 'Cancel recording', '取消錄製'),
      icon: <X size={13} />,
      disabled: busy !== null,
      danger: true,
      onSelect: () => void cancelRecording()
    })
  }

  const bubbleClass =
    'recording-hud' +
    (recording ? ' is-recording' : '') +
    (recording && state?.recordingPaused ? ' is-paused' : '') +
    (mode === 'login' || mode === 'batch' || mode === 'page' ? ' is-login' : '') +
    (recording ? '' : siteMatched ? ' is-site-matched' : ' is-site-missing')

  return (
    <div
      className="recording-hud-root"
      data-placement={placement}
      role="status"
      aria-live="polite"
      onContextMenu={(event) => event.preventDefault()}
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
    >
      <div
        ref={anchorRef}
        className="recording-hud-anchor"
        role="button"
        tabIndex={-1}
        aria-label={
          bubbleLabel + ' · ' + tr('点击展开菜单', 'Click to open the menu', '點擊展開選單')
        }
        aria-expanded={open}
        onMouseDown={beginDrag}
        onClick={handleBubbleClick}
        onContextMenu={(event) => {
          event.preventDefault()
          event.stopPropagation()
          if (openedRef.current && menuKind === 'context') {
            closeMenu()
          } else {
            setMenuKind('context')
            openMenu()
          }
        }}
      >
        <span className={bubbleClass} aria-hidden="true">
          <span className="recording-hud__dot" aria-hidden="true" />
          {logoBroken ? (
            <span className="recording-hud__initial" aria-hidden="true">
              {bubbleInitial}
            </span>
          ) : (
            <img
              className={`recording-hud__logo${isCustomHudLogo ? ' is-custom' : ''}`}
              src={hudLogo}
              alt=""
              draggable={false}
              onError={() => setLogoBroken(true)}
            />
          )}
        </span>
      </div>
      {open ? (
        <div
          ref={menuRef}
          className={`hud-menu${menuKind === 'context' ? ' hud-menu--context' : ''}`}
          style={{ width: menuKind === 'context' ? HUD_MENU_WIDTH_COMPACT : HUD_MENU_WIDTH }}
          role="menu"
          aria-label={bubbleLabel}
        >
          {menuKind === 'context' ? (
            <button type="button" role="menuitem" className="hud-menu__item" onClick={() => void hideHud()}>
              <span className="hud-menu__icon"><EyeOff size={13} /></span>
              <span className="hud-menu__label">{tr('隐藏悬浮球', 'Hide the badge', '隱藏懸浮球')}</span>
            </button>
          ) : (<>
          <div className="hud-menu__head">
            {mode === 'page' ? <span className="hud-menu__eyebrow">{tr('当前页面', 'Current page', '目前頁面')}</span> : null}
            <strong className="hud-menu__title">{title}</strong>
            <span className={'hud-menu__sub' + (temporaryMessage ? ' is-toast' : '')} title={subtitle}>
              {mode === 'page' && !temporaryMessage ? <Link2 size={14} aria-hidden="true" /> : null}
              <span>{mode === 'page' && !temporaryMessage ? subtitle.replace(/^https?:\/\//i, '') : subtitle}</span>
            </span>
          </div>
          <div className="hud-menu__divider" />
          {siteAccounts.length > 0 ? (
            <>
              <div className="hud-menu__section-label">{tr(`站点账号 · ${siteAccounts.length}`, `Site accounts · ${siteAccounts.length}`, `站點帳號 · ${siteAccounts.length}`)}</div>
              <div
                className="hud-menu__accounts"
                role="group"
                aria-label={tr('这个站点的账号', 'Accounts on this site', '這個站點的帳號')}
              >
                {siteAccounts.map((entry) => (
                  <button
                    key={entry.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={entry.id === accountId}
                    className={
                      'hud-menu__account' + (entry.id === accountId ? ' is-active' : '')
                    }
                    title={entry.label + ' · ' + entry.username}
                    onClick={() => setPageAccountId(entry.id)}
                  >
                    <span className="hud-menu__account-radio" aria-hidden="true" />
                    <span className="hud-menu__account-label">{entry.label}</span>
                    <span className="hud-menu__account-user">{entry.username || '—'}</span>
                    {entry.id === accountId ? <span className="hud-menu__account-check"><Check size={12} aria-hidden="true" /></span> : null}
                  </button>
                ))}
              </div>
              <div className="hud-menu__divider" />
            </>
          ) : null}
          {items.length > 0 ? (
            <div className="hud-menu__list">
              {items.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="menuitem"
                  className={'hud-menu__item' + (item.danger ? ' is-danger' : '')}
                  disabled={item.disabled}
                  onClick={item.onSelect}
                >
                  <span className="hud-menu__icon">{item.icon}</span>
                  <span className="hud-menu__label">{item.label}</span>
                  {item.hint ? <span className="hud-menu__hint">{item.hint}</span> : null}
                </button>
              ))}
            </div>
          ) : (
            <div className="hud-menu__empty">
              {tr(
                '当前没有可复制的账号',
                'No account to copy right now',
                '目前沒有可複製的帳號'
              )}
            </div>
          )}
          </>)}
        </div>
      ) : null}
    </div>
  )
}

// 只有 http(s) 页面才算站点地址；about:blank、chrome:// 这些拿不到有意义的主机名。
function siteHostOf(url: string): string {
  if (!/^https?:\/\//i.test(url)) return ''
  return pageOriginHost(url)
}

function pageOriginHost(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

function focusBatchItem(batch: LoginBatchState): LoginBatchItem | null {
  for (const status of BATCH_FOCUS_ORDER) {
    const match = batch.items.find((item) => item.status === status)
    if (match) return match
  }
  return batch.items[0] ?? null
}

function formatElapsed(state: LoginViewState | null, now: number): string {
  const totalSeconds = recordingElapsedSeconds(state, now)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

function recordingElapsedSeconds(state: LoginViewState | null, now: number): number {
  if (!state?.recordingStartedAt) return 0
  const startedAt = new Date(state.recordingStartedAt).getTime()
  const pausedAt = state.recordingPausedAt
    ? new Date(state.recordingPausedAt).getTime()
    : now
  if (!Number.isFinite(startedAt) || !Number.isFinite(pausedAt)) return 0
  return Math.max(0, Math.floor((pausedAt - startedAt) / 1000))
}

function recordingStepLabel(
  step: NonNullable<LoginViewState['recordingSteps']>[number],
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
      return tr('验证码', 'Challenge', '驗證碼')
    case 'acceptCertWarning':
      return tr('跳过证书校验', 'Skip certificate warning', '略過憑證驗證')
    case 'press':
      return tr('按键', 'Key press', '按鍵')
    case 'click':
      return tr('点击', 'Click', '點擊')
    default:
      return tr('步骤', 'Step', '步驟')
  }
}
