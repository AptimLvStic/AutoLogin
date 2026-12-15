import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resolveNativeRequest, shell } from '../../src/tauri/backend-runtime'

describe('打开已配置的目录', () => {
  const directories: string[] = []
  afterEach(() => {
    vi.restoreAllMocks()
    for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
  })

  it('每个配置目录在打开时登记自身，普通路径不获得登记权限', async () => {
    const root = mkdtempSync(join(tmpdir(), 'autologin-open-'))
    directories.push(root)
    const paths = [root, join(root, 'logs'), join(root, 'drafts'), join(root, 'backups')]
    for (const path of paths.slice(1)) mkdirSync(path)
    const requests: Array<{ action: string; requestId: number; payload: Record<string, string> }> = []
    vi.spyOn(process.stdout, 'write').mockImplementation(((chunk: string) => {
      const request = JSON.parse(String(chunk)) as typeof requests[number]
      requests.push(request)
      queueMicrotask(() => resolveNativeRequest(request.requestId, null))
      return true
    }) as typeof process.stdout.write)

    for (const path of paths) expect(await shell.openConfiguredDirectory(path)).toBe('')
    expect(await shell.openPath(root)).toBe('')
    expect(requests.map(({ action, payload }) => ({ action, payload }))).toEqual([
      ...paths.flatMap((path) => [
        { action: 'register-open-root', payload: { path } },
        { action: 'open-path', payload: { path } }
      ]),
      { action: 'open-path', payload: { path: root } }
    ])
  })
})
