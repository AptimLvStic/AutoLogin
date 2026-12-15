import { describe, expect, it, vi } from 'vitest'

const startIcon = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:child_process')>(),
  execFile: startIcon
}))

import { readBrowserIcon } from '../../src/main/browser-discovery'

describe.skipIf(process.platform !== 'win32')('浏览器图标读取', () => {
  it('并发请求复用异步进程，失败也不会反复启动', async () => {
    startIcon.mockImplementation((_file, _args, _options, callback) => {
      queueMicrotask(() => callback(new Error('blocked'), ''))
      return { stdin: { on: vi.fn(), end: vi.fn() } }
    })
    const results = await Promise.all(Array.from({ length: 10 }, () => readBrowserIcon('C:\\missing-browser.exe')))
    expect(results).toEqual(Array(10).fill(undefined))
    expect(await readBrowserIcon('C:\\missing-browser.exe')).toBeUndefined()
    expect(startIcon).toHaveBeenCalledTimes(1)
  })
})
