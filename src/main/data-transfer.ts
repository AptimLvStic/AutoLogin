import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { parse } from 'csv-parse/sync'
import {
  Consts,
  CryptoEngine,
  Kdbx,
  KdbxCredentials,
  KdbxEntry,
  KdbxGroup,
  ProtectedValue
} from 'kdbxweb'
import { argon2d, argon2id } from 'hash-wasm'
import {
  decryptBufferWithPassword,
  detectEnvelopeFormat,
  type ExportEnvelopeFormat
} from './vault'
import {
  DEFAULT_ACCOUNT_TAB_ID,
  GROUP_PATH_MAX_LENGTH,
  GROUP_PATH_SEPARATOR
} from '@shared/types'
import { escapeCsvCell } from '@shared/csv'
import { databaseFileNameFor } from '@shared/database-files'
import { groupLevel, normalizeGroupPath } from '@shared/group-tree'
import { accountTagsFromValues } from '@shared/tags'
import { LEDGER_FIELDS, REQUIRED_LEDGER_FIELDS, type LedgerField, type LedgerMapping, type LedgerSheet } from '@shared/ledger-import'
import { LEDGER_HEADER_SCAN_ROWS, MAX_LEDGER_COLUMNS, MAX_LEDGER_ROWS, readLedgerWorkbook, type LedgerTable } from './ledger-workbook'
import type {
  AccountTab,
  AccountTabSource,
  DataImportResult,
  GroupDefinition,
  ImportPreview,
  ImportMissingField,
  ImportSkipDetail,
  LoginBrowser,
  Site,
  StoredAccount,
  VaultData
} from '@shared/types'

const MAX_IMPORT_BYTES = 50 * 1024 * 1024
const MAX_IMPORT_ROWS = 1_000

export const CSV_TEMPLATE_HEADERS = [
  '站点名称',
  '登录地址',
  '分组',
  '用户名',
  '密码',
  '自动提交'
] as const

export const CSV_TEMPLATE = [
  '# AutoLogin CSV 导入模板',
  '# 必填列：站点名称、登录地址（http/https）、用户名、密码',
  '# 分组格式：父分组 / 子分组；斜杠两侧空格可省略',
  '# 每一行代表一个账号；以 # 开头的行会被忽略。',
  CSV_TEMPLATE_HEADERS.map(escapeCsvCell).join(','),
  '"示例站点","https://example.com/login","示例父组 / 示例子组","name@example.com","replace-me","true"'
].join('\r\n')

const CSV_HEADER_ALIASES: Record<string, string> = {
  sitename: 'siteName',
  '站点名称': 'siteName',
  // 导出报表用的表头是「站点」，再导入回来时也得认，否则自己导出的 CSV 自己读不进来。
  '站点': 'siteName',
  starturl: 'startUrl',
  '登录地址': 'startUrl',
  sitegroup: 'siteGroup',
  '分组': 'siteGroup',
  username: 'username',
  '用户名': 'username',
  password: 'password',
  '密码': 'password',
  autosubmit: 'autoSubmit',
  '自动提交': 'autoSubmit',
  favorite: 'favorite',
  '收藏': 'favorite',
  // 导出报表会带上「备注」「最近使用」，它们不是可导入字段，认下来当未知列忽略即可。
  '备注': 'note'
}

const LEDGER_HEADER_ALIASES: Record<string, LedgerField> = {
  系统名称: 'siteName', 应用名称: 'siteName', 系统: 'siteName', 網站名稱: 'siteName',
  站點名稱: 'siteName', 网站名称: 'siteName', 网站: 'siteName', title: 'siteName',
  访问地址: 'startUrl', 系统地址: 'startUrl', 登录链接: 'startUrl', 网址: 'startUrl', 登录url: 'startUrl',
  登入位址: 'startUrl', 登入地址: 'startUrl', url: 'startUrl', website: 'startUrl',
  登录账号: 'username', 登录帐号: 'username', 账号: 'username', 帐号: 'username',
  使用者名稱: 'username', 帳號: 'username', 用户账号: 'username', login: 'username',
  登录密码: 'password', 管理密码: 'password', 账号密码: 'password', 口令: 'password',
  登入密碼: 'password', 密碼: 'password', pwd: 'password',
  系统分类: 'siteGroup', 类别: 'siteGroup', 分类: 'siteGroup', 分組: 'siteGroup',
  category: 'siteGroup', group: 'siteGroup'
}

export interface ImportedLoginCandidate {
  siteName: string
  startUrl: string
  siteGroup?: string
  username: string
  password: string
  missingFields: ImportMissingField[]
  autoSubmit: boolean
  favorite: boolean
  rowNumber: number
}

export interface ParsedImport {
  candidates: ImportedLoginCandidate[]
  warnings: string[]
  skipped: number
  skipDetails: ImportSkipDetail[]
}

let argon2Configured = false

export interface CsvFileInspection {
  encrypted: boolean
  size: number
  fingerprint: string
  sheets?: LedgerSheet[]
}

export async function inspectCsvFile(path: string): Promise<CsvFileInspection> {
  const buffer = await readBoundedFile(path)
  const encrypted = envelopeFormatOfBuffer(buffer) === 'autologin-csv'
  return {
    encrypted,
    size: buffer.byteLength,
    fingerprint: createHash('sha256').update(buffer).digest('hex'),
    sheets: encrypted ? undefined : readLedgerTables(path, buffer).map(describeLedgerSheet)
  }
}

