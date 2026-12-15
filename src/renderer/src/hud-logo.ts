export const HUD_LOGO_SIZE = 192

const HUD_LOGO_WORKING_SIZE = 512
const TRANSPARENT_ALPHA = 8
const BACKGROUND_CHANNEL_TOLERANCE = 30
const MIN_BACKGROUND_SHARE = 0.01

export interface HudLogoBounds {
  left: number
  top: number
  right: number
  bottom: number
}

interface HudLogoPixels {
  data: Uint8ClampedArray
  width: number
  height: number
}

export interface PreparedHudLogoPixels extends HudLogoPixels {
  bounds: HudLogoBounds
}

function contentBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  ignored?: Uint8Array
): HudLogoBounds | null {
  let left = width
  let top = height
  let right = -1
  let bottom = -1
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = y * width + x
      if (ignored?.[index]) continue
      if ((data[index * 4 + 3] ?? 0) <= TRANSPARENT_ALPHA) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  return right < left || bottom < top ? null : { left, top, right, bottom }
}

function cornerBackground(
  data: Uint8ClampedArray,
  width: number,
  bounds: HudLogoBounds
): [number, number, number] | null {
  const corners = [
    bounds.top * width + bounds.left,
    bounds.top * width + bounds.right,
    bounds.bottom * width + bounds.left,
    bounds.bottom * width + bounds.right
  ].map((index) => {
    const offset = index * 4
    return [
      data[offset] ?? 0,
      data[offset + 1] ?? 0,
      data[offset + 2] ?? 0,
      data[offset + 3] ?? 0
    ] as const
  })
  if (corners.some((corner) => corner[3] <= TRANSPARENT_ALPHA)) return null
  const channels = [0, 1, 2].map(
    (channel) =>
      Math.max(...corners.map((corner) => corner[channel] ?? 0)) -
      Math.min(...corners.map((corner) => corner[channel] ?? 0))
  )
  if (channels.some((spread) => spread > BACKGROUND_CHANNEL_TOLERANCE)) {
    return null
  }
  return [0, 1, 2].map((channel) =>
    Math.round(
      corners.reduce((sum, corner) => sum + (corner[channel] ?? 0), 0) /
        corners.length
    )
  ) as [number, number, number]
}

function matchesBackground(
  data: Uint8ClampedArray,
  pixelIndex: number,
  background: readonly [number, number, number]
): boolean {
  const offset = pixelIndex * 4
  if ((data[offset + 3] ?? 0) <= TRANSPARENT_ALPHA) return true
  return [0, 1, 2].every(
    (channel) =>
      Math.abs((data[offset + channel] ?? 0) - (background[channel] ?? 0)) <=
      BACKGROUND_CHANNEL_TOLERANCE
  )
}

/**
 * Crops transparent padding, then removes an opaque background connected to
 * all four uniform corners of the remaining content. This also handles images
 * with transparent outside padding around a white backing plate. A white area
 * enclosed by the logo remains opaque.
 */
