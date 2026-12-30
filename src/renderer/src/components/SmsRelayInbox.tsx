import { useEffect, useState } from 'react'
import { Check, Copy, X } from 'lucide-react'
import type { SmsRelayEntry, SmsRelayState } from '@shared/sms-relay'
import { useI18n } from '../i18n'
import { Toast, type Notify } from './Toast'

export function formatSmsTime(timestamp: number, locale: string): string {
  return new Date(timestamp).toLocaleTimeString(locale, { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function useSmsClock(entries?: SmsRelayEntry[]): number {
  const [, setNow] = useState(Date.now)
  useEffect(() => {
    if (!entries?.length) return
    const update = (): void => setNow(Date.now())
    const timer = window.setInterval(update, 1000)
    window.addEventListener('focus', update)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', update)
    }
  }, [entries])
  return Date.now()
}

export function smsListenerHint(error: SmsRelayState['listenerError'], tr: (zh: string, en: string, tw: string) => string): string | undefined {
  if (error === 'EADDRINUSE') return tr('本机端口已被占用。关闭占用该端口的程序后重试。', 'The local port is in use. Free it and retry.', '本機連接埠已被占用。關閉占用程式後重試。')
  if (error === 'EACCES') return tr('系统拒绝绑定本机端口，请检查端口权限。', 'Windows denied access to the local port.', '系統拒絕繫結本機連接埠，請檢查權限。')
  if (error) return tr('本机监听发生错误。可重试监听。', 'The local listener failed. Retry listening.', '本機監聽發生錯誤，可以重試。')
}

export function useSmsRelayInbox(enabled: boolean): {
  state?: SmsRelayState
  receivedId?: string
} {
  const [state, setState] = useState<SmsRelayState>()
  const [receivedId, setReceivedId] = useState<string>()

  useEffect(() => {
    const api = window.autologin?.smsRelay
    if (!enabled || !api) return
    let revision = 0
    let active = true
    const refresh = (id?: string): void => {
      if (id) setReceivedId(id)
      const requested = ++revision
      void api.state().then((next) => {
        if (active && revision === requested) setState(next)
      }).catch(() => {
        if (active && revision === requested) setState(undefined)
      })
    }
    const unsubscribe = api.onChanged(refresh)
    refresh()
    return () => {
      active = false
      unsubscribe()
    }
  }, [enabled])

  return { state, receivedId }
}

export async function copySmsCode(id: string): Promise<void> {
  if (!await window.autologin.smsRelay.copy(id)) throw new Error('SMS code unavailable')
}

export function SmsRelayCodeCard({ entry, locale, tr, onCopy, onDismiss }: {
  entry: SmsRelayEntry
  locale: string
  tr: (zh: string, en: string, tw: string) => string
  onCopy: () => Promise<void>
  onDismiss?: () => void
}): React.JSX.Element | null {
  const [code, setCode] = useState<string | null>()
  const [now, setNow] = useState(Date.now)
  const [attempt, setAttempt] = useState(0)
  const [copyState, setCopyState] = useState<'idle' | 'pending' | 'copied' | 'error'>('idle')
  const { id, expiresAt } = entry

  useEffect(() => {
    const remaining = expiresAt - Date.now()
    if (remaining <= 0) {
      setNow(Date.now())
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      setCode(undefined)
      setNow(Date.now())
    }, remaining)
    const readCode = window.autologin?.smsRelay?.readCode
    if (readCode) {
      void readCode(id).then((value) => {
        if (active && Date.now() < expiresAt) setCode(value)
      }, () => {
        if (active && Date.now() < expiresAt) setCode(null)
      })
    } else {
      setCode(null)
    }
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [id, expiresAt, attempt])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    if (copyState !== 'copied') return
    const timer = window.setTimeout(() => setCopyState('idle'), 1600)
    return () => window.clearTimeout(timer)
  }, [copyState])

  const remaining = Math.max(0, expiresAt - now)
  if (!remaining) return null
  const seconds = Math.ceil(remaining / 1000)
  const countdown = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  const countdownLabel = `${tr('剩余', 'Remaining', '剩餘')} ${Math.floor(seconds / 60)} ${tr('分', 'min', '分')} ${seconds % 60} ${tr('秒', 'sec', '秒')}`
  const progress = remaining / Math.max(1, expiresAt - entry.receivedAt)
  const copied = copyState === 'copied'
  return (
    <article className={`login-status-sms-card${copied ? ' is-copied' : ''}${seconds <= 30 ? ' is-expiring' : ''}`}>
      <div className="login-status-sms-card__meta">
        <strong>{entry.sender
          ? `${tr('发件人：', 'Sender: ', '寄件人：')}${entry.sender}${entry.source ? ` · ${entry.source}` : ''}`
          : entry.source || tr('短信验证码', 'SMS code', '簡訊驗證碼')}</strong>
        <span role="timer" aria-live="off" aria-label={countdownLabel}>
          {tr('剩余', 'Left', '剩餘')} <b>{countdown}</b>
        </span>
      </div>
      <time dateTime={new Date(entry.receivedAt).toISOString()}>
        {tr('收到于', 'Received at', '收到於')} {formatSmsTime(entry.receivedAt, locale)}
      </time>
      {code ? <code dir="ltr" className="login-status-sms-card__code">
        {code.length === 6 ? <><span>{code.slice(0, 3)}</span><span>{code.slice(3)}</span></> : code}
      </code> : code === null
        ? <button type="button" className="button button--ghost" onClick={() => {
          setCode(undefined)
          setAttempt((value) => value + 1)
        }}>{tr('读取失败 · 重试', 'Read failed · Retry', '讀取失敗 · 重試')}</button>
        : <span>{tr('正在读取…', 'Loading…', '正在讀取…')}</span>}
      <div className="login-status-sms-card__actions">
        <button type="button" className="button button--primary" disabled={copyState === 'pending'} onClick={() => {
          setCopyState('pending')
          void onCopy().then(() => setCopyState('copied'), () => setCopyState('error'))
        }}>
          {copied ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
          {copied ? tr('已复制', 'Copied', '已複製') : tr('复制验证码', 'Copy code', '複製驗證碼')}
        </button>
        {onDismiss && <button type="button" className="button button--ghost" aria-label={tr('隐藏此验证码', 'Hide this code', '隱藏此驗證碼')} onClick={onDismiss}>
          <X aria-hidden="true" size={16} />
        </button>}
      </div>
      <span role={copyState === 'error' ? 'alert' : 'status'} className={copyState === 'error' ? undefined : 'login-status-sms-card__announcement'}>
        {copied ? tr('已复制验证码。', 'Code copied.', '已複製驗證碼。') : copyState === 'error'
          ? tr('验证码已过期或无法复制。', 'Code expired or could not be copied.', '驗證碼已過期或無法複製。') : ''}
      </span>
      {(seconds === 30 || seconds === 10) && <span role="status" className="login-status-sms-card__announcement">{countdownLabel}</span>}
      <span className="login-status-sms-card__progress" aria-hidden="true">
        <span style={{ width: `${Math.min(1, progress) * 100}%` }} />
      </span>
    </article>
  )
}

export function SmsRelayNotification({ state, receivedId, notify }: {
  state?: SmsRelayState
  receivedId?: string
  notify: Notify
}): React.JSX.Element | null {
  const { tr, language } = useI18n()
  const [dismissedId, setDismissedId] = useState<string>()
  const [pausedKey, setPausedKey] = useState<string>()
  const entry = state?.entries.find((item) => item.id === receivedId)
  const visibleId = entry ? `${entry.id}:${entry.receivedAt}` : undefined
  const expiresAt = entry?.expiresAt

  useEffect(() => {
    if (!visibleId || expiresAt === undefined) return
    let timer: number | undefined
    const update = (): void => {
      window.clearTimeout(timer)
      if (document.visibilityState === 'visible' && document.hasFocus() && pausedKey !== visibleId) {
        timer = window.setTimeout(() => setDismissedId(visibleId), 8000)
      }
    }
    const expiry = window.setTimeout(() => setDismissedId(visibleId), Math.max(0, expiresAt - Date.now()))
    window.addEventListener('focus', update)
    window.addEventListener('blur', update)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(expiry)
      window.removeEventListener('focus', update)
      window.removeEventListener('blur', update)
      document.removeEventListener('visibilitychange', update)
    }
  }, [visibleId, expiresAt, pausedKey])

  if (!entry || visibleId === dismissedId || entry.expiresAt <= Date.now()) return null
  return <Toast key={visibleId} bottomRight onClose={() => setDismissedId(visibleId)}
    onPauseChange={(paused) => setPausedKey(paused ? visibleId : undefined)} toast={{
    id: entry.receivedAt,
    kind: 'info',
    message: `${tr('收到短信验证码', 'SMS code received', '收到簡訊驗證碼')} · ${[entry.source || entry.sender, formatSmsTime(entry.receivedAt, language)].filter(Boolean).join(' · ')}`,
    actions: [{
      label: tr('复制验证码', 'Copy code', '複製驗證碼'),
      onClick: () => void copySmsCode(entry.id).then(
        () => notify('success', tr('已复制验证码。', 'Code copied.', '已複製驗證碼。')),
        () => notify('error', tr('验证码已过期或无法复制。', 'Code expired or could not be copied.', '驗證碼已過期或無法複製。'))
      )
    }]
  }} />
}
