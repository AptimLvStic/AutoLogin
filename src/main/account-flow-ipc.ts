import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { accountRecipeUpdateInputSchema, accountReorderInputSchema, accountMoveInputSchema } from '@shared/schemas'
import type { AccountWithSite } from '@shared/types'
import type { z } from 'zod'

export function registerAccountFlowIpc({ assertTrustedSender, requireId, firstIssue, setActiveAccountRecipe, deleteAccountRecipe, updateAccountRecipe, reorderAccounts, moveAccountsToGroup }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  requireId: (value: unknown) => string
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
  setActiveAccountRecipe: (id: string, recipeId?: string) => AccountWithSite
  deleteAccountRecipe: (id: string, recipeId: string) => AccountWithSite
  updateAccountRecipe: (input: z.output<typeof accountRecipeUpdateInputSchema>) => AccountWithSite
  reorderAccounts: (input: z.output<typeof accountReorderInputSchema>) => AccountWithSite[]
  moveAccountsToGroup: (input: z.output<typeof accountMoveInputSchema>) => AccountWithSite[]
}): void {
  ipcMain.handle(
    'accounts:set-active-recipe',
    (event, accountId: unknown, recipeId: unknown) => {
      assertTrustedSender(event)
      const id = requireId(accountId)
      const nextRecipeId = recipeId === undefined ? undefined : requireId(recipeId)
      return setActiveAccountRecipe(id, nextRecipeId)
    }
  )
  ipcMain.handle('accounts:delete-recipe', (event, accountId: unknown, recipeId: unknown) => {
    assertTrustedSender(event)
    return deleteAccountRecipe(requireId(accountId), requireId(recipeId))
  })
  ipcMain.handle('accounts:update-recipe', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountRecipeUpdateInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return updateAccountRecipe(parsed.data)
  })
  ipcMain.handle('accounts:reorder', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountReorderInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return reorderAccounts(parsed.data)
  })
  ipcMain.handle('accounts:move-to-group', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = accountMoveInputSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return moveAccountsToGroup(parsed.data)
  })
}
