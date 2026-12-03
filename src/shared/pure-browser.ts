import type { Account } from './types'

/**
 * 「纯净浏览器模式」是账号级可选开关：
 * - 账号上明确设过值，就按账号走；
 * - 没设过（新建账号、旧数据），跟随全局设置。
 *
 * 开启：用带调试端口的 Chromium（独立模式）或内置 WebView2 打开，可以注入脚本自动代填；
 * 关闭：交给系统默认浏览器普通打开，没有脚本注入，也就没有自动代填。
 */
export function resolvePureBrowserMode(
  account: Pick<Account, 'pureBrowserMode'> | null | undefined,
  settings: { pureBrowserMode: boolean }
): boolean {
  return account?.pureBrowserMode ?? settings.pureBrowserMode
}
