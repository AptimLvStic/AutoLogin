import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const requestNativeMock = vi.fn()
vi.mock('../../src/tauri/backend-runtime', () => ({
  requestNative: (...args: unknown[]) => requestNativeMock(...args)
}))

import { EmbeddedBrowserController } from '../../src/main/embedded-browser'

const input = {
  accountId: 'acc-1',
  initialUrl: 'https://example.com/login',
  tabId: 'acc-1',
  siteId: 'site-1',
  siteName: '示例站点',
  accountLabel: '账号一',
  groupName: '默认分组'
}

beforeEach(() => {
  requestNativeMock.mockReset()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('PERF-11 内嵌页 profile 释放探测', () => {
  it('按账号重新激活已有页面，不创建新的页面标签', async () => {
    requestNativeMock.mockResolvedValueOnce({
      label: 'embedded-acc-1',
      profileDirectory: 'D:/profiles/acc-1'
    })
    const controller = new EmbeddedBrowserController()
    await controller.open(input)
    requestNativeMock.mockClear()
    requestNativeMock.mockResolvedValue(undefined)

    expect(controller.activateExisting('acc-1')).toBe('embedded-acc-1')

    expect(requestNativeMock).toHaveBeenCalledWith(
      'embedded-browser-control',
      { label: 'embedded-acc-1', action: 'show' },
      5_000
    )
    expect(requestNativeMock).toHaveBeenCalledWith(
      'embedded-browser-control',
      { label: 'embedded-acc-1', action: 'focus' },
      5_000
    )
    expect(requestNativeMock).not.toHaveBeenCalledWith(
      'embedded-browser-open',
      expect.anything()
    )
  })

  it('失败后每 50ms 重试，成功立即返回（不再固定等 350ms）', async () => {
    requestNativeMock
      .mockRejectedValueOnce(new Error('无法创建页面标签：profile 仍被占用'))
      .mockResolvedValueOnce({ label: 'embedded-1', profileDirectory: 'D:/profiles/acc-1' })
    const controller = new EmbeddedBrowserController()
    const opening = controller.open(input)

    await vi.advanceTimersByTimeAsync(0)
    expect(requestNativeMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(49)
    expect(requestNativeMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await expect(opening).resolves.toMatchObject({ label: 'embedded-1' })
    expect(requestNativeMock).toHaveBeenCalledTimes(2)
  })

  it('持续无法创建页面时 2 秒后保留原始错误，不推断具体原因', async () => {
    requestNativeMock.mockRejectedValue(new Error('无法创建页面标签：锁定'))
    const controller = new EmbeddedBrowserController()
    const assertion = expect(controller.open(input)).rejects.toThrow(
      '无法创建页面标签：锁定（已重试 2000ms）'
    )
    await vi.advanceTimersByTimeAsync(2000)
    await assertion
    // 首次 + 40 次每 50ms 重试，总等待 2 秒后退出。
    expect(requestNativeMock.mock.calls.length).toBe(41)
  }, 10_000)

  it('其他错误直接保留原始信息，不错误提示账号正在被占用', async () => {
    requestNativeMock.mockRejectedValue(new Error('无法初始化页面安全策略'))
    const controller = new EmbeddedBrowserController()
    await expect(controller.open(input)).rejects.toThrow('无法初始化页面安全策略')
    expect(requestNativeMock).toHaveBeenCalledOnce()
  })
})
