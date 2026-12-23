import {
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { BackupManager } from '../../src/main/backups'

const directories: string[] = []

afterEach(() => {
  while (directories.length > 0) {
    rmSync(directories.pop()!, { recursive: true, force: true })
  }
})

function createDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'autologin-backups-'))
  directories.push(directory)
  return directory
}

function shell(value: string): string {
  return JSON.stringify({ schemaVersion: 2, tabs: [], settings: {}, tabBlobs: {}, value })
}

describe('BackupManager', () => {
  it('keeps only the latest three encrypted snapshots', () => {
    const directory = createDirectory()
    const vaultPath = join(directory, 'vault.enc')
    const manager = new BackupManager(join(directory, 'backups'))
    const baseTime = Math.floor(Date.now() / 1000) - 500

    for (let index = 0; index < 5; index += 1) {
      writeFileSync(vaultPath, shell(`encrypted-${index}`), 'utf8')
      const record = manager.createFromVault(vaultPath)
      expect(record).not.toBeNull()
      const path = join(manager.path, record!.fileName)
      utimesSync(path, baseTime + index, baseTime + index)
    }

    const backups = manager.list()
    expect(backups).toHaveLength(3)
    const contents = backups.map((record) =>
      readFileSync(join(manager.path, record.fileName), 'utf8')
    )
    expect(contents).toEqual([shell('encrypted-4'), shell('encrypted-3'), shell('encrypted-2')])
  })

  it('rejects path traversal and resolves managed backup ids', () => {
    const directory = createDirectory()
    const vaultPath = join(directory, 'vault.enc')
    writeFileSync(vaultPath, shell('encrypted'), 'utf8')
    const manager = new BackupManager(join(directory, 'backups'))
    const record = manager.createFromVault(vaultPath)!

    expect(manager.resolve(record.id)).toBe(join(manager.path, record.fileName))
    expect(() => manager.resolve('../vault.enc')).toThrow('备份文件标识无效')
  })

  it('does not create a backup before the vault exists', () => {
    const directory = createDirectory()
    const manager = new BackupManager(join(directory, 'backups'))
    expect(manager.createFromVault(join(directory, 'vault.enc'))).toBeNull()
    expect(manager.list()).toEqual([])
  })

  it('uses a selected backup directory', () => {
    const directory = createDirectory()
    const backupDirectory = join(createDirectory(), 'selected-backups')
    const vaultPath = join(directory, 'vault.enc')
    writeFileSync(vaultPath, shell('encrypted'), 'utf8')
    const manager = new BackupManager(backupDirectory)

    const record = manager.createFromVault(vaultPath)

    expect(manager.path).toBe(backupDirectory)
    expect(record).not.toBeNull()
    expect(manager.list()).toHaveLength(1)
  })

  it('only clears owned snapshots in a shared directory', () => {
    const dir = createDirectory()
    const path = join(dir, 'vault.json')
    writeFileSync(path, shell('mixed'))
    const a = new BackupManager(dir, 'profile-a')
    const b = new BackupManager(dir, 'profile-b')
    const other = b.createFromVault(path)!
    for (let i = 0; i < 4; i++) a.createFromVault(path)
    new BackupManager(dir, 'profile-a').clear()
    expect(b.list().map(record => record.id)).toEqual([other.id])
    expect(readFileSync(path, 'utf8')).toBe(shell('mixed'))
  })

  it('preserves existing backups when the vault is malformed', () => {
    const directory = createDirectory()
    const vaultPath = join(directory, 'vault.json')
    const manager = new BackupManager(join(directory, 'backups'))
    writeFileSync(vaultPath, shell('valid'))
    const original = manager.createFromVault(vaultPath)!
    for (const invalid of ['broken', '{"schemaVersion":2,"tabs":[]}', '{']) {
      writeFileSync(vaultPath, invalid)
      expect(() => manager.createFromVault(vaultPath)).toThrow()
    }
    expect(manager.list().map((entry) => entry.id)).toEqual([original.id])
    expect(readFileSync(join(manager.path, original.id), 'utf8')).toBe(shell('valid'))
  })
})
