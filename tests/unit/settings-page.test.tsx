// @vitest-environment jsdom

import React, { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'
import type { AppSettings } from '../../src/shared/types'
import { I18nProvider } from '../../src/renderer/src/i18n'
import { SettingsPage, type SettingsModule } from '../../src/renderer/src/components/SettingsPage'
import { TooltipLayer } from '../../src/renderer/src/components/TooltipLayer'

const save = vi.fn(async () => {})
const noop = async (): Promise<void> => {}
const notify = vi.fn()
const openLogsDirectory = vi.fn(async () => {})

function Settings({
  settings = DEFAULT_APP_SETTINGS
}: {
  settings?: AppSettings
}): React.JSX.Element {
  const [module, setModule] = useState<SettingsModule>('general')
  return (
    <I18nProvider language="zh-CN">
      <TooltipLayer />
      <SettingsPage
        module={module}
        onModuleChange={setModule}
        settings={settings}
        appVersion="1.0.0"
        updateState={null}
        activeTabId="example"
        activeTabName="Example"
        onSettingsChange={save}
        onRefresh={noop}
        onDownloadUpdate={noop}
        onCancelUpdate={noop}
        onInstallUpdate={noop}
        onVaultStatusChange={noop}
        onDatabasesChanged={noop}
        onUnlockDatabase={noop}
        notify={notify}
      />
    </I18nProvider>
  )
}

beforeEach(async () => {
  vi.stubGlobal('autologin', {
    app: {
      getDefaultBrowser: async () => ({ name: 'Example' }),
      getAbout: async () => ({ version: '1.0.0' }),
      getDataLocation: async () => ({ directory: 'data', isDefault: true }),
      getBackupLocation: async () => ({ directory: 'backups', isDefault: true }),
      openLogsDirectory
    },
    data: { listBackups: async () => [], databaseLibrary: async () => ({ entries: [] }) },
    identities: { list: async () => [] },
    vault: { status: async () => ({ helloGates: [] }) }
  })
  await act(async () => { render(<Settings />) })
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

describe('设置分类', () => {
  it('自动锁定可选择从不并保存', async () => {
    fireEvent.click(screen.getByRole('tab', { name: '安全' }))
    const group = screen.getByRole('group', { name: '自动锁定' })
    await act(async () => { fireEvent.click(within(group).getByRole('button', { name: '从不' })) })
    expect(save).toHaveBeenCalledWith({ autoLockMinutes: 0 })
  })
  it('安全设置中的 Windows Hello 默认开关只保存新数据库默认值', async () => {
    fireEvent.click(screen.getByRole('tab', { name: '安全' }))
    const group = screen.getByRole('group', { name: '新数据库默认使用 Windows Hello' })
    expect(within(group).getByRole('button', { name: '开启' }).getAttribute('aria-pressed')).toBe('true')
    await act(async () => { fireEvent.click(within(group).getByRole('button', { name: '关闭' })) })
    expect(save).toHaveBeenCalledWith({ defaultDatabaseHello: false })
  })
  it('常规集中展示外观、快捷键和悬浮球，全局恢复默认仅保留一个入口', async () => {
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
      '常规', '浏览器与登录', '安全', '统一账号', '数据库', '数据与备份', '关于与更新'
    ])
    const general = within(screen.getByRole('tabpanel', { name: '常规' }))
    expect(general.getByRole('group', { name: '主题' })).toBeTruthy()
    expect(general.getByRole('checkbox', { name: '启用内部快捷键' })).toBeTruthy()
    const badge = general.getByRole('checkbox', { name: '显示悬浮球' })
    expect(screen.getAllByRole('button', { name: '恢复默认设置' })).toHaveLength(1)
    expect(general.queryByRole('button', { name: '恢复默认设置' })).toBeNull()
    await act(async () => { fireEvent.click(badge) })
    expect(save).toHaveBeenCalledWith({ hudEnabled: !DEFAULT_APP_SETTINGS.hudEnabled })
  })

  it('可从设置直接打开软件数据目录下的日志文件夹', async () => {
    fireEvent.click(screen.getByRole('tab', { name: '数据与备份' }))
    const open = await screen.findByRole('button', { name: '打开日志目录' })
    await act(async () => { fireEvent.click(open) })

    expect(openLogsDirectory).toHaveBeenCalledOnce()
  })

  it('在最终确认前显示备份范围、覆盖和回退信息，取消不执行恢复', async () => {
    const restoreBackup = vi.fn()
    Object.assign(window.autologin.data, {
      listBackups: async () => [{
        id: 'fixture-backup', fileName: 'fixture-backup.json',
        createdAt: '2026-12-23T00:00:00.000Z', size: 100
      }],
      restoreBackup
    })
    fireEvent.click(screen.getByRole('tab', { name: '数据与备份' }))
    fireEvent.click(await screen.findByRole('button', { name: '一键恢复' }))
    const dialog = within(screen.getByRole('dialog', { name: '恢复这份备份？' }))
    expect(dialog.getByText('fixture-backup.json', { exact: false })).toBeTruthy()
    expect(dialog.getByText(/覆盖当前保险库中的账号数据库、书签和应用设置/)).toBeTruthy()
    expect(dialog.getByText(/vault\.json\.pre-restore-/)).toBeTruthy()
    expect(restoreBackup).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole('button', { name: '取消' }))
    expect(restoreBackup).not.toHaveBeenCalled()
  })

  it('统一账号加载时不显示空态，动态码按需读取，查看和取消不写入', async () => {
    const fixture = {
      id: 'fixture-identity', platform: 'custom', platformName: 'Synthetic',
      username: 'fixture-user', siteUrl: 'https://example.test/login', enabled: true,
      hasOtp: true, referenceCount: 0,
      createdAt: '2026-12-22T00:00:00.000Z', updatedAt: '2026-12-22T00:00:00.000Z'
    }
    let finishLoad = (_rows: typeof fixture[]): void => {}
    const getOtp = vi.fn(async () => ({ code: '123456', remaining: 28, period: 30 }))
    const update = vi.fn()
    Object.assign(window.autologin.identities, {
      list: () => new Promise<typeof fixture[]>((resolve) => { finishLoad = resolve }),
      getOtp,
      update
    })
    fireEvent.click(screen.getByRole('tab', { name: '统一账号' }))
    expect(screen.getByRole('status').textContent).toContain('加载中')
    expect(screen.queryByText('123 456')).toBeNull()
    await act(async () => finishLoad([fixture]))
    expect(getOtp).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '显示动态码' }))
    expect(await screen.findByText('123 456')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '隐藏动态码' }))
    expect(screen.queryByText('123 456')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '编辑 Synthetic · fixture-user' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '保存' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '编辑 Synthetic · fixture-user' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }))
    expect(update).not.toHaveBeenCalled()
  })

  it('自定义悬浮球图标铺满预览区域，默认软件 logo 保持原样', async () => {
    const preview = (): HTMLImageElement | null =>
      document.querySelector('.hud-logo-picker__preview img')
    expect(preview()?.classList.contains('is-custom')).toBe(false)

    cleanup()
    await act(async () =>
      render(
        <Settings
          settings={{
            ...DEFAULT_APP_SETTINGS,
            hudLogo: 'data:image/png;base64,AAAA'
          }}
        />
      )
    )
    expect(preview()?.classList.contains('is-custom')).toBe(true)
  })

  it('搜索跨分类定位到实际设置项，空搜索回车不跳转', async () => {
    vi.useFakeTimers()
    const scroll = vi.fn()
    const previous = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = scroll
    try {
      const input = screen.getByRole('combobox', { name: '搜索设置' })
      for (const [term, section, target] of [
        ['自动锁定', '安全', '自动锁定'],
        ['验证码', '浏览器与登录', '自动提交'],
        ['代理测试', '浏览器与登录', '测试地址'],
        ['悬浮球图标', '常规', '悬浮球图标'],
        ['复制账号', '常规', '复制账号'],
        ['复制密码', '常规', '复制密码'],
        ['复制 URL', '常规', '复制 URL'],
        ['登录失败阈值', '安全', '自动登录失败阈值'],
        ['统一账号', '统一账号', '统一账号'],
        ['关闭标签', '数据库', '关闭标签后仍保留在列表中'],
        ['错误日志', '数据与备份', '数据与日志'],
        ['检查更新', '关于与更新', '检查更新']
      ]) {
        fireEvent.change(input, { target: { value: term } })
        expect(screen.getAllByRole('option')[0].textContent).toContain(section)
        await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
        act(() => { vi.advanceTimersByTime(100) })
        const panel = screen.getByRole('tabpanel', { name: section })
        expect(panel.querySelector('.settings-search-target')?.textContent).toContain(target)
      }
      fireEvent.keyDown(input, { key: 'Enter' })
      expect(screen.getByRole('tabpanel', { name: '关于与更新' })).toBeTruthy()
      expect(notify).not.toHaveBeenCalled()
    } finally {
      HTMLElement.prototype.scrollIntoView = previous
    }
  })

  it('关于页直接提供更新操作，搜索会展开相关说明', async () => {
    vi.useFakeTimers()
    const previous = HTMLElement.prototype.scrollIntoView
    HTMLElement.prototype.scrollIntoView = vi.fn()
    try {
      await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '关于与更新' })) })
      const panel = screen.getByRole('tabpanel', { name: '关于与更新' })
      expect(within(panel).getByRole('button', { name: '检查更新' })).toBeTruthy()
      expect(within(panel).getByRole('button', { name: '打开完整隐私说明' })).toBeTruthy()
      expect([...panel.querySelectorAll('details')].every((item) => !item.open)).toBe(true)
      const input = screen.getByRole('combobox', { name: '搜索设置' })
      for (const term of ['功能介绍', '隐私说明']) {
        fireEvent.change(input, { target: { value: term } })
        await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
        act(() => { vi.advanceTimersByTime(100) })
        const target = panel.querySelector('.settings-search-target')
        expect(target).toBeInstanceOf(HTMLDetailsElement)
        expect((target as HTMLDetailsElement).open).toBe(true)
      }
      expect(save).not.toHaveBeenCalled()
    } finally {
      HTMLElement.prototype.scrollIntoView = previous
    }
  })

  it('恢复文字大小会取消尚未保存的滑动值，避免稍后覆盖默认值', async () => {
    vi.useFakeTimers()
    const reset = screen.getByRole('button', { name: '恢复默认文字大小' }) as HTMLButtonElement
    expect(reset.disabled).toBe(true)
    fireEvent.change(screen.getByRole('slider', { name: '文字大小' }), { target: { value: '120' } })
    expect(reset.disabled).toBe(false)
    await act(async () => { fireEvent.click(reset) })
    await act(async () => { vi.advanceTimersByTime(300) })
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith({ fontSizeScale: DEFAULT_APP_SETTINGS.fontSizeScale })
    expect(reset.disabled).toBe(true)
  })

  it('说明默认收起，禁用控件的说明也能独立查看，关闭或切换分类后不残留', () => {
    const trigger = screen.getByRole('button', { name: '查看复制密码说明' })
    expect(screen.queryByText(/系统剪贴板/)).toBeNull()
    fireEvent.click(trigger)
    const tip = screen.getByRole('tooltip')
    expect(tip.textContent).toContain('系统剪贴板')
    expect(trigger.getAttribute('aria-describedby')).toBe(tip.id)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
    fireEvent.click(trigger)
    fireEvent.click(screen.getByRole('tab', { name: '安全' }))
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(screen.getByText('新数据库加密')).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
  })

  it('快捷键默认值正确，并阻止三种复制操作使用重复组合键', async () => {
    cleanup()
    await act(async () =>
      render(
        <Settings
          settings={{ ...DEFAULT_APP_SETTINGS, accountCopyShortcutEnabled: true }}
        />
      )
    )
    expect(
      (screen.getByRole('textbox', { name: '复制密码快捷键' }) as HTMLInputElement)
        .value
    ).toBe('Ctrl + C')
    expect(
      (screen.getByRole('textbox', { name: '复制账号快捷键' }) as HTMLInputElement)
        .value
    ).toBe('Ctrl + B')
    expect(
      (screen.getByRole('textbox', { name: '复制 URL 快捷键' }) as HTMLInputElement)
        .value
    ).toBe('Ctrl + U')

    const accountShortcut = screen.getByRole('textbox', {
      name: '复制账号快捷键'
    })
    fireEvent.keyDown(accountShortcut, { key: 'c', ctrlKey: true })
    expect(notify).toHaveBeenCalledWith(
      'error',
      '这个组合键已用于其他复制操作'
    )
    expect(save).not.toHaveBeenCalled()

    fireEvent.keyDown(accountShortcut, { key: 'b', ctrlKey: true, shiftKey: true })
    await act(async () => {})
    expect(save).toHaveBeenCalledWith({
      accountUsernameCopyShortcut: 'Ctrl+Shift+B'
    })
  })

  it('失败阈值可选 0 到 10，选择后会立即保存', async () => {
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: '安全' }))
    })
    const field = screen.getByRole('button', {
      name: '自动登录失败阈值'
    })
    expect(field.textContent).toContain('3 次')
    await act(async () => { fireEvent.click(field) })
    expect(screen.getAllByRole('option')).toHaveLength(11)
    await act(async () => {
      fireEvent.click(screen.getByRole('option', { name: '0 次' }))
    })
    expect(save).toHaveBeenCalledWith({ loginFailureThreshold: 0 })
  })

  it('方向键切换分类，恢复默认按钮与说明图标使用同一套主题气泡', () => {
    vi.useFakeTimers()
    const general = screen.getByRole('tab', { name: '常规' })
    fireEvent.keyDown(general, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: '浏览器与登录' }))
    const reset = screen.getByRole('button', { name: '恢复默认设置' })
    fireEvent.pointerOver(reset)
    act(() => { vi.advanceTimersByTime(350) })
    const tip = screen.getByRole('tooltip')
    expect(tip.classList.contains('info-tip__bubble--setting')).toBe(true)
    expect(tip.textContent).toContain('分组排序')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('tooltip')).toBeNull()
    expect(save).not.toHaveBeenCalled()
  })
})
