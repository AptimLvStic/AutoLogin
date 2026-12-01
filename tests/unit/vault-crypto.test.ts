import { describe, expect, it } from 'vitest'
import {
  DEFAULT_VAULT_CRYPTO,
  VAULT_CIPHERS,
  VAULT_KDF_PARAMS,
  VAULT_KDF_PRESETS,
  isVaultCipher,
  isVaultKdfPreset,
  isValidKdfParams,
  kdfParamsFor,
  kdfPresetFor,
  normalizeVaultCrypto,
  sameVaultCrypto
} from '../../src/shared/vault-crypto'
import { appSettingsPatchSchema, appSettingsSchema } from '../../src/shared/schemas'

describe('vault crypto profiles', () => {
  it('maps every preset to concrete argon2id parameters', () => {
    for (const preset of VAULT_KDF_PRESETS) {
      const params = kdfParamsFor(preset)
      expect(params).toEqual(VAULT_KDF_PARAMS[preset])
      expect(kdfPresetFor(params)).toBe(preset)
    }
    expect(kdfParamsFor('standard').memoryKiB).toBeLessThan(
      kdfParamsFor('maximum').memoryKiB
    )
  })

  it('treats unknown parameter combinations as custom', () => {
    expect(
      kdfPresetFor({ memoryKiB: 96 * 1024, iterations: 3, parallelism: 1 })
    ).toBeNull()
  })

  it('normalizes broken settings back to the defaults', () => {
    expect(normalizeVaultCrypto(undefined)).toEqual(DEFAULT_VAULT_CRYPTO)
    expect(normalizeVaultCrypto({ cipher: 'rc4', kdf: 'weak' })).toEqual(
      DEFAULT_VAULT_CRYPTO
    )
    expect(normalizeVaultCrypto({ cipher: 'chacha20-poly1305' })).toEqual({
      cipher: 'chacha20-poly1305',
      kdf: DEFAULT_VAULT_CRYPTO.kdf
    })
  })

  it('accepts only sane kdf bounds', () => {
    expect(isValidKdfParams(kdfParamsFor('hardened'))).toBe(true)
    expect(isValidKdfParams(null)).toBe(false)
    expect(isValidKdfParams({ memoryKiB: 0, iterations: 3, parallelism: 1 })).toBe(false)
    expect(isValidKdfParams({ memoryKiB: 64 * 1024, iterations: 0, parallelism: 1 })).toBe(
      false
    )
    expect(
      isValidKdfParams({ memoryKiB: 64 * 1024, iterations: 3, parallelism: 0 })
    ).toBe(false)
    expect(
      isValidKdfParams({ memoryKiB: 1024 * 1024, iterations: 3, parallelism: 1 })
    ).toBe(false)
  })

  it('recognises ciphers and presets', () => {
    expect(VAULT_CIPHERS.every((cipher) => isVaultCipher(cipher))).toBe(true)
    expect(isVaultCipher('aes-128-cbc')).toBe(false)
    expect(VAULT_KDF_PRESETS.every((preset) => isVaultKdfPreset(preset))).toBe(true)
    expect(isVaultKdfPreset('paranoid')).toBe(false)
  })

  it('compares stored info with a profile', () => {
    const info = {
      ...kdfParamsFor('maximum'),
      cipher: 'chacha20-poly1305' as const,
      kdfPreset: 'maximum' as const
    }
    expect(sameVaultCrypto(info, { cipher: 'chacha20-poly1305', kdf: 'maximum' })).toBe(true)
    expect(sameVaultCrypto(info, { cipher: 'aes-256-gcm', kdf: 'maximum' })).toBe(false)
    expect(sameVaultCrypto(info, { cipher: 'chacha20-poly1305', kdf: 'standard' })).toBe(
      false
    )
  })
})

describe('database crypto settings', () => {
  it('defaults new databases to aes-256-gcm with standard derivation', () => {
    const parsed = appSettingsSchema.parse({})
    expect(parsed.databaseCrypto).toEqual(DEFAULT_VAULT_CRYPTO)
  })

  it('accepts a valid profile in a settings patch', () => {
    const result = appSettingsPatchSchema.safeParse({
      databaseCrypto: { cipher: 'chacha20-poly1305', kdf: 'hardened' }
    })
    expect(result.success).toBe(true)
  })

  it('rejects unknown ciphers and presets', () => {
    expect(
      appSettingsPatchSchema.safeParse({
        databaseCrypto: { cipher: 'rc4', kdf: 'standard' }
      }).success
    ).toBe(false)
    expect(
      appSettingsPatchSchema.safeParse({
        databaseCrypto: { cipher: 'aes-256-gcm', kdf: 'paranoid' }
      }).success
    ).toBe(false)
  })
})