export async function parseCsvImport(
  path: string,
  password?: string,
  mapping?: LedgerMapping,
  fingerprint?: string,
  defaultAutoSubmit = true
): Promise<ParsedImport> {
  const buffer = await readBoundedFile(path)
  if (fingerprint && createHash('sha256').update(buffer).digest('hex') !== fingerprint) {
    throw new Error('台账文件已变更，请重新选择后再导入')
  }
  if (envelopeFormatOfBuffer(buffer) === 'autologin-csv') {
    if (!password) {
      throw new Error('该 CSV 文件已加密，请输入导出时设置的密码')
    }
    let plaintext: Buffer
    try {
      plaintext = await decryptBufferWithPassword(
        buffer.toString('utf8'),
        password,
        'autologin-csv'
      )
    } catch (error) {
      if (error instanceof Error && error.message.includes('密码不正确')) {
        throw new Error('CSV 解密失败：密码不正确或文件已损坏')
      }
      throw error
    }
    return parseLedgerTable(readCsvLedger(plaintext), undefined, defaultAutoSubmit)
  }
  const table = readLedgerTables(path, buffer)[mapping?.sheet ?? 0]
  if (!table) throw new Error('请选择有效的工作表')
  return parseLedgerTable(table, mapping, defaultAutoSubmit)
}

function envelopeFormatOfBuffer(buffer: Buffer): ExportEnvelopeFormat | null {
  if (buffer.length === 0 || buffer[0] !== 0x7b) {
    return null
  }
  return detectEnvelopeFormat(buffer.subarray(0, 256).toString('utf8'))
}

function readCsvLedger(buffer: Buffer): LedgerTable {
  const text = stripCsvCommentLines(decodeCsvBuffer(buffer))
  for (const delimiter of [',', '\t', ';']) {
    try {
      const rows = parse(text, {
        delimiter, bom: true, skip_empty_lines: true, trim: true,
        relax_quotes: true, to: MAX_LEDGER_ROWS + 2
      }) as string[][]
      if ((rows[0]?.length ?? 0) > 1) return { name: '', rows, firstRow: 1 }
    } catch {
      continue
    }
  }
  throw new Error('无法解析 CSV 台账，请检查表头、分隔符和每行列数')
}

function readLedgerTables(path: string, buffer: Buffer): LedgerTable[] {
  const extension = extname(path).toLowerCase()
  if (extension === '.xlsx' || extension === '.xls') {
    const tables = readLedgerWorkbook(buffer, extension)
    if (tables.length === 0) throw new Error('工作簿没有可导入的数据')
    return tables
  }
  return [readCsvLedger(buffer)]
}

function ledgerFieldOf(cell: string): string | undefined {
  const normalized = cell.normalize('NFKC').toLowerCase().replace(/[\s_-]+/g, '')
  if (Object.hasOwn(CSV_HEADER_ALIASES, normalized)) return CSV_HEADER_ALIASES[normalized]
  return Object.hasOwn(LEDGER_HEADER_ALIASES, normalized) ? LEDGER_HEADER_ALIASES[normalized] : undefined
}

function describeLedgerSheet(table: LedgerTable): LedgerSheet {
  const firstNonEmpty = table.rows.findIndex((row) => row.some((cell) => cell.trim()))
  const detectedHeader = table.name ? table.rows.slice(0, LEDGER_HEADER_SCAN_ROWS).findIndex((row) => {
    const fields = new Set(row.map(ledgerFieldOf))
    return REQUIRED_LEDGER_FIELDS.every((field) => fields.has(field))
  }) : -1
  const headerIndex = detectedHeader >= 0 ? detectedHeader : firstNonEmpty
  const row = table.rows[headerIndex]
  if (!row || row.length > MAX_LEDGER_COLUMNS) throw new Error('台账需要有效表头且最多支持 128 列')
  const headers = row.map((cell) => cell.trim().slice(0, 120))
  const fields = headers.map(ledgerFieldOf)
  const suggested: LedgerSheet['suggested'] = {}
  const ambiguous: LedgerField[] = []
  for (const field of LEDGER_FIELDS) {
    const index = fields.indexOf(field)
    if (index === -1) continue
    if (index === fields.lastIndexOf(field)) suggested[field] = index
    else ambiguous.push(field)
  }
  return {
    name: table.name, headerRow: headerIndex + table.firstRow, headers, suggested, ambiguous,
    signature: createHash('sha256').update(JSON.stringify(headers)).digest('hex')
  }
}

