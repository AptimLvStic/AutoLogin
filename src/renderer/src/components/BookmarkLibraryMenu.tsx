import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bookmark, ChevronDown, FolderOpen, RotateCcw, Search, X } from 'lucide-react'
import type { BookmarkLibrary, BookmarkLibraryEntry, DataImportResult } from '@shared/types'
import { useI18n } from '../i18n'
import { LoadingSpinner } from './LoadingSpinner'

interface BookmarkLibraryMenuProps {
  /** 点一个已经存在的书签库标签页：直接切过去。 */
  onSelectTabId: (tabId: string) => void
  /** 从书签文件载入后，交给上层刷新标签条并选中新库。 */
  onImported: (result: DataImportResult) => void
  notify: (kind: 'success' | 'error' | 'info', message: string) => void
}

/**
 * 书签页标签条最左侧的书签库入口。
 *
 * 列表来自两处：保险库里的书签库标签页（已关闭的也在），
 * 以及数据目录 tabs/bookmarks 下扫到的书签文件（资源管理器里拷进来的、改名过的）。
 * 关掉的库点一下重新打开，没有标签页的文件点一下当作导入载入。
 */
export function BookmarkLibraryMenu({
  onSelectTabId,
  onImported,
  notify
}: BookmarkLibraryMenuProps): React.JSX.Element {
  const { tr } = useI18n()
  const [open, setOpen] = useState(false)
  const [library, setLibrary] = useState<BookmarkLibrary | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const loadBusyRef = useRef(false)
  const openBusyRef = useRef(false)
  const [anchor, setAnchor] = useState<{ top: number; left: number }>({ top: 0, left: 12 })
  const menuId = useId()

  const load = useCallback(async (): Promise<void> => {
    if (loadBusyRef.current) return
    loadBusyRef.current = true
    setBusy(true)
    try {
      setLibrary(await window.autologin.data.bookmarkLibrary())
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('读取书签库列表失败', 'Could not load bookmark libraries', '讀取書籤庫清單失敗')
      )
    } finally {
      loadBusyRef.current = false
      setBusy(false)
    }
  }, [notify, tr])

  // 每次打开都重新扫一遍磁盘：在资源管理器里改过名、刚关掉一个库，都能立刻反映出来。
  useEffect(() => {
    if (!open) return
    void load()
  }, [open, load])

  useEffect(() => {
    if (open) return
    setQuery('')
  }, [open])

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => searchRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    function place(): void {
      const rect = triggerRef.current?.getBoundingClientRect()
      if (!rect) return
      setAnchor({
        top: rect.bottom + 8,
        left: Math.max(12, Math.min(rect.left, window.innerWidth - 12 - 372))
      })
    }
    place()
    function onPointerDown(event: PointerEvent): void {
      const target = event.target as Node
      if (menuRef.current?.contains(target)) return
      if (triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        if (searchRef.current?.value) {
          setQuery('')
          searchRef.current.focus()
          return
        }
        setOpen(false)
        triggerRef.current?.focus()
        return
      }
      if (event.key === '/') {
        const active = document.activeElement
        const typing =
          active instanceof HTMLInputElement ||
          active instanceof HTMLTextAreaElement ||
          (active instanceof HTMLElement && active.isContentEditable)
        if (typing) return
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [open])

  async function openEntry(entry: BookmarkLibraryEntry): Promise<void> {
    if (openBusyRef.current) return
    if (entry.open && entry.tabId) {
      setOpen(false)
      onSelectTabId(entry.tabId)
      return
    }
    openBusyRef.current = true
    setBusy(true)
    try {
      if (entry.tabId) {
        // 关掉的标签页：保险库里的书签还在，放回标签条就能看。
        await window.autologin.tabs.reopen(entry.tabId)
        setOpen(false)
        onSelectTabId(entry.tabId)
        await load()
        return
      }
      if (!entry.exists) {
        notify(
          'error',
          tr('书签文件已被移动或删除，请刷新列表', 'The bookmark file is gone — refresh the list', '書籤檔已移動或刪除，請重新整理清單')
        )
        return
      }
      const result = await window.autologin.data.openBookmarkFile(entry.path)
      setOpen(false)
      onImported(result)
      await load()
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('载入书签失败', 'Could not load the bookmarks', '載入書籤失敗')
      )
    } finally {
      openBusyRef.current = false
      setBusy(false)
    }
  }

  function subtitleFor(entry: BookmarkLibraryEntry): string {
    const count = tr(
      entry.bookmarkCount + ' 条书签',
      entry.bookmarkCount + ' bookmarks',
      entry.bookmarkCount + ' 條書籤'
    )
    if (entry.open) return count + ' · ' + tr('已打开 · 点击切换', 'Open · click to switch', '已開啟 · 點擊切換')
    if (entry.tabId) {
      return count + ' · ' + tr('已关闭 · 点击重新打开', 'Closed · click to reopen', '已關閉 · 點擊重新開啟')
    }
    return count + ' · ' + tr('书签文件 · 点击载入', 'Bookmark file · click to load', '書籤檔 · 點擊載入')
  }

  function renderRow(entry: BookmarkLibraryEntry): React.JSX.Element {
    const missing = !entry.exists
    return (
      <div className={'db-library__row' + (missing ? ' is-missing' : '')} key={entry.path}>
        <div className="db-library__row-main">
          <button
            type="button"
            className="db-library__row-open"
            onClick={() => void openEntry(entry)}
            disabled={busy}
          >
            <span className="db-library__mark is-bookmarks">
              <Bookmark size={14} />
            </span>
            <span className="db-library__row-text">
              <strong title={entry.name}>{entry.name}</strong>
              <small>{missing ? tr('文件已移动或不存在', 'File moved or missing', '檔案已移動或不存在') : subtitleFor(entry)}</small>
            </span>
            {entry.open && <span className="db-library__badge">{tr('已打开', 'Open', '已開啟')}</span>}
            {missing && (
              <span className="db-library__badge is-missing">{tr('已失效', 'Missing', '已失效')}</span>
            )}
          </button>
          <div className="db-library__row-actions">
            <button
              type="button"
              className="db-library__row-action"
              aria-label={tr('在文件夹中显示', 'Show in folder', '在資料夾中顯示')}
              title={entry.path}
              disabled={busy}
              onClick={() => {
                void window.autologin.data.revealExportPath(entry.path).catch((error: unknown) => {
                  notify('error', error instanceof Error ? error.message : tr('无法打开文件夹', 'Could not open the folder', '無法開啟資料夾'))
                })
              }}
            >
              <FolderOpen size={14} />
            </button>
          </div>
        </div>
      </div>
    )
  }

  const entries = library?.entries ?? []
  const keyword = query.trim().toLocaleLowerCase()
  const matched = keyword
    ? entries.filter((entry) => (entry.name + '\n' + entry.path).toLocaleLowerCase().includes(keyword))
    : entries

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="account-tabs__library"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(!open)}
        aria-label={tr('书签库列表', 'Bookmark library list', '書籤庫清單')}
        title={tr('书签库列表：新建或切换', 'Bookmark libraries: create or switch', '書籤庫清單：新增或切換')}
      >
        <ChevronDown size={15} />
      </button>
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            className="db-library"
            role="dialog"
            aria-label={tr('书签库列表', 'Bookmark library list', '書籤庫清單')}
            aria-busy={busy}
            style={{ top: anchor.top, left: anchor.left }}
          >
            <div className="db-library__head">
              <span>{tr('书签库', 'Bookmark libraries', '書籤庫')}</span>
              <small>
                {busy
                  ? (
                      <span className="db-library__loading">
                        <LoadingSpinner size={13} />
                        {tr('读取中…', 'Loading…', '讀取中…')}
                      </span>
                    )
                  : keyword
                    ? tr(matched.length + ' 个匹配', matched.length + ' matched', matched.length + ' 個符合')
                    : tr(entries.length + ' 个', entries.length + ' total', entries.length + ' 個')}
              </small>
            </div>
            <div className="db-library__search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tr('搜索书签库…', 'Search bookmark libraries…', '搜尋書籤庫…')}
                aria-label={tr('搜索书签库', 'Search bookmark libraries', '搜尋書籤庫')}
                spellCheck={false}
                autoComplete="off"
              />
              {query.length > 0 && (
                <button
                  type="button"
                  className="db-library__search-clear"
                  aria-label={tr('清除搜索', 'Clear search', '清除搜尋')}
                  onClick={() => {
                    setQuery('')
                    searchRef.current?.focus()
                  }}
                >
                  <X size={13} />
                </button>
              )}
            </div>
            <div className="db-library__scroll">
              {matched.length > 0 && (
                <>
                  <span className="db-library__label">{tr('书签库', 'Libraries', '書籤庫')}</span>
                  {matched.map(renderRow)}
                </>
              )}
              {entries.length === 0 && !busy && (
                <p className="db-library__empty">
                  {tr('这里还没有书签库。新建一个，或从浏览器导入书签。', 'No bookmark libraries yet. Create one or import bookmarks.', '這裡還沒有書籤庫。新增一個，或從瀏覽器匯入書籤。')}
                </p>
              )}
              {entries.length > 0 && matched.length === 0 && !busy && (
                <p className="db-library__empty">
                  {tr(
                    '没有找到匹配「' + query.trim() + '」的书签库',
                    'No bookmark library matches "' + query.trim() + '"',
                    '沒有找到符合「' + query.trim() + '」的書籤庫'
                  )}
                </p>
              )}
            </div>
            <div className="db-library__foot">
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  void window.autologin.data.openBookmarksFolder().catch((error: unknown) => {
                    notify('error', error instanceof Error ? error.message : tr('无法打开书签目录', 'Could not open the bookmarks folder', '無法開啟書籤目錄'))
                  })
                }}
              >
                <FolderOpen size={15} />
                <span>{tr('打开所在文件夹', 'Open the folder', '開啟所在資料夾')}</span>
              </button>
              <button type="button" onClick={() => void load()} disabled={busy}>
                <RotateCcw size={15} />
                <span>{tr('刷新列表', 'Refresh', '重新整理')}</span>
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
