import { afterEach, expect, it, vi } from 'vitest'
import { registerAccountFlowIpc } from '../../src/main/account-flow-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'

const channels = ['accounts:set-active-recipe', 'accounts:delete-recipe', 'accounts:update-recipe', 'accounts:reorder', 'accounts:move-to-group']
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('账号流程处理器校验分组移动并保留服务返回', async () => {
  const move = vi.fn(() => [])
  registerAccountFlowIpc({
    assertTrustedSender: vi.fn(), requireId: value => String(value), firstIssue: error => error.issues[0]?.message ?? '无效输入',
    setActiveAccountRecipe: vi.fn(), deleteAccountRecipe: vi.fn(), updateAccountRecipe: vi.fn(), reorderAccounts: vi.fn(), moveAccountsToGroup: move
  })
  await expect(dispatchBackendRequest('accounts:move-to-group', [{ accountIds: [] }], 'main')).rejects.toThrow()
  await expect(dispatchBackendRequest('accounts:move-to-group', [{ accountIds: ['a'], groupPath: 'A/B' }], 'main')).resolves.toEqual([])
  expect(move).toHaveBeenCalledWith({ accountIds: ['a'], groupPath: 'A/B', tabId: 'local' })
})
