import { useEffect, useState } from 'react'
import { Bookmark, Eye, EyeOff, Fingerprint, FolderOpen, Globe2, KeyRound, LockKeyhole, Plus } from 'lucide-react'
import type { AccountTab, DataImportResult, LocalDatabaseOpenSelection } from '@shared/types'
import { useI18n } from '../i18n'
import databaseMarkUrl from '../assets/database-mark.png'
import { AccountTransferControls } from './AccountTransferControls'
import { BookmarkImportButton } from './BookmarkImportButton'
import { DatabaseShelf } from './DatabaseShelf'
import { LoadingSpinner } from './LoadingSpinner'
import type { Notify } from './Toast'

export function EmptyState({
  title,
  description,
  action,
  bookmark = false,
  eyebrow,
  icon
}: {
  title: string
  description: string
  action?: React.ReactNode
  bookmark?: boolean
  eyebrow?: string
  icon?: React.ReactNode
}): React.JSX.Element {
  const { tr } = useI18n()
  return (
    <div className="empty-state">
      <div className="empty-state__art" aria-hidden="true">
        <span />
        <span />
        <span>
          {icon ? (
            icon
          ) : bookmark ? (
            <Bookmark size={27} strokeWidth={1.6} />
          ) : (
            <KeyRound size={27} strokeWidth={1.6} />
          )}
        </span>
      </div>
      <span className="eyebrow">
        {eyebrow ??
          (bookmark
            ? tr('导入浏览器书签', 'IMPORT YOUR BROWSERS', '匯入瀏覽器書籤')
            : tr('第一份登录账号', 'YOUR FIRST LOGIN', '第一份登入帳號'))}
      </span>
      <h2>{title}</h2>
      <p>{description}</p>
      {action}
    </div>
  )
}

export function DatabaseLockedState(props: Parameters<typeof DatabaseLockedView>[0]): React.JSX.Element {
  return <DatabaseLockedView key={props.tab.id} {...props} />
}

