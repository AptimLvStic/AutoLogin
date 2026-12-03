import { describe, expect, it } from 'vitest'
import { resolvePureBrowserMode } from '../../src/shared/pure-browser'

describe('resolvePureBrowserMode · 账号级开关优先，缺省跟随全局', () => {
  it('账号没有单独设置时跟随全局开关', () => {
    expect(resolvePureBrowserMode({ pureBrowserMode: undefined }, { pureBrowserMode: true })).toBe(
      true
    )
    expect(resolvePureBrowserMode({ pureBrowserMode: undefined }, { pureBrowserMode: false })).toBe(
      false
    )
    expect(resolvePureBrowserMode({}, { pureBrowserMode: false })).toBe(false)
  })

  it('账号显式设置后覆盖全局开关', () => {
    expect(resolvePureBrowserMode({ pureBrowserMode: false }, { pureBrowserMode: true })).toBe(false)
    expect(resolvePureBrowserMode({ pureBrowserMode: true }, { pureBrowserMode: false })).toBe(true)
  })

  it('没有账号上下文时退回全局开关', () => {
    expect(resolvePureBrowserMode(null, { pureBrowserMode: false })).toBe(false)
    expect(resolvePureBrowserMode(undefined, { pureBrowserMode: true })).toBe(true)
  })
})
