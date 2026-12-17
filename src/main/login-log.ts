import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { LoginLogEntry, LoginLogQuery } from '@shared/types'

export function failureLogPath(userDataPath: string): string {
  return join(userDataPath, 'logs', 'login-failures.jsonl')
}

export function readLoginLogs(
  userDataPath: string,
  query: LoginLogQuery = {},
  limit = 1000
): LoginLogEntry[] {
  const path = failureLogPath(userDataPath)
  let content = ''
  try {
    content = readFileSync(path, 'utf8')
  } catch {
    return []
  }

  const querySiteName = normalizeFilter(query.siteName)
  const queryGroup = normalizeFilter(query.groupName)
  const entries = parseLoginLogLines(content).filter((entry) => {
    if (query.date && localDateKey(entry.timestamp) !== query.date) return false
    if (query.siteId && entry.siteId !== query.siteId) {
      if (!querySiteName || entry.siteName !== querySiteName) return false
    }
    if (querySiteName && entry.siteName !== querySiteName) return false
    if (queryGroup && entry.groupName !== queryGroup) return false
    if (query.status && entry.status !== query.status) return false
    return true
  })
  return entries.slice(-Math.max(1, Math.min(limit, 1000))).reverse()
}

export function readFailureLogs(userDataPath: string, limit = 200): LoginLogEntry[] {
  return readLoginLogs(userDataPath, {}, limit).filter((entry) => entry.status !== 'success')
}

export function deleteLoginLogs(userDataPath: string, ids: string[]): number {
  const path = failureLogPath(userDataPath)
  let content = ''
  try {
    content = readFileSync(path, 'utf8')
  } catch {
    return 0
  }

  const idSet = new Set(ids)
  const lines = content.split(/\r?\n/)
  const kept: string[] = []
  let deleted = 0
  for (const line of lines) {
    if (!line.trim()) {
      continue
    }
    const entry = parseLoginLogLine(line)
    if (entry && idSet.has(entry.id)) {
      deleted += 1
    } else {
      kept.push(line)
    }
  }

  if (deleted > 0) {
    const tempPath = `${path}.${process.pid}.tmp`
    writeFileSync(tempPath, kept.length > 0 ? `${kept.join('\n')}\n` : '', {
      encoding: 'utf8',
      mode: 0o600
    })
    renameSync(tempPath, path)
  }
  return deleted
}

function parseLoginLogLines(content: string): LoginLogEntry[] {
  const entries: LoginLogEntry[] = []
  for (const line of content.split(/\r?\n/)) {
    const entry = parseLoginLogLine(line)
    if (entry) entries.push(entry)
  }
  return entries
}

export function parseLoginLogLine(line: string): LoginLogEntry | null {
  if (!line.trim()) return null
  try {
    const value = JSON.parse(line) as Partial<LoginLogEntry>
    if (
      typeof value.timestamp !== 'string' ||
      typeof value.batchId !== 'string' ||
      typeof value.accountId !== 'string' ||
      typeof value.accountLabel !== 'string' ||
      typeof value.siteName !== 'string' ||
      !['success', 'error', 'timeout', 'manual'].includes(value.status ?? '') ||
      typeof value.reason !== 'string'
    ) {
      return null
    }
    const siteId =
      typeof value.siteId === 'string' && value.siteId.trim()
        ? value.siteId.slice(0, 128)
        : ''
    const fallbackId = [
      value.timestamp,
      value.batchId,
      value.accountId,
      siteId,
      value.siteName
    ].join(':')
    return {
      id:
        typeof value.id === 'string' && value.id.trim()
          ? value.id.slice(0, 256)
          : `legacy-${stableHash(fallbackId)}`,
      timestamp: value.timestamp,
      batchId: value.batchId.slice(0, 128),
      accountId: value.accountId.slice(0, 128),
      siteId,
      accountLabel: value.accountLabel.slice(0, 80),
      siteName: value.siteName.slice(0, 80),
      groupName:
        typeof value.groupName === 'string' && value.groupName.trim()
          ? value.groupName.trim().slice(0, 40)
          : '未分组',
      status: value.status as LoginLogEntry['status'],
      reason: sanitizeLoginReason(
        value.reason,
        value.status === 'success' ? '登录成功' : '登录失败'
      )
    }
  } catch {
    return null
  }
}

function normalizeFilter(value: string | undefined): string {
  return value?.trim() ?? ''
}

function localDateKey(value: string): string {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function stableHash(value: string): string {
  let left = 0x811c9dc5
  let right = 0x01000193
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    left = Math.imul(left ^ code, 0x01000193) >>> 0
    right = Math.imul(right ^ code, 0x85ebca6b) >>> 0
  }
  return `${left.toString(16).padStart(8, '0')}${right.toString(16).padStart(8, '0')}`
}

export function sanitizeLoginReason(value: string, fallback: string): string {
  return value
    .replace(/https?:\/\/[^\s]+/gi, '[地址已隐藏]')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, 300) || fallback
}
