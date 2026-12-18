import { randomUUID } from 'node:crypto'
import { DEFAULT_ACCOUNT_TAB_ID, type Site, type SiteInput } from '@shared/types'
import type { VaultManager } from './vault'
import { hasSiteNameConflict } from './site-name'

export function saveSiteRecord(
  input: SiteInput,
  vault: VaultManager,
  normalizeUrl: (value: string) => string,
  normalizeOrigin: (value: string) => string | null
): Site {
  const data = vault.requireData()
  const now = new Date().toISOString()
  const requestedUrl = input.startUrl.trim()
  const startUrl = requestedUrl ? normalizeUrl(requestedUrl) : ''
  const startOrigin = startUrl ? new URL(startUrl).origin : ''
  const requestedName = input.name.trim()
  const currentSite = input.id ? data.sites.find((site) => site.id === input.id) : undefined
  if (input.id && !currentSite) throw new Error('站点不存在')
  if (currentSite && input.tabId && currentSite.tabId !== input.tabId) throw new Error('不能将站点移动到其他标签页')
  const tabId = input.tabId ?? currentSite?.tabId ?? DEFAULT_ACCOUNT_TAB_ID
  if (hasSiteNameConflict(data.sites, tabId, input.group, requestedName, input.id)) {
    throw new Error('该分组内站点名称已存在，请使用其他名称')
  }
  const allowedOrigins = startUrl
    ? [
        ...new Set(
          [startOrigin, ...(input.allowedOrigins ?? [])]
            .map(normalizeOrigin)
            .filter((origin): origin is string => Boolean(origin))
        )
      ]
    : []

  if (input.id) {
    const existing = currentSite!
    const previousName = existing.name
    existing.name = requestedName
    existing.startUrl = startUrl
    existing.allowedOrigins = allowedOrigins
    existing.autoSubmit = input.autoSubmit
    existing.group = input.group?.trim() || undefined
    existing.icon = input.icon
    existing.note = input.note?.trim() || undefined
    existing.needsReview = startUrl ? undefined : true
    existing.updatedAt = now
    if (previousName !== requestedName) {
      for (const account of data.accounts) {
        if (account.siteId === existing.id) {
          account.label = requestedName
          account.updatedAt = now
        }
      }
    }
    vault.save({ tabIds: [tabId] })
    return structuredClone(existing)
  }

  const site: Site = {
    id: randomUUID(),
    tabId,
    name: requestedName,
    startUrl,
    allowedOrigins,
    autoSubmit: input.autoSubmit,
    group: input.group?.trim() || undefined,
    icon: input.icon,
    note: input.note?.trim() || undefined,
    needsReview: startUrl ? undefined : true,
    createdAt: now,
    updatedAt: now
  }
  data.sites.push(site)
  vault.save({ tabIds: [tabId] })
  return structuredClone(site)
}
