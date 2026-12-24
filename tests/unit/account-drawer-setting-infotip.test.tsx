// @vitest-environment jsdom

import React from 'react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type {
  AccountWithSite,
  AutologinApi,
  LoginViewState,
  Site
} from '../../src/shared/types'
import { AccountDrawer } from '../../src/renderer/src/components/AccountDrawer'
import { I18nProvider } from '../../src/renderer/src/i18n'

let container: HTMLDivElement
let root: Root
let previousApi: AutologinApi | undefined

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  previousApi = window.autologin
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document.querySelectorAll('.modal-layer, .info-tip__bubble').forEach((element) => element.remove())
  window.autologin = previousApi as AutologinApi
  vi.useRealTimers()
})

interface DrawerFixture {
  site: Site
  account: AccountWithSite
  loginState: LoginViewState
}

function createDrawerFixture(): DrawerFixture {
  const site: Site = {
    id: 'site-1',
    tabId: 'local',
    name: '测试站点',
    startUrl: 'https://example.test/login',
    allowedOrigins: ['https://example.test'],
    autoSubmit: true,
    createdAt: '2026-11-16T00:00:00.000Z',
    updatedAt: '2026-11-16T00:00:00.000Z'
  }
  const account: AccountWithSite = {
    id: 'account-1',
    tabId: 'local',
    siteId: site.id,
    label: site.name,
    username: 'tester',
    favorite: false,
    loginStrategy: 'auto',
    loginBrowser: 'standalone',
    recipes: [],
    createdAt: site.createdAt,
    updatedAt: site.updatedAt,
    site
  }
  const loginState: LoginViewState = {
    active: true,
    accountId: account.id,
    mode: 'record',
    status: 'authenticated',
    message: '登录成功',
    currentUrl: site.startUrl,
    currentOrigin: 'https://example.test',
    pageTitle: site.name,
    isLoading: false,
    originTrusted: true,
    recording: true,
    recipeExists: false,
    recordingStepCount: 1,
    recordingSteps: [
      {
        id: 'step-1',
        type: 'fillUsername',
        selectorLabel: '#username'
      }
    ],
    recordingPaused: false,
    recordingStartedAt: site.createdAt,
    browserName: 'Google Chrome'
  }
  return { site, account, loginState }
}

function installAutologinMock(): void {
  window.autologin = {
    accounts: {
      reveal: vi.fn(async () => ({ password: 'secret', expiresAt: Date.now() + 10_000 }))
    },
    login: {
      finishRecording: vi.fn(async () => ({ saved: true })),
      recordingSaveStatus: vi.fn(async () => 'idle'),
      cancelRecording: vi.fn(async () => undefined)
    },
    app: {
      reportUiFailure: vi.fn(async () => undefined)
    }
  } as unknown as AutologinApi
}

function renderDrawer(): { onClose: Mock } {
  installAutologinMock()
  const onClose = vi.fn()
  const { site, account, loginState } = createDrawerFixture()
  act(() => {
    root.render(
      React.createElement(
        I18nProvider,
        {
          language: 'zh-CN',
          children: React.createElement(AccountDrawer, {
            tabId: 'local',
            mode: 'edit',
            account,
            sites: [site],
            groups: [],
            onClose,
            onSaved: vi.fn(),
            onChanged: vi.fn(async () => undefined),
            loginState,
            recordingFinishRequest: 0,
            onRecordingFinishHandled: vi.fn(),
            notify: vi.fn()
          })
        }
      )
    )
  })
  return { onClose }
}

function settingCells(): HTMLElement[] {
  return [...document.querySelectorAll<HTMLElement>('.drawer-setting-cell')]
}

describe('AccountDrawer 登录方式设置项 InfoTip', () => {
  it('四个设置项 label 内各有一个「查看说明」按钮，且单元格不再带 data-hint', () => {
    renderDrawer()
    const cells = settingCells()
    expect(cells).toHaveLength(4)

    for (const cell of cells) {
      expect(cell.hasAttribute('data-hint')).toBe(false)
      const label = cell.querySelector<HTMLElement>('.drawer-setting-cell__label')
      expect(label).not.toBeNull()
      const trigger = label?.querySelector<HTMLButtonElement>('.info-tip__trigger')
      expect(trigger).not.toBeNull()
      expect(trigger?.getAttribute('aria-label')).toBe('查看说明')
      expect(trigger?.getAttribute('aria-expanded')).toBe('false')
    }

    expect(document.querySelectorAll('.drawer-setting-cell .info-tip__trigger')).toHaveLength(4)
    expect(document.querySelectorAll('[data-hint]')).toHaveLength(0)
  })

  it('点击标签右侧按钮打开解释气泡，Escape 只关闭气泡并把焦点还给按钮', () => {
    const { onClose } = renderDrawer()
    const trigger = settingCells()[0]?.querySelector<HTMLButtonElement>('.info-tip__trigger')
    if (!trigger) throw new Error('未找到「识别方式」的说明按钮')

    act(() => {
      fireEvent.click(trigger)
    })
    // 真实浏览器里点击按钮本身会聚焦；jsdom 的 fireEvent.click 不会，这里手动补齐。
    act(() => {
      trigger.focus()
    })

    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    const bubble = document.querySelector<HTMLElement>('.info-tip__bubble[role="tooltip"]')
    expect(bubble).not.toBeNull()
    expect(bubble?.textContent).toBe('仅适用于这个账号。自动识别会运行已启用的录制流程，或在没有录制流程时识别表单。手动配置会使用你设置的步骤或定位器。')

    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' })
    })

    // 气泡打开时 Esc 只关气泡：抽屉的 focus trap 先看到 .info-tip__bubble 并让行，
    // InfoTip 自己的监听再关闭气泡并把焦点还给按钮，不触发放弃确认/关闭抽屉。
    expect(document.querySelector('.info-tip__bubble')).toBeNull()
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(trigger)
    expect(onClose).not.toHaveBeenCalled()
  })
})

describe('AccountDrawer 新建账号的初始分组', () => {
  function renderCreate(initialGroup?: string): void {
    installAutologinMock()
    const { site } = createDrawerFixture()
    act(() => {
      root.render(
        <I18nProvider language="zh-CN">
          <AccountDrawer
            tabId="local"
            mode="create"
            initialGroup={initialGroup}
            sites={[{ ...site, group: '其他分组' }]}
            groups={[]}
            onClose={vi.fn()}
            onSaved={vi.fn()}
            onChanged={vi.fn(async () => undefined)}
            loginState={null}
            recordingFinishRequest={0}
            onRecordingFinishHandled={vi.fn()}
            notify={vi.fn()}
          />
        </I18nProvider>
      )
    })
  }

  it.each(['工作 / 大兴', ''])('选中分组时预选 %s 并默认新建站点', (group) => {
    renderCreate(group)
    expect(document.querySelector('[aria-label="站点分组"]')?.textContent)
      .toContain(group || '未分组')
    const newSite = [...document.querySelectorAll('button')].find((button) => button.textContent === '新站点')
    expect(newSite?.classList.contains('is-active')).toBe(true)
  })

  it('没有选中分组时等待选择已有站点', () => {
    renderCreate()
    expect(document.querySelector('[aria-label="站点分组"]')?.textContent).toContain('未分组')
    expect(document.querySelector('[aria-label="选择站点"]')?.textContent).toContain('请选择已有站点')
    const existing = [...document.querySelectorAll('button')].find((button) => button.textContent === '已有站点')
    expect(existing?.classList.contains('is-active')).toBe(true)
  })
})
