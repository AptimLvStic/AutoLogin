import {
  GROUP_PATH_SEPARATOR,
  UNGROUPED_GROUP_KEY,
  type AccountWithSite
} from './types'

export function normalizeGroupPath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed || trimmed === UNGROUPED_GROUP_KEY) return trimmed
  return trimmed
    .split('/')
    .map((segment) => segment.trim())
    .filter(Boolean)
    .join(GROUP_PATH_SEPARATOR)
}

export interface GroupSummary {
  key: string
  name: string
  actualName: string | null
  parentPath: string | null
  level: number
  count: number
  accounts: AccountWithSite[]
}

export function groupParentPath(path: string): string | null {
  const parts = path.split(GROUP_PATH_SEPARATOR).filter(Boolean)
  if (parts.length <= 1) return null
  return parts.slice(0, -1).join(GROUP_PATH_SEPARATOR)
}

export function groupLevel(path: string): number {
  return Math.max(1, path.split(GROUP_PATH_SEPARATOR).filter(Boolean).length)
}

/**
 * 折叠分组时把该分组连同它名下所有「有子分组」的后代一起加入收起集合。
 * 后代按 GROUP_PATH_SEPARATOR 前缀判定，因此多层嵌套（a / b / c）也会一次覆盖；
 * 叶分组不写入（它们本来就没有展开态）。集合无新增时返回原引用，
 * 调用方可据此跳过 localStorage 持久化。
 */
export function collapseGroupSubtree(
  paths: Set<string>,
  path: string,
  parentsWithChildren: Iterable<string>
): Set<string> {
  const prefix = `${path}${GROUP_PATH_SEPARATOR}`
  const targets = [path]
  for (const candidate of parentsWithChildren) {
    if (candidate !== path && candidate.startsWith(prefix)) targets.push(candidate)
  }
  if (targets.every((target) => paths.has(target))) return paths
  const next = new Set(paths)
  for (const target of targets) next.add(target)
  return next
}

export function flattenGroupTree(
  groups: GroupSummary[],
  order: Map<string, number>,
  language: string
): GroupSummary[] {
  const named = groups.filter(
    (group): group is GroupSummary & { actualName: string } => group.actualName !== null
  )
  const ungrouped = groups.filter((group) => group.actualName === null)
  const result: GroupSummary[] = []
  const visited = new Set<string>()
  const compare = (left: GroupSummary, right: GroupSummary): number => {
    const leftOrder =
      order.get(left.actualName ?? left.key) ??
      order.get(left.name) ??
      Number.MAX_SAFE_INTEGER
    const rightOrder =
      order.get(right.actualName ?? right.key) ??
      order.get(right.name) ??
      Number.MAX_SAFE_INTEGER
    if (leftOrder !== rightOrder) return leftOrder - rightOrder
    return left.name.localeCompare(right.name, language)
  }

  const visit = (parentPath: string | null): void => {
    const children = named
      .filter((group) => group.parentPath === parentPath && !visited.has(group.key))
      .sort(compare)
    for (const group of children) {
      if (visited.has(group.key)) continue
      visited.add(group.key)
      result.push(group)
      visit(group.actualName)
    }
  }

  visit(null)
  // Invalid or partially recovered paths still need to remain reachable.
  for (const group of named.filter((entry) => !visited.has(entry.key)).sort(compare)) {
    if (visited.has(group.key)) continue
    visited.add(group.key)
    result.push(group)
    visit(group.actualName)
  }
  // 「未分组」固定钉在最前面：其它分组拖到它上面也不会生效，存下来的顺序
  // 即使把它排在后面（旧数据），渲染时也照样回到第一个。
  if (ungrouped.length === 0) return result
  return [...ungrouped, ...result]
}
