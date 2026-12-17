import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { siteIconFetchInputSchema, siteInputSchema } from '@shared/schemas'
import type { Site, SiteInput } from '@shared/types'
import type { VaultManager } from './vault'

export function registerSiteIpc({ assertTrustedSender, firstIssue, requireId, requireOptionalTabId, fetchSiteIcon, saveSite, safeLogUrl, vault, log }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
  requireId: (value: unknown) => string
  requireOptionalTabId: (value: unknown) => string | undefined
  fetchSiteIcon: (url: string) => Promise<string>
  saveSite: (input: SiteInput) => Site
  safeLogUrl: (url: string) => string
  vault: () => VaultManager
  log: (entry: { level: 'success' | 'info'; category: 'data'; message: string; details?: string }) => void
}): void {
  ipcMain.handle('sites:list', (event, tabId: unknown) => {
    assertTrustedSender(event)
    const scopedTabId = requireOptionalTabId(tabId)
    return structuredClone(
      vault()
        .requireData()
        .sites.filter((site) => !scopedTabId || site.tabId === scopedTabId)
    )
  })
  ipcMain.handle('sites:fetch-icon', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = siteIconFetchInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return fetchSiteIcon(parsed.data.url)
  })
  ipcMain.handle('sites:save', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = siteInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const site = saveSite(parsed.data)
    log({
      level: 'success',
      category: 'data',
      message: `${parsed.data.id ? '站点已更新' : '站点已创建'}：${site.name}`,
      details: safeLogUrl(site.startUrl)
    })
    return site
  })
  ipcMain.handle('sites:delete', (event, siteId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(siteId)
    const data = vault().requireData()
    if (data.accounts.some((account) => account.siteId === id)) {
      throw new Error('请先删除该站点下的账号')
    }
    data.sites = data.sites.filter((site) => site.id !== id)
    vault().save()
    log({
      level: 'info',
      category: 'data',
      message: '站点已删除'
    })
  })

}
