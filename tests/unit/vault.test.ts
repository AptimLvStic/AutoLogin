import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VaultManager, VaultError, zeroizeTabKeys } from '../../src/main/vault'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'
import type { VaultData } from '@shared/types'

const directories: string[] = []
const managers: VaultManager[] = []
const DATABASE_PASSWORD = 'correct horse battery staple'

interface ShellSnapshot {
  tabBlobs: Record<string, string>
  tabRevisions?: Record<string, number>
}

function isShellSnapshot(value: unknown): value is ShellSnapshot {
  if (typeof value !== 'object' || value === null || !('tabBlobs' in value)) {
    return false
  }
  const blobs = value.tabBlobs
  if (typeof blobs !== 'object' || blobs === null) return false
  if (!Object.values(blobs).every((blob) => typeof blob === 'string')) return false
  const revisions = 'tabRevisions' in value ? value.tabRevisions : undefined
  if (revisions === undefined) return true
  if (typeof revisions !== 'object' || revisions === null) return false
  return Object.values(revisions).every((revision) => typeof revision === 'number')
}

function createManager(): {
  manager: VaultManager
  directory: string
  onLocked: ReturnType<typeof vi.fn>
} {
  const directory = mkdtempSync(join(tmpdir(), 'autologin-vault-'))
  directories.push(directory)
  const onLocked = vi.fn()
  const manager = new VaultManager(directory, onLocked)
  managers.push(manager)
  return { manager, directory, onLocked }
}

const DEMO_TAB = {
  id: 'local',
  name: '本地数据库',
  color: '#5C6BFF',
  source: 'local' as const,
  hidden: false,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z'
}

function addDemoAccount(manager: VaultManager): void {
  const data = manager.requireData()
  if (!data.tabs.some((tab) => tab.id === 'local')) {
    data.tabs.push({ ...DEMO_TAB })
  }
  data.sites.push({
    id: 'site-1',
    tabId: 'local',
    name: 'Fixture',
    startUrl: 'https://example.test/login',
    allowedOrigins: ['https://example.test'],
    autoSubmit: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  })
  data.accounts.push({
    id: 'account-1',
    tabId: 'local',
    siteId: 'site-1',
    label: 'Main',
    username: 'tester@example.test',
    password: 'never-write-this-in-plaintext',
    favorite: true,
    loginStrategy: 'auto',
    loginBrowser: 'standalone',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  })
  manager.save()
}

async function openDemoTab(manager: VaultManager): Promise<void> {
  const data = manager.requireData()
  if (!data.tabs.some((tab) => tab.id === 'local')) {
    data.tabs.push({ ...DEMO_TAB })
    manager.save()
  }
  if (!manager.tabHasStoredData('local')) {
    // 新建数据库：密钥来自创建时设置的密码，不再靠“解锁”顺带造一把。
    await manager.adoptTabKey('local', DATABASE_PASSWORD)
    return
  }
  await manager.unlockTab('local', DATABASE_PASSWORD)
}

afterEach(async () => {
  // PERF-01 起外壳写盘是异步串行的：先等所有实例的队列落盘，再删临时目录，
  // 否则 rename 可能落在 rmSync 之后，Windows 上表现为 ENOTEMPTY / 偶发红。
  await Promise.all(managers.map((manager) => manager.flushShellWrite().catch(() => undefined)))
  managers.length = 0
  while (directories.length > 0) {
    rmSync(directories.pop()!, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 50
    })
  }
})