function parseLedgerTable(
  table: LedgerTable,
  mapping: LedgerMapping | undefined,
  defaultAutoSubmit: boolean
): ParsedImport {
  const { headerRow, headers, suggested, ambiguous } = describeLedgerSheet(table)
  if (!mapping && ambiguous.length) throw new Error('台账有多个候选列，请确认列映射')
  const columns = mapping?.columns ?? suggested
  const indexes = Object.values(columns)
  if (indexes.some((index) => !Number.isInteger(index) || index < 0 || index >= headers.length) ||
      new Set(indexes).size !== indexes.length) {
    throw new Error('请为每个字段选择不同的有效台账列')
  }
  if (REQUIRED_LEDGER_FIELDS.some((field) => columns[field] === undefined)) {
    throw new Error('请指定站点名称、登录地址和用户名对应的列')
  }
  const rows = table.rows.slice(headerRow - table.firstRow + 1)
  if (rows.length > MAX_LEDGER_ROWS) throw new Error(`单次最多导入 ${MAX_LEDGER_ROWS} 行账号`)

  const legacyFields = mapping ? [] : headers.map(ledgerFieldOf)
  const legacyAutoSubmit = legacyFields.indexOf('autoSubmit')
  const legacyFavorite = legacyFields.indexOf('favorite')
  const groupName = optionalGroup(mapping?.groupName)
  const candidates: ImportedLoginCandidate[] = []
  const warnings: string[] = []
  const skipDetails: ImportSkipDetail[] = []
  let skipped = 0

  rows.forEach((row, index) => {
    const record: Record<string, string | undefined> = {}
    for (const field of LEDGER_FIELDS) {
      const column = columns[field]
      if (column !== undefined) record[field] = row[column]
    }
    const rowNumber = headerRow + index + 1
    const siteName = clean(record.siteName)
    const rawUrl = clean(record.startUrl)
    const username = clean(record.username)
    const password = record.password ?? ''

    if (!siteName && !rawUrl && !username && !password) {
      return
    }
    const fields = classifyCandidateFields(siteName, rawUrl, username, password)
    if (fields.blockedReason) {
      skipped += 1
      warnings.push(`第 ${rowNumber} 行已跳过：${fields.blockedReason}`)
      skipDetails.push({
        rowNumber,
        title: siteName || `第 ${rowNumber} 行`,
        reason: fields.blockedReason
      })
      return
    }

    const normalizedUrl = rawUrl ? normalizeImportUrl(rawUrl) : ''
    const resolvedSiteName =
      siteName ||
      (normalizedUrl ? hostnameOf(normalizedUrl) : '') ||
      `第 ${rowNumber} 行`
    candidates.push({
      siteName: resolvedSiteName,
      startUrl: normalizedUrl,
      siteGroup: groupName ?? optionalGroup(record.siteGroup),
      username,
      password,
      missingFields: fields.missingFields,
      autoSubmit: parseBoolean(row[legacyAutoSubmit], defaultAutoSubmit),
      favorite: parseBoolean(row[legacyFavorite], false),
      rowNumber
    })
  })

  if (candidates.length === 0) {
    throw new Error(warnings[0] ?? 'CSV 中没有可导入的有效账号')
  }
  return { candidates, warnings, skipped, skipDetails }
}

export async function parseKdbxImport(
  path: string,
  password: string
): Promise<ParsedImport> {
  configureKdbxArgon2()
  const buffer = await readBoundedFile(path)
  const credentials = new KdbxCredentials(ProtectedValue.fromString(password))
  await credentials.ready

  let database: Kdbx
  try {
    database = await Kdbx.load(toArrayBuffer(buffer), credentials)
  } catch {
    throw new Error('无法解密此 KeePassXC 数据库，请检查主密码或数据库是否损坏')
  }

  const candidates: ImportedLoginCandidate[] = []
  const warnings: string[] = []
  const skipDetails: ImportSkipDetail[] = []
  let skipped = 0
  let rowNumber = 1

  const visit = (group: KdbxGroup): void => {
    if (
      group.uuid.equals(database.meta.recycleBinUuid) ||
      group.name?.toLocaleLowerCase() === 'recycle bin'
    ) {
      return
    }

    for (const entry of group.entries) {
      rowNumber += 1
      if (candidates.length >= MAX_IMPORT_ROWS) {
        throw new Error(`单次最多导入 ${MAX_IMPORT_ROWS} 条 KeePassXC 记录`)
      }
      const candidate = kdbxEntryToCandidate(entry, group, rowNumber)
      if (candidate.kind === 'skip') {
        skipped += 1
        warnings.push(candidate.warning)
        skipDetails.push(candidate.detail)
      } else {
        candidates.push(candidate.value)
      }
    }
    for (const child of group.groups) {
      visit(child)
    }
  }

  for (const root of database.groups) {
    visit(root)
  }

  if (candidates.length === 0) {
    throw new Error(
      warnings[0] ?? 'KeePassXC 数据库中没有可导入的记录'
    )
  }
  return { candidates, warnings, skipped, skipDetails }
}