function DatabaseLockedView({
  tab,
  notify,
  onUnlock,
  onCreate,
  onImported
}: {
  tab: AccountTab
  notify: Notify
  onUnlock: (password: string) => Promise<void>
  onCreate: () => void
  onImported: (result: DataImportResult) => void
}): React.JSX.Element {
  const { tr } = useI18n()
  const [password, setPassword] = useState('')
  const [reveal, setReveal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [openDatabaseRequest, setOpenDatabaseRequest] = useState(0)
  const [openingDatabase, setOpeningDatabase] = useState(false)
  /** 这个库开了 Windows Hello 解锁确认：输完密码还要过一次系统验证。 */
  const [helloGated, setHelloGated] = useState(false)

  useEffect(() => {
    let cancelled = false
    void window.autologin.vault
      .status()
      .then((status) => {
        if (!cancelled) setHelloGated(status.helloGates.includes(tab.id))
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [tab.id])

  async function submit(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (busy || password.length === 0) return
    setBusy(true)
    setError('')
    try {
      await onUnlock(password)
      setPassword('')
      notify('success', tr('数据库已解锁', 'Database unlocked.', '資料庫已解鎖'))
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message
          ? reason.message
          : tr(
              '数据库密码不正确',
              'That database password is wrong.',
              '資料庫密碼不正確'
            )
      )
      setPassword('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      className="empty-state library-database-empty-state library-database-locked-state"
      aria-label={tr('数据库已锁定', 'Database locked', '資料庫已鎖定')}
    >
      <span className="library-database-locked-state__mark" aria-hidden="true">
        <img src={databaseMarkUrl} alt="" />
      </span>
      <h2>{tab.name}</h2>
      <p>
        {tr(
          '这个数据库已锁定。输入它自己的密码即可继续，其他数据库不受影响。',
          'This database is locked. Enter its own password to continue; other databases are unaffected.',
          '這個資料庫已鎖定。輸入它自己的密碼即可繼續，其他資料庫不受影響。'
        )}
      </p>
      {helloGated ? (
        <p className="library-database-locked-state__hello">
          <Fingerprint size={14} />
          <span>
            {tr(
              '输完密码还要用 Windows Hello 确认一次。',
              'After the password, Windows Hello verifies it is you.',
              '輸完密碼還要用 Windows Hello 確認一次。'
            )}
          </span>
        </p>
      ) : null}
      <form className="library-database-locked-state__form" onSubmit={(event) => void submit(event)}>
        <div className={`input-shell${error ? ' is-error' : ''}`}>
          <LockKeyhole size={16} />
          <input
            type={reveal ? 'text' : 'password'}
            value={password}
            autoComplete="current-password"
            data-autofocus
            placeholder={tr('数据库密码', 'Database password', '資料庫密碼')}
            aria-label={tr('数据库密码', 'Database password', '資料庫密碼')}
            aria-invalid={error ? true : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button
            type="button"
            className="input-text-action"
            aria-label={
              reveal
                ? tr('隐藏密码', 'Hide password', '隱藏密碼')
                : tr('显示密码', 'Show password', '顯示密碼')
            }
            onClick={() => setReveal((value) => !value)}
          >
            {reveal ? <EyeOff size={16} /> : <Eye size={16} />}
            <span>
              {reveal
                ? tr('隐藏', 'Hide', '隱藏')
                : tr('显示', 'Show', '顯示')}
            </span>
          </button>
        </div>
        <button
          type="submit"
          className={`button button--primary${busy ? ' is-loading' : ''}`}
          disabled={busy || password.length === 0}
          aria-busy={busy}
        >
          {busy ? (
            <LoadingSpinner size={16} />
          ) : (
            <LockKeyhole size={16} />
          )}
          {tr('解锁数据库', 'Unlock database', '解鎖資料庫')}
        </button>
      </form>
      {error ? <p className="form-error">{error}</p> : null}
      <AccountTransferControls
        tabId=""
        renderControls={false}
        openDatabaseRequest={openDatabaseRequest}
        onDatabaseBusyChange={setOpeningDatabase}
        onCreateTab={async () => onCreate()}
        onImported={onImported}
        notify={notify}
      />
    </section>
  )
}

export function DatabaseWorkspaceEmptyState({
  bookmarkMode = false,
  creating,
  onCreate,
  onImported,
  onSwitchTab,
  onOpenSelection,
  notify
}: {
  bookmarkMode?: boolean
  creating: boolean
  onCreate: () => Promise<void>
  onImported: (result: DataImportResult) => void
  /** 点启动页的库卡片：已经在标签条上的直接切过去。 */
  onSwitchTab: (tabId: string) => void
  /** 外部库要密码：交给上层弹解锁框。 */
  onOpenSelection: (selection: LocalDatabaseOpenSelection) => void
  notify: Notify
}): React.JSX.Element {
  const { tr } = useI18n()
  const [openDatabaseRequest, setOpenDatabaseRequest] = useState(0)
  const [openingDatabase, setOpeningDatabase] = useState(false)
  const busy = creating || openingDatabase

  return (
    <section
      className="empty-state library-database-empty-state"
      aria-label={
        bookmarkMode
          ? tr(
              '没有打开的书签标签页',
              'No bookmark tab is open',
              '沒有開啟的書籤標籤頁'
            )
          : tr('没有打开的数据库', 'No database is open', '沒有開啟的資料庫')
      }
    >
      <h2>
        {bookmarkMode
          ? tr('还没有书签标签页', 'No bookmark tabs yet', '尚未有書籤標籤頁')
          : tr(
              '打开一个数据库开始使用',
              'Open a database to get started',
              '開啟資料庫開始使用'
            )}
      </h2>
      <p>
        {bookmarkMode
          ? tr(
              '新建一个书签标签页，或导入浏览器书签开始使用。',
              'Create a bookmark tab or import browser bookmarks to get started.',
              '建立一個書籤標籤頁，或匯入瀏覽器書籤開始使用。'
            )
          : tr(
              '所有数据库标签页都已关闭。新建本地数据库，或选择已有的 AutoLogin、KDBX 文件继续。',
              'All database tabs are closed. Create a local database or open an existing AutoLogin or KDBX file.',
              '所有資料庫分頁都已關閉。建立本機資料庫，或選擇既有的 AutoLogin、KDBX 檔案繼續。'
            )}
      </p>
      {!bookmarkMode && (
        <DatabaseShelf
          onOpenFile={() => setOpenDatabaseRequest((value) => value + 1)}
          onSwitchTab={onSwitchTab}
          onOpenSelection={onOpenSelection}
          notify={notify}
        />
      )}
      <div className="library-database-empty-state__actions">
        <button
          type="button"
          className={`button button--primary${creating ? ' is-loading' : ''}`}
          onClick={() => void onCreate()}
          // 打开本地文件时不禁用主按钮：系统文件对话框本身是模态的，
          // 禁用只会让两个空状态页的主按钮看起来不是同一种按钮。
          disabled={creating}
          aria-busy={creating}
        >
          {creating ? (
            <LoadingSpinner size={16} />
          ) : (
            <Plus size={16} />
          )}
          {creating
            ? tr('正在创建…', 'Creating…', '正在建立…')
            : bookmarkMode
              ? tr('新建书签标签页', 'New bookmark tab', '新增書籤標籤頁')
              : tr('新建数据库', 'New database', '新增資料庫')}
        </button>
        {bookmarkMode ? (
          <BookmarkImportButton
            showLabel
            buttonClassName="button button--ghost"
            onImported={onImported}
            notify={notify}
          />
        ) : (
          <button
            type="button"
            className="button button--ghost"
            onClick={() => setOpenDatabaseRequest((value) => value + 1)}
            disabled={busy}
            aria-busy={openingDatabase}
          >
            {openingDatabase ? (
              <LoadingSpinner size={16} />
            ) : (
              <FolderOpen size={16} />
            )}
            {openingDatabase
              ? tr('正在打开…', 'Opening…', '正在開啟…')
              : tr('打开其他数据库', 'Open another database', '開啟其他資料庫')}
          </button>
        )}
      </div>
      {!bookmarkMode && (
        <AccountTransferControls
          tabId=""
          renderControls={false}
          openDatabaseRequest={openDatabaseRequest}
          onDatabaseBusyChange={setOpeningDatabase}
          onCreateTab={onCreate}
          onImported={onImported}
          notify={notify}
        />
      )}
    </section>
  )
}

export function CompactEmptyState({
  title,
  description,
  icon,
  actions,
  className = ''
}: {
  title: string
  description: string
  icon?: React.ReactNode
  actions?: React.ReactNode
  className?: string
}): React.JSX.Element {
  return (
    <div className={`empty-state empty-state--compact ${className}`.trim()}>
      {icon ?? <Globe2 size={26} />}
      <h2>{title}</h2>
      <p>{description}</p>
      {actions ? <div className="empty-state__actions">{actions}</div> : null}
    </div>
  )
}
