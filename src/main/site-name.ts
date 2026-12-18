import type { Site } from '../shared/types'

export function hasSiteNameConflict(
  sites: readonly Site[],
  tabId: string,
  group: string | undefined,
  name: string,
  excludeId?: string
): boolean {
  const normalizedName = name.trim().toLocaleLowerCase()
  const normalizedGroup = group?.trim() || ''
  return sites.some((site) =>
    site.tabId === tabId &&
    site.id !== excludeId &&
    (site.group?.trim() || '') === normalizedGroup &&
    site.name.trim().toLocaleLowerCase() === normalizedName
  )
}
