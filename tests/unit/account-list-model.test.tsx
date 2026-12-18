import { describe, expect, it } from 'vitest'
import { accountPageItems, accountSearchScore, compareAccountsBy, groupKeyFor } from '../../src/renderer/src/components/account-list-model'
import { UNGROUPED_GROUP_KEY, type AccountWithSite } from '../../src/shared/types'

const make = (name: string, group?: string) => ({ site: { name, group, startUrl: '' }, username: 'admin', label: name, updatedAt: '2026-01-01' }) as AccountWithSite

describe('account list model', () => {
  it('keeps pagination boundaries around the current page', () => {
    expect(accountPageItems(5, 10)).toEqual([1, 'gap', 4, 5, 6, 'gap', 10])
    expect(accountPageItems(1, 3)).toEqual([1, 2, 3])
  })
  it('searches group and account fields and sorts by site', () => {
    const a = make('Alpha', '团队/网络')
    const b = make('Beta')
    expect(accountSearchScore(a, '网络')).toBe(3)
    expect(accountSearchScore(b, 'missing')).toBe(Infinity)
    expect(compareAccountsBy(a, b, 'site')).toBeLessThan(0)
    expect(groupKeyFor(b)).toBe(UNGROUPED_GROUP_KEY)
  })
})
