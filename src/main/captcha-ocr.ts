import { readFileSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { PNG } from 'pngjs'

const ORT_FILE = 'ort.wasm.min.js'
const MODEL_FILE = 'common_old.onnx'
const CHARSET_FILE = 'charset.json'
const MODEL_INPUT = 'input1'
const TARGET_HEIGHT = 64
const BLANK_INDEX = 0
const SOLVE_TIMEOUT_MS = 8_000

/** 解析前限制压缩体积与 IHDR 尺寸，避免同步解码大图耗尽内存。 */
export function isSafeCaptchaPng(png: Buffer): boolean {
  if (png.length < 24 || png.length > 1_500_000) return false
  if (!png.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return false
  if (png.readUInt32BE(8) !== 13 || png.toString('ascii', 12, 16) !== 'IHDR') return false
  const width = png.readUInt32BE(16)
  const height = png.readUInt32BE(20)
  return width > 0 && height > 0 && width <= 2048 && height <= 2048 && width * height <= 2_000_000
}

interface OcrSession {
  run: (
    feeds: Record<string, unknown>
  ) => Promise<Record<string, { data: ArrayLike<number | bigint> }>>
}

interface OrtModule {
  env: { wasm: { numThreads: number; wasmPaths: string } }
  Tensor: new (type: string, data: Float32Array, dims: number[]) => unknown
  InferenceSession: {
    create: (
      model: Uint8Array,
      options: { executionProviders: string[] }
    ) => Promise<OcrSession>
  }
}

interface OcrEngine {
  ort: OrtModule
  session: OcrSession
  charset: string[]
}

let enginePromise: Promise<OcrEngine> | null = null

function ocrDirectory(): string {
  return join(process.resourcesPath, 'ocr')
}

async function loadEngine(): Promise<OcrEngine> {
  const directory = ocrDirectory()
  const requireFromOcr = createRequire(join(directory, ORT_FILE))
  const ort = requireFromOcr(join(directory, ORT_FILE)) as OrtModule
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = pathToFileURL(directory + sep).href
  const model = new Uint8Array(readFileSync(join(directory, MODEL_FILE)))
  const charset = JSON.parse(
    readFileSync(join(directory, CHARSET_FILE), 'utf8')
  ) as string[]
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm']
  })
  return { ort, session, charset }
}

function ensureEngine(): Promise<OcrEngine> {
  if (!enginePromise) {
    enginePromise = loadEngine()
    enginePromise.catch(() => {
      enginePromise = null
    })
  }
  return enginePromise
}

function bicubicKernel(distance: number): number {
  const a = -0.5
  const x = Math.abs(distance)
  if (x < 1) {
    return ((a + 2) * x - (a + 3)) * x * x + 1
  }
  if (x < 2) {
    return (((x - 5) * x + 8) * x - 4) * a
  }
  return 0
}

interface WeightRow {
  start: number
  weights: number[]
}

function buildWeights(inputSize: number, outputSize: number): WeightRow[] {
  const scale = inputSize / outputSize
  const filterscale = scale > 1 ? scale : 1
  const support = 2 * filterscale
  const rows: WeightRow[] = []
  for (let index = 0; index < outputSize; index += 1) {
    const center = (index + 0.5) * scale
    let start = Math.trunc(center - support + 0.5)
    if (start < 0) start = 0
    let end = Math.trunc(center + support + 0.5)
    if (end > inputSize) end = inputSize
    const weights: number[] = []
    let total = 0
    for (let offset = start; offset < end; offset += 1) {
      const weight = bicubicKernel((offset - center + 0.5) / filterscale)
      weights.push(weight)
      total += weight
    }
    if (total !== 0) {
      for (let i = 0; i < weights.length; i += 1) {
        weights[i] = (weights[i] ?? 0) / total
      }
    }
    rows.push({ start, weights })
  }
  return rows
}

function clampChannel(value: number): number {
  if (value <= 0) return 0
  if (value >= 255) return 255
  return Math.round(value)
}

function resizePlane(
  source: Uint8Array,
  width: number,
  height: number,
  outWidth: number,
  outHeight: number
): Uint8Array {
  const horizontal = buildWeights(width, outWidth)
  const intermediate = new Float32Array(outWidth * height)
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * width
    for (let x = 0; x < outWidth; x += 1) {
      const row = horizontal[x]
      if (!row) continue
      let sum = 0
      for (let i = 0; i < row.weights.length; i += 1) {
        sum += (row.weights[i] ?? 0) * (source[rowOffset + row.start + i] ?? 0)
      }
      intermediate[y * outWidth + x] = clampChannel(sum)
    }
  }
  const vertical = buildWeights(height, outHeight)
  const output = new Uint8Array(outWidth * outHeight)
  for (let y = 0; y < outHeight; y += 1) {
    const row = vertical[y]
    if (!row) continue
    for (let x = 0; x < outWidth; x += 1) {
      let sum = 0
      for (let i = 0; i < row.weights.length; i += 1) {
        sum += (row.weights[i] ?? 0) * (intermediate[(row.start + i) * outWidth + x] ?? 0)
      }
      output[y * outWidth + x] = clampChannel(sum)
    }
  }
  return output
}

