import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { closeSync, ftruncateSync, mkdtempSync, openSync, readSync, rmSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const WIRE_QUEUE_LIMIT = 1000
const WIRE_CHUNK_CHARS = 128 * 1024
const WIRE_QUEUE_MAX_BYTES = 4 * 1024 * 1024
const WIRE_MESSAGE_MAX_BYTES = 32 * 1024 * 1024
const wireWriteQueue: Array<{ data: string; bytes: number }> = []
let wireQueuedBytes = 0
let wireSpool: { fd: number; directory: string; key: Buffer; read: number; write: number } | null = null
const wireCapacityWaiters = new Set<() => void>()
let wireDraining = false
let wireChunkSequence = 0

export function wireBacklogStats(): { queuedBytes: number; queuedItems: number; spooledBytes: number } {
  return { queuedBytes: wireQueuedBytes, queuedItems: wireWriteQueue.length, spooledBytes: wireSpool ? wireSpool.write - wireSpool.read : 0 }
}

function disposeWireSpool(): void {
  if (!wireSpool) return
  const spool = wireSpool
  wireSpool = null
  spool.key.fill(0)
  try { closeSync(spool.fd) } finally { rmSync(spool.directory, { recursive: true, force: true }) }
}

process.once('exit', () => { try { disposeWireSpool() } catch { /* best effort */ } })

function spoolWireWrite(data: string): void {
  if (!wireSpool) {
    const directory = mkdtempSync(join(tmpdir(), 'autologin-wire-'))
    try {
      wireSpool = { directory, fd: openSync(join(directory, 'queue'), 'wx+', 0o600), key: randomBytes(32), read: 0, write: 0 }
    } catch (error) {
      rmSync(directory, { recursive: true, force: true })
      throw error
    }
  }
  const spool = wireSpool
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', spool.key, iv)
  const encrypted = Buffer.concat([cipher.update(data, 'utf8'), cipher.final()])
  const header = Buffer.alloc(32)
  header.writeUInt32BE(encrypted.length, 0)
  iv.copy(header, 4)
  cipher.getAuthTag().copy(header, 16)
  const start = spool.write
  try {
    for (const part of [header, encrypted]) {
      let offset = 0
      while (offset < part.length) {
        const count = writeSync(spool.fd, part, offset, part.length - offset, spool.write + offset)
        if (!count) throw new Error('本地服务缓冲文件写入失败')
        offset += count
      }
      spool.write += part.length
    }
  } catch (error) {
    spool.write = start
    try { ftruncateSync(spool.fd, start) } catch { /* the original write error is more useful */ }
    if (spool.read === spool.write) {
      try { disposeWireSpool() } catch { /* preserve the original write error */ }
    }
    throw error
  }
}

function readSpooledWire(): string | null {
  const spool = wireSpool
  if (!spool || spool.read === spool.write) return null
  const readPart = (length: number): Buffer => {
    const buffer = Buffer.alloc(length)
    let offset = 0
    while (offset < length) {
      const count = readSync(spool.fd, buffer, offset, length - offset, spool.read + offset)
      if (!count) throw new Error('本地服务缓冲文件读取不完整')
      offset += count
    }
    spool.read += length
    return buffer
  }
  const header = readPart(32)
  const length = header.readUInt32BE(0)
  if (length > WIRE_QUEUE_MAX_BYTES || length > spool.write - spool.read) throw new Error('本地服务缓冲文件格式不正确')
  const encrypted = readPart(length)
  const decipher = createDecipheriv('aes-256-gcm', spool.key, header.subarray(4, 16))
  decipher.setAuthTag(header.subarray(16, 32))
  const data = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8')
  if (spool.read === spool.write) disposeWireSpool()
  return data
}

function enqueueWireWrite(data: string, droppable: boolean): void {
  const bytes = Math.max(Buffer.byteLength(data, 'utf8'), data.length * 2) + 128
  if (wireSpool || wireWriteQueue.length >= WIRE_QUEUE_LIMIT || wireQueuedBytes + bytes > WIRE_QUEUE_MAX_BYTES) {
    if (droppable) return
    spoolWireWrite(data)
  } else {
    wireWriteQueue.push({ data, bytes })
    wireQueuedBytes += bytes
  }
  flushWireWrites()
}

function flushWireWrites(): void {
  if (wireDraining) return
  while (wireWriteQueue.length > 0 || wireSpool) {
    const item = wireWriteQueue.shift()
    if (item) wireQueuedBytes -= item.bytes
    const data = item?.data ?? readSpooledWire()
    if (data === null) return
    const writable = process.stdout.write(data)
    if (!writable) {
      wireDraining = true
      process.stdout.once('drain', () => {
        wireDraining = false
        flushWireWrites()
        if (!wireSpool && wireWriteQueue.length < WIRE_QUEUE_LIMIT && wireQueuedBytes < WIRE_QUEUE_MAX_BYTES) {
          for (const resume of wireCapacityWaiters) resume()
          wireCapacityWaiters.clear()
        }
      })
      return
    }
  }
}

/** 只推迟新调用，不暂停 stdin，确保原生响应仍能解除已有调用的等待。 */
export function waitForWireCapacity(): Promise<void> {
  if (!wireSpool && wireWriteQueue.length < WIRE_QUEUE_LIMIT && wireQueuedBytes < WIRE_QUEUE_MAX_BYTES) return Promise.resolve()
  return new Promise((resolve) => wireCapacityWaiters.add(resolve))
}

function nextChunkEnd(value: string, start: number): number {
  let end = Math.min(start + WIRE_CHUNK_CHARS, value.length)
  if (end < value.length) {
    const last = value.charCodeAt(end - 1)
    const next = value.charCodeAt(end)
    if (last >= 0xd800 && last <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) end += 1
  }
  return end
}

/** 计算 JSON 字符串的 UTF-8 字节数，不先创建可能很大的转义副本。 */
function jsonStringBytes(value: string): number {
  let bytes = 2
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code === 0x22 || code === 0x5c || code === 8 || code === 9 || code === 10 || code === 12 || code === 13) bytes += 2
    else if (code < 0x20) bytes += 6
    else if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length && value.charCodeAt(index + 1) >= 0xdc00 && value.charCodeAt(index + 1) <= 0xdfff) { bytes += 4; index += 1 }
    else if (code >= 0xd800 && code <= 0xdfff) bytes += 6
    else bytes += 3
    if (bytes > WIRE_MESSAGE_MAX_BYTES) return bytes
  }
  return bytes
}

