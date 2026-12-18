import { describe, expect, it } from 'vitest'
import { ACCOUNT_COLUMN_DEFAULT_WIDTHS, accountColumnTemplate, fittedAccountColumns, normalizeAccountColumnOrder } from '../../src/renderer/src/components/account-columns'

describe('account column layout', () => {
  it('retains configured order and rejects duplicate or unknown columns', () => {
    expect(normalizeAccountColumnOrder(['url', 'url', 'invalid', 'group'])).toEqual(['url', 'group', 'username', 'updated'])
  })
  it('keeps requested manual widths and order in the table template', () => {
    const visible = new Set(['group', 'username'] as const)
    const template = accountColumnTemplate(visible, ['group', 'username', 'url', 'updated'], 'wide', 'manual', ACCOUNT_COLUMN_DEFAULT_WIDTHS, ACCOUNT_COLUMN_DEFAULT_WIDTHS)
    expect(template).toBe('22px 250px 90px 150px 128px')
  })
  it('fits optional columns by their priority without changing the input set', () => {
    const visible = new Set(['username', 'group', 'updated', 'url'] as const)
    const fitted = fittedAccountColumns(visible, 400, ACCOUNT_COLUMN_DEFAULT_WIDTHS)
    expect(fitted.size).toBeLessThan(visible.size)
    expect(visible.size).toBe(4)
    expect(fitted.has('url')).toBe(false)
  })
})