interface PreprocessedImage {
  data: Float32Array
  width: number
}

function toLuma(red: number, green: number, blue: number): number {
  return (red * 19595 + green * 38470 + blue * 7471 + 32768) >> 16
}

function preprocessPng(png: Buffer): PreprocessedImage {
  const image = PNG.sync.read(png)
  const pixelCount = image.width * image.height
  const red = new Uint8Array(pixelCount)
  const green = new Uint8Array(pixelCount)
  const blue = new Uint8Array(pixelCount)
  for (let index = 0; index < pixelCount; index += 1) {
    const offset = index * 4
    const alpha = image.data[offset + 3] ?? 255
    const redValue = image.data[offset] ?? 0
    const greenValue = image.data[offset + 1] ?? 0
    const blueValue = image.data[offset + 2] ?? 0
    if (alpha === 255) {
      red[index] = redValue
      green[index] = greenValue
      blue[index] = blueValue
    } else {
      const blend = alpha / 255
      red[index] = Math.round(redValue * blend + 255 * (1 - blend))
      green[index] = Math.round(greenValue * blend + 255 * (1 - blend))
      blue[index] = Math.round(blueValue * blend + 255 * (1 - blend))
    }
  }
  const outHeight = TARGET_HEIGHT
  const outWidth = Math.max(
    8,
    Math.trunc((image.width * TARGET_HEIGHT) / image.height)
  )
  const resizedRed = resizePlane(red, image.width, image.height, outWidth, outHeight)
  const resizedGreen = resizePlane(
    green,
    image.width,
    image.height,
    outWidth,
    outHeight
  )
  const resizedBlue = resizePlane(
    blue,
    image.width,
    image.height,
    outWidth,
    outHeight
  )
  const data = new Float32Array(outWidth * outHeight)
  for (let index = 0; index < data.length; index += 1) {
    const luma = toLuma(
      resizedRed[index] ?? 0,
      resizedGreen[index] ?? 0,
      resizedBlue[index] ?? 0
    )
    data[index] = (luma / 255 - 0.5) / 0.5
  }
  return { data, width: outWidth }
}

function decodeOutput(values: ArrayLike<number | bigint>, charset: string[]): string {
  let previous = -1
  let text = ''
  for (let index = 0; index < values.length; index += 1) {
    const current = Number(values[index])
    if (current === previous) continue
    previous = current
    if (current === BLANK_INDEX) continue
    const character = charset[current]
    if (character) text += character
  }
  return text
}

export async function recognizeCaptcha(
  png: Buffer,
  options: { uppercase?: boolean } = {}
): Promise<string> {
  if (!isSafeCaptchaPng(png)) return ''
  const { data, width } = preprocessPng(png)
  const engine = await ensureEngine()
  const tensor = new engine.ort.Tensor('float32', data, [1, 1, TARGET_HEIGHT, width])
  const run = engine.session.run({ [MODEL_INPUT]: tensor })
  const outputs = await Promise.race([
    run,
    new Promise<never>((_resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error('验证码识别超时'))
      }, SOLVE_TIMEOUT_MS)
      timer.unref()
    })
  ])
  const output = outputs.output
  if (!output) {
    return ''
  }
  const text = decodeOutput(output.data, engine.charset).trim()
  return options.uppercase ? text.toUpperCase() : text.toLowerCase()
}

const UNAVAILABLE_RECHECK_MS = 5_000
let unavailableDirectory = ''
let unavailableUntil = 0

function fileReady(path: string): boolean {
  try {
    return statSync(path).size > 0
  } catch {
    return false
  }
}

export function isCaptchaOcrAvailable(): boolean {
  // 只 stat 不读内容：模型 13.6MB，验证码守望循环每 1.6 秒调用一次，
  // 读整份文件会持续占用主进程事件循环。失败结果缓存 5 秒，
  // 成功结果不缓存，删除/替换模型后下一次调用立刻能反映出来。
  const directory = ocrDirectory()
  const now = Date.now()
  if (directory === unavailableDirectory && now < unavailableUntil) return false
  const available =
    fileReady(join(directory, MODEL_FILE)) && fileReady(join(directory, ORT_FILE))
  if (!available) {
    unavailableDirectory = directory
    unavailableUntil = now + UNAVAILABLE_RECHECK_MS
  }
  return available
}
