import { afterEach, expect, it, vi } from 'vitest'
import { registerTabIpc } from '../../src/main/tab-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'
import type { VaultManager } from '../../src/main/vault'
import type { AccountTab } from '@shared/types'

const channels = ['tabs:list', 'tabs:file-status', 'tabs:info', 'tabs:create', 'tabs:update', 'tabs:delete', 'tabs:purge', 'tabs:purge-info', 'tabs:reopen', 'tabs:reveal-path', 'tabs:reveal']
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('数据库标签 IPC 使用当前保险库并验证输入和调用来源', async () => {
  const tab: AccountTab = { id: 'local', name: '本地', color: '#4A55E0', source: 'local', hidden: false, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }
  const vault = { requireData: () => ({ tabs: [tab] }) } as unknown as VaultManager
  const trusted = vi.fn()
  registerTabIpc({
    assertTrustedSender: trusted, firstIssue: (error) => error.issues[0]?.message ?? '无效输入',
    requireId: (value) => String(value), vault: () => vault, pendingNewDatabaseTabIds: new Set(),
    tabDatabaseFileExists: () => true, tabDatabasePath: () => '', legacyTabDatabasePath: () => '',
    requireWindowsHello: vi.fn(), createAccountTab: vi.fn(), syncTabSnapshotFiles: vi.fn(), rememberRecentDatabase: vi.fn(),
    updateAccountTab: vi.fn(), deleteAccountTab: vi.fn(), purgeAccountTab: vi.fn(), tabPurgeInfo: vi.fn(), reopenAccountTab: vi.fn(), tabRevealDirectory: () => ''
  })
  expect(await dispatchBackendRequest('tabs:list', [], 'main')).toEqual([tab])
  expect(await dispatchBackendRequest('tabs:file-status', ['local'], 'main')).toEqual({ exists: true })
  await expect(dispatchBackendRequest('tabs:file-status', ['missing'], 'main')).rejects.toThrow('标签页不存在')
  trusted.mockImplementationOnce(() => { throw new Error('不受信任') })
  await expect(dispatchBackendRequest('tabs:list', [], 'main')).rejects.toThrow('不受信任')
})