export async function parseBookmarksImport(path: string): Promise<ParsedImport> {
  const buffer = await readBoundedFile(path)
  const text = decodeCsvBuffer(buffer)
  if (!/<DL\b/i.test(text)) {
    throw new Error('文件不是可识别的浏览器书签 HTML')
  }

  const candidates: ImportedLoginCandidate[] = []
  const warnings: string[] = []
  const skipDetails: ImportSkipDetail[] = []
  const folders: string[] = []
  let skipped = 0
  let rowNumber = 0
  const tokenPattern =
    /<H3\b[^>]*>([\s\S]*?)<\/H3>|<A\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/A>|<\/DL\s*>/gi

  for (const match of text.matchAll(tokenPattern)) {
    rowNumber += 1
    if (match[1] !== undefined) {
      const folder = sanitizeBookmarkText(match[1])
      if (folder) folders.push(folder)
      continue
    }
    if (match[0].toLocaleLowerCase().startsWith('</dl')) {
      if (folders.length > 0) folders.pop()
      continue
    }

    if (candidates.length >= MAX_IMPORT_ROWS) {
      throw new Error(`单次最多导入 ${MAX_IMPORT_ROWS} 个浏览器书签`)
    }
    const rawUrl = match[2]?.trim() ?? ''
    const title = sanitizeBookmarkText(match[3] ?? '').slice(0, 80)
    if (!isValidImportUrl(rawUrl)) {
      skipped += 1
      warnings.push(`第 ${rowNumber} 个书签已跳过：网址不是有效的 http/https 地址`)
      skipDetails.push({
        rowNumber,
        title: title || `第 ${rowNumber} 个书签`,
        reason: '网址不是有效的 http/https 地址'
      })
      continue
    }
    const siteName = (title || hostnameOf(rawUrl)).slice(0, 80)
    const siteGroup = folders
      .map((folder) => folder.slice(0, 20))
      .filter(Boolean)
      .join(GROUP_PATH_SEPARATOR)
      .slice(0, 80)
    candidates.push({
      siteName,
      startUrl: normalizeImportUrl(rawUrl),
      siteGroup: siteGroup || undefined,
      username: '',
      password: '',
      missingFields: [],
      autoSubmit: true,
      favorite: false,
      rowNumber
    })
  }

  if (candidates.length === 0) {
    throw new Error(warnings[0] ?? '浏览器书签文件中没有可导入的网站')
  }
  return { candidates, warnings, skipped, skipDetails }
}

export function mergeImportedLogins(
  vaultData: VaultData,
  source: Exclude<AccountTabSource, 'local'>,
  parsed: ParsedImport,
  tabId = DEFAULT_ACCOUNT_TAB_ID
): { data: VaultData; result: DataImportResult } {
  const data = structuredClone(vaultData)
  const warnings = [...parsed.warnings]
  const skipDetails = [...parsed.skipDetails]
  let skipped = parsed.skipped
  let sitesCreated = 0
  let accountsCreated = 0
  const groupPaths = new Set<string>()
  const now = new Date().toISOString()

  const tabSites = data.sites.filter((site) => site.tabId === tabId)
  const sitesByKey = new Map(
    tabSites.map((site) => [
      importedSiteKey(site.name, site.startUrl, site.group),
      site
    ] as const)
  )
  const namesByGroup = new Map<string, Set<string>>()
  const namesForGroup = (group?: string): Set<string> => {
    const key = group?.trim() || ''
    let names = namesByGroup.get(key)
    if (!names) {
      names = new Set(tabSites.filter((site) => (site.group?.trim() || '') === key).map((site) => normalizeSiteName(site.name)))
      namesByGroup.set(key, names)
    }
    return names
  }
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('导入目标标签页不存在')

  for (const candidate of parsed.candidates) {
    const key = importedSiteKey(candidate.siteName, candidate.startUrl, candidate.siteGroup)
    const takenSiteNames = namesForGroup(candidate.siteGroup)
    let site = sitesByKey.get(key)
    if (!site) {
      let siteName = candidate.siteName
      if (takenSiteNames.has(normalizeSiteName(siteName))) {
        siteName = uniqueImportedSiteName(siteName, takenSiteNames)
        warnings.push(
          `第 ${candidate.rowNumber} 条记录与已有站点“${candidate.siteName}”同名但登录地址不同，已导入为“${siteName}”`
        )
      }
      site = {
        id: randomUUID(),
        tabId,
        name: siteName,
        startUrl: candidate.startUrl,
        allowedOrigins: candidate.startUrl
          ? [new URL(candidate.startUrl).origin]
          : [],
        autoSubmit: candidate.autoSubmit,
        group: candidate.siteGroup,
        needsReview: candidate.missingFields.includes('startUrl') || undefined,
        createdAt: now,
        updatedAt: now
      }
      data.sites.push(site)
      sitesByKey.set(key, site)
      sitesByKey.set(importedSiteKey(siteName, candidate.startUrl, candidate.siteGroup), site)
      takenSiteNames.add(normalizeSiteName(siteName))
      sitesCreated += 1
    }
    if (candidate.siteGroup) groupPaths.add(candidate.siteGroup)

    const duplicate = data.accounts.some(
      (account) =>
        account.tabId === tabId &&
        account.siteId === site.id &&
        account.username.trim().toLocaleLowerCase() ===
          (candidate.username || '-').toLocaleLowerCase()
    )
    if (duplicate) {
      skipped += 1
      const reason = `站点“${site.name}”已存在相同用户名的账号`
      warnings.push(`第 ${candidate.rowNumber} 条记录已跳过：${reason}`)
      skipDetails.push({
        rowNumber: candidate.rowNumber,
        title: candidate.siteName,
        reason
      })
      continue
    }

    const account: StoredAccount = {
      id: randomUUID(),
      tabId,
      siteId: site.id,
      label: site.name,
      username: candidate.username || '-',
      needsUsername: candidate.missingFields.includes('username'),
      needsSecret: candidate.missingFields.includes('password'),
      password: candidate.password,
      credentialUpdatedAt: now,
      favorite: candidate.favorite,
      loginStrategy: 'auto',
      loginBrowser: defaultLoginBrowser(data),
      pureBrowserMode: data.settings.pureBrowserMode,
      sortOrder: data.accounts.filter((entry) => entry.tabId === tabId).length,
      createdAt: now,
      updatedAt: now
    }
    data.accounts.push(account)
    accountsCreated += 1
  }

  const groupStats = ensureImportedGroups(data, tabId, now)

  return {
    data,
    result: {
      source,
      tabId,
      tabName: tab.name,
      sitesCreated,
      accountsCreated,
      skipped,
      groupsCreated: groupStats.created,
      maxDepth: groupStats.maxDepth,
      groupPaths: [...groupPaths],
      skipDetails,
      warnings: warnings.slice(0, 30)
    }
  }
}

