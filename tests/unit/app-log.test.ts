import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  appendAppLog,
  appLogPath,
  clearAppLogs,
  readAppLogs
} from '../../src/main/app-log'

const roots: string[] = []

function makeDirectory(name: string): string {
  const directory = mkdtempSync(join(tmpdir(), `autologin-app-log-${name}-`))
  roots.push(directory)
  return directory
}

function countFileLines(path: string): number {
  return readFileSync(path, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean).length
}

afterEach(() => {
  for (const directory of roots.splice(0)) {
    clearAppLogs(directory)
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('app-log 写入与轮转', () => {
  it('将错误记录写入数据目录的 logs/app.jsonl', () => {
    const directory = makeDirectory('error')
    const entry = appendAppLog(directory, {
      level: 'error',
      category: 'error',
      message: '测试错误'
    })
    expect(appLogPath(directory)).toBe(join(directory, 'logs', 'app.jsonl'))
    expect(JSON.parse(readFileSync(appLogPath(directory), 'utf8').trim())).toMatchObject({
      id: entry.id,
      level: 'error',
      message: '测试错误'
    })
  })

  it('500 次追加只保留 500 条且不超行数上限', () => {
    const directory = makeDirectory('cap')
    for (let index = 0; index < 500; index += 1) {
      appendAppLog(directory, {
        level: 'info',
        category: 'perf',
        message: `第 ${index} 条`,
        details: 'x'.repeat(120)
      })
    }
    expect(readAppLogs(directory, 500)).toHaveLength(500)
    expect(countFileLines(appLogPath(directory))).toBeLessThanOrEqual(600)
  })

  it('达到行数上限时轮转到 .1 且旧文件内容完整', () => {
    const directory = makeDirectory('rotate-lines')
    for (let index = 0; index < 650; index += 1) {
      appendAppLog(directory, {
        level: 'info',
        category: 'perf',
        message: `轮转 ${index}`
      })
    }
    const rotated = `${appLogPath(directory)}.1`
    expect(existsSync(rotated)).toBe(true)
    expect(countFileLines(rotated)).toBe(600)
    expect(countFileLines(appLogPath(directory))).toBe(50)
    expect(readFileSync(rotated, 'utf8').trim().length).toBeGreaterThan(0)
  })

  it('超过 512KB 时按大小轮转', () => {
    const directory = makeDirectory('rotate-size')
    for (let index = 0; index < 700; index += 1) {
      appendAppLog(directory, {
        level: 'info',
        category: 'perf',
        message: `大小 ${index}`,
        details: 'y'.repeat(1200)
      })
    }
    const rotated = `${appLogPath(directory)}.1`
    expect(existsSync(rotated)).toBe(true)
    expect(statSync(rotated).size).toBeGreaterThan(512 * 1024)
  })
})
