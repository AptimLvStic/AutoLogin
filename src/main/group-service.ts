import {
  DEFAULT_ACCOUNT_TAB_ID, GROUP_MAX_DEPTH, GROUP_PATH_SEPARATOR, UNGROUPED_GROUP_KEY,
  type GroupCreateInput, type GroupDefinition, type GroupMoveInput, type GroupMoveResult,
  type GroupRenameInput, type VaultData
} from '@shared/types'
import { repairGroupDefinitions } from './group-definitions'
import type { VaultManager } from './vault'

export function createGroupService(getVault: () => VaultManager) {
  function renameGroup(input: GroupRenameInput): void {
    const vault = getVault()
    const data = vault.requireData()
    const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
    ensureGroupDefinitions(data, tabId)
    const fromPath = input.fromName.trim()
    const toName = input.toName.trim()
    const exists = groupPathExists(data, fromPath, tabId)
    if (!exists) throw new Error('分组不存在')
    const parentPath = groupParentPath(fromPath)
    const toPath = parentPath ? `${parentPath}${GROUP_PATH_SEPARATOR}${toName}` : toName
    if (fromPath === toPath) return
    if (
      allGroupPaths(data, tabId).some(
        (path) => path !== fromPath && path === toPath
      )
    ) {
      throw new Error('同级分组名称已存在')
    }

    const now = new Date().toISOString()
    const renamePath = (path: string): string => {
      if (path === fromPath) return toPath
      if (path.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)) {
        return `${toPath}${path.slice(fromPath.length)}`
      }
      return path
    }

    data.groupDefinitions = data.groupDefinitions.map((group) => ({
      ...group,
      path: group.tabId === tabId ? renamePath(group.path) : group.path,
      name: group.tabId === tabId && group.path === fromPath ? toName : group.name,
      updatedAt: now
    }))
    for (const site of data.sites) {
      if (site.tabId !== tabId || !site.group) continue
      const next = renamePath(site.group)
      if (next !== site.group) {
        site.group = next
        site.updatedAt = now
      }
    }
    for (const record of data.deletedAccounts) {
      if (record.tabId === tabId && record.site.group) {
        record.site.group = renamePath(record.site.group)
      }
    }
    setTabGroupOrder(data, tabId, [
      ...new Set(
        getTabGroupOrder(data, tabId).map((path) =>
          path === UNGROUPED_GROUP_KEY ? path : renamePath(path)
        )
      )
    ])
    vault.save({ tabIds: [tabId] })
  }

  function moveGroup(input: GroupMoveInput): GroupMoveResult {
    const vault = getVault()
    const data = vault.requireData()
    const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
    ensureGroupDefinitions(data, tabId)
    const fromPath = input.fromPath.trim()
    const parentPath = input.parentPath?.trim() || undefined
    if (!groupPathExists(data, fromPath, tabId)) {
      throw new Error('分组不存在')
    }
    if (parentPath && !groupPathExists(data, parentPath, tabId)) {
      throw new Error('目标分组不存在')
    }
    if (
      parentPath === fromPath ||
      parentPath?.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)
    ) {
      throw new Error('不能将分组移动到自身或其子分组中')
    }

    const currentParent = groupParentPath(fromPath)
    if ((currentParent ?? undefined) === parentPath) {
      return { fromPath, toPath: fromPath }
    }

    const groupName = fromPath.split(GROUP_PATH_SEPARATOR).at(-1) ?? fromPath
    const toPath = parentPath
      ? `${parentPath}${GROUP_PATH_SEPARATOR}${groupName}`
      : groupName
    const paths = allGroupPaths(data, tabId)
    if (paths.some((path) => path === toPath && path !== fromPath)) {
      throw new Error('目标分组下已存在同名分组')
    }

    const movedPaths = paths.filter(
      (path) => path === fromPath || path.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)
    )
    const relativeDepth = Math.max(
      0,
      ...movedPaths.map((path) => groupDepth(path) - groupDepth(fromPath))
    )
    const targetDepth = parentPath ? groupDepth(parentPath) : 0
    if (targetDepth + 1 + relativeDepth > GROUP_MAX_DEPTH) {
      throw new Error(`分组最多支持 ${GROUP_MAX_DEPTH} 级`)
    }

    const now = new Date().toISOString()
    const movePath = (path: string): string => {
      if (path === fromPath) return toPath
      if (path.startsWith(`${fromPath}${GROUP_PATH_SEPARATOR}`)) {
        return `${toPath}${path.slice(fromPath.length)}`
      }
      return path
    }

    data.groupDefinitions = data.groupDefinitions.map((group) => ({
      ...group,
      path: group.tabId === tabId ? movePath(group.path) : group.path,
      updatedAt: now
    }))
    for (const site of data.sites) {
      if (site.tabId !== tabId || !site.group) continue
      const next = movePath(site.group)
      if (next !== site.group) {
        site.group = next
        site.updatedAt = now
      }
    }
    for (const record of data.deletedAccounts) {
      if (record.tabId === tabId && record.site.group) {
        record.site.group = movePath(record.site.group)
      }
    }
    setTabGroupOrder(data, tabId, [
      ...new Set(
        getTabGroupOrder(data, tabId).map((path) =>
          path === UNGROUPED_GROUP_KEY ? path : movePath(path)
        )
      )
    ])
    vault.save({ tabIds: [tabId] })
    return { fromPath, toPath }
  }

  function deleteGroup(groupName: string, requestedTabId?: string): number {
    const vault = getVault()
    const data = vault.requireData()
    const tabId = requestedTabId ?? DEFAULT_ACCOUNT_TAB_ID
    ensureGroupDefinitions(data, tabId)
    const root = groupName.trim()
    if (!groupPathExists(data, root, tabId)) return 0
    const removedPaths = new Set(
      allGroupPaths(data, tabId).filter(
        (path) => path === root || path.startsWith(`${root}${GROUP_PATH_SEPARATOR}`)
      )
    )
    const now = new Date().toISOString()
    let affected = 0
    for (const site of data.sites) {
      if (site.tabId === tabId && site.group && removedPaths.has(site.group)) {
        site.group = undefined
        site.updatedAt = now
        affected += 1
      }
    }
    for (const record of data.deletedAccounts) {
      if (record.tabId === tabId && record.site.group && removedPaths.has(record.site.group)) {
        record.site.group = undefined
      }
    }
    data.groupDefinitions = data.groupDefinitions.filter(
      (entry) => entry.tabId !== tabId || !removedPaths.has(entry.path)
    )
    setTabGroupOrder(
      data,
      tabId,
      getTabGroupOrder(data, tabId).filter((entry) => !removedPaths.has(entry))
    )
    vault.save({ tabIds: [tabId] })
    return affected
  }

  function listGroups(tabId?: string): GroupDefinition[] {
    const vault = getVault()
    const data = vault.requireData()
    const scopedTabId = tabId ?? DEFAULT_ACCOUNT_TAB_ID
    let changed = repairGroupDefinitions(data)
    changed = ensureGroupDefinitions(data, scopedTabId) || changed
    const seen = new Set<string>()
    const deduplicated = data.groupDefinitions.filter((group) => {
      const key = `${group.tabId ?? DEFAULT_ACCOUNT_TAB_ID}\u0000${group.path}`
      if (seen.has(key)) {
        changed = true
        return false
      }
      seen.add(key)
      return true
    })
    if (deduplicated.length !== data.groupDefinitions.length) {
      data.groupDefinitions = deduplicated
    }
    if (changed) vault.save()
    return structuredClone(
      data.groupDefinitions.filter((group) => group.tabId === scopedTabId)
    )
  }

  function createGroup(input: GroupCreateInput): GroupDefinition {
    const vault = getVault()
    const data = vault.requireData()
    const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
    ensureGroupDefinitions(data, tabId)
    const name = input.name.trim()
    const parentPath = input.parentPath?.trim() || undefined
    if (parentPath && !groupPathExists(data, parentPath, tabId)) {
      throw new Error('父级分组不存在')
    }
    const depth = parentPath ? groupDepth(parentPath) + 1 : 1
    if (depth > GROUP_MAX_DEPTH) {
      throw new Error(`分组最多支持 ${GROUP_MAX_DEPTH} 级`)
    }
    const path = parentPath ? `${parentPath}${GROUP_PATH_SEPARATOR}${name}` : name
    if (groupPathExists(data, path, tabId)) {
      throw new Error('同级分组名称已存在')
    }

    const now = new Date().toISOString()
    const group: GroupDefinition = {
      tabId,
      path,
      name,
      createdAt: now,
      updatedAt: now
    }
    data.groupDefinitions.push(group)
    const order = getTabGroupOrder(data, tabId)
    if (!order.includes(path)) setTabGroupOrder(data, tabId, [...order, path])
    vault.save({ tabIds: [tabId] })
    return structuredClone(group)
  }

  return { renameGroup, moveGroup, deleteGroup, listGroups, createGroup }
}

