import { statSync } from 'node:fs'
import type {
  AccountTab,
  DeletedAccountRecord,
  GroupDefinition,
  ReusableIdentity,
  Site,
  StoredAccount,
  VaultData
} from '../shared/types'

export interface CachedFileStats {
  sizeBytes: number
  modifiedAt?: string
}

const FILE_STAT_TTL_MS = 5000
const fileStatCache = new Map<
  string,
  { stats: CachedFileStats | null; checkedAt: number }
>()

export function cachedFileStats(path: string): CachedFileStats | null {
  const now = Date.now()
  const cached = fileStatCache.get(path)
  if (cached && now - cached.checkedAt < FILE_STAT_TTL_MS) return cached.stats
  let stats: CachedFileStats | null = null
  try {
    const value = statSync(path)
    if (value.isFile()) {
      stats = { sizeBytes: value.size, modifiedAt: value.mtime.toISOString() }
    }
  } catch {
    stats = null
  }
  fileStatCache.set(path, { stats, checkedAt: now })
  return stats
}

export function clearCachedFileStats(): void {
  fileStatCache.clear()
}

interface TabCollections {
  sites: Site[]
  accounts: StoredAccount[]
  groupDefinitions: GroupDefinition[]
  deletedAccounts: DeletedAccountRecord[]
  identities: ReusableIdentity[]
}

export type VaultDataByTab = ReadonlyMap<string, Readonly<TabCollections>>

export function indexVaultDataByTab(data: VaultData): VaultDataByTab {
  const result = new Map<string, TabCollections>()
  const collectionFor = (tabId: string): TabCollections => {
    const current = result.get(tabId)
    if (current) return current
    const next: TabCollections = {
      sites: [],
      accounts: [],
      groupDefinitions: [],
      deletedAccounts: [],
      identities: []
    }
    result.set(tabId, next)
    return next
  }

  for (const site of data.sites) collectionFor(site.tabId).sites.push(site)
  for (const account of data.accounts) {
    collectionFor(account.tabId).accounts.push(account)
  }
  for (const group of data.groupDefinitions) {
    collectionFor(group.tabId).groupDefinitions.push(group)
  }
  for (const record of data.deletedAccounts) {
    collectionFor(record.tabId).deletedAccounts.push(record)
  }
  for (const identity of data.identities ?? []) {
    collectionFor(identity.tabId).identities.push(identity)
  }
  return result
}

export function buildTabSnapshot(
  data: VaultData,
  tab: AccountTab,
  collections: Readonly<TabCollections> | undefined,
  groupOrder: string[]
): VaultData {
  return {
    schemaVersion: data.schemaVersion,
    tabs: [tab],
    sites: collections?.sites ?? [],
    accounts: collections?.accounts ?? [],
    groupDefinitions: collections?.groupDefinitions ?? [],
    deletedAccounts: collections?.deletedAccounts ?? [],
    identities: collections?.identities ?? [],
    favoriteGroups: [],
    settings: {
      ...data.settings,
      groupOrder: [...groupOrder],
      groupOrders: { [tab.id]: [...groupOrder] }
    }
  }
}
