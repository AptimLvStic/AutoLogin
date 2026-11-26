import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import type { LocalDatabaseKind, RecentDatabaseRecord } from '@shared/types'

/**
 * 库索引：把「最近打开 / 固定」从加密 vault 里搬出来。
 *
 * 放在这里的原因：vault 未解锁时读不到 settings，冷启动打开外部库、以及标签条上
 * 的库列表都需要在解锁前就能列出库名与路径。这个文件只含路径和元数据，不含密码。
 */
const INDEX_FILE_NAME = 'databases.json'
const INDEX_VERSION = 1
/** 最近打开最多保留多少条（固定项不计入）。 */
const RECENT_LIMIT = 12

export interface DatabaseIndexRecord {
  path: string
  name: string
  kind: LocalDatabaseKind
  lastOpenedAt: string
  pinned: boolean
}

interface DatabaseIndexFile {
  version: number
  lastOpenedPath?: string
  records: DatabaseIndexRecord[]
}

function pathKey(value: string): string {
  try {
    return resolve(value).toLocaleLowerCase()
  } catch {
    return value.toLocaleLowerCase()
  }
}

function normalizeKind(value: unknown): LocalDatabaseKind {
  return value === 'kdbx' ? 'kdbx' : 'autologin'
}

export class DatabaseIndex {
  private readonly filePath: string
  private data: DatabaseIndexFile
  private warned = false

  constructor(configDirectory: string) {
    this.filePath = join(configDirectory, INDEX_FILE_NAME)
    this.data = this.read()
  }

  private read(): DatabaseIndexFile {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<DatabaseIndexFile>
      const records = Array.isArray(parsed.records) ? parsed.records : []
      return {
        version: INDEX_VERSION,
        lastOpenedPath:
          typeof parsed.lastOpenedPath === 'string' ? parsed.lastOpenedPath : undefined,
        records: records
          .filter(
            (entry): entry is DatabaseIndexRecord =>
              Boolean(entry) &&
              typeof entry.path === 'string' &&
              Boolean(entry.path) &&
              typeof entry.name === 'string'
          )
          .map((entry) => ({
            path: entry.path,
            name: entry.name,
            kind: normalizeKind(entry.kind),
            lastOpenedAt:
              typeof entry.lastOpenedAt === 'string' && entry.lastOpenedAt
                ? entry.lastOpenedAt
                : new Date(0).toISOString(),
            pinned: entry.pinned === true
          }))
      }
    } catch {
      return { version: INDEX_VERSION, records: [] }
    }
  }

  /** 写盘失败只吞掉错误：索引坏了也不能挡住打开数据库。 */
  private persist(): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.tmp`
      writeFileSync(temporary, JSON.stringify(this.data, null, 2), 'utf8')
      renameSync(temporary, this.filePath)
    } catch (error) {
      if (!this.warned) {
        this.warned = true
        console.error('[AutoLogin] 无法写入库索引', error)
      }
    }
  }

  records(): DatabaseIndexRecord[] {
    return this.data.records.map((record) => ({ ...record }))
  }

  lastOpenedPath(): string | undefined {
    return this.data.lastOpenedPath
  }

  find(path: string): DatabaseIndexRecord | undefined {
    const key = pathKey(path)
    return this.data.records.find((record) => pathKey(record.path) === key)
  }

  /** 记一次打开：更新名字/种类/时间，保留固定状态，并把该库排到最前。 */
  remember(record: RecentDatabaseRecord): void {
    const key = pathKey(record.path)
    const existing = this.data.records.find((item) => pathKey(item.path) === key)
    const next: DatabaseIndexRecord = {
      path: record.path,
      name: record.name || existing?.name || record.path,
      kind: normalizeKind(record.kind),
      lastOpenedAt: record.lastOpenedAt || new Date().toISOString(),
      pinned: existing?.pinned === true
    }
    const rest = this.data.records.filter((item) => pathKey(item.path) !== key)
    this.data.records = [next, ...rest]
    this.data.lastOpenedPath = next.path
    this.trim()
    this.persist()
  }

  /** 从旧版（存在 vault settings 里的最近打开）一次性补齐，不覆盖已有记录。 */
  merge(legacy: RecentDatabaseRecord[] | undefined): void {
    if (!Array.isArray(legacy) || legacy.length === 0) return
    let changed = false
    for (const record of legacy) {
      if (!record?.path) continue
      const key = pathKey(record.path)
      if (this.data.records.some((item) => pathKey(item.path) === key)) continue
      this.data.records.push({
        path: record.path,
        name: record.name || record.path,
        kind: normalizeKind(record.kind),
        lastOpenedAt: record.lastOpenedAt || new Date(0).toISOString(),
        pinned: false
      })
      if (!this.data.lastOpenedPath) this.data.lastOpenedPath = record.path
      changed = true
    }
    if (changed) {
      this.trim()
      this.persist()
    }
  }

  forget(path: string): void {
    const key = pathKey(path)
    const before = this.data.records.length
    this.data.records = this.data.records.filter((record) => pathKey(record.path) !== key)
    if (this.data.lastOpenedPath && pathKey(this.data.lastOpenedPath) === key) {
      this.data.lastOpenedPath = undefined
    }
    if (this.data.records.length !== before) this.persist()
  }

  setPinned(path: string, pinned: boolean): void {
    const key = pathKey(path)
    const record = this.data.records.find((item) => pathKey(item.path) === key)
    if (!record) return
    if (record.pinned === pinned) return
    record.pinned = pinned
    this.persist()
  }

  /** 固定项不设上限，其余按最近打开截断。 */
  private trim(): void {
    const pinned = this.data.records.filter((record) => record.pinned)
    const rest = this.data.records
      .filter((record) => !record.pinned)
      .sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))
      .slice(0, RECENT_LIMIT)
    const keep = new Set([...pinned, ...rest].map((record) => record.path))
    this.data.records = this.data.records.filter((record) => keep.has(record.path))
  }
}
