import { afterEach, expect, it, vi } from 'vitest'
import { registerTrashIpc } from '../../src/main/trash-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'

const channels = ['accounts:list-deleted', 'accounts:restore', 'accounts:restore-many', 'accounts:purge', 'accounts:purge-many']
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('回收站批量删除校验输入并同步清理状态', async () => {
  const purgeDeletedAccounts = vi.fn(() => 2)
  const removeStatuses = vi.fn()
  registerTrashIpc({
    assertTrustedSender: vi.fn(), requireOptionalTabId: () => undefined,
    requireId: value => String(value), firstIssue: error => error.issues[0]?.message ?? '无效输入',
    listDeletedAccounts: () => [], restoreDeletedAccount: vi.fn(), purgeDeletedAccount: vi.fn(),
    purgeDeletedAccounts, removeStatuses, log: vi.fn()
  })
  await expect(dispatchBackendRequest('accounts:purge-many', [[]], 'main')).rejects.toThrow()
  await expect(dispatchBackendRequest('accounts:purge-many', [['a', 'b']], 'main')).resolves.toEqual({ deleted: 2 })
  expect(purgeDeletedAccounts).toHaveBeenCalledWith(['a', 'b'])
  expect(removeStatuses).toHaveBeenCalledWith(['a', 'b'])
})
