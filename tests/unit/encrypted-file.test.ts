import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { writeSerializedEnvelope } from '../../src/main/encrypted-file'

const fault = vi.hoisted(() => ({ enabled: false }))
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>()
  return {
    ...original,
    renameSync: (...args: Parameters<typeof original.renameSync>) => {
      if (fault.enabled) throw Object.assign(new Error('target is locked'), { code: 'EPERM' })
      return original.renameSync(...args)
    }
  }
})

describe('encrypted file replacement', () => {
  it('retains the original destination and completed temporary file when rename fails', () => {
    const root = mkdtempSync(join(tmpdir(), 'autologin-encrypted-file-'))
    try {
      const destination = join(root, 'existing')
      mkdirSync(destination)
      writeFileSync(join(destination, 'original'), 'keep me')
      expect(() => writeSerializedEnvelope(destination, 'encrypted content')).toThrow('原文件未删除')
      expect(readFileSync(join(destination, 'original'), 'utf8')).toBe('keep me')
      const temp = readdirSync(root).find((name) => name.endsWith('.export.tmp'))
      expect(temp).toBeDefined()
      expect(readFileSync(join(root, temp!), 'utf8')).toBe('encrypted content')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('keeps an existing file intact when Windows rejects replacement', () => {
    const root = mkdtempSync(join(tmpdir(), 'autologin-encrypted-file-'))
    try {
      const destination = join(root, 'existing.autologin')
      writeFileSync(destination, 'original encrypted content')
      fault.enabled = true
      expect(() => writeSerializedEnvelope(destination, 'new encrypted content')).toThrow('原文件未删除')
      expect(readFileSync(destination, 'utf8')).toBe('original encrypted content')
      const temp = readdirSync(root).find((name) => name.endsWith('.export.tmp'))
      expect(temp).toBeDefined()
      expect(readFileSync(join(root, temp!), 'utf8')).toBe('new encrypted content')
    } finally {
      fault.enabled = false
      rmSync(root, { recursive: true, force: true })
    }
  })
})
