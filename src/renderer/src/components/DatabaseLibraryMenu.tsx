import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronDown,
  Database,
  FolderOpen,
  FolderSearch,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  Trash2,
  X
} from 'lucide-react'
import type { DatabaseLibrary, DatabaseLibraryEntry, LocalDatabaseOpenSelection } from '@shared/types'
import { useI18n } from '../i18n'
import { LoadingSpinner } from './LoadingSpinner'

interface DatabaseLibraryMenuProps {
  /** 打开系统文件对话框选一个外部库。 */
  onOpenFile: () => void
  /** 点击一个已经在标签条上的库：切过去，不重复打开。 */
  onSwitchTab: (tabId: string) => void
  /** 打开外部文件后拿到的选择结果，交给上层弹出密码框。 */
  onOpenSelection: (selection: LocalDatabaseOpenSelection) => void
  notify: (kind: 'success' | 'error' | 'info', message: string) => void
  /** 受控模式：由上层决定展开状态（例如设置页或旧入口复用）。 */
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** 受控模式下把面板锚定到外部按钮，自身不再渲染箭头按钮。 */
  anchorRef?: RefObject<HTMLElement | null>
}

/**
 * 标签条最左侧的库列表入口（方案「数据库打开流程重构」原型 A）。
 *
 * 点开的是「库」，不是文件对话框：固定区 → 最近打开 → 失效项就地处理 →
 * 「打开其他数据库…」入口。文件对话框降级成列表里的一项；新建数据库由标签条上的「+」负责。
 */
