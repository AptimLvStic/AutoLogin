import { describe, expect, it, vi } from 'vitest'
import { readLimitedResponse } from '../../src/main/limited-response'

describe('站点资源流大小限制', () => {
  it('读取限制内的分块并保留内容', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2]))
        controller.enqueue(new Uint8Array([3]))
        controller.close()
      }
    })
    expect(await readLimitedResponse(stream, 3)).toEqual(Buffer.from([1, 2, 3]))
  })

  it('无长度头的超大流被提前取消', async () => {
    const cancel = vi.fn()
    let produced = 0
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) { produced += 1; controller.enqueue(new Uint8Array(4)) },
      cancel
    })
    await expect(readLimitedResponse(stream, 8)).rejects.toThrow('超过大小限制')
    expect(cancel).toHaveBeenCalledOnce()
    expect(produced).toBeLessThan(6)
  })
})
