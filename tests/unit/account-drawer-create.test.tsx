// @vitest-environment jsdom

import React from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Site } from '../../src/shared/types'
import { AccountDrawer } from '../../src/renderer/src/components/AccountDrawer'
import { I18nProvider } from '../../src/renderer/src/i18n'

const date = '2026-11-16T00:00:00.000Z'
const site: Site = {
  id: 'first-site',
  tabId: 'local',
  name: '站点甲',
  group: '分组甲',
  startUrl: 'https://first.example.test/login',
  allowedOrigins: ['https://first.example.test'],
  autoSubmit: false,
  createdAt: date,
  updatedAt: date
}
const secondSite: Site = { ...site, id: 'second-site', name: '站点乙', group: '分组乙', autoSubmit: true }
const otherDatabaseSite: Site = { ...site, id: 'foreign-site', name: '其他数据库的站点', tabId: 'za' }

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderCreate(options: { initialSiteId?: string; defaultAutoSubmit?: boolean } = {}) {
  const create = vi.fn(async () => ({}))
  const saveSite = vi.fn(async (input) => ({ ...site, ...input }))
  const updateSettings = vi.fn()
  const onClose = vi.fn()
  const onSaved = vi.fn()
  vi.stubGlobal('autologin', {
    app: { reportUiFailure: async () => undefined },
    accounts: { create },
    sites: { save: saveSite },
    settings: { update: updateSettings }
  })
  render(
    <I18nProvider language="zh-CN">
      <AccountDrawer
        tabId="local"
        mode="create"
        sites={[otherDatabaseSite, site, secondSite]}
        groups={[]}
        initialSiteId={options.initialSiteId}
        defaultAutoSubmit={options.defaultAutoSubmit ?? true}
        onClose={onClose}
        onSaved={onSaved}
        onChanged={vi.fn(async () => undefined)}
        loginState={null}
        recordingFinishRequest={0}
        onRecordingFinishHandled={vi.fn()}
        notify={vi.fn()}
      />
    </I18nProvider>
  )
  return { create, saveSite, updateSettings, onClose, onSaved }
}

describe('creating an account', () => {
  it('creates only one account when the existing-site form is submitted repeatedly', async () => {
    const { create, saveSite, onSaved } = renderCreate({ initialSiteId: site.id })
    const form = screen.getByRole('button', { name: '添加账号' }).closest('form')!
    await act(async () => {
      fireEvent.submit(form)
      fireEvent.submit(form)
    })
    expect(create).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ siteId: site.id }))
    expect(onSaved).toHaveBeenCalledOnce()
    expect(saveSite).not.toHaveBeenCalled()
  })

  it('allows retrying after a failed account creation', async () => {
    const { create, onSaved } = renderCreate({ initialSiteId: site.id })
    create.mockRejectedValueOnce(new Error('模拟创建失败'))
    const form = screen.getByRole('button', { name: '添加账号' }).closest('form')!
    await act(async () => { fireEvent.submit(form) })
    expect(screen.getByText(/模拟创建失败/)).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
    await act(async () => { fireEvent.submit(form) })
    expect(create).toHaveBeenCalledTimes(2)
    expect(onSaved).toHaveBeenCalledOnce()
  })

  it('requires an explicit same-database site selection and inherits its settings without updating it', async () => {
    const { create, saveSite, updateSettings } = renderCreate()
    const picker = screen.getByRole('button', { name: '选择站点' })
    const name = screen.getByPlaceholderText<HTMLInputElement>('例如：工作台')

    expect(picker.textContent).toContain('请选择已有站点')
    expect(screen.queryByRole('button', { name: '登录方式与提交设置' })).toBeNull()
    expect(name.value).toBe('')
    expect(screen.getByRole('button', { name: '站点分组' }).textContent).toContain('未分组')
    fireEvent.click(screen.getByRole('button', { name: '新站点' }))
    fireEvent.click(screen.getByRole('button', { name: '已有站点' }))
    expect(picker.textContent).toContain('请选择已有站点')
    fireEvent.submit(name.closest('form')!)
    expect(screen.getByText('请选择站点')).toBeTruthy()
    expect(create).not.toHaveBeenCalled()
    expect(saveSite).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '选择站点' }))
    expect(screen.queryByRole('option', { name: /其他数据库的站点/ })).toBeNull()
    fireEvent.click(screen.getByRole('option', { name: /站点乙/ }))
    expect(name.value).toBe(secondSite.name)
    expect(name.readOnly).toBe(true)
    expect(screen.getByText(/沿用站点设置：已开启/)).toBeTruthy()
    expect(screen.queryByRole('checkbox', { name: '自动提交' })).toBeNull()
    fireEvent.submit(name.closest('form')!)

    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ siteId: secondSite.id })))
    expect(saveSite).not.toHaveBeenCalled()
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it('preselects the specified site and leaves its settings unchanged when the drawer is cancelled', () => {
    const { create, saveSite, updateSettings, onClose } = renderCreate({ initialSiteId: site.id })
    expect(screen.getByRole('button', { name: '选择站点' }).textContent).toContain(site.name)
    expect(screen.getByText(/沿用站点设置：已关闭/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '站点分组' }).textContent).toContain(site.group)
    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(create).not.toHaveBeenCalled()
    expect(saveSite).not.toHaveBeenCalled()
    expect(updateSettings).not.toHaveBeenCalled()
  })

  it.each([true, false])('shows the application default (%s) in Login method and saves an override only to the new site', async (defaultAutoSubmit) => {
    const { create, saveSite, updateSettings } = renderCreate({ defaultAutoSubmit })
    fireEvent.click(screen.getByRole('button', { name: '新站点' }))
    const toggle = screen.getByRole<HTMLInputElement>('checkbox', { name: '自动提交' })
    expect(toggle.checked).toBe(defaultAutoSubmit)
    expect(toggle.closest('.account-form__section--automation')).toBeTruthy()
    expect(screen.getByText(defaultAutoSubmit ? /按应用设置默认开启/ : /按应用设置默认关闭/)).toBeTruthy()
    fireEvent.click(toggle)
    const name = screen.getByPlaceholderText<HTMLInputElement>('例如：工作台')
    fireEvent.change(name, { target: { value: '新测试站点' } })
    fireEvent.submit(name.closest('form')!)

    await waitFor(() => expect(create).toHaveBeenCalledOnce())
    expect(saveSite).toHaveBeenCalledWith(expect.objectContaining({
      tabId: 'local',
      name: '新测试站点',
      autoSubmit: !defaultAutoSubmit
    }))
    expect(updateSettings).not.toHaveBeenCalled()
  })
})
