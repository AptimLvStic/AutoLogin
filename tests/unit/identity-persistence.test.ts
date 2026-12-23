import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { VaultManager } from '../../src/main/vault'
import { createIdentityService } from '../../src/main/identity-service'
import { migrateDataDirectory } from '../../src/main/data-location'
import { requestNative } from '../../src/tauri/backend-runtime'

vi.mock('../../src/tauri/backend-runtime', async (original) => ({
  ...await original<typeof import('../../src/tauri/backend-runtime')>(),
  nativeChannelReadyNow: () => true,
  requestNative: vi.fn()
}))

let root: string
let directory: string
let vault: VaultManager
const native = vi.mocked(requestNative)
const service = createIdentityService({
  getVault: () => vault,
  moveAccountsToTrash: vi.fn(),
  toPublicAccount: vi.fn()
})
const input = { tabId: 'local', platform: 'github' as const, username: 'fixture', password: 'fixture-password' }
const now = '2026-01-01T00:00:00.000Z'
const legacy = { ...input, id: 'identity-1', platformName: 'GitHub', createdAt: now, updatedAt: now, enabled: true }

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'autologin-identities-'))
  directory = join(root, 'data')
  vault = new VaultManager(directory, () => undefined)
  await vault.create()
  vault.requireData().tabs.push({
    id: 'local', source: 'local', name: '测试库', hidden: false, color: '#123456', createdAt: now, updatedAt: now
  })
  await vault.saveAsync()
  // 用不透明编号模拟系统封存，既不调用系统凭据，也不把明文写入模拟密文。
  const store = new Map<string, string>()
  native.mockReset().mockImplementation(async (action, payload) => {
    const { data } = payload as { data: string }
    if (action === 'dpapi-protect') {
      const id = Buffer.from('sealed-' + store.size).toString('base64')
      store.set(id, data)
      return { data: id }
    }
    if (action === 'dpapi-unprotect' && store.has(data)) return { data: store.get(data) }
    throw new Error('无法解封')
  })
})

afterEach(async () => {
  await vault.flushShellWrite()
  vault.lock()
  rmSync(root, { recursive: true, force: true })
})

it('第一次封存失败不发布账号、不写明文，重试后迁移目录仍能读回', async () => {
  native.mockRejectedValueOnce(new Error('系统保护失败'))
  await expect(service.createIdentity(input)).rejects.toThrow('系统保护失败')
  expect(service.listIdentities()).toEqual([])
  expect(existsSync(join(directory, 'vault.identities.dpapi'))).toBe(false)
  await vault.saveAsync()
  const view = await service.createIdentity(input)
  await vault.flushForMigration()
  for (const name of ['vault.json', 'vault.json.bak', 'vault.identities.dpapi']) {
    expect(readFileSync(join(directory, name), 'utf8')).not.toContain(input.password)
  }
  const moved = join(root, 'moved')
  migrateDataDirectory(join(root, 'config'), directory, moved)
  vault = new VaultManager(moved, () => undefined)
  await vault.loadSealedIdentities()
  expect(service.findIdentity(vault.requireData(), view.id).password).toBe(input.password)
})

it('普通保存路径也会等待封存结果，失败时不产生明文或伪成功', async () => {
  native.mockRejectedValueOnce(new Error('封存超时'))
  vault.requireData().identities.push(legacy)
  vault.save()
  await expect(vault.flushIdentities()).rejects.toThrow('封存超时')
  await vault.flushShellWrite()
  expect(readFileSync(vault.path, 'utf8')).not.toContain(input.password)
  vault.save()
  await vault.flushIdentities()
  vault = new VaultManager(directory, () => undefined)
  await vault.loadSealedIdentities()
  expect(vault.requireData().identities).toEqual([legacy])
})

it('保护期间锁库使在途写失效，原件不变且可继续迁移', async () => {
  const view = await service.createIdentity(input)
  await vault.flushIdentities()
  const seal = join(directory, 'vault.identities.dpapi')
  const before = readFileSync(seal)
  const updating = service.updateIdentity(view.id, { password: 'uncommitted' })
  vault.lock()
  await expect(updating).rejects.toMatchObject({ code: 'LOCKED' })
  await vault.flushForMigration()
  expect(readFileSync(seal)).toEqual(before)
  expect(service.findIdentity(vault.requireData(), view.id).password).toBe(input.password)
})

it('已有封存替换失败不改变密文、引用账号或密码历史', async () => {
  const view = await service.createIdentity(input)
  await vault.flushIdentities()
  const account = {
    id: 'a', siteId: 's', tabId: 'local', label: 'demo', username: input.username, password: input.password,
    identityId: view.id, favorite: false, loginStrategy: 'auto' as const, loginBrowser: 'standalone' as const,
    createdAt: now, updatedAt: now
  }
  vault.requireData().accounts.push(account)
  const seal = join(directory, 'vault.identities.dpapi')
  const original = readFileSync(seal)
  mkdirSync(seal + '.' + process.pid + '.tmp')
  await expect(service.updateIdentity(view.id, { password: 'changed' })).rejects.toThrow()
  expect(service.findIdentity(vault.requireData(), view.id).password).toBe(input.password)
  expect(account.password).toBe(input.password)
  expect(account).not.toHaveProperty('credentialHistory')
  expect(readFileSync(seal)).toEqual(original)
  vault = new VaultManager(directory, () => undefined)
  await vault.loadSealedIdentities()
  expect(service.findIdentity(vault.requireData(), view.id).password).toBe(input.password)
})

it('旧明文外壳迁移失败保留原件，成功后主文件与备份均不含旧密码', async () => {
  const shell = JSON.parse(readFileSync(vault.path, 'utf8'))
  shell.plain.identities = [legacy]
  const original = JSON.stringify(shell)
  writeFileSync(vault.path, original)
  writeFileSync(vault.path + '.bak', original)
  vault = new VaultManager(directory, () => undefined)
  native.mockRejectedValueOnce(new Error('超时'))
  await expect(vault.loadSealedIdentities()).rejects.toThrow('超时')
  expect(readFileSync(vault.path, 'utf8')).toBe(original)
  expect(() => vault.save()).toThrow(/保留原保险库/)
  await vault.loadSealedIdentities()
  expect(vault.requireData().identities).toEqual([legacy])
  for (const file of [vault.path, vault.path + '.bak']) {
    expect(readFileSync(file, 'utf8')).not.toContain(input.password)
  }
  vault = new VaultManager(directory, () => undefined)
  await vault.loadSealedIdentities()
  expect(vault.requireData().identities).toEqual([legacy])
})

it('换用户或解封超时不能用空列表覆盖原密文，旧包装仍可重试读取', async () => {
  const seal = join(directory, 'vault.identities.dpapi')
  const bytes = JSON.stringify({ data: [1, 2, 3] })
  writeFileSync(seal, bytes)
  await expect(vault.loadSealedIdentities()).rejects.toThrow('无法解封')
  await expect(service.createIdentity(input)).rejects.toThrow(/尚未解封/)
  expect(readFileSync(seal, 'utf8')).toBe(bytes)
  native.mockResolvedValueOnce({ data: [...Buffer.from(JSON.stringify({ identities: [legacy] }))] })
  await vault.loadSealedIdentities()
  expect(vault.requireData().identities).toEqual([legacy])
})
