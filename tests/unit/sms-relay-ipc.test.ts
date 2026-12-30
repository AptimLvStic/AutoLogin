import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { SMS_RELAY_PATH, type SmsRelayState } from '@shared/sms-relay'

vi.mock('../../src/tauri/backend-runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('../../src/tauri/backend-runtime')>()
  let plain: string | undefined
  return {
    ...runtime,
    requestNative: async (action: string, payload: { data?: string }) => {
      if (action === 'dpapi-protect') {
        plain = payload.data
        return { data: Buffer.from('synthetic sealed blob').toString('base64') }
      }
      if (action === 'dpapi-unprotect') return { data: plain }
      return null
    }
  }
})

vi.mock('../../src/main/sms-relay', async (importOriginal) => {
  const { SmsRelay } = await importOriginal<typeof import('../../src/main/sms-relay')>()
  return {
    SmsRelay: class extends SmsRelay {
      constructor(...args: ConstructorParameters<typeof SmsRelay>) {
        super(args[0], args[1], args[2], 0, args[4])
      }
    }
  }
})

it('receives, shows and copies SMS codes with the vault locked', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'autologin-sms-ipc-'))
  vi.stubEnv('AUTOLOGIN_IS_PACKAGED', '0')
  vi.stubEnv('AUTOLOGIN_USER_DATA_DIR', directory)
  vi.stubEnv('AUTOLOGIN_DATA_LOCATION_POINTER_DIR', directory)
  const { clipboard, dispatchBackendRequest } = await import('../../src/tauri/backend-runtime')
  const copy = vi.spyOn(clipboard, 'writeText').mockResolvedValue(undefined)
  vi.spyOn(clipboard, 'clearIfEquals').mockResolvedValue(true)
  const call = (channel: string, ...args: unknown[]) => dispatchBackendRequest(channel, args, 'main')
  await import('../../src/main/index')
  try {
    await call('vault:create')
    await expect(call('sms-relay:pair')).resolves.toMatch(/^[\w-]{43}$/)
    await call('tabs:create', { name: '短信接收测试', password: 'synthetic database password', helloGate: false })
    const token = await call('sms-relay:pair') as string
    await expect(call('sms-relay:read-pairing-key')).resolves.toBe(token)
    await expect(dispatchBackendRequest('sms-relay:read-pairing-key', [], 'login-status')).rejects.toThrow()
    await vi.waitFor(async () => expect(await call('sms-relay:state')).toMatchObject({ listening: true }))
    const { port } = await call('sms-relay:state') as SmsRelayState
    const send = (code: string) => fetch(`http://127.0.0.1:${port}${SMS_RELAY_PATH}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, source: '示例系统' })
    })
    expect((await send('012345')).status).toBe(204)
    const { entries } = await call('sms-relay:state') as SmsRelayState
    expect(entries).toHaveLength(1)
    const entryId = entries[0]!.id
    await expect(call('sms-relay:read-code', null)).rejects.toThrow()
    expect(entries[0]).not.toHaveProperty('code')
    await expect(dispatchBackendRequest('sms-relay:read-code', [entryId], 'login-status')).resolves.toBe('012345')
    await expect(dispatchBackendRequest('sms-relay:read-code', [entryId], 'recording-hud')).rejects.toThrow()
    await expect(dispatchBackendRequest('sms-relay:copy', [entryId], 'recording-hud')).rejects.toThrow()
    await expect(call('sms-relay:copy', entryId)).resolves.toBe(true)
    expect(copy).toHaveBeenCalledWith('012345')
    await call('vault:lock')
    await expect(call('vault:status')).resolves.toMatchObject({ unlocked: false })
    await expect(dispatchBackendRequest('sms-relay:read-code', [entryId], 'login-status')).resolves.toBe('012345')
    expect((await send('076543')).status).toBe(204)
    const lockedState = await call('sms-relay:state') as SmsRelayState
    expect(lockedState.entries).toHaveLength(2)
    const latestId = lockedState.entries[1]!.id
    await expect(call('sms-relay:copy', latestId)).resolves.toBe(true)
    expect(copy).toHaveBeenLastCalledWith('076543')
    const clock = vi.spyOn(Date, 'now').mockReturnValue(lockedState.entries[1]!.expiresAt)
    try {
      await expect(call('sms-relay:copy', latestId)).resolves.toBe(false)
      expect(copy).toHaveBeenCalledTimes(2)
    } finally {
      clock.mockRestore()
    }
    await call('app:clear-all-data')
    await expect(call('sms-relay:state')).resolves.toMatchObject({ enabled: false, listening: false, entries: [] })
    await expect(call('sms-relay:read-pairing-key')).resolves.toBeNull()
  } finally {
    await call('sms-relay:disable')
    rmSync(directory, { recursive: true, force: true })
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  }
})
