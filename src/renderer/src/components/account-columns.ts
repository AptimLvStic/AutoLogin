export type AccountColumnSizing = 'content' | 'window' | 'manual'
export const ACCOUNT_COLUMN_KEYS = ['username', 'group', 'updated', 'url'] as const
export type AccountColumnKey = (typeof ACCOUNT_COLUMN_KEYS)[number]
// 窗口变窄时按此顺序收起可选列，始终保留「站点」与「操作」两列。
const ACCOUNT_COLUMN_FIT_PRIORITY: AccountColumnKey[] = ['url', 'group', 'updated', 'username']
export type AccountColumnResizeKey = 'site' | AccountColumnKey | 'actions'

export const ACCOUNT_COLUMN_DEFAULT_WIDTHS: Record<AccountColumnResizeKey, number> = {
  site: 250,
  username: 150,
  group: 90,
  updated: 96,
  url: 180,
  actions: 128
}
export const ACCOUNT_COLUMN_MIN_WIDTHS: Record<AccountColumnResizeKey, number> = {
  site: 90,
  username: 58,
  group: 40,
  updated: 54,
  url: 68,
  actions: 84
}


export const ACCOUNT_COLUMN_TRACKS = {
  wide: {
    checkbox: '22px',
    site: 'minmax(132px, 1.45fr)',
    username: 'minmax(72px, 0.9fr)',
    group: 'minmax(82px, 0.62fr)',
    // 「最后更新」是整列最短的可读单元：14px 字号下中文约 97px、120% 字号中文约
    // 117px、英文约 121px、"2023-12-10 15:30" 约 110px。给 128px 下限并允许随实际
    // 文本增长（max-content），「适应窗口」模式下不再截断日期。
    updated: 'minmax(128px, max-content)',
    url: 'minmax(120px, 0.9fr)',
    actions: 'max-content'
  },
  medium: {
    checkbox: '20px',
    site: 'minmax(124px, 1.35fr)',
    username: 'minmax(68px, 0.88fr)',
    group: 'minmax(72px, 0.62fr)',
    updated: 'minmax(128px, max-content)',
    url: 'minmax(104px, 0.85fr)',
    actions: 'max-content'
  },
  compact: {
    checkbox: '20px',
    site: 'minmax(112px, 1.25fr)',
    username: 'minmax(60px, 0.78fr)',
    group: 'minmax(56px, 0.58fr)',
    updated: 'minmax(128px, max-content)',
    url: 'minmax(90px, 0.78fr)',
    actions: 'max-content'
  },
  narrow: {
    checkbox: '18px',
    site: 'minmax(96px, 1.2fr)',
    username: 'minmax(52px, 0.72fr)',
    group: 'minmax(48px, 0.52fr)',
    updated: 'minmax(128px, max-content)',
    url: 'minmax(70px, 0.72fr)',
    actions: 'max-content'
  }
} as const

export type AccountColumnTrackKey = keyof (typeof ACCOUNT_COLUMN_TRACKS)['wide']

export function accountColumnDensityForWidth(
  width: number
): keyof typeof ACCOUNT_COLUMN_TRACKS {
  if (width > 1180) return 'wide'
  if (width > 1040) return 'medium'
  if (width > 620) return 'compact'
  return 'narrow'
}

