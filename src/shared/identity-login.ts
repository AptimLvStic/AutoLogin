import type { IdentityPlatform, ReusableIdentity } from './types'
import { isHttpUrl } from './url'

/** 各平台默认登录入口；验证统一账号时从这里开始。 */
export const PLATFORM_LOGIN_URLS: Record<Exclude<IdentityPlatform, 'custom'>, string> = {
  google: 'https://accounts.google.com/signin',
  github: 'https://github.com/login',
  apple: 'https://appleid.apple.com/sign-in',
  microsoft: 'https://login.microsoftonline.com/',
  feishu: 'https://accounts.feishu.cn/accounts/page/login'
}

/** 只认这些登录域，避免把正常页面误判成登录中。 */
const AUTH_HOST_PATTERN =
  /^(accounts\.google\.com|appleid\.apple\.com|login\.microsoftonline\.com|login\.live\.com|accounts\.feishu\.cn|login\.feishu\.cn|passport\.[a-z0-9.-]+|login\.[a-z0-9.-]+|accounts\.[a-z0-9.-]+|id\.[a-z0-9.-]+)$/i

/** 登录 / 二次验证常见的路径段。 */
const AUTH_PATH_PATTERN =
  /\/(login|log-in|signin|sign-in|sign_in|session|sessions|auth|authorize|oauth2?|sso|identifier|logon|checkpoint|challenge|verify|two-factor|2fa)(\/|$)/i

function safeUrl(value: string): URL | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

export function defaultIdentityLoginUrl(platform: IdentityPlatform): string {
  return platform === 'custom' ? '' : PLATFORM_LOGIN_URLS[platform]
}

/** 统一账号的登录入口：用户填过就用它，否则用平台默认登录页。 */
export function identityLoginUrl(
  identity: Pick<ReusableIdentity, 'platform' | 'siteUrl'>
): string {
  const configured = identity.siteUrl?.trim() ?? ''
  if (configured) return normalizeIdentitySiteUrl(configured)
  return defaultIdentityLoginUrl(identity.platform)
}

/** 补全协议并校验，返回规范化地址；空输入返回空串。 */
export function normalizeIdentitySiteUrl(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  let url: URL
  try {
    url = new URL(withScheme)
  } catch {
    throw new Error('登录地址不是有效的网址')
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('登录地址必须以 http 或 https 开头')
  }
  if (!url.hostname) throw new Error('登录地址缺少域名')
  return url.toString()
}

/** 这个地址看起来是登录 / 验证页面吗。 */
export function isIdentityLoginUrl(value: string): boolean {
  const url = safeUrl(value)
  if (!url) return false
  if (AUTH_PATH_PATTERN.test(url.pathname)) return true
  return AUTH_HOST_PATTERN.test(url.hostname) && (url.pathname === '/' || url.pathname === '')
}

/**
 * 登录成功判定：从登录页出发，且当前地址已经不再像登录 / 验证页。
 * 起点本身不是登录页时返回 false —— 那种情况只能由用户点「我已登录成功」确认。
 */
export function identityLoginLooksComplete(startUrl: string, currentUrl: string): boolean {
  if (!isHttpUrl(startUrl) || !isHttpUrl(currentUrl)) return false
  if (!isIdentityLoginUrl(startUrl)) return false
  if (startUrl === currentUrl) return false
  return !isIdentityLoginUrl(currentUrl)
}
