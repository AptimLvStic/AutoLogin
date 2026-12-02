import { DEFAULT_OTP_CONFIG } from './types'
import type { OtpAlgorithm, OtpConfig, OtpDigits } from './types'

/** 一个从二维码里解析出来的令牌，字段和 otpauth:// 链接一一对应。 */
export interface OtpQrToken {
  secret: string
  issuer?: string
  label?: string
  config: OtpConfig
  /** HOTP 才有计数器；TOTP 不写。 */
  counter?: number
}

export type OtpQrPayload =
  | { kind: 'otpauth'; url: string }
  | { kind: 'migration'; tokens: OtpQrToken[]; skipped: number }

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const MIGRATION_ALGORITHMS: Record<number, OtpAlgorithm | null> = {
  1: 'SHA1',
  2: 'SHA256',
  3: 'SHA512',
  4: null
}
const MIGRATION_DIGITS: Record<number, OtpDigits> = { 1: 6, 2: 8 }

function normalizeBase64(value: string): string {
  const trimmed = value.trim().replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/')
  const padding = trimmed.length % 4
  return padding === 0 ? trimmed : trimmed + '='.repeat(4 - padding)
}

function decodeBase64(value: string): Uint8Array {
  const normalized = normalizeBase64(value)
  const atobFn = (globalThis as { atob?: (input: string) => string }).atob
  if (typeof atobFn === 'function') {
    const binary = atobFn(normalized)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    return bytes
  }
  const buffer = (globalThis as { Buffer?: { from: (input: string, encoding: string) => Uint8Array } })
    .Buffer
  if (buffer) return new Uint8Array(buffer.from(normalized, 'base64'))
  throw new Error('当前环境无法解码 Base64')
}

function readVarint(bytes: Uint8Array, start: number): { value: number; next: number } {
  let result = 0
  let shift = 0
  let index = start
  while (index < bytes.length) {
    const byte = bytes[index] ?? 0
    result += (byte & 0x7f) * 2 ** shift
    index += 1
    if ((byte & 0x80) === 0) return { value: result, next: index }
    shift += 7
    if (shift > 63) break
  }
  throw new Error('Google 身份验证器导出数据已损坏')
}

interface ProtobufField {
  field: number
  wire: number
  bytes?: Uint8Array
  value?: number
}

function readFields(bytes: Uint8Array): ProtobufField[] {
  const fields: ProtobufField[] = []
  let index = 0
  while (index < bytes.length) {
    const key = readVarint(bytes, index)
    index = key.next
    const field = Math.floor(key.value / 8)
    const wire = key.value % 8
    if (wire === 0) {
      const int = readVarint(bytes, index)
      fields.push({ field, wire, value: int.value })
      index = int.next
      continue
    }
    if (wire === 2) {
      const length = readVarint(bytes, index)
      index = length.next
      const end = index + length.value
      if (end > bytes.length) throw new Error('Google 身份验证器导出数据已损坏')
      fields.push({ field, wire, bytes: bytes.subarray(index, end) })
      index = end
      continue
    }
    if (wire === 1) {
      index += 8
      continue
    }
    if (wire === 5) {
      index += 4
      continue
    }
    throw new Error('Google 身份验证器导出数据已损坏')
  }
  return fields
}

