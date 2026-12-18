import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { gzipSync } from 'node:zlib'
import { fetch as undiciFetch } from 'undici'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLatestYml, updateDownloadTotal, writeUpdatePackage } from '../../src/tauri/backend-runtime'

const testDirectories: string[] = []

function testDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'autologin-update-integrity-'))
  testDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of testDirectories.splice(0)) {
    rmSync(directory, { force: true, recursive: true })
  }
})

const PACKAGE_CHUNKS = ['AutoLogin ', 'unsigned ', 'installer ', 'payload']
const PACKAGE_SHA512 = createHash('sha512').update(PACKAGE_CHUNKS.join('')).digest('base64')

async function* chunkedBody(chunks: string[]): AsyncIterable<Uint8Array> {
  for (const chunk of chunks) {
    yield Buffer.from(chunk)
  }
}

function latestYml(sha512Line: string): string {
  return [
    'version: 1.2.3',
    'files:',
    '  - url: AutoLogin-1.2.3-Setup.exe',
    `    sha512: ${sha512Line}`,
    '    size: 4096',
    'path: AutoLogin-1.2.3-Setup.exe',
    `sha512: ${sha512Line}`,
    'releaseDate: 2026-12-10T00:00:00.000Z'
  ].join('\n')
}

describe('update manifest integrity', () => {
  it('parses the sha512 checksum published by the release pipeline', () => {
    const entry = parseLatestYml(latestYml(PACKAGE_SHA512))

    expect(entry.version).toBe('1.2.3')
    expect(entry.fileName).toBe('AutoLogin-1.2.3-Setup.exe')
    expect(entry.sha512).toBe(PACKAGE_SHA512)
    expect(entry.size).toBe(4096)
  })

  it('rejects a manifest without a sha512 checksum', () => {
    const manifest = ['version: 1.2.3', 'path: AutoLogin-1.2.3-Setup.exe'].join('\n')

    expect(() => parseLatestYml(manifest)).toThrow('缺少有效的 sha512')
  })

  it('rejects a sha512 value that is not a 64-byte digest', () => {
    const shortDigest = createHash('sha256').update('payload').digest('base64')

    expect(() => parseLatestYml(latestYml(shortDigest))).toThrow('缺少有效的 sha512')
  })
})

describe('streaming update package download', () => {
  it('counts decompressed gzip bytes against the manifest size', async () => {
    const content = Buffer.from('AutoLogin update package '.repeat(1000))
    const compressed = gzipSync(content)
    const server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Encoding': 'gzip', 'Content-Length': compressed.length })
      res.end(compressed)
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('测试服务未启动')
      const response = await undiciFetch(`http://127.0.0.1:${address.port}/`)
      if (!response.body) throw new Error('测试响应缺少内容')
      const total = updateDownloadTotal(content.length, response.headers.get('content-length'), response.headers.get('content-encoding'))
      const samples: Array<{ transferred: number; total: number; percent: number }> = []
      const destination = join(testDirectory(), 'gzip.exe')
      const transferred = await writeUpdatePackage({
        body: response.body, destination, totalHint: total,
        expectedSha512: createHash('sha512').update(content).digest('base64'),
        onProgress: (sample) => samples.push(sample)
      })
      expect(compressed.length).toBeLessThan(content.length)
      expect(readFileSync(destination)).toEqual(content)
      expect(transferred).toBe(content.length)
      expect(samples.length).toBeGreaterThan(0)
      expect(samples.every((sample) => sample.total === content.length && sample.percent <= 99)).toBe(true)
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
  })

  it('uses the manifest size for decoded gzip responses and ignores compressed Content-Length', () => {
    expect(updateDownloadTotal(50_814_464, '43721380', 'gzip')).toBe(50_814_464)
    expect(updateDownloadTotal(undefined, '43721380', 'gzip')).toBe(0)
    expect(updateDownloadTotal(undefined, '50814464', null)).toBe(50_814_464)
    expect(updateDownloadTotal(undefined, 'invalid', 'identity')).toBe(0)
  })

  it('does not report completion before the package has been verified', async () => {
    const destination = join(testDirectory(), 'complete.exe')
    const bytes = Buffer.byteLength(PACKAGE_CHUNKS.join(''))
    const progress: Array<{ percent: number; total: number }> = []
    await writeUpdatePackage({
      body: chunkedBody([PACKAGE_CHUNKS.join('')]), destination,
      expectedSha512: PACKAGE_SHA512, totalHint: bytes,
      onProgress: (sample) => progress.push(sample)
    })
    expect(progress).toHaveLength(1)
    expect(progress[0]).toMatchObject({ percent: 99, total: bytes })
  })

  it('stops showing an incorrect total if the decoded body exceeds the size hint', async () => {
    const destination = join(testDirectory(), 'underestimated.exe')
    const progress: Array<{ percent: number; total: number }> = []
    await writeUpdatePackage({
      body: chunkedBody([PACKAGE_CHUNKS.join('')]), destination,
      expectedSha512: PACKAGE_SHA512, totalHint: 1,
      onProgress: (sample) => progress.push(sample)
    })
    expect(progress[0]).toMatchObject({ percent: 0, total: 0 })
  })

  it('writes the package to disk and verifies the sha512 checksum', async () => {
    const destination = join(testDirectory(), 'AutoLogin-1.2.3-Setup.exe')
    const transferred = await writeUpdatePackage({
      body: chunkedBody(PACKAGE_CHUNKS),
      destination,
      expectedSha512: PACKAGE_SHA512,
      totalHint: 128 * 1024 * 1024
    })

    expect(transferred).toBe(Buffer.byteLength(PACKAGE_CHUNKS.join('')))
    expect(readFileSync(destination, 'utf8')).toBe(PACKAGE_CHUNKS.join(''))
  })

  it('deletes the partial package when the checksum does not match', async () => {
    const destination = join(testDirectory(), 'AutoLogin-1.2.3-Setup.exe')
    const tamperedSha512 = createHash('sha512').update('tampered payload').digest('base64')

    await expect(
      writeUpdatePackage({
        body: chunkedBody(PACKAGE_CHUNKS),
        destination,
        expectedSha512: tamperedSha512
      })
    ).rejects.toThrow('哈希不匹配')
    expect(existsSync(destination)).toBe(false)
  })

  it('deletes the partial package when the download is cancelled', async () => {
    const destination = join(testDirectory(), 'AutoLogin-1.2.3-Setup.exe')

    await expect(
      writeUpdatePackage({
        body: chunkedBody(PACKAGE_CHUNKS),
        destination,
        expectedSha512: PACKAGE_SHA512,
        token: { cancelled: true }
      })
    ).rejects.toThrow('更新下载已取消')
    expect(existsSync(destination)).toBe(false)
  })
})
