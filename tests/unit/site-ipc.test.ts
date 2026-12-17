import { afterEach, expect, it, vi } from 'vitest'
import { registerSiteIpc } from '../../src/main/site-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'
import type { VaultManager } from '../../src/main/vault'

const channels = ['sites:list', 'sites:fetch-icon', 'sites:save', 'sites:delete']
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('站点 IPC 保持分库筛选、输入校验及关联账号保护', async () => {
  const data = { sites: [{ id: 'site-1', tabId: 'local' }, { id: 'site-2', tabId: 'other' }], accounts: [{ siteId: 'site-1' }] }
  const vault = { requireData: () => data, save: vi.fn() } as unknown as VaultManager
  registerSiteIpc({
    assertTrustedSender: vi.fn(), firstIssue: (error) => error.issues[0]?.message ?? '无效输入',
    requireId: (value) => String(value), requireOptionalTabId: (value) => value ? String(value) : undefined,
    fetchSiteIcon: vi.fn(), saveSite: vi.fn(), safeLogUrl: (value) => value, vault: () => vault, log: vi.fn()
  })
  expect(await dispatchBackendRequest('sites:list', ['local'], 'main')).toEqual([{ id: 'site-1', tabId: 'local' }])
  await expect(dispatchBackendRequest('sites:delete', ['site-1'], 'main')).rejects.toThrow('请先删除该站点下的账号')
  await expect(dispatchBackendRequest('sites:save', [{}], 'main')).rejects.toThrow()
  await dispatchBackendRequest('sites:delete', ['site-2'], 'main')
  expect(data.sites).toEqual([{ id: 'site-1', tabId: 'local' }])
})
