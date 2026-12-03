import { createHmac } from 'node:crypto'

import { normalizeOtpSecretValue } from '../shared/otp-qr'
import { OtpCompatError, parseOtpauthLink, resolveOtpConfig } from '../shared/otp-params'
import type { OtpCode, OtpConfig } from '../shared/types'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export interface OtpSecretInfo {
  secret: string
  issuer?: string
  label?: string
  config: OtpConfig
}

function decodeBase32(value: string): Buffer {
  let bits = 0
  let accumulator = 0
  const bytes: number[] = []
  for (const char of value) {
    const index = BASE32_ALPHABET.indexOf(char)
    if (index < 0) {
      throw new Error('OTP 密钥包含无效的 Base32 字符')
    }
    accumulator = (accumulator << 5) | index
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((accumulator >>> bits) & 0xff)
    }
  }
  return Buffer.from(bytes)
}

/**
 * 把用户输入（Base32 密钥 / Base64 密钥 / otpauth 链接）整理成可直接计算的结构。
 *
 * 和旧版的区别：参数不支持时抛错而不是悄悄换成默认值——夹回默认会算出错误的码，
 * 比明确报错危险得多。
 */
export function normalizeOtpSecret(raw: string, override?: Partial<OtpConfig>): OtpSecretInfo {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new OtpCompatError({ code: 'invalid-secret', detail: '请输入 OTP 密钥' })
  }
  const parsed = /^otpauth:\/\//i.test(trimmed) ? parseOtpauthLink(trimmed) : null
  if (parsed && !parsed.ok) {
    throw new OtpCompatError(parsed.issue)
  }
  const info = parsed && parsed.ok ? parsed.info : null
  const config = resolveOtpConfig({
    ...(info?.config ?? {}),
    ...(override ?? {})
  })
  const source = normalizeOtpSecretValue(info?.secret ?? trimmed)
  if (!source) {
    throw new OtpCompatError({
      code: 'invalid-secret',
      detail: 'OTP 密钥必须是 Base32 字符（A-Z、2-7），也可以是 Base64 密钥或 otpauth 链接'
    })
  }
  if (source.length < 8) {
    throw new OtpCompatError({ code: 'invalid-secret', detail: 'OTP 密钥至少需要 8 个字符' })
  }
  if (source.length > 256) {
    throw new OtpCompatError({ code: 'invalid-secret', detail: 'OTP 密钥不能超过 256 个字符' })
  }
  return {
    secret: source,
    issuer: info?.issuer,
    label: info?.label,
    config
  }
}

export function generateTotp(
  secret: string,
  at: number = Date.now(),
  config: Partial<OtpConfig> = {}
): OtpCode {
  const normalized = normalizeOtpSecret(secret, config)
  const resolved = normalized.config
  const key = decodeBase32(normalized.secret)
  const seconds = Math.floor(at / 1000)
  const counter = Math.floor(seconds / resolved.period)
  const remaining = resolved.period - (seconds % resolved.period)
  const counterBuffer = Buffer.alloc(8)
  counterBuffer.writeUInt32BE(Math.floor(counter / 0x100000000), 0)
  counterBuffer.writeUInt32BE(counter % 0x100000000, 4)
  const digest = createHmac(resolved.algorithm.toLowerCase(), key)
    .update(counterBuffer)
    .digest()
  const offset = (digest[digest.length - 1] ?? 0) & 0x0f
  const binary =
    (((digest[offset] ?? 0) & 0x7f) << 24) |
    (((digest[offset + 1] ?? 0) & 0xff) << 16) |
    (((digest[offset + 2] ?? 0) & 0xff) << 8) |
    ((digest[offset + 3] ?? 0) & 0xff)
  const code = String(binary % 10 ** resolved.digits).padStart(resolved.digits, '0')
  return {
    code,
    remaining,
    period: resolved.period,
    issuer: normalized.issuer,
    label: normalized.label,
    config: resolved
  }
}
