import { describe, expect, it } from 'vitest'
import {
  identityCreateInputSchema,
  identityUpdateInputSchema,
  reusableIdentitySchema
} from '../../src/shared/schemas'
import { generateTotp, normalizeOtpSecret } from '../../src/main/totp'

const BASE_SECRET = 'JBSWY3DPEHPK3PXP'

describe('unified account two-factor storage', () => {
  it('accepts an optional TOTP secret when creating an identity', () => {
    const base = {
      platform: 'github' as const,
      username: 'dev@example.com',
      password: 'secret'
    }
    expect(identityCreateInputSchema.safeParse(base).success).toBe(true)
    expect(
      identityCreateInputSchema.safeParse({ ...base, otpSecret: BASE_SECRET }).success
    ).toBe(true)
    expect(
      identityCreateInputSchema.safeParse({
        ...base,
        otpSecret: BASE_SECRET,
        otpConfig: { algorithm: 'SHA1', digits: 6, period: 30, type: 'totp' }
      }).success
    ).toBe(true)
    expect(
      identityCreateInputSchema.safeParse({ ...base, otpSecret: 'x'.repeat(513) }).success
    ).toBe(false)
  })

  it('accepts an empty secret on update so the saved one can be cleared', () => {
    expect(identityUpdateInputSchema.safeParse({ otpSecret: '' }).success).toBe(true)
    expect(identityUpdateInputSchema.safeParse({ otpSecret: BASE_SECRET }).success).toBe(true)
    expect(identityUpdateInputSchema.safeParse({ otpSecretUnused: 'x' }).success).toBe(false)
    expect(identityUpdateInputSchema.safeParse({}).success).toBe(false)
  })

  it('keeps the secret when the vault is parsed back from disk', () => {
    const identity = {
      id: 'identity-1',
      tabId: 'tab-1',
      platform: 'github' as const,
      platformName: 'GitHub',
      username: 'dev@example.com',
      password: 'secret',
      enabled: true,
      createdAt: '2026-12-02T07:00:00.000Z',
      updatedAt: '2026-12-02T07:00:00.000Z',
      otpSecret: BASE_SECRET,
      otpIssuer: 'GitHub',
      otpConfig: { algorithm: 'SHA1' as const, digits: 6 as const, period: 30 as const, type: 'totp' as const }
    }
    const parsed = reusableIdentitySchema.parse(identity)
    expect(parsed.otpSecret).toBe(BASE_SECRET)
    expect(parsed.otpIssuer).toBe('GitHub')
    expect(parsed.otpConfig?.period).toBe(30)
  })

  it('round-trips an otpauth link into a usable TOTP code', () => {
    const link = 'otpauth://totp/GitHub:dev@example.com?secret=' + BASE_SECRET + '&issuer=GitHub&digits=6&period=30'
    const normalized = normalizeOtpSecret(link)
    expect(normalized.secret).toBe(BASE_SECRET)
    expect(normalized.issuer).toBe('GitHub')
    expect(normalized.label).toBe('GitHub:dev@example.com')

    const at = Date.UTC(2026, 0, 1, 0, 0, 0)
    const plain = generateTotp(BASE_SECRET, at)
    const fromConfig = generateTotp(normalized.secret, at, normalized.config)
    expect(plain.code).toMatch(/^\d{6}$/)
    expect(fromConfig.code).toBe(plain.code)
    expect(typeof fromConfig.remaining).toBe('number')
  })
})
