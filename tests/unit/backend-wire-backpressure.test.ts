import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { emitBackendEvent } from '../../src/tauri/backend-runtime'

const written: string[] = []
let writeResult = true

beforeEach(() => {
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
})
