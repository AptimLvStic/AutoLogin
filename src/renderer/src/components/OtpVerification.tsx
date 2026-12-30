import { Copy } from 'lucide-react'
import type { OtpCode, OtpConfig } from '@shared/types'
import { useI18n } from '../i18n'
import { LoadingSpinner } from './LoadingSpinner'

/**
 * 动态码展示：编辑中的新密钥和已保存令牌共用同一套数字、进度条和参数排版。
 */
export function OtpVerification({
  live,
  config,
  configTouched = false,
  unavailable = 'loading',
  onCopyCode
}: {
  live: OtpCode | null
  config: OtpConfig
  configTouched?: boolean
  unavailable?: 'hidden' | 'loading' | 'error'
  onCopyCode?(): void
}): React.JSX.Element {
  const { tr } = useI18n()
  const shown = live?.config ?? config

  return (
    <div className="otp-card__verification">
      <div className="otp-card__code-row">
        <div
          className="otp-card__digits"
          aria-label={live ? live.code.split('').join(' ') : undefined}
        >
          {live ? (
            live.code.split('').map((digit, index) => <span key={index}>{digit}</span>)
          ) : unavailable === 'loading' ? (
            <span className="otp-card__loading" aria-busy="true">
              <LoadingSpinner size={13} />
              {tr('正在生成…', 'Generating…', '正在產生…')}
            </span>
          ) : (
            <span className="otp-card__loading" role="status">
              {unavailable === 'hidden'
                ? tr('动态码已隐藏', 'Code hidden', '動態碼已隱藏')
                : tr('无法获取动态码', 'Could not get the code', '無法取得動態碼')}
            </span>
          )}
        </div>
        <div className="otp-card__metadata">
          {live && <span
            className={'otp-card__countdown' + (live && live.remaining <= 5 ? ' is-expiring' : '')}
            aria-label={tr('剩余秒数', 'Seconds left', '剩餘秒數')}
          >
            <span>
              {live.remaining}{' '}
              {tr('秒后刷新', 'seconds until refresh', '秒後重新整理')}
            </span>
          </span>}
          <span
            className={'otp-card__params' + (configTouched ? ' is-manual' : '')}
          >
            {shown.algorithm.replace('SHA', 'SHA-')}
            {' · '}
            {shown.digits}
            {tr(' 位', ' digits', ' 位')}
          </span>
        </div>
        {live && onCopyCode && (
          <button
            type="button"
            className="otp-card__copy"
            onClick={onCopyCode}
            aria-label={tr('复制动态码', 'Copy the code', '複製動態碼')}
          >
            <Copy size={13} />
          </button>
        )}
        <div className="otp-card__progress" aria-hidden="true">
          <span
            style={{
              width: `${
                live && live.period > 0
                  ? Math.min(100, Math.max(0, (live.remaining / live.period) * 100))
                  : 0
              }%`
            }}
          />
        </div>
      </div>
    </div>
  )
}
