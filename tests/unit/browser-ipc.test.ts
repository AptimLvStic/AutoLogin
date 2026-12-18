import { afterEach, expect, it, vi } from 'vitest'
import { registerBrowserIpc } from '../../src/main/browser-ipc'
import type { EmbeddedBrowserController } from '../../src/main/embedded-browser'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'

const channels = ['browser:list-tabs', 'browser:open-url', 'browser:activate', 'browser:close', 'browser:navigate', 'browser:back', 'browser:reload', 'browser:set-bounds', 'browser:hide-all']
afterEach(() => { for (const channel of channels) ipcMain.removeHandler(channel) })

it('浏览器 IPC 保留来源校验、URL 校验与关闭清理', async () => {
  const openUrl = vi.fn(async (url: string) => ({ url }))
  const close = vi.fn()
  const forget = vi.fn()
  registerBrowserIpc({
    assertTrustedSender: event => { if (event.senderLabel !== 'main') throw new Error('不受信任') },
    embeddedBrowserController: { openUrl, close } as unknown as EmbeddedBrowserController,
    normalizeUrl: value => new URL(value).toString(),
    requireId: value => { if (typeof value !== 'string' || !value) throw new Error('无效标识'); return value },
    firstIssue: error => error.issues[0]?.message ?? '无效输入',
    forgetEmbeddedLabel: forget
  })
  await expect(dispatchBackendRequest('browser:open-url', ['https://example.com'], 'main')).resolves.toEqual({ url: 'https://example.com/' })
  await expect(dispatchBackendRequest('browser:open-url', [123], 'main')).rejects.toThrow('请输入有效')
  await expect(dispatchBackendRequest('browser:close', ['tab-1'], 'other')).rejects.toThrow('无权执行')
  await dispatchBackendRequest('browser:close', ['tab-1'], 'main')
  expect(close).toHaveBeenCalledWith('tab-1')
  expect(forget).toHaveBeenCalledWith('tab-1')
})
