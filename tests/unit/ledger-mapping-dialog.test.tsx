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
    },
    {
      name: '有分组的台账',
      headerRow: 1,
      headers: ['系统名称', '访问地址', '登录账号', '系统分类'],
      signature: 'synthetic-group-headers',
      suggested: { siteName: 0, startUrl: 1, username: 2, siteGroup: 3 },
      ambiguous: []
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
    expect(document.querySelector('button[aria-label="工作表"]')?.textContent).toContain('登录台账')
    expect(document.querySelectorAll('.ledger-mapping-dialog__row')).toHaveLength(7)
    expect(document.querySelector('button[aria-label="分组列（可选）"]')?.textContent).toContain('未选择')
    const groupTip = document.querySelector<HTMLButtonElement>('button[aria-label="查看分组名称（可选）说明"]')!
    await act(async () => groupTip.click())
    expect(document.querySelector('[role="tooltip"]')?.textContent).toContain('两项都留空时，导入到一级（未分组）')
    await act(async () => groupTip.click())
    expect(document.querySelector('[role="tooltip"]')).toBeNull()
    expect(document.querySelector('[aria-label="自动提交"], [aria-label="收藏"]')).toBeNull()
    const preview = document.querySelector<HTMLButtonElement>('button[type="submit"]')!
    expect(preview.disabled).toBe(true)
    const select = document.querySelector<HTMLButtonElement>('button[aria-label="密码"]')!
    await act(async () => select.click())
    expect(document.querySelector('[role="option"][data-value="0"]')).toBeNull()
    await act(async () => document.querySelector<HTMLButtonElement>('[role="option"][data-value="3"]')!.click())
    expect(preview.disabled).toBe(false)
    await act(async () => preview.click())
    expect(apply).toHaveBeenCalledWith({
      sheet: 1, columns: { siteName: 0, startUrl: 1, username: 2, password: 3 }
    })
    await mount(1)
    expect(document.querySelector('button[aria-label="密码"]')?.textContent).toContain('4. 登录密码')
    const sheetSelect = document.querySelector<HTMLButtonElement>('button[aria-label="工作表"]')!
    await act(async () => sheetSelect.click())
    await act(async () => document.querySelector<HTMLButtonElement>('[role="option"][data-value="2"]')!.click())
    expect(document.querySelector('button[aria-label="分组列（可选）"]')?.textContent).toContain('4. 系统分类')
    const groupName = document.querySelector<HTMLInputElement>('input[aria-label="分组名称（可选）"]')!
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(groupName, '  巡检台账  ')
      groupName.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => document.querySelector<HTMLButtonElement>('button[type="submit"]')!.click())
    expect(apply).toHaveBeenLastCalledWith({
      sheet: 2, columns: { siteName: 0, startUrl: 1, username: 2, siteGroup: 3 }, groupName: '巡检台账'
    })
    await act(async () => sheetSelect.click())
    await act(async () => document.querySelector<HTMLButtonElement>('[role="option"][data-value="1"]')!.click())
    expect(document.querySelector('button[aria-label="分组列（可选）"]')?.textContent).toContain('未选择')
  } finally {
    await act(async () => root.unmount())
    container.remove()
    vi.unstubAllGlobals()
  }
})
