import { UNGROUPED_GROUP_KEY, type AccountWithSite, type DeletedAccountWithSite } from '@shared/types'

export function accountPageItems(page: number, totalPages: number): Array<number | 'gap'> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, index) => index + 1)
  }
  const items: Array<number | 'gap'> = [1]
  const start = Math.max(2, page - 1)
  const end = Math.min(totalPages - 1, page + 1)
  if (start > 2) {
    items.push('gap')
  }
  for (let index = start; index <= end; index += 1) {
    items.push(index)
  }
  if (end < totalPages - 1) {
    items.push('gap')
  }
  items.push(totalPages)
  return items
}

export function compareAccounts(left: AccountWithSite, right: AccountWithSite): number {
  const leftOrder = left.sortOrder
  const rightOrder = right.sortOrder
  if (typeof leftOrder === 'number' && typeof rightOrder === 'number') {
    return leftOrder - rightOrder
  }
  if (typeof leftOrder === 'number') return -1
  if (typeof rightOrder === 'number') return 1
  return (
    new Date(right.lastUsedAt ?? right.updatedAt).getTime() -
    new Date(left.lastUsedAt ?? left.updatedAt).getTime()
  )
}

export type AccountSortKey = 'recent' | 'site' | 'group' | 'status'

export function accountSearchScore(account: AccountWithSite, query: string): number {
  const fields = [
    account.site.name,
    account.username,
    account.label,
    account.site.group ?? '',
    account.site.startUrl ?? ''
  ]
  let best = Number.POSITIVE_INFINITY
  for (const field of fields) {
    const index = field.toLocaleLowerCase().indexOf(query)
    if (index >= 0) best = Math.min(best, index)
  }
  return best
}

function accountStatusRank(account: AccountWithSite): number {
  return (
    (account.site.needsReview ? 8 : 0) +
    (account.needsSecret ? 4 : 0) +
    (account.needsUsername ? 2 : 0)
  )
}

export function compareAccountsBy(
  left: AccountWithSite,
  right: AccountWithSite,
  key: AccountSortKey
): number {
  if (key === 'site') {
    return (
      left.site.name.localeCompare(right.site.name, 'zh-Hans-CN') ||
      left.username.localeCompare(right.username, 'zh-Hans-CN') ||
      compareAccounts(left, right)
    )
  }
  if (key === 'group') {
    return (
      groupKeyFor(left).localeCompare(groupKeyFor(right), 'zh-Hans-CN') ||
      left.site.name.localeCompare(right.site.name, 'zh-Hans-CN')
    )
  }
  if (key === 'status') {
    return accountStatusRank(right) - accountStatusRank(left) || compareAccounts(left, right)
  }
  return compareAccounts(left, right)
}

export function groupKeyFor(account: AccountWithSite): string {
  return account.site.group?.trim() || UNGROUPED_GROUP_KEY
}

export function trashGroupKey(account: DeletedAccountWithSite): string {
  return account.site.group?.trim() || '__ungrouped__'
}
