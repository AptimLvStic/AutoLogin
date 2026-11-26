import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import {
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  Copy,
  Download,
  Globe2,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Users,
  X
} from 'lucide-react'
import type { AccountTabSource, AccountWithSite } from '@shared/types'
import { useI18n } from '../i18n'
import { fileToastActions } from '../toast-actions'
import { SiteMark } from './SiteMark'
import type { Notify } from './Toast'

export interface InsightLibrary {
  id: string
  name: string
  color: string
  source: AccountTabSource
  locked: boolean
  fileName?: string
}

type Dataset = 'accounts' | 'bookmarks' | 'cross'
type SortId = 'risk' | 'recent' | 'name'
type FilterId = string
type HostKind = 'public' | 'internal' | 'invalid'

interface AccountInsightsProps {
  accounts: AccountWithSite[]
  bookmarks: AccountWithSite[]
  /** 当前打开的数据库与书签库，统计页的切换器与标签栏共用这一份列表。 */
  libraries: InsightLibrary[]
  activeLibraryId?: string
  onSelectLibrary?: (tabId: string) => void
  onUnlockLibrary?: (tabId: string, password: string) => Promise<void>
  onOpenAccount: (account: AccountWithSite) => void
  onExportReport?: (accounts: AccountWithSite[]) => void
  notify?: Notify
}

interface LibraryMemory {
  dataset: Dataset
  keywords: Record<Dataset, string>
  filters: Record<Dataset, FilterId[]>
  sort: SortId
  bookmarkView: 'group' | 'domain'
  bucketOpen: Record<string, boolean>
}

interface IdentityGroup {
  key: string
  username: string
  accounts: AccountWithSite[]
  sites: AccountWithSite[]
  lastUsed?: string
  sharesPassword: boolean
}

interface Bucket {
  id: string
  title: string
  hint: string
  items: AccountWithSite[]
  filterId?: FilterId
  collapsedByDefault?: boolean
}

interface CrossRow {
  host: string
  kind: HostKind
  accounts: AccountWithSite[]
  bookmarks: AccountWithSite[]
  inconsistent: boolean
}

interface Kpi {
  id: FilterId
  icon: LucideIcon
  value: number
  label: string
  hint: string
}

const DATASETS: Dataset[] = ['accounts', 'bookmarks', 'cross']
const SORTS: SortId[] = ['risk', 'recent', 'name']
const GENERIC_USERNAMES = new Set([
  'admin',
  'administrator',
  'root',
  'test',
  'guest',
  'user',
  'default',
  'sa',
  '默认'
])
const DEFAULT_MEMORY: LibraryMemory = {
  dataset: 'accounts',
  keywords: { accounts: '', bookmarks: '', cross: '' },
  filters: { accounts: [], bookmarks: [], cross: [] },
  sort: 'risk',
  bookmarkView: 'group',
  bucketOpen: {}
}

function normalizeIdentity(username: string): string {
  const value = username.trim().toLocaleLowerCase()
  return value.includes('@') ? value.replace(/\+[^@]*@/, '@') : value
}

function isGenericUsername(username: string): boolean {
  return GENERIC_USERNAMES.has(username.trim().toLocaleLowerCase())
}

function daysSince(value?: string): number | null {
  if (!value) return null
  const time = new Date(value).getTime()
  if (Number.isNaN(time)) return null
  return Math.max(0, Math.floor((Date.now() - time) / 86_400_000))
}

function relativeDays(value: string | undefined, tr: (zh: string, en: string, tw: string) => string): string {
  const days = daysSince(value)
  if (days === null) return tr('从未使用', 'Never used', '從未使用')
  if (days === 0) return tr('今天使用', 'Used today', '今天使用')
  if (days === 1) return tr('昨天使用', 'Used yesterday', '昨天使用')
  if (days < 30) return tr(`${days} 天前使用`, `Used ${days} days ago`, `${days} 天前使用`)
  const months = Math.floor(days / 30)
  return tr(`${months} 个月前使用`, `Used ${months} months ago`, `${months} 個月前使用`)
}

function latest(...values: Array<string | undefined>): string | undefined {
  return values.filter((value): value is string => Boolean(value)).sort().at(-1)
}