describe('VaultManager', () => {
  it('does not finish an in-flight unlock after all databases are locked', async () => {
    const { manager } = createManager()
    await manager.create()
    await openDemoTab(manager)
    addDemoAccount(manager)
    manager.save()
    manager.lock()

    const unlocking = manager.unlockTab('local', DATABASE_PASSWORD)
    manager.lock()
    await expect(unlocking).rejects.toMatchObject({ code: 'LOCKED' })
    expect(manager.status().tabs).toEqual([{ id: 'local', locked: true }])
    expect(manager.requireData().accounts).toEqual([])
  })

  it('creates a plaintext shell but keeps every database encrypted', async () => {
    const { manager } = createManager()
    await manager.create()
    expect(manager.requireData().tabs).toEqual([])
    await openDemoTab(manager)
    addDemoAccount(manager)
    manager.save()
    await manager.flushShellWrite()

    const raw = readFileSync(manager.path, 'utf8')
    expect(raw).not.toContain('never-write-this-in-plaintext')
    expect(raw).not.toContain('tester@example.test')
    expect(raw).toContain('"tabBlobs"')

    manager.lock()
    expect(manager.status().unlocked).toBe(false)
    expect(manager.requireData().accounts).toEqual([])
    expect(manager.status().tabs).toEqual([{ id: 'local', locked: true }])

    await manager.unlockTab('local', DATABASE_PASSWORD)
    expect(manager.requireData().accounts[0]?.password).toBe(
      'never-write-this-in-plaintext'
    )
    expect(manager.status().tabs).toEqual([{ id: 'local', locked: false }])
  })

  it('locks one database without reporting the vault as fully locked', async () => {
    const { manager, onLocked } = createManager()
    await manager.create()
    await openDemoTab(manager)
    manager.requireData().tabs.push({
      ...DEMO_TAB,
      id: 'second',
      name: '第二数据库'
    })
    manager.save()
    await manager.adoptTabKey('second', DATABASE_PASSWORD)

    expect(manager.status().unlocked).toBe(true)
    const status = manager.lockTab('local')

    expect(onLocked).toHaveBeenCalledTimes(1)
    expect(status.unlocked).toBe(true)
    expect(status.tabs).toEqual([
      { id: 'local', locked: true },
      { id: 'second', locked: false }
    ])

    manager.lock()
    expect(manager.status().unlocked).toBe(false)
  })

  it('keeps unified accounts readable while every database is locked', async () => {
    const { manager } = createManager()
    await manager.create()
    await openDemoTab(manager)
    addDemoAccount(manager)
    const data = manager.requireData()
    data.identities.push({
      id: 'identity-1',
      tabId: 'local',
      platform: 'github',
      platformName: 'GitHub',
      username: 'unified@example.test',
      password: 'unified-password',
      enabled: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
    manager.save()
    await manager.flushShellWrite()

    // 锁库后统一账号仍可从内存读取，但不得写入明文外壳。
    const raw = readFileSync(manager.path, 'utf8')
    expect(raw).not.toContain('never-write-this-in-plaintext')
    expect(raw).not.toContain('unified@example.test')
    expect(raw).not.toContain('unified-password')

    manager.lock()
    expect(manager.status().unlocked).toBe(false)
    expect(manager.requireData().accounts).toEqual([])
    expect(manager.requireData().identities.map((entry) => entry.username)).toEqual([
      'unified@example.test'
    ])

    // 解锁时不能把外壳里的那份覆盖丢。
    await manager.unlockTab('local', DATABASE_PASSWORD)
    expect(manager.requireData().identities.map((entry) => entry.id)).toEqual(['identity-1'])
  })

  it('merges legacy per-database unified accounts without duplicating them', async () => {
    const { manager } = createManager()
    await manager.create()
    await openDemoTab(manager)
    manager.requireData().identities.push({
      id: 'identity-1',
      tabId: 'local',
      platform: 'github',
      platformName: 'GitHub',
      username: 'unified@example.test',
      password: 'unified-password',
      enabled: true,
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z'
    })
    manager.save()

    // 旧版本按库各存了一份统一账号：解锁合并时以壳里那份为准，
    // 同 id 的副本、以及「平台 + 用户名」相同的旧副本都不能变成第二条记录。
    vi.spyOn(manager, 'commitIdentities').mockImplementation(async (next) => {
      manager.requireData().identities = next
    })
    const merge: unknown = Reflect.get(manager, 'migrateSliceIdentities')
    if (typeof merge !== 'function') {
      throw new Error('VaultManager 缺少 migrateSliceIdentities 内部方法')
    }
    await merge.call(manager, 'local', {
      sites: [],
      accounts: [],
      groupDefinitions: [],
      deletedAccounts: [],
      identities: [
        {
          id: 'identity-1',
          tabId: 'other',
          platform: 'github',
          platformName: 'GitHub',
          username: 'unified@example.test',
          password: 'stale-unified-password',
          enabled: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z'
        },
        {
          id: 'legacy-copy',
          tabId: 'other',
          platform: 'github',
          platformName: 'GitHub',
          username: 'unified@example.test',
          password: 'unified-password',
          enabled: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z'
        },
        {
          id: 'legacy-2',
          tabId: 'other',
          platform: 'gitlab',
          platformName: 'GitLab',
          username: 'legacy@example.test',
          password: 'unified-password',
          enabled: true,
          createdAt: '2026-01-01T00:00:00.000Z',
          updatedAt: '2026-01-01T00:00:00.000Z'
        }
      ]
    })

    const identities = manager.requireData().identities
    expect(identities.map((entry) => entry.id)).toEqual(['identity-1', 'legacy-2'])
    expect(identities[0]?.password).toBe('unified-password')
    expect(identities[1]?.tabId).toBe('local')
  })

  it('gates every database behind Windows Hello unless the user opted out', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)

    // 默认开启：刚建的库就要过 Hello。
    expect(manager.requiresHello('local')).toBe(true)
    expect(manager.status().helloGates).toEqual(['local'])

    // 关掉后记成例外，写盘并跨重启保留。
    expect(manager.setHelloGate('local', false)).toBe(false)
    expect(manager.requiresHello('local')).toBe(false)
    expect(manager.status().helloGates).toEqual([])
    await manager.flushShellWrite()

    const fresh = new VaultManager(directory, () => undefined)
    managers.push(fresh)
    expect(fresh.requiresHello('local')).toBe(false)

    // 再打开就清掉例外。
    expect(fresh.setHelloGate('local', true)).toBe(true)
    expect(fresh.requiresHello('local')).toBe(true)
    expect(fresh.status().helloGates).toEqual(['local'])
  })

  it('changing the new database Hello default preserves existing database gates', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)
    expect(manager.requiresHello('local')).toBe(true)
    manager.updateSettings({ defaultDatabaseHello: false })
    await manager.flushShellWrite()
    expect(manager.requiresHello('local')).toBe(true)
    const fresh = new VaultManager(directory, () => undefined)
    managers.push(fresh)
    fresh.status()
    expect(fresh.getSettings().defaultDatabaseHello).toBe(false)
    expect(fresh.requiresHello('local')).toBe(true)
  })

  it('keeps the sealed unified accounts untouched until they are unsealed', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)

    const sealPath = join(directory, 'vault.identities.dpapi')
    const sealedBytes = Buffer.from([7, 8, 9, 10])
    writeFileSync(sealPath, sealedBytes)
    await manager.flushShellWrite()
    const shell = JSON.parse(readFileSync(manager.path, 'utf8')) as Record<string, unknown>
    writeFileSync(
      manager.path,
      JSON.stringify({
        ...shell,
        identitiesSealed: true,
        plain: { ...(shell.plain as Record<string, unknown>), identities: [] }
      })
    )

    // 测试环境没有本地命令通道，解封会被跳过：这时绝不能拿空列表去覆盖密文。
    const fresh = new VaultManager(directory, () => undefined)
    managers.push(fresh)
    await fresh.loadSealedIdentities()
    fresh.requireData()
    fresh.save()

    expect(readFileSync(sealPath)).toEqual(sealedBytes)
  })

  it('adopts a key for a tab that only exists in the freshly replaced tab list', async () => {
    const { manager } = createManager()
    await manager.create()
    // 导入流程会先整体替换 data.tabs，此时外壳里还是旧数组，adoptTabKey 也必须能找到新库。
    const imported = {
      ...DEMO_TAB,
      id: 'imported',
      name: '导入的库',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z'
    }
    const data = manager.requireData()
    data.tabs = [imported]
    data.sites = []
    data.accounts = []

    await manager.adoptTabKey('imported', DATABASE_PASSWORD)

    expect(manager.status().tabs).toEqual([{ id: 'imported', locked: false }])
    await manager.flushShellWrite()
    expect(readFileSync(manager.path, 'utf8')).toContain('"imported"')

    manager.lock()
    await manager.unlockTab('imported', DATABASE_PASSWORD)
    expect(manager.status().tabs).toEqual([{ id: 'imported', locked: false }])
  })

  it('rejects a wrong database password', async () => {
    const { manager } = createManager()
    await manager.create()
    await openDemoTab(manager)
    manager.lock()

    await expect(manager.unlockTab('local', 'not the right password')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD'
    })
    expect(manager.status().tabs[0]?.locked).toBe(true)
  })

  it('saves interactively through asynchronous file I/O', async () => {
    const { manager } = createManager()
    await manager.create()
    await openDemoTab(manager)
    addDemoAccount(manager)
    manager.requireData().accounts[0]!.label = '异步保存'

    await manager.saveAsync()
    manager.lock()
    await manager.unlockTab('local', DATABASE_PASSWORD)

    expect(manager.requireData().accounts[0]?.label).toBe('异步保存')
  })

  it('reports write failures to saveAsync and allows a later retry', async () => {
    const { manager } = createManager()
    await manager.create()
    await manager.flushShellWrite()
    const write = vi.spyOn(manager as unknown as { writeShellFileNow: () => Promise<void> }, 'writeShellFileNow')
    write.mockRejectedValueOnce(new Error('ENOSPC'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    try {
      await expect(manager.saveAsync()).rejects.toThrow('ENOSPC')
      await expect(manager.saveAsync()).resolves.toBeUndefined()
    } finally {
      write.mockRestore()
      log.mockRestore()
    }
  })

  it('propagates a synchronous save write failure through its IPC response', async () => {
    const { manager } = createManager()
    await manager.create()
    await manager.flushShellWrite()
    const write = vi.spyOn(manager as unknown as { writeShellFileNow: () => Promise<void> }, 'writeShellFileNow')
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    ipcMain.handle('test:vault-save', () => {
      manager.save()
      return { saved: true }
    })
    try {
      write.mockRejectedValueOnce(new Error('ENOSPC'))
      await expect(dispatchBackendRequest('test:vault-save', [])).rejects.toThrow('ENOSPC')
      await expect(dispatchBackendRequest('test:vault-save', [])).resolves.toEqual({ saved: true })
    } finally {
      ipcMain.removeHandler('test:vault-save')
      write.mockRestore()
      log.mockRestore()
    }
  })

  it('rejects a damaged restore without replacing the vault or its backup', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await manager.flushShellWrite()
    const before = readFileSync(manager.path, 'utf8')
    const backup = join(directory, 'vault.json.bak')
    writeFileSync(backup, 'previous backup')
    const damaged = join(directory, 'damaged.json')
    writeFileSync(damaged, JSON.stringify({ ...JSON.parse(before), tabBlobs: { bad: '{}' } }))
    await expect(manager.restoreEncryptedFrom(damaged)).rejects.toThrow()
    expect(readFileSync(manager.path, 'utf8')).toBe(before)
    expect(readFileSync(backup, 'utf8')).toBe('previous backup')
  })

  it('persists the auto-lock setting across lock and unlock', async () => {
    const { manager } = createManager()
    await manager.create()
    manager.updateSettings({ autoLockMinutes: 15 })
    manager.lock()

    expect(manager.status().autoLockMinutes).toBe(15)
    expect(manager.getSettings()).toEqual(
      expect.objectContaining({
        autoLockMinutes: 15,
        colorMode: 'light',
        language: 'zh-CN',
        interfaceScale: 110
      })
    )
  })

  it('applies a 30-minute timeout immediately and restarts it on activity', async () => {
    const { manager, onLocked } = createManager()
    await manager.create()
    await openDemoTab(manager)
    await manager.flushShellWrite()
    vi.useFakeTimers()
    try {
      manager.updateSettings({ autoLockMinutes: 30 })
      vi.advanceTimersByTime(10 * 60_000)
      expect(onLocked).not.toHaveBeenCalled()
      manager.touch()
      vi.advanceTimersByTime(30 * 60_000 - 1)
      expect(onLocked).not.toHaveBeenCalled()
      vi.advanceTimersByTime(1)
      expect(onLocked).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('从不自动锁定会取消已有计时器，重新设置时恢复计时', async () => {
    const { manager, onLocked } = createManager()
    await manager.create()
    await openDemoTab(manager)
    await manager.flushShellWrite()
    vi.useFakeTimers()
    try {
      manager.updateSettings({ autoLockMinutes: 5 })
      vi.advanceTimersByTime(4 * 60_000)
      manager.updateSettings({ autoLockMinutes: 0 })
      vi.advanceTimersByTime(60 * 60_000)
      expect(onLocked).not.toHaveBeenCalled()
      expect(manager.status().tabs.find((tab) => tab.id === 'local')?.locked).toBe(false)
      manager.updateSettings({ autoLockMinutes: 5 })
      vi.advanceTimersByTime(5 * 60_000)
      expect(onLocked).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('从不自动锁定可持久保存且不影响手动锁定', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)
    manager.updateSettings({ autoLockMinutes: 0 })
    await manager.flushShellWrite()
    manager.lock()
    expect(manager.status().tabs.find((tab) => tab.id === 'local')?.locked).toBe(true)
    const fresh = new VaultManager(directory, () => undefined)
    managers.push(fresh)
    fresh.status()
    expect(fresh.getSettings().autoLockMinutes).toBe(0)
  })

  it('keeps the tab list after lock', async () => {
    const { manager } = createManager()
    await manager.create()
    await openDemoTab(manager)
    manager.lock()

    expect(manager.requireData().tabs).toEqual([
      expect.objectContaining({ id: 'local', name: '本地数据库', source: 'local' })
    ])
    expect(manager.status().tabs).toEqual([{ id: 'local', locked: true }])
  })

  it('merges scale updates without overwriting unrelated settings', async () => {
    const { manager } = createManager()
    await manager.create()

    manager.updateSettings({ autoLockMinutes: 30, trashRetentionDays: 30 })
    manager.updateSettings({
      interfaceScale: 115,
      fontSizeScale: 120
    })

    expect(manager.getSettings()).toEqual({
      autoLockMinutes: 30,
      trashRetentionDays: 30,
      colorMode: 'light',
      language: 'zh-CN',
      interfaceScale: 115,
      fontSizeScale: 120,
      loginFailureThreshold: 3,
      accountCopyShortcutEnabled: false,
      accountCopyShortcut: 'Ctrl+C',
      accountUsernameCopyShortcut: 'Ctrl+B',
      accountUrlCopyShortcut: 'Ctrl+U',
      hudUsernameShortcut: 'Ctrl+Shift+U',
      hudPasswordShortcut: 'Ctrl+Shift+P',
      hudOtpShortcut: 'Ctrl+Shift+O',
      hudFinishShortcut: 'Ctrl+Shift+Enter',
      defaultLoginBrowser: 'builtin',
      pureBrowserMode: true,
      restoreLastDatabase: true,
      keepClosedDatabases: true,
      browserUrlMatching: true,
      browserExecutablePath: '',
      hudEnabled: true,
      hudLogo: '',
      captchaOcrEnabled: true,
      showAccountOtp: false,
      autoAcceptAgreements: true,
      defaultAutoSubmit: true,
      databaseCrypto: { cipher: 'aes-256-gcm', kdf: 'standard' },
      defaultDatabaseHello: true,
      proxy: {
        mode: 'custom',
        enabled: true,
        protocol: 'http',
        host: '',
        port: 8080,
        bypassList: 'localhost, 127.0.0.1, ::1',
        testUrl: 'https://www.google.com/'
      },
      recordingDraftDirectory: '',
      groupOrder: [],
      groupOrders: {},
      recentDatabases: [],
      trustedCertificateSpki: []
    })
  })

  it('persists customized floating badge shortcuts across restart', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    manager.updateSettings({ hudUsernameShortcut: 'Ctrl+Alt+U', hudFinishShortcut: 'Alt+Shift+F12' })
    await manager.flushShellWrite()
    const fresh = new VaultManager(directory, () => undefined)
    managers.push(fresh)
    fresh.status()
    expect(fresh.getSettings()).toEqual(expect.objectContaining({
      hudUsernameShortcut: 'Ctrl+Alt+U',
      hudPasswordShortcut: 'Ctrl+Shift+P',
      hudFinishShortcut: 'Alt+Shift+F12'
    }))
  })

  it('re-encrypts a database with a new password', async () => {
    const { manager } = createManager()
    await manager.create()
    await openDemoTab(manager)
    await manager.changeTabPassword(
      'local',
      DATABASE_PASSWORD,
      'a different long database password'
    )
    manager.lock()

    await expect(manager.unlockTab('local', DATABASE_PASSWORD)).rejects.toBeInstanceOf(
      VaultError
    )
    await manager.unlockTab('local', 'a different long database password')
    expect(manager.status().tabs[0]?.locked).toBe(false)
  })

  it('re-encrypts a database with a different cipher and derivation strength', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)
    addDemoAccount(manager)

    expect(manager.tabCrypto('local')).toMatchObject({
      cipher: 'aes-256-gcm',
      memoryKiB: 64 * 1024,
      iterations: 3,
      parallelism: 1,
      kdfPreset: 'standard'
    })

    await manager.changeTabCrypto('local', DATABASE_PASSWORD, 'chacha20-poly1305', {
      memoryKiB: 128 * 1024,
      iterations: 4,
      parallelism: 1
    })

    await manager.flushShellWrite()
    const raw = readFileSync(join(directory, 'vault.json'), 'utf8')
    expect(raw).toContain('chacha20-poly1305')
    expect(raw).not.toContain('never-write-this-in-plaintext')
    expect(manager.tabCrypto('local')).toMatchObject({
      cipher: 'chacha20-poly1305',
      memoryKiB: 128 * 1024,
      iterations: 4,
      kdfPreset: 'hardened'
    })

    manager.lock()
    await expect(manager.unlockTab('local', 'not the password')).rejects.toBeInstanceOf(
      VaultError
    )
    await manager.unlockTab('local', DATABASE_PASSWORD)
    expect(manager.status().tabs[0]?.locked).toBe(false)
    expect(manager.requireData().accounts[0]?.password).toBe('never-write-this-in-plaintext')
  })

  it('uses the configured profile for newly adopted databases', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    manager.updateSettings({
      databaseCrypto: { cipher: 'chacha20-poly1305', kdf: 'maximum' }
    })
    manager.requireData().tabs.push({ ...DEMO_TAB, name: '导入库', source: 'kdbx' })
    manager.save()
    addDemoAccount(manager)
    await manager.adoptTabKey('local', DATABASE_PASSWORD)

    expect(manager.tabCrypto('local')).toMatchObject({
      cipher: 'chacha20-poly1305',
      memoryKiB: 256 * 1024,
      iterations: 6,
      kdfPreset: 'maximum'
    })
    await manager.flushShellWrite()
    expect(readFileSync(join(directory, 'vault.json'), 'utf8')).toContain('chacha20-poly1305')

    manager.lock()
    await manager.unlockTab('local', DATABASE_PASSWORD)
    expect(manager.requireData().accounts[0]?.username).toBe('tester@example.test')
  })

  it('exports and restores the encrypted shell without exposing plaintext', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)
    addDemoAccount(manager)
    const exported = join(directory, 'export.json')
    await manager.flushShellWrite()
    copyFileSync(manager.path, exported)

    const exportedRaw = readFileSync(exported, 'utf8')
    expect(exportedRaw).toContain('"tabBlobs"')
    expect(exportedRaw).not.toContain('never-write-this-in-plaintext')

    manager.requireData().accounts[0]!.username = 'changed@example.test'
    manager.save()
    await manager.restoreEncryptedFrom(exported)
    expect(manager.status().unlocked).toBe(false)

    await manager.unlockTab('local', DATABASE_PASSWORD)
    expect(manager.requireData().accounts[0]?.username).toBe('tester@example.test')
  })

  it('writes per-database snapshot files with the database key', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)
    addDemoAccount(manager)
    const snapshotPath = join(directory, 'tabs', 'local.autologin')
    manager.writeTabSnapshot(snapshotPath, 'local', manager.requireData())
    const raw = readFileSync(snapshotPath, 'utf8')
    expect(raw).not.toContain('never-write-this-in-plaintext')

    manager.lock()
    expect(() =>
      manager.writeTabSnapshot(snapshotPath, 'local', manager.requireData())
    ).toThrowError(VaultError)
  })

  it('adopts a database key so freshly imported rows survive a restart', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    manager.requireData().tabs.push({ ...DEMO_TAB, name: 'KeePass 导入', source: 'kdbx' })
    manager.save()

    // 导入路径：行先写进内存，这时还没有这个库的密钥。
    addDemoAccount(manager)
    expect(manager.requireData().accounts).toHaveLength(1)
    await manager.adoptTabKey('local', DATABASE_PASSWORD)
    manager.lock()

    await manager.unlockTab('local', DATABASE_PASSWORD)
    expect(manager.requireData().accounts[0]?.username).toBe('tester@example.test')
    await manager.flushShellWrite()
    expect(readFileSync(join(directory, 'vault.json'), 'utf8')).not.toContain(
      'never-write-this-in-plaintext'
    )
  })

  it('refuses to unlock a database that has no encrypted payload yet', async () => {
    const { manager } = createManager()
    await manager.create()
    manager.requireData().tabs.push({ ...DEMO_TAB })
    manager.save()
    manager.lock()

    await expect(manager.unlockTab('local', DATABASE_PASSWORD)).rejects.toMatchObject({
      code: 'INVALID'
    })
    expect(manager.status().tabs).toEqual([{ id: 'local', locked: true }])
  })

  it('remembers databases that were already restored from their file copy', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    manager.requireData().tabs.push({ ...DEMO_TAB, source: 'kdbx' })
    manager.save()
    expect(manager.tabRecovered('local')).toBe(false)

    await manager.adoptTabKey('local', DATABASE_PASSWORD)
    expect(manager.tabRecovered('local')).toBe(true)
    await manager.flushShellWrite()
    expect(readFileSync(join(directory, 'vault.json'), 'utf8')).toContain('"recoveredTabs"')

    const fresh = new VaultManager(directory, () => undefined)
    managers.push(fresh)
    expect(fresh.tabRecovered('local')).toBe(true)
  })

  it('only re-encrypts the database whose content changed', async () => {
    const { manager, directory } = createManager()
    await manager.create()
    await openDemoTab(manager)
    addDemoAccount(manager)

    const data = manager.requireData()
    data.tabs.push({
      ...DEMO_TAB,
      id: 'second',
      name: '第二个库',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z'
    })
    data.sites.push({
      id: 'site-2',
      tabId: 'second',
      name: 'Second',
      startUrl: 'https://second.example.test/login',
      allowedOrigins: ['https://second.example.test'],
      autoSubmit: true,
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z'
    })
    data.accounts.push({
      id: 'account-2',
      tabId: 'second',
      siteId: 'site-2',
      label: 'Second',
      username: 'second@example.test',
      password: 'second-secret',
      favorite: false,
      loginStrategy: 'auto',
      loginBrowser: 'standalone',
      createdAt: '2026-01-02T00:00:00.000Z',
      updatedAt: '2026-01-02T00:00:00.000Z'
    })
    await manager.adoptTabKey('second', DATABASE_PASSWORD)
    manager.save()
    await manager.flushShellWrite()

    const shell: unknown = Reflect.get(manager, 'shell')
    if (!isShellSnapshot(shell)) {
      throw new Error('VaultManager 外壳缺少 tabBlobs/tabRevisions')
    }
    const localBlobBefore = shell.tabBlobs.local
    const secondBlobBefore = shell.tabBlobs.second
    const secondRevisionBefore = shell.tabRevisions?.second ?? 0
    expect(localBlobBefore).toBeTruthy()
    expect(secondBlobBefore).toBeTruthy()

    const account = manager
      .requireData()
      .accounts.find((entry) => entry.id === 'account-1')!
    account.label = '只改这一个'
    account.updatedAt = new Date().toISOString()
    manager.save({ tabIds: ['local'] })
    await manager.flushShellWrite()

    const afterShell: unknown = Reflect.get(manager, 'shell')
    if (!isShellSnapshot(afterShell)) {
      throw new Error('VaultManager 外壳缺少 tabBlobs/tabRevisions')
    }
    const after = afterShell
    expect(after.tabBlobs.local).not.toBe(localBlobBefore)
    expect(after.tabBlobs.second).toBe(secondBlobBefore)
    expect(after.tabRevisions?.second ?? 0).toBe(secondRevisionBefore)

    // 保存后重启读回，确认只写一个库也没有丢数据。
    const fresh = new VaultManager(directory, () => undefined)
    managers.push(fresh)
    await fresh.unlockTab('local', DATABASE_PASSWORD)
    expect(
      fresh.requireData().accounts.find((entry) => entry.id === 'account-1')?.label
    ).toBe('只改这一个')
  })

  it('zeroizes resident key material before dropping tab keys', () => {
    const key = Buffer.from('super-secret-key-material')
    const salt = Buffer.from('public-envelope-salt')
    const keys = new Map([['local', { key, salt }]])

    zeroizeTabKeys(keys)

    expect(keys.size).toBe(0)
    expect(key.every((byte) => byte === 0)).toBe(true)
    expect(salt.every((byte) => byte === 0)).toBe(true)
  })
})
