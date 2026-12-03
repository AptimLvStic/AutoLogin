import { OtpCompatError, isSteamIssuer, normalizeAlgorithm, parseOtpauthLink, resolveOtpConfig, steamIssue } from './otp-params'
import type { OtpIssue } from './otp-params'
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

/**
 * 解析结果。算不了的令牌不再"看起来导入成功"：
 * 要么进 tokens，要么进 issues（附带为什么算不了）。
 */
export type OtpQrPayload =
  | { kind: 'otpauth'; url: string }
  | { kind: 'migration'; tokens: OtpQrToken[]; skipped: number; issues: OtpIssue[] }
  | { kind: 'unsupported'; issues: OtpIssue[] }

export interface OtpQrParseResult {
  tokens: OtpQrToken[]
  skipped: number
  issues: OtpIssue[]
}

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

function parseParameters(bytes: Uint8Array): { token: OtpQrToken | null; issue?: OtpIssue } {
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
      algorithm = field.value in MIGRATION_ALGORITHMS ? MIGRATION_ALGORITHMS[field.value] ?? null : null
    } else if (field.field === 5 && typeof field.value === 'number') {
      digits = MIGRATION_DIGITS[field.value] ?? 6
    } else if (field.field === 6 && typeof field.value === 'number') type = field.value
    else if (field.field === 7 && typeof field.value === 'number') counter = field.value
  }
  if (!secret) {
    return {
      token: null,
      issue: { code: 'invalid-secret', detail: '导出数据里有一个令牌没有密钥，已跳过。' }
    }
  }
  if (type === 1 || counter !== undefined) {
    return {
      token: null,
      issue: {
        code: 'unsupported-protocol',
        detail: '有一个令牌是计数器（HOTP）类型，当前版本只支持基于时间的 TOTP，已跳过。'
      }
    }
  }
  if (!algorithm) {
    return {
      token: null,
      issue: {
        code: 'unsupported-parameter',
        detail: '有一个令牌用了 MD5 等不支持的算法，已跳过。'
      }
    }
  }
  return {
    token: {
      secret,
      issuer,
      label,
      config: { algorithm, digits, period: 30, type: 'totp' }
    }
  }
}

/** 解析 Google 身份验证器「导出账号」生成的 otpauth-migration://offline?data=… 二维码内容。 */
export function parseOtpMigration(text: string): OtpQrParseResult {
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
  const issues: OtpIssue[] = []
  let skipped = 0
  for (const field of fields) {
    if (field.field !== 1 || !field.bytes) continue
    const parsed = parseParameters(field.bytes)
    if (parsed.token) tokens.push(parsed.token)
    else {
      skipped += 1
      if (parsed.issue) issues.push(parsed.issue)
    }
  }
  if (tokens.length === 0) {
    throw new OtpCompatError(
      issues[0] ?? {
        code: 'unknown-format',
        detail: 'Google 身份验证器导出链接里没有令牌'
      }
    )
  }
  return { tokens, skipped, issues }
}