export function ensureGroupDefinitions(data: VaultData, tabId?: string): boolean {
  const scopedTabId = tabId ?? DEFAULT_ACCOUNT_TAB_ID
  const matchesTab = (entryTabId: string | undefined): boolean =>
    !tabId || (entryTabId ?? DEFAULT_ACCOUNT_TAB_ID) === scopedTabId
  const existing = new Set(
    data.groupDefinitions
      .filter((group) => matchesTab(group.tabId))
      .map((group) => group.path)
  )
  const paths = new Set<string>()
  for (const site of data.sites) {
    if (matchesTab(site.tabId) && site.group?.trim()) paths.add(site.group.trim())
  }
  for (const record of data.deletedAccounts) {
    if (matchesTab(record.tabId) && record.site.group?.trim()) {
      paths.add(record.site.group.trim())
    }
  }
  for (const path of getTabGroupOrder(data, scopedTabId)) {
    if (path.trim() === UNGROUPED_GROUP_KEY) continue
    paths.add(path.trim())
  }

  let changed = false
  for (const path of paths) {
    const segments = path.split(GROUP_PATH_SEPARATOR).map((segment) => segment.trim())
    for (let index = 1; index <= segments.length; index += 1) {
      const prefix = segments.slice(0, index).join(GROUP_PATH_SEPARATOR)
      if (!prefix || existing.has(prefix)) continue
      const now = new Date().toISOString()
      data.groupDefinitions.push({
        tabId: scopedTabId,
        path: prefix,
        name: segments[index - 1] ?? prefix,
        createdAt: now,
        updatedAt: now
      })
      existing.add(prefix)
      changed = true
    }
  }
  return changed
}

