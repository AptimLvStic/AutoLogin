import { describe, expect, it } from 'vitest'
import {
  accountBatchStrategyInputSchema,
  appSettingsPatchSchema,
  appSettingsSchema
} from '../../src/shared/schemas'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'

const baseSettings = {
  defaultLoginBrowser: 'builtin' as const,
  pureBrowserMode: true,
  restoreLastDatabase: true,
  keepClosedDatabases: true,
  browserUrlMatching: true,
  hudEnabled: true,
  hudLogo: '',
  captchaOcrEnabled: true,
  autoAcceptAgreements: true,
  groupOrder: [],
  groupOrders: {},
  recentDatabases: []
}

describe('defaultAutoSubmit setting', () => {
  it('defaults to on when an older settings blob has no such field', () => {
    const parsed = appSettingsSchema.parse(baseSettings)
    expect(parsed.defaultAutoSubmit).toBe(true)
  })

  it('keeps an explicit off value', () => {
    const parsed = appSettingsSchema.parse({ ...baseSettings, defaultAutoSubmit: false })
    expect(parsed.defaultAutoSubmit).toBe(false)
  })

  it('can be patched on its own and rejects non-booleans', () => {
    expect(appSettingsPatchSchema.safeParse({ defaultAutoSubmit: false }).success).toBe(true)
    expect(appSettingsPatchSchema.safeParse({ defaultAutoSubmit: 'off' }).success).toBe(false)
  })

  it('ships as on in the built-in defaults', () => {
    expect(DEFAULT_APP_SETTINGS.defaultAutoSubmit).toBe(true)
  })
})

describe('batch auto submit', () => {
  it('accepts an optional autoSubmit flag', () => {
    const base = { accountIds: ['acc-1'], loginStrategy: 'auto' as const }
    expect(accountBatchStrategyInputSchema.parse(base).autoSubmit).toBeUndefined()
    expect(
      accountBatchStrategyInputSchema.parse({ ...base, autoSubmit: false }).autoSubmit
    ).toBe(false)
  })

  it('still rejects unknown or malformed values', () => {
    const base = { accountIds: ['acc-1'], loginStrategy: 'auto' as const }
    expect(
      accountBatchStrategyInputSchema.safeParse({ ...base, autoSubmit: 'yes' }).success
    ).toBe(false)
    expect(
      accountBatchStrategyInputSchema.safeParse({ ...base, autoSubmit: null }).success
    ).toBe(false)
    expect(
      accountBatchStrategyInputSchema.safeParse({ ...base, autoSubmitMode: 'on' }).success
    ).toBe(false)
  })

  it('keeps the existing account id rules', () => {
    expect(
      accountBatchStrategyInputSchema.safeParse({ accountIds: [], loginStrategy: 'auto' })
        .success
    ).toBe(false)
    expect(
      accountBatchStrategyInputSchema.safeParse({
        accountIds: ['acc-1', 'acc-1'],
        loginStrategy: 'auto'
      }).success
    ).toBe(false)
  })
})

describe('batch pure browser mode', () => {
  it('accepts an optional pureBrowserMode flag and leaves it unset by default', () => {
    const base = { accountIds: ['acc-1'], loginStrategy: 'auto' as const }
    expect(accountBatchStrategyInputSchema.parse(base).pureBrowserMode).toBeUndefined()
    expect(
      accountBatchStrategyInputSchema.parse({ ...base, pureBrowserMode: false }).pureBrowserMode
    ).toBe(false)
    expect(
      accountBatchStrategyInputSchema.parse({ ...base, pureBrowserMode: true }).pureBrowserMode
    ).toBe(true)
  })

  it('rejects non-boolean pureBrowserMode values', () => {
    const base = { accountIds: ['acc-1'], loginStrategy: 'auto' as const }
    expect(
      accountBatchStrategyInputSchema.safeParse({ ...base, pureBrowserMode: 'off' }).success
    ).toBe(false)
    expect(
      accountBatchStrategyInputSchema.safeParse({ ...base, pureBrowserMode: null }).success
    ).toBe(false)
  })
})
