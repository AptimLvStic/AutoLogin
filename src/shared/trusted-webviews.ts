/**
 * 允许经本地服务调用主进程命令的 webview 标签白名单。
 *
 * Rust 侧 `backend_call` 用发起调用的 webview 标签填充 `senderLabel`，
 * 主进程据此判断请求来源；这份列表必须与 `src-tauri/capabilities/default.json`
 * 的 `windows` 保持一致（由 `tests/unit/trusted-webviews.test.ts` 守护）。
 */
export const TRUSTED_WEBVIEW_LABELS = ['main', 'recording-hud'] as const

export type TrustedWebviewLabel = (typeof TRUSTED_WEBVIEW_LABELS)[number]

export function isTrustedWebviewLabel(value: string): value is TrustedWebviewLabel {
  return (TRUSTED_WEBVIEW_LABELS as readonly string[]).includes(value)
}

export interface TrustedSenderCheck {
  /** Rust 侧注入的调用来源标签；迁移期旧本地服务可能缺失。 */
  senderLabel?: string
  /** 事件携带的 webContents id；主窗口已销毁时为 null。 */
  senderId: number | null
  /** 当前主窗口的 webContents id；不存在时为 null。 */
  expectedSenderId: number | null
}

/**
 * 判断一次本地服务调用是否来自受信任的 webview：
 * 标签必须在白名单内；主窗口 webContents 仍存在时，sender id 还必须对得上。
 */
export function isTrustedSender(check: TrustedSenderCheck): boolean {
  const label = check.senderLabel ?? 'main'
  if (!isTrustedWebviewLabel(label)) return false
  if (check.expectedSenderId === null) return true
  return check.senderId === check.expectedSenderId
}
