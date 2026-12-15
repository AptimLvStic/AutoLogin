import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { ipcMain, shell, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { resolveRecordingDraftDirectory } from './login-session'

/** 设置页的目录打开命令；路径由主进程的当前配置提供。 */
export function registerDirectoryIpc(options: {
  assertTrustedSender: (event: IpcMainInvokeEvent) => void
  dataDirectory: () => string
  backupDirectory: () => string
  recordingDraftDirectory: () => string
}): void {
  const register = (channel: string, getDirectory: () => string, label: string): void => {
    ipcMain.handle(channel, async (event) => {
      options.assertTrustedSender(event)
      const directory = getDirectory()
      mkdirSync(directory, { recursive: true })
      const error = await shell.openConfiguredDirectory(directory)
      if (error) throw new Error(`无法打开${label}：${error}`)
    })
  }
  register('app:open-data-location', options.dataDirectory, '数据目录')
  register('app:open-logs-directory', () => join(options.dataDirectory(), 'logs'), '日志目录')
  register('app:open-backup-location', options.backupDirectory, '自动备份目录')
  register('app:open-recording-draft-directory', () =>
    resolveRecordingDraftDirectory(options.dataDirectory(), options.recordingDraftDirectory()), '录制副本目录')
}
