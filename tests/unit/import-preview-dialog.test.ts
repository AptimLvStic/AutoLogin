// @vitest-environment jsdom

import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ImportPreview } from '@shared/types'
import { ImportPreviewDialog } from '../../src/renderer/src/components/ImportPreviewDialog'
import { I18nProvider } from '../../src/renderer/src/i18n'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const PREVIEW: ImportPreview = {
  token: 'preview-token',
  source: 'csv',
  fileName: 'accounts.csv',
  readyCount: 1,
  selectableCount: 0,
  blockedCount: 0,
  candidates: [
    {
      index: 0,
      rowNumber: 2,
      siteName: 'Example',
      startUrl: 'https://example.test/login',
      username: 'tester@example.test',
      missingFields: [],
      defaultSelected: true
    }
  ],
  skipDetails: [],
  warnings: [],
  createsDatabase: true
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function renderDialog(onConfirm: (indexes: number[], password?: string) => Promise<void>) {
  act(() => {
    root.render(
      React.createElement(
        I18nProvider,
        null,
        React.createElement(ImportPreviewDialog, {
          preview: PREVIEW,
          busy: false,
          onClose: () => undefined,
          onConfirm
        })
      )
    )
  })
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
  act(() => {
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('ImportPreviewDialog', () => {
  it('asks for a database password when the import creates a database', async () => {
    const onConfirm = vi.fn(async () => undefined)
    renderDialog(onConfirm)

    const inputs = document.querySelectorAll<HTMLInputElement>(
      '.import-preview__db-password input[type="password"]'
    )
    expect(inputs).toHaveLength(2)

    const submit = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('导入所选 1 条')
    ) as HTMLButtonElement
    expect(submit.disabled).toBe(true)

    typeInto(inputs[0]!, 'short')
    typeInto(inputs[1]!, 'short')
    expect(submit.disabled).toBe(true)
    expect(document.body.textContent).toContain('数据库密码至少需要 10 个字符')

    typeInto(inputs[0]!, 'long enough password')
    typeInto(inputs[1]!, 'different password')
    expect(submit.disabled).toBe(true)
    expect(document.body.textContent).toContain('两次输入的密码不一致')

    typeInto(inputs[1]!, 'long enough password')
    expect(submit.disabled).toBe(false)

    await act(async () => {
      submit.click()
    })
    expect(onConfirm).toHaveBeenCalledWith([0], 'long enough password')
  })

  it('does not ask for a password when the KDBX file already has one', () => {
    const onConfirm = vi.fn(async () => undefined)
    act(() => {
      root.render(
        React.createElement(
          I18nProvider,
          null,
          React.createElement(ImportPreviewDialog, {
            preview: { ...PREVIEW, source: 'kdbx', fileName: 'vault.kdbx' },
            busy: false,
            onClose: () => undefined,
            onConfirm
          })
        )
      )
    })

    expect(document.querySelectorAll('.import-preview__db-password')).toHaveLength(0)
    const submit = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('导入所选 1 条')
    ) as HTMLButtonElement
    expect(submit.disabled).toBe(false)
  })
})
