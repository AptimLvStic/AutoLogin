import { afterEach, expect, it, vi } from 'vitest'
import { registerIdentityIpc } from '../../src/main/identity-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'
import type { VaultManager } from '../../src/main/vault'

const channels = ['list', 'candidates', 'reveal', 'otp-secret', 'otp', 'create', 'update', 'remove', 'import', 'apply', 'verify', 'verify-state', 'verify-confirm', 'verify-cancel'].map((name) => `identities:${name}`)
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('统一账号 IPC 校验来源、先准备密钥，并维持验证器状态处理', async () => {
  const prepare = vi.fn(async () => undefined)
  const log = vi.fn()
  const createIdentity = vi.fn().mockRejectedValue(new Error('统一账号封存失败'))
  const trusted = vi.fn()
  const identity = { username: 'fixture', password: 'secret' }
  const vault = { requireData: () => ({}), peekData: () => ({}), flushIdentities: vi.fn(async () => undefined) } as unknown as VaultManager
  registerIdentityIpc({
    assertTrustedSender: trusted, ensureVaultSecrets: prepare, firstIssue: (error) => error.issues[0]?.message ?? '无效',
    requireId: (value) => String(value), requireOptionalTabId: () => undefined, vault: () => vault,
    listIdentities: () => [], listIdentityCandidates: () => [], findIdentity: () => identity as never,
    createIdentity, updateIdentity: vi.fn(), removeIdentity: vi.fn(), importIdentity: vi.fn(), applyIdentityToAccounts: vi.fn(),
    safeLogValue: (value) => value, ensureLoginManagersReady: async () => undefined, getIdentityVerifier: () => null, log
  })
  expect(await dispatchBackendRequest('identities:reveal', ['id-1'], 'main')).toEqual({ username: 'fixture', password: 'secret' })
  expect(prepare).toHaveBeenCalledOnce()
  await expect(dispatchBackendRequest('identities:create', [
    { platform: 'github', username: 'fixture', password: 'secret' }
  ], 'main')).rejects.toThrow('封存失败')
  expect(log).not.toHaveBeenCalled()
  await expect(dispatchBackendRequest('identities:otp-secret', ['id-1'], 'main')).rejects.toThrow('尚未配置 OTP')
  expect(await dispatchBackendRequest('identities:verify-state', [], 'main')).toBeNull()
  trusted.mockImplementationOnce(() => { throw new Error('不受信任') })
  await expect(dispatchBackendRequest('identities:reveal', ['id-1'], 'main')).rejects.toThrow('不受信任')
})