export function buildImportPreview(
  parsed: ParsedImport,
  source: ImportPreview['source'],
  fileName: string,
  token: string,
  options: { createsDatabase?: boolean } = {}
): ImportPreview {
  const candidates = parsed.candidates.map((candidate, index) => ({
    index,
    rowNumber: candidate.rowNumber,
    siteName: candidate.siteName,
    startUrl: candidate.startUrl,
    username: candidate.username,
    siteGroup: candidate.siteGroup,
    missingFields: [...candidate.missingFields],
    defaultSelected:
      !candidate.missingFields.includes('startUrl') &&
      !candidate.missingFields.includes('password')
  }))
  const readyCount = candidates.filter(
    (candidate) => candidate.missingFields.length === 0
  ).length
  return {
    token,
    source,
    fileName,
    readyCount,
    selectableCount: candidates.length - readyCount,
    blockedCount: parsed.skipped,
    candidates,
    skipDetails: [...parsed.skipDetails],
    warnings: [...parsed.warnings],
    createsDatabase: options.createsDatabase ?? false
  }
}

export function serializeTabCsv(data: VaultData, tabId: string, options: { spreadsheetSafe?: boolean } = {}): string {
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('导出标签页不存在')
  const sites = new Map(
    data.sites
      .filter((site) => site.tabId === tabId)
      .map((site) => [site.id, site] as const)
  )
  const rows = data.accounts
    .filter((account) => account.tabId === tabId)
    .sort((left, right) => (left.sortOrder ?? 0) - (right.sortOrder ?? 0))
    .map((account) => {
      const site = sites.get(account.siteId)
      if (!site) return null
      return [
        site.name,
        site.startUrl,
        site.group ?? '',
        account.username,
        account.password,
        String(site.autoSubmit)
      ]
        .map(options.spreadsheetSafe === false
          ? (value) => `"${value.replace(/"/g, '""')}"`
          : escapeCsvCell)
        .join(',')
    })
    .filter((row): row is string => row !== null)

  return `\uFEFF${[CSV_TEMPLATE_HEADERS.map(escapeCsvCell).join(','), ...rows].join('\r\n')}\r\n`
}

export async function serializeTabKdbx(
  data: VaultData,
  tabId: string,
  password: string
): Promise<ArrayBuffer> {
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('导出标签页不存在')
  const sites = new Map(
    data.sites
      .filter((site) => site.tabId === tabId)
      .map((site) => [site.id, site] as const)
  )
  configureKdbxArgon2()
  const credentials = new KdbxCredentials(ProtectedValue.fromString(password))
  await credentials.ready
  const database = Kdbx.create(credentials, tab.name)
  database.setKdf(Consts.KdfId.Argon2id)
  const root = database.getDefaultGroup()
  const groupCache = new Map<string, KdbxGroup>()

  const ensureGroup = (path: string | undefined): KdbxGroup => {
    if (!path?.trim()) return root
    const normalized = path.trim()
    const cached = groupCache.get(normalized)
    if (cached) return cached
    const segments = normalized
      .split(GROUP_PATH_SEPARATOR)
      .map((segment) => segment.trim())
      .filter(Boolean)
    let parent = root
    let currentPath = ''
    for (const segment of segments) {
      currentPath = currentPath
        ? `${currentPath}${GROUP_PATH_SEPARATOR}${segment}`
        : segment
      let group = groupCache.get(currentPath)
      if (!group) {
        group = database.createGroup(parent, segment)
        groupCache.set(currentPath, group)
      }
      parent = group
    }
    return parent
  }

  for (const account of data.accounts.filter((entry) => entry.tabId === tabId)) {
    const site = sites.get(account.siteId)
    if (!site) continue
    const group = ensureGroup(site.group)
    const entry = database.createEntry(group)
    entry.fields.set('Title', site.name)
    entry.fields.set('URL', site.startUrl)
    entry.fields.set('UserName', account.username)
    entry.fields.set('Password', ProtectedValue.fromString(account.password))
    entry.fields.set('Notes', '由 AutoLogin 导出')
  }

  return database.save()
}

/**
 * 只保留某个库的行，用于把这个库单独导出成 .autologin 配置。
 * 统一账号（identities）与收藏分组属于整个保险库，不随单库导出。
 */
export function serializeTabAutologinSnapshot(
  data: VaultData,
  tabId: string
): VaultData {
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('导出标签页不存在')
  return {
    schemaVersion: data.schemaVersion,
    tabs: [structuredClone(tab)],
    sites: data.sites
      .filter((site) => site.tabId === tabId)
      .map((site) => structuredClone(site)),
    accounts: data.accounts
      .filter((account) => account.tabId === tabId)
      .map((account) => structuredClone(account)),
    groupDefinitions: data.groupDefinitions
      .filter((group) => group.tabId === tabId)
      .map((group) => structuredClone(group)),
    deletedAccounts: data.deletedAccounts
      .filter((record) => record.tabId === tabId)
      .map((record) => structuredClone(record)),
    identities: [],
    favoriteGroups: [],
    settings: structuredClone(data.settings)
  }
}

