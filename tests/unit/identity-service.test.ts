import { expect, it, vi } from 'vitest'
import { createIdentityService } from '../../src/main/identity-service'
import type { VaultManager } from '../../src/main/vault'
import type { AccountWithSite, VaultData } from '../../src/shared/types'

it('统一账号修改后同步引用账号、保留凭据历史并隐藏密钥', async () => {
  const data = {
    identities: [], tabs: [{ id: 'local', source: 'local' }],
    sites: [{ id: 's1', name: '站点' }],
    accounts: [{ id: 'a1', siteId: 's1', tabId: 'local', username: 'old', password: 'old-secret', createdAt: '2026-01-01', updatedAt: '2026-01-01' }]
  } as unknown as VaultData
  const save = vi.fn()
  const vault = { requireData: () => data, peekData: () => data, save, commitIdentities: async (next: VaultData['identities']) => { data.identities = next } } as unknown as VaultManager
  const service = createIdentityService({
    getVault: () => vault, moveAccountsToTrash: vi.fn(),
    toPublicAccount: (account, site) => ({ ...account, site } as AccountWithSite)
  })
  const identity = await service.createIdentity({ tabId: 'local', platform: 'github', username: 'alice', password: 'first' })
  expect(identity).not.toHaveProperty('password')
  await service.applyIdentityToAccounts({ identityId: identity.id, accountIds: ['a1'] })
  expect(data.accounts[0]?.password).toBe('first')
  await service.updateIdentity(identity.id, { password: 'second' })
  expect(data.accounts[0]?.password).toBe('second')
  expect(data.accounts[0]?.credentialHistory?.map(entry => entry.password)).toEqual(['old-secret', 'first'])
  data.accounts[0]!.password = 'stale'
  service.syncIdentitiesAfterUnlock()
  expect(data.accounts[0]?.password).toBe('second')
  expect((await service.removeIdentity(identity.id, 'keep')).affectedAccounts).toBe(1)
  expect(data.accounts[0]?.identityId).toBeUndefined()
  expect(save).toHaveBeenCalled()
})

it('统一账号候选导入会关联已有账号，并跟随当前保险库实例', async () => {
  const account = { id: 'a', siteId: 's', tabId: 'local', username: 'bob', password: 'secret', createdAt: '2026-01-01', updatedAt: '2026-01-01' }
  const data = { identities: [], tabs: [{ id: 'local', source: 'local' }], sites: [{ id: 's', name: 'GitHub' }], accounts: [account] } as unknown as VaultData
  const empty = { identities: [], tabs: [], sites: [], accounts: [] } as unknown as VaultData
  let current = empty
  const save = vi.fn()
  const service = createIdentityService({
    getVault: () => ({ requireData: () => current, peekData: () => current, save, commitIdentities: async (next: VaultData['identities']) => { current.identities = next } } as unknown as VaultManager),
    moveAccountsToTrash: vi.fn(),
    toPublicAccount: (entry, site) => ({ ...entry, site } as AccountWithSite)
  })
  expect(service.listIdentityCandidates()).toEqual([])
  current = data
  const candidate = service.listIdentityCandidates()[0]!
  expect(candidate.accountIds).toEqual(['a'])
  const identity = await service.importIdentity({ tabId: 'local', platform: 'github', username: candidate.username, password: candidate.password, accountIds: candidate.accountIds })
  expect(data.accounts[0]?.identityId).toBe(identity.id)
  expect(identity.referenceCount).toBe(1)
  expect(identity).not.toHaveProperty('password')
})
