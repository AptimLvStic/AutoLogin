import { describe, expect, it } from 'vitest'
import {
  OTP_BACKUP_FORMAT,
  buildOtpAuthUri,
  parseOtpBackup,
  serializeOtpBackup
} from '@shared/otp-backup'
import { normalizeOtpSecretValue } from '@shared/otp-qr'

const SECRET = 'JBSWY3DPEHPK3PXP'
const OTHER = 'GEZDGNBVGY3TQOJQ'
const THIRD = 'MFRGGZDFMZTWQ2LK'

const token = {
  issuer: 'GitHub',
  label: 'GitHub',
  siteUrl: 'https://github.com/login',
  username: 'dev@example.com',
  secret: SECRET,
  config: { algorithm: 'SHA1' as const, digits: 6 as const, period: 30 as const, type: 'totp' as const }
}

describe('otp backup', () => {
  it('round-trips a serialized backup', () => {
    const text = serializeOtpBackup([token], '2026-12-01T10:00:00.000Z')
    const parsed = JSON.parse(text) as Record<string, unknown>
    expect(parsed.format).toBe(OTP_BACKUP_FORMAT)
    expect(parsed.version).toBe(1)
    expect(parsed.exportedAt).toBe('2026-12-01T10:00:00.000Z')
    const tokens = parseOtpBackup(text)
    expect(tokens).toHaveLength(1)
    expect(tokens[0]?.secret).toBe(SECRET)
    expect(tokens[0]?.issuer).toBe('GitHub')
    expect(tokens[0]?.username).toBe('dev@example.com')
    expect(tokens[0]?.config).toEqual({
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      type: 'totp'
    })
  })

  it('builds an otpauth uri that keeps the parameters', () => {
    const uri = buildOtpAuthUri(token)
    expect(uri.startsWith('otpauth://totp/')).toBe(true)
    expect(uri).toContain('secret=' + SECRET)
    expect(uri).toContain('algorithm=SHA1')
    expect(uri).toContain('digits=6')
    expect(uri).toContain('period=30')
    expect(uri).toContain('issuer=GitHub')
  })

  it('reads plain otpauth lines', () => {
    const text = [
      'otpauth://totp/GitHub:dev@example.com?secret=' + SECRET,
      'otpauth://totp/Acme:ops@example.com?secret=' + OTHER + '&algorithm=SHA256&digits=8&period=60'
    ].join(String.fromCharCode(10))
    const tokens = parseOtpBackup(text)
    expect(tokens).toHaveLength(2)
    expect(tokens[0]).toMatchObject({
      issuer: 'GitHub',
      username: 'dev@example.com',
      secret: SECRET
    })
    expect(tokens[0]?.config).toMatchObject({ algorithm: 'SHA1', digits: 6, period: 30 })
    expect(tokens[1]).toMatchObject({ issuer: 'Acme', username: 'ops@example.com', secret: OTHER })
    expect(tokens[1]?.config).toMatchObject({ algorithm: 'SHA256', digits: 8, period: 60 })
  })

  it('accepts a bare token array and bare base32 lines', () => {
    expect(parseOtpBackup(JSON.stringify([{ secret: THIRD }]))[0]?.secret).toBe(THIRD)
    expect(parseOtpBackup(SECRET)[0]?.config.digits).toBe(6)
  })

  it('rejects files without usable tokens', () => {
    expect(() => parseOtpBackup('   ')).toThrow('备份文件是空的')
    expect(() => parseOtpBackup('{"hello":1}')).toThrow('这不是 AutoLogin 的 OTP 令牌备份')
    expect(() => parseOtpBackup('{"tokens":[]}')).toThrow('备份文件里没有令牌')
    expect(() => parseOtpBackup('[{"issuer":"x"}]')).toThrow('第 1 个令牌缺少密钥')
  })


  it('converts the Base64 secret in an Aliyun MFA export', () => {
    // 阿里云 MFA 导出的 secret 是原始字节的 Base64，不是 Base32
    const bytes = Uint8Array.from({ length: 80 }, (_, index) => (index * 37 + 11) % 256)
    const base64 = Buffer.from(bytes).toString('base64')
    const text = JSON.stringify([
      { time: 1778736474781, accountName: 'Aliyun:anquan@1038179210545871', secret: base64 }
    ])
    const tokens = parseOtpBackup(text)
    expect(tokens).toHaveLength(1)
    const secret = tokens[0]?.secret ?? ''
    expect(secret).toBe(normalizeOtpSecretValue(base64))
    expect(/^[A-Z2-7]+$/.test(secret)).toBe(true)
    expect(secret).toHaveLength(128)
    // 转成 Base32 之后才能生成验证码
    expect(tokens[0]?.config).toMatchObject({ algorithm: 'SHA1', digits: 6, period: 30 })
  })

  it('reports a secret that is neither Base32 nor Base64', () => {
    expect(() => parseOtpBackup(JSON.stringify([{ secret: 'not a secret!' }]))).toThrow(
      '第 1 个令牌的密钥不是有效的 Base32 / Base64 字符串'
    )
  })
  it('falls back to the default config for unknown parameters', () => {
    const tokens = parseOtpBackup(
      JSON.stringify({
        tokens: [
          { secret: SECRET, config: { algorithm: 'MD5', digits: 5, period: 10 } }
        ]
      })
    )
    expect(tokens[0]?.config).toEqual({
      algorithm: 'SHA1',
      digits: 6,
      period: 30,
      type: 'totp'
    })
  })
})
