export class BrowserStartupExitedError extends Error {
  constructor(readonly exitCode: number) {
    super(`登录浏览器启动后退出（退出代码 ${exitCode}），请检查浏览器配置或安全软件`)
    this.name = 'BrowserStartupExitedError'
  }
}
