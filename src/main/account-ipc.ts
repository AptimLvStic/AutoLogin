import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { accountCreateInputSchema, accountUpdateInputSchema } from '@shared/schemas'
import type { AccountWithSite } from '@shared/types'
import type { z } from 'zod'

export function registerAccountIpc({ assertTrustedSender, requireId, firstIssue, listAccounts, createAccount, updateAccount, safeLogValue, log }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  requireId: (value: unknown) => string
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
  listAccounts: () => AccountWithSite[]
  createAccount: (input: z.output<typeof accountCreateInputSchema>) => AccountWithSite
  updateAccount: (id: string, input: z.output<typeof accountUpdateInputSchema>) => AccountWithSite
  safeLogValue: (value: string) => string
  log: (entry: { level: 'success'; category: 'data'; message: string; details: string }) => void
}): void {
  ipcMain.handle('accounts:list', (event) => {
    assertTrustedSender(event)
    return listAccounts()
  })
  ipcMain.handle('accounts:create', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountCreateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const account = createAccount(parsed.data)
    log({
      level: 'success',
      category: 'data',
      message: `账号已创建：${account.site.name}`,
      details: `用户名：${safeLogValue(account.username)}`
    })
    return account
  })
  ipcMain.handle('accounts:update', (event, accountId: unknown, payload: unknown) => {
    assertTrustedSender(event)
    const id = requireId(accountId)
    const parsed = accountUpdateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    const account = updateAccount(id, parsed.data)
    log({
      level: 'success',
      category: 'data',
      message: `账号已更新：${account.site.name}`,
      details: `用户名：${safeLogValue(account.username)}`
    })
    return account
  })
}
