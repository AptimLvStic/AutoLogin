import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  cachedFileStats,
  clearCachedFileStats,
  indexVaultDataByTab
} from '../../src/main/tab-snapshots'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'
import type {
  AccountTab,
  GroupDefinition,
  StoredAccount,
  VaultData
} from '../../src/shared/types'

const TAB_COUNT = 10
const ACCOUNTS_PER_TAB = 300
const ITERATIONS = 200
const directories: string[] = []

function createTab(index: number): AccountTab {
  return {
    id: `tab-${index}`,
    name: `数据库 ${index}`,
    color: '#5C6BFF',
    source: 'local',
    hidden: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function createAccount(tabId: string, index: number): StoredAccount {
  return {
    id: `${tabId}-account-${index}`,
    tabId,
    siteId: `${tabId}-site`,
    label: `账号 ${index}`,
    username: `user${index}`,
    favorite: false,
    loginStrategy: 'auto',
    loginBrowser: 'standalone',
    password: 'secret',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }
}

function createVault(): VaultData {
  const tabs = Array.from({ length: TAB_COUNT }, (_, index) => createTab(index))
  const accounts = tabs.flatMap((tab) =>
    Array.from({ length: ACCOUNTS_PER_TAB }, (_, index) =>
      createAccount(tab.id, index)
    )
  )
  const groupDefinitions: GroupDefinition[] = tabs.map((tab) => ({
    tabId: tab.id,
    path: '默认分组',
    name: '默认分组',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z'
  }))
  return {
    schemaVersion: 1,
    tabs,
    sites: [],
    accounts,
    groupDefinitions,
    deletedAccounts: [],
    identities: [],
    favoriteGroups: [],
    settings: structuredClone(DEFAULT_APP_SETTINGS)
  }
}

function p95(samples: number[]): number {
  const sorted = [...samples].sort((left, right) => left - right)
  const index = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))
  return sorted[index] ?? 0
}

function measureOldCounting(data: VaultData): number[] {
  const samples: number[] = []
  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    const startedAt = performance.now()
    for (const tab of data.tabs) {
      const accountCount = data.accounts.filter(
        (account) => account.tabId === tab.id
      ).length
      const groupCount = data.groupDefinitions.filter(
        (group) => group.tabId === tab.id
      ).length
      void (accountCount + groupCount)
    }
    samples.push(performance.now() - startedAt)
  }
  return samples
}

function measureNewCounting(data: VaultData): number[] {
  const samples: number[] = []
  for (let iteration = 0; iteration < ITERATIONS; iteration += 1) {
    const startedAt = performance.now()
    const byTab = indexVaultDataByTab(data)
    for (const tab of data.tabs) {
      const collections = byTab.get(tab.id)
      void ((collections?.accounts.length ?? 0) + (collections?.groupDefinitions.length ?? 0))
    }
    samples.push(performance.now() - startedAt)
  }
  return samples
}

afterEach(() => {
  clearCachedFileStats()
  while (directories.length > 0) {
    rmSync(directories.pop() ?? '', { recursive: true, force: true })
  }
})

describe('tabs:info 计数与文件状态', () => {
  it('复用 tab 索引后计数耗时 P95 低于 10ms', () => {
    const data = createVault()
    const baselineP95 = p95(measureOldCounting(data))
    const optimizedP95 = p95(measureNewCounting(data))
    // eslint-disable-next-line no-console
    console.log(
      `PERF08 tabs=${TAB_COUNT} accounts=${TAB_COUNT * ACCOUNTS_PER_TAB} baselineP95=${baselineP95.toFixed(3)}ms optimizedP95=${optimizedP95.toFixed(3)}ms`
    )
    expect(optimizedP95).toBeLessThan(10)
    expect(optimizedP95).toBeLessThan(baselineP95)
  })

  it('statSync 结果按路径缓存 5 秒', () => {
    const directory = mkdtempSync(join(tmpdir(), 'autologin-tab-info-'))
    directories.push(directory)
    const path = join(directory, 'database.db')
    writeFileSync(path, 'first')
    const first = cachedFileStats(path)
    expect(first?.sizeBytes).toBe(5)
    writeFileSync(path, 'second-write')
    const cached = cachedFileStats(path)
    expect(cached?.sizeBytes).toBe(5)
    clearCachedFileStats()
    expect(cachedFileStats(path)?.sizeBytes).toBe(12)
    expect(cachedFileStats(join(directory, 'missing.db'))).toBeNull()
  })
})
