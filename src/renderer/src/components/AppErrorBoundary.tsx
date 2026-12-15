import { Component, type ErrorInfo, type ReactNode } from 'react'

/** 渲染异常时保留恢复入口，避免整个窗口变成空白。 */
export class AppErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // 不把异常内容或组件参数写入日志，避免包含账号或密钥。
    void window.autologin?.app?.reportUiFailure?.({
      context: 'render',
      message: 'Renderer component failed'
    }).catch(() => undefined)
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children
    const isChinese = navigator.language.toLowerCase().startsWith('zh')
    return (
      <main className="app-render-error" role="alert">
        <h1>{isChinese ? '界面暂时无法显示' : 'The interface could not be displayed'}</h1>
        <p>{isChinese ? '请重新载入界面。数据不会因此被删除。' : 'Reload the interface. Your data will not be deleted.'}</p>
        <button type="button" onClick={() => window.location.reload()}>
          {isChinese ? '重新载入界面' : 'Reload interface'}
        </button>
      </main>
    )
  }
}
