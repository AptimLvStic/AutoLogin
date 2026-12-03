import { Buffer } from 'node:buffer'
import { describe, expect, it } from 'vitest'

import { decodeOtpQrText, parseAuthenticatorJson, parseOtpMigration } from '../../src/shared/otp-qr'

function varint(value: number): number[] {
  const bytes: number[] = []
  let rest = value
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80)
    rest = Math.floor(rest / 0x80)
  }
  bytes.push(rest)
  return bytes
}

function lengthDelimited(field: number, payload: number[]): number[] {
  return [...varint(field * 8 + 2), ...varint(payload.length), ...payload]
}

function bytesField(field: number, value: Buffer): number[] {
  return [...varint(field * 8 + 2), ...varint(value.length), ...Array.from(value)]
}

function varintField(field: number, value: number): number[] {
  return [...varint(field * 8), ...varint(value)]
}

interface ParamInput {
  secret: Buffer
  name?: string
  issuer?: string
  algorithm?: number
  digits?: number
  type?: number
}

function encodeParam({ secret, name, issuer, algorithm = 1, digits = 1, type = 2 }: ParamInput): number[] {
  const parts: number[] = [...bytesField(1, secret)]
  if (name !== undefined) parts.push(...lengthDelimited(2, Array.from(Buffer.from(name, 'utf8'))))
  if (issuer !== undefined) parts.push(...lengthDelimited(3, Array.from(Buffer.from(issuer, 'utf8'))))
  parts.push(...varintField(4, algorithm), ...varintField(5, digits), ...varintField(6, type))
  return parts
}

function migrationUrl(params: ParamInput[]): string {
  const payload: number[] = []
  for (const param of params) payload.push(...lengthDelimited(1, encodeParam(param)))
  payload.push(...varintField(2, 1), ...varintField(3, params.length), ...varintField(4, 1))
  const data = encodeURIComponent(Buffer.from(payload).toString('base64'))
  return 'otpauth-migration://offline?data=' + data
}

const githubSecret = Buffer.from('github-totp-secret')
const gmailSecret = Buffer.from('gmail-totp-secret')

describe('otp qr payloads', () => {
  it('parses every token in a Google Authenticator export', () => {
    const url = migrationUrl([
      { secret: githubSecret, name: 'dev@example.com', issuer: 'GitHub' },
      { secret: gmailSecret, name: 'ops@example.com', issuer: 'Google' }
    ])
    const payload = decodeOtpQrText(url)
    expect(payload?.kind).toBe('migration')
    if (payload?.kind !== 'migration') return
    expect(payload.tokens).toHaveLength(2)
    expect(payload.skipped).toBe(0)
    expect(payload.tokens[0]?.issuer).toBe('GitHub')
    expect(payload.tokens[0]?.label).toBe('dev@example.com')
    expect(payload.tokens[0]?.secret).toBe('M5UXI2DVMIWXI33UOAWXGZLDOJSXI')
    expect(payload.tokens[1]?.issuer).toBe('Google')
    expect(payload.tokens[0]?.config).toEqual({ algorithm: 'SHA1', digits: 6, period: 30, type: 'totp' })
  })

  it('maps SHA256 and eight digit parameters', () => {
    const url = migrationUrl([{ secret: githubSecret, name: 'user', algorithm: 2, digits: 2 }])
    const { tokens } = parseOtpMigration(url)
    expect(tokens[0]?.config.algorithm).toBe('SHA256')
    expect(tokens[0]?.config.digits).toBe(8)
  })

  it('skips counter based and MD5 tokens', () => {
    const url = migrationUrl([
      { secret: githubSecret, name: 'totp' },
      { secret: gmailSecret, name: 'hotp', type: 1 },
      { secret: gmailSecret, name: 'md5', algorithm: 4 }
    ])
    const { tokens, skipped } = parseOtpMigration(url)
    expect(tokens).toHaveLength(1)
    expect(skipped).toBe(2)
  })

  it('rejects a payload without any usable token', () => {
    const url = migrationUrl([{ secret: githubSecret, name: 'hotp', type: 1 }])
    expect(() => parseOtpMigration(url)).toThrow('HOTP')
  })

  it('rejects links that are not migration exports', () => {
    expect(() => parseOtpMigration('otpauth://totp/x?secret=ABC')).toThrow('Google 身份验证器')
    expect(() => parseOtpMigration('otpauth-migration://offline?data=%%%')).toThrow()
  })

  it('passes plain otpauth links through untouched', () => {
    const link = 'otpauth://totp/GitHub:dev@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub'
    expect(decodeOtpQrText(link)).toEqual({ kind: 'otpauth', url: link })
    expect(decodeOtpQrText('https://example.com')).toBeNull()
  })
})