function allGroupPaths(data: VaultData, tabId: string): string[] {
  const paths = new Set(
    data.groupDefinitions
      .filter((group) => group.tabId === tabId)
      .map((group) => group.path)
  )
  for (const site of data.sites) {
    if (site.tabId === tabId && site.group?.trim()) paths.add(site.group.trim())
  }
  for (const record of data.deletedAccounts) {
    if (record.tabId === tabId && record.site.group?.trim()) {
      paths.add(record.site.group.trim())
    }
  }
  for (const path of getTabGroupOrder(data, tabId)) {
    if (path === UNGROUPED_GROUP_KEY) continue
    paths.add(path)
  }
  return [...paths]
}

export function groupPathExists(data: VaultData, path: string, tabId: string): boolean {
  return allGroupPaths(data, tabId).includes(path)
}

export function getTabGroupOrder(data: VaultData, tabId: string): string[] {
  return (
    data.settings.groupOrders[tabId] ??
    (tabId === DEFAULT_ACCOUNT_TAB_ID ? data.settings.groupOrder : [])
  )
}

function setTabGroupOrder(data: VaultData, tabId: string, order: string[]): void {
  data.settings.groupOrders[tabId] = order
  if (tabId === DEFAULT_ACCOUNT_TAB_ID) {
    data.settings.groupOrder = [...order]
  }
}

function groupParentPath(path: string): string | undefined {
  const segments = path.split(GROUP_PATH_SEPARATOR)
  if (segments.length <= 1) return undefined
  return segments.slice(0, -1).join(GROUP_PATH_SEPARATOR)
}

function groupDepth(path: string): number {
  return path.split(GROUP_PATH_SEPARATOR).filter(Boolean).length
}