export function DatabaseLibraryMenu({
  onOpenFile,
  onSwitchTab,
  onOpenSelection,
  notify,
  open: controlledOpen,
  onOpenChange,
  anchorRef
}: DatabaseLibraryMenuProps): React.JSX.Element {
  const { tr } = useI18n()
  const [internalOpen, setInternalOpen] = useState(false)
  const controlled = controlledOpen !== undefined
  const open = controlled ? controlledOpen : internalOpen
  const setOpen = useCallback(
    (next: boolean) => {
      if (controlled) onOpenChange?.(next)
      else setInternalOpen(next)
    },
    [controlled, onOpenChange]
  )
  const [library, setLibrary] = useState<DatabaseLibrary | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const loadBusyRef = useRef(false)
  const openBusyRef = useRef(false)
  const [anchor, setAnchor] = useState<{ top: number; left?: number; right?: number }>({
    top: 0,
    right: 0
  })
  const menuId = useId()

  const load = useCallback(async (): Promise<void> => {
    if (loadBusyRef.current) return
    loadBusyRef.current = true
    setBusy(true)
    try {
      setLibrary(await window.autologin.data.databaseLibrary())
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('读取库列表失败', 'Could not load databases', '讀取資料庫清單失敗')
      )
    } finally {
      loadBusyRef.current = false
      setBusy(false)
    }
  }, [notify, tr])

  useEffect(() => {
    if (!open) return
    void load()
  }, [open, load])

  // 关掉面板时清空关键词，下次打开回到完整列表。
  useEffect(() => {
    if (open) return
    setQuery('')
  }, [open])

  // 打开后把焦点交给搜索框：面板的主要用途就是找一个库，直接开打。
  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => searchRef.current?.focus(), 20)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    function place(): void {
      const rect = (anchorRef?.current ?? triggerRef.current)?.getBoundingClientRect()
      if (!rect) return
      // 库列表按钮在标签条最左边，面板要向左对齐；右侧按钮（受控模式）继续右对齐。
      if (rect.left < window.innerWidth / 2) {
        setAnchor({
          top: rect.bottom + 8,
          left: Math.max(12, Math.min(rect.left, window.innerWidth - 12 - 372))
        })
      } else {
        setAnchor({ top: rect.bottom + 8, right: Math.max(12, window.innerWidth - rect.right) })
      }
    }
    place()
    function onPointerDown(event: PointerEvent): void {
      const target = event.target as Node
      if (menuRef.current?.contains(target)) return
      if (!controlled && triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        // 有搜索词时先清空关键词，再按一次才关闭面板。
        if (searchRef.current?.value) {
          setQuery('')
          searchRef.current.focus()
          return
        }
        setOpen(false)
        ;(anchorRef?.current ?? triggerRef.current)?.focus()
        return
      }
      // 斜杠直接跳到搜索框（焦点不在输入框里时）。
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
  }, [open, controlled, anchorRef])

  async function openEntry(entry: DatabaseLibraryEntry): Promise<void> {
    if (openBusyRef.current) return
    if (entry.openTabId) {
      setOpen(false)
      onSwitchTab(entry.openTabId)
      return
    }
    if (!entry.exists) {
      relocate(entry)
      return
    }
    openBusyRef.current = true
    setBusy(true)
    try {
      const selection = await window.autologin.data.openDatabasePath(entry.path)
      setOpen(false)
      if (!selection) return
      if (selection.kind === 'existing') {
        onSwitchTab(selection.tabId)
        notify(
          'success',
          tr(`已打开数据库：${selection.tabName}`, `Opened database: ${selection.tabName}`, `已開啟資料庫：${selection.tabName}`)
        )
      } else {
        onOpenSelection(selection)
      }
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('打开数据库失败', 'Could not open the database', '開啟資料庫失敗')
      )
    } finally {
      openBusyRef.current = false
      setBusy(false)
    }
  }

  async function togglePinned(entry: DatabaseLibraryEntry): Promise<void> {
    try {
      setLibrary(await window.autologin.data.pinDatabase({ path: entry.path, pinned: !entry.pinned }))
      notify(
        'success',
        entry.pinned
          ? tr('已取消固定', 'Unpinned', '已取消固定')
          : tr('已固定到列表顶部', 'Pinned to the top', '已固定至清單頂端')
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('更新固定状态失败', 'Could not update the pin', '更新固定狀態失敗')
      )
    }
  }

  async function forget(entry: DatabaseLibraryEntry): Promise<void> {
    try {
      await window.autologin.data.forgetRecentDatabase(entry.path)
      setLibrary(await window.autologin.data.databaseLibrary())
      notify(
        'info',
        tr('已从列表移除，磁盘上的文件没有被删除', 'Removed from the list — the file stays on disk', '已從清單移除，磁碟上的檔案沒有被刪除')
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('移除失败', 'Could not remove the entry', '移除失敗')
      )
    }
  }

  function relocate(entry: DatabaseLibraryEntry): void {
    setOpen(false)
    onOpenFile()
    void entry
  }

  function renderRow(entry: DatabaseLibraryEntry): React.JSX.Element {
    const missing = !entry.exists
    const isOpenTab = Boolean(entry.openTabId)
    // 悬停（或键盘聚焦）时把「固定 / 在文件夹中显示 / 从列表移除」直接摊在行尾，
    // 不再藏进 ⋯ 二级菜单。按钮常驻 DOM，只靠 CSS 控制可见性，读屏与 Tab 都能拿到。
    return (
      <div
        className={`db-library__row${missing ? ' is-missing' : ''}`}
        key={entry.path}
      >
        <div className="db-library__row-main">
          <button
            type="button"
            className="db-library__row-open"
            onClick={() => void openEntry(entry)}
            disabled={busy}
          >
            <span className={`db-library__mark is-${entry.kind}`}>
              {entry.name.slice(0, 1).toLocaleUpperCase()}
            </span>
            <span className="db-library__row-text">
              <strong>
                {entry.name}
                {entry.pinned && <Pin size={11} className="db-library__pin-mark" />}
              </strong>
              <small>
                {missing
                  ? tr('文件已移动或不存在', 'File moved or missing', '檔案已移動或不存在')
                  : isOpenTab
                    ? tr('已打开 · 点击切换', 'Open · click to switch', '已開啟 · 點擊切換')
                    : entry.path}
              </small>
            </span>
            {isOpenTab && <span className="db-library__badge">{tr('已打开', 'Open', '已開啟')}</span>}
            {missing && (
              <span className="db-library__badge is-missing">
                {tr('已失效', 'Missing', '已失效')}
              </span>
            )}
          </button>
          <div className="db-library__row-actions">
            <button
              type="button"
              className="db-library__row-action"
              aria-label={
                entry.pinned
                  ? tr('取消固定', 'Unpin', '取消固定')
                  : tr('固定到列表', 'Pin to top', '固定至頂端')
              }
              aria-pressed={entry.pinned}
              disabled={busy}
              onClick={() => void togglePinned(entry)}
            >
              {entry.pinned ? <PinOff size={14} /> : <Pin size={14} />}
            </button>
            {missing ? (
              <button
                type="button"
                className="db-library__row-action"
                aria-label={tr('重新定位…', 'Locate file…', '重新定位…')}
                onClick={() => relocate(entry)}
                disabled={busy}
              >
                <FolderSearch size={14} />
              </button>
            ) : (
              <button
                type="button"
                className="db-library__row-action"
                aria-label={tr('在文件夹中显示', 'Show in folder', '在資料夾中顯示')}
                title={entry.path}
                onClick={() => void window.autologin.data.revealExportPath(entry.path)}
                disabled={busy}
              >
                <FolderOpen size={14} />
              </button>
            )}
            {!isOpenTab && (
              <button
                type="button"
                className="db-library__row-action"
                aria-label={tr('从列表移除', 'Remove from list', '從清單移除')}
                onClick={() => void forget(entry)}
                disabled={busy}
              >
                <Trash2 size={14} />
              </button>
            )}
          </div>
        </div>
      </div>
    )
  }

  const entries = library?.entries ?? []
  const keyword = query.trim().toLocaleLowerCase()
  // 搜索时按名字和路径一起匹配：路径里带库名的情况很常见（同名的不同目录）。
  const matched = keyword
    ? entries.filter((entry) =>
        `${entry.name}\n${entry.path}`.toLocaleLowerCase().includes(keyword)
      )
    : entries
  const pinned = matched.filter((entry) => entry.pinned)
  const recent = matched.filter((entry) => !entry.pinned)

  return (
    <>
      {!controlled && (
        <button
          ref={triggerRef}
          type="button"
          className="account-tabs__library"
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-controls={open ? menuId : undefined}
          onClick={() => {
            setOpen(!open)
          }}
          aria-label={tr('库列表', 'Database list', '資料庫清單')}
          title={tr('库列表：新建或切换数据库', 'Databases: create or switch', '資料庫清單：新增或切換資料庫')}
        >
          <ChevronDown size={15} />
        </button>
      )}
      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            className="db-library"
            role="dialog"
            aria-label={tr('库列表', 'Database list', '資料庫清單')}
            aria-busy={busy}
            style={{
              top: anchor.top,
              ...(anchor.left !== undefined
                ? { left: anchor.left }
                : { right: anchor.right })
            }}
          >
            <div className="db-library__head">
              <span>{tr('数据库', 'Databases', '資料庫')}</span>
              <small>
                {busy
                  ? (
                      <span className="db-library__loading">
                        <LoadingSpinner size={13} />
                        {tr('读取中…', 'Loading…', '讀取中…')}
                      </span>
                    )
                  : keyword
                    ? tr(`${matched.length} 个匹配`, `${matched.length} matched`, `${matched.length} 個符合`)
                    : tr(`${entries.length} 个`, `${entries.length} total`, `${entries.length} 個`)}
              </small>
            </div>
            <div className="db-library__search">
              <Search size={14} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={tr('搜索数据库…', 'Search databases…', '搜尋資料庫…')}
                aria-label={tr('搜索数据库', 'Search databases', '搜尋資料庫')}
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
              {pinned.length > 0 && (
                <>
                  <span className="db-library__label">{tr('已固定', 'Pinned', '已固定')}</span>
                  {pinned.map(renderRow)}
                </>
              )}
              {recent.length > 0 && (
                <>
                  <span className="db-library__label">{tr('最近打开', 'Recent', '最近開啟')}</span>
                  {recent.map(renderRow)}
                </>
              )}
              {entries.length === 0 && !busy && (
                <p className="db-library__empty">
                  {tr('还没有记录。新建一个库，或打开其他数据库。', 'Nothing here yet. Create a database or open a file.', '還沒有記錄。新增資料庫，或開啟其他檔案。')}
                </p>
              )}
              {entries.length > 0 && matched.length === 0 && !busy && (
                <p className="db-library__empty">
                  {tr(
                    `没有找到匹配「${query.trim()}」的数据库`,
                    `No database matches "${query.trim()}"`,
                    `沒有找到符合「${query.trim()}」的資料庫`
                  )}
                </p>
              )}
            </div>
            <div className="db-library__foot">
              <button
                type="button"
                onClick={() => {
                  setOpen(false)
                  onOpenFile()
                }}
              >
                <FolderOpen size={15} />
                <span>{tr('打开其他数据库', 'Open another database', '開啟其他資料庫')}</span>
                <kbd>Ctrl O</kbd>
              </button>
              {library && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false)
                    void window.autologin.app.openDataLocation().catch((error: unknown) => {
                      notify(
                        'error',
                        error instanceof Error
                          ? error.message
                          : tr('无法打开数据目录', 'Could not open the data folder.', '無法開啟資料目錄')
                      )
                    })
                  }}
                >
                  <Database size={15} />
                  <span>{tr('数据目录', 'Data folder', '資料目錄')}</span>
                </button>
              )}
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
