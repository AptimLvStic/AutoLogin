import type { AppSettings, ProxySettings, ThemeColors } from './types'
import {
  DEFAULT_TRASH_RETENTION_DAYS,
  INTERFACE_SCALE_MAX,
  INTERFACE_SCALE_MIN
} from './types'
import { DEFAULT_VAULT_CRYPTO } from './vault-crypto'

export const INTERFACE_SCALE_DISPLAY_OFFSET = 10
export const INTERFACE_SCALE_DISPLAY_MIN =
  INTERFACE_SCALE_MIN - INTERFACE_SCALE_DISPLAY_OFFSET
export const INTERFACE_SCALE_DISPLAY_MAX =
  INTERFACE_SCALE_MAX - INTERFACE_SCALE_DISPLAY_OFFSET
export const INTERFACE_SCALE_VISUAL_OFFSET = 10
export const INTERFACE_SCALE_ZOOM_MIN =
  (INTERFACE_SCALE_DISPLAY_MIN - INTERFACE_SCALE_VISUAL_OFFSET) / 100
export const INTERFACE_SCALE_ZOOM_MAX =
  (INTERFACE_SCALE_DISPLAY_MAX - INTERFACE_SCALE_VISUAL_OFFSET) / 100

export const LIGHT_THEME_COLORS: ThemeColors = {
  background: '#FFFFFF',
  surface: '#F7F8FA',
  text: '#1F2328',
  accent: '#4A55E0'
}

export const DARK_THEME_COLORS: ThemeColors = {
  background: '#151619',
  surface: '#1E2025',
  text: '#F1F2F4',
  accent: '#8D98FF'
}

export const DEFAULT_PROXY_SETTINGS: ProxySettings = {
  mode: 'custom',
  enabled: true,
  protocol: 'http',
  host: '',
  port: 8080,
  bypassList: 'localhost, 127.0.0.1, ::1',
  testUrl: 'https://www.google.com/'
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  autoLockMinutes: 10,
  trashRetentionDays: DEFAULT_TRASH_RETENTION_DAYS,
  colorMode: 'light',
  language: 'zh-CN',
  interfaceScale: 110,
  fontSizeScale: 100,
  loginFailureThreshold: 3,
  accountCopyShortcutEnabled: false,
  accountCopyShortcut: 'Ctrl+C',
  accountUsernameCopyShortcut: 'Ctrl+B',
  accountUrlCopyShortcut: 'Ctrl+U',
  hudUsernameShortcut: 'Ctrl+Shift+U',
  hudPasswordShortcut: 'Ctrl+Shift+P',
  hudOtpShortcut: 'Ctrl+Shift+O',
  hudFinishShortcut: 'Ctrl+Shift+Enter',
  proxy: DEFAULT_PROXY_SETTINGS,
  recordingDraftDirectory: '',
  defaultLoginBrowser: 'builtin',
  browserExecutablePath: '',
  pureBrowserMode: true,
  trustedCertificateSpki: [],
  restoreLastDatabase: true,
  keepClosedDatabases: true,
  browserUrlMatching: true,
  hudEnabled: true,
  hudLogo: '',
  captchaOcrEnabled: true,
  showAccountOtp: false,
  autoAcceptAgreements: true,
  defaultAutoSubmit: true,
  databaseCrypto: DEFAULT_VAULT_CRYPTO,
  defaultDatabaseHello: true,
  groupOrder: [],
  groupOrders: {},
  recentDatabases: []
}

export function interfaceScaleActualToDisplay(actualScale: number): number {
  return (
    Math.min(INTERFACE_SCALE_MAX, Math.max(INTERFACE_SCALE_MIN, actualScale)) -
    INTERFACE_SCALE_DISPLAY_OFFSET
  )
}

export function interfaceScaleDisplayToActual(displayScale: number): number {
  return (
    Math.min(
      INTERFACE_SCALE_DISPLAY_MAX,
      Math.max(INTERFACE_SCALE_DISPLAY_MIN, displayScale)
    ) + INTERFACE_SCALE_DISPLAY_OFFSET
  )
}

export function interfaceScaleToZoom(actualScale: number): number {
  const displayScale = interfaceScaleActualToDisplay(actualScale)
  return Math.min(
    INTERFACE_SCALE_ZOOM_MAX,
    Math.max(
      INTERFACE_SCALE_ZOOM_MIN,
      (displayScale - INTERFACE_SCALE_VISUAL_OFFSET) / 100
    )
  )
}

export function resolveThemeColors(colorMode: 'light' | 'dark'): ThemeColors {
  return colorMode === 'dark' ? DARK_THEME_COLORS : LIGHT_THEME_COLORS
}
