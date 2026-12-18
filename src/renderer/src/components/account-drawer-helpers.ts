export function safeHostname(value: string): string {
  try {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

export function withUiTimeout<T>(
  promise: Promise<T>,
  milliseconds: number,
  message: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error(message)), milliseconds)
    promise.then(
      (value) => {
        window.clearTimeout(timer)
        resolve(value)
      },
      (reason: unknown) => {
        window.clearTimeout(timer)
        reject(reason)
      }
    )
  })
}

export function isRecordingSaveStage(message: string): boolean {
  return (
    message.startsWith('正在整理录制步骤') ||
    message.startsWith('正在写入录制流程') ||
    message.startsWith('录制流程已保存') ||
    message.startsWith('保存录制流程失败')
  )
}

export function normalizeOptionalStartUrl(value: string): string {
  const trimmed = value.trim()
  return trimmed === 'https://' || trimmed === 'http://' ? '' : trimmed
}

export function describeOperationFailure(
  operation: string,
  stage: string,
  startedAt: number,
  reason: unknown,
  tr: (zhCN: string, en: string, zhTW: string) => string
): string {
  const raw =
    reason instanceof Error
      ? reason.message
      : tr('操作未完成', 'The operation did not finish.', '操作未完成')
  const seconds = Math.max(0, (Date.now() - startedAt) / 1000).toFixed(1)
  return `${operation}${tr('失败', ' failed', '失敗')}：${raw} ${tr(
    '当前阶段',
    'Current stage',
    '目前階段'
  )}：${stage}；${tr('已等待', 'Waited', '已等待')} ${seconds} ${tr(
    '秒。数据可能已写入，也可能尚未写入；关闭页面后重新打开即可确认。',
    'seconds. The data may or may not have been saved; reopen this page to confirm.',
    '秒。資料可能已寫入，也可能尚未寫入；關閉頁面後重新開啟即可確認。'
  )}`
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      Boolean(url.hostname)
    )
  } catch {
    return false
  }
}

export function defaultRecordingName(
  existingCount: number,
  tr: (zhCN: string, en: string, zhTW: string) => string
): string {
  return tr('录制流程 ', 'Recorded flow ', '錄製流程 ') + String(existingCount + 1)
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () =>
      typeof reader.result === 'string'
        ? resolve(reader.result)
        : reject(new Error('无法读取图片'))
    reader.onerror = () => reject(reader.error ?? new Error('无法读取图片'))
    reader.readAsDataURL(file)
  })
}
