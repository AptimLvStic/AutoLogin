import { readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const stylesRoot = resolve(process.cwd(), 'src', 'renderer', 'src')
const entryCss = readFileSync(resolve(stylesRoot, 'styles.css'), 'utf8')
// styles.css is now an @import manifest; concatenate the modules in cascade order so the
// assertions below keep covering every rule exactly as before the split.
const css = [...entryCss.matchAll(/@import\s+'\.\/styles\/([^']+)';/g)]
  .map((match) => readFileSync(resolve(stylesRoot, 'styles', match[1]!), 'utf8'))
  .join('\n')
const declarations = (property: string): string[] => {
  const pattern = new RegExp(`(?<![-\\w])${property}:\\s*([^;{}]+);`, 'g')
  return [...css.matchAll(pattern)].map((match) => match[1]!.trim())
}

/**
 * 共享设计令牌约定。
 * 这些断言防止后续改动把裸数值加回来。
 */
describe('design tokens', () => {
  it('keeps literal hex colors in the token stylesheet', () => {
    const offenders = readdirSync(stylesRoot, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.endsWith('.css') && entry.name !== '00-tokens.css')
      .flatMap((entry) => {
        const source = readFileSync(resolve(entry.parentPath, entry.name), 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
        return [...source.matchAll(/#[\da-fA-F]{3,8}\b/g)].map((match) => `${entry.name}: ${match[0]}`)
      })
    expect(offenders).toEqual([])
  })

  it('defines the type scale used by the UI', () => {
    for (const token of [
      '--al-text-2xs: 11px',
      '--al-text-xs: 12px',
      '--al-text-sm: 13px',
      '--al-text-base: 14px',
      '--al-text-lg: 16px',
      '--al-text-xl: 20px',
      '--al-text-2xl: 26px',
      '--al-text-3xl: 32px',
      '--al-text-4xl: 40px'
    ]) {
      expect(css).toContain(token)
    }
  })

  it('keeps line heights on the shared scale', () => {
    const allowed = new Set(['1', '1.25', '1.3', '1.4', '1.45', '1.5', '1.55'])
    const raw = declarations('line-height').filter((value) => /^[\d.]+$/.test(value))
    expect(raw.filter((value) => !allowed.has(value))).toEqual([])
    for (const token of ['--al-leading-tight: 1.2', '--al-leading-snug: 1.4', '--al-leading-base: 1.55', '--al-leading-loose: 1.7']) {
      expect(css).toContain(token)
    }
  })

  it('keeps radii on the shared scale', () => {
    const raw = declarations('border-radius')
    const offenders = raw.filter((value) =>
      value
        .split(/\s+/)
        .some((part) => /^\d+px$/.test(part) && part !== '999px')
    )
    expect(offenders).toEqual([])
  })

  it('defines the spacing scale and density heights', () => {
    for (const size of [2, 4, 6, 8, 12, 16, 24, 32, 48]) {
      expect(css).toContain(`--al-space-${size}: ${size}px`)
    }
    expect(css).toContain('--al-row-h-compact: 40px')
    expect(css).toContain('--al-row-h-regular: 48px')
    expect(css).toContain('--al-row-h-loose: 56px')
  })

  it('defines complete semantic color roles for light and dark', () => {
    for (const name of ['danger', 'success', 'warning', 'info']) {
      for (const suffix of ['', '-bg', '-border', '-strong', '-on']) {
        const definitions = css.match(new RegExp(`--al-${name}${suffix}:`, 'g'))
        expect(definitions).toHaveLength(2)
      }
    }
  })

  it('defines the shared state recipes once', () => {
    for (const token of [
      '--al-bg-hover: rgba(16, 24, 40, 0.04)',
      '--al-bg-active: rgba(16, 24, 40, 0.07)',
      '--al-accent-subtle: #EEF0FF',
      '--state-selected-bar: inset 2px 0 0 var(--al-accent)',
      '--state-disabled-opacity: 0.4'
    ]) {
      expect(css).toContain(token)
    }
  })

  it('keeps loading feedback rotating clockwise once per second', () => {
    expect(css).toMatch(/\.spin,\s*\.lucide-loader-circle/)
    expect(css).toContain('animation: spin 1s linear infinite')
    expect(css).toContain('button:has(.lucide-loader-circle)')
    expect(css).toContain('cursor: wait')
    expect(css).not.toContain('animation-duration: 2400ms')
    expect(css).toContain("@keyframes spin")
  })

  it('never fades disabled controls by an ad-hoc amount', () => {
    const opacity = [...css.matchAll(/:disabled[^{}]*\{[^{}]*opacity:\s*([^;]+);/g)].map((m) =>
      m[1]!.trim()
    )
    expect(opacity.filter((value) => value !== 'var(--state-disabled-opacity)' && value !== '1')).toEqual(
      []
    )
  })
})
