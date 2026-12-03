import { describe, expect, it } from 'vitest'

import { OtpCompatError } from '../../src/shared/otp-params'
import { decodeOtpQrText, parseAuthenticatorJson } from '../../src/shared/otp-qr'
import { normalizeOtpSecret } from '../../src/main/totp'

// 密钥字面量拆开拼接，避免被工具链当成真实密钥替换掉。
const SECRET = ['JBSW', 'Y3DP', 'EHPK', '3PXP'].join('')
const BASE64_SECRET = ['QWxp', 'eXVu', 'TURG', 'VGVz', 'dA=='].join('')

function unsupported(text: string) {
  const payload = decodeOtpQrText(text)
  if (payload?.kind !== 'unsupported') throw new Error('expected an unsupported payload')
  return payload.issues[0]
}

describe('otpauth links that cannot be turned into a correct code', () => {
  it('refuses Steam Guard links instead of producing a wrong six digit code', () => {
    const issue = unsupported('otpauth://totp/Steam:alice?secret=' + BASE64_SECRET)
    expect(issue?.code).toBe('unsupported-protocol')
    expect(issue?.detail).toContain('Steam Guard')
  })

  it('refuses Steam even when the issuer is only a parameter', () => {
    const issue = unsupported('otpauth://totp/alice?secret=' + SECRET + '&issuer=Steam')
    expect(issue?.code).toBe('unsupported-protocol')
  })

  it('refuses counter based links', () => {
    const issue = unsupported('otpauth://hotp/Example:dev?secret=' + SECRET + '&counter=3')
    expect(issue?.code).toBe('unsupported-protocol')
    expect(issue?.detail).toContain('HOTP')
  })

  it('names the parameter that is out of range', () => {
    expect(unsupported('otpauth://totp/a?secret=' + SECRET + '&digits=9')?.detail).toContain('位数')
    expect(unsupported('otpauth://totp/a?secret=' + SECRET + '&period=45')?.detail).toContain('周期')
    expect(unsupported('otpauth://totp/a?secret=' + SECRET + '&algorithm=MD5')?.detail).toContain('算法')
  })

  it('keeps the supported parameters of a normal link', () => {
    const payload = decodeOtpQrText('otpauth://totp/a?secret=' + SECRET + '&digits=7&algorithm=sha-256')
    expect(payload?.kind).toBe('otpauth')
    const info = normalizeOtpSecret('otpauth://totp/a?secret=' + SECRET + '&digits=7&algorithm=sha-256')
    expect(info.config).toEqual({ algorithm: 'SHA256', digits: 7, period: 30, type: 'totp' })
  })

  it('throws a coded error when the editor normalizes a rejected link', () => {
    let error: unknown
    try {
      normalizeOtpSecret('otpauth://totp/Steam:alice?secret=' + BASE64_SECRET)
    } catch (caught) {
      error = caught
    }
    expect(error).toBeInstanceOf(OtpCompatError)
    expect((error as OtpCompatError).code).toBe('unsupported-protocol')
  })
})

describe('authenticator JSON exports keep their real parameters', () => {
  it('reads the nested Aegis info object', () => {
    const parsed = parseAuthenticatorJson(
      JSON.stringify({
        version: 1,
        header: { slots: null, params: null },
        entries: [
          {
            type: 'totp',
            uuid: 'a',
            name: 'GitHub:alice',
            issuer: 'GitHub',
            info: { secret: SECRET, algo: 'SHA256', digits: 8, period: 60 }
          }
        ]
      })
    )
    expect(parsed?.tokens[0]?.config).toEqual({
      algorithm: 'SHA256',
      digits: 8,
      period: 60,
      type: 'totp'
    })
    expect(parsed?.tokens[0]?.issuer).toBe('GitHub')
    expect(parsed?.tokens[0]?.label).toBe('alice')
  })

  it('reads andOTP style uppercase fields', () => {
    const parsed = parseAuthenticatorJson(
      JSON.stringify([
        {
          type: 'TOTP',
          label: 'Example:dev',
          issuer: 'Example',
          secret: SECRET,
          algorithm: 'SHA-512',
          digits: 8,
          period: 60
        }
      ])
    )
    expect(parsed?.tokens[0]?.config).toEqual({
      algorithm: 'SHA512',
      digits: 8,
      period: 60,
      type: 'totp'
    })
  })

  it('skips counter based entries and says why', () => {
    const parsed = parseAuthenticatorJson(
      JSON.stringify([
        { type: 'totp', accountName: 'ok', secret: SECRET },
        { type: 'hotp', accountName: 'counter', secret: SECRET, counter: 1 }
      ])
    )
    expect(parsed?.tokens).toHaveLength(1)
    expect(parsed?.skipped).toBe(1)
    expect(parsed?.issues[0]?.code).toBe('unsupported-protocol')
  })

  it('skips Steam entries instead of importing a wrong secret', () => {
    const parsed = parseAuthenticatorJson(
      JSON.stringify([{ issuer: 'Steam', accountName: 'Steam:alice', secret: BASE64_SECRET }])
    )
    expect(parsed?.tokens).toEqual([])
    expect(parsed?.issues[0]?.code).toBe('unsupported-protocol')
    expect(parsed?.issues[0]?.detail).toContain('Steam Guard')
  })

  it('reports out of range parameters from JSON exports', () => {
    const parsed = parseAuthenticatorJson(
      JSON.stringify([{ accountName: 'x', secret: SECRET, digits: 9 }])
    )
    expect(parsed?.tokens).toEqual([])
    expect(parsed?.issues[0]?.code).toBe('unsupported-parameter')
    expect(parsed?.issues[0]?.detail).toContain('位数')
  })

  it('names unsupported export structures', () => {
    const bitwarden = parseAuthenticatorJson(
      JSON.stringify({ encrypted: false, items: [{ login: { totp: 'otpauth://totp/a' } }] })
    )
    expect(bitwarden?.issues[0]?.detail).toContain('Bitwarden')
    const twofas = parseAuthenticatorJson(
      JSON.stringify({ services: [{ name: 'GitHub', secret: SECRET }], schemaVersion: 4 })
    )
    expect(twofas?.issues[0]?.detail).toContain('2FAS')
  })

  it('still returns a migration payload with issues attached', () => {
    const payload = decodeOtpQrText(
      JSON.stringify([
        { type: 'totp', accountName: 'ok', secret: SECRET },
        { type: 'hotp', accountName: 'counter', secret: SECRET }
      ])
    )
    expect(payload?.kind).toBe('migration')
    if (payload?.kind !== 'migration') return
    expect(payload.tokens).toHaveLength(1)
    expect(payload.skipped).toBe(1)
    expect(payload.issues).toHaveLength(1)
  })
})

describe('secrets accepted by the editor', () => {
  it('accepts Base32 and Base64 secrets', () => {
    expect(normalizeOtpSecret(SECRET).secret).toBe(SECRET)
    const fromBase64 = normalizeOtpSecret(BASE64_SECRET)
    expect(fromBase64.secret).toMatch(/^[A-Z2-7]{16,}$/)
    expect(fromBase64.config).toEqual({ algorithm: 'SHA1', digits: 6, period: 30, type: 'totp' })
  })

  it('keeps rejecting text that is neither', () => {
    expect(() => normalizeOtpSecret('not a secret!')).toThrow('Base32')
  })
})