function serializeBounded(message: unknown): string {
  let estimatedBytes = 0
  let root = true
  const serialized = JSON.stringify(message, function (key, value: unknown) {
    const isRoot = root
    root = false
    if (!isRoot) {
      estimatedBytes += 1 // comma (conservative for the first entry)
      if (!Array.isArray(this)) estimatedBytes += jsonStringBytes(key) + 1
    }
    if (typeof value === 'string') estimatedBytes += jsonStringBytes(value)
    else if (value && typeof value === 'object') estimatedBytes += 2
    else if (typeof value === 'number') estimatedBytes += Number.isFinite(value) ? String(value).length : 4
    else estimatedBytes += 5
    if (estimatedBytes > WIRE_MESSAGE_MAX_BYTES) throw new Error('本地服务消息超过 32 MiB 上限')
    return value
  })
  if (serialized === undefined) throw new Error('本地服务消息无法序列化')
  return serialized
}

export function writeBackendWire(message: unknown, droppable = false): void {
  const serialized = serializeBounded(message)
  // 进度事件可丢弃；避免只发送部分分片导致接收端永远等待剩余片段。
  if (droppable && serialized.length > WIRE_CHUNK_CHARS) return
  if (serialized.length > WIRE_CHUNK_CHARS) {
    const chunkId = `w${process.pid}-${wireChunkSequence++}`
    let chunkTotal = 0
    for (let offset = 0; offset < serialized.length; chunkTotal += 1) offset = nextChunkEnd(serialized, offset)
    for (let index = 0, offset = 0; index < chunkTotal; index += 1) {
      const end = nextChunkEnd(serialized, offset)
      const data = serialized.slice(offset, end)
      offset = end
      enqueueWireWrite(
        `${JSON.stringify({ type: 'chunk', chunkId, chunkIndex: index, chunkTotal, data })}\n`,
        droppable
      )
    }
    return
  }
  enqueueWireWrite(`${serialized}\n`, droppable)
}
