import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

const iconPaths = [
  resolve(process.cwd(), 'resources', 'icon.png'),
  resolve(process.cwd(), 'src', 'renderer', 'src', 'assets', 'app-logo.png')
]

/**
 * 2026-11-30 起应用图标是整块湖蓝底的角色插画（不是旧的白底/透明底图形），
 * 四边不留描边。这里守住「512 见方 + 顶部两角是品牌蓝」，避免再退回白底旧素材。
 */
describe('application icons', () => {
  it.each(iconPaths)('ships a 512 square icon on the brand blue canvas: %s', async (path) => {
    const metadata = await sharp(path).metadata()
    expect(metadata.width).toBe(512)
    expect(metadata.height).toBe(512)

    const { data, info } = await sharp(path)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const pixelAt = (x: number, y: number): number[] => {
      const offset = (y * info.width + x) * 4
      return [data[offset]!, data[offset + 1]!, data[offset + 2]!]
    }
    const nearBrandBlue = (pixel: number[]): boolean =>
      Math.abs(pixel[0]! - 49) <= 16 &&
      Math.abs(pixel[1]! - 108) <= 16 &&
      Math.abs(pixel[2]! - 246) <= 16

    expect(nearBrandBlue(pixelAt(3, 3))).toBe(true)
    expect(nearBrandBlue(pixelAt(info.width - 4, 3))).toBe(true)
  })

  it('keeps the Windows icon container valid', () => {
    const ico = readFileSync(resolve(process.cwd(), 'resources', 'icon.ico'))
    expect([...ico.subarray(0, 4)]).toEqual([0, 0, 1, 0])
  })
})
