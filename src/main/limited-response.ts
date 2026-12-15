/** 读取响应流时执行硬上限，避免无 Content-Length 的响应占满内存。 */
export async function readLimitedResponse(
  body: { getReader(): {
    read(): Promise<{ done: boolean; value?: Uint8Array }>
    cancel(): Promise<void>
    releaseLock(): void
  } } | null,
  limit: number
): Promise<Buffer> {
  if (!body) return Buffer.alloc(0)
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done || !value) return Buffer.concat(chunks, size)
      size += value.byteLength
      if (size > limit) {
        await reader.cancel().catch(() => undefined)
        throw new Error('响应内容超过大小限制')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
}
