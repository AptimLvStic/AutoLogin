import { afterEach, expect, it, vi } from 'vitest'
import { ExternalBrowserHost } from '../../src/main/external-browser'
import { IdentityVerifier } from '../../src/main/identity-verifier'
import type { VaultManager } from '../../src/main/vault'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'
import type { ReusableIdentity } from '../../src/shared/types'

vi.mock('../../src/main/browser-discovery', () => ({
  discoverDefaultBrowser: () => ({ name: 'Synthetic browser' }),
  assertChromiumBrowser: vi.fn()
}))

vi.mock('../../src/main/external-browser', () => ({ ExternalBrowserHost: { launch: vi.fn() } }))

afterEach(() => vi.useRealTimers())

it('requires user confirmation and successful persistence after a redirect and challenge', async () => {
  vi.useFakeTimers()
  const identity: ReusableIdentity = {
    id: 'fixture', tabId: 'local', platform: 'custom', platformName: 'Synthetic',
    username: 'fixture-user', password: 'synthetic-password',
    siteUrl: 'https://example.test/login', enabled: true,
    createdAt: '2026-12-23T00:00:00.000Z', updatedAt: '2026-12-23T00:00:00.000Z'
  }
  let url = identity.siteUrl!
  let challengeDetected = false
  const runAgentCommand = vi.fn(async ({ type }: { type: string }) =>
    type === 'fill-generic' ? { submitted: true } : { detected: challengeDetected }
  )
  const closed = vi.fn(async () => undefined)
  vi.mocked(ExternalBrowserHost.launch).mockResolvedValueOnce({
    createPage: async () => ({
      getSnapshot: () => ({ url }),
      waitForLoad: async () => undefined,
      runAgentCommand,
      close: closed
    }),
    close: vi.fn(async () => undefined)
  } as unknown as ExternalBrowserHost)
  const commitIdentities = vi.fn()
    .mockRejectedValueOnce(new Error('synthetic persistence error'))
    .mockResolvedValueOnce(undefined)
  const vault = {
    getSettings: () => DEFAULT_APP_SETTINGS,
    requireData: () => ({ identities: [identity] }),
    commitIdentities
  } as unknown as VaultManager
  const verifier = new IdentityVerifier(vault, 'synthetic', undefined, true)
  try {
    await verifier.start(identity.id)
    url = 'https://example.test/intermediate'
    challengeDetected = true
    await vi.advanceTimersByTimeAsync(4_000)
    expect(verifier.getState()).toMatchObject({ status: 'awaiting', currentUrl: url, message: expect.stringContaining('二次验证') })
    expect(runAgentCommand.mock.calls.map(([{ type }]) => type)).toEqual(['fill-generic', 'detect-challenge'])
    expect(commitIdentities).not.toHaveBeenCalled()
    expect(closed).not.toHaveBeenCalled()

    await expect(verifier.confirm()).rejects.toThrow('synthetic persistence error')
    expect(verifier.getState()).toMatchObject({ status: 'awaiting' })
    expect(identity.verifiedAt).toBeUndefined()
    await expect(verifier.confirm()).resolves.toMatchObject({ status: 'success', verifiedAt: expect.any(String) })
    expect(commitIdentities).toHaveBeenCalledTimes(2)
    expect(commitIdentities).toHaveBeenLastCalledWith([
      expect.objectContaining({ updatedAt: identity.updatedAt, verifiedAt: expect.any(String) })
    ])
  } finally {
    await verifier.dispose()
  }
})
