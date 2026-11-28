import { useEffect, useMemo, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import {
  Check,
  KeyRound,
  Maximize2,
  Minimize2,
  Square,
  Undo2,
  UserRound
} from 'lucide-react'
import type {
  AccountWithSite,
  AppLanguage,
  LoginBatchItem,
  LoginBatchState,
  LoginViewState
} from '@shared/types'
import { matchAccountForUrl } from '@shared/site-match'
import { I18nProvider, useI18n } from '../i18n'

interface ShortcutPayload {
  action?: 'copy-username' | 'copy-password' | 'finish-recording'
}

const COLLAPSED_KEY = 'autologin.hud.collapsed'
// 前台窗口换了页面要能跟上，但不必太勤：读地址栏本身要跨进程问一次。
const PAGE_POLL_MS = 1500
const HUD_WIDTH = 640
const HUD_COLLAPSED_WIDTH = 216
const HUD_HEIGHT = 48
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

function readCollapsedPreference(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSED_KEY) === '1'
  } catch {
    return false
  }
}

export function RecordingHud(): React.JSX.Element {
  const [language, setLanguage] = useState<AppLanguage>('zh-CN')

  useEffect(() => {
    document.documentElement.classList.add('recording-hud-window')
    void window.autologin.settings
      .get()
      .then((settings) => {
        setLanguage(settings.language)
        // 浮条文本跟着用户设定的字号缩放，和主窗口保持一致。
        document.documentElement.style.setProperty(
          '--font-scale',
          String(settings.fontSizeScale / 100)
        )
      })
      .catch(() => undefined)
    return () => document.documentElement.classList.remove('recording-hud-window')
  }, [])

  return (
    <I18nProvider language={language}>
      <RecordingHudContent />
    </I18nProvider>
  )
}

