import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ChevronRight,
  FolderOpen,
  FolderSearch,
  LoaderCircle,
  Pin,
  RotateCcw,
  Search,
  Trash2,
  X
} from 'lucide-react'
import type { DatabaseLibrary, DatabaseLibraryEntry, LocalDatabaseOpenSelection } from '@shared/types'
import { useI18n } from '../i18n'

interface DatabaseShelfProps {
  /** 打开系统文件对话框：首次打开与重新定位都走它。 */
  onOpenFile: () => void
  /** 点一个已经在标签条上的库：切过去，不重复打开。 */
  onSwitchTab: (tabId: string) => void
  /** 外部库需要密码：交给上层弹解锁框。 */
  onOpenSelection: (selection: LocalDatabaseOpenSelection) => void
  notify: (kind: 'success' | 'error' | 'info', message: string) => void
}

/**
 * 启动页的库列表（方案「数据库打开流程重构」原型 B）。
 *
 * 冷启动、所有标签页都关掉时，这一屏不该只给两个按钮：
 * 先把「你有哪些库」摆出来，文件对话框降级成最后一项。
 * 失效库就地处理，不让用户先去翻资源管理器再回来。
 */
export function DatabaseShelf({
  onOpenFile,
  onSwitchTab,
  onOpenSelection,
  notify
}: DatabaseShelfProps): React.JSX.Element {
  const { tr, formatDate } = useI18n()
  const [library, setLibrary] = useState<DatabaseLibrary | null>(null)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)

  const load = useCallback(async (): Promise<void> => {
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
      setBusy(false)
    }
  }, [notify, tr])

  useEffect(() => {
    void load()
  }, [load])

  async function openEntry(entry: DatabaseLibraryEntry): Promise<void> {
    if (entry.openTabId) {
      onSwitchTab(entry.openTabId)
      return
    }
    if (!entry.exists) {
      onOpenFile()
      return
    }
    setPending(entry.path)
    try {
      const selection = await window.autologin.data.openDatabasePath(entry.path)
      if (!selection) return
      if (selection.kind === 'existing') {
        onSwitchTab(selection.tabId)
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
      setPending(null)
    }
  }

  async function forget(entry: DatabaseLibraryEntry): Promise<void> {
    try {
      await window.autologin.data.forgetRecentDatabase(entry.path)
      await load()
      notify(
        'info',
        tr(
          '已从列表移除，磁盘上的文件没有被删除',
          'Removed from the list — the file stays on disk',
          '已從清單移除，磁碟上的檔案沒有被刪除'
        )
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

  const entries = library?.entries ?? []
  if (entries.length === 0) {
    return (
      <div className="db-shelf db-shelf--empty">
        {busy ? (
          <p className="db-shelf__hint">
            <LoaderCircle size={14} className="spin" />
            {tr('读取库列表…', 'Loading databases…', '讀取資料庫清單…')}
          </p>
        ) : (
          <p className="db-shelf__hint">
            {tr(
              '还没有打开过任何数据库。新建一个，或打开已有的 .autologin / .kdbx 文件。',
              'No database has been opened yet. Create one, or open an existing .autologin / .kdbx file.',
              '還沒有開啟過任何資料庫。新增一個，或開啟已有的 .autologin / .kdbx 檔案。'
            )}
          </p>
        )}
      </div>
    )
  }

  const keyword = query.trim().toLocaleLowerCase()
  // 名字和路径一起匹配：同名的库要靠路径区分。
  const matched = keyword
    ? entries.filter((entry) =>
        `${entry.name}\n${entry.path}`.toLocaleLowerCase().includes(keyword)
      )
    : entries

  const lastEntry =
    entries.find((entry) => entry.path === library?.lastOpenedPath) ??
    entries
      .filter((entry) => entry.lastOpenedAt)
      .sort((a, b) => b.lastOpenedAt.localeCompare(a.lastOpenedAt))[0]

  return (
    <div className="db-shelf">
      <div className="db-shelf__head">
        <span>{tr('你的数据库', 'Your databases', '你的資料庫')}</span>
        <div className="db-shelf__head-side">
          <small>
            {busy
              ? tr('读取中…', 'Loading…', '讀取中…')
              : keyword
                ? tr(`${matched.length} 个匹配`, `${matched.length} matched`, `${matched.length} 個符合`)
                : tr(`${entries.length} 个`, `${entries.length} total`, `${entries.length} 個`)}
          </small>
          <button
            type="button"
            className="db-shelf__refresh"
            onClick={() => void load()}
            disabled={busy}
            aria-label={tr('刷新列表', 'Refresh', '重新整理')}
            title={tr('刷新列表', 'Refresh', '重新整理')}
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>
      <div className="db-shelf__search">
        <Search size={14} aria-hidden="true" />
        <input
          ref={searchRef}
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={tr('搜索数据库…', 'Search databases…', '搜尋資料庫…')}
          aria-label={tr('搜索数据库', 'Search databases', '搜尋資料庫')}
          data-app-search
          data-app-search-priority={15}
          spellCheck={false}
          autoComplete="off"
        />
        {query.length > 0 && (
          <button
            type="button"
            className="db-shelf__search-clear"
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
      {!keyword && lastEntry?.lastOpenedAt && (
        <p className="db-shelf__last">
          {tr('上次用的是', 'Last used', '上次使用的是')}
          <strong>{lastEntry.name}</strong>
          <span>·</span>
          <span>
            {formatDate(lastEntry.lastOpenedAt, { dateStyle: 'medium', timeStyle: 'short' })}
          </span>
        </p>
      )}
      <div className="db-shelf__list">
        {keyword && matched.length === 0 && (
          <p className="db-shelf__no-match">
            {tr(
              `没有找到匹配「${query.trim()}」的数据库`,
              `No database matches "${query.trim()}"`,
              `沒有找到符合「${query.trim()}」的資料庫`
            )}
          </p>
        )}
        {matched.map((entry) => {
          const missing = !entry.exists
          const isOpen = Boolean(entry.openTabId)
          const loading = pending === entry.path
          return (
            <div
              key={entry.path}
              className={`db-shelf__card${missing ? ' is-missing' : ''}${isOpen ? ' is-open' : ''}`}
            >
              <button
                type="button"
                className="db-shelf__card-main"
                title={entry.path}
                onClick={() => void openEntry(entry)}
                disabled={loading}
              >
                <span className={`db-shelf__mark is-${entry.kind}`}>
                  {entry.name.slice(0, 1).toLocaleUpperCase()}
                </span>
                <span className="db-shelf__text">
                  <span className="db-shelf__name">
                    <strong>{entry.name}</strong>
                    {entry.pinned && <Pin size={11} className="db-shelf__pin" />}
                    {isOpen && (
                      <span className="db-shelf__badge">{tr('已打开', 'Open', '已開啟')}</span>
                    )}
                    {missing && (
                      <span className="db-shelf__badge is-missing">
                        {tr('文件已移动', 'File moved', '檔案已移動')}
                      </span>
                    )}
                  </span>
                  <small>
                    {missing
                      ? entry.path
                      : isOpen
                        ? tr('已打开 · 点击切换', 'Open · click to switch', '已開啟 · 點擊切換')
                        : entry.path}
                  </small>
                  {missing && (
                    <small className="db-shelf__missing-hint">
                      {tr(
                        '可能被移动、改名，或所在磁盘/移动硬盘已拔出。',
                        'It may have been moved or renamed, or its disk is unplugged.',
                        '可能被移動、改名，或所在磁碟/移動硬碟已拔出。'
                      )}
                    </small>
                  )}
                </span>
                {loading ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <ChevronRight size={15} className="db-shelf__chevron" />
                )}
              </button>
              {missing && (
                <div className="db-shelf__actions">
                  <button type="button" onClick={onOpenFile}>
                    <FolderSearch size={13} />
                    {tr('重新定位…', 'Locate file…', '重新定位…')}
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.autologin.data.revealExportPath(entry.path)}
                  >
                    <FolderOpen size={13} />
                    {tr('在文件夹中显示', 'Show in folder', '在資料夾中顯示')}
                  </button>
                  <button type="button" onClick={() => void forget(entry)}>
                    <Trash2 size={13} />
                    {tr('从列表移除', 'Remove from list', '從清單移除')}
                  </button>
                </div>
              )}
            </div>
          )
        })}
      </div>
      <p className="db-shelf__foot">
        {tr(
          '打开其他数据库…（首次打开某个库时才用它）',
          'Open another file… (only needed the first time)',
          '開啟其他檔案…（首次開啟某個庫時才用它）'
        )}
      </p>
    </div>
  )
}
