import { afterEach, describe, expect, it } from 'vitest'
import { dispatchBackendRequest, ipcMain } from '../../src/tauri/backend-runtime'

const channels = [
  'login:finish-recording',
  'data:import-csv',
  'tabs:create',
  'vault:status'
]

afterEach(() => {
  for (const channel of channels) {
    ipcMain.removeHandler(channel)
  }
})

describe('BUG-01 idempotent backend commands', () => {
  it('reuses one in-flight finish-recording request for identical arguments', async () => {
    let calls = 0
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    ipcMain.handle('login:finish-recording', async () => {
      calls += 1
      await gate
      return { saved: true, recipeId: 'recipe-1' }
    })

    const first = dispatchBackendRequest('login:finish-recording', [
      { name: '登录流程' }
    ])
    const second = dispatchBackendRequest('login:finish-recording', [
      { name: '登录流程' }
    ])
    release()
    await expect(Promise.all([first, second])).resolves.toEqual([
      { saved: true, recipeId: 'recipe-1' },
      { saved: true, recipeId: 'recipe-1' }
    ])
    expect(calls).toBe(1)
  })

  it('reuses one in-flight import even when the retry arrives at the same time', async () => {
    let calls = 0
    ipcMain.handle('data:import-csv', async () => {
      calls += 1
      return { imported: calls }
    })
    const args = [{ path: 'C:\\data\\accounts.csv', tabId: 'tab-1' }]
    const results = await Promise.all([
      dispatchBackendRequest('data:import-csv', args),
      dispatchBackendRequest('data:import-csv', args)
    ])
    expect(results).toEqual([
      { imported: 1 },
      { imported: 1 }
    ])
    expect(calls).toBe(1)
  })

  it('does not merge different arguments', async () => {
    let calls = 0
    ipcMain.handle('tabs:create', async () => {
      calls += 1
      return { ok: true }
    })
    await Promise.all([
      dispatchBackendRequest('tabs:create', [{ name: '工作' }]),
      dispatchBackendRequest('tabs:create', [{ name: '个人' }])
    ])
    expect(calls).toBe(2)
  })

  it('leaves channels outside the idempotent list untouched', async () => {
    let calls = 0
    ipcMain.handle('vault:status', async () => {
      calls += 1
      return { unlocked: true }
    })
    await Promise.all([
      dispatchBackendRequest('vault:status', []),
      dispatchBackendRequest('vault:status', [])
    ])
    expect(calls).toBe(2)
  })
})