describe('authenticator JSON exports', () => {

  it('converts the Base64 secret used by Aliyun MFA exports into Base32', () => {
    // 阿里云 MFA 导出文件里的 secret 是 Base64 原始密钥，必须转成 Base32 才能生成验证码。
    const base64 = ['QWxpeXVu', 'TUZBL3Nh', 'bXBsZStr', 'ZXk9PQ=='].join('')
    const expected = ['IFWGS6LV', 'NZGUMQJP', 'ONQW24DM', 'MUVWWZLZ', 'HU6Q'].join('')
    const json = JSON.stringify([
      { time: 1778736474781, accountName: 'Aliyun:anquan@1038179210545871', secret: base64 }
    ])
    const parsed = parseAuthenticatorJson(json)
    expect(parsed?.skipped).toBe(0)
    expect(parsed?.tokens[0]?.secret).toBe(expected)
    expect(parsed?.tokens[0]?.issuer).toBe('Aliyun')
    expect(parsed?.tokens[0]?.label).toBe('anquan@1038179210545871')
  })
  it('reads the Aliyun MFA export file', () => {
    const exported = JSON.stringify([
      {
        time: 1778736474781,
        accountName: 'Aliyun:anquan@1038179210545871',
        secret: 'JBSWY3DPEHPK3PXP'
      }
    ])
    const parsed = parseAuthenticatorJson(exported)
    expect(parsed?.tokens).toHaveLength(1)
    const token = parsed?.tokens[0]
    expect(token?.issuer).toBe('Aliyun')
    expect(token?.label).toBe('anquan@1038179210545871')
    expect(token?.secret).toBe('JBSWY3DPEHPK3PXP')
    expect(token?.config).toMatchObject({ algorithm: 'SHA1', digits: 6, period: 30 })
    expect(decodeOtpQrText(exported)).toEqual({
      kind: 'migration',
      tokens: parsed?.tokens,
      skipped: 0,
      issues: []
    })
  })

  it('accepts spaces, padding and a single object', () => {
    const parsed = parseAuthenticatorJson(
      JSON.stringify({ accountName: 'GitHub', secret: 'JBSW Y3DP EHPK 3PXP====' })
    )
    expect(parsed?.tokens[0]?.secret).toBe('JBSWY3DPEHPK3PXP')
    expect(parsed?.tokens[0]?.issuer).toBeUndefined()
    expect(parsed?.tokens[0]?.label).toBe('GitHub')
  })

  it('reports entries whose secret cannot be read instead of dropping them silently', () => {
    const parsed = parseAuthenticatorJson(
      JSON.stringify([{ accountName: 'broken', secret: 'not base32!' }, { accountName: 'empty' }])
    )
    expect(parsed?.tokens).toEqual([])
    expect(parsed?.skipped).toBe(2)
    expect(parsed?.issues.map((issue) => issue.code)).toEqual([
      'invalid-secret',
      'invalid-secret'
    ])
    expect(parseAuthenticatorJson('{"hello":"world"}')).toBeNull()
    expect(parseAuthenticatorJson('not json')).toBeNull()
  })
})
