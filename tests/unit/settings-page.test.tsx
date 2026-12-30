// @vitest-environment jsdom

import React, { useState } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS } from '../../src/shared/theme'
import type { AppLanguage, AppSettings } from '../../src/shared/types'
import { I18nProvider } from '../../src/renderer/src/i18n'
import { SettingsPage, type SettingsModule } from '../../src/renderer/src/components/SettingsPage'
import { TooltipLayer } from '../../src/renderer/src/components/TooltipLayer'

const save = vi.fn(async () => {})
const noop = async (): Promise<void> => {}
const notify = vi.fn()
const openLogsDirectory = vi.fn(async () => {})
const getSmsState = vi.fn()
const pairSms = vi.fn()

function Settings({
  settings = DEFAULT_APP_SETTINGS,
  language = 'zh-CN'
}: {
  settings?: AppSettings
  language?: AppLanguage
}): React.JSX.Element {
  const [module, setModule] = useState<SettingsModule>('general')
  return (
    <I18nProvider language={language}>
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
  getSmsState.mockResolvedValue({ enabled: false, listening: false, port: null, entries: [] })
  pairSms.mockResolvedValue('synthetic-key-for-ui-test')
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
    smsRelay: {
      state: getSmsState,
      pair: pairSms,
      onChanged: () => () => undefined
    },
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
  it('opens only the Funnel guide and copies the exact start command', async () => {
    const writeText = vi.fn(async () => undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '短信验证码' })) })
    const guide = screen.getByText('配置指引').closest('details')!
    expect(guide.open).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: '打开指引' }))
    expect(guide.open).toBe(true)
    expect(screen.queryByRole('group', { name: '网络配置' })).toBeNull()
    const snippet = screen.getByText('启动 Funnel', { exact: true }).closest('.sms-guide__snippet') as HTMLElement
    const setup = snippet.closest('details')!
    expect(setup.open).toBe(false)
    expect(screen.getByRole('heading', { name: '1. 复用已有 HTTPS 地址' })).toBeTruthy()
    fireEvent.click(within(setup).getByText('还没有地址？查看电脑配置'))
    expect(setup.open).toBe(true)
    await act(async () => { fireEvent.click(within(snippet).getByRole('button', { name: '复制' })) })
    expect(writeText).toHaveBeenCalledWith('tailscale funnel --bg --set-path=/sms-code http://127.0.0.1:47653/sms-code')
    expect(within(snippet).getByRole('status').textContent).toBe('已复制')
    expect(pairSms).not.toHaveBeenCalled()
  })

  it.each([
    ['zh-CN', '短信验证码', '打开指引', '复用已有 HTTPS 地址', '验证收件', '排查失败与电脑本机测试'],
    ['en', 'SMS codes', 'Open guide', 'Reuse your HTTPS URL', 'Verify delivery', 'Troubleshooting and local PC test'],
    ['zh-TW', '簡訊驗證碼', '開啟指南', '沿用既有 HTTPS 位址', '驗證收件', '排查失敗與電腦本機測試']
  ] as const)('shows the Funnel and two-check guide in %s', async (language, tab, open, heading, verify, troubleshoot) => {
    cleanup()
    await act(async () => { render(<Settings language={language} />) })
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: tab })) })
    fireEvent.click(screen.getByRole('button', { name: open }))
    expect(screen.getByRole('heading', { name: `1. ${heading}` })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: verify }))
    const verification = screen.getByRole('heading', { level: 3, name: /^3\./ }).closest('li')!
    expect(verification.textContent).toContain('012345')
    expect(verification.textContent).toContain('076543')
    const summary = within(verification).getByText(troubleshoot)
    const troubleshooting = summary.closest('details')!
    expect(troubleshooting.open).toBe(false)
    fireEvent.click(summary)
    expect(troubleshooting.open).toBe(true)
    expect(within(troubleshooting).getByText('tailscale funnel --bg --set-path=/sms-code off')).toBeTruthy()
    fireEvent.click(summary)
    expect(troubleshooting.open).toBe(false)
  })

  it('copies a recovered key without rotating it and shows a visible warning before rotation', async () => {
    const api = window.autologin.smsRelay
    const readPairingKey = vi.fn(async () => 'synthetic-restored-key')
    const writeSecret = vi.fn(async () => undefined)
    Object.assign(api, { readPairingKey })
    Object.assign(window.autologin, { clipboard: { writeSecret } })
    getSmsState.mockResolvedValue({ enabled: true, keyRecoverable: true, listening: true, port: 47653, entries: [] })
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '短信验证码' })) })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '复制配对密钥' })) })
    expect(writeSecret).toHaveBeenCalledWith('synthetic-restored-key')
    expect(pairSms).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: '更换密钥', exact: true }))
    expect(screen.getByText(/旧密钥立即失效/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '确认更换密钥' }).classList.contains('button--danger')).toBe(true)
  })

  it('keeps pairing intact on unseal failure and shows how many other codes are available', async () => {
    const receivedAt = Date.now()
    const entries = ['first', 'last'].map((id) => ({ id, source: '示例系统', receivedAt, expiresAt: receivedAt + 120_000 }))
    getSmsState.mockResolvedValue({ enabled: true, listening: true, keyRecoverable: true, port: 47653, entries })
    Object.assign(window.autologin.smsRelay, { readPairingKey: vi.fn(async () => { throw new Error('synthetic failure') }) })
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '短信验证码' })) })
    expect(screen.getByText(/另有 1 条有效验证码/)).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '显示', exact: true })) })
    expect(screen.getByText(/无法解封密钥/)).toBeTruthy()
    expect(screen.getByRole('button', { name: '更换密钥', exact: true })).toBeTruthy()
    expect(pairSms).not.toHaveBeenCalled()
  })

  it('shows only the selected phone guide and distinguishes listener status from phone delivery', async () => {
    getSmsState.mockResolvedValue({ enabled: true, listening: true, port: 47653, entries: [] })
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '短信验证码' })) })
    expect(screen.getByText('仅本机监听就绪')).toBeTruthy()
    expect(screen.getByText('暂无有效收件，请用手机发送测试码')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '打开指引' }))
    expect(screen.queryByRole('group', { name: '手机系统' })).toBeNull()
    const phoneStep = screen.getByRole('button', { name: '配置手机' })
    fireEvent.click(phoneStep)
    expect(phoneStep.getAttribute('aria-current')).toBe('step')
    expect(screen.queryByRole('group', { name: '网络配置' })).toBeNull()
    const platform = screen.getByRole('group', { name: '手机系统' })
    expect(screen.getByText('iPhone · 快捷指令')).toBeTruthy()
    fireEvent.click(within(platform).getByRole('button', { name: 'Android' }))
    expect(screen.getByText('Android · Tasker')).toBeTruthy()
    expect(screen.queryByText('iPhone · 快捷指令')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '验证收件' }))
    expect(screen.getByRole('heading', { name: '3. 用手机验证收件' })).toBeTruthy()
    expect(screen.getByText(/用 Perform Task 调用步骤 2 的发送任务/)).toBeTruthy()
    expect(screen.queryByRole('group', { name: '手机系统' })).toBeNull()
  })

  it('allows a failed status check to recover without replacing the pairing key', async () => {
    getSmsState.mockRejectedValueOnce(new Error('synthetic status failure'))
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '短信验证码' })) })
    expect(screen.getByText('无法读取状态')).toBeTruthy()
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重新检查' })) })
    expect(screen.getByText('已关闭')).toBeTruthy()
    expect(pairSms).not.toHaveBeenCalled()
  })

  it('生成配对密钥后默认遮挡，可手动显示和隐藏', async () => {
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '短信验证码' })) })
    getSmsState.mockResolvedValue({ enabled: true, listening: true, port: 47653, entries: [] })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '开启并生成密钥' })) })
    const key = screen.getByLabelText<HTMLInputElement>('配对密钥')
    expect(key.type).toBe('password')
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: '显示', exact: true })) })
    expect(key.type).toBe('text')
    fireEvent.click(screen.getByRole('button', { name: '隐藏', exact: true }))
    expect(key.type).toBe('password')
  })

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
      '常规', '浏览器与登录', '短信验证码', '安全', '统一账号', '数据库', '数据与备份', '关于与更新'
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
        ['配对密钥', '短信验证码', '开启并生成密钥'],
        ['配置指引', '短信验证码', 'tailscale funnel status'],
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
        expect(document.activeElement).toBe(panel.querySelector('.settings-search-target'))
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

  it('输入法确认不跳转，目标缺失时提供反馈', async () => {
    vi.useFakeTimers()
    const input = screen.getByRole('combobox', { name: '搜索设置' })
    fireEvent.change(input, { target: { value: '自动锁定' } })
    fireEvent.compositionStart(input)
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true })
    expect(screen.getByRole('option', { name: /自动锁定/ })).toBeTruthy()
    expect(screen.queryByRole('tabpanel', { name: '安全' })).toBeNull()
    fireEvent.compositionEnd(input)
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }) })
    const panel = screen.getByRole('tabpanel', { name: '安全' })
    const target = panel.querySelector('[data-settings-target="auto-lock"]')!
    target.removeAttribute('data-settings-target')
    try {
      act(() => { vi.advanceTimersByTime(1000) })
      expect(screen.getByText('已打开分类，但未找到该设置项。')).toBeTruthy()
    } finally {
      target.setAttribute('data-settings-target', 'auto-lock')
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
