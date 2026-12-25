// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { SMS_RELAY_PORT, type SmsRelayState } from '@shared/sms-relay'
import { SmsRelayCodeCard, SmsRelayNotification, useSmsRelayInbox } from '../../src/renderer/src/components/SmsRelayInbox'
import { I18nProvider } from '../../src/renderer/src/i18n'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('keeps a notification while unfocused and resurfaces a refreshed delivery with the same ID', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('React', React)
  const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
  const receivedAt = Date.now()
  const entry = { id: 'same', source: 'Example', receivedAt, expiresAt: receivedAt + 120_000 }
  const notify = vi.fn()
  const view = (item: typeof entry) => <I18nProvider language="zh-CN"><SmsRelayNotification
    state={{ enabled: true, listening: true, port: SMS_RELAY_PORT, entries: [item] }}
    receivedId={item.id} notify={notify} /></I18nProvider>
  const { rerender } = render(view(entry))
  await act(async () => { await vi.advanceTimersByTimeAsync(10_000) })
  expect(screen.getByRole('status')).toBeTruthy()
  hasFocus.mockReturnValue(true)
  fireEvent.focus(window)
  await act(async () => { await vi.advanceTimersByTimeAsync(8000) })
  expect(screen.queryByRole('status')).toBeNull()
  rerender(view({ ...entry, receivedAt: Date.now(), expiresAt: Date.now() + 120_000 }))
  expect(screen.getByRole('status').textContent).toContain('Example')
})

it('shows a selectable code with its leading zero and removes it on expiry', async () => {
  vi.useFakeTimers()
  const receivedAt = Date.now()
  const entry = { id: 'sample-entry', source: '示例系统', sender: 'ExampleSMS', receivedAt, expiresAt: receivedAt + 120_000 }
  const readCode = vi.fn(async () => '076543')
  const onCopy = vi.fn(async () => undefined)
  vi.stubGlobal('React', React)
  vi.stubGlobal('autologin', { smsRelay: { readCode } })
  await act(async () => {
    render(<SmsRelayCodeCard entry={entry} locale="zh-CN" tr={(zh) => zh} onCopy={onCopy} />)
  })
  expect(readCode).toHaveBeenCalledWith(entry.id)
  expect(screen.getByText('发件人：ExampleSMS · 示例系统')).toBeTruthy()
  expect(screen.getByText('076').parentElement?.textContent).toBe('076543')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制验证码' })) })
  expect(onCopy).toHaveBeenCalledOnce()
  expect(screen.getByRole('status').textContent).toBe('已复制验证码。')
  await act(async () => { await vi.advanceTimersByTimeAsync(105_000) })
  expect(screen.getByText('0:15').closest('article')?.classList.contains('is-expiring')).toBe(true)
  await act(async () => { await vi.advanceTimersByTimeAsync(15_000) })
  expect(screen.queryByText('076')).toBeNull()
})

it('retries reading a code and reports an unsuccessful copy as an alert', async () => {
  vi.stubGlobal('React', React)
  const readCode = vi.fn().mockRejectedValueOnce(new Error('read failed')).mockResolvedValueOnce('012345')
  vi.stubGlobal('autologin', { smsRelay: { readCode } })
  const receivedAt = Date.now()
  const entry = { id: 'retry-example', source: '', receivedAt, expiresAt: receivedAt + 120_000 }
  await act(async () => {
    render(<SmsRelayCodeCard entry={entry} locale="zh-CN" tr={(zh) => zh} onCopy={async () => { throw new Error('copy failed') }} />)
  })
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /读取失败/ })) })
  expect(screen.getByText('012').parentElement?.textContent).toBe('012345')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制验证码' })) })
  expect(screen.getByRole('alert').textContent).toContain('无法复制')
})

it('notifies only on new delivery, copies by ID and clears the notification when entries are removed', async () => {
  const receivedAt = Date.now()
  const entry = { id: 'sample-entry', source: '示例系统', receivedAt, expiresAt: receivedAt + 120_000 }
  const state: SmsRelayState = { enabled: true, listening: true, port: SMS_RELAY_PORT, entries: [entry] }
  const listeners = new Set<(id?: string) => void>()
  const copy = vi.fn(async () => true)
  const notify = vi.fn()
  vi.stubGlobal('React', React)
  vi.stubGlobal('autologin', {
    smsRelay: {
      state: async () => structuredClone(state),
      copy,
      onChanged: (callback: (id?: string) => void) => {
        listeners.add(callback)
        return () => listeners.delete(callback)
      }
    }
  })
  function Inbox(): React.JSX.Element {
    return <SmsRelayNotification {...useSmsRelayInbox(true)} notify={notify} />
  }
  await act(async () => { render(<I18nProvider language="zh-CN"><Inbox /></I18nProvider>) })
  expect(screen.queryByRole('status')).toBeNull()

  await act(async () => {
    state.entries.push({ ...entry, id: 'new-entry' })
    for (const callback of listeners) callback('new-entry')
  })
  expect(screen.getByRole('status').classList.contains('toast--bottom-right')).toBe(true)
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '复制验证码' })))
  expect(copy).toHaveBeenCalledWith('new-entry')
  expect(notify).toHaveBeenCalledWith('success', '已复制验证码。')
  await act(async () => {
    state.entries.push({ ...entry, id: 'next-entry' })
    for (const callback of listeners) callback('next-entry')
  })
  expect(screen.getByRole('status')).toBeTruthy()
  await act(async () => {
    state.entries = []
    for (const callback of listeners) callback()
  })
  expect(screen.queryByRole('status')).toBeNull()
})
