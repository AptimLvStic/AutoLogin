/**
 * 允许经本地服务调用主进程命令的 webview 标签白名单。
 *
 * Rust 侧 `backend_call` 用发起调用的 webview 标签填充 `senderLabel`，
 * 主进程据此判断请求来源；这份列表必须与 `src-tauri/capabilities/default.json`
 * 的 `windows` 保持一致（由 `tests/unit/trusted-webviews.test.ts` 守护）。
 */
export const TRUSTED_WEBVIEW_LABELS = ['main', 'recording-hud', 'login-status'] as const

export type TrustedWebviewLabel = (typeof TRUSTED_WEBVIEW_LABELS)[number]

export function isTrustedWebviewLabel(value: string): value is TrustedWebviewLabel {
  return (TRUSTED_WEBVIEW_LABELS as readonly string[]).includes(value)
}

const HUD_CHANNELS = new Set([
  'login:get-state', 'login:get-batch-state', 'login:start-batch', 'login:cancel-batch',
  'login:undo-recording-step', 'login:finish-recording', 'login:cancel-recording', 'login:close',
  'settings:get', 'accounts:list', 'browser:current-page', 'accounts:otp',
  'accounts:copy-username', 'accounts:copy', 'clipboard:write-secret', 'app:report-ui-failure'
])

/** 小窗只允许自身功能所需的主进程通道。 */
export function isWebviewChannelAllowed(label: string | undefined, channel: string, args: unknown[]): boolean {
  if (label === undefined || label === 'main') return true
  if (label === 'login-status') return channel === 'app:report-ui-failure' || channel === 'sms-relay:read-code'
  if (label !== 'recording-hud') return false
  if (channel === 'settings:update') {
    const value = args[0]
    return typeof value === 'object' && value !== null &&
      Object.keys(value).length === 1 && (value as Record<string, unknown>).hudEnabled === false
  }
  return HUD_CHANNELS.has(channel)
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
