import { useEffect, useState } from 'react'
import type { OtpCode, OtpConfig } from '@shared/types'

/** 动态码的取值来源：账号库、统一账号，或编辑中尚未保存的密钥。 */
export type OtpLiveTarget = {
  accountId?: string
  identityId?: string
  /** 编辑态刚粘贴的密钥，只走只读预览接口，不落盘。 */
  secret?: string
  config?: OtpConfig
}

function readCode(target: OtpLiveTarget): Promise<OtpCode> {
  if (target.secret) return window.autologin.accounts.previewOtp(target.secret, target.config)
  if (target.accountId) return window.autologin.accounts.getOtp(target.accountId)
  return window.autologin.identities.getOtp(target.identityId ?? '')
}

/**
 * 取一次动态码，剩余秒数本地每秒自减，只在周期归零时才再走 IPC（和抽屉里的逻辑一致）。
 * 编辑态输入到一半的密钥必然解析失败，失败后停在这一轮不重试，等密钥变化再试。
 */
export function useLiveOtpState(target: OtpLiveTarget, active = true): {
  code: OtpCode | null
  status: 'hidden' | 'loading' | 'ready' | 'error'
} {
  const { accountId = '', identityId = '', secret = '', config } = target
  const configKey = config ? JSON.stringify(config) : ''
  const [code, setCode] = useState<OtpCode | null>(null)
  const [hasError, setHasError] = useState(false)

  useEffect(() => {
    setHasError(false)
    if (!active || (!accountId && !identityId && !secret)) {
      setCode(null)
      return
    }
    setCode(null)
    let cancelled = false
    let expiresAt = 0
    let failed = false
    let busy = false

    const load = async (): Promise<void> => {
      if (busy || failed) return
      busy = true
      try {
        const next = await readCode({ accountId, identityId, secret, config })
        if (cancelled) return
        if (!next?.code) throw new Error('OTP unavailable')
        expiresAt = Date.now() + Math.max(1, next.remaining) * 1000
        setHasError(false)
        setCode(next)
      } catch {
        if (cancelled) return
        setCode(null)
        setHasError(true)
        if (secret) failed = true
      } finally {
        busy = false
      }
    }

    const delay = window.setTimeout(() => void load(), secret ? 320 : 0)
    const timer = window.setInterval(() => {
      if (failed) return
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000))
      setCode((current) => (current && current.remaining !== remaining ? { ...current, remaining } : current))
      if (remaining <= 0) void load()
    }, 1000)

    return () => {
      cancelled = true
      window.clearTimeout(delay)
      window.clearInterval(timer)
    }
  }, [active, accountId, configKey, identityId, secret])

  if (!active || (!accountId && !identityId && !secret)) return { code: null, status: 'hidden' }
  if (code) return { code, status: 'ready' }
  return { code: null, status: hasError ? 'error' : 'loading' }
}

export function useLiveOtp(target: OtpLiveTarget, active = true): OtpCode | null {
  return useLiveOtpState(target, active).code
}

/** 6 位写成 123 456、8 位写成 1234 5678，和抽屉里的动态码排版一致。 */
export function formatOtpDigits(value: string): string {
  const digits = value.replace(/\s+/g, '')
  if (digits.length <= 4) return digits
  const half = Math.ceil(digits.length / 2)
  return digits.slice(0, half) + ' ' + digits.slice(half)
}

export function OtpRing({
  remaining,
  period,
  size = 14
}: {
  remaining: number
  period: number
  size?: number
}): React.JSX.Element {
  const stroke = 2
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const ratio = Math.max(0, Math.min(1, remaining / Math.max(1, period)))
  return (
    <svg
      className={'otp-live__ring' + (remaining <= 5 ? ' is-expiring' : '')}
      width={size}
      height={size}
      viewBox={'0 0 ' + size + ' ' + size}
      aria-hidden="true"
    >
      <circle
        className="otp-live__ring-track"
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
      />
      <circle
        className="otp-live__ring-value"
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        strokeWidth={stroke}
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - ratio)}
        strokeLinecap="round"
        transform={'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')'}
      />
    </svg>
  )
}

/**
 * 行内动态码：账号表、统一账号卡都用这一颗，带倒计时环，点一下复制。
 * 拿不到码（库锁定、密钥未填完）时显示占位点，避免整块徽标跳来跳去。
 */
export function OtpLiveCode({
  target,
  onCopy,
  className = '',
  ariaLabel,
  revealLabel,
  hideLabel,
  active = true,
  label,
  masked = false
}: {
  target: OtpLiveTarget
  onCopy?: () => void
  className?: string
  ariaLabel?: string
  revealLabel?: string
  hideLabel?: string
  active?: boolean
  /** 徽标前缀，用来说明这串数字是两步验证动态码（账号表、统一账号卡带，弹窗里贴着「两步验证」就不带）。 */
  label?: string
  masked?: boolean
}): React.JSX.Element {
  const [revealed, setRevealed] = useState(false)
  const code = useLiveOtp(target, active && (!revealLabel || revealed))
  useEffect(() => {
    if (!revealed) return
    const timer = window.setTimeout(() => setRevealed(false), 10000)
    return () => window.clearTimeout(timer)
  }, [revealed])
  const body = (
    <>
      {label ? <span className="otp-live__label">{label}</span> : null}
      <span className="otp-live__digits">{code && (!masked || revealed) ? formatOtpDigits(code.code) : '••• •••'}</span>
      <OtpRing remaining={code ? code.remaining : 1} period={code ? code.period : 30} />
    </>
  )
  const styles =
    'otp-live' +
    (code ? '' : ' is-pending') +
    (masked && !revealed ? ' is-masked' : '') +
    (className ? ' ' + className : '')
  if (!onCopy && !revealLabel) {
    return (
      <span className={styles}>
        {body}
      </span>
    )
  }
  return (
    <button
      type="button"
      className={styles}
      aria-label={revealed ? hideLabel ?? ariaLabel : revealLabel ?? ariaLabel}
      aria-description={revealLabel && revealed && code ? formatOtpDigits(code.code) : undefined}
      aria-pressed={revealLabel ? revealed : undefined}
      onClick={(event) => {
        event.stopPropagation()
        if (masked) setRevealed((current) => revealLabel ? !current : true)
        onCopy?.()
      }}
    >
      {body}
    </button>
  )
}
