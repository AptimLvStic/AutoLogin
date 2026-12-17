import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { favoriteGroupInputSchema, groupCreateInputSchema, groupDeleteInputSchema, groupMoveInputSchema, groupRenameInputSchema } from '@shared/schemas'
import type { GroupCreateInput, GroupDefinition, GroupMoveInput, GroupMoveResult, GroupRenameInput } from '@shared/types'
import type { VaultManager } from './vault'

export function registerGroupIpc({ assertTrustedSender, firstIssue, requireOptionalTabId, listGroups, createGroup, moveGroup, renameGroup, deleteGroup, vault, log }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
  requireOptionalTabId: (value: unknown) => string | undefined
  listGroups: (tabId?: string) => GroupDefinition[]
  createGroup: (input: GroupCreateInput) => GroupDefinition
  moveGroup: (input: GroupMoveInput) => GroupMoveResult
  renameGroup: (input: GroupRenameInput) => void
  deleteGroup: (name: string, tabId?: string) => number
  vault: () => VaultManager
  log: (entry: { level: 'success'; category: 'data'; message: string; details?: string }) => void
}): void {
  ipcMain.handle('groups:list', (event, tabId: unknown): GroupDefinition[] => {
    assertTrustedSender(event)
    return listGroups(requireOptionalTabId(tabId))
  })
  ipcMain.handle('groups:create', (event, payload: unknown): GroupDefinition => {
    assertTrustedSender(event)
    const parsed = groupCreateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const group = createGroup(parsed.data)
    log({
      level: 'success',
      category: 'data',
      message: `分组已创建：${group.path}`
    })
    return group
  })
  ipcMain.handle('groups:move', (event, payload: unknown): GroupMoveResult => {
    assertTrustedSender(event)
    const parsed = groupMoveInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const result = moveGroup(parsed.data)
    log({
      level: 'success',
      category: 'data',
      message: `分组已移动：${result.fromPath} → ${result.toPath}`
    })
    return result
  })
  ipcMain.handle('groups:list-favorites', (event) => {
    assertTrustedSender(event)
    return [...vault().requireData().favoriteGroups]
  })
  ipcMain.handle('groups:set-favorite', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = favoriteGroupInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const data = vault().requireData()
    const groupName = parsed.data.groupName.trim()
    if (parsed.data.favorite) {
      data.favoriteGroups = [...new Set([...data.favoriteGroups, groupName])]
    } else {
      data.favoriteGroups = data.favoriteGroups.filter((entry) => entry !== groupName)
    }
    vault().save()
    return [...data.favoriteGroups]
  })
  ipcMain.handle('groups:rename', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = groupRenameInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    renameGroup(parsed.data)
    log({
      level: 'success',
      category: 'data',
      message: `分组已重命名：${parsed.data.fromName} → ${parsed.data.toName}`
    })
  })
  ipcMain.handle('groups:delete', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = groupDeleteInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const affected = deleteGroup(parsed.data.groupName, parsed.data.tabId)
    log({
      level: 'success',
      category: 'data',
      message: `分组已删除：${parsed.data.groupName}`,
      details: `${affected} 个站点已移至未分组`
    })
    return affected
  })

}
