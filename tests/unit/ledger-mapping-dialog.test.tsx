// @vitest-environment jsdom

import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { LedgerSheet } from '@shared/ledger-import'
import { LedgerMappingDialog } from '../../src/renderer/src/components/LedgerMappingDialog'
import { I18nProvider } from '../../src/renderer/src/i18n'

it('selects the recognized worksheet and reuses a confirmed ambiguous password mapping', async () => {
  vi.stubGlobal('React', React)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const preferences = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => preferences.get(key) ?? null,
    setItem: (key: string, value: string) => preferences.set(key, value)
  })
  const sheets: LedgerSheet[] = [
    { name: '说明', headerRow: 1, headers: ['说明'], signature: 'notes', suggested: {}, ambiguous: [] },
    {
      name: '登录台账',
      headerRow: 2,
      headers: ['系统名称', '访问地址', '登录账号', '登录密码', '管理密码'],
      signature: 'synthetic-headers',
      suggested: { siteName: 0, startUrl: 1, username: 2 },
      ambiguous: ['password']
    }
  ]
  const apply = vi.fn(async () => undefined)
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const mount = async (key: number) => act(async () => root.render(
    <I18nProvider language="zh-CN">
      <LedgerMappingDialog key={key} fileName="fixture.xlsx" sheets={sheets} onApply={apply} onClose={() => {}} />
    </I18nProvider>
  ))
  try {
    await mount(0)
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="工作表"]')?.value).toBe('1')
    const preview = document.querySelector<HTMLButtonElement>('button[type="submit"]')!
    expect(preview.disabled).toBe(true)
    const select = document.querySelector<HTMLSelectElement>('select[aria-label="密码"]')!
    await act(async () => {
      select.value = '3'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(preview.disabled).toBe(false)
    await act(async () => preview.click())
    expect(apply).toHaveBeenCalledWith({
      sheet: 1, columns: { siteName: 0, startUrl: 1, username: 2, password: 3 }
    })
    await mount(1)
    expect(document.querySelector<HTMLSelectElement>('select[aria-label="密码"]')?.value).toBe('3')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
