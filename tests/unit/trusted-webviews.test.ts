import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  isTrustedSender,
  isWebviewChannelAllowed,
  isTrustedWebviewLabel,
  TRUSTED_WEBVIEW_LABELS
} from '../../src/shared/trusted-webviews'

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

interface CapabilitiesFile {
  windows?: string[]
}

describe('可信 webview 标签白名单', () => {
  it('与 Tauri capabilities 的窗口列表保持一致', () => {
    const capabilities = JSON.parse(
      readFileSync(join(repositoryRoot, 'src-tauri', 'capabilities', 'default.json'), 'utf8')
    ) as CapabilitiesFile

    expect(capabilities.windows).toBeDefined()
    expect(new Set(capabilities.windows)).toEqual(new Set(TRUSTED_WEBVIEW_LABELS))
  })

  it('只放行白名单内的标签', () => {
    expect(isTrustedWebviewLabel('main')).toBe(true)
    expect(isTrustedWebviewLabel('recording-hud')).toBe(true)
    expect(isTrustedWebviewLabel('login-status')).toBe(true)
    expect(isTrustedWebviewLabel('debug')).toBe(false)
    expect(isTrustedWebviewLabel('')).toBe(false)
  })
})

describe('isTrustedSender · IPC 来源校验', () => {
  it('小窗只能调用各自所需的通道', () => {
    expect(isWebviewChannelAllowed('login-status', 'vault:status', [])).toBe(false)
    expect(isWebviewChannelAllowed('login-status', 'accounts:delete', [])).toBe(false)
    expect(isWebviewChannelAllowed('recording-hud', 'accounts:reveal', [])).toBe(false)
    expect(isWebviewChannelAllowed('recording-hud', 'accounts:copy', ['id'])).toBe(true)
    expect(isWebviewChannelAllowed('recording-hud', 'settings:update', [{ hudEnabled: false }])).toBe(true)
    expect(isWebviewChannelAllowed('recording-hud', 'settings:update', [{ autoLockMinutes: 0 }])).toBe(false)
    expect(isWebviewChannelAllowed('main', 'vault:status', [])).toBe(true)
    expect(isWebviewChannelAllowed('', 'vault:status', [])).toBe(false)
  })
  it('放行主窗口、录屏浮窗与登录状态窗口', () => {
    expect(
      isTrustedSender({ senderLabel: 'main', senderId: 1, expectedSenderId: 1 })
    ).toBe(true)
    expect(
      isTrustedSender({ senderLabel: 'recording-hud', senderId: 1, expectedSenderId: 1 })
    ).toBe(true)
    expect(
      isTrustedSender({ senderLabel: 'login-status', senderId: 1, expectedSenderId: 1 })
    ).toBe(true)
  })

  it('拒绝未在 capabilities 中声明的 webview', () => {
    expect(
      isTrustedSender({ senderLabel: 'debug', senderId: 1, expectedSenderId: 1 })
    ).toBe(false)
    expect(
      isTrustedSender({ senderLabel: 'debug', senderId: null, expectedSenderId: null })
    ).toBe(false)
  })

  it('主窗口 webContents 存在时校验 sender id', () => {
    expect(
      isTrustedSender({ senderLabel: 'main', senderId: 2, expectedSenderId: 1 })
    ).toBe(false)
    expect(
      isTrustedSender({ senderLabel: 'main', senderId: null, expectedSenderId: 1 })
    ).toBe(false)
  })

  it('主窗口 webContents 不存在时只校验标签', () => {
    expect(
      isTrustedSender({ senderLabel: 'main', senderId: null, expectedSenderId: null })
    ).toBe(true)
  })

  it('迁移期缺失 senderLabel 时按 main 处理', () => {
    expect(isTrustedSender({ senderId: 1, expectedSenderId: 1 })).toBe(true)
    expect(isTrustedSender({ senderId: 2, expectedSenderId: 1 })).toBe(false)
  })
})
