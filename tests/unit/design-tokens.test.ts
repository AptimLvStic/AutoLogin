import { readFileSync } from 'node:fs'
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
 * 设计系统（2026-12-02）要求：字号/行高/圆角/间距只能走令牌，语义色必须带 fg/bg/border 三件套。
 * 这些断言防止后续改动把裸数值加回来。
 */
describe('design tokens', () => {
  it('defines the type scale used by the UI', () => {
    for (const token of [
      '--text-badge: 10px',
      '--text-caption: 12px',
      '--text-body-s: 13px',
      '--text-body: 14px',
      '--text-title-s: 16px',
      '--text-title-m: 20px',
      '--text-title-l: 26px',
      '--text-display: 32px',
      '--text-hero: 40px'
    ]) {
      expect(css).toContain(token)
    }
  })

  it('keeps line heights on the six-step scale', () => {
    const allowed = new Set(['1', '1.25', '1.3', '1.4', '1.45', '1.5', '1.55'])
    const raw = declarations('line-height').filter((value) => /^[\d.]+$/.test(value))
    expect(raw.filter((value) => !allowed.has(value))).toEqual([])
    for (const token of ['--leading-title: 1.25', '--leading-block: 1.3', '--leading-card: 1.4']) {
      expect(css).toContain(token)
    }
    for (const token of ['--leading-body: 1.55', '--leading-aux: 1.5', '--leading-label: 1.45']) {
      expect(css).toContain(token)
    }
  })

  it('keeps radii on the four-step scale', () => {
    const raw = declarations('border-radius')
    const offenders = raw.filter((value) =>
      value
        .split(/\s+/)
        .some((part) => /^\d+px$/.test(part) && part !== '999px')
    )
    expect(offenders).toEqual([])
  })

  it('defines the 4pt spacing grid and density heights', () => {
    for (const token of [
      '--space-1: 4px',
      '--space-2: 8px',
      '--space-3: 12px',
      '--space-4: 16px',
      '--space-6: 24px',
      '--space-8: 32px',
      '--space-12: 48px',
      '--density-compact: 40px',
      '--density-regular: 48px',
      '--density-loose: 56px'
    ]) {
      expect(css).toContain(token)
    }
  })

  it('gives every semantic colour a fg / bg / border triplet', () => {
    for (const name of ['danger', 'success', 'warning', 'accent', 'neutral-soft']) {
      for (const suffix of ['fg', 'bg', 'border']) {
        expect(css).toContain(`--${name}-${suffix}:`)
      }
    }
  })

  it('defines the shared state recipes once', () => {
    for (const token of [
      '--state-hover-bg: color-mix(in srgb, var(--ink) 5%, transparent)',
      '--state-pressed-bg: color-mix(in srgb, var(--ink) 9%, transparent)',
      '--state-selected-bg: color-mix(in srgb, var(--accent) 8%, transparent)',
      '--state-selected-bar: inset 2px 0 0 var(--accent)',
      '--state-disabled-opacity: 0.4'
    ]) {
      expect(css).toContain(token)
    }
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
