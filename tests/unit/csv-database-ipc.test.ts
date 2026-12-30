import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { CsvFileSelection, DataImportResult, ImportPreview } from '@shared/types'

it('CSV 新建库只保存勾选项，迁移后主库和独立快照都能解锁', async () => {
  const root = mkdtempSync(join(tmpdir(), 'autologin-csv-ipc-'))
  const data = join(root, 'data')
  const pointer = join(root, 'config')
  const target = join(root, 'moved')
  const source = join(root, 'source.csv')
  const csv = [
    'siteName,startUrl,siteGroup,username,password,autoSubmit',
    'Portal,https://example.test/login,team,selected,selected-secret,true',
    'Portal,https://example.test/login,team,excluded,excluded-secret,true'
  ].join('\r\n')
  const password = 'test database password'
  vi.stubEnv('AUTOLOGIN_IS_PACKAGED', '0')
  vi.stubEnv('AUTOLOGIN_USER_DATA_DIR', data)
  vi.stubEnv('AUTOLOGIN_DATA_LOCATION_POINTER_DIR', pointer)
  try {
    writeFileSync(source, csv)
    const { app, dialog, dispatchBackendRequest } = await import('../../src/tauri/backend-runtime')
    expect(app.isPackaged).toBe(false)
    expect(app.getPath('userData')).toBe(data)
    const { VaultManager } = await import('../../src/main/vault')
    const { readDataDirectory } = await import('../../src/main/data-location')
    vi.spyOn(dialog, 'showOpenDialog')
      .mockResolvedValueOnce({ canceled: false, filePaths: [source] })
      .mockResolvedValueOnce({ canceled: false, filePaths: [target] })
    await import('../../src/main/index')
    const call = (name: string, ...args: unknown[]) => dispatchBackendRequest(name, args, 'main')
    await call('vault:create')
    const readSettings = VaultManager.prototype.getSettings
    vi.spyOn(VaultManager.prototype, 'getSettings').mockImplementation(function (this: InstanceType<typeof VaultManager>) {
      return { ...readSettings.call(this), defaultAutoSubmit: false }
    })
    const selection = await call('data:choose-csv', { mode: 'new', tabId: 'local' }) as CsvFileSelection
    const sheet = selection.sheets?.[0]
    expect(sheet?.suggested).toMatchObject({ siteName: 0, startUrl: 1, username: 3 })
    const preview = await call('data:import-csv', {
      token: selection.token, mapping: { sheet: 0, columns: sheet?.suggested, groupName: '巡检导入' }
    }) as ImportPreview
    const result = await call('data:commit-import', {
      token: preview.token, selectedIndexes: [0], databasePassword: password
    }) as DataImportResult
    expect(result).toMatchObject({ source: 'csv', accountsCreated: 1 })
    const output = join(root, 'report.csv')
    writeFileSync(output, 'existing')
    vi.spyOn(dialog, 'showSaveDialog').mockImplementationOnce(async () => {
      await call('vault:lock')
      return { canceled: false, filePath: output, filePaths: [output] }
    })
    await expect(call('data:export-records', {
      format: 'csv', fields: ['username'], tabId: result.tabId
    })).rejects.toThrow()
    expect(readFileSync(output, 'utf8')).toBe('existing')
    expect(readFileSync(source, 'utf8')).toBe(csv)
    for (const entry of readdirSync(data, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue
      expect(entry.name).not.toMatch(/\.csv$/i)
      expect(readFileSync(join(entry.parentPath, entry.name), 'utf8')).not.toMatch(/selected-secret|excluded-secret/)
    }
    await expect(call('app:choose-data-location')).resolves.toMatchObject({ status: 'changed' })
    expect(readDataDirectory(pointer)).toBe(target)
    const fresh = new VaultManager(target, () => undefined)
    await fresh.unlockTab(result.tabId, password)
    const tab = fresh.requireData().tabs.find(item => item.id === result.tabId)!
    expect(tab.source).toBe('local')
    expect(tab.databaseFileName).toMatch(/\.autologin$/)
    expect(tab.sourcePath).toBeUndefined()
    const file = join(target, 'tabs', 'autologin', tab.databaseFileName!)
    expect(existsSync(file)).toBe(true)
    const snapshot = await fresh.readEncryptedSnapshot(file, password)
    for (const db of [fresh.requireData(), snapshot]) {
      expect(db.sites).toEqual([expect.objectContaining({ autoSubmit: false, group: '巡检导入' })])
      expect(db.accounts.map(item => item.password)).toEqual(['selected-secret'])
    }
    fresh.lock()

    // 旧版 CSV 标签已有独立文件。升级后解锁沿用原分库载荷，不能覆盖旧文件。
    const shell = JSON.parse(readFileSync(fresh.path, 'utf8'))
    shell.tabs[0] = { ...tab, source: 'csv', databaseFileName: 'legacy.csv' }
    writeFileSync(fresh.path, JSON.stringify(shell))
    const folder = join(target, 'tabs', 'csv')
    mkdirSync(folder, { recursive: true })
    const legacyFile = join(folder, 'legacy.csv')
    writeFileSync(legacyFile, csv)
    const legacy = new VaultManager(target, () => undefined)
    await legacy.unlockTab(tab.id, password)
    expect(legacy.requireData().accounts.map(item => item.password)).toEqual(['selected-secret'])
    await legacy.saveAsync()
    legacy.lock()
    expect(readFileSync(legacyFile, 'utf8')).toBe(csv)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    rmSync(root, { recursive: true, force: true })
  }
})
