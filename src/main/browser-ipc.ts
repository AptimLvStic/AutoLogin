import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { embeddedBrowserBoundsSchema } from '@shared/schemas'
import type { EmbeddedBrowserTab } from '@shared/types'
import type { EmbeddedBrowserController } from './embedded-browser'

export function registerBrowserIpc({ assertTrustedSender, embeddedBrowserController, normalizeUrl, requireId, firstIssue, forgetEmbeddedLabel }: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  embeddedBrowserController: EmbeddedBrowserController
  normalizeUrl: (value: string) => string
  requireId: (value: unknown) => string
  firstIssue: (error: { issues: Array<{ message: string }> }) => string
  forgetEmbeddedLabel: (label: string) => void
}): void {
  ipcMain.handle('browser:list-tabs', (event): EmbeddedBrowserTab[] => {
    assertTrustedSender(event)
    return embeddedBrowserController.list()
  })
  ipcMain.handle('browser:open-url', async (event, value: unknown) => {
    assertTrustedSender(event)
    if (typeof value !== 'string') {
      throw new Error('请输入有效的 http 或 https 地址')
    }
    return embeddedBrowserController.openUrl(normalizeUrl(value))
  })
  ipcMain.handle('browser:activate', (event, label: unknown) => {
    assertTrustedSender(event)
    embeddedBrowserController.activate(requireId(label))
  })
  ipcMain.handle('browser:close', (event, label: unknown) => {
    assertTrustedSender(event)
    const id = requireId(label)
    embeddedBrowserController.close(id)
    forgetEmbeddedLabel(id)
  })
  ipcMain.handle('browser:navigate', async (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = payload as { label?: unknown; url?: unknown } | null
    const label = requireId(parsed?.label)
    if (typeof parsed?.url !== 'string') {
      throw new Error('请输入有效的 http 或 https 地址')
    }
    return embeddedBrowserController.navigate(label, normalizeUrl(parsed.url))
  })
  ipcMain.handle('browser:back', async (event, label: unknown) => {
    assertTrustedSender(event)
    await embeddedBrowserController.back(requireId(label))
  })
  ipcMain.handle('browser:reload', async (event, label: unknown) => {
    assertTrustedSender(event)
    await embeddedBrowserController.reload(requireId(label))
  })
  ipcMain.handle('browser:set-bounds', (event, payload: unknown) => {
    assertTrustedSender(event)
    const parsed = payload as {
      label?: unknown
      bounds?: unknown
    } | null
    const label = requireId(parsed?.label)
    const bounds = embeddedBrowserBoundsSchema.safeParse(parsed?.bounds)
    if (!bounds.success) {
      throw new Error(firstIssue(bounds.error))
    }
    embeddedBrowserController.setBounds(label, bounds.data)
  })
  ipcMain.handle('browser:hide-all', (event) => {
    assertTrustedSender(event)
    embeddedBrowserController.hideAll()
  })

}