function RecordingHudContent(): React.JSX.Element {
  const { tr } = useI18n()
  const [state, setState] = useState<LoginViewState | null>(null)
  const [batch, setBatch] = useState<LoginBatchState | null>(null)
  const [now, setNow] = useState(Date.now())
  const [temporaryMessage, setTemporaryMessage] = useState('')
  const [busy, setBusy] = useState<'username' | 'password' | 'undo' | null>(null)
  const [collapsed, setCollapsed] = useState(readCollapsedPreference)
  const [pageAccount, setPageAccount] = useState<AccountWithSite | null>(null)
  const [pageHost, setPageHost] = useState('')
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
    if (!isTauri()) return
    void invoke('set_hud_size', {
      width: collapsed ? HUD_COLLAPSED_WIDTH : HUD_WIDTH,
      height: HUD_HEIGHT
    }).catch(() => undefined)
  }, [collapsed])

  useEffect(() => {
    if (!temporaryMessage) return
    const timer = window.setTimeout(() => setTemporaryMessage(''), 1800)
    return () => window.clearTimeout(timer)
  }, [temporaryMessage])

  // 没有登录会话时，浮条跟着前台浏览器窗口的地址走：识别出站点就把
  // 账号密码按钮换成那个站点的账号，认不出来就保持空态。开关状态每轮
  // 重新读一次，设置页里关掉后浮条马上回到空态。
  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    let timer = 0
    const tick = async (): Promise<void> => {
      if (disposed) return
      try {
        const settings = await window.autologin.settings.get()
        if (disposed) return
        if (!settings.browserUrlMatching) {
          setPageAccount(null)
          setPageHost('')
        } else {
          const [page, accounts] = await Promise.all([
            window.autologin.browser.currentPage(),
            window.autologin.accounts.list()
          ])
          if (disposed) return
          setPageAccount(page ? matchAccountForUrl(page.url, accounts) : null)
          setPageHost(page ? pageOriginHost(page.url) : '')
        }
      } catch {
        if (!disposed) {
          setPageAccount(null)
          setPageHost('')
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

  const recording = state?.recording === true
  const loginActive = state?.active === true && !recording
  const batchItem =
    batch && (batch.active || batch.manual > 0) ? focusBatchItem(batch) : null
  const accountId =
    recording || loginActive
      ? state?.accountId
      : batchItem?.accountId ?? pageAccount?.id
  const mode: 'record' | 'login' | 'batch' | 'page' | 'idle' = recording
    ? 'record'
    : batchItem
      ? 'batch'
      : loginActive
        ? 'login'
        : pageAccount
          ? 'page'
          : 'idle'

  useEffect(() => {
    if (!isTauri()) return
    let disposed = false
    let unlisten: (() => void) | null = null
    void listen<ShortcutPayload>('autologin://recording-shortcut', (event) => {
      if (disposed) return
      if (event.payload.action === 'copy-username') void copyCredential('username')
      if (event.payload.action === 'copy-password') void copyCredential('password')
    }).then((dispose) => {
      if (disposed) dispose()
      else unlisten = dispose
    })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [accountId])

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
    (recording || loginActive ? state?.siteName : batchItem?.siteName) ?? ''
  const pageSiteName = pageAccount?.site.name ?? ''
  const title =
    mode === 'record'
      ? `${
          state?.recordingPaused
            ? tr('录制已暂停', 'Recording paused', '錄製已暫停')
            : tr('正在录制', 'Recording', '正在錄製')
        }${siteName ? ` · ${siteName}` : ''}`
      : mode === 'batch'
        ? batch && batch.total > 1
          ? tr(
              `${batch.total} 个账号正在登录`,
              `${batch.total} accounts signing in`,
              `${batch.total} 個帳號正在登入`
            )
          : `${tr('正在登录', 'Signing in', '正在登入')}${siteName ? ` · ${siteName}` : ''}`
        : mode === 'login'
          ? `${
              state?.status === 'awaiting_manual_challenge' ||
              state?.status === 'needs_action'
                ? tr('需要手动完成', 'Manual step needed', '需要手動完成')
                : tr('正在登录', 'Signing in', '正在登入')
            }${siteName ? ` · ${siteName}` : ''}`
          : mode === 'page'
            ? `${pageSiteName}${pageAccount && pageAccount.label && pageAccount.label !== pageSiteName ? ` · ${pageAccount.label}` : ''}`
            : 'AutoLogin'
  const subtitle =
    temporaryMessage ||
    (mode === 'record'
      ? `${state?.recordingStepCount ?? 0} 步 · ${elapsed} · ${lastAction}${
          longRecording
            ? ` · ${tr('已超过 5 分钟，是否仍在录制？', 'Over 5 minutes; still recording?', '已超過 5 分鐘，是否仍在錄製？')}`
            : ''
        }`
      : mode === 'batch' && batch
        ? batch.total > 1
          ? tr(
              `已完成 ${batch.success} / ${batch.total} · ${batchItem?.siteName ?? ''}`,
              `${batch.success} of ${batch.total} done · ${batchItem?.siteName ?? ''}`,
              `已完成 ${batch.success} / ${batch.total} · ${batchItem?.siteName ?? ''}`
            )
          : batchItem?.message || tr('正在打开登录页面', 'Opening the sign-in page', '正在開啟登入頁面')
        : mode === 'login'
          ? state?.message || tr('正在打开登录页面', 'Opening the sign-in page', '正在開啟登入頁面')
          : mode === 'page'
            ? `${pageHost}${pageHost ? ' · ' : ''}${tr('按当前网页匹配', 'Matched from the current page', '依目前網頁比對')}`
            : '')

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
          : tr('密码已复制，2 分钟后清除', 'Password copied; clears in 2 minutes', '密碼已複製，2 分鐘後清除')
      )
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
    } catch (error) {
      setTemporaryMessage(
        error instanceof Error ? error.message : tr('撤销失败', 'Undo failed', '撤銷失敗')
      )
    } finally {
      setBusy(null)
    }
  }

  async function finish(): Promise<void> {
    if (!isTauri()) {
      await window.autologin.login.finishRecording()
      return
    }
    await invoke('request_recording_finish')
  }

  function toggleCollapsed(): void {
    setCollapsed((current) => {
      const next = !current
      try {
        window.localStorage.setItem(COLLAPSED_KEY, next ? '1' : '0')
      } catch {
        // 隐私模式写不进去时只是记不住偏好，不影响浮条本身。
      }
      return next
    })
  }

  // 浮条没有标题栏，按住空白处就交给系统的移动循环，用户随手就能挪位置。
  function beginDrag(event: React.MouseEvent<HTMLDivElement>): void {
    if (!isTauri() || event.button !== 0) return
    if ((event.target as HTMLElement).closest('button')) return
    event.preventDefault()
    void invoke('start_hud_drag').catch(() => undefined)
  }

  return (
    // 浮条上不弹原生右键菜单，右键就是什么都没发生。
    <div
      className="recording-hud-root"
      role="status"
      aria-live="polite"
      onContextMenu={(event) => event.preventDefault()}
    >
      <div
        className={`recording-hud${recording && state?.recordingPaused ? ' is-paused' : ''}${
          mode === 'login' || mode === 'batch' || mode === 'page' ? ' is-login' : ''
        }${collapsed ? ' is-collapsed' : ''}`}
        onMouseDown={beginDrag}
      >
        <span className="recording-hud__pulse" aria-hidden="true" />
        <div className="recording-hud__text">
          <strong>{title}</strong>
          {!collapsed && subtitle ? <span>{subtitle}</span> : null}
        </div>
        {!collapsed && (
          <div className="recording-hud__actions">
            <button
              type="button"
              onClick={() => void copyCredential('username')}
              disabled={busy !== null || !accountId}
              title="Ctrl+Shift+U"
            >
              {busy === 'username' ? <Check size={12} /> : <UserRound size={12} />}
              {tr('账号', 'Username', '帳號')}
            </button>
            <button
              type="button"
              onClick={() => void copyCredential('password')}
              disabled={busy !== null || !accountId}
              title="Ctrl+Shift+P"
            >
              {busy === 'password' ? <Check size={12} /> : <KeyRound size={12} />}
              {tr('密码', 'Password', '密碼')}
            </button>
            {mode === 'record' && (
              <>
                <button
                  type="button"
                  onClick={() => void undo()}
                  disabled={busy !== null || !state?.recordingStepCount}
                  title={tr('撤销上一步', 'Undo last step', '撤銷上一步')}
                >
                  <Undo2 size={12} />
                </button>
                <button
                  type="button"
                  className="recording-hud__finish"
                  onClick={() => void finish()}
                  title="Ctrl+Shift+Enter"
                >
                  <Square size={10} fill="currentColor" />
                  {tr('结束', 'Finish', '結束')}
                </button>
              </>
            )}
          </div>
        )}
        <button
          type="button"
          className="recording-hud__collapse"
          onClick={toggleCollapsed}
          title={
            collapsed
              ? tr('展开浮条', 'Expand bar', '展開浮條')
              : tr('收起浮条', 'Collapse bar', '收起浮條')
          }
          aria-label={
            collapsed
              ? tr('展开浮条', 'Expand bar', '展開浮條')
              : tr('收起浮条', 'Collapse bar', '收起浮條')
          }
        >
          {collapsed ? <Maximize2 size={11} /> : <Minimize2 size={11} />}
        </button>
      </div>
    </div>
  )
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