function accountColumnTrackMinimum(track: string): number {
  if (track === 'max-content') return 0
  const minmax = /minmax\(\s*(\d+(?:\.\d+)?)px/i.exec(track)
  if (minmax) return Number(minmax[1])
  const fixed = /^(\d+(?:\.\d+)?)px$/i.exec(track.trim())
  return fixed ? Number(fixed[1]) : 0
}

export function accountWindowColumnMinimum(
  key: AccountColumnTrackKey,
  track: string,
  fitContentWidths: Record<AccountColumnResizeKey, number>
): number {
  if (key === 'actions') return Math.max(112, fitContentWidths.actions)
  if (key === 'group') return Math.max(120, fitContentWidths.group)
  if (key === 'site' || key === 'username') {
    return Math.max(accountColumnTrackMinimum(track), fitContentWidths[key])
  }
  if (key === 'updated') {
    return Math.max(accountColumnTrackMinimum(track), fitContentWidths.updated)
  }
  return accountColumnTrackMinimum(track)
}

export function fittedAccountColumns(
  visibleColumns: Set<AccountColumnKey>,
  availableWidth: number,
  fitContentWidths: Record<AccountColumnResizeKey, number>
): Set<AccountColumnKey> {
  const columns = new Set(visibleColumns)
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return columns
  const tracks = ACCOUNT_COLUMN_TRACKS[accountColumnDensityForWidth(availableWidth)]
  const requiredWidth = (keys: Set<AccountColumnKey>): number => {
    const cells: AccountColumnTrackKey[] = [
      'checkbox',
      'site',
      ...keys,
      'actions'
    ]
    const minimum = cells.reduce((total, key) => {
      if (key === 'checkbox') return total + Number.parseFloat(tracks.checkbox)
      if (key === 'actions') return total + ACCOUNT_COLUMN_MIN_WIDTHS.actions
      return total + accountWindowColumnMinimum(key, tracks[key], fitContentWidths)
    }, 0)
    // 左右内边距 32px + 安全余量 24px（表头右缩进与滚动条占位）+ 列间距 12px。
    return minimum + 32 + 24 + 12 * (cells.length - 1)
  }
  while (columns.size > 0 && requiredWidth(columns) > availableWidth) {
    const drop = ACCOUNT_COLUMN_FIT_PRIORITY.find((key) => columns.has(key))
    if (!drop) break
    columns.delete(drop)
  }
  return columns
}

export function accountColumnTemplate(
  visibleColumns: Set<AccountColumnKey>,
  columnOrder: readonly AccountColumnKey[],
  density: keyof typeof ACCOUNT_COLUMN_TRACKS,
  sizing: AccountColumnSizing,
  manualWidths: Record<AccountColumnResizeKey, number>,
  fitContentWidths: Record<AccountColumnResizeKey, number>
): string {
  if (sizing === 'content') {
    return [
      '22px',
      `${fitContentWidths.site}px`,
      ...columnOrder.filter((key) => visibleColumns.has(key)).map(
        (key) => `${fitContentWidths[key]}px`
      ),
      `${fitContentWidths.actions}px`
    ].join(' ')
  }
  const tracks = ACCOUNT_COLUMN_TRACKS[density]
  if (sizing === 'manual') {
    return [
      tracks.checkbox,
      `${manualWidths.site}px`,
      ...columnOrder.filter((key) => visibleColumns.has(key)).map(
        (key) => `${manualWidths[key]}px`
      ),
      `${manualWidths.actions}px`
    ].join(' ')
  }
  return [
    tracks.checkbox,
    tracks.site.replace(/\d+px/, `${accountWindowColumnMinimum('site', tracks.site, fitContentWidths)}px`),
    ...columnOrder.filter((key) => visibleColumns.has(key)).map(
      (key) => {
        const minimum = accountWindowColumnMinimum(key, tracks[key], fitContentWidths)
        if (key === 'group') return `minmax(${minimum}px, 0.62fr)`
        if (key === 'username' || key === 'updated') return `${minimum}px`
        return tracks[key]
      }
    ),
    `${accountWindowColumnMinimum('actions', tracks.actions, fitContentWidths)}px`
  ].join(' ')
}

export function normalizeAccountColumnOrder(value: unknown): AccountColumnKey[] {
  const valid = Array.isArray(value)
    ? value.filter(
        (entry): entry is AccountColumnKey =>
          typeof entry === 'string' &&
          ACCOUNT_COLUMN_KEYS.includes(entry as AccountColumnKey)
      )
    : []
  return [
    ...new Set(valid),
    ...ACCOUNT_COLUMN_KEYS.filter((key) => !valid.includes(key))
  ]
}

export function measureAccountColumnWidths(
  header: HTMLElement,
  rows: HTMLElement[],
  visibleColumns: Set<AccountColumnKey>
): Record<AccountColumnResizeKey, number> {
  const widths = { ...ACCOUNT_COLUMN_DEFAULT_WIDTHS }
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:fixed;left:-10000px;top:0;display:flex;flex-direction:column;align-items:flex-start;width:max-content;visibility:hidden;pointer-events:none;'
  document.body.append(probe)

  const measure = (source: HTMLElement | null): number => {
    if (!source) return 0
    const clone = source.cloneNode(true) as HTMLElement
    clone
      .querySelectorAll('.account-column-resizer')
      .forEach((node) => node.remove())
    clone.style.cssText =
      'display:flex;width:max-content;min-width:0;max-width:none;align-items:center;'
    const name = clone.querySelector<HTMLElement>('.account-name-line strong')
    if (name) {
      name.style.cssText = 'width:max-content;min-width:max-content;max-width:none;flex-shrink:0;'
    }
    const row = source.parentElement?.cloneNode(false) as HTMLElement | undefined
    if (!row) return 0
    row.style.cssText = 'display:block;width:max-content;min-width:0;max-width:none;'
    row.append(clone)
    probe.append(row)
    const width = clone.getBoundingClientRect().width
    const displayedName = source.querySelector<HTMLElement>('.account-name-line strong')
    const expandedSiteWidth = displayedName && displayedName.scrollWidth > displayedName.clientWidth
      ? source.clientWidth + displayedName.scrollWidth - displayedName.clientWidth
      : 0
    row.remove()
    return Math.max(width, expandedSiteWidth)
  }

  try {
    for (const key of ['site', ...ACCOUNT_COLUMN_KEYS, 'actions'] as const) {
      if (key !== 'site' && key !== 'actions' && !visibleColumns.has(key)) {
        continue
      }
      const cells = [
        header.querySelector<HTMLElement>(`[data-column-key="${key}"]`),
        ...rows.map((row) =>
          row.querySelector<HTMLElement>(`[data-column-key="${key}"]`)
        )
      ]
      const contentWidth = Math.max(0, ...cells.map(measure))
      const horizontalRoom = key === 'actions' ? 8 : 18
      widths[key] = Math.max(
        ACCOUNT_COLUMN_MIN_WIDTHS[key],
        key === 'group'
          ? Math.ceil(contentWidth + horizontalRoom)
          : Math.min(520, Math.ceil(contentWidth + horizontalRoom))
      )
    }
  } finally {
    probe.remove()
  }

  return widths
}