function hostOf(value: string | undefined): string {
  if (!value) return ''
  try {
    const url = new URL(value.includes('://') ? value : `https://${value}`)
    if (url.protocol === 'file:') return 'file://'
    return url.hostname.toLocaleLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

function isIpv4(value: string): boolean {
  const parts = value.split('.')
  if (parts.length !== 4) return false
  return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

function hostKind(host: string): HostKind {
  if (!host) return 'invalid'
  if (/\.\d/.test(host) && host.split('.').length > 4) return 'invalid'
  if (host.split('.').every((part) => /^\d+$/.test(part)) && !isIpv4(host)) return 'invalid'
  if (host === 'file://') return 'internal'
  if (isIpv4(host)) return 'internal'
  if (host.endsWith('.local')) return 'internal'
  if (!host.includes('.')) return 'internal'
  return 'public'
}

function bookmarkUrl(account: AccountWithSite): string {
  return account.site.startUrl || ''
}

function hasCredential(account: AccountWithSite): boolean {
  return Boolean(account.username || !account.needsSecret)
}

function hasNote(account: AccountWithSite): boolean {
  return Boolean(account.note?.trim() || account.site.note?.trim())
}

function riskScore(account: AccountWithSite): number {
  return (
    Number(account.sharesPassword) * 2 +
    Number((daysSince(account.updatedAt) ?? 0) >= 90) +
    Number(!hasCredential(account))
  )
}

function sortRows(list: AccountWithSite[], sort: SortId): AccountWithSite[] {
  const copy = [...list]
  const recent = (item: AccountWithSite): string => item.lastUsedAt ?? item.updatedAt ?? ''
  if (sort === 'name') copy.sort((a, b) => a.site.name.localeCompare(b.site.name, 'zh-Hans-CN'))
  else if (sort === 'recent') copy.sort((a, b) => recent(b).localeCompare(recent(a)))
  else
    copy.sort(
      (a, b) => riskScore(b) - riskScore(a) || recent(b).localeCompare(recent(a)) || a.site.name.localeCompare(b.site.name, 'zh-Hans-CN')
    )
  return copy
}

function matches(account: AccountWithSite, needle: string): boolean {
  if (!needle) return true
  return [account.site.name, account.site.startUrl, account.site.group, account.username, account.label, account.note]
    .filter(Boolean)
    .some((value) => value!.toLocaleLowerCase().includes(needle))
}

function Highlight({ text, query }: { text: string; query: string }): React.JSX.Element {
  const needle = query.trim()
  if (!needle) return <>{text}</>
  const index = text.toLocaleLowerCase().indexOf(needle.toLocaleLowerCase())
  if (index < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  )
}

export function AccountInsights({
  accounts,
  bookmarks,
  libraries,
  activeLibraryId,
  onSelectLibrary,
  onUnlockLibrary,
  onOpenAccount,
  onExportReport,
  notify
}: AccountInsightsProps): React.JSX.Element {
  const { tr } = useI18n()
  const [selectedId, setSelectedId] = useState('')
  const [memories, setMemories] = useState<Record<string, LibraryMemory>>({})
  const [pickerOpen, setPickerOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [unlockPassword, setUnlockPassword] = useState('')
  const [unlockBusy, setUnlockBusy] = useState(false)
  const [unlockError, setUnlockError] = useState('')
  const scopeRef = useRef<HTMLDivElement | null>(null)

  const fallbackId =
    libraries.find((library) => library.id === activeLibraryId)?.id ??
    libraries.find((library) => !library.locked)?.id ??
    libraries[0]?.id ??
    ''
  const libraryId = libraries.some((library) => library.id === selectedId) ? selectedId : fallbackId
  const current = libraries.find((library) => library.id === libraryId) ?? null
  const locked = current?.locked ?? false
  const stored = libraryId ? memories[libraryId] : undefined
  const memory = stored ?? DEFAULT_MEMORY
  // 第一次打开书签库时直接落在书签数据集，之后再尊重用户自己的选择。
  const dataset: Dataset = stored?.dataset ?? (current?.source === 'bookmarks' ? 'bookmarks' : 'accounts')
  const keyword = memory.keywords[dataset]
  const activeFilters = memory.filters[dataset]
  const sort = memory.sort
  const libraryName = current?.name ?? tr('数据库', 'Database', '資料庫')

  function patchMemory(patch: Partial<LibraryMemory>): void {
    if (!libraryId) return
    setMemories((currentMemory) => ({
      ...currentMemory,
      [libraryId]: { ...(currentMemory[libraryId] ?? DEFAULT_MEMORY), ...patch }
    }))
  }

  function toggleFilter(id: FilterId): void {
    const next = activeFilters.includes(id) ? activeFilters.filter((item) => item !== id) : [...activeFilters, id]
    patchMemory({ filters: { ...memory.filters, [dataset]: next } })
  }

  function setKeyword(value: string): void {
    patchMemory({ keywords: { ...memory.keywords, [dataset]: value } })
  }

  function clearFilters(): void {
    patchMemory({ filters: { ...memory.filters, [dataset]: [] } })
  }

  const libraryAccounts = useMemo(
    () => accounts.filter((item) => item.tabId === libraryId),
    [accounts, libraryId]
  )
  const libraryBookmarks = useMemo(
    () => bookmarks.filter((item) => item.tabId === libraryId),
    [bookmarks, libraryId]
  )

  const identities = useMemo<IdentityGroup[]>(() => {
    const map = new Map<string, AccountWithSite[]>()
    for (const account of libraryAccounts) {
      const key = normalizeIdentity(account.username)
      const list = map.get(key) ?? []
      list.push(account)
      map.set(key, list)
    }
    return [...map.entries()]
      .map(([key, list]) => {
        const siteMap = new Map<string, AccountWithSite>()
        for (const account of list) siteMap.set(account.site.id, account)
        return {
          key,
          username: key
            ? list[0]?.username ?? key
            : tr('（未填写用户名）', '(no username)', '（未填寫使用者名稱）'),
          accounts: list,
          sites: [...siteMap.values()],
          lastUsed: latest(...list.map((account) => account.lastUsedAt ?? account.updatedAt)),
          sharesPassword: list.some((account) => account.sharesPassword)
        }
      })
      .sort(
        (a, b) =>
          Number(b.sites.length > 1) - Number(a.sites.length > 1) ||
          b.sites.length - a.sites.length ||
          a.username.localeCompare(b.username)
      )
  }, [libraryAccounts, tr])

  const duplicateAccounts = useMemo(
    () => libraryAccounts.filter((account) => account.sharesPassword),
    [libraryAccounts]
  )
  const staleAccounts = useMemo(
    () => libraryAccounts.filter((account) => (daysSince(account.updatedAt) ?? 0) >= 90),
    [libraryAccounts]
  )
  const reused = useMemo(
    () => identities.filter((group) => group.sites.length > 1 && !isGenericUsername(group.username)),
    [identities]
  )
  const reusedIds = useMemo(
    () => new Set(reused.flatMap((group) => group.accounts.map((account) => account.id))),
    [reused]
  )
  const multiSiteIds = useMemo(() => {
    const ids = new Set<string>()
    const bySite = new Map<string, AccountWithSite[]>()
    for (const account of libraryAccounts) {
      const list = bySite.get(account.site.id) ?? []
      list.push(account)
      bySite.set(account.site.id, list)
    }
    for (const list of bySite.values()) {
      if (list.length > 1) for (const account of list) ids.add(account.id)
    }
    return ids
  }, [libraryAccounts])

  const bookmarkHosts = useMemo(() => {
    const map = new Map<string, AccountWithSite[]>()
    for (const bookmark of libraryBookmarks) {
      const host = hostOf(bookmarkUrl(bookmark))
      const list = map.get(host) ?? []
      list.push(bookmark)
      map.set(host, list)
    }
    return map
  }, [libraryBookmarks])

  const sameHostKeys = useMemo(
    () => new Set([...bookmarkHosts.entries()].filter(([, items]) => items.length > 1).map(([host]) => host)),
    [bookmarkHosts]
  )

  const crossRows = useMemo<CrossRow[]>(() => {
    const byHost = new Map<string, CrossRow>()
    const ensure = (host: string): CrossRow => {
      const row =
        byHost.get(host) ?? { host, kind: hostKind(host), accounts: [], bookmarks: [], inconsistent: false }
      byHost.set(host, row)
      return row
    }
    for (const account of libraryAccounts) {
      const host = hostOf(account.site.startUrl)
      if (!host) continue
      ensure(host).accounts.push(account)
    }
    for (const bookmark of libraryBookmarks) {
      const host = hostOf(bookmarkUrl(bookmark))
      if (!host) continue
      ensure(host).bookmarks.push(bookmark)
    }
    for (const row of byHost.values()) {
      const accountNames = new Set(
        row.accounts.map((account) => normalizeIdentity(account.username)).filter(Boolean)
      )
      row.inconsistent = row.bookmarks.some(
        (bookmark) =>
          Boolean(bookmark.username) &&
          accountNames.size > 0 &&
          !accountNames.has(normalizeIdentity(bookmark.username))
      )
      if (!row.inconsistent && row.accounts.length > 0 && row.bookmarks.length > 0) {
        row.inconsistent = row.bookmarks.some((bookmark) => !bookmark.username && !bookmark.needsSecret)
      }
    }
    const order: Record<HostKind, number> = { public: 0, internal: 1, invalid: 2 }
    return [...byHost.values()].sort(
      (a, b) =>
        order[a.kind] - order[b.kind] ||
        Number(b.inconsistent) - Number(a.inconsistent) ||
        b.accounts.length + b.bookmarks.length - (a.accounts.length + a.bookmarks.length) ||
        a.host.localeCompare(b.host)
    )
  }, [libraryAccounts, libraryBookmarks])

  const inconsistentBookmarkIds = useMemo(
    () => new Set(crossRows.filter((row) => row.inconsistent).flatMap((row) => row.bookmarks.map((item) => item.id))),
    [crossRows]
  )

  const counts = useMemo(() => {
    const missingCredential = libraryBookmarks.filter((item) => !hasCredential(item)).length
    const loginable = libraryBookmarks.filter((item) => Boolean(item.username)).length
    return {
      accounts: {
        reuse: reused.length,
        multiSite: new Set(libraryAccounts.filter((account) => multiSiteIds.has(account.id)).map((account) => account.site.id)).size,
        duplicate: duplicateAccounts.length,
        stale: staleAccounts.length
      },
      bookmarks: {
        missingCredential,
        hasNote: libraryBookmarks.filter((item) => hasNote(item)).length,
        sameHost: sameHostKeys.size,
        loginable,
        inconsistent: inconsistentBookmarkIds.size
      },
      cross: {
        missingBookmark: crossRows.filter((row) => row.accounts.length > 0 && row.bookmarks.length === 0).length,
        inconsistent: crossRows.filter((row) => row.inconsistent).length,
        loginable: crossRows.filter((row) => row.bookmarks.some((item) => Boolean(item.username))).length,
        internal: crossRows.filter((row) => row.kind !== 'public').length
      }
    }
  }, [
    crossRows,
    duplicateAccounts.length,
    inconsistentBookmarkIds,
    libraryAccounts,
    libraryBookmarks,
    multiSiteIds,
    reused.length,
    sameHostKeys,
    staleAccounts.length
  ])

  const needle = keyword.trim().toLocaleLowerCase()

  const accountPredicates: Record<FilterId, (item: AccountWithSite) => boolean> = {
    reuse: (item) => reusedIds.has(item.id),
    multiSite: (item) => multiSiteIds.has(item.id),
    duplicate: (item) => Boolean(item.sharesPassword),
    stale: (item) => (daysSince(item.updatedAt) ?? 0) >= 90
  }
  const bookmarkPredicates: Record<FilterId, (item: AccountWithSite) => boolean> = {
    missingCredential: (item) => !hasCredential(item),
    hasNote: (item) => hasNote(item),
    sameHost: (item) => sameHostKeys.has(hostOf(bookmarkUrl(item))),
    loginable: (item) => Boolean(item.username),
    inconsistent: (item) => inconsistentBookmarkIds.has(item.id)
  }
  const crossPredicates: Record<FilterId, (row: CrossRow) => boolean> = {
    missingBookmark: (row) => row.accounts.length > 0 && row.bookmarks.length === 0,
    inconsistent: (row) => row.inconsistent,
    loginable: (row) => row.bookmarks.some((item) => Boolean(item.username)),
    internal: (row) => row.kind !== 'public'
  }

  const visibleAccounts = useMemo(() => {
    const base = libraryAccounts.filter((account) => matches(account, needle))
    if (activeFilters.length === 0) return base
    return base.filter((account) => activeFilters.some((id) => accountPredicates[id]?.(account) ?? false))
  }, [activeFilters, libraryAccounts, needle, reusedIds, multiSiteIds])

  const visibleBookmarks = useMemo(() => {
    const base = libraryBookmarks.filter((bookmark) => matches(bookmark, needle))
    if (activeFilters.length === 0) return base
    return base.filter((bookmark) => activeFilters.some((id) => bookmarkPredicates[id]?.(bookmark) ?? false))
  }, [activeFilters, libraryBookmarks, needle, sameHostKeys, inconsistentBookmarkIds])

  const visibleCross = useMemo(() => {
    const base = crossRows.filter(
      (row) =>
        !needle ||
        row.host.includes(needle) ||
        row.accounts.some((item) => matches(item, needle)) ||
        row.bookmarks.some((item) => matches(item, needle))
    )
    if (activeFilters.length === 0) return base
    return base.filter((row) => activeFilters.some((id) => crossPredicates[id]?.(row) ?? false))
  }, [activeFilters, crossRows, needle])

  const accountBuckets = useMemo<Bucket[]>(() => {
    if (activeFilters.length > 0) {
      // 已经点了 KPI / 「只看此类」，再按问题重新分桶会让命中的行跑到别的组里，只给一个结果桶。
      return [
        {
          id: 'filtered',
          title: tr('筛选结果', 'Filtered results', '篩選結果'),
          hint: tr(
            `命中已选的 ${activeFilters.length} 个条件`,
            `Matching ${activeFilters.length} selected conditions`,
            `命中已選的 ${activeFilters.length} 個條件`
          ),
          items: sortRows(visibleAccounts, sort)
        }
      ]
    }
    const duplicate = visibleAccounts.filter((account) => account.sharesPassword)
    const withoutDuplicate = visibleAccounts.filter((account) => !account.sharesPassword)
    const multiSite = withoutDuplicate.filter((account) => multiSiteIds.has(account.id))
    const withoutMulti = withoutDuplicate.filter((account) => !multiSiteIds.has(account.id))
    const generic = withoutMulti.filter((account) => isGenericUsername(account.username))
    const withoutGeneric = withoutMulti.filter((account) => !isGenericUsername(account.username))
    const reuse = withoutGeneric.filter((account) => reusedIds.has(account.id))
    const other = withoutGeneric.filter((account) => !reusedIds.has(account.id))
    const buckets: Bucket[] = [
      {
        id: 'duplicate',
        title: tr('重复密码', 'Reused passwords', '重複密碼'),
        hint: tr('多个账号共用同一个密码', 'Several accounts share one password', '多個帳號共用同一個密碼'),
        items: sortRows(duplicate, sort),
        filterId: 'duplicate'
      },
      {
        id: 'multiSite',
        title: tr('站点多账号', 'Multiple accounts per site', '站點多帳號'),
        hint: tr('同一个站点下有两个以上账号', 'Two or more accounts on one site', '同一個站點下有兩個以上帳號'),
        items: sortRows(multiSite, sort),
        filterId: 'multiSite'
      },
      {
        id: 'generic',
        title: tr('通用账号', 'Generic accounts', '通用帳號'),
        hint: tr('admin / root 这类通用名，不计入复用身份', 'Generic names like admin or root, not counted as shared identities', 'admin / root 這類通用名，不計入重用身分'),
        items: sortRows(generic, sort),
        collapsedByDefault: true
      },
      {
        id: 'reuse',
        title: tr('复用身份', 'Shared identities', '重用身分'),
        hint: tr('同一个用户名出现在两个以上站点', 'One username used on two or more sites', '同一個使用者名稱出現在兩個以上站點'),
        items: sortRows(reuse, sort),
        filterId: 'reuse'
      },
      {
        id: 'other',
        title: tr('其他账号', 'Other accounts', '其他帳號'),
        hint: tr('没有命中上面任何一类', 'Nothing else matched', '沒有命中上面任何一類'),
        items: sortRows(other, sort)
      }
    ]
    return buckets
      .filter((bucket) => bucket.items.length > 0)
      .map((bucket, index) => ({ ...bucket, collapsedByDefault: bucket.collapsedByDefault ?? index >= 2 }))
  }, [activeFilters.length, multiSiteIds, reusedIds, sort, tr, visibleAccounts])

  const bookmarkBuckets = useMemo<Bucket[]>(() => {
    if (memory.bookmarkView === 'domain') {
      const map = new Map<string, AccountWithSite[]>()
      for (const bookmark of visibleBookmarks) {
        const host = hostOf(bookmarkUrl(bookmark)) || tr('其他', 'Other', '其他')
        const list = map.get(host) ?? []
        list.push(bookmark)
        map.set(host, list)
      }
      return [...map.entries()]
        .map(([host, items]) => ({
          id: `host:${host}`,
          title: host,
          hint: tr(`${items.length} 个书签`, `${items.length} bookmarks`, `${items.length} 個書籤`),
          items: sortRows(items, sort)
        }))
        .sort((a, b) => b.items.length - a.items.length || a.title.localeCompare(b.title))
    }
    const map = new Map<string, AccountWithSite[]>()
    for (const bookmark of visibleBookmarks) {
      const key = bookmark.site.group?.trim() || tr('未分组', 'Ungrouped', '未分組')
      const list = map.get(key) ?? []
      list.push(bookmark)
      map.set(key, list)
    }
    return [...map.entries()]
      .map(([name, items]) => ({
        id: `group:${name}`,
        title: name,
        hint: tr(`${items.length} 个书签`, `${items.length} bookmarks`, `${items.length} 個書籤`),
        items: sortRows(items, sort)
      }))
      .sort((a, b) => b.items.length - a.items.length)
  }, [memory.bookmarkView, sort, tr, visibleBookmarks])

  const crossSections = useMemo(() => {
    const publicRows = visibleCross.filter((row) => row.kind === 'public')
    const internalRows = visibleCross.filter((row) => row.kind === 'internal')
    const invalidRows = visibleCross.filter((row) => row.kind === 'invalid')
    return [
      {
        id: 'public',
        title: tr('域名', 'Domains', '網域'),
        hint: tr('账号与书签按域名（去掉 www）归并', 'Accounts and bookmarks merged by host, www removed', '帳號與書籤按網域合併，去掉 www'),
        rows: publicRows
      },
      {
        id: 'internal',
        title: tr('内网与 IP', 'Internal hosts', '內網與 IP'),
        hint: tr('私有网段、.local 与纯 IP 地址', 'Private ranges, .local and raw IP addresses', '私有網段、.local 與純 IP 位址'),
        rows: internalRows
      },
      {
        id: 'invalid',
        title: tr('无法解析', 'Unparseable hosts', '無法解析'),
        hint: tr('形如 1.1.19.169.10 的非法主机名', 'Malformed host names such as 1.1.19.169.10', '形如 1.1.19.169.10 的非法主機名'),
        rows: invalidRows
      }
    ].filter((section) => section.rows.length > 0)
  }, [tr, visibleCross])

  const kpis: Kpi[] =
    dataset === 'accounts'
      ? [
          {
            id: 'reuse',
            icon: Users,
            value: counts.accounts.reuse,
            label: tr('复用身份', 'Shared identities', '重用身分'),
            hint: tr('一个用户名 ≥ 2 个站点', 'One username on 2+ sites', '一個使用者名稱 ≥ 2 個站點')
          },
          {
            id: 'multiSite',
            icon: Globe2,
            value: counts.accounts.multiSite,
            label: tr('站点多账号', 'Multi-account sites', '站點多帳號'),
            hint: tr('同一站点 ≥ 2 个账号', '2+ accounts on one site', '同一站點 ≥ 2 個帳號')
          },
          {
            id: 'duplicate',
            icon: Copy,
            value: counts.accounts.duplicate,
            label: tr('重复密码', 'Reused passwords', '重複密碼'),
            hint: tr('建议逐个更换', 'Rotate one by one', '建議逐個更換')
          },
          {
            id: 'stale',
            icon: RefreshCw,
            value: counts.accounts.stale,
            label: tr('90 天未更新', 'Untouched 90 days', '90 天未更新'),
            hint: tr('密码可能已过期', 'May already be expired', '密碼可能已過期')
          }
        ]
      : dataset === 'bookmarks'
        ? [
            {
              id: 'missingCredential',
              icon: KeyRound,
              value: counts.bookmarks.missingCredential,
              label: tr('缺凭证', 'No credentials', '缺憑證'),
              hint: tr('没有用户名或密码', 'No username or password', '沒有使用者名稱或密碼')
            },
            {
              id: 'hasNote',
              icon: Bookmark,
              value: counts.bookmarks.hasNote,
              label: tr('有备注', 'With notes', '有備註'),
              hint: tr('可用于检索', 'Searchable', '可用於檢索')
            },
            {
              id: 'sameHost',
              icon: Link2,
              value: counts.bookmarks.sameHost,
              label: tr('同域双存', 'Same host twice', '同域雙存'),
              hint: tr('同一域名 ≥ 2 个书签', '2+ bookmarks on one host', '同一網域 ≥ 2 個書籤')
            },
            {
              id: 'inconsistent',
              icon: ShieldCheck,
              value: counts.bookmarks.inconsistent,
              label: tr('凭证不一致', 'Credentials differ', '憑證不一致'),
              hint: tr('与账号用户名不同', 'Differs from the account', '與帳號使用者名稱不同')
            }
          ]
        : [
            {
              id: 'missingBookmark',
              icon: Bookmark,
              value: counts.cross.missingBookmark,
              label: tr('账号缺书签', 'No bookmark', '帳號缺書籤'),
              hint: tr('有账号，没书签', 'Account without bookmark', '有帳號，沒書籤')
            },
            {
              id: 'inconsistent',
              icon: ShieldCheck,
              value: counts.cross.inconsistent,
              label: tr('凭证不一致', 'Credentials differ', '憑證不一致'),
              hint: tr('书签与账号不一致', 'Bookmark differs from account', '書籤與帳號不一致')
            },
            {
              id: 'loginable',
              icon: KeyRound,
              value: counts.cross.loginable,
              label: tr('可从书签登录', 'Login from bookmark', '可從書籤登入'),
              hint: tr('书签保存了用户名', 'Bookmark stores a username', '書籤儲存了使用者名稱')
            },
            {
              id: 'internal',
              icon: Globe2,
              value: counts.cross.internal,
              label: tr('内网与 IP', 'Internal hosts', '內網與 IP'),
              hint: tr('私有网段、.local 或纯 IP', 'Private range, .local or raw IP', '私有網段、.local 或純 IP')
            }
          ]

  function filterLabel(id: FilterId): string {
    const found = kpis.find((item) => item.id === id)
    return found?.label ?? id
  }

  const total = dataset === 'accounts' ? libraryAccounts.length : dataset === 'bookmarks' ? libraryBookmarks.length : crossRows.length
  const found = dataset === 'accounts' ? visibleAccounts.length : dataset === 'bookmarks' ? visibleBookmarks.length : visibleCross.length

  function sourceLabel(library: InsightLibrary): string {
    switch (library.source) {
      case 'kdbx':
        return 'KeePass KDBX'
      case 'autologin':
        return tr('AutoLogin 保险库', 'AutoLogin vault', 'AutoLogin 保險庫')
      case 'csv':
        return 'CSV'
      case 'bookmarks':
        return tr('书签库', 'Bookmarks library', '書籤庫')
      default:
        return tr('本机数据库', 'Local database', '本機資料庫')
    }
  }

  function bucketKey(id: string): string {
    return `${libraryId}:${dataset}:${id}`
  }

  function isBucketOpen(bucket: Bucket): boolean {
    const stored = memory.bucketOpen[bucketKey(bucket.id)]
    return typeof stored === 'boolean' ? stored : !bucket.collapsedByDefault
  }

  function toggleBucket(bucket: Bucket): void {
    patchMemory({ bucketOpen: { ...memory.bucketOpen, [bucketKey(bucket.id)]: !isBucketOpen(bucket) } })
  }

  function chooseLibrary(id: string): void {
    setSelectedId(id)
    setPickerOpen(false)
    setUnlockPassword('')
    setUnlockError('')
    onSelectLibrary?.(id)
  }

  async function unlockLibrary(event: FormEvent): Promise<void> {
    event.preventDefault()
    if (!current || !onUnlockLibrary || unlockBusy) return
    setUnlockBusy(true)
    setUnlockError('')
    try {
      await onUnlockLibrary(current.id, unlockPassword)
      setUnlockPassword('')
    } catch (reason) {
      setUnlockError(reason instanceof Error ? reason.message : tr('解锁失败', 'Unlock failed', '解鎖失敗'))
    } finally {
      setUnlockBusy(false)
    }
  }

  // 键盘：J / K 在结果行之间移动，Esc 先关切库菜单再清搜索，Ctrl/⌘+K 切库。
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      const target = event.target as HTMLElement | null
      const editing = Boolean(target?.closest('input, textarea, select, [contenteditable="true"]'))
      const key = event.key.toLocaleLowerCase()
      if ((event.ctrlKey || event.metaKey) && key === 'k') {
        event.preventDefault()
        setPickerOpen((value) => !value)
        return
      }
      if (event.key === 'Escape') {
        if (pickerOpen) {
          setPickerOpen(false)
          return
        }
        if (keyword) {
          event.preventDefault()
          setKeyword('')
        }
        return
      }
      if (editing || event.altKey || event.ctrlKey || event.metaKey) return
      if (key !== 'j' && key !== 'k') return
      const rows = [...document.querySelectorAll<HTMLElement>('.insights-row')]
      if (rows.length === 0) return
      event.preventDefault()
      const index = rows.indexOf(document.activeElement as HTMLElement)
      const next =
        key === 'j' ? (index < 0 ? 0 : Math.min(rows.length - 1, index + 1)) : index < 0 ? rows.length - 1 : Math.max(0, index - 1)
      rows[next]?.focus()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [dataset, keyword, libraryId, pickerOpen])

  async function exportReport(): Promise<void> {
    if (exporting || !current) return
    if (dataset === 'accounts' && onExportReport) {
      onExportReport(visibleAccounts)
      return
    }
    setExporting(true)
    try {
      const title =
        dataset === 'accounts'
          ? tr('账号统计', 'Account insights', '帳號統計')
          : dataset === 'bookmarks'
            ? tr('书签统计', 'Bookmark insights', '書籤統計')
            : tr('账号与书签交叉统计', 'Cross insights', '帳號與書籤交叉統計')
      const lines = [
        `# AutoLogin ${title}`,
        '',
        `范围：仅「${current.name}」· 不跨库合并`,
        `导出时间：${new Date().toLocaleString()}`,
        dataset === 'accounts'
          ? `计数：${libraryAccounts.length} 个账号 / ${identities.length} 个身份`
          : dataset === 'bookmarks'
            ? `计数：${libraryBookmarks.length} 个书签 / ${bookmarkHosts.size} 个域名`
            : `计数：${crossRows.length} 个域名`,
        ''
      ]
      if (dataset === 'bookmarks') {
        lines.push('## 域名分布', '', '| 域名 | 书签数 |', '| --- | --- |')
        for (const [host, items] of [...bookmarkHosts.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 50))
          lines.push(`| ${host || '其他'} | ${items.length} |`)
      } else {
        lines.push('## 交叉情况', '', '| 域名 | 账号 | 书签 | 凭证不一致 |', '| --- | --- | --- | --- |')
        for (const row of crossRows.slice(0, 50))
          lines.push(`| ${row.host} | ${row.accounts.length} | ${row.bookmarks.length} | ${row.inconsistent ? '是' : ''} |`)
      }
      const safeName = current.name.replace(/[\\/:*?"<>|]/g, '-')
      const saved = await window.autologin.data.saveText({
        content: lines.join('\n'),
        fileName: `AutoLogin-统计-${safeName}-${new Date().toISOString().slice(0, 10)}.md`,
        extension: 'md'
      })
      notify?.(
        'success',
        tr('统计报表已导出', 'Report exported', '統計報表已匯出'),
        fileToastActions(tr, saved.filePath)
      )
    } catch (reason) {
      if (reason instanceof Error && /取消|cancel/i.test(reason.message)) {
        notify?.('info', tr('已取消导出', 'Export cancelled', '已取消匯出'))
      } else {
        notify?.('error', reason instanceof Error ? reason.message : tr('导出失败', 'Export failed', '匯出失敗'))
      }
    } finally {
      setExporting(false)
    }
  }

  function renderAccountRow(account: AccountWithSite): React.JSX.Element {
    return (
      <button type="button" className="insights-row" key={account.id} onClick={() => onOpenAccount(account)}>
        <SiteMark site={account.site} />
        <span className="insights-row__main">
          <strong>
            <Highlight text={account.site.name} query={keyword} />
          </strong>
          <small>
            <Highlight text={account.username || tr('未填写用户名', 'No username', '未填寫使用者名稱')} query={keyword} />
            {' · '}
            <Highlight text={account.site.group || tr('未分组', 'Ungrouped', '未分組')} query={keyword} />
          </small>
        </span>
        <span className="insights-row__tags">
          {account.hasOtp && <span className="insights-badge is-quiet">OTP</span>}
          {account.sharesPassword && <span className="insights-badge is-warning">{tr('密码重复', 'Reused', '重複')}</span>}
          {(daysSince(account.updatedAt) ?? 0) >= 90 && (
            <span className="insights-badge is-muted">{tr('90 天未更新', 'Stale', '90 天未更新')}</span>
          )}
          <span className="insights-row__time">{relativeDays(account.lastUsedAt ?? account.updatedAt, tr)}</span>
          <ArrowUpRight size={13} />
        </span>
      </button>
    )
  }

  function renderBookmarkRow(bookmark: AccountWithSite): React.JSX.Element {
    const host = hostOf(bookmarkUrl(bookmark)) || tr('未填写地址', 'No address', '未填寫地址')
    return (
      <button type="button" className="insights-row" key={bookmark.id} onClick={() => onOpenAccount(bookmark)}>
        <SiteMark site={bookmark.site} />
        <span className="insights-row__main">
          <strong>
            <Highlight text={bookmark.site.name} query={keyword} />
          </strong>
          <small>
            <Highlight text={host} query={keyword} />
          </small>
        </span>
        <span className="insights-row__tags">
          {hasCredential(bookmark) ? (
            <span className="insights-badge is-quiet">{tr('有凭证', 'Has credentials', '有憑證')}</span>
          ) : (
            <span className="insights-badge is-warning">{tr('缺凭证', 'No credentials', '缺憑證')}</span>
          )}
          <span className="insights-row__time">{relativeDays(bookmark.lastUsedAt ?? bookmark.updatedAt, tr)}</span>
          <ArrowUpRight size={13} />
        </span>
      </button>
    )
  }

  function renderBucketRows(
    bucket: Bucket,
    renderRow: (item: AccountWithSite) => React.JSX.Element
  ): React.JSX.Element {
    const allKey = `${bucketKey(bucket.id)}:all`
    const showAll = memory.bucketOpen[allKey] ?? false
    const rows = showAll ? bucket.items : bucket.items.slice(0, 12)
    return (
      <div className="insights-bucket__rows">
        {rows.map(renderRow)}
        {bucket.items.length > rows.length && (
          <button
            type="button"
            className="insights-bucket__more"
            onClick={() => patchMemory({ bucketOpen: { ...memory.bucketOpen, [allKey]: true } })}
          >
            {tr(
              `展开全部 ${bucket.items.length} 个`,
              `Show all ${bucket.items.length}`,
              `展開全部 ${bucket.items.length} 個`
            )}
          </button>
        )}
      </div>
    )
  }

  function renderBucket(
    bucket: Bucket,
    renderRow: (item: AccountWithSite) => React.JSX.Element
  ): React.JSX.Element {
    const open = isBucketOpen(bucket)
    return (
      <article className={`insights-bucket${open ? ' is-open' : ''}`} key={bucket.id}>
        <header className="insights-bucket__head">
          <button
            type="button"
            className="insights-bucket__toggle"
            onClick={() => toggleBucket(bucket)}
            aria-expanded={open}
          >
            <ChevronDown size={15} className="insights-bucket__chevron" />
            <strong>{bucket.title}</strong>
            <span className="insights-bucket__count">{bucket.items.length}</span>
          </button>
          <small>{bucket.hint}</small>
          {bucket.filterId && !activeFilters.includes(bucket.filterId) && (
            <button type="button" className="insights-bucket__filter" onClick={() => toggleFilter(bucket.filterId!)}>
              {tr('只看此类', 'Only these', '只看此類')}
            </button>
          )}
        </header>
        {open && renderBucketRows(bucket, renderRow)}
      </article>
    )
  }

  const emptyHint =
    activeFilters.length > 0 && needle
      ? tr(
          `「${keyword.trim()}」与所选条件同时命中的结果为空，已经收窄到 0 条。`,
          `Nothing matches “${keyword.trim()}” together with the selected conditions.`,
          `「${keyword.trim()}」與所選條件同時命中的結果為空，已經收窄到 0 條。`
        )
      : activeFilters.length > 0
        ? tr(
            `所选条件在「${libraryName}」里没有命中任何内容。`,
            `The selected conditions match nothing in “${libraryName}”.`,
            `所選條件在「${libraryName}」裡沒有命中任何內容。`
          )
        : dataset === 'accounts'
          ? tr(
              `「${libraryName}」里还没有账号。`,
              `“${libraryName}” has no accounts yet.`,
              `「${libraryName}」裡還沒有帳號。`
            )
          : dataset === 'bookmarks'
            ? tr(
                `「${libraryName}」里还没有书签。`,
                `“${libraryName}” has no bookmarks yet.`,
                `「${libraryName}」裡還沒有書籤。`
              )
            : tr(
                `「${libraryName}」里还没有可交叉的域名，先添加账号或书签。`,
                `“${libraryName}” has no hosts to cross yet — add an account or a bookmark first.`,
                `「${libraryName}」裡還沒有可交叉的網域，先新增帳號或書籤。`
              )

  function renderEmpty(): React.JSX.Element {
    const hasFilter = activeFilters.length > 0
    const hasKeyword = Boolean(keyword.trim())
    const otherDataset: Dataset | null =
      dataset === 'accounts' && libraryBookmarks.length > 0 && libraryAccounts.length === 0
        ? 'bookmarks'
        : dataset === 'bookmarks' && libraryAccounts.length > 0 && libraryBookmarks.length === 0
          ? 'accounts'
          : null
    const showActions = hasFilter || hasKeyword || Boolean(otherDataset) || libraries.length > 1
    return (
      <div className="insights-empty">
        <p className="empty-hint">{emptyHint}</p>
        {showActions && (
          <div className="insights-empty__actions">
            {hasFilter && (
              <button type="button" className="button button--ghost button--small" onClick={clearFilters}>
                {tr('清空筛选', 'Clear filters', '清空篩選')}
              </button>
            )}
            {hasKeyword && (
              <button type="button" className="button button--ghost button--small" onClick={() => setKeyword('')}>
                {tr('清空搜索', 'Clear search', '清空搜尋')}
              </button>
            )}
            {otherDataset && (
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => patchMemory({ dataset: otherDataset })}
              >
                {otherDataset === 'bookmarks'
                  ? tr('看看书签', 'See bookmarks', '看看書籤')
                  : tr('看看账号', 'See accounts', '看看帳號')}
              </button>
            )}
            {libraries.length > 1 && (
              <button type="button" className="button button--ghost button--small" onClick={() => setPickerOpen(true)}>
                {tr('换个数据库', 'Switch database', '換個資料庫')}
              </button>
            )}
          </div>
        )}
      </div>
    )
  }

  const scopeTitle = current ? current.name : tr('没有打开的数据库', 'No database open', '沒有開啟的資料庫')
  const exportLabel =
    dataset === 'accounts'
      ? tr('导出报表', 'Export report', '匯出報表')
      : tr('导出统计', 'Export insights', '匯出統計')

  return (
    <section className="page-section account-insights">
      <header className="insights-header">
        <div className="insights-scope" ref={scopeRef}>
          {current && (
            <span className="insights-scope__mark" style={{ background: current.color }}>
              {current.name.slice(0, 1).toLocaleUpperCase()}
            </span>
          )}
          <div className="insights-scope__text">
            <div className="insights-scope__line">
              <button
                type="button"
                className="insights-scope__picker"
                onClick={() => setPickerOpen((value) => !value)}
                aria-haspopup="listbox"
                aria-expanded={pickerOpen}
                disabled={libraries.length === 0}
              >
                <strong>{scopeTitle}</strong>
                <ChevronDown size={14} />
              </button>
              {current && (
                <span className={`insights-badge ${locked ? 'is-muted' : 'is-quiet'}`}>
                  {locked ? (
                    <>
                      <Lock size={11} />
                      {tr('已锁定', 'Locked', '已鎖定')}
                    </>
                  ) : (
                    tr('已解锁', 'Unlocked', '已解鎖')
                  )}
                </span>
              )}
            </div>
            <small className="insights-scope__meta">
              {current
                ? [sourceLabel(current), current.fileName].filter(Boolean).join(' · ')
                : tr('打开一个数据库后再看统计', 'Open a database to see insights', '開啟一個資料庫後再看統計')}
            </small>
          </div>
          {pickerOpen && (
            <>
              <button
                type="button"
                className="insights-scope__backdrop"
                aria-label={tr('关闭数据库列表', 'Close database list', '關閉資料庫列表')}
                onClick={() => setPickerOpen(false)}
              />
              <div className="insights-scope__menu" role="listbox" aria-label={tr('选择数据库', 'Choose a database', '選擇資料庫')}>
                {libraries.map((library) => (
                  <button
                    key={library.id}
                    type="button"
                    role="option"
                    aria-selected={library.id === libraryId}
                    className={`insights-scope__option${library.id === libraryId ? ' is-active' : ''}`}
                    onClick={() => chooseLibrary(library.id)}
                  >
                    <span className="insights-scope__dot" style={{ background: library.color }} />
                    <span className="insights-scope__option-main">
                      <strong>{library.name}</strong>
                      <small>
                        {sourceLabel(library)}
                        {library.fileName ? ` · ${library.fileName}` : ''}
                      </small>
                    </span>
                    {library.locked && <Lock size={12} />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="insights-actions">
          <div className="segmented-control insights-tabs" role="tablist" aria-label={tr('数据集', 'Dataset', '資料集')}>
            {DATASETS.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={dataset === id}
                className={dataset === id ? 'is-active' : ''}
                onClick={() => patchMemory({ dataset: id })}
              >
                {id === 'accounts'
                  ? tr('账号', 'Accounts', '帳號')
                  : id === 'bookmarks'
                    ? tr('书签', 'Bookmarks', '書籤')
                    : tr('交叉', 'Cross', '交叉')}
              </button>
            ))}
          </div>
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() => void exportReport()}
            disabled={exporting || locked || total === 0}
          >
            <Download size={14} />
            {exportLabel}
          </button>
        </div>
      </header>

      <p className="insights-scope__note">
        {current
          ? tr(
              `仅统计「${current.name}」· 不跨库合并`,
              `Counting “${current.name}” only · nothing merged across databases`,
              `僅統計「${current.name}」· 不跨庫合併`
            )
          : tr('没有打开的数据库', 'No database open', '沒有開啟的資料庫')}
      </p>

      <div className="account-insights__stats">
        {kpis.map((item) => {
          const Icon = item.icon
          const active = activeFilters.includes(item.id)
          return (
            <button
              key={item.id}
              type="button"
              className={`insights-kpi${active ? ' is-active' : ''}`}
              onClick={() => toggleFilter(item.id)}
              aria-pressed={active}
              disabled={locked}
            >
              <Icon size={16} />
              <strong>{locked ? '—' : item.value}</strong>
              <span>{item.label}</span>
              <small>{locked ? tr('解锁后查看', 'Unlock to see', '解鎖後查看') : item.hint}</small>
            </button>
          )
        })}
      </div>

      <div className="insights-toolbar">
        <label className="insights-search">
          <Search size={15} />
          <input
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            placeholder={tr('只在本库内搜索站点、用户名、分组或备注', 'Search sites, usernames, groups or notes in this database', '只在本庫內搜尋站點、使用者名稱、分組或備註')}
            aria-label={tr('在本库内搜索', 'Search this database', '在本庫內搜尋')}
            disabled={locked}
          />
          <span>{locked ? '—' : tr(`找到 ${found} / 共 ${total}`, `${found} of ${total}`, `找到 ${found} / 共 ${total}`)}</span>
        </label>
        <div className="insights-toolbar__right">
          {dataset === 'bookmarks' && (
            <div className="segmented-control insights-view-toggle" role="group" aria-label={tr('书签分组方式', 'Bookmark grouping', '書籤分組方式')}>
              <button
                type="button"
                className={memory.bookmarkView === 'group' ? 'is-active' : ''}
                onClick={() => patchMemory({ bookmarkView: 'group' })}
              >
                {tr('按分组', 'By group', '按分組')}
              </button>
              <button
                type="button"
                className={memory.bookmarkView === 'domain' ? 'is-active' : ''}
                onClick={() => patchMemory({ bookmarkView: 'domain' })}
              >
                {tr('按域名', 'By domain', '按網域')}
              </button>
            </div>
          )}
          <label className="insights-sort">
            <span>{tr('排序', 'Sort', '排序')}</span>
            <select
              value={sort}
              onChange={(event) => patchMemory({ sort: event.target.value as SortId })}
              aria-label={tr('排序方式', 'Sort order', '排序方式')}
            >
              {SORTS.map((id) => (
                <option key={id} value={id}>
                  {id === 'risk'
                    ? tr('风险优先', 'Risk first', '風險優先')
                    : id === 'recent'
                      ? tr('最近使用', 'Recently used', '最近使用')
                      : tr('名称', 'Name', '名稱')}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {activeFilters.length > 0 && (
        <div className="insights-chips">
          <span className="insights-chips__label">{tr('已选条件', 'Selected', '已選條件')}</span>
          {activeFilters.map((id) => (
            <button key={id} type="button" className="insights-chip" onClick={() => toggleFilter(id)}>
              {filterLabel(id)}
              <X size={12} />
            </button>
          ))}
          <button type="button" className="insights-chip insights-chip--clear" onClick={clearFilters}>
            {tr('清空筛选', 'Clear filters', '清空篩選')}
          </button>
        </div>
      )}

      {current && locked && (
        <form className="insights-locked" onSubmit={(event) => void unlockLibrary(event)}>
          <span className="insights-locked__icon">
            <Lock size={18} />
          </span>
          <strong>{tr(`「${current.name}」已锁定`, `“${current.name}” is locked`, `「${current.name}」已鎖定`)}</strong>
          <p>
            {tr(
              '解锁后才能统计它的账号与书签。锁定的数据库不出数字、不读缓存，也不参与任何跨库合并。',
              'Unlock it to count its accounts and bookmarks. A locked database shows no numbers, reads no cache and joins no cross-database merge.',
              '解鎖後才能統計它的帳號與書籤。鎖定的資料庫不出數字、不讀快取，也不參與任何跨庫合併。'
            )}
          </p>
          <label className="insights-locked__field">
            <span className="field__label">{tr('数据库密码', 'Database password', '資料庫密碼')}</span>
            <span className="input-shell">
              <KeyRound size={15} />
              <input
                type="password"
                value={unlockPassword}
                onChange={(event) => setUnlockPassword(event.target.value)}
                autoComplete="current-password"
                placeholder={tr('输入这个数据库的密码', 'Password of this database', '輸入這個資料庫的密碼')}
              />
            </span>
          </label>
          {unlockError && <p className="form-error">{unlockError}</p>}
          <button className="button button--primary" type="submit" disabled={unlockBusy || !unlockPassword}>
            {unlockBusy ? tr('解锁中…', 'Unlocking…', '解鎖中…') : tr('解锁数据库', 'Unlock database', '解鎖資料庫')}
          </button>
        </form>
      )}

      {current && !locked && libraryAccounts.length === 0 && libraryBookmarks.length === 0 && (
        <p className="empty-hint">
          {tr(
            `「${current.name}」里还没有账号或书签，先去账号页添加几个再回来看统计。`,
            `“${current.name}” has no accounts or bookmarks yet — add some first.`,
            `「${current.name}」裡還沒有帳號或書籤，先去帳號頁新增幾個再回來看統計。`
          )}
        </p>
      )}

      {current && !locked && dataset === 'accounts' && (libraryAccounts.length > 0 || libraryBookmarks.length > 0) && (
        <div className="insights-list">
          {accountBuckets.length === 0 ? (
            renderEmpty()
          ) : (
            accountBuckets.map((bucket) => renderBucket(bucket, renderAccountRow))
          )}
        </div>
      )}

      {current && !locked && dataset === 'bookmarks' && (libraryAccounts.length > 0 || libraryBookmarks.length > 0) && (
        <div className="insights-list">
          {bookmarkBuckets.length === 0 ? (
            renderEmpty()
          ) : (
            bookmarkBuckets.map((bucket) => renderBucket(bucket, renderBookmarkRow))
          )}
        </div>
      )}

      {current && !locked && dataset === 'cross' && (libraryAccounts.length > 0 || libraryBookmarks.length > 0) && (
        <div className="insights-list">
          {crossSections.length === 0 ? (
            renderEmpty()
          ) : (
            crossSections.map((section) => (
              <article className="insights-bucket insights-bucket--cross" key={section.id}>
                <header className="insights-bucket__head">
                  <span className="insights-bucket__toggle insights-bucket__toggle--static">
                    <Globe2 size={15} className="insights-bucket__chevron" />
                    <strong>{section.title}</strong>
                    <span className="insights-bucket__count">{section.rows.length}</span>
                  </span>
                  <small>{section.hint}</small>
                </header>
                <div className="insights-bucket__rows">
                  {section.rows.map((row) => (
                    <div className="insights-cross-row" key={row.host}>
                      <div className="insights-cross-row__host">
                        <strong>
                          <Highlight text={row.host} query={keyword} />
                        </strong>
                        <small>
                          {tr(
                            `${row.accounts.length} 个账号 · ${row.bookmarks.length} 个书签`,
                            `${row.accounts.length} accounts · ${row.bookmarks.length} bookmarks`,
                            `${row.accounts.length} 個帳號 · ${row.bookmarks.length} 個書籤`
                          )}
                        </small>
                        {row.kind !== 'public' && (
                          <span className="insights-badge is-muted">
                            {row.kind === 'invalid' ? tr('无法解析', 'Unparseable', '無法解析') : tr('内网', 'Internal', '內網')}
                          </span>
                        )}
                      </div>
                      {row.inconsistent && <span className="insights-badge is-warning">{tr('凭证不一致', 'Credentials differ', '憑證不一致')}</span>}
                      {row.accounts.length > 0 && row.bookmarks.length === 0 && (
                        <span className="insights-badge is-muted">{tr('缺书签', 'No bookmark', '缺書籤')}</span>
                      )}
                      <div className="insights-cross-row__rows">
                        {row.accounts.map(renderAccountRow)}
                        {row.bookmarks.map(renderBookmarkRow)}
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))
          )}
        </div>
      )}

      <p className="account-insights__note">
        {current
          ? tr(
              `统计范围只限「${current.name}」：账号与书签按域名（去掉 www）归并，用户名相同才视为同一身份，不区分大小写。切换数据库会换成另一本账，不做跨库对比；导出的报表也只含该库的汇总与计数，不含密码。`,
              `This view only covers “${current.name}”: accounts and bookmarks are merged by host (www removed), and identities match case-insensitively on username. Switching a database switches the ledger — no cross-database comparison, and exports contain that database's counts only, never passwords.`,
              `統計範圍只限「${current.name}」：帳號與書籤按網域（去掉 www）合併，使用者名稱相同才視為同一身分，不分大小寫。切換資料庫會換成另一本帳，不做跨庫對比；匯出的報表也只含該庫的彙總與計數，不含密碼。`
            )
          : tr(
              '打开一个数据库后，这里按数据库分别统计；不跨库合并，也不做跨库对比。',
              'Open a database first: insights are counted per database, never merged or compared across databases.',
              '開啟一個資料庫後，這裡按資料庫分別統計；不跨庫合併，也不做跨庫對比。'
            )}
      </p>
    </section>
  )
}
