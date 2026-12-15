// @vitest-environment jsdom

import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AccountWithSite,
  AutologinApi,
  OtpCode,
  OtpConfig,
  ReusableIdentityView,
  Site
} from '../../src/shared/types'
import { AccountDrawer } from '../../src/renderer/src/components/AccountDrawer'
import { I18nProvider } from '../../src/renderer/src/i18n'

let container: HTMLDivElement
let root: Root
let previousApi: AutologinApi | undefined

const OTP_CONFIG: OtpConfig = {
  algorithm: 'SHA256',
  digits: 8,
  period: 60,
  type: 'totp'
}

const OTP_CODE: OtpCode = {
  code: '12345678',
  remaining: 20,
  period: 60,
  issuer: 'Google',
  label: 'tester@example.com',
  config: OTP_CONFIG
}

const SITE: Site = {
  id: 'site-1',
  tabId: 'local',
  name: '测试站点',
  startUrl: 'https://example.test/login',
  allowedOrigins: ['https://example.test'],
  autoSubmit: true,
  createdAt: '2026-11-16T00:00:00.000Z',
  updatedAt: '2026-11-16T00:00:00.000Z'
}

function identity(
  id: string,
  platformName: string,
  username: string
): ReusableIdentityView {
  return {
    id,
    tabId: 'local',
    platform: 'custom',
    platformName,
    username,
    enabled: true,
    createdAt: SITE.createdAt,
    updatedAt: SITE.updatedAt,
    referenceCount: 0,
    hasOtp: true
  }
}

function account(overrides: Partial<AccountWithSite>): AccountWithSite {
  return {
    id: 'account-1',
    tabId: 'local',
    siteId: SITE.id,
    label: SITE.name,
    username: 'tester',
    favorite: false,
    loginStrategy: 'auto',
    loginBrowser: 'standalone',
    recipes: [],
    hasOtp: true,
    otpIssuer: 'Google',
    createdAt: SITE.createdAt,
    updatedAt: SITE.updatedAt,
    site: SITE,
    ...overrides
  }
}

async function renderDrawer(value: AccountWithSite): Promise<void> {
  await act(async () => {
    root.render(
      React.createElement(
        I18nProvider,
        {
          language: 'zh-CN',
          children: React.createElement(AccountDrawer, {
            tabId: 'local',
            mode: 'edit',
            account: value,
            accounts: [value],
            sites: [SITE],
            groups: [],
            onClose: vi.fn(),
            onSaved: vi.fn(),
            onChanged: vi.fn(async () => undefined),
            loginState: null,
            recordingFinishRequest: 0,
            onRecordingFinishHandled: vi.fn(),
            notify: vi.fn()
          })
        }
      )
    )
    await Promise.resolve()
    await Promise.resolve()
  })
}

async function clickQr(): Promise<void> {
  const button = document.querySelector<HTMLButtonElement>('.otp-card__qr-action')
  if (!button) throw new Error('未找到手机导入二维码按钮')
  await act(async () => {
    fireEvent.click(button)
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  previousApi = window.autologin
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)

  const reveal = async (issuer: string) => ({
    secret: 'JBSWY3DPEHPK3PXP',
    issuer,
    config: OTP_CONFIG,
    expiresAt: Date.now() + 30_000
  })
  window.autologin = {
    accounts: {
      reveal: vi.fn(async () => ({ password: 'secret', expiresAt: Date.now() + 10_000 })),
      revealOtp: vi.fn(async () => reveal('Google')),
      getOtp: vi.fn(async () => OTP_CODE),
      previewOtp: vi.fn(async () => OTP_CODE)
    },
    identities: {
      list: vi.fn(async () => [
        identity('identity-a', 'Google', 'a@example.com'),
        identity('identity-b', 'GitHub', 'b@example.com')
      ]),
      revealOtp: vi.fn(async (id: string) => reveal(id === 'identity-b' ? 'GitHub' : 'Google')),
      getOtp: vi.fn(async () => OTP_CODE)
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
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  document
    .querySelectorAll('.modal-layer, .reuse-pop, .info-tip__bubble')
    .forEach((element) => element.remove())
  window.autologin = previousApi as AutologinApi
  vi.useRealTimers()
})

describe('AccountDrawer saved OTP QR source', () => {
  it('uses the newly selected unified account before the reference is saved', async () => {
    await renderDrawer(
      account({
        identityId: 'identity-a',
        otpInheritedFrom: 'identity-a',
        otpInheritedLabel: 'Google · a@example.com'
      })
    )

    const reuseTrigger = document.querySelector<HTMLButtonElement>('.reuse-trigger')
    if (!reuseTrigger) throw new Error('未找到复用统一账号入口')
    act(() => {
      fireEvent.click(reuseTrigger)
    })
    const change = document.querySelector<HTMLButtonElement>(
      '.reuse-pop button[aria-label="更换统一账号"]'
    )
    if (!change) throw new Error('未找到更换统一账号按钮')
    act(() => {
      fireEvent.click(change)
    })
    const nextIdentity = [...document.querySelectorAll<HTMLButtonElement>('.reuse-chip')].find(
      (button) => button.textContent?.includes('b@example.com')
    )
    if (!nextIdentity) throw new Error('未找到目标统一账号')
    act(() => {
      fireEvent.click(nextIdentity)
    })

    await clickQr()

    expect(window.autologin.identities.revealOtp).toHaveBeenCalledWith('identity-b')
    expect(window.autologin.accounts.revealOtp).not.toHaveBeenCalled()
    expect(document.body.textContent).toContain('GitHub')
  })

  it('keeps the account-owned OTP ahead of a linked unified account', async () => {
    await renderDrawer(
      account({
        identityId: 'identity-a',
        otpConfig: OTP_CONFIG
      })
    )

    await clickQr()

    expect(window.autologin.accounts.revealOtp).toHaveBeenCalledWith('account-1')
    expect(window.autologin.identities.revealOtp).not.toHaveBeenCalled()
  })
})
