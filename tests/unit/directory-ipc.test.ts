import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { registerDirectoryIpc } from '../../src/main/directory-ipc'
import { dispatchBackendRequest, ipcMain, shell } from '../../src/tauri/backend-runtime'

const channels = ['app:open-data-location', 'app:open-logs-directory', 'app:open-backup-location', 'app:open-recording-draft-directory']
let root = ''
afterEach(() => {
  for (const channel of channels) ipcMain.removeHandler(channel)
  vi.restoreAllMocks()
  if (root) rmSync(root, { recursive: true, force: true })
})

it('目录命令使用当前配置并传播打开失败', async () => {
  root = mkdtempSync(join(tmpdir(), 'autologin-dir-ipc-'))
  const open = vi.spyOn(shell, 'openConfiguredDirectory').mockResolvedValue('')
  registerDirectoryIpc({
    assertTrustedSender: () => {},
    dataDirectory: () => root,
    backupDirectory: () => join(root, 'backups'),
    recordingDraftDirectory: () => ''
  })
  for (const channel of channels) await dispatchBackendRequest(channel, [], 'main')
  expect(open.mock.calls.map(([path]) => path)).toEqual([
    root, join(root, 'logs'), join(root, 'backups'), join(root, 'pending-recipes')
  ])
  open.mockResolvedValueOnce('系统错误')
  await expect(dispatchBackendRequest(channels[0]!, [], 'main')).rejects.toThrow('无法打开数据目录：系统错误')
})
