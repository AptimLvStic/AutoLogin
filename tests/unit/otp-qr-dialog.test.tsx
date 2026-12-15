// @vitest-environment jsdom

import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../src/renderer/src/i18n'
import { OtpQrDialog, type OtpQrTarget } from '../../src/renderer/src/components/OtpQrDialog'

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
})

function target(expiresAt: number): OtpQrTarget {
  return {
    secret: 'JBSWY3DPEHPK3PXP',
    issuer: 'Google',
    label: 'Google',
    username: 'dev@example.com',
    config: { algorithm: 'SHA256', digits: 8, period: 60, type: 'totp' },
    expiresAt
  }
}

function renderDialog(value: OtpQrTarget, onClose: () => void): void {
  act(() => {
    root.render(
      React.createElement(I18nProvider, {
        language: 'zh-CN',
        children: React.createElement(OtpQrDialog, { target: value, onClose })
      })
    )
  })
}

describe('OtpQrDialog', () => {
  it('renders an inline QR code with the token identity and parameters', () => {
    const onClose = vi.fn()
    renderDialog(target(Date.now() + 30_000), onClose)

    const svg = document.querySelector<SVGSVGElement>('.otp-qr-dialog__qr')
    const path = svg?.querySelector<SVGPathElement>('path')
    expect(svg).not.toBeNull()
    expect(path?.getAttribute('d')).toContain('M')
    expect(document.body.textContent).toContain('Google')
    expect(document.body.textContent).toContain('dev@example.com')
    expect(document.body.textContent).toContain('SHA-256 · 8 位 · 60 秒')
    expect(document.body.textContent).toContain('二维码包含密钥，请勿截图或分享')

    const closeButton = document.querySelector<HTMLButtonElement>(
      '.modal-panel button[aria-label="关闭"]'
    )
    if (!closeButton) throw new Error('未找到关闭按钮')
    act(() => closeButton.click())
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes and releases the dialog when the reveal window expires', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-15T09:00:00.000Z'))
    const onClose = vi.fn()
    renderDialog(target(Date.now() + 30_000), onClose)

    act(() => vi.advanceTimersByTime(29_999))
    expect(onClose).not.toHaveBeenCalled()

    act(() => vi.advanceTimersByTime(1))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})
