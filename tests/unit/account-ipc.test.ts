import { afterEach, expect, it, vi } from 'vitest'
import { registerAccountIpc } from '../../src/main/account-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'

const channels = ['accounts:list', 'accounts:create', 'accounts:update']
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('账号 IPC 保留输入校验与脱敏日志', async () => {
  const account = { site: { name: 'Example' }, username: 'alice' }
  const createAccount = vi.fn(() => account as never)
  const log = vi.fn()
  registerAccountIpc({
    assertTrustedSender: vi.fn(), requireId: value => String(value), firstIssue: error => error.issues[0]?.message ?? '无效输入',
    listAccounts: () => [], createAccount, updateAccount: vi.fn(), safeLogValue: () => 'a***', log
  })
  await expect(dispatchBackendRequest('accounts:create', [{}], 'main')).rejects.toThrow()
  await expect(dispatchBackendRequest('accounts:create', [{ siteId: 'site-1', label: 'Example', username: 'alice', password: 'secret' }], 'main')).resolves.toEqual(account)
  expect(createAccount).toHaveBeenCalledOnce()
  expect(log.mock.calls[0]?.[0].details).toBe('用户名：a***')
})
