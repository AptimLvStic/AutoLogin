// @vitest-environment jsdom
import React from 'react'
import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AppErrorBoundary } from '../../src/renderer/src/components/AppErrorBoundary'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals() })

it('渲染异常后提供重新载入入口并上报不含异常内容的诊断', async () => {
  const reportUiFailure = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('autologin', { app: { reportUiFailure } })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  function Broken(): never { throw new Error('private example') }
  render(<AppErrorBoundary><Broken /></AppErrorBoundary>)
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.getByRole('button')).toBeTruthy()
  expect(reportUiFailure).toHaveBeenCalledWith({ context: 'render', message: 'Renderer component failed' })
})