function base32Of(bytes: Uint8Array): string {
  let bits = 0
  let accumulator = 0
  let output = ''
  for (const byte of bytes) {
    accumulator = (accumulator << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      output += BASE32_ALPHABET[(accumulator >>> bits) & 0x1f]
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(accumulator << (5 - bits)) & 0x1f]
  return output
}

function textOf(bytes: Uint8Array | undefined): string | undefined {
  if (!bytes || bytes.length === 0) return undefined
  const decoded = new TextDecoder().decode(bytes).trim()
  return decoded || undefined
}

function parseParameters(bytes: Uint8Array): { token: OtpQrToken | null; reason?: 'hotp' | 'md5' | 'empty' } {
  const fields = readFields(bytes)
  let secret = ''
  let label: string | undefined
  let issuer: string | undefined
  let algorithm: OtpAlgorithm | null = 'SHA1'
  let digits: OtpDigits = 6
  let type = 2
  let counter: number | undefined
  for (const field of fields) {
    if (field.field === 1 && field.bytes) secret = base32Of(field.bytes)
    else if (field.field === 2) label = textOf(field.bytes)
    else if (field.field === 3) issuer = textOf(field.bytes)
    else if (field.field === 4 && typeof field.value === 'number') {
      algorithm = field.value in MIGRATION_ALGORITHMS ? MIGRATION_ALGORITHMS[field.value] ?? null : 'SHA1'
    } else if (field.field === 5 && typeof field.value === 'number') {
      digits = MIGRATION_DIGITS[field.value] ?? 6
    } else if (field.field === 6 && typeof field.value === 'number') type = field.value
    else if (field.field === 7 && typeof field.value === 'number') counter = field.value
  }
  if (!secret) return { token: null, reason: 'empty' }
  if (type === 1) return { token: null, reason: 'hotp' }
  if (!algorithm) return { token: null, reason: 'md5' }
  return {
    token: {
      secret,
      issuer,
      label,
      config: { ...DEFAULT_OTP_CONFIG, algorithm, digits },
      ...(counter === undefined ? {} : { counter })
    }
  }
}

/** 解析 Google 身份验证器「导出账号」生成的 otpauth-migration://offline?data=… 二维码内容。 */
export function parseOtpMigration(text: string): { tokens: OtpQrToken[]; skipped: number } {
  const trimmed = text.trim()
  const match = /^otpauth-migration:\/\/[^?]*\?(.*)$/i.exec(trimmed)
  if (!match) throw new Error('这不是 Google 身份验证器的导出链接')
  const query = match[1] ?? ''
  let data = ''
  try {
    data = new URLSearchParams(query).get('data') ?? ''
  } catch {
    data = ''
  }
  if (!data) {
    const rawMatch = /(?:^|&)data=([^&]+)/i.exec(query)
    data = rawMatch?.[1] ? decodeURIComponent(rawMatch[1]) : ''
  }
  if (!data) throw new Error('Google 身份验证器导出链接里没有数据')

  const payload = decodeBase64(data)
  const fields = readFields(payload)
  const tokens: OtpQrToken[] = []
  let skipped = 0
  for (const field of fields) {
    if (field.field !== 1 || !field.bytes) continue
    const parsed = parseParameters(field.bytes)
    if (parsed.token) tokens.push(parsed.token)
    else skipped += 1
  }
  if (tokens.length === 0) {
    throw new Error(
      skipped > 0
        ? '导出的令牌都不是标准 TOTP（含计数器或 MD5 令牌），暂不支持'
        : 'Google 身份验证器导出链接里没有令牌'
    )
  }
  return { tokens, skipped }
}

/**
 * 阿里云 MFA 这类 App 导出的是 Base64 原始密钥（形如 "ae\u00a4k\u00b67..." 的随机字节），
 * 而 OTP 生成只认 Base32，所以这里先解码再转 Base32 保存。
 */
function base64SecretToBase32(value: string): string | null {
  const raw = value.trim()
  if (raw.length < 16) return null
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) return null
  try {
    const bytes = decodeBase64(raw)
    if (bytes.length < 10) return null
    return base32Of(bytes)
  } catch {
    return null
  }
}

/**
 * 校验/规整一个密钥：标准 Base32 原样返回；阿里云 MFA 这类 Base64 原始字节会先转成 Base32。
 * 不是可用密钥时返回 null，交给调用方决定报什么错。
 */
export function normalizeOtpSecretValue(value: string): string | null {
  const compact = value
    .replace(/[\s-]+/g, '')
    .replace(/=+$/, '')
    .toUpperCase()
  if (!compact) return null
  if (/^[A-Z2-7]+$/.test(compact)) return compact
  return base64SecretToBase32(value)
}

function stringField(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

/**
 * 阿里云 App（以及不少国产验证器）导出的是 JSON 文件，形如
 * [{ "time": 1778736474781, "accountName": "Aliyun:anquan@1038...", "secret": "JBSWY3DP..." }]
 * accountName 里的冒号前是发行方，冒号后是账号。
 */
export function parseAuthenticatorJson(text: string): { tokens: OtpQrToken[]; skipped: number } | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  const entries = Array.isArray(parsed) ? parsed : [parsed]
  const tokens: OtpQrToken[] = []
  let skipped = 0
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') {
      skipped += 1
      continue
    }
    const record = entry as Record<string, unknown>
    const rawSecret = stringField(record, ['secret', 'Secret', 'key', 'Key'])
    const secret = rawSecret ? normalizeOtpSecretValue(rawSecret) : null
    if (!secret) {
      skipped += 1
      continue
    }
    const accountName = stringField(record, ['accountName', 'account', 'label', 'name', 'Account'])
    const explicitIssuer = stringField(record, ['issuer', 'Issuer', 'service'])
    let issuer = explicitIssuer
    let label = accountName
    if (accountName && accountName.includes(':')) {
      const [head, ...rest] = accountName.split(':')
      const tail = rest.join(':').trim()
      if (head && tail) {
        issuer = issuer ?? head.trim()
        label = tail
      }
    }
    tokens.push({
      secret,
      ...(issuer ? { issuer } : {}),
      ...(label ? { label } : {}),
      config: { ...DEFAULT_OTP_CONFIG }
    })
  }
  if (tokens.length === 0) return null
  return { tokens, skipped }
}

/** 二维码 / 导出文本的统一入口：otpauth://、Google 导出码、验证器导出的 JSON 文件都走这里。 */
export function decodeOtpQrText(text: string): OtpQrPayload | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (/^otpauth:\/\//i.test(trimmed)) return { kind: 'otpauth', url: trimmed }
  if (/^otpauth-migration:\/\//i.test(trimmed)) {
    const { tokens, skipped } = parseOtpMigration(trimmed)
    return { kind: 'migration', tokens, skipped }
  }
  const fromJson = parseAuthenticatorJson(trimmed)
  if (fromJson) return { kind: 'migration', tokens: fromJson.tokens, skipped: fromJson.skipped }
  return null
}
