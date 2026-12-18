import { expect, it, vi } from 'vitest'
import { createTrashService } from '../../src/main/trash-service'
import type { VaultManager } from '../../src/main/vault'
import type { AccountWithSite, Site, StoredAccount, VaultData } from '../../src/shared/types'

it('回收站保留共享站点，恢复时按分组识别同名站点并更新会话索引', () => {
  const site = { id: 's1', tabId: 'local', name: 'VPN', group: 'A', startUrl: 'https://a.test' } as Site
  const accounts = [{ id: 'a', tabId: 'local', siteId: 's1' }, { id: 'b', tabId: 'local', siteId: 's1' }] as StoredAccount[]
  const data = { sites: [site], accounts, deletedAccounts: [], groupDefinitions: [], tabs: [{ id: 'local', name: '本地', source: 'local' }], settings: { groupOrders: {}, groupOrder: [], trashRetentionDays: 30 } } as unknown as VaultData
  const save = vi.fn()
  const onRestored = vi.fn()
  const service = createTrashService({
    getVault: () => ({ requireData: () => data, save } as unknown as VaultManager),
    toPublicAccount: (account, entry) => ({ ...account, site: entry } as AccountWithSite),
    normalizeSiteName: name => name.trim().toLowerCase(),
    uniqueCopyName: name => `${name} (2)`,
    onRestored
  })
  service.moveAccountsToTrash(['a'])
  expect(data.sites).toHaveLength(1)
  expect(service.listDeletedAccounts('local')).toHaveLength(1)
  expect(service.restoreDeletedAccount('a').site.id).toBe('s1')
  expect(onRestored).toHaveBeenCalledWith('a')
  service.moveAccountsToTrash(['a', 'b'])
  expect(data.sites).toHaveLength(0)
  data.sites.push({ ...site, id: 'other', group: 'B' })
  const restored = service.restoreDeletedAccount('a')
  expect(restored.site.name).toBe('VPN')
  expect(restored.site.group).toBe('A')
  expect(restored.site.id).toBe('s1')
  expect(save).toHaveBeenCalledWith({ tabIds: ['local'] })
})
