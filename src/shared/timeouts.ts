import timeoutTable from './timeouts.json'

/**
 * 本地服务（Rust 后端）等待 Node 主进程响应的超时表。
 *
 * 唯一数据源是 `src/shared/timeouts.json`：Rust 侧用 `include_str!` 读取同一份
 * JSON，渲染层通过本文件推导前端等待上限（Rust 值 + marginMs），两侧不允许
 * 再各自手写数字。
 */
interface TimeoutTable {
  /** 前端必须比 Rust 多等的余量，保证 Rust 先超时、前端后超时。 */
  marginMs: number
  defaultMs: number
  channels: Record<string, number>
  /** 按 channel 子串匹配的兜底规则，例如系统文件对话框。 */
  prefixes: Record<string, number>
}

const table = timeoutTable as TimeoutTable

/** channel -> Rust 侧超时（毫秒）。只列出与默认值不同的精确通道。 */
export const BACKEND_TIMEOUTS: Record<string, number> = { ...table.channels }

export const DEFAULT_BACKEND_TIMEOUT_MS = table.defaultMs
export const FRONTEND_TIMEOUT_MARGIN_MS = table.marginMs

export function backendTimeoutMs(channel: string): number {
  const exact = table.channels[channel]
  if (exact !== undefined) return exact
  for (const [prefix, milliseconds] of Object.entries(table.prefixes)) {
    if (channel.includes(prefix)) return milliseconds
  }
  return table.defaultMs
}

export function frontendTimeoutMs(channel: string): number {
  return backendTimeoutMs(channel) + FRONTEND_TIMEOUT_MARGIN_MS
}
