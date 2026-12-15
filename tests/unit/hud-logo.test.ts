import { describe, expect, it } from 'vitest'
import { prepareHudLogoPixels } from '../../src/renderer/src/hud-logo'

function createPixels(width: number, height: number, fill: readonly number[]): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4).map(
    (_, index) => fill[index % 4] ?? 0
  )
}

function setPixel(
  data: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  color: readonly number[]
): void {
  const offset = (y * width + x) * 4
  data.set(color, offset)
}

describe('悬浮球图标预处理', () => {
  it('裁掉透明画布四周的留白', () => {
    const data = createPixels(5, 5, [0, 0, 0, 0])
    setPixel(data, 5, 2, 2, [74, 85, 224, 255])

    const result = prepareHudLogoPixels({ data, width: 5, height: 5 })

    expect(result.bounds).toEqual({ left: 2, top: 2, right: 2, bottom: 2 })
  })

  it('裁掉与四角连通的统一纯色底，并保留被图标包围的白色区域', () => {
    const data = createPixels(7, 7, [255, 255, 255, 255])
    for (let y = 2; y <= 4; y += 1) {
      for (let x = 2; x <= 4; x += 1) {
        if (x === 3 && y === 3) continue
        setPixel(data, 7, x, y, [74, 85, 224, 255])
      }
    }

    const result = prepareHudLogoPixels({ data, width: 7, height: 7 })

    expect(result.bounds).toEqual({ left: 2, top: 2, right: 4, bottom: 4 })
    expect(result.data[3]).toBe(0)
    expect(result.data[(3 * 7 + 3) * 4 + 3]).toBe(255)
  })

  it('同时裁掉透明外边距和包在其中的白色底板', () => {
    const data = createPixels(9, 9, [0, 0, 0, 0])
    for (let y = 2; y <= 6; y += 1) {
      for (let x = 2; x <= 6; x += 1) {
        setPixel(data, 9, x, y, [255, 255, 255, 255])
      }
    }
    for (let y = 3; y <= 5; y += 1) {
      for (let x = 3; x <= 5; x += 1) {
        setPixel(data, 9, x, y, [74, 85, 224, 255])
      }
    }

    const result = prepareHudLogoPixels({ data, width: 9, height: 9 })

    expect(result.bounds).toEqual({ left: 3, top: 3, right: 5, bottom: 5 })
    expect(result.data[(4 * 9 + 4) * 4 + 3]).toBe(255)
    expect(result.data[(2 * 9 + 2) * 4 + 3]).toBe(0)
  })

  it('四角底色不一致时保留原始整图，避免误裁照片', () => {
    const data = createPixels(2, 2, [255, 255, 255, 255])
    setPixel(data, 2, 0, 0, [255, 0, 0, 255])
    setPixel(data, 2, 1, 0, [0, 255, 0, 255])
    setPixel(data, 2, 0, 1, [0, 0, 255, 255])
    setPixel(data, 2, 1, 1, [255, 255, 0, 255])

    const result = prepareHudLogoPixels({ data, width: 2, height: 2 })

    expect(result.bounds).toEqual({ left: 0, top: 0, right: 1, bottom: 1 })
    expect([...result.data]).toEqual([...data])
  })
})
