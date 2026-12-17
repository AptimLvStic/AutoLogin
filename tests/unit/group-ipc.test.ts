import { afterEach, expect, it, vi } from 'vitest'
import { registerGroupIpc } from '../../src/main/group-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'
import type { VaultManager } from '../../src/main/vault'

const channels = ['groups:list', 'groups:create', 'groups:move', 'groups:list-favorites', 'groups:set-favorite', 'groups:rename', 'groups:delete']
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('分组处理器校验来源与输入，并保留收藏操作', async () => {
  const data = { favoriteGroups: [] as string[] }
  const save = vi.fn()
  const trusted = vi.fn((event) => { if (event.senderLabel !== 'main') throw new Error('不受信任') })
  registerGroupIpc({
    assertTrustedSender: trusted,
    firstIssue: (error) => error.issues[0]?.message ?? '无效输入',
    requireOptionalTabId: () => undefined,
    listGroups: () => [],
    createGroup: vi.fn(), moveGroup: vi.fn(), renameGroup: vi.fn(), deleteGroup: vi.fn(),
    vault: () => ({ requireData: () => data, save } as unknown as VaultManager),
    log: vi.fn()
  })
  await expect(dispatchBackendRequest('groups:set-favorite', [{ groupName: '工作', favorite: true }], 'main')).resolves.toEqual(['工作'])
  expect(save).toHaveBeenCalledOnce()
  await expect(dispatchBackendRequest('groups:create', [{ name: '' }], 'main')).rejects.toThrow()
  trusted.mockImplementationOnce(() => { throw new Error('不受信任') })
  await expect(dispatchBackendRequest('groups:list', [], 'main')).rejects.toThrow('不受信任')
})
