import type { Account } from './types'

/**
 * 「纯净浏览器模式」是账号级开关：
 * - 每个账号存自己的值，批量操作和账号侧栏都能单独改；
 * - 设置页里的开关只是「新建账号时的默认值」，改了不会影响已经建好的账号；
 * - 老数据没有这个字段时按开启处理（开启是完整功能，关闭只是普通打开）。
 *
 * 开启：用带调试端口的 Chromium（独立模式）或内置 WebView2 打开，可以注入脚本自动代填；
 * 关闭：交给系统默认浏览器普通打开，没有脚本注入，也就没有自动代填。
 */
export function resolvePureBrowserMode(
  account: Pick<Account, 'pureBrowserMode'> | null | undefined
): boolean {
  return account?.pureBrowserMode ?? true
}
