import { afterEach, describe, expect, it, vi } from 'vitest'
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

  it('keeps every drawer and session-clear wait above the Rust deadline', () => {
    const channels = [
      'sites:save',
      'accounts:update',
      'accounts:create',
      'login:clear-session',
      'login:finish-recording'
    ]
    for (const channel of channels) {
      expect(frontendTimeoutMs(channel)).toBe(
        backendTimeoutMs(channel) + FRONTEND_TIMEOUT_MARGIN_MS
      )
      expect(frontendTimeoutMs(channel)).toBeGreaterThan(backendTimeoutMs(channel))
    }
    // 这几条通道未在表中单独调大，统一跟随默认 30s + 5s margin。
    expect(frontendTimeoutMs('sites:save')).toBe(35_000)
    expect(frontendTimeoutMs('accounts:update')).toBe(35_000)
    expect(frontendTimeoutMs('accounts:create')).toBe(35_000)
    expect(frontendTimeoutMs('login:clear-session')).toBe(35_000)
  })

  it('does not fail a slow save before the Rust deadline', async () => {
    vi.useFakeTimers()
    const channel = 'sites:save'
    const rustDeadline = backendTimeoutMs(channel)
    const uiDeadline = frontendTimeoutMs(channel)
    // 模拟慢盘：Rust 在 30s 内返回，旧 UI 的 20s 上限会先误报超时。
    const slowSave = new Promise<string>((resolve) => {
      setTimeout(() => resolve('saved'), rustDeadline + 10)
    })
    const guarded = new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('UI timeout fired before Rust did')),
        uiDeadline
      )
      slowSave.then(
        (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        (reason: unknown) => {
          clearTimeout(timer)
          reject(reason)
        }
      )
    })
    await vi.advanceTimersByTimeAsync(rustDeadline + 10)
    await expect(guarded).resolves.toBe('saved')
    expect(uiDeadline).toBeGreaterThan(rustDeadline)
  })
})
