import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock('../../src/tauri/backend-runtime', () => ({
  app: { getVersion: () => 'test' },
  net: { fetch: fetchMock }
}))
import { fetchSiteIcon } from '../../src/main/site-icon'

const normalize = (value: string): string => value
const isHttp = (value: string): boolean => /^https?:\/\//.test(value)

describe('site icon fetching', () => {
  beforeEach(() => fetchMock.mockReset())

  it('loads an icon declared by the page', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<link rel="icon" href="/icon.png">', {
      headers: { 'content-type': 'text/html' }
    }))
    fetchMock.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3]), {
      headers: { 'content-type': 'image/png' }
    }))

    await expect(fetchSiteIcon('https://example.com/', normalize, isHttp)).resolves.toBe('data:image/png;base64,AQID')
    expect(fetchMock.mock.calls[1]?.[0]).toBe('https://example.com/icon.png')
  })
})
