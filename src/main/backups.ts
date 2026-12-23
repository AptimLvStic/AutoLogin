import { parseEnvelope } from './vault'
import {
  closeSync,
  lstatSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { randomBytes, createHash } from 'node:crypto'
import type { BackupRecord } from '@shared/types'

const BACKUP_FILE_PATTERN = /^autologin-backup-\d{8}T\d{9}-(?:[a-f0-9]{16}-)?[a-f0-9]{6}\.enc$/
const MAX_BACKUPS = 3

export class BackupManager {
  private readonly directory: string

  private readonly owner: string

  constructor(directory: string, profile = directory) {
    this.owner = createHash('sha256').update(resolve(profile)).digest('hex').slice(0, 16)
    this.directory = resolve(directory)
  }

  get path(): string {
    return this.directory
  }

  createFromVault(vaultPath: string): BackupRecord | null {
    if (!existsSync(vaultPath)) {
      return null
    }
    const source = readFileSync(vaultPath)
    try {
      const shell = JSON.parse(source.toString('utf8'))
      if (shell?.schemaVersion !== 2 || !Array.isArray(shell.tabs) ||
          !shell.settings || typeof shell.settings !== 'object' || Array.isArray(shell.settings) ||
          !shell.tabBlobs || typeof shell.tabBlobs !== 'object' || Array.isArray(shell.tabBlobs) ||
          shell.plain?.identities?.length) throw new Error()
      for (const tab of shell.tabs) {
        if (!tab?.id || (tab.source !== 'bookmarks' && !shell.tabBlobs[tab.id])) throw new Error()
      }
      for (const blob of Object.values(shell.tabBlobs)) {
        if (typeof blob !== 'string') throw new Error()
        parseEnvelope(blob, 'autologin-vault')
      }
    } catch {
      throw new Error('保险库结构或加密载荷无效，已保留现有备份')
    }
    mkdirSync(this.directory, { recursive: true })
    const now = new Date()
    const fileName = `autologin-backup-${timestampForFile(now)}-${this.owner}-${randomBytes(3).toString('hex')}.enc`
    const target = join(this.directory, fileName)
    const temp = `${target}.${process.pid}.tmp`

    const file = openSync(temp, 'wx', 0o600)
    try {
      writeFileSync(file, source)
      fsyncSync(file)
    } finally {
      closeSync(file)
    }
    renameSync(temp, target)
    this.prune()
    return toRecord(target)
  }

  list(): BackupRecord[] {
    if (!existsSync(this.directory)) {
      return []
    }
    return readdirSync(this.directory)
      .filter((fileName) => BACKUP_FILE_PATTERN.test(fileName))
      .map((fileName) => join(this.directory, fileName))
      .filter((path) => lstatSync(path).isFile())
      .map(toRecord)
      .sort(
        (left, right) =>
          right.createdAt.localeCompare(left.createdAt) ||
          right.fileName.localeCompare(left.fileName)
      )
  }

  resolve(id: string): string {
    if (!BACKUP_FILE_PATTERN.test(id) || basename(id) !== id) {
      throw new Error('备份文件标识无效')
    }
    const path = join(this.directory, id)
    if (!existsSync(path) || !lstatSync(path).isFile()) {
      throw new Error('备份文件不存在或已被清理')
    }
    return path
  }

  clear(): void {
    this.prune(0)
  }

  private prune(keep = MAX_BACKUPS): void {
    for (const record of this.list().filter(item => item.id.split('-').at(-2) === this.owner).slice(keep)) {
      rmSync(join(this.directory, record.fileName), { force: true })
    }
  }
}

function timestampForFile(date: Date): string {
  const iso = date.toISOString()
  return `${iso.slice(0, 10).replace(/-/g, '')}T${iso
    .slice(11, 23)
    .replace(/[:.]/g, '')}`
}

function toRecord(path: string): BackupRecord {
  const stats = statSync(path)
  return {
    id: basename(path),
    fileName: basename(path),
    createdAt: stats.mtime.toISOString(),
    size: stats.size
  }
}
