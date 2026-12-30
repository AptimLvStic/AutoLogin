// @vitest-environment jsdom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AutologinApi, OtpCode, OtpConfig } from '../../src/shared/types'
import { OtpLiveCode, useLiveOtp, useLiveOtpState } from '../../src/renderer/src/components/OtpLiveCode'
import { OtpVerification } from '../../src/renderer/src/components/OtpVerification'
import { I18nProvider } from '../../src/renderer/src/i18n'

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
  it('distinguishes a hidden saved code from loading and a failed request', async () => {
    const getOtp = vi.fn()
      .mockRejectedValueOnce(new Error('unavailable'))
      .mockResolvedValue({ code: '123456', remaining: 30, period: 30, config: CONFIG_30 })
    Object.assign(window.autologin, { identities: { getOtp } })

    function SavedCode({ revealed }: { revealed: boolean }): React.JSX.Element {
      const { code, status } = useLiveOtpState({ identityId: 'test-identity' }, revealed)
      return <OtpVerification live={code} config={CONFIG_30} unavailable={status === 'ready' ? undefined : status} />
    }

    const render = async (revealed: boolean): Promise<void> => {
      await act(async () => {
        root.render(<I18nProvider language="en"><SavedCode revealed={revealed} /></I18nProvider>)
      })
    }

    await render(false)
    expect(container.textContent).toContain('Code hidden')
    expect(container.querySelector('[aria-busy]')).toBeNull()
    expect(getOtp).not.toHaveBeenCalled()
    await render(true)
    expect(container.textContent).toContain('Generating')
    await act(async () => vi.advanceTimersByTimeAsync(0))
    expect(container.textContent).toContain('Could not get the code')
    expect(container.querySelector('[aria-busy]')).toBeNull()
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(container.textContent).toContain('123456')
    await act(async () => vi.advanceTimersByTimeAsync(1000))
    expect(container.textContent).toContain('29 seconds until refresh')
    await render(false)
    expect(container.textContent).not.toContain('123456')
  })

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
