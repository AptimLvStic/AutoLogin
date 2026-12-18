import { DEFAULT_ACCOUNT_TAB_ID, type AccountWithSite, type DeletedAccountWithSite, type Site, type StoredAccount } from '@shared/types'
import { isTrashItemExpired } from './trash-retention'
import { ensureGroupDefinitions } from './group-service'
import type { VaultManager } from './vault'

export function createTrashService({ getVault, toPublicAccount, normalizeSiteName, uniqueCopyName, onRestored }: {
  getVault: () => VaultManager
  toPublicAccount: (account: StoredAccount, site: Site) => AccountWithSite
  normalizeSiteName: (value: string) => string
  uniqueCopyName: (baseName: string, takenNames: Set<string>) => string
  onRestored: (accountId: string) => void
}) {
  function listDeletedAccounts(tabId?: string): DeletedAccountWithSite[] {
    const vault = getVault()
    const data = vault.requireData()
    purgeExpiredDeletedAccounts()
    const tabs = new Map(data.tabs.map((tab) => [tab.id, tab] as const))
    return [...data.deletedAccounts]
      .filter((record) => !tabId || record.tabId === tabId)
      .sort(
        (left, right) =>
          new Date(right.deletedAt).getTime() - new Date(left.deletedAt).getTime()
      )
      .map((record) => {
        const tab = tabs.get(record.tabId)
        return {
          ...toPublicAccount(record.account, record.site),
          deletedAt: record.deletedAt,
          tabId: record.tabId,
          tabName: tab?.name ?? '本地账号',
          source: tab?.source ?? 'local'
        }
      })
  }

  function purgeExpiredDeletedAccounts(): number {
    const vault = getVault()
    const data = vault.requireData()
    const before = data.deletedAccounts.length
    data.deletedAccounts = data.deletedAccounts.filter(
      (record) =>
        !isTrashItemExpired(record.deletedAt, data.settings.trashRetentionDays)
    )
    const removed = before - data.deletedAccounts.length
    if (removed > 0) vault.save()
    return removed
  }

  function moveAccountsToTrash(accountIds: string[]): void {
    const vault = getVault()
    const data = vault.requireData()
    const requested = new Set(accountIds)
    const now = new Date().toISOString()
    const removedSiteIds = new Set<string>()
    const touchedTabIds = new Set<string>()

    for (const account of data.accounts) {
      if (!requested.has(account.id)) continue
      const site = data.sites.find((entry) => entry.id === account.siteId)
      if (!site) continue
      data.deletedAccounts = data.deletedAccounts.filter(
        (record) => record.account.id !== account.id
      )
      data.deletedAccounts.push({
        account: structuredClone(account),
        site: structuredClone(site),
        tabId: account.tabId ?? site.tabId ?? DEFAULT_ACCOUNT_TAB_ID,
        deletedAt: now
      })
      removedSiteIds.add(site.id)
      touchedTabIds.add(account.tabId ?? site.tabId ?? DEFAULT_ACCOUNT_TAB_ID)
    }

    data.accounts = data.accounts.filter((account) => !requested.has(account.id))
    const activeSiteIds = new Set(data.accounts.map((account) => account.siteId))
    data.sites = data.sites.filter(
      (site) => !removedSiteIds.has(site.id) || activeSiteIds.has(site.id)
    )
    vault.save({ tabIds: [...touchedTabIds] })
  }

  function restoreDeletedAccount(accountId: string): AccountWithSite {
    const vault = getVault()
    const data = vault.requireData()
    const record = data.deletedAccounts.find((entry) => entry.account.id === accountId)
    if (!record) throw new Error('回收站中不存在该账号')
    if (data.accounts.some((account) => account.id === record.account.id)) {
      throw new Error('同名账号已被恢复')
    }

    const tabId = record.tabId ?? record.account.tabId ?? DEFAULT_ACCOUNT_TAB_ID
    const tabSites = data.sites.filter((entry) => entry.tabId === tabId)
    const groupSites = tabSites.filter((site) => (site.group?.trim() || "") === (record.site.group?.trim() || ""))
    const takenNames = new Set(groupSites.map((site) => normalizeSiteName(site.name)))
    let site = tabSites.find((entry) => entry.id === record.site.id)
    if (!site) {
      const sameName = groupSites.find(
        (entry) => normalizeSiteName(entry.name) === normalizeSiteName(record.site.name)
      )
      if (sameName && sameName.startUrl === record.site.startUrl) {
        site = sameName
      } else {
        site = {
          ...structuredClone(record.site),
          tabId,
          name:
            sameName || takenNames.has(normalizeSiteName(record.site.name))
              ? uniqueCopyName(record.site.name, takenNames)
              : record.site.name
        }
        data.sites.push(site)
      }
    }

    const account: StoredAccount = {
      ...structuredClone(record.account),
      tabId,
      siteId: site.id
    }
    data.accounts.push(account)
    data.deletedAccounts = data.deletedAccounts.filter(
      (entry) => entry.account.id !== accountId
    )
    ensureGroupDefinitions(data, tabId)
    vault.save({ tabIds: [tabId] })
    onRestored(account.id)
    return toPublicAccount(account, site)
  }

  function purgeDeletedAccount(accountId: string): void {
    const vault = getVault()
    const data = vault.requireData()
    const record = data.deletedAccounts.find((entry) => entry.account.id === accountId)
    if (!record) {
      throw new Error('回收站中不存在该账号')
    }
    data.deletedAccounts = data.deletedAccounts.filter(
      (entry) => entry.account.id !== accountId
    )
    vault.save({
      tabIds: [record.tabId ?? record.account.tabId ?? DEFAULT_ACCOUNT_TAB_ID]
    })
  }

  function purgeDeletedAccounts(accountIds: string[]): number {
    const vault = getVault()
    const data = vault.requireData()
    const requested = new Set(accountIds)
    const before = data.deletedAccounts.length
    const touchedTabIds = new Set(
      data.deletedAccounts
        .filter((record) => requested.has(record.account.id))
        .map(
          (record) =>
            record.tabId ?? record.account.tabId ?? DEFAULT_ACCOUNT_TAB_ID
        )
    )
    data.deletedAccounts = data.deletedAccounts.filter(
      (record) => !requested.has(record.account.id)
    )
    const removed = before - data.deletedAccounts.length
    if (removed > 0) vault.save({ tabIds: [...touchedTabIds] })
    return removed
  }

  return { listDeletedAccounts, purgeExpiredDeletedAccounts, moveAccountsToTrash, restoreDeletedAccount, purgeDeletedAccount, purgeDeletedAccounts }
}