export function prepareHudLogoPixels({
  data: source,
  width,
  height
}: HudLogoPixels): PreparedHudLogoPixels {
  const safeWidth = Math.max(1, Math.trunc(width))
  const safeHeight = Math.max(1, Math.trunc(height))
  const pixelCount = safeWidth * safeHeight
  if (source.length < pixelCount * 4) throw new Error('图片内容为空')

  const data = new Uint8ClampedArray(source.slice(0, pixelCount * 4))
  const contentArea = contentBounds(data, safeWidth, safeHeight)
  if (!contentArea) throw new Error('图片内容为空')

  const background = cornerBackground(data, safeWidth, contentArea)
  if (!background) {
    return { data, width: safeWidth, height: safeHeight, bounds: contentArea }
  }

  const ignored = new Uint8Array(pixelCount)
  const queue = new Int32Array(pixelCount)
  let tail = 0
  const enqueue = (index: number): void => {
    if (ignored[index] || !matchesBackground(data, index, background)) return
    ignored[index] = 1
    queue[tail] = index
    tail += 1
  }
  for (let x = contentArea.left; x <= contentArea.right; x += 1) {
    enqueue(contentArea.top * safeWidth + x)
    enqueue(contentArea.bottom * safeWidth + x)
  }
  for (let y = contentArea.top + 1; y < contentArea.bottom; y += 1) {
    enqueue(y * safeWidth + contentArea.left)
    enqueue(y * safeWidth + contentArea.right)
  }

  let head = 0
  while (head < tail) {
    const index = queue[head] ?? 0
    head += 1
    const x = index % safeWidth
    const y = Math.floor(index / safeWidth)
    if (x > contentArea.left) enqueue(index - 1)
    if (x < contentArea.right) enqueue(index + 1)
    if (y > contentArea.top) enqueue(index - safeWidth)
    if (y < contentArea.bottom) enqueue(index + safeWidth)
  }

  const contentWidth = contentArea.right - contentArea.left + 1
  const contentHeight = contentArea.bottom - contentArea.top + 1
  const contentPixels = contentWidth * contentHeight
  if (tail === contentPixels || tail / contentPixels < MIN_BACKGROUND_SHARE) {
    return { data, width: safeWidth, height: safeHeight, bounds: contentArea }
  }
  for (let index = 0; index < pixelCount; index += 1) {
    if (ignored[index]) data[index * 4 + 3] = 0
  }
  const bounds = contentBounds(data, safeWidth, safeHeight, ignored)
  if (!bounds) throw new Error('图片内容为空')
  return { data, width: safeWidth, height: safeHeight, bounds }
}

function readFileAsDataUrl(file: File): Promise<string> {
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

function loadImageElement(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('这张图片打不开'))
    image.src = dataUrl
  })
}

export async function normalizeHudLogoDataUrl(dataUrl: string): Promise<string> {
  const image = await loadImageElement(dataUrl)
  const sourceWidth = image.naturalWidth || HUD_LOGO_SIZE
  const sourceHeight = image.naturalHeight || HUD_LOGO_SIZE
  const workingScale = Math.min(
    1,
    HUD_LOGO_WORKING_SIZE / Math.max(sourceWidth, sourceHeight)
  )
  const workingWidth = Math.max(1, Math.round(sourceWidth * workingScale))
  const workingHeight = Math.max(1, Math.round(sourceHeight * workingScale))

  const source = window.document.createElement('canvas')
  source.width = workingWidth
  source.height = workingHeight
  const sourceContext = source.getContext('2d', { willReadFrequently: true })
  if (!sourceContext) throw new Error('无法处理这张图片')
  sourceContext.drawImage(image, 0, 0, workingWidth, workingHeight)
  const prepared = prepareHudLogoPixels(
    sourceContext.getImageData(0, 0, workingWidth, workingHeight)
  )

  const cleaned = window.document.createElement('canvas')
  cleaned.width = workingWidth
  cleaned.height = workingHeight
  const cleanedContext = cleaned.getContext('2d')
  if (!cleanedContext) throw new Error('无法处理这张图片')
  const cleanedPixels = cleanedContext.createImageData(workingWidth, workingHeight)
  cleanedPixels.data.set(prepared.data)
  cleanedContext.putImageData(cleanedPixels, 0, 0)

  const { left, top, right, bottom } = prepared.bounds
  const cropWidth = right - left + 1
  const cropHeight = bottom - top + 1
  const scale = Math.min(HUD_LOGO_SIZE / cropWidth, HUD_LOGO_SIZE / cropHeight)
  const width = Math.max(1, Math.round(cropWidth * scale))
  const height = Math.max(1, Math.round(cropHeight * scale))
  const output = window.document.createElement('canvas')
  output.width = HUD_LOGO_SIZE
  output.height = HUD_LOGO_SIZE
  const outputContext = output.getContext('2d')
  if (!outputContext) throw new Error('无法处理这张图片')
  outputContext.clearRect(0, 0, HUD_LOGO_SIZE, HUD_LOGO_SIZE)
  outputContext.drawImage(
    cleaned,
    left,
    top,
    cropWidth,
    cropHeight,
    (HUD_LOGO_SIZE - width) / 2,
    (HUD_LOGO_SIZE - height) / 2,
    width,
    height
  )
  return output.toDataURL('image/png')
}

export async function hudLogoDataUrlFromFile(file: File): Promise<string> {
  return normalizeHudLogoDataUrl(await readFileAsDataUrl(file))
}
