import { ipcMain, shell, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { accountTabCreateInputSchema, accountTabUpdateInputSchema } from '@shared/schemas'
import type { AccountTab, AccountTabUpdateInput, DatabaseInfo, LocalDatabaseKind, TabPurgeInfo, TabPurgeOptions, VaultData } from '@shared/types'
import type { VaultManager } from './vault'
import { cachedFileStats, indexVaultDataByTab } from './tab-snapshots'

export function registerTabIpc({ assertTrustedSender, firstIssue, requireId, vault, pendingNewDatabaseTabIds, tabDatabaseFileExists, tabDatabasePath, legacyTabDatabasePath, requireWindowsHello, createAccountTab, syncTabSnapshotFiles, rememberRecentDatabase, updateAccountTab, deleteAccountTab, purgeAccountTab, tabPurgeInfo, reopenAccountTab, tabRevealDirectory }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
  requireId: (value: unknown) => string
  vault: () => VaultManager
  pendingNewDatabaseTabIds: Set<string>
  tabDatabaseFileExists: (tab: AccountTab) => boolean
  tabDatabasePath: (tab: AccountTab) => string
  legacyTabDatabasePath: (tab: AccountTab) => string
  requireWindowsHello: (scene: string) => Promise<void>
  createAccountTab: (input?: { name?: string; color?: string; source?: 'local' | 'bookmarks' }) => AccountTab
  syncTabSnapshotFiles: (data: VaultData, tabIds?: string[]) => void
  rememberRecentDatabase: (path: string, kind: LocalDatabaseKind) => void
  updateAccountTab: (id: string, input: AccountTabUpdateInput) => AccountTab
  deleteAccountTab: (id: string) => Promise<void>
  purgeAccountTab: (id: string, options?: TabPurgeOptions) => Promise<void>
  tabPurgeInfo: (id: string) => TabPurgeInfo
  reopenAccountTab: (id: string) => Promise<AccountTab>
  tabRevealDirectory: (tab: AccountTab) => string
}): void {
  ipcMain.handle('tabs:list', (event): AccountTab[] => {
    assertTrustedSender(event)
    return structuredClone(vault().requireData().tabs)
  })
  ipcMain.handle('tabs:file-status', (event, tabId: unknown): { exists: boolean } => {
    assertTrustedSender(event)
    const id = requireId(tabId)
    const tab = vault().requireData().tabs.find((entry) => entry.id === id)
    if (!tab) {
      throw new Error('标签页不存在')
    }
    return { exists: tabDatabaseFileExists(tab) }
  })
  ipcMain.handle('tabs:info', (event): DatabaseInfo[] => {
    assertTrustedSender(event)
    const data = vault().requireData()
    const lockedIds = new Set(
      vault().status()
        .tabs.filter((entry) => entry.locked)
        .map((entry) => entry.id)
    )
    const dataByTab = indexVaultDataByTab(data)
    return data.tabs
      .filter((tab) => !tab.hidden && tab.source !== 'bookmarks')
      .map((tab) => {
        let filePath = tabDatabasePath(tab)
        let sizeBytes = 0
        let modifiedAt: string | undefined
        for (const candidate of [tabDatabasePath(tab), legacyTabDatabasePath(tab)]) {
          const stats = cachedFileStats(candidate)
          if (!stats) continue
          filePath = candidate
          sizeBytes = stats.sizeBytes
          modifiedAt = stats.modifiedAt
          break
        }
        const collections = dataByTab.get(tab.id)
        return {
          id: tab.id,
          name: tab.name,
          color: tab.color,
          source: tab.source,
          filePath,
          exists: Boolean(modifiedAt) || pendingNewDatabaseTabIds.has(tab.id),
          sizeBytes,
          modifiedAt,
          accountCount: collections?.accounts.length ?? 0,
          groupCount: collections?.groupDefinitions.length ?? 0,
          locked: lockedIds.has(tab.id)
        }
      })
  })
  ipcMain.handle('tabs:create', async (event, payload: unknown): Promise<AccountTab> => {
    assertTrustedSender(event)
    const parsed = accountTabCreateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    // 显式选择优先；未指定时使用新数据库的默认设置。
    const wantsHelloGate = parsed.data?.helloGate ?? vault().getSettings().defaultDatabaseHello
    if (wantsHelloGate && parsed.data?.source !== 'bookmarks') {
      // 先确认身份再落库：用户取消就什么都不创建。
      await requireWindowsHello(`新建数据库「${parsed.data?.name ?? '新数据库'}」`)
    }
    const tab = createAccountTab(parsed.data)
    if (tab.source !== 'bookmarks' && parsed.data?.password) {
      await vault().adoptTabKey(tab.id, parsed.data.password)
      pendingNewDatabaseTabIds.add(tab.id)
      syncTabSnapshotFiles(vault().requireData(), [tab.id])
    }
    if (tab.source !== 'bookmarks') {
      // 默认开启时这里只是清掉可能残留的例外；取消勾选则记录成例外。
      vault().setHelloGate(tab.id, wantsHelloGate)
    }
    if (tab.source !== 'bookmarks') {
      // 新建的库立刻进库列表，否则固定/最近打开里看不到刚建的库。
      rememberRecentDatabase(
        tabDatabasePath(tab),
        tab.source === 'kdbx' ? 'kdbx' : 'autologin'
      )
    }
    return tab
  })
  ipcMain.handle('tabs:update', (event, tabId: unknown, payload: unknown): AccountTab => {
    assertTrustedSender(event)
    const parsed = accountTabUpdateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return updateAccountTab(requireId(tabId), parsed.data)
  })
  ipcMain.handle('tabs:delete', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    await deleteAccountTab(requireId(tabId))
  })
  ipcMain.handle(
    'tabs:purge',
    async (
      event,
      tabId: unknown,
      options: unknown
    ): Promise<void> => {
      assertTrustedSender(event)
      const backup =
        typeof options === 'object' && options !== null
          ? (options as { backup?: unknown }).backup === true
          : false
      await purgeAccountTab(requireId(tabId), { backup })
    }
  )
  ipcMain.handle('tabs:purge-info', (event, tabId: unknown): TabPurgeInfo => {
    assertTrustedSender(event)
    return tabPurgeInfo(requireId(tabId))
  })
  ipcMain.handle(
    'tabs:reopen',
    async (event, tabId: unknown): Promise<AccountTab> => {
      assertTrustedSender(event)
      return reopenAccountTab(requireId(tabId))
    }
  )
  ipcMain.handle('tabs:reveal-path', (event, tabId: unknown): string => {
    assertTrustedSender(event)
    const id = requireId(tabId)
    const tab = vault().requireData().tabs.find((entry) => entry.id === id)
    if (!tab) {
      throw new Error('标签页不存在')
    }
    return tabRevealDirectory(tab)
  })
  ipcMain.handle('tabs:reveal', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(tabId)
    const tab = vault().requireData().tabs.find((entry) => entry.id === id)
    if (!tab) {
      throw new Error('标签页不存在')
    }
    const targetDirectory = tabRevealDirectory(tab)
    const error = await shell.openPath(targetDirectory)
    if (error) {
      throw new Error(`无法打开数据库所在文件夹：${error}`)
    }
  })

}
