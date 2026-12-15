// @vitest-environment jsdom
import React from 'react'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ShieldCheck } from 'lucide-react'
import { InsightsOverview } from '../../src/renderer/src/components/InsightsOverview'

afterEach(cleanup)

it('概览展示实际计数并通过按钮切换筛选状态', () => {
  const onToggle = vi.fn()
  const metric = { id: 'duplicate', icon: ShieldCheck, value: 2, label: '重复密码', hint: '建议逐个更换' }
  const view = render(<InsightsOverview title="本库概览" totalLabel="账号总数" total={8} metrics={[metric]} selected={[]} onToggle={onToggle} />)
  const button = screen.getByRole('button', { name: /重复密码/ })
  expect(screen.getByText('8')).toBeTruthy()
  expect(button.getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(button)
  expect(onToggle).toHaveBeenCalledWith('duplicate')
  view.rerender(<InsightsOverview title="本库概览" totalLabel="账号总数" total={8} metrics={[metric]} selected={['duplicate']} onToggle={onToggle} />)
  expect(button.getAttribute('aria-pressed')).toBe('true')
})
