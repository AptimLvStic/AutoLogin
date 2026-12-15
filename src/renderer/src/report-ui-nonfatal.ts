/** 非致命错误只记录固定上下文，不将异常中的账号或密钥写入日志。 */
export function reportUiNonFatal(context: string): void {
  console.warn(`界面操作失败：${context}`)
  void window.autologin?.app?.reportUiFailure?.({
    context,
    message: 'Non-fatal UI operation failed'
  }).catch(() => undefined)
}