export function serializeTabBookmarks(data: VaultData, tabId: string): string {
  const tab = data.tabs.find((entry) => entry.id === tabId)
  if (!tab) throw new Error('导出标签页不存在')
  const sites = new Map(
    data.sites
      .filter((site) => site.tabId === tabId)
      .map((site) => [site.id, site] as const)
  )
  const links = data.accounts
    .filter((account) => account.tabId === tabId)
    .map((account) => sites.get(account.siteId))
    .filter((site): site is NonNullable<typeof site> => Boolean(site))
    .map(
      (site) =>
        `    <DT><A HREF="${escapeHtmlAttribute(site.startUrl)}">${escapeHtmlText(site.name)}</A>`
    )
  return [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
    ...links,
    '</DL><p>',
    ''
  ].join('\r\n')
}

export function mergeAutologinSnapshot(
  current: VaultData,
  imported: VaultData,
  options: {
    preferredTabName?: string
    allowSuffixOnConflict?: boolean
  } = {}
): { data: VaultData; result: DataImportResult } {
  const data = structuredClone(current)
  const now = new Date().toISOString()
  const importedTabs = imported.tabs.filter(
    (tab) =>
      imported.accounts.some((account) => account.tabId === tab.id) ||
      imported.sites.some((site) => site.tabId === tab.id)
  )
  if (importedTabs.length === 0) {
    throw new Error('AutoLogin 配置文件中没有可导入的账号')
  }

  const takenNames = new Set(data.tabs.map((tab) => tab.name.toLocaleLowerCase()))
  let sitesCreated = 0
  let accountsCreated = 0
  let groupsCreated = 0
  const groupPaths = new Set<string>()
  let firstTab: AccountTab | null = null

  for (const sourceTab of importedTabs) {
    const baseName =
      (importedTabs.length === 1 && options.preferredTabName?.trim()
        ? options.preferredTabName
        : sourceTab.name.trim()) || 'AutoLogin 导入'
    let tabName = baseName
    let sequence = 2
    while (takenNames.has(tabName.toLocaleLowerCase())) {
      if (options.allowSuffixOnConflict === false) {
        throw new Error(`数据库“${baseName}”已在标签页中打开，未创建副本`)
      }
      const suffix = ` ${sequence}`
      tabName = `${baseName.slice(0, 40 - suffix.length).trimEnd()}${suffix}`
      sequence += 1
    }
    takenNames.add(tabName.toLocaleLowerCase())
    const targetTab: AccountTab = {
      id: randomUUID(),
      name: tabName,
      color: sourceTab.color,
      source: 'autologin',
      databaseFileName: databaseFileNameFor(tabName, '.autologin'),
      hidden: false,
      createdAt: now,
      updatedAt: now
    }
    data.tabs.push(targetTab)
    firstTab ??= targetTab

    const siteIdMap = new Map<string, string>()
    for (const site of imported.sites.filter((entry) => entry.tabId === sourceTab.id)) {
      const nextSiteId = randomUUID()
      siteIdMap.set(site.id, nextSiteId)
      data.sites.push({
        ...structuredClone(site),
        id: nextSiteId,
        tabId: targetTab.id,
        createdAt: site.createdAt || now,
        updatedAt: site.updatedAt || now
      })
      if (!firstTab || targetTab.id === firstTab.id) {
        if (site.group?.trim()) groupPaths.add(site.group.trim())
      }
      sitesCreated += 1
    }
    for (const account of imported.accounts.filter(
      (entry) => entry.tabId === sourceTab.id
    )) {
      const nextSiteId = siteIdMap.get(account.siteId)
      if (!nextSiteId) continue
      data.accounts.push({
        ...structuredClone(account),
        id: randomUUID(),
        tabId: targetTab.id,
        siteId: nextSiteId,
        sortOrder: data.accounts.filter((entry) => entry.tabId === targetTab.id).length,
        createdAt: account.createdAt || now,
        updatedAt: account.updatedAt || now
      })
      accountsCreated += 1
    }
    for (const group of imported.groupDefinitions.filter(
      (entry) => entry.tabId === sourceTab.id
    )) {
      data.groupDefinitions.push({
        ...structuredClone(group),
        tabId: targetTab.id,
        createdAt: group.createdAt || now,
        updatedAt: group.updatedAt || now
      })
      groupsCreated += 1
    }
  }

  const maxDepth = Math.max(0, ...[...groupPaths].map((path) => groupLevel(path)))
  return {
    data,
    result: {
      source: 'autologin',
      tabId: firstTab?.id ?? '',
      tabName: firstTab?.name ?? 'AutoLogin 导入',
      sitesCreated,
      accountsCreated,
      skipped: 0,
      groupsCreated,
      maxDepth,
      groupPaths: [...groupPaths],
      skipDetails: [],
      warnings: []
    }
  }
}

