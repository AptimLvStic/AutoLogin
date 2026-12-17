import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { emitBackendEvent, NativeTimeoutError, requestNative, waitForWireCapacity, writeBackendWire } from '../../src/tauri/backend-runtime'
import { wireBacklogStats } from '../../src/tauri/backend-wire'

const ioFault = vi.hoisted(() => ({ failOnWrite: 0 }))
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>()
  return {
    ...original,
    writeSync: (...args: unknown[]) => {
      if (ioFault.failOnWrite > 0 && --ioFault.failOnWrite === 0) throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      return (original.writeSync as (...values: unknown[]) => number)(...args)
    }
  }
})

const written: string[] = []
let writeResult = true

beforeEach(() => {
  ioFault.failOnWrite = 0
  written.length = 0
  writeResult = true
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    written.push(String(chunk))
    return writeResult
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function parseLines(): Array<Record<string, unknown>> {
  return written.map((line) => JSON.parse(line) as Record<string, unknown>)
}

describe('本地服务 stdout 背压与分片', () => {
  it('write 返回 false 时暂停，收到 drain 后继续发送', () => {
    writeResult = false
    emitBackendEvent('test:one', { value: 1 })
    emitBackendEvent('test:two', { value: 2 })
    expect(written).toHaveLength(1)

    writeResult = true
    process.stdout.emit('drain')
    expect(written).toHaveLength(2)
    expect(parseLines()[1]).toMatchObject({
      type: 'event',
      channel: 'test:two'
    })
  })

  it('超过 1MB 的消息拆成 chunk 并在重组后保持原样', () => {
    const payload = 'a'.repeat(1_200_000)
    emitBackendEvent('test:large', payload)
    const chunks = parseLines()
    expect(chunks.length).toBeGreaterThanOrEqual(2)
    expect(chunks[0]).toMatchObject({ type: 'chunk', chunkIndex: 0 })
    expect(chunks[chunks.length - 1]?.chunkTotal).toBe(chunks.length)
    const joined = chunks.map((chunk) => String(chunk.data)).join('')
    expect(JSON.parse(joined)).toMatchObject({
      type: 'event',
      channel: 'test:large'
    })
  })

  it('分片边界不拆开 Unicode 代理对', () => {
    const prefix = JSON.stringify({ type: 'event', channel: 'test:unicode', payload: '' }).indexOf('"payload":"') + '"payload":"'.length
    const payload = 'a'.repeat(128 * 1024 - prefix - 1) + '😀' + 'b'.repeat(100)
    emitBackendEvent('test:unicode', payload)
    const chunks = parseLines().map((item) => String(item.data))
    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      const last = chunk.charCodeAt(chunk.length - 1)
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false)
    }
    expect(JSON.parse(chunks.join(''))).toMatchObject({ payload })
  })

  it('队列满时丢弃进度类事件，响应类继续排队', () => {
    writeResult = false
    emitBackendEvent('test:blocker', {})
    for (let index = 0; index < 1200; index += 1) {
      emitBackendEvent('accounts:icon-fetch-progress', { index })
    }
    expect(written).toHaveLength(1)
    writeResult = true
    process.stdout.emit('drain')
    expect(written.length).toBeGreaterThan(0)
    expect(written.length).toBeLessThanOrEqual(1001)
  })

  it('队列满时新调用等待，排队响应在 drain 后完整发送', async () => {
    writeResult = false
    emitBackendEvent('test:blocker', {})
    for (let index = 0; index < 1000; index += 1) writeBackendWire({ id: index })
    let ready = false
    const waiting = waitForWireCapacity().then(() => { ready = true })
    await Promise.resolve()
    expect(ready).toBe(false)
    writeResult = true
    process.stdout.emit('drain')
    await waiting
    expect(ready).toBe(true)
    expect(parseLines().filter((line) => typeof line.id === 'number')).toHaveLength(1000)
  })

  it('超过内存限制的响应加密暂存，恢复后按顺序发送并清理', () => {
    const prior = new Set(readdirSync(tmpdir()).filter((name) => name.startsWith('autologin-wire-')))
    writeResult = false
    emitBackendEvent('test:blocker', {})
    const content = 'sensitive-test-value-' + 'x'.repeat(24_000)
    for (let id = 0; id < 200; id += 1) writeBackendWire({ id, content })
    expect(wireBacklogStats().queuedBytes).toBeLessThanOrEqual(4 * 1024 * 1024)
    expect(wireBacklogStats().queuedItems).toBeLessThanOrEqual(1000)
    expect(wireBacklogStats().spooledBytes).toBeGreaterThan(0)
    const name = readdirSync(tmpdir()).find((entry) => entry.startsWith('autologin-wire-') && !prior.has(entry))
    expect(name).toBeDefined()
    expect(readFileSync(join(tmpdir(), name!, 'queue')).includes(Buffer.from(content))).toBe(false)
    writeResult = true
    process.stdout.emit('drain')
    expect(parseLines().filter((line) => typeof line.id === 'number').map((line) => line.id)).toEqual(Array.from({ length: 200 }, (_, index) => index))
    expect(readdirSync(tmpdir())).not.toContain(name)
  })

  it('超大消息在内存队列满后仍按完整顺序重组', () => {
    writeResult = false
    const payload = 'x'.repeat(5 * 1024 * 1024)
    writeBackendWire({ id: 10, payload })
    writeBackendWire({ id: 11, payload: 'after' })
    expect(wireBacklogStats().queuedBytes).toBeLessThanOrEqual(4 * 1024 * 1024)
    expect(wireBacklogStats().spooledBytes).toBeGreaterThan(0)
    writeResult = true
    process.stdout.emit('drain')
    const lines = parseLines()
    const chunks = lines.filter((line) => line.type === 'chunk')
    expect(JSON.parse(chunks.map((chunk) => String(chunk.data)).join(''))).toMatchObject({ id: 10, payload })
    expect(lines.at(-1)).toMatchObject({ id: 11, payload: 'after' })
    expect(wireBacklogStats()).toEqual({ queuedBytes: 0, queuedItems: 0, spooledBytes: 0 })
  })

  it('加密暂存写入失败时回滚不完整记录，已排队消息仍能恢复', () => {
    writeResult = false
    emitBackendEvent('test:blocker', {})
    for (let id = 0; id < 1000; id += 1) writeBackendWire({ id })
    ioFault.failOnWrite = 2
    expect(() => writeBackendWire({ id: 1000 })).toThrow('disk full')
    writeBackendWire({ id: 1001 })
    writeResult = true
    process.stdout.emit('drain')
    expect(parseLines().filter((line) => typeof line.id === 'number').map((line) => line.id)).toEqual([...Array.from({ length: 1000 }, (_, index) => index), 1001])
  })

  it('首次暂存失败不会留下空队列阻挡后续请求', async () => {
    writeResult = false
    emitBackendEvent('test:blocker', {})
    for (let id = 0; id < 1000; id += 1) writeBackendWire({ id })
    ioFault.failOnWrite = 2
    expect(() => writeBackendWire({ id: 1000 })).toThrow('disk full')
    const resumed = waitForWireCapacity()
    writeResult = true
    process.stdout.emit('drain')
    await expect(resumed).resolves.toBeUndefined()
    expect(wireBacklogStats()).toEqual({ queuedBytes: 0, queuedItems: 0, spooledBytes: 0 })
  })

  it('超过 32 MiB 的单条消息在输出前明确报错', () => {
    expect(() => writeBackendWire({ id: 12, payload: 'x'.repeat(32 * 1024 * 1024) })).toThrow('超过 32 MiB')
    expect(written).toHaveLength(0)
    expect(wireBacklogStats()).toEqual({ queuedBytes: 0, queuedItems: 0, spooledBytes: 0 })
  })

  it('原生命令超时具有独立错误类型，普通错误文本不影响分类', async () => {
    vi.useFakeTimers()
    try {
      const result = requestNative('test-timeout', {}, 10).catch((error: unknown) => error)
      await vi.advanceTimersByTimeAsync(10)
      const error = await result
      expect(error).toBeInstanceOf(NativeTimeoutError)
      expect(error).toMatchObject({ code: 'NATIVE_TIMEOUT' })
      expect(new Error('数据损坏：超时') instanceof NativeTimeoutError).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})
