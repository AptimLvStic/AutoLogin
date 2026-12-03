import { DEFAULT_OTP_CONFIG } from './types'
import type { OtpAlgorithm, OtpConfig, OtpDigits, OtpPeriod } from './types'

/**
 * OTP 兼容层的公共约定。
 *
 * 两条硬规则：
 * 1. 参数越界不再「夹回默认值」——夹回去会让界面显示"已导入"，而算出来的码是错的；
 * 2. 算不了的协议（Steam、HOTP）必须明确拒绝，绝不能按 TOTP 硬算出一个数字码。
 */
export type OtpIssueCode =
  | 'unsupported-protocol'
  | 'unsupported-parameter'
  | 'invalid-secret'
  | 'unknown-format'

/** 一条「为什么没算」的说明，detail 直接给用户看。 */
export interface OtpIssue {
  code: OtpIssueCode
  detail: string
}

/** 带 code 的解析错误：UI 可以把 code 当分类、把 message 当提示。 */
export class OtpCompatError extends Error {
  readonly code: OtpIssueCode

  constructor(issue: OtpIssue) {
    super(issue.detail)
    this.name = 'OtpCompatError'
    this.code = issue.code
  }
}

export const OTP_ALGORITHMS: OtpAlgorithm[] = ['SHA1', 'SHA256', 'SHA512']
export const OTP_DIGITS: OtpDigits[] = [6, 7, 8]
export const OTP_PERIODS: OtpPeriod[] = [15, 30, 60]

/** SHA-1 / sha1 / SHA_256 这类写法统一成 SHA1 / SHA256 / SHA512；认不出返回 null。 */
export function normalizeAlgorithm(raw: unknown): OtpAlgorithm | null {
  if (typeof raw !== 'string') return null
  const compact = raw.trim().toUpperCase().replace(/[\s_-]/g, '')
  if (compact === 'SHA1' || compact === 'SHA256' || compact === 'SHA512') {
    return compact as OtpAlgorithm
  }
  return null
}

/** 发行方或标签的冒号前是 Steam（含 Steam:alice 这种只写在标签里的写法）。 */
export function isSteamIssuer(value: string | null | undefined): boolean {
  if (!value) return false
  const head = value.split(':')[0]?.trim().toLowerCase() ?? ''
  return head === 'steam'
}

export function steamIssue(): OtpIssue {
  return {
    code: 'unsupported-protocol',
    detail:
      '这是 Steam Guard 令牌：5 位字母码、Base64 密钥，和标准 TOTP 算法不同。当前版本不会生成数字码，请继续用 Steam App 查看。'
  }
}

/** 参数来源可能是一段没校验过的文本（otpauth 链接、验证器 JSON），所以这里按 unknown 收。 */
export interface OtpConfigInput {
  algorithm?: unknown
  digits?: unknown
  period?: unknown
}

/**
 * 校验并补齐参数：只有「没写」才用默认值，写了但不支持一律报错。
 * 报错信息里带上是哪一项、支持哪些值，方便界面直接展示。
 */
export function resolveOtpConfig(input: OtpConfigInput = {}): OtpConfig {
  const algorithm =
    input.algorithm === undefined ? DEFAULT_OTP_CONFIG.algorithm : normalizeAlgorithm(input.algorithm)
  if (!algorithm) {
    throw new OtpCompatError({
      code: 'unsupported-parameter',
      detail: `不支持该 OTP 算法：${String(input.algorithm)}（支持 SHA-1 / SHA-256 / SHA-512）`
    })
  }
  const digits = input.digits === undefined ? DEFAULT_OTP_CONFIG.digits : Number(input.digits)
  if (!OTP_DIGITS.includes(digits as OtpDigits)) {
    throw new OtpCompatError({
      code: 'unsupported-parameter',
      detail: `OTP 验证码位数只支持 6、7 或 8 位（收到 ${String(input.digits)}）`
    })
  }
  const period = input.period === undefined ? DEFAULT_OTP_CONFIG.period : Number(input.period)
  if (!OTP_PERIODS.includes(period as OtpPeriod)) {
    throw new OtpCompatError({
      code: 'unsupported-parameter',
      detail: `OTP 刷新周期只支持 15、30 或 60 秒（收到 ${String(input.period)} 秒）`
    })
  }
  return {
    algorithm,
    digits: digits as OtpDigits,
    period: period as OtpPeriod,
    type: 'totp'
  }
}

export interface OtpLinkInfo {
  /** 链接里原样的密钥（可能是 Base32，也可能是 Base64，交给调用方转换）。 */
  secret: string
  issuer?: string
  label?: string
  config: OtpConfig
}

export type OtpLinkResult = { ok: true; info: OtpLinkInfo } | { ok: false; issue: OtpIssue }

/**
 * 解析 otpauth:// 链接。Steam / HOTP / 参数越界都在这里拦下，
 * 这样主进程和渲染层用的是同一套判断，不会一边拒绝一边假装支持。
 */
export function parseOtpauthLink(raw: string): OtpLinkResult {
  const trimmed = raw.trim()
  if (!/^otpauth:\/\//i.test(trimmed)) {
    return { ok: false, issue: { code: 'unknown-format', detail: '这不是 otpauth 链接' } }
  }
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    return { ok: false, issue: { code: 'invalid-secret', detail: 'otpauth 链接格式不正确' } }
  }
  const type = url.host.toLowerCase()
  if (type === 'steam') return { ok: false, issue: steamIssue() }
  if (type === 'hotp') {
    return {
      ok: false,
      issue: {
        code: 'unsupported-protocol',
        detail: '这是计数器（HOTP）令牌，当前版本只支持基于时间的 TOTP，不会生成错误的动态码。'
      }
    }
  }
  if (type !== 'totp') {
    return {
      ok: false,
      issue: {
        code: 'unsupported-protocol',
        detail: `otpauth 链接类型必须是 totp（收到 ${type || '空'}）`
      }
    }
  }
  const secret = url.searchParams.get('secret') ?? ''
  if (!secret) {
    return { ok: false, issue: { code: 'invalid-secret', detail: 'otpauth 链接中缺少 secret 参数' } }
  }
  let issuer = url.searchParams.get('issuer') ?? undefined
  let label: string | undefined
  const rawLabel = url.pathname.replace(/^\/+/, '')
  try {
    label = decodeURIComponent(rawLabel) || undefined
  } catch {
    label = rawLabel || undefined
  }
  // Steam 的二维码经常写成 otpauth://totp/Steam:alice，协议是 totp 但算法不是。
  if (isSteamIssuer(issuer) || isSteamIssuer(label)) {
    return { ok: false, issue: steamIssue() }
  }
  // 没有 issuer 时，标签里的 "平台:账号" 就是平台名，不要整串当成标签。
  if (!issuer && label && label.includes(':')) {
    const [head, ...rest] = label.split(':')
    const tail = rest.join(':').trim()
    if (head?.trim() && tail) {
      issuer = head.trim()
      label = tail
    }
  }
  const digitsParam = url.searchParams.get('digits')
  const periodParam = url.searchParams.get('period')
  try {
    const config = resolveOtpConfig({
      algorithm: url.searchParams.get('algorithm') ?? undefined,
      digits: digitsParam === null ? undefined : Number(digitsParam),
      period: periodParam === null ? undefined : Number(periodParam)
    })
    return { ok: true, info: { secret, issuer, label, config } }
  } catch (error) {
    if (error instanceof OtpCompatError) {
      return { ok: false, issue: { code: error.code, detail: error.message } }
    }
    throw error
  }
}
