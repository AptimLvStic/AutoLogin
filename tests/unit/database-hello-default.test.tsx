// @vitest-environment jsdom
import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DatabasePasswordDialog } from '../../src/renderer/src/components/DatabasePasswordDialog'
import { I18nProvider } from '../../src/renderer/src/i18n'

afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('新数据库 Windows Hello 默认值', () => {
  it.each([true, false])('默认值 %s 会填入建库对话框，仍可手动更改', async (defaultHelloGate) => {
    vi.stubGlobal('autologin', { vault: { helloStatus: vi.fn().mockResolvedValue({ available: true }) } })
    render(<I18nProvider language="zh-CN"><DatabasePasswordDialog mode="create" defaultHelloGate={defaultHelloGate} onClose={() => {}} onSubmit={async () => {}} /></I18nProvider>)
    const checkbox = screen.getByRole('checkbox') as HTMLInputElement
    await waitFor(() => expect(checkbox.disabled).toBe(false))
    expect(checkbox.checked).toBe(defaultHelloGate)
    fireEvent.click(checkbox)
    expect(checkbox.checked).toBe(!defaultHelloGate)
  })
})
