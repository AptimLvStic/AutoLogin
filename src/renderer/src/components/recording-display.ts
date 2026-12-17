import type { LoginViewState, RecordingStepSummary } from '@shared/types'

type RecordingClock = Pick<LoginViewState, 'recordingStartedAt' | 'recordingPausedAt'>

export function formatRecordingDuration(
  state: RecordingClock | null,
  now: number
): string {
  const totalSeconds = recordingDurationSeconds(state, now)
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

export function recordingDurationSeconds(state: RecordingClock | null, now: number): number {
  if (!state?.recordingStartedAt) return 0
  const startedAt = new Date(state.recordingStartedAt).getTime()
  const endedAt = state.recordingPausedAt
    ? new Date(state.recordingPausedAt).getTime()
    : now
  if (!Number.isFinite(startedAt) || !Number.isFinite(endedAt)) return 0
  return Math.max(0, Math.floor((endedAt - startedAt) / 1000))
}

export function recordingStepLabel(
  step: RecordingStepSummary,
  tr: (zhCN: string, en: string, zhTW: string) => string
): string {
  switch (step.type) {
    case 'fillUsername':
      return tr('输入账号', 'Enter username', '輸入帳號')
    case 'fillPassword':
      return tr('输入密码', 'Enter password', '輸入密碼')
    case 'paste':
      return step.source === 'password'
        ? tr('粘贴密码', 'Paste password', '貼上密碼')
        : step.source === 'username'
          ? tr('粘贴账号', 'Paste username', '貼上帳號')
          : tr('粘贴文本', 'Paste text', '貼上文字')
    case 'focusChallenge':
      return tr('验证码 / 二次验证', 'Challenge / 2FA', '驗證碼 / 二次驗證')
    case 'acceptCertWarning':
      return tr('跳过证书提醒', 'Bypass certificate warning', '略過憑證提醒')
    case 'press':
      return tr('按键', 'Key press', '按鍵')
    case 'click':
      return tr('点击提交或跳转', 'Click submit or navigation', '點擊提交或跳轉')
    default:
      return tr('页面操作', 'Page action', '頁面操作')
  }
}
