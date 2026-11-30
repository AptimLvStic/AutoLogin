import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import sharp from 'sharp'
import { describe, expect, it } from 'vitest'

const squareIconPaths = [resolve(process.cwd(), 'src', 'renderer', 'src', 'assets', 'app-logo.png')]
const roundedIconPaths = [
  resolve(process.cwd(), 'resources', 'icon.png'),
  resolve(process.cwd(), 'src-tauri', 'icons', 'icon.png')
]

const nearBrandBlue = (pixel: number[]): boolean =>
  Math.abs(pixel[0]! - 49) <= 16 &&
  Math.abs(pixel[1]! - 108) <= 16 &&
  Math.abs(pixel[2]! - 246) <= 16

async function readPixels(path: string): Promise<{
  width: number
  height: number
  pixelAt: (x: number, y: number) => number[]
}> {
  const { data, info } = await sharp(path).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  return {
    width: info.width,
    height: info.height,
    pixelAt: (x: number, y: number) => {
      const offset = (y * info.width + x) * 4
      return [data[offset]!, data[offset + 1]!, data[offset + 2]!, data[offset + 3]!]
    }
  }
}

/**
 * 2026-11-30 起应用图标是整块湖蓝底的角色插画（不是旧的白底/透明底图形）。
 * 软件内使用的 app-logo.png 保持直角、不透明，圆角由 CSS 给；
 * 打包/任务栏用的 resources 与 src-tauri 图标必须把圆角烘焙进像素（四角透明），
 * 因为 Windows 不会替第三方 exe 圆角。
 */
describe('application icons', () => {
  it.each(squareIconPaths)('ships a square opaque brand icon: %s', async (path) => {
    const { pixelAt, width, height } = await readPixels(path)
    expect(width).toBe(512)
    expect(height).toBe(512)

    const topLeft = pixelAt(3, 3)
    expect(topLeft[3]).toBe(255)
    expect(nearBrandBlue(topLeft)).toBe(true)
    expect(nearBrandBlue(pixelAt(width - 4, 3))).toBe(true)
  })

  it.each(roundedIconPaths)('bakes rounded corners into the icon: %s', async (path) => {
    const { pixelAt, width, height } = await readPixels(path)
    expect(width).toBe(512)
    expect(height).toBe(512)

    expect(pixelAt(0, 0)[3]).toBe(0)
    expect(pixelAt(width - 1, 0)[3]).toBe(0)
    expect(pixelAt(0, height - 1)[3]).toBe(0)
    expect(pixelAt(width - 1, height - 1)[3]).toBe(0)

    const topMiddle = pixelAt(Math.floor(width / 2), 3)
    expect(topMiddle[3]).toBe(255)
    expect(nearBrandBlue(topMiddle)).toBe(true)
  })

  it('keeps the Windows icon container valid', () => {
    const ico = readFileSync(resolve(process.cwd(), 'resources', 'icon.ico'))
    expect([...ico.subarray(0, 4)]).toEqual([0, 0, 1, 0])
  })
})
