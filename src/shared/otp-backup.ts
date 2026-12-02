import { normalizeOtpSecretValue } from './otp-qr'
import { DEFAULT_OTP_CONFIG } from './types'
import type { OtpAlgorithm, OtpConfig, OtpDigits, OtpPeriod } from './types'

export const OTP_BACKUP_FORMAT = 'autologin-otp-backup'
export const OTP_BACKUP_VERSION = 1

const ALGORITHMS: OtpAlgorithm[] = ['SHA1', 'SHA256', 'SHA512']
const DIGITS: OtpDigits[] = [6, 7, 8]
const PERIODS: OtpPeriod[] = [15, 30, 60]

export interface OtpBackupToken {
  issuer?: string
  label?: string
  siteUrl?: string
  username?: string
  secret: string
  config: OtpConfig
  accountId?: string
}

export interface OtpBackupFile {
  format: string
  version: number
  exportedAt: string
  tokens: OtpBackupToken[]
}

function normalizeConfig(partial: Partial<OtpConfig> | undefined): OtpConfig {
  const algorithm = String(partial?.algorithm ?? DEFAULT_OTP_CONFIG.algorithm).toUpperCase()
  const digits = Number(partial?.digits ?? DEFAULT_OTP_CONFIG.digits)
  const period = Number(partial?.period ?? DEFAULT_OTP_CONFIG.period)
  return {
    algorithm: ALGORITHMS.includes(algorithm as OtpAlgorithm)
      ? (algorithm as OtpAlgorithm)
      : DEFAULT_OTP_CONFIG.algorithm,
    digits: DIGITS.includes(digits as OtpDigits) ? (digits as OtpDigits) : DEFAULT_OTP_CONFIG.digits,
    period: PERIODS.includes(period as OtpPeriod) ? (period as OtpPeriod) : DEFAULT_OTP_CONFIG.period,
    type: 'totp'
  }
}

function cleanSecret(raw: string): string {
  return raw.replace(/[\s-]/g, '').toUpperCase()
}

/**
 * 解析备份里的密钥：Base32 直接用，阿里云 MFA 那样导出的 Base64 原始字节先转成 Base32，
 * 都不成立才算错——否则会把 Base64 原样存进去，生成验证码时才在界面上报错。
 */
function parseSecret(raw: unknown, index?: number): string {
  const value = typeof raw === 'string' ? raw.trim() : ''
  const normalized = normalizeOtpSecretValue(value)
  if (normalized) return normalized
  const prefix = typeof index === 'number' ? '第 ' + (index + 1) + ' 个令牌' : '备份'
  throw new Error(prefix + (value ? '的密钥不是有效的 Base32 / Base64 字符串' : '缺少密钥'))
}

function cleanText(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed : undefined
}

export function buildOtpAuthUri(token: OtpBackupToken): string {
  const issuer = cleanText(token.issuer)
  const account = cleanText(token.username) ?? cleanText(token.label) ?? issuer ?? 'AutoLogin'
  const path = encodeURIComponent(issuer ? issuer + ':' + account : account)
  const params = new URLSearchParams()
  params.set('secret', normalizeOtpSecretValue(token.secret) ?? cleanSecret(token.secret))
  params.set('algorithm', token.config.algorithm)
  params.set('digits', String(token.config.digits))
  params.set('period', String(token.config.period))
  if (issuer) params.set('issuer', issuer)
  return 'otpauth://totp/' + path + '?' + params.toString()
}

export function buildOtpBackup(
  tokens: OtpBackupToken[],
  exportedAt = new Date().toISOString()
): OtpBackupFile {
  return {
    format: OTP_BACKUP_FORMAT,
    version: OTP_BACKUP_VERSION,
    exportedAt,
    tokens: tokens.map((token) => ({
      ...token,
      secret: normalizeOtpSecretValue(token.secret) ?? cleanSecret(token.secret),
      config: normalizeConfig(token.config)
    }))
  }
}

export function serializeOtpBackup(
  tokens: OtpBackupToken[],
  exportedAt = new Date().toISOString()
): string {
  return JSON.stringify(buildOtpBackup(tokens, exportedAt), null, 2) + '\n'
}

function parseOtpauthLine(line: string): OtpBackupToken | null {
  const match = /^otpauth:\/\/totp\/([^?]*)\?(.*)$/i.exec(line)
  if (!match) return null
  const labelPart = decodeURIComponent(match[1] ?? '')
  const params = new URLSearchParams(match[2] ?? '')
  const secret = parseSecret(params.get('secret') ?? '')
  const issuer = cleanText(params.get('issuer')) ?? cleanText(labelPart.split(':')[0])
  const account = labelPart.includes(':')
    ? labelPart.slice(labelPart.indexOf(':') + 1)
    : labelPart
  return {
    issuer,
    label: cleanText(account) ?? issuer,
    username: cleanText(account),
    secret,
    config: normalizeConfig({
      algorithm: (params.get('algorithm') ?? undefined) as OtpAlgorithm | undefined,
      digits: Number(params.get('digits') ?? DEFAULT_OTP_CONFIG.digits) as OtpDigits,
      period: Number(params.get('period') ?? DEFAULT_OTP_CONFIG.period) as OtpPeriod
    })
  }
}

function coerceToken(raw: unknown, index: number): OtpBackupToken {
  if (typeof raw === 'string') {
    const parsed = parseOtpauthLine(raw.trim())
    if (parsed) return parsed
    const secret = parseSecret(raw, index)
    return { secret, config: normalizeConfig(undefined) }
  }
  if (!raw || typeof raw !== 'object') {
    throw new Error('第 ' + (index + 1) + ' 个令牌格式不正确')
  }
  const record = raw as Record<string, unknown>
  const secret = parseSecret(record.secret, index)
  return {
    issuer: cleanText(record.issuer),
    label: cleanText(record.label),
    siteUrl: cleanText(record.siteUrl),
    username: cleanText(record.username),
    secret,
    config: normalizeConfig(record.config as Partial<OtpConfig> | undefined),
    accountId: cleanText(record.accountId)
  }
}

export function parseOtpBackup(text: string): OtpBackupToken[] {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('备份文件是空的')
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    let parsed: unknown
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      throw new Error('备份文件不是有效的 JSON')
    }
    if (Array.isArray(parsed)) {
      if (parsed.length === 0) throw new Error('备份文件里没有令牌')
      return parsed.map((entry, index) => coerceToken(entry, index))
    }
    const record = parsed as Record<string, unknown>
    if (!Array.isArray(record.tokens)) {
      throw new Error('这不是 AutoLogin 的 OTP 令牌备份')
    }
    if (record.tokens.length === 0) throw new Error('备份文件里没有令牌')
    return record.tokens.map((entry, index) => coerceToken(entry, index))
  }
  const lines = trimmed
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
  const tokens: OtpBackupToken[] = []
  for (const line of lines) {
    const parsedToken = parseOtpauthLine(line)
    if (parsedToken) {
      tokens.push(parsedToken)
      continue
    }
    const normalized = normalizeOtpSecretValue(line)
    if (!normalized) continue
    tokens.push({ secret: normalized, config: normalizeConfig(undefined) })
  }
  if (tokens.length === 0) {
    throw new Error('备份文件里没有可识别的 OTP 令牌')
  }
  return tokens
}
