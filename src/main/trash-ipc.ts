import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { accountDeleteManyInputSchema } from '@shared/schemas'
import type { AccountDeleteResult, AccountWithSite, DeletedAccountWithSite } from '@shared/types'

export function registerTrashIpc({ assertTrustedSender, requireOptionalTabId, requireId, firstIssue, listDeletedAccounts, restoreDeletedAccount, purgeDeletedAccount, purgeDeletedAccounts, removeStatuses, log }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  requireOptionalTabId: (value: unknown) => string | undefined
  requireId: (value: unknown) => string
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
  listDeletedAccounts: (tabId?: string) => DeletedAccountWithSite[]
  restoreDeletedAccount: (accountId: string) => AccountWithSite
  purgeDeletedAccount: (accountId: string) => void
  purgeDeletedAccounts: (accountIds: string[]) => number
  removeStatuses: (accountIds: string[]) => void
  log: (entry: { level: 'success' | 'warning'; category: 'data'; message: string }) => void
}): void {
  ipcMain.handle('accounts:list-deleted', (event, tabId: unknown): DeletedAccountWithSite[] => {
    assertTrustedSender(event)
    return listDeletedAccounts(requireOptionalTabId(tabId))
  })
  ipcMain.handle('accounts:restore', (event, accountId: unknown): AccountWithSite => {
    assertTrustedSender(event)
    const account = restoreDeletedAccount(requireId(accountId))
    log({
      level: 'success',
      category: 'data',
      message: `账号已恢复：${account.site.name}`
    })
    return account
  })
  ipcMain.handle('accounts:restore-many', (event, payload: unknown): AccountDeleteResult => {
    assertTrustedSender(event)
    const parsed = accountDeleteManyInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const restored = parsed.data.filter((accountId) => {
      try {
        restoreDeletedAccount(accountId)
        return true
      } catch {
        return false
      }
    }).length
    log({
      level: 'success',
      category: 'data',
      message: `已从回收站恢复 ${restored} 个账号`
    })
    return { deleted: restored }
  })
  ipcMain.handle('accounts:purge', (event, accountId: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    purgeDeletedAccount(id)
    removeStatuses([id])
    log({
      level: 'warning',
      category: 'data',
      message: '账号已从回收站永久删除'
    })
  })
  ipcMain.handle('accounts:purge-many', (event, payload: unknown): AccountDeleteResult => {
    assertTrustedSender(event)
    const parsed = accountDeleteManyInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const deleted = purgeDeletedAccounts(parsed.data)
    removeStatuses(parsed.data)
    log({
      level: 'warning',
      category: 'data',
      message: `已从回收站永久删除 ${deleted} 个账号`
    })
    return { deleted }
  })
}