function ensureImportedGroups(
  data: VaultData,
  tabId: string,
  now: string
): { created: number; maxDepth: number } {
  const before = data.groupDefinitions.length
  const existing = new Set(
    data.groupDefinitions
      .filter((group) => group.tabId === tabId)
      .map((group) => group.path)
  )
  const needed = new Set<string>()
  for (const site of data.sites) {
    if (site.tabId === tabId && site.group?.trim()) needed.add(site.group.trim())
  }
  for (const path of needed) {
    const segments = path.split(GROUP_PATH_SEPARATOR).map((segment) => segment.trim())
    for (let index = 1; index <= segments.length; index += 1) {
      const prefix = segments.slice(0, index).join(GROUP_PATH_SEPARATOR)
      if (existing.has(prefix)) continue
      const group: GroupDefinition = {
        tabId,
        path: prefix,
        name: segments[index - 1] ?? prefix,
        createdAt: now,
        updatedAt: now
      }
      data.groupDefinitions.push(group)
      existing.add(prefix)
    }
  }
  const order = data.settings.groupOrders[tabId] ?? []
  const nextOrder = [...order]
  for (const path of needed) {
    for (const prefix of path
      .split(GROUP_PATH_SEPARATOR)
      .map((segment, index, segments) => segments.slice(0, index + 1).join(GROUP_PATH_SEPARATOR))) {
      if (!nextOrder.includes(prefix)) nextOrder.push(prefix)
    }
  }
  data.settings.groupOrders[tabId] = nextOrder
  if (tabId === DEFAULT_ACCOUNT_TAB_ID) {
    data.settings.groupOrder = [...nextOrder]
  }
  return {
    created: data.groupDefinitions.length - before,
    maxDepth: Math.max(0, ...[...needed].map((path) => groupLevel(path)))
  }
}

function kdbxEntryToCandidate(
  entry: KdbxEntry,
  group: KdbxGroup,
  rowNumber: number
):
  | { kind: 'candidate'; value: ImportedLoginCandidate }
  | { kind: 'skip'; warning: string; detail: ImportSkipDetail } {
  const title = fieldText(entry, 'Title').trim()
  const rawUrl = fieldText(entry, 'URL').trim()
  const username = fieldText(entry, 'UserName').trim()
  const password = fieldText(entry, 'Password')
  if (!title && !rawUrl && !username && !password) {
    return {
      kind: 'skip',
      warning: `第 ${rowNumber} 条 KeePassXC 记录已跳过：空记录`,
      detail: {
        rowNumber,
        title: title || `第 ${rowNumber} 条记录`,
        reason: '空记录'
      }
    }
  }
  const fields = classifyCandidateFields(
    title || hostnameOf(rawUrl),
    rawUrl,
    username,
    password
  )
  if (fields.blockedReason) {
    return {
      kind: 'skip',
      warning: `第 ${rowNumber} 条 KeePassXC 记录已跳过：${fields.blockedReason}`,
      detail: {
        rowNumber,
        title: title || `第 ${rowNumber} 条记录`,
        reason: fields.blockedReason
      }
    }
  }

  const groupName = kdbxGroupPath(group)
  const normalizedUrl = rawUrl ? normalizeImportUrl(rawUrl) : ''
  return {
    kind: 'candidate',
    value: {
      siteName: (
        title ||
        (normalizedUrl ? hostnameOf(normalizedUrl) : '') ||
        `第 ${rowNumber} 条记录`
      ).slice(0, 80),
      startUrl: normalizedUrl,
      siteGroup: groupName,
      username,
      password,
      missingFields: fields.missingFields,
      autoSubmit: true,
      favorite: false,
      rowNumber
    }
  }
}

function kdbxGroupPath(group: KdbxGroup): string | undefined {
  const segments: string[] = []
  let current: KdbxGroup | null = group
  while (current?.parentGroup) {
    const name = current.name?.trim()
    if (name) segments.unshift(name.replace(/[\\/]/g, '-'))
    current = current.parentGroup
  }
  const path = segments.join(GROUP_PATH_SEPARATOR).slice(0, GROUP_PATH_MAX_LENGTH)
  return path || undefined
}

function fieldText(entry: KdbxEntry, name: string): string {
  const value = entry.fields.get(name)
  if (value instanceof ProtectedValue) {
    return value.getText()
  }
  return typeof value === 'string' ? value : ''
}

function classifyCandidateFields(
  siteName: string,
  rawUrl: string,
  username: string,
  password: string
): { missingFields: ImportMissingField[]; blockedReason: string | null } {
  if (siteName.length > 80) {
    return { missingFields: [], blockedReason: '站点名称超过 80 个字符' }
  }
  if (username.length > 320) {
    return { missingFields: [], blockedReason: '用户名超过 320 个字符' }
  }
  if (password.length > 2048) {
    return { missingFields: [], blockedReason: '密码超过 2048 个字符' }
  }
  if (rawUrl && !isValidImportUrl(rawUrl)) {
    return {
      missingFields: [],
      blockedReason: '登录地址不是有效的 http/https 地址'
    }
  }
  const missingFields = accountTagsFromValues({
    startUrl: rawUrl,
    username,
    password
  }).map(importMissingFieldForTag)
  return { missingFields, blockedReason: null }
}

function importMissingFieldForTag(
  tag: ReturnType<typeof accountTagsFromValues>[number]
): ImportMissingField {
  switch (tag) {
    case 'needs-url':
      return 'startUrl'
    case 'needs-username':
      return 'username'
    case 'needs-password':
      return 'password'
  }
}

function isValidImportUrl(value: string): boolean {
  return normalizeUrlCandidate(value) !== null
}

function normalizeUrlCandidate(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)
  const hasBareScheme = /^[a-z][a-z\d+.-]*:(?!\d)/i.test(trimmed)
  const candidate =
    hasScheme || hasBareScheme ? trimmed : `https://${trimmed}`
  try {
    const url = new URL(candidate)
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      !url.username &&
      !url.password
    )
      ? url.toString()
      : null
  } catch {
    return null
  }
}

