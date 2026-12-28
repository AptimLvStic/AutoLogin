export const LEDGER_FIELDS = [
  'siteName', 'startUrl', 'username', 'password', 'siteGroup', 'autoSubmit', 'favorite'
] as const

export const REQUIRED_LEDGER_FIELDS = ['siteName', 'startUrl', 'username'] as const

export type LedgerField = (typeof LEDGER_FIELDS)[number]
export type LedgerColumns = Partial<Record<LedgerField, number>>

export interface LedgerSheet {
  name: string
  headerRow: number
  headers: string[]
  signature: string
  suggested: LedgerColumns
  ambiguous: LedgerField[]
}

export interface LedgerMapping {
  sheet: number
  columns: LedgerColumns
}
