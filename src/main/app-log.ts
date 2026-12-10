import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import { dirname, join } from 'node:path'
import type { AppLogEntry, AppLogLevel } from '@shared/types'

const MAX_LOG_ENTRIES = 500
const MAX_LOG_FILE_BYTES = 512 * 1024
const LOG_TRIM_SLACK = 100
const lineCounts = new Map<string, number>()
const fileByteSizes = new Map<string, number>()
const openFileDescriptors = new Map<string, number>()
const ensuredDirectories = new Set<string>()

export function appLogPath(dataDirectory: string): string {
  return join(dataDirectory, 'logs', 'app.jsonl')
}

export function removeLegacyAccessLog(dataDirectory: string): boolean {
  const path = join(dataDirectory, 'logs', 'access.jsonl')
  if (!existsSync(path)) return false
  rmSync(path, { force: true })
  return true
}

export function appendAppLog(
  dataDirectory: string,
  input: {
    level: AppLogLevel
    category: string
    message: string
    details?: string
  }
): AppLogEntry {
  const path = appLogPath(dataDirectory)
  ensureDirectory(dirname(path))
  ensureLogStats(path)
  const entry: AppLogEntry = {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    level: input.level,
    category: sanitizeText(input.category, 40),
    message: sanitizeText(input.message, 500),
    ...(input.details?.trim()
      ? { details: sanitizeText(input.details, 2000) }
      : {})
  }
  const line = `${JSON.stringify(entry)}\n`
  const descriptor = openLogFile(path)
  writeSync(descriptor, line, null, 'utf8')
  const lineCount = (lineCounts.get(path) ?? 0) + 1
  const byteSize = (fileByteSizes.get(path) ?? 0) + Buffer.byteLength(line)
  lineCounts.set(path, lineCount)
  fileByteSizes.set(path, byteSize)
  if (
    byteSize > MAX_LOG_FILE_BYTES ||
    lineCount >= MAX_LOG_ENTRIES + LOG_TRIM_SLACK
  ) {
    rotateLogFile(path)
  }
  return entry
}

export function readAppLogs(dataDirectory: string, limit = 200): AppLogEntry[] {
  const path = appLogPath(dataDirectory)
  if (!existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((line) => {
      try {
        const entry = JSON.parse(line) as Partial<AppLogEntry>
        if (
          typeof entry.id !== 'string' ||
          typeof entry.timestamp !== 'string' ||
          typeof entry.level !== 'string' ||
          typeof entry.category !== 'string' ||
          typeof entry.message !== 'string'
        ) {
          return []
        }
        return [entry as AppLogEntry]
      } catch {
        return []
      }
    })
    .slice(-Math.max(1, Math.min(limit, MAX_LOG_ENTRIES)))
    .reverse()
}

export function clearAppLogs(dataDirectory: string): number {
  const path = appLogPath(dataDirectory)
  if (!existsSync(path)) return 0
  const count = readAppLogs(dataDirectory, MAX_LOG_ENTRIES).length
  closeLogFile(path)
  writeFileSync(path, '', { encoding: 'utf8', mode: 0o600 })
  lineCounts.set(path, 0)
  fileByteSizes.set(path, 0)
  return count
}

export function deleteAppLogs(dataDirectory: string, ids: string[]): number {
  const path = appLogPath(dataDirectory)
  if (!existsSync(path)) return 0
  const entries = readAppLogs(dataDirectory, MAX_LOG_ENTRIES)
  const selected = new Set(ids)
  const remaining = entries.filter((entry) => !selected.has(entry.id))
  if (remaining.length === entries.length) return 0
  const contents = remaining
    .reverse()
    .map((entry) => JSON.stringify(entry))
    .join('\n')
  closeLogFile(path)
  const serialized = contents ? `${contents}\n` : ''
  writeFileSync(path, serialized, {
    encoding: 'utf8',
    mode: 0o600
  })
  lineCounts.set(path, remaining.length)
  fileByteSizes.set(path, Buffer.byteLength(serialized))
  return entries.length - remaining.length
}

function ensureDirectory(directory: string): void {
  if (ensuredDirectories.has(directory)) return
  mkdirSync(directory, { recursive: true })
  ensuredDirectories.add(directory)
}

function ensureLogStats(path: string): void {
  if (lineCounts.has(path)) return
  if (!existsSync(path)) {
    lineCounts.set(path, 0)
    fileByteSizes.set(path, 0)
    return
  }
  const contents = readFileSync(path, 'utf8')
  lineCounts.set(
    path,
    contents.split(/\r?\n/).filter(Boolean).length
  )
  fileByteSizes.set(path, statSync(path).size)
}

function openLogFile(path: string): number {
  const existing = openFileDescriptors.get(path)
  if (existing !== undefined) return existing
  const descriptor = openSync(path, 'a', 0o600)
  openFileDescriptors.set(path, descriptor)
  return descriptor
}

function closeLogFile(path: string): void {
  const descriptor = openFileDescriptors.get(path)
  if (descriptor === undefined) return
  closeSync(descriptor)
  openFileDescriptors.delete(path)
}

function rotateLogFile(path: string): void {
  closeLogFile(path)
  if (existsSync(path)) {
    const rotated = `${path}.1`
    rmSync(rotated, { force: true })
    renameSync(path, rotated)
  }
  lineCounts.set(path, 0)
  fileByteSizes.set(path, 0)
}

function sanitizeText(value: string, maxLength: number): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)
}
