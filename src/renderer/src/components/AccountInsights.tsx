import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { FormEvent } from 'react'
import type { LucideIcon } from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  BarChart3,
  Bookmark,
  Check,
  ChevronDown,
  Copy,
  Database,
  Download,
  Globe2,
  KeyRound,
  Link2,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X
} from 'lucide-react'
import type { AccountTabSource, AccountWithSite } from '@shared/types'
import { useI18n } from '../i18n'
import { buildCsv } from '../insights-csv'
import { InsightsOverview } from './InsightsOverview'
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

type Dataset = 'accounts' | 'bookmarks'
type SortId = 'risk' | 'recent' | 'name'
type FilterId = string

interface AccountInsightsProps {
  accounts: AccountWithSite[]
  bookmarks: AccountWithSite[]
  /** 当前打开的数据库与书签库，统计页的切换器与标签栏共用这一份列表。 */
  libraries: InsightLibrary[]
  activeLibraryId?: string
  onSelectLibrary?: (tabId: string) => void
  onUnlockLibrary?: (tabId: string, password: string) => Promise<void>
  onOpenAccount: (account: AccountWithSite) => void
  /** 一个库都没打开时，空状态里的两个入口。 */
  onOpenAccounts?: () => void
  onOpenBookmarks?: () => void
  notify?: Notify
}

