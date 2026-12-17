// @vitest-environment jsdom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutologinApi, OtpCode, OtpConfig } from '../../src/shared/types'
import { OtpLiveCode, useLiveOtp } from '../../src/renderer/src/components/OtpLiveCode'

let container: HTMLDivElement
let root: Root
let previousApi: AutologinApi | undefined

const CONFIG_30: OtpConfig = {
  algorithm: 'SHA1',
  digits: 6,
  period: 30,
  type: 'totp'
}

const CONFIG_60: OtpConfig = {
  algorithm: 'SHA256',
  digits: 8,
  period: 60,
  type: 'totp'
}

function LiveHarness({ config }: { config: OtpConfig }): React.JSX.Element {
  const live = useLiveOtp({ secret: 'JBSWY3DPEHPK3PXP', config }, true)
  return React.createElement(
    'output',
    null,
    live ? `${live.code}|${live.period}` : 'pending'
  )
}

async function finishPreview(): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(320)
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function renderPreview(config: OtpConfig): Promise<void> {
  await act(async () => {
    root.render(React.createElement(LiveHarness, { config }))
  })
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  vi.useFakeTimers()
  previousApi = window.autologin
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  window.autologin = {
    accounts: {
      previewOtp: vi.fn(async (_secret: string, config?: OtpConfig): Promise<OtpCode> => {
        const shown = config ?? CONFIG_30
        return {
          code: shown.period === 60 ? '12345678' : '123456',
          remaining: shown.period,
          period: shown.period,
          issuer: 'Test',
          label: 'tester',
          config: shown
        }
      })
    }
  } as unknown as AutologinApi
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  window.autologin = previousApi as AutologinApi
  vi.useRealTimers()
})

describe('useLiveOtp', () => {
  it('默认遮罩时点击复制并显示十秒后重新遮罩', async () => {
    const onCopy = vi.fn()
    await act(async () => {
      root.render(<OtpLiveCode target={{ secret: 'JBSWY3DPEHPK3PXP', config: CONFIG_30 }} masked onCopy={onCopy} />)
    })
    await finishPreview()
    expect(container.textContent).toContain('••• •••')
    expect(container.querySelector('button')?.classList.contains('is-masked')).toBe(true)
    await act(async () => container.querySelector('button')?.click())
    expect(onCopy).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('123 456')
    expect(container.querySelector('button')?.classList.contains('is-masked')).toBe(false)
    await act(async () => vi.advanceTimersByTime(10000))
    expect(container.textContent).toContain('••• •••')
    expect(container.querySelector('button')?.classList.contains('is-masked')).toBe(true)
  })
  it('recalculates immediately when the OTP config changes', async () => {
    await renderPreview(CONFIG_30)
    await finishPreview()
    expect(container.textContent).toBe('123456|30')

    await renderPreview(CONFIG_60)
    expect(container.textContent).toBe('pending')

    await finishPreview()
    expect(container.textContent).toBe('12345678|60')

    const previewOtp = window.autologin.accounts.previewOtp as ReturnType<typeof vi.fn>
    expect(previewOtp).toHaveBeenCalledTimes(2)
    expect(previewOtp.mock.calls[0]?.[1]).toEqual(CONFIG_30)
    expect(previewOtp.mock.calls[1]?.[1]).toEqual(CONFIG_60)
  })
})
