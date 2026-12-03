import { describe, expect, it } from 'vitest'
import { resolvePureBrowserMode } from '../../src/shared/pure-browser'

describe('resolvePureBrowserMode · 账号自己说了算，设置页只影响新建账号', () => {
  it('账号显式设置后按账号走', () => {
    expect(resolvePureBrowserMode({ pureBrowserMode: false })).toBe(false)
    expect(resolvePureBrowserMode({ pureBrowserMode: true })).toBe(true)
  })

  it('老数据没有该字段时按开启处理', () => {
    expect(resolvePureBrowserMode({ pureBrowserMode: undefined })).toBe(true)
    expect(resolvePureBrowserMode({})).toBe(true)
  })

  it('没有账号上下文时按开启处理', () => {
    expect(resolvePureBrowserMode(null)).toBe(true)
    expect(resolvePureBrowserMode(undefined)).toBe(true)
  })
})
