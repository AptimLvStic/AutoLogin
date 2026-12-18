import { describe, expect, it } from 'vitest'
import type { Site } from '../../src/shared/types'
import { hasSiteNameConflict } from '../../src/main/site-name'

const site = { id: '1', tabId: 'db', name: 'VPN - 接入', group: 'A/B' } as Site

describe('site names within groups', () => {
  it('allows the same name in different complete paths and databases', () => {
    expect(hasSiteNameConflict([site], 'db', 'C/D', 'VPN - 接入')).toBe(false)
    expect(hasSiteNameConflict([site], 'other', 'A/B', 'VPN - 接入')).toBe(false)
  })
  it('rejects duplicates in the same group, including ungrouped, and permits editing itself', () => {
    expect(hasSiteNameConflict([site], 'db', ' A/B ', ' vpn - 接入 ')).toBe(true)
    expect(hasSiteNameConflict([site], 'db', 'A/B', site.name, '1')).toBe(false)
    expect(hasSiteNameConflict([{ ...site, group: undefined }], 'db', '', site.name)).toBe(true)
  })
})
