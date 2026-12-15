import { AlertTriangle, Smartphone } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { buildOtpAuthUri } from '@shared/otp-backup'
import type { OtpConfig } from '@shared/types'
import { useI18n } from '../i18n'
import { buildOtpQrMatrix, OTP_QR_QUIET_ZONE } from '../otp-qr-code'
import { Modal } from './Modal'

export interface OtpQrTarget {
  secret: string
  issuer?: string
  label?: string
  username?: string
  config: OtpConfig
  expiresAt: number
}

/**
 * 已保存令牌的手机导入二维码。密钥只通过 props 进入，关闭弹窗即随状态释放。
 */
export function OtpQrDialog({
  target,
  onClose
}: {
  target: OtpQrTarget
  onClose(): void
}): React.JSX.Element {
  const { tr } = useI18n()
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const [secondsLeft, setSecondsLeft] = useState(() =>
    Math.max(0, Math.ceil((target.expiresAt - Date.now()) / 1000))
  )

  useEffect(() => {
    const update = (): void => {
      const remaining = Math.max(0, Math.ceil((target.expiresAt - Date.now()) / 1000))
      setSecondsLeft(remaining)
      if (remaining <= 0) closeRef.current()
    }
    update()
    const timer = window.setInterval(update, 1000)
    return () => window.clearInterval(timer)
  }, [target.expiresAt])

  const qr = useMemo(() => {
    try {
      const uri = buildOtpAuthUri({
        secret: target.secret,
        issuer: target.issuer,
        label: target.label,
        username: target.username,
        config: target.config
      })
      return { ok: true as const, matrix: buildOtpQrMatrix(uri) }
    } catch {
      return { ok: false as const }
    }
  }, [target.config, target.label, target.secret, target.issuer, target.username])

  const displayName = target.issuer || target.label || tr('两步验证令牌', 'Two-factor token', '兩步驟驗證令牌')
  const accountName =
    target.username && target.username !== displayName
      ? target.username
      : target.label && target.label !== displayName
        ? target.label
        : ''
  const metadata = `${target.config.algorithm.replace('SHA', 'SHA-')} · ${target.config.digits} ${tr('位', 'digits', '位')} · ${target.config.period} ${tr('秒', 'seconds', '秒')}`

  return (
    <Modal
      title={tr('用手机验证器导入', 'Import with a phone authenticator', '用手機驗證器匯入')}
      eyebrow={tr('两步验证', 'Two-factor authentication', '兩步驟驗證')}
      onClose={onClose}
      width="420px"
      className="otp-qr-dialog-modal"
    >
      <div className="otp-qr-dialog">
        <div className="otp-qr-dialog__identity">
          <strong>{displayName}</strong>
          {accountName && <small>{accountName}</small>}
          <span>{metadata}</span>
        </div>

        {qr.ok ? (
          <div
            className="otp-qr-dialog__code"
            role="img"
            aria-label={tr('两步验证导入二维码', 'Two-factor setup QR code', '兩步驟驗證匯入 QR code')}
          >
            <svg
              className="otp-qr-dialog__qr"
              viewBox={`0 0 ${qr.matrix.size + OTP_QR_QUIET_ZONE * 2} ${qr.matrix.size + OTP_QR_QUIET_ZONE * 2}`}
              aria-hidden="true"
              focusable="false"
            >
              <rect
                className="otp-qr-dialog__quiet"
                width={qr.matrix.size + OTP_QR_QUIET_ZONE * 2}
                height={qr.matrix.size + OTP_QR_QUIET_ZONE * 2}
              />
              <path
                className="otp-qr-dialog__modules"
                d={qr.matrix.path}
                transform={`translate(${OTP_QR_QUIET_ZONE} ${OTP_QR_QUIET_ZONE})`}
                shapeRendering="crispEdges"
              />
            </svg>
          </div>
        ) : (
          <p className="otp-qr-dialog__error" role="alert">
            {tr(
              '当前令牌内容过长，无法生成二维码。',
              'This token is too long to turn into a QR code.',
              '目前令牌內容過長，無法產生 QR code。'
            )}
          </p>
        )}

        <p className="otp-qr-dialog__guide">
          <Smartphone size={16} aria-hidden="true" />
          <span>
            {tr(
              '打开手机验证器，选择“扫描二维码”即可添加当前令牌。',
              'Open your phone authenticator and choose “Scan QR code” to add this token.',
              '開啟手機驗證器，選擇「掃描 QR code」即可新增目前令牌。'
            )}
          </span>
        </p>

        <p className="otp-qr-dialog__warning">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            {tr(
              '二维码包含密钥，请勿截图或分享。',
              'The QR code contains the secret. Do not screenshot or share it.',
              'QR code 含有密鑰，請勿截圖或分享。'
            )}
            {secondsLeft > 0 && (
              <>
                {' '}
                {tr(
                  `将在 ${secondsLeft} 秒后自动关闭。`,
                  `Closes automatically in ${secondsLeft}s.`,
                  `將在 ${secondsLeft} 秒後自動關閉。`
                )}
              </>
            )}
          </span>
        </p>
      </div>
    </Modal>
  )
}