/**
 * 阿里云 MFA 这类 App 导出的是 Base64 原始密钥（随机字节），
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function stringField(record: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return undefined
}

function numberField(record: Record<string, unknown>, keys: string[]): number | undefined {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === 'number' && Number.isFinite(value)) return value
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
      return Number(value)
    }
  }
  return undefined
}

const SECRET_KEYS = ['secret', 'Secret', 'key', 'Key', 'otpSecret', 'OtpSecret']
const ISSUER_KEYS = ['issuer', 'Issuer', 'service', 'Service', 'platform', 'Platform']
const LABEL_KEYS = ['accountName', 'account', 'Account', 'label', 'Label', 'name', 'Name', 'username']
const ALGORITHM_KEYS = ['algorithm', 'Algorithm', 'algo', 'Algo']
const DIGITS_KEYS = ['digits', 'Digits']
const PERIOD_KEYS = ['period', 'Period']
const TYPE_KEYS = ['type', 'Type', 'tokenType', 'TokenType']
const COUNTER_KEYS = ['counter', 'Counter']

interface EntryResult {
  token: OtpQrToken | null
  issue?: OtpIssue
  sawSecret: boolean
}

function parseJsonEntry(record: Record<string, unknown>): EntryResult {
  // Aegis 把参数放在 entries[].info，2FAS 放在 services[].otp，这里统一摊平。
  const merged: Record<string, unknown> = { ...record }
  for (const nestedKey of ['info', 'otp', 'otpInfo']) {
    const nested = record[nestedKey]
    if (isRecord(nested)) Object.assign(merged, nested)
  }
  const rawSecret = stringField(merged, SECRET_KEYS)
  const sawSecret = Boolean(rawSecret)
  const typeText = (stringField(merged, TYPE_KEYS) ?? '').toUpperCase()
  const accountName = stringField(merged, LABEL_KEYS)
  const explicitIssuer = stringField(merged, ISSUER_KEYS)
  const steamLike =
    isSteamIssuer(explicitIssuer) ||
    isSteamIssuer(accountName) ||
    isSteamIssuer(stringField(merged, ['label', 'Label'])) ||
    typeText.includes('STEAM')
  if (steamLike) {
    return { token: null, issue: steamIssue(), sawSecret }
  }
  if (typeText.includes('HOTP') || numberField(merged, COUNTER_KEYS) !== undefined) {
    return {
      token: null,
      sawSecret,
      issue: {
        code: 'unsupported-protocol',
        detail: '这个令牌是计数器（HOTP）类型，当前版本只支持基于时间的 TOTP，已跳过。'
      }
    }
  }
  if (!rawSecret) {
    return {
      token: null,
      sawSecret: false,
      issue: { code: 'invalid-secret', detail: '这个条目里没有找到密钥字段，已跳过。' }
    }
  }
  const secret = normalizeOtpSecretValue(rawSecret)
  if (!secret) {
    return {
      token: null,
      sawSecret,
      issue: { code: 'invalid-secret', detail: '这个条目的密钥不是有效的 Base32 / Base64 字符串，已跳过。' }
    }
  }
  // 认不出的算法名要原样交给校验层报错，不能在这里退回默认 SHA1。
  const rawAlgorithm = stringField(merged, ALGORITHM_KEYS)
  const algorithmInput = rawAlgorithm === undefined ? undefined : normalizeAlgorithm(rawAlgorithm) ?? rawAlgorithm
  let config: OtpConfig
  try {
    config = resolveOtpConfig({
      algorithm: algorithmInput,
      digits: numberField(merged, DIGITS_KEYS),
      period: numberField(merged, PERIOD_KEYS)
    })
  } catch (error) {
    return {
      token: null,
      sawSecret,
      issue:
        error instanceof OtpCompatError
          ? { code: error.code, detail: error.message }
          : { code: 'unsupported-parameter', detail: '这个令牌的参数无法识别，已跳过。' }
    }
  }
  let issuer = explicitIssuer
  let label = accountName
  if (accountName && accountName.includes(':')) {
    const [head, ...rest] = accountName.split(':')
    const tail = rest.join(':').trim()
    if (head?.trim() && tail) {
      issuer = issuer ?? head.trim()
      label = tail
    }
  }
  return {
    sawSecret,
    token: {
      secret,
      ...(issuer ? { issuer } : {}),
      ...(label ? { label } : {}),
      config
    }
  }
}

function unsupportedStructureIssue(parsed: unknown): OtpIssue | null {
  if (!isRecord(parsed)) return null
  if (Array.isArray(parsed.items)) {
    return {
      code: 'unknown-format',
      detail:
        '这是 Bitwarden 导出的 JSON：验证器密钥存在条目里的 otpauth 链接中。请在 Bitwarden 里复制该链接后粘贴，当前版本不直接读取这种结构。'
    }
  }
  if (Array.isArray(parsed.services)) {
    return {
      code: 'unknown-format',
      detail: '这是 2FAS 导出的 JSON，当前版本还不支持这种结构。请改用 otpauth 链接或二维码截图导入。'
    }
  }
  return null
}

function entriesOf(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed
  if (isRecord(parsed)) {
    if (Array.isArray(parsed.entries)) return parsed.entries
    // 单个对象也当一条令牌（有些 App 只导出一个）。
    return [parsed]
  }
  return null
}

/**
 * 验证器导出的 JSON：阿里云 MFA（扁平 accountName/secret）、Aegis（entries[].info）、
 * andOTP（大写 TOTP + algorithm/digits/period）都能读；
 * Bitwarden / 2FAS 这类结构明确告诉用户"暂不支持"，而不是当成没识别。
 */
export function parseAuthenticatorJson(text: string): OtpQrParseResult | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return null
  }
  const structureIssue = unsupportedStructureIssue(parsed)
  if (structureIssue) {
    return { tokens: [], skipped: 0, issues: [structureIssue] }
  }
  const entries = entriesOf(parsed)
  if (!entries) return null
  const tokens: OtpQrToken[] = []
  const issues: OtpIssue[] = []
  let skipped = 0
  let sawAnySecret = false
  for (const entry of entries) {
    if (!isRecord(entry)) continue
    const result = parseJsonEntry(entry)
    if (result.sawSecret) sawAnySecret = true
    if (result.token) tokens.push(result.token)
    else {
      skipped += 1
      if (result.issue) issues.push(result.issue)
    }
  }
  // 一条密钥字段都没有，说明这不是验证器的导出文件，交回上层当作"没识别"。
  if (!sawAnySecret && tokens.length === 0) return null
  return { tokens, skipped, issues }
}

/** 二维码 / 导出文本的统一入口：otpauth://、Google 导出码、验证器导出的 JSON 文件都走这里。 */
export function decodeOtpQrText(text: string): OtpQrPayload | null {
  const trimmed = text.trim()
  if (!trimmed) return null
  if (/^otpauth:\/\//i.test(trimmed)) {
    const result = parseOtpLinkPayload(trimmed)
    if (result) return result
    return { kind: 'otpauth', url: trimmed }
  }
  if (/^otpauth-migration:\/\//i.test(trimmed)) {
    const { tokens, skipped, issues } = parseOtpMigration(trimmed)
    return { kind: 'migration', tokens, skipped, issues }
  }
  const fromJson = parseAuthenticatorJson(trimmed)
  if (fromJson) {
    return { kind: 'migration', tokens: fromJson.tokens, skipped: fromJson.skipped, issues: fromJson.issues }
  }
  return null
}

/** 链接能在导入阶段就判断出问题（Steam / HOTP / 参数越界）时，直接返回可读的原因。 */
function parseOtpLinkPayload(link: string): OtpQrPayload | null {
  const result = parseOtpauthLink(link)
  if (result.ok) return null
  return { kind: 'unsupported', issues: [result.issue] }
}