interface LibraryMemory {
  keywords: Record<Dataset, string>
  filters: Record<Dataset, FilterId[]>
  sort: SortId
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

interface Kpi {
  id: FilterId
  icon: LucideIcon
  value: number
  label: string
  hint: string
}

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
  keywords: { accounts: '', bookmarks: '' },
  filters: { accounts: [], bookmarks: [] },
  sort: 'risk',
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

// 统计页的滚动容器：内容区自己滚（.insights-main），左侧分隔线因此固定在视口高度内。
// 兜底仍兼容外层滚动容器，避免布局回退时跳转按钮失效。
function insightsScrollBox(): HTMLElement | null {
  const main = document.querySelector('.account-insights .insights-main') as HTMLElement | null
  if (main) return main
  return document.querySelector('.library-content-scroll--insights') as HTMLElement | null
}

export function AccountInsights({
  accounts,
  bookmarks,
  libraries,
  activeLibraryId,
  onSelectLibrary,
  onUnlockLibrary,
  onOpenAccount,
  onOpenAccounts,
  onOpenBookmarks,
  notify
}: AccountInsightsProps): React.JSX.Element {
  const { tr } = useI18n()
  const [selectedId, setSelectedId] = useState('')
  const [memories, setMemories] = useState<Record<string, LibraryMemory>>({})
  const [filterOpen, setFilterOpen] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [unlockPassword, setUnlockPassword] = useState('')
  const [unlockBusy, setUnlockBusy] = useState(false)
  const [unlockError, setUnlockError] = useState('')
  const [pendingNav, setPendingNav] = useState<'accounts' | 'bookmarks' | null>(null)
  const filterRef = useRef<HTMLDivElement | null>(null)
  const [jump, setJump] = useState({ canScroll: false, towardsBottom: true })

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
  // 数据集由库的来源决定：书签库只看书签，普通库只看账号。
  const dataset: Dataset = current?.source === 'bookmarks' ? 'bookmarks' : 'accounts'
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

  // 交叉数据集已经移除，但「凭证不一致」这项统计还要按域名把账号的用户名取出来比对。
  const inconsistentBookmarkIds = useMemo(() => {
    const accountNames = new Map<string, Set<string>>()
    for (const account of libraryAccounts) {
      const host = hostOf(account.site.startUrl)
      if (!host) continue
      const names = accountNames.get(host) ?? new Set<string>()
      const name = normalizeIdentity(account.username)
      if (name) names.add(name)
      accountNames.set(host, names)
    }
    const ids = new Set<string>()
    for (const bookmark of libraryBookmarks) {
      const names = accountNames.get(hostOf(bookmarkUrl(bookmark)))
      if (!names || names.size === 0) continue
      const name = normalizeIdentity(bookmark.username)
      if (name ? !names.has(name) : !bookmark.needsSecret) ids.add(bookmark.id)
    }
    return ids
  }, [libraryAccounts, libraryBookmarks])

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
      }
    }
  }, [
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

  // 书签固定按域名归并：用户已经去掉「按分组」这一档，书签不再按分组列出。
  const bookmarkBuckets = useMemo<Bucket[]>(() => {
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
  }, [sort, tr, visibleBookmarks])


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
      : [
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

  function filterLabel(id: FilterId): string {
    const found = kpis.find((item) => item.id === id)
    return found?.label ?? id
  }

  const total = dataset === 'accounts' ? libraryAccounts.length : libraryBookmarks.length
  const found = dataset === 'accounts' ? visibleAccounts.length : visibleBookmarks.length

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

  // 键盘：J / K 在结果行之间移动，Esc 先关筛选再清搜索。
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      const target = event.target as HTMLElement | null
      const editing = Boolean(target?.closest('input, textarea, select, [contenteditable="true"]'))
      const key = event.key.toLocaleLowerCase()
      if (event.key === 'Escape') {
        if (filterOpen) {
          setFilterOpen(false)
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
  }, [dataset, filterOpen, keyword, libraryId])

  // 筛选浮层：点外部收起。
  useEffect(() => {
    if (!filterOpen) return
    function onPointerDown(event: PointerEvent): void {
      if (!filterRef.current?.contains(event.target as Node)) setFilterOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [filterOpen])

  // 右下角的「回到顶部 / 回到底部」：统计页真正滚动的是 .insights-main。
  useEffect(() => {
    const box = insightsScrollBox()
    if (!box) return
    const scroller: HTMLElement = box
    function sync(): void {
      const max = scroller.scrollHeight - scroller.clientHeight
      const progress = max > 0 ? scroller.scrollTop / max : 1
      scroller.classList.toggle('is-scrolled', scroller.scrollTop > 2)
      setJump({ canScroll: max > 48, towardsBottom: progress < 0.5 })
    }
    sync()
    scroller.addEventListener('scroll', sync, { passive: true })
    const observer = new ResizeObserver(sync)
    observer.observe(scroller)
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild)
    const mutations = new MutationObserver(sync)
    mutations.observe(scroller, { childList: true, subtree: true })
    return () => {
      scroller.removeEventListener('scroll', sync)
      observer.disconnect()
      mutations.disconnect()
    }
  }, [dataset, keyword, libraryId, locked])

  function scrollInsights(to: 'top' | 'bottom'): void {
    const scroller = insightsScrollBox()
    if (!scroller) return
    scroller.scrollTo({ top: to === 'top' ? 0 : scroller.scrollHeight, behavior: 'smooth' })
  }

  async function exportReport(): Promise<void> {
    if (exporting || !current) return
    setExporting(true)
    try {
      const safeName = current.name.replace(/[\\/:*?"<>|]/g, '-')
      const stamp = new Date().toISOString().slice(0, 10)
      let header: string[]
      const rows: string[][] = []
      if (dataset === 'accounts') {
        header = [
          tr('分类', 'Category', '分類'),
          tr('站点', 'Site', '站點'),
          tr('登录地址', 'Address', '登入網址'),
          tr('用户名', 'Username', '使用者名稱'),
          tr('分组', 'Group', '分組'),
          tr('最后更新', 'Updated', '最後更新'),
          tr('标签', 'Tags', '標籤')
        ]
        for (const bucket of accountBuckets) {
          for (const account of bucket.items) {
            const tags = [
              account.sharesPassword ? tr('密码重复', 'Reused password', '重複密碼') : '',
              (daysSince(account.updatedAt) ?? 0) >= 90 ? tr('90 天未更新', 'Untouched 90 days', '90 天未更新') : '',
              !hasCredential(account) ? tr('缺凭证', 'No credentials', '缺憑證') : '',
              account.hasOtp ? 'OTP' : ''
            ]
              .filter(Boolean)
              .join(' / ')
            rows.push([
              bucket.title,
              account.site.name,
              account.site.startUrl,
              account.username,
              account.site.group || tr('未分组', 'Ungrouped', '未分組'),
              (account.updatedAt ?? '').slice(0, 10),
              tags
            ])
          }
        }
      } else {
        header = [
          tr('分类', 'Category', '分類'),
          tr('标题', 'Title', '標題'),
          tr('网址', 'Address', '網址'),
          tr('用户名', 'Username', '使用者名稱'),
          tr('凭证', 'Credentials', '憑證'),
          tr('备注', 'Note', '備註')
        ]
        for (const bucket of bookmarkBuckets) {
          for (const bookmark of bucket.items) {
            rows.push([
              bucket.title,
              bookmark.site.name,
              bookmarkUrl(bookmark),
              bookmark.username,
              hasCredential(bookmark)
                ? tr('有凭证', 'Has credentials', '有憑證')
                : tr('缺凭证', 'No credentials', '缺憑證'),
              (bookmark.note || bookmark.site.note || '').trim()
            ])
          }
        }
      }
      const saved = await window.autologin.data.saveText({
        content: buildCsv(header, rows),
        fileName: `AutoLogin-统计-${safeName}-${stamp}.csv`,
        extension: 'csv'
      })
      if (saved.canceled) {
        notify?.('info', tr('已取消导出', 'Export cancelled', '已取消匯出'))
        return
      }
      notify?.(
        'success',
        tr('统计报表已导出', 'Report exported', '統計報表已匯出'),
        fileToastActions(tr, saved.filePath, notify)
      )
    } catch (reason) {
      notify?.('error', reason instanceof Error ? reason.message : tr('导出失败', 'Export failed', '匯出失敗'))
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
          : tr(
              `「${libraryName}」里还没有书签。`,
              `“${libraryName}” has no bookmarks yet.`,
              `「${libraryName}」裡還沒有書籤。`
            )

  function renderEmpty(): React.JSX.Element {
    const hasFilter = activeFilters.length > 0
    const hasKeyword = Boolean(keyword.trim())
    // 数据集现在由当前库的来源决定，空态不再提供「切换到另一种数据」的入口，只能换库。
    const showActions = hasFilter || hasKeyword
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
          </div>
        )}
      </div>
    )
  }

  // 书签库和账号库在下拉里分开列，避免四种来源混在一串里看不出区别。
  const accountLibraries = libraries.filter((library) => library.source !== 'bookmarks')
  const bookmarkLibraries = libraries.filter((library) => library.source === 'bookmarks')
  const groupedLibraries = accountLibraries.length > 0 && bookmarkLibraries.length > 0

  // 每个库下面挂一个用量数字，左侧栏才不至于只剩一行库名。
  const libraryCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const account of accounts) {
      counts.set(account.tabId, (counts.get(account.tabId) ?? 0) + 1)
    }
    for (const bookmark of bookmarks) {
      counts.set(bookmark.tabId, (counts.get(bookmark.tabId) ?? 0) + 1)
    }
    return counts
  }, [accounts, bookmarks])

  function renderNavOption(library: InsightLibrary): React.JSX.Element {
    const active = library.id === libraryId
    return (
      <button
        key={library.id}
        type="button"
        className={`insights-nav__item${active ? ' is-active' : ''}`}
        onClick={() => chooseLibrary(library.id)}
        aria-current={active ? 'true' : undefined}
        title={[library.name, sourceLabel(library), library.locked ? tr('已锁定', 'Locked', '已鎖定') : '']
          .filter(Boolean)
          .join(' · ')}
      >
        <span className="insights-nav__dot" style={{ background: library.color }} />
        <span className="insights-nav__name">{library.name}</span>
        {library.locked ? (
          <Lock size={12} />
        ) : (
          <span className="insights-nav__count">{libraryCounts.get(library.id) ?? 0}</span>
        )}
      </button>
    )
  }

  // 左侧栏底部的两块内容：当前库的概况与本机合计，避免整列只剩一行库名。
  const navTiles = useMemo(() => {
    if (!current || current.locked) return []
    if (dataset === 'bookmarks') {
      return [
        { label: tr('书签', 'Bookmarks', '書籤'), value: libraryBookmarks.length },
        { label: tr('站点', 'Sites', '站點'), value: bookmarkHosts.size },
        { label: tr('同站多条', 'Same site', '同站多筆'), value: counts.bookmarks.sameHost },
        { label: tr('缺密码', 'No password', '缺密碼'), value: counts.bookmarks.missingCredential }
      ]
    }
    return [
      { label: tr('账号', 'Accounts', '帳號'), value: libraryAccounts.length },
      { label: tr('站点', 'Sites', '站點'), value: new Set(libraryAccounts.map((account) => account.site.id)).size },
      { label: tr('重复密码', 'Reused', '重複密碼'), value: counts.accounts.duplicate },
      { label: tr('待更新', 'Stale', '待更新'), value: counts.accounts.stale }
    ]
  }, [bookmarkHosts.size, counts, current, dataset, libraryAccounts, libraryBookmarks.length, tr])

  const deviceTotals = useMemo(() => {
    let accountTotal = 0
    let bookmarkTotal = 0
    for (const library of libraries) {
      const value = libraryCounts.get(library.id) ?? 0
      if (library.source === 'bookmarks') bookmarkTotal += value
      else accountTotal += value
    }
    return { accounts: accountTotal, bookmarks: bookmarkTotal }
  }, [libraries, libraryCounts])

  // 库列表放到页面左侧：锁定态下就是唯一的切库入口，解锁态下和顶部库卡并存。
  function renderLibraryNav(): React.JSX.Element {
    return (
      <div className="insights-nav-shell">
        <aside className="insights-nav" aria-label={tr('数据库', 'Databases', '資料庫')}>
          <div className="insights-nav__heading">
            <Database size={13} />
            <span>{tr('数据库', 'Databases', '資料庫')}</span>
          </div>
          <div className="insights-nav__list">
            {groupedLibraries ? (
              <>
                <span className="insights-nav__group">{tr('账号与保险库', 'Accounts and vaults', '帳號與保險庫')}</span>
                {accountLibraries.map(renderNavOption)}
                <span className="insights-nav__group">{tr('书签库', 'Bookmark libraries', '書籤庫')}</span>
                {bookmarkLibraries.map(renderNavOption)}
              </>
            ) : (
              libraries.map(renderNavOption)
            )}
          </div>
          {navTiles.length > 0 && (
            <div className="insights-nav__summary">
              <span className="insights-nav__footer-label">
                {tr('本库概况', 'This library', '本庫概況')}
              </span>
              <div className="insights-nav__tiles">
                {navTiles.map((tile) => (
                  <div className="insights-nav__tile" key={tile.label}>
                    <span>{tile.label}</span>
                    <strong>{tile.value}</strong>
                  </div>
                ))}
              </div>
            </div>
          )}
          {(deviceTotals.accounts > 0 || deviceTotals.bookmarks > 0) && (
            <div className="insights-nav__footer">
              <span className="insights-nav__footer-label">
                {tr('本机合计', 'On this device', '本機合計')}
              </span>
              <span className="insights-nav__footer-stat">
                <span>{tr('账号', 'Accounts', '帳號')}</span>
                <strong>{deviceTotals.accounts}</strong>
              </span>
              <span className="insights-nav__footer-stat">
                <span>{tr('书签', 'Bookmarks', '書籤')}</span>
                <strong>{deviceTotals.bookmarks}</strong>
              </span>
            </div>
          )}
        </aside>
      </div>
    )
  }

  // 一个库都没打开时给两个入口，而不是一张空表。
  if (!current) {
    // 换页是同步渲染，先让按钮上的加载动画转一拍再切，否则点下去像没反应。
    const goTo = (target: 'accounts' | 'bookmarks'): void => {
      if (pendingNav) return
      setPendingNav(target)
      window.setTimeout(() => {
        if (target === 'accounts') onOpenAccounts?.()
        else onOpenBookmarks?.()
      }, 320)
    }
    return (
      <section className="page-section account-insights account-insights--empty">
        <div className="insights-empty">
          <span className="insights-unlock__badge">
            <BarChart3 size={20} />
          </span>
          <h2 className="insights-unlock__title">
            {tr('还没有可以统计的库', 'Nothing to chart yet', '還沒有可以統計的庫')}
          </h2>
          <p className="insights-unlock__copy">
            {tr(
              '去账号页打开一个数据库，或者新建一个书签库，这里会显示站点的使用情况、风险与趋势。',
              'Open a database on the accounts page or create a bookmark library, and this page charts how you use your sites, where the risks are, and how things trend.',
              '去帳號頁開啟一個資料庫，或新增一個書籤庫，這裡會顯示站點的使用情況、風險與趨勢。'
            )}
          </p>
          <div className="insights-empty__actions" aria-busy={pendingNav !== null}>
            <button
              type="button"
              className="button button--primary"
              onClick={() => goTo('accounts')}
              disabled={!onOpenAccounts || pendingNav !== null}
            >
              {pendingNav === 'accounts' ? (
                <LoadingSpinner size={16} />
              ) : (
                <Users size={16} />
              )}
              {tr('打开账号', 'Open accounts', '開啟帳號')}
            </button>
            <button
              type="button"
              className="button button--ghost"
              onClick={() => goTo('bookmarks')}
              disabled={!onOpenBookmarks || pendingNav !== null}
            >
              {pendingNav === 'bookmarks' ? (
                <LoadingSpinner size={16} />
              ) : (
                <Bookmark size={16} />
              )}
              {tr('打开书签', 'Open bookmarks', '開啟書籤')}
            </button>
          </div>
        </div>
      </section>
    )
  }

  // 锁定态只做一件事：解锁。左侧照旧列出所有库（含未锁的书签库），右侧只留一张居中的解锁卡。
  if (current && locked) {
    return (
      <section className="page-section account-insights account-insights--locked">
        <div className="insights-layout">
          {renderLibraryNav()}
          <div className="insights-main">
            <div className="insights-unlock">
              <span className="insights-unlock__badge">
                <Lock size={20} />
              </span>
              <h2 className="insights-unlock__title">
                {tr(`「${current.name}」已锁定`, `“${current.name}” is locked`, `「${current.name}」已鎖定`)}
              </h2>
              <p className="insights-unlock__copy">
                {tr(
                  '输入这个库的密码就能看统计。锁定状态下不读任何数据，也不计入任何合计。',
                  'Enter this database’s password to see its insights. While it is locked, nothing is read and it joins no total.',
                  '輸入這個資料庫的密碼就能看統計。鎖定狀態下不讀任何資料，也不計入任何合計。'
                )}
              </p>
              <form className="insights-unlock__form" onSubmit={(event) => void unlockLibrary(event)}>
                <label className="insights-unlock__field">
                  <span className="insights-unlock__label">{tr('数据库密码', 'Database password', '資料庫密碼')}</span>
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
                <button className="button button--primary insights-unlock__submit" type="submit" disabled={unlockBusy || !unlockPassword}>
                  {unlockBusy ? tr('解锁中…', 'Unlocking…', '解鎖中…') : tr('解锁并查看统计', 'Unlock and see insights', '解鎖並查看統計')}
                </button>
              </form>
              {unlockError && <p className="form-error insights-unlock__error">{unlockError}</p>}
            </div>
          </div>
        </div>
      </section>
    )
  }

  const exportLabel =
    dataset === 'accounts'
      ? tr('导出报表', 'Export report', '匯出報表')
      : tr('导出统计', 'Export insights', '匯出統計')

  return (
    <section className="page-section account-insights">
      <div className="insights-layout">
        {renderLibraryNav()}
        <div className="insights-main">
          <div className="insights-page-head">
            <h2>{tr('统计', 'Insights', '統計')}</h2>
            <p>
              {dataset === 'accounts'
                ? tr('查看本库账号分布与需要关注的项目。', 'Review this database’s accounts and items needing attention.', '查看本庫帳號分布與需要關注的項目。')
                : tr('查看本库书签分布与凭证情况。', 'Review this library’s bookmarks and credentials.', '查看本庫書籤分布與憑證情況。')}
            </p>
          </div>
          <InsightsOverview
            title={tr('本库概览', 'Library overview', '本庫概覽')}
            totalLabel={dataset === 'accounts' ? tr('账号总数', 'Total accounts', '帳號總數') : tr('书签总数', 'Total bookmarks', '書籤總數')}
            total={total}
            metrics={kpis}
            selected={activeFilters}
            onToggle={toggleFilter}
          />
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
              <div className="insights-filters" ref={filterRef}>
                <button
                  type="button"
                  className={`insights-filters__trigger${activeFilters.length > 0 ? ' is-active' : ''}`}
                  onClick={() => setFilterOpen((value) => !value)}
                  aria-haspopup="true"
                  aria-expanded={filterOpen}
                  disabled={locked}
                >
                  <SlidersHorizontal size={14} />
                  {tr('筛选', 'Filter', '篩選')}
                  <ChevronDown size={13} />
                </button>
                {filterOpen && (
                  <>
                    <button
                      type="button"
                      className="insights-filters__backdrop"
                      aria-label={tr('关闭筛选', 'Close filters', '關閉篩選')}
                      onClick={() => setFilterOpen(false)}
                    />
                    <div
                      className="insights-filters__menu"
                      role="group"
                      aria-label={tr('按风险筛选', 'Filter by risk', '依風險篩選')}
                    >
                      <span className="insights-filters__heading">
                        {dataset === 'accounts'
                          ? tr('按风险筛选', 'Filter by risk', '依風險篩選')
                          : tr('按情况筛选', 'Filter bookmarks', '依情況篩選')}
                      </span>
                      {kpis.map((item) => {
                        const Icon = item.icon
                        const active = activeFilters.includes(item.id)
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-pressed={active}
                            className={`insights-filters__row${active ? ' is-active' : ''}`}
                            onClick={() => toggleFilter(item.id)}
                            disabled={locked}
                          >
                            <span className="insights-filters__icon">
                              <Icon size={14} />
                            </span>
                            <span className="insights-filters__text">
                              <strong>{item.label}</strong>
                              <small>{item.hint}</small>
                            </span>
                            <span className="insights-filters__value">{locked ? '—' : item.value}</span>
                            {active && <Check size={14} />}
                          </button>
                        )
                      })}
                      {activeFilters.length > 0 && (
                        <button type="button" className="insights-filters__clear" onClick={clearFilters}>
                          {tr('清空筛选', 'Clear filters', '清空篩選')}
                        </button>
                      )}
                    </div>
                  </>
                )}
              </div>
              <button
                type="button"
                className="button button--ghost button--small insights-toolbar__export"
                onClick={() => void exportReport()}
                disabled={exporting || locked || total === 0}
              >
                <Download size={14} />
                {exportLabel}
              </button>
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

          <p className="account-insights__note">
            {current
              ? dataset === 'accounts'
                ? tr(
                    `统计范围只限「${current.name}」：账号按站点归并（去掉 www），用户名相同才视为同一身份，不区分大小写。切换数据库会换成另一本账，不做跨库对比；导出的报表也只含该库的汇总与计数，不含密码。`,
                    `This view only covers “${current.name}”: accounts are merged by host (www removed), and identities match case-insensitively on username. Switching a database switches the ledger — no cross-database comparison, and exports contain that database's counts only, never passwords.`,
                    `統計範圍只限「${current.name}」：帳號按站點合併（去掉 www），使用者名稱相同才視為同一身分，不分大小寫。切換資料庫會換成另一本帳，不做跨庫對比；匯出的報表也只含該庫的彙總與計數，不含密碼。`
                  )
                : tr(
                    `统计范围只限「${current.name}」：书签按域名归并（去掉 www），同一域名下有多个书签时逐个列出。切换数据库会换成另一本账，不做跨库对比；导出的报表也只含该库的汇总与计数。`,
                    `This view only covers “${current.name}”: bookmarks are grouped by domain (www removed), and every bookmark under a domain is listed. Switching a database switches the ledger — no cross-database comparison, and exports contain that database's counts only.`,
                    `統計範圍只限「${current.name}」：書籤依網域歸併（去掉 www），同一網域下有多個書籤時逐個列出。切換資料庫會換成另一本帳，不做跨庫對比；匯出的報表也只含該庫的彙總與計數。`
                  )
              : tr(
                  '打开一个数据库后，这里按数据库分别统计；不跨库合并，也不做跨库对比。',
                  'Open a database first: insights are counted per database, never merged or compared across databases.',
                  '開啟一個資料庫後，這裡按資料庫分別統計；不跨庫合併，也不做跨庫對比。'
                )}
          </p>

          {createPortal(
            <div
              className={`insights-jump${jump.canScroll ? '' : ' is-hidden'}`}
              role="group"
              aria-label={tr('页面跳转', 'Page jump', '頁面跳轉')}
            >
              <button
                type="button"
                className="insights-jump__button"
                onClick={() => scrollInsights(jump.towardsBottom ? 'bottom' : 'top')}
                aria-label={
                  jump.towardsBottom
                    ? tr('跳到页面底部', 'Jump to bottom', '跳到頁面底部')
                    : tr('回到页面顶部', 'Back to top', '回到頁面頂部')
                }
                title={
                  jump.towardsBottom
                    ? tr('跳到页面底部', 'Jump to bottom', '跳到頁面底部')
                    : tr('回到页面顶部', 'Back to top', '回到頁面頂部')
                }
              >
                <span className="insights-jump__icon" key={jump.towardsBottom ? 'down' : 'up'}>
                  {jump.towardsBottom ? <ArrowDown size={18} /> : <ArrowUp size={18} />}
                </span>
              </button>
            </div>,
            document.body
          )}
        </div>
      </div>
    </section>
  )
}
