import { describe, expect, it } from 'vitest'
import { ACCOUNT_COLUMN_DEFAULT_WIDTHS, ACCOUNT_COLUMN_TRACKS, accountColumnTemplate, accountWindowColumnMinimum, fittedAccountColumns, normalizeAccountColumnOrder } from '../../src/renderer/src/components/account-columns'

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
  it('uses measured site and username widths in the narrow scrollable grid', () => {
    const measured = { ...ACCOUNT_COLUMN_DEFAULT_WIDTHS, site: 310, username: 220 }
    const visible = new Set(['username', 'group', 'updated', 'url'] as const)
    const template = accountColumnTemplate(visible, [...visible], 'narrow', 'window', ACCOUNT_COLUMN_DEFAULT_WIDTHS, measured)
    expect(template).toContain('minmax(310px, 1.2fr) 220px')
    expect(template).toContain('128px')
    expect(template).toContain(ACCOUNT_COLUMN_TRACKS.narrow.url)
    expect(accountWindowColumnMinimum('site', ACCOUNT_COLUMN_TRACKS.narrow.site, measured)).toBe(310)
    expect(accountWindowColumnMinimum('username', ACCOUNT_COLUMN_TRACKS.narrow.username, measured)).toBe(220)
  })
})
