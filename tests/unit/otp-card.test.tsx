// @vitest-environment jsdom

import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I18nProvider } from '../../src/renderer/src/i18n'
import {
  OtpCard,
  type OtpCardBackupControls,
  type OtpCardQrControls
} from '../../src/renderer/src/components/OtpCard'
import { DEFAULT_OTP_CONFIG } from '../../src/shared/types'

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
})

function renderCard(
  backup: OtpCardBackupControls | undefined,
  overrides: {
    qr?: OtpCardQrControls
    inheritedLabel?: string
  } = {}
): void {
  act(() => {
    root.render(
      React.createElement(I18nProvider, {
        language: 'zh-CN',
        children: React.createElement(OtpCard, {
          open: true,
          onToggle: () => undefined,
          status: 'enabled',
          subtitle: '每 30 秒刷新',
          config: DEFAULT_OTP_CONFIG,
          live: {
            code: '123456',
            remaining: 20,
            period: 30,
            issuer: 'Google',
            label: 'demo@example.com',
            config: DEFAULT_OTP_CONFIG
          },
          infoTitle: '两步验证说明',
          backup,
          ...overrides
        })
      })
    )
  })
}

function backupButtons(): [HTMLButtonElement, HTMLButtonElement] {
  const exportButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('导出令牌备份') || button.textContent?.includes('正在导出')
  )
  const importButton = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) =>
    button.textContent?.includes('导入令牌备份') || button.textContent?.includes('正在导入')
  )
  if (!exportButton || !importButton) throw new Error('未找到令牌备份操作按钮')
  return [exportButton, importButton]
}

describe('OtpCard backup actions', () => {
  it('marks only the exporting action as busy and disables both actions', () => {
    renderCard({
      canExport: true,
      busy: true,
      mode: 'export',
      onExport: vi.fn(),
      onImport: vi.fn(),
      message: ''
    })

    const [exportButton, importButton] = backupButtons()
    expect(exportButton.disabled).toBe(true)
    expect(exportButton.getAttribute('aria-busy')).toBe('true')
    expect(exportButton.querySelector('.loading-spinner')).not.toBeNull()
    expect(importButton.disabled).toBe(true)
    expect(importButton.getAttribute('aria-busy')).toBe('false')
    expect(importButton.querySelector('.loading-spinner')).toBeNull()
  })

  it('opens the file picker from an accessible import button', () => {
    renderCard({
      canExport: true,
      busy: false,
      mode: null,
      onExport: vi.fn(),
      onImport: vi.fn(),
      message: ''
    })

    const [, importButton] = backupButtons()
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')
    if (!input) throw new Error('未找到导入文件输入')
    const click = vi.spyOn(input, 'click').mockImplementation(() => undefined)
    expect(importButton.tagName).toBe('BUTTON')
    expect(importButton.disabled).toBe(false)

    fireEvent.click(importButton)
    expect(click).toHaveBeenCalledTimes(1)
    click.mockRestore()
  })
})

const readyBackup: OtpCardBackupControls = {
  canExport: true,
  busy: false,
  mode: null,
  onExport: vi.fn(),
  onImport: vi.fn(),
  message: ''
}

function qrButton(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('.otp-card__qr-action')
  if (!button) throw new Error('未找到二维码操作按钮')
  return button
}

describe('OtpCard QR actions', () => {
  it('shows the shared loading spinner and blocks repeat clicks while reading', () => {
    const onShow = vi.fn()
    renderCard(readyBackup, { qr: { busy: true, onShow } })

    const button = qrButton()
    expect(button.disabled).toBe(true)
    expect(button.getAttribute('aria-busy')).toBe('true')
    expect(button.textContent).toContain('正在读取密钥')
    expect(button.querySelector('.loading-spinner')).not.toBeNull()
    act(() => button.click())
    expect(onShow).not.toHaveBeenCalled()
  })

  it('starts the QR request only when the user clicks the action', () => {
    const onShow = vi.fn()
    renderCard(readyBackup, { qr: { busy: false, onShow } })

    const button = qrButton()
    expect(button.disabled).toBe(false)
    expect(button.textContent).toContain('手机导入二维码')
    act(() => button.click())
    expect(onShow).toHaveBeenCalledTimes(1)
  })

  it('keeps QR import available for inherited keys without exposing edit actions', () => {
    const onShow = vi.fn()
    renderCard(undefined, { qr: { busy: false, onShow }, inheritedLabel: 'GitHub' })

    expect(qrButton().textContent).toContain('手机导入二维码')
    expect(document.body.textContent).toContain('两步验证来自统一账号「GitHub」')
    const labels = [...document.querySelectorAll<HTMLButtonElement>('button')].map(
      (button) => button.textContent ?? ''
    )
    expect(labels.some((label) => label.includes('更换密钥'))).toBe(false)
    expect(labels.some((label) => label.includes('关闭两步验证'))).toBe(false)
  })
})
