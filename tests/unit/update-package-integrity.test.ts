import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { parseLatestYml, writeUpdatePackage } from '../../src/tauri/backend-runtime'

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
