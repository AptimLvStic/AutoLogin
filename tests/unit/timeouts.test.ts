import { describe, expect, it } from 'vitest'
import raw from '../../src/shared/timeouts.json'
import {
  BACKEND_TIMEOUTS,
  DEFAULT_BACKEND_TIMEOUT_MS,
  FRONTEND_TIMEOUT_MARGIN_MS,
  backendTimeoutMs,
  frontendTimeoutMs
} from '../../src/shared/timeouts'

describe('BUG-01 shared backend timeouts', () => {
  it('keeps every frontend deadline strictly above the Rust deadline', () => {
    expect(FRONTEND_TIMEOUT_MARGIN_MS).toBe(raw.marginMs)
    expect(FRONTEND_TIMEOUT_MARGIN_MS).toBeGreaterThan(0)
    for (const [channel, rustMilliseconds] of Object.entries(BACKEND_TIMEOUTS)) {
      expect(backendTimeoutMs(channel)).toBe(rustMilliseconds)
      expect(frontendTimeoutMs(channel)).toBe(
        rustMilliseconds + FRONTEND_TIMEOUT_MARGIN_MS
      )
      expect(frontendTimeoutMs(channel)).toBeGreaterThan(rustMilliseconds)
    }
  })

  it('derives defaults and prefixes from the same table', () => {
    expect(backendTimeoutMs('unlisted:channel')).toBe(DEFAULT_BACKEND_TIMEOUT_MS)
    expect(frontendTimeoutMs('unlisted:channel')).toBe(
      DEFAULT_BACKEND_TIMEOUT_MS + FRONTEND_TIMEOUT_MARGIN_MS
    )
    // 系统文件对话框会等用户选择，Node 与 Rust 都必须用长超时。
    expect(backendTimeoutMs('app:choose-data-location')).toBe(600_000)
    expect(frontendTimeoutMs('app:choose-data-location')).toBe(605_000)
    expect(frontendTimeoutMs('login:finish-recording')).toBe(35_000)
  })
})
