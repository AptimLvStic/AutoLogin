import { createServer } from 'node:http'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { ExternalBrowserHost } from '../../src/main/external-browser'

const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'

// Opt in locally: runs a real Edge with an isolated profile and local test pages.
describe.runIf(process.platform === 'win32' && process.env.AUTOLOGIN_EDGE_INTEGRATION === '1' && existsSync(edgePath))('Edge compatibility integration', () => {
  it('keeps one controlled browser and creates pages in the same window', async () => {
    const profileDirectory = mkdtempSync(join(tmpdir(), 'autologin-edge-compat-test-'))
    const previousCompatibility = process.env.__COMPAT_LAYER
    const server = createServer((_request, response) => response.end('<!doctype html><title>test</title>'))
    let host: ExternalBrowserHost | undefined
    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('test server unavailable')
      const baseUrl = `http://127.0.0.1:${address.port}`
      process.env.__COMPAT_LAYER = 'WIN8RTM'
      host = await ExternalBrowserHost.launch({
        browser: { name: 'Microsoft Edge', executablePath: edgePath, progId: 'test' },
        profileDirectory,
        headless: true,
        initialUrl: `${baseUrl}/first`
      })
      const pages = []
      for (const path of ['/first', '/second', '/third']) {
        pages.push(await host.createPage({ initialUrl: `${baseUrl}${path}`, onEvent: () => undefined, onClosed: () => undefined }))
      }
      const client = (host as unknown as { client: { send: (method: string, params: object) => Promise<{ windowId: number }> } }).client
      const windows = await Promise.all(pages.map((page) => client.send('Browser.getWindowForTarget', { targetId: page.targetId })))
      expect(host.isClosed()).toBe(false)
      expect(new Set(windows.map((window) => window.windowId)).size).toBe(1)
      expect(new Set(pages.map((page) => page.targetId)).size).toBe(3)
    } finally {
      await host?.close()
      server.close()
      if (previousCompatibility === undefined) delete process.env.__COMPAT_LAYER
      else process.env.__COMPAT_LAYER = previousCompatibility
      rmSync(profileDirectory, { recursive: true, force: true })
    }
  }, 45000)
})
