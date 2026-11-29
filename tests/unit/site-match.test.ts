import { describe, expect, it } from 'vitest'
import type { AccountWithSite } from '../../src/shared/types'
import { matchAccountForUrl, matchAccountsForUrl } from '../../src/shared/site-match'

function account(
  id: string,
  startUrl: string,
  extras: Partial<AccountWithSite> = {}
): AccountWithSite {
  return {
    id,
    tabId: 'tab',
    siteId: `site-${id}`,
    label: id,
    username: 'user',
    favorite: false,
    loginStrategy: 'auto',
    loginBrowser: 'builtin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    site: {
      id: `site-${id}`,
      tabId: 'tab',
      name: id,
      startUrl,
      allowedOrigins: [],
      autoSubmit: false,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    },
    ...extras
  }
}

describe('site matching for the login bar', () => {
  it('matches the site by origin and ignores the path', () => {
    const feishu = account('feishu', 'https://www.feishu.cn')
    expect(
      matchAccountForUrl('https://www.feishu.cn/messenger/', [feishu])?.id
    ).toBe('feishu')
  })

  it('treats a missing www prefix as the same site', () => {
    const bare = account('bare', 'https://feishu.cn')
    expect(matchAccountForUrl('https://www.feishu.cn', [bare])?.id).toBe('bare')
    const www = account('www', 'https://www.github.com/login')
    expect(matchAccountForUrl('https://github.com/login', [www])?.id).toBe(
      'www'
    )
  })

  it('does not match another origin, port or scheme', () => {
    const site = account('site', 'https://example.com')
    expect(matchAccountForUrl('https://example.org', [site])).toBeNull()
    expect(matchAccountForUrl('http://example.com', [site])).toBeNull()
    expect(matchAccountForUrl('https://example.com:8443', [site])).toBeNull()
  })

  it('keeps subdomains apart so a shared domain does not leak across sites', () => {
    const site = account('site', 'https://app.example.com')
    expect(matchAccountForUrl('https://admin.example.com', [site])).toBeNull()
  })

  it('uses the extra allowed origins of the site', () => {
    const site = account('site', 'https://accounts.example.com')
    site.site.allowedOrigins = ['https://app.example.com']
    expect(matchAccountForUrl('https://app.example.com/home', [site])?.id).toBe(
      'site'
    )
  })

  it('prefers the most recently used account when several match', () => {
    const older = account('older', 'https://example.com', {
      lastUsedAt: '2026-01-01T00:00:00.000Z'
    })
    const newer = account('newer', 'https://example.com', {
      lastUsedAt: '2026-05-01T00:00:00.000Z'
    })
    expect(matchAccountForUrl('https://example.com', [older, newer])?.id).toBe(
      'newer'
    )
    expect(matchAccountForUrl('https://example.com', [newer, older])?.id).toBe(
      'newer'
    )
  })

  it('lists every account of the site, most recently used first', () => {
    const older = account('older', 'https://example.com', {
      lastUsedAt: '2026-01-01T00:00:00.000Z'
    })
    const newer = account('newer', 'https://example.com', {
      lastUsedAt: '2026-05-01T00:00:00.000Z'
    })
    const other = account('other', 'https://example.org')
    expect(
      matchAccountsForUrl('https://example.com/login', [older, other, newer]).map(
        (entry) => entry.id
      )
    ).toEqual(['newer', 'older'])
    expect(matchAccountsForUrl('edge://settings', [older])).toEqual([])
  })

  it('returns null for pages that are not http or https', () => {
    const site = account('site', 'https://example.com')
    expect(matchAccountForUrl('edge://settings', [site])).toBeNull()
    expect(matchAccountForUrl('', [site])).toBeNull()
  })
})
