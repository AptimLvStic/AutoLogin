import { randomBytes } from 'node:crypto'
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** 先持久化加密内容，再替换目标；替换失败时保留原文件和临时文件。 */
export function writeSerializedEnvelope(destination: string, serialized: string): void {
  const tempPath = `${destination}.${process.pid}.${randomBytes(8).toString('hex')}.export.tmp`
  mkdirSync(dirname(destination), { recursive: true })
  const file = openSync(tempPath, 'wx', 0o600)
  try {
    writeFileSync(file, serialized)
    fsyncSync(file)
  } finally {
    closeSync(file)
  }
  try {
    renameSync(tempPath, destination)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`写入数据库文件失败，原文件未删除；加密临时文件保存在 ${tempPath}：${message}`, { cause: error })
  }
}
