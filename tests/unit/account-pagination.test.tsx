// @vitest-environment jsdom
import React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { AccountPagination } from '../../src/renderer/src/components/AccountPagination'

vi.mock('../../src/renderer/src/components/PageSizePicker', () => ({
  PageSizePicker: ({ value }: { value: number }) => <span>每页 {value}</span>
}))
afterEach(cleanup)

it('分页保留总数、边界和页面选择操作', () => {
  const setPage = vi.fn()
  const tr = (zh: string, _en: string, _tw: string, values?: Record<string, string | number>) => zh.replace('{count}', String(values?.count ?? ''))
  render(<AccountPagination view="accounts" count={42} accountPageSize={20} setAccountPageSize={vi.fn()} currentAccountPage={1} accountPageCount={3} setAccountPage={setPage} tr={tr} />)
  expect(screen.getByText('共 42 个账号')).toBeTruthy()
  expect((screen.getByRole('button', { name: '上一页' }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: '2' }))
  expect(setPage).toHaveBeenCalledWith(2)
  expect(screen.getByRole('button', { name: '1' }).getAttribute('aria-current')).toBe('page')
})
