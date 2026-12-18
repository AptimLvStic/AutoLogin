import { describe, expect, it, vi } from 'vitest'
import { saveSiteRecord } from '../../src/main/site-service'
import type { VaultManager } from '../../src/main/vault'
import type { Site, VaultData } from '../../src/shared/types'

const normalizeUrl = (value: string) => new URL(value).toString()
const normalizeOrigin = (value: string) => new URL(value).origin

describe('save site group uniqueness', () => {
  it('permits different groups and blocks duplicates when editing or moving', () => {
    const data = { sites: [] as Site[], accounts: [] } as unknown as VaultData
    const vault = { requireData: () => data, save: vi.fn() } as unknown as VaultManager
    const save = (group: string, id?: string) => saveSiteRecord({ id, tabId: 'db', name: 'VPN - 接入', group, startUrl: '', autoSubmit: false }, vault, normalizeUrl, normalizeOrigin)
    const first = save('A/B')
    const second = save('C/D')
    expect(first.name).toBe(second.name)
    expect(data.sites).toHaveLength(2)
    expect(() => save('A/B')).toThrow('该分组内站点名称已存在')
    expect(() => save('A/B', second.id)).toThrow('该分组内站点名称已存在')
    expect(save('A/B', first.id).id).toBe(first.id)
  })
})
