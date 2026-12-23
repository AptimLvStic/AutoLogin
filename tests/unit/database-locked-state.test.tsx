// @vitest-environment jsdom

import React from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountTab } from '../../src/shared/types'
import { DatabaseLockedState } from '../../src/renderer/src/components/LibraryEmptyStates'
import { I18nProvider } from '../../src/renderer/src/i18n'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('database unlock state', () => {
  it('clears errors and discards pending form state when the selected database changes', async () => {
    vi.stubGlobal('autologin', { vault: { status: vi.fn(async () => ({ helloGates: [] })) } })
    const personal: AccountTab = {
      id: 'personal',
      name: '个人测试库',
      source: 'local',
      color: '#5C6BFF',
      hidden: false,
      createdAt: '2026-11-16T00:00:00.000Z',
      updatedAt: '2026-11-16T00:00:00.000Z'
    }
    const za = { ...personal, id: 'za', name: 'ZA 测试库' }
    let rejectPending: (reason: Error) => void = () => undefined
    const unlockPersonal = vi.fn()
      .mockRejectedValueOnce(new Error('个人测试库解锁失败'))
      .mockImplementationOnce(() => new Promise<void>((_, reject) => { rejectPending = reject }))
    const unlockZa = vi.fn(async () => undefined)
    const view = (tab: AccountTab, unlock: (password: string) => Promise<void>) => (
      <I18nProvider language="zh-CN">
        <DatabaseLockedState tab={tab} onUnlock={unlock} notify={vi.fn()} onCreate={vi.fn()} onImported={vi.fn()} />
      </I18nProvider>
    )
    const submit = () => {
      fireEvent.change(screen.getByLabelText('数据库密码'), { target: { value: 'synthetic-password' } })
      fireEvent.click(screen.getByRole('button', { name: '解锁数据库' }))
    }

    const { rerender } = render(view(personal, unlockPersonal))
    submit()
    await screen.findByText('个人测试库解锁失败')
    rerender(view(za, unlockZa))
    expect(screen.queryByText('个人测试库解锁失败')).toBeNull()
    expect(screen.getByLabelText<HTMLInputElement>('数据库密码').value).toBe('')

    rerender(view(personal, unlockPersonal))
    fireEvent.click(screen.getByRole('button', { name: '显示密码' }))
    submit()
    rerender(view(za, unlockZa))
    await act(async () => rejectPending(new Error('迟到的个人测试库错误')))
    expect(screen.queryByText('迟到的个人测试库错误')).toBeNull()
    expect(screen.getByLabelText<HTMLInputElement>('数据库密码').type).toBe('password')
    submit()
    await act(async () => undefined)
    expect(unlockZa).toHaveBeenCalledWith('synthetic-password')
  })
})
