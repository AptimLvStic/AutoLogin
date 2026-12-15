import jsQR from 'jsqr'
import { describe, expect, it } from 'vitest'
import { buildOtpAuthUri } from '../../src/shared/otp-backup'
import { buildOtpQrMatrix, OTP_QR_QUIET_ZONE } from '../../src/renderer/src/otp-qr-code'

function decodeQrMatrix(matrix: ReturnType<typeof buildOtpQrMatrix>): string | null {
  const scale = 8
  const width = matrix.size + OTP_QR_QUIET_ZONE * 2
  const pixels = new Uint8ClampedArray(width * scale * width * scale * 4)
  const canvasSize = width * scale

  for (let y = 0; y < canvasSize; y += 1) {
    for (let x = 0; x < canvasSize; x += 1) {
      const row = Math.floor(y / scale) - OTP_QR_QUIET_ZONE
      const col = Math.floor(x / scale) - OTP_QR_QUIET_ZONE
      const dark =
        row >= 0 &&
        col >= 0 &&
        row < matrix.size &&
        col < matrix.size &&
        matrix.modules[row]?.[col] === true
      const offset = (y * canvasSize + x) * 4
      const value = dark ? 0 : 255
      pixels[offset] = value
      pixels[offset + 1] = value
      pixels[offset + 2] = value
      pixels[offset + 3] = 255
    }
  }

  return jsQR(pixels, canvasSize, canvasSize, { inversionAttempts: 'dontInvert' })?.data ?? null
}

describe('buildOtpQrMatrix', () => {
  it('round-trips raw UTF-8 text without pre-encoding', () => {
    const text = '中国银行:张三-生产令牌'
    const matrix = buildOtpQrMatrix(text)

    expect(decodeQrMatrix(matrix)).toBe(text)
  })

  it('round-trips a UTF-8 otpauth URI through jsQR', () => {
    const uri = buildOtpAuthUri({
      secret: 'JBSWY3DPEHPK3PXP',
      issuer: '中国银行',
      label: '网银 U 盾',
      username: '张三@example.com',
      config: { algorithm: 'SHA256', digits: 8, period: 60, type: 'totp' }
    })

    const matrix = buildOtpQrMatrix(uri)

    expect(matrix.path.length).toBeGreaterThan(0)
    expect(decodeQrMatrix(matrix)).toBe(uri)
    expect(uri).toContain('algorithm=SHA256')
    expect(uri).toContain('digits=8')
    expect(uri).toContain('period=60')
  })

  it('uses a four-module quiet zone and keeps dense tokens scannable', () => {
    const uri = buildOtpAuthUri({
      secret: 'JBSWY3DPEHPK3PXP'.repeat(4),
      issuer: 'Acme Cloud 生产环境统一身份认证与运维平台',
      label: 'ops-admin@example.com',
      config: { algorithm: 'SHA512', digits: 8, period: 60, type: 'totp' }
    })

    const matrix = buildOtpQrMatrix(uri)

    expect(OTP_QR_QUIET_ZONE).toBe(4)
    expect(matrix.size).toBeGreaterThan(25)
    expect(decodeQrMatrix(matrix)).toBe(uri)
  })
})
