import { describe, expect, it } from 'vitest'
import { isSafeCaptchaPng, recognizeCaptcha } from '../../src/main/captcha-ocr'

function header(width: number, height: number): Buffer {
  const png = Buffer.alloc(24)
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(png)
  png.writeUInt32BE(13, 8)
  png.write('IHDR', 12, 'ascii')
  png.writeUInt32BE(width, 16)
  png.writeUInt32BE(height, 20)
  return png
}

describe('验证码图片限制', () => {
  it('只允许范围内的 PNG 尺寸', () => {
    expect(isSafeCaptchaPng(header(500, 100))).toBe(true)
    expect(isSafeCaptchaPng(header(2049, 10))).toBe(false)
    expect(isSafeCaptchaPng(header(1600, 1600))).toBe(false)
    expect(isSafeCaptchaPng(Buffer.alloc(1_500_001))).toBe(false)
  })

  it('超大图片在 PNG 解码和模型加载之前被跳过', async () => {
    await expect(recognizeCaptcha(header(2049, 2049))).resolves.toBe('')
  })
})
