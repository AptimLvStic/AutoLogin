import { app, net } from '../tauri/backend-runtime'
import { readLimitedResponse } from './limited-response'

const SITE_ICON_MAX_BYTES = 512 * 1024
const PAGE_ICON_SCAN_MAX_BYTES = 1024 * 1024

export async function fetchSiteIcon(
  pageUrl: string,
  normalizeUrl: (value: string) => string,
  isHttpUrl: (value: string) => boolean,
  externalSignal?: AbortSignal
): Promise<string> {
  const startUrl = new URL(normalizeUrl(pageUrl))
  const controller = new AbortController()
  const abortFromExternal = (): void => controller.abort()
  if (externalSignal?.aborted) {
    controller.abort()
  } else {
    externalSignal?.addEventListener('abort', abortFromExternal, { once: true })
  }
  const timer = setTimeout(() => controller.abort(), 10_000)
  timer.unref()
  const candidates = new Set<string>()
  try {
    let pageBaseUrl = startUrl.toString()
    try {
      const pageResponse = await net.fetch(startUrl.toString(), {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'User-Agent': `AutoLogin/${app.getVersion()}`
        },
        signal: controller.signal
      })
      if (pageResponse.url && isHttpUrl(pageResponse.url)) {
        pageBaseUrl = pageResponse.url
      }
      const contentType = pageResponse.headers.get('content-type') ?? ''
      const contentLength = Number(pageResponse.headers.get('content-length') ?? 0)
      if (
        pageResponse.ok &&
        contentType.toLowerCase().includes('html') &&
        (!Number.isFinite(contentLength) || contentLength <= PAGE_ICON_SCAN_MAX_BYTES)
      ) {
        const htmlBuffer = await readLimitedResponse(pageResponse.body, PAGE_ICON_SCAN_MAX_BYTES)
        if (htmlBuffer.byteLength <= PAGE_ICON_SCAN_MAX_BYTES) {
          const html = new TextDecoder().decode(htmlBuffer)
          for (const iconUrl of extractDeclaredIconUrls(html, pageBaseUrl, isHttpUrl)) {
            candidates.add(iconUrl)
          }
        }
      } else {
        await pageResponse.body?.cancel().catch(() => undefined)
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') throw error
    }

    candidates.add(new URL('/favicon.ico', pageBaseUrl).toString())
    candidates.add(new URL('/apple-touch-icon.png', pageBaseUrl).toString())

    for (const candidate of [...candidates].slice(0, 6)) {
      if (!isHttpUrl(candidate)) continue
      try {
        const response = await net.fetch(candidate, {
          headers: {
            Accept: 'image/avif,image/webp,image/png,image/svg+xml,image/x-icon,image/*,*/*;q=0.8',
            'User-Agent': `AutoLogin/${app.getVersion()}`
          },
          signal: controller.signal
        })
        if (!response.ok) continue
        const contentLength = Number(response.headers.get('content-length') ?? 0)
        if (Number.isFinite(contentLength) && contentLength > SITE_ICON_MAX_BYTES) {
          await response.body?.cancel().catch(() => undefined)
          continue
        }
        const mime = resolveIconMime(
          response.headers.get('content-type'),
          response.url || candidate
        )
        if (!mime) {
          await response.body?.cancel().catch(() => undefined)
          continue
        }
        const iconBuffer = await readLimitedResponse(response.body, SITE_ICON_MAX_BYTES)
        if (iconBuffer.byteLength === 0 || iconBuffer.byteLength > SITE_ICON_MAX_BYTES) {
          continue
        }
        return `data:${mime};base64,${iconBuffer.toString('base64')}`
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') throw error
      }
    }
  } catch (error) {
    if (externalSignal?.aborted) {
      throw new Error('已中断获取网站图标')
    }
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('获取站点图标超时，请稍后重试或上传本地图片')
    }
    throw new Error('无法从该站点获取图标，请上传本地图片')
  } finally {
    clearTimeout(timer)
    externalSignal?.removeEventListener('abort', abortFromExternal)
  }
  throw new Error('该站点没有可用的图标，请上传本地图片')
}

function extractDeclaredIconUrls(
  html: string,
  baseUrl: string,
  isHttpUrl: (value: string) => boolean
): string[] {
  const results: string[] = []
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = readHtmlAttribute(tag, 'rel')?.trim().toLowerCase() ?? ''
    if (!/(?:^|\s)(?:icon|apple-touch-icon(?:-precomposed)?)(?:\s|$)/i.test(rel)) {
      continue
    }
    const href = readHtmlAttribute(tag, 'href')
      ?.replaceAll('&amp;', '&')
      .replaceAll('&quot;', '"')
      .trim()
    if (!href) continue
    try {
      const resolved = new URL(href, baseUrl).toString()
      if (isHttpUrl(resolved) && !results.includes(resolved)) results.push(resolved)
    } catch {
      // Ignore malformed icon links and continue with favicon fallbacks.
    }
  }
  return results
}

function readHtmlAttribute(tag: string, name: string): string | null {
  const match = tag.match(
    new RegExp(`\\b${name}\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))`, 'i')
  )
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null
}

function resolveIconMime(contentType: string | null, url: string): string | null {
  const normalized = contentType?.split(';')[0]?.trim().toLowerCase() ?? ''
  if (normalized.startsWith('image/')) return normalized
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    if (pathname.endsWith('.svg')) return 'image/svg+xml'
    if (pathname.endsWith('.png')) return 'image/png'
    if (pathname.endsWith('.webp')) return 'image/webp'
    if (pathname.endsWith('.gif')) return 'image/gif'
    if (pathname.endsWith('.jpg') || pathname.endsWith('.jpeg')) return 'image/jpeg'
    if (pathname.endsWith('.ico')) return 'image/x-icon'
  } catch {
    return null
  }
  return null
}
