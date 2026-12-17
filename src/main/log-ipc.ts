import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { loginLogQuerySchema, loginLogDeleteSchema, appLogQuerySchema, appLogDeleteSchema } from '@shared/schemas'
import type { LoginLogEntry, LoginLogDeleteResult } from '@shared/types'
import { clearAppLogs, deleteAppLogs, readAppLogs } from './app-log'
import { deleteLoginLogs, readLoginLogs } from './login-log'

export function registerLogIpc({ assertTrustedSender, dataDirectory, firstIssue }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  dataDirectory: () => string
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
}): void {
  ipcMain.handle('app:list-login-logs', (event, payload: unknown): LoginLogEntry[] => {
    assertTrustedSender(event)
    const parsed = loginLogQuerySchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return readLoginLogs(dataDirectory(), parsed.data ?? {}, 1000)
  })
  ipcMain.handle('app:list-failure-logs', (event): LoginLogEntry[] => {
    assertTrustedSender(event)
    return readLoginLogs(dataDirectory(), {}, 1000)
  })
  ipcMain.handle('app:delete-login-logs', (event, payload: unknown): LoginLogDeleteResult => {
    assertTrustedSender(event)
    const parsed = loginLogDeleteSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return { deleted: deleteLoginLogs(dataDirectory(), parsed.data) }
  })
  ipcMain.handle('app:list-app-logs', (event, payload: unknown): ReturnType<typeof readAppLogs> => {
    assertTrustedSender(event)
    const parsed = appLogQuerySchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return readAppLogs(dataDirectory(), parsed.data ?? 200)
  })
  ipcMain.handle('app:delete-app-logs', (event, payload: unknown): { deleted: number } => {
    assertTrustedSender(event)
    const parsed = appLogDeleteSchema.safeParse(payload)
    if (!parsed.success) {
      throw new Error(firstIssue(parsed.error))
    }
    return { deleted: deleteAppLogs(dataDirectory(), parsed.data) }
  })
  ipcMain.handle('app:clear-app-logs', (event): { deleted: number } => {
    assertTrustedSender(event)
    const deleted = clearAppLogs(dataDirectory())
    return { deleted }
  })
}