function normalizeImportUrl(value: string): string {
  const normalized = normalizeUrlCandidate(value)
  if (!normalized) throw new Error('登录地址不是有效的 http/https 地址')
  return normalized
}

function normalizeSiteName(value: string): string {
  return value.trim().toLocaleLowerCase()
}

function defaultLoginBrowser(data: VaultData): LoginBrowser {
  return data.settings.defaultLoginBrowser ?? 'builtin'
}

function importedSiteKey(name: string, url: string, group?: string): string {
  return `${group?.trim() || ""}\u0000${normalizeSiteName(name)}\u0000${normalizeUrlForCompare(url)}`
}

function uniqueImportedSiteName(
  baseName: string,
  takenNames: Set<string>
): string {
  const base = baseName.trim()
  let sequence = 2
  while (true) {
    const suffix = ` (${sequence})`
    const candidate = `${base.slice(0, 80 - suffix.length).trimEnd()}${suffix}`
    if (!takenNames.has(normalizeSiteName(candidate))) {
      return candidate
    }
    sequence += 1
  }
}

function normalizeUrlForCompare(value: string): string {
  try {
    return new URL(value).toString()
  } catch {
    return value.trim()
  }
}

function optionalGroup(value: string | undefined): string | undefined {
  const group = normalizeGroupPath(clean(value)).slice(0, GROUP_PATH_MAX_LENGTH)
  return group || undefined
}

function clean(value: string | undefined): string {
  return (value ?? '').trim()
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/'/g, '&#39;')
}

function parseBoolean(value: string | undefined, fallback: boolean): boolean {
  const normalized = clean(value).toLocaleLowerCase()
  if (!normalized) return fallback
  if (['true', '1', 'yes', 'y', '是'].includes(normalized)) return true
  if (['false', '0', 'no', 'n', '否'].includes(normalized)) return false
  return fallback
}

function hostnameOf(value: string): string {
  const normalized = normalizeUrlCandidate(value)
  if (!normalized) return ''
  try {
    return new URL(normalized).hostname.replace(/^www\./, '')
  } catch {
    return ''
  }
}

function sanitizeBookmarkText(value: string): string {
  return decodeHtmlEntities(
    value
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  )
    .replace(/\s+/g, ' ')
    .trim()
}

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) =>
      String.fromCodePoint(Number.parseInt(code, 16))
    )
}

async function readBoundedFile(path: string): Promise<Buffer> {
  const stats = await stat(path)
  if (stats.size > MAX_IMPORT_BYTES) {
    throw new Error(`文件过大：${basename(path)} 超过 50 MB`)
  }
  const buffer = await readFile(path)
  if (buffer.byteLength > MAX_IMPORT_BYTES) {
    throw new Error(`文件过大：${basename(path)} 超过 50 MB`)
  }
  return buffer
}

function decodeCsvBuffer(buffer: Buffer): string {
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return new TextDecoder('utf-8').decode(buffer.subarray(3))
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.subarray(2).toString('utf16le')
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return decodeWithFallback('utf-16be', buffer.subarray(2)) ?? buffer.toString('utf8')
  }

  return (
    decodeWithFallback('utf-8', buffer) ??
    decodeWithFallback('gb18030', buffer) ??
    buffer.toString('utf8')
  )
}

function stripCsvCommentLines(text: string): string {
  const lines = text.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g) ?? []
  let inQuotes = false
  let fieldStart = true
  let result = ''

  for (const lineWithEnding of lines) {
    if (!lineWithEnding) continue
    const line = lineWithEnding.replace(/(?:\r\n|\n|\r)$/, '')
    if (!inQuotes && /^[ \t]*#/.test(line)) continue
    result += lineWithEnding

    for (let index = 0; index < line.length; index += 1) {
      const character = line.charAt(index)
      if (character === '"') {
        if (inQuotes) {
          if (line[index + 1] === '"') {
            index += 1
            continue
          }
          inQuotes = false
        } else if (fieldStart) {
          inQuotes = true
        }
        fieldStart = false
        continue
      }
      if (inQuotes) continue
      if (character === ',') {
        fieldStart = true
      } else if (!/\s/.test(character)) {
        fieldStart = false
      }
    }

    if (!inQuotes) fieldStart = true
  }

  return result
}

function decodeWithFallback(encoding: string, buffer: Buffer): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(buffer)
  } catch {
    return null
  }
}

function toArrayBuffer(buffer: Buffer): ArrayBuffer {
  return buffer.buffer.slice(
    buffer.byteOffset,
    buffer.byteOffset + buffer.byteLength
  ) as ArrayBuffer
}

export function configureKdbxArgon2(): void {
  if (argon2Configured) return
  CryptoEngine.setArgon2Impl(
    async (password, salt, memory, iterations, length, parallelism, type, version) => {
      if (version !== 0x13) {
        throw new Error('暂不支持旧版 Argon2 v1.0 KeePassXC 数据库')
      }
      const algorithm = type === 2 ? argon2id : argon2d
      const result = await algorithm({
        password: new Uint8Array(password),
        salt: new Uint8Array(salt),
        memorySize: memory,
        iterations,
        parallelism,
        hashLength: length,
        outputType: 'binary'
      })
      return Uint8Array.from(result).buffer
    }
  )
  argon2Configured = true
}
