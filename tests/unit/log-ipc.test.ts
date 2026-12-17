import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { registerLogIpc } from '../../src/main/log-ipc'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'

const channels = ['app:list-login-logs', 'app:list-failure-logs', 'app:delete-login-logs', 'app:list-app-logs', 'app:delete-app-logs', 'app:clear-app-logs']
let root = ''
afterEach(() => {
  for (const channel of channels) ipcMain.removeHandler(channel)
  if (root) rmSync(root, { recursive: true, force: true })
})

it('日志 IPC 使用当前数据目录并执行调用来源校验', async () => {
  root = mkdtempSync(join(tmpdir(), 'autologin-log-ipc-'))
  const first = join(root, 'first')
  const second = join(root, 'second')
  for (const dir of [first, second]) mkdirSync(join(dir, 'logs'), { recursive: true })
  writeFileSync(join(second, 'logs', 'app.jsonl'), JSON.stringify({ id: '1', timestamp: '2026-12-17T00:00:00Z', level: 'info', category: 'test', message: 'second' }) + '\n')
  let current = first
  const trusted = vi.fn()
  registerLogIpc({ assertTrustedSender: trusted, dataDirectory: () => current, firstIssue: (error) => error.issues[0]?.message ?? 'invalid' })
  expect(await dispatchBackendRequest('app:list-app-logs', [], 'main')).toEqual([])
  current = second
  expect(await dispatchBackendRequest('app:list-app-logs', [], 'main')).toMatchObject([{ message: 'second' }])
  expect(trusted).toHaveBeenCalledTimes(2)
})
