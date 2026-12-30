import { useCallback, useEffect, useRef, useState } from 'react'
import { InfoTip } from './InfoTip'
import {
  Database,
  Download,
  Fingerprint,
  FolderOpen,
  FolderSearch,
  KeyRound,
  LockKeyhole,
  LockKeyholeOpen,
  Pin,
  PinOff,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  X
} from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'
import type {
  AppSettings,
  AppSettingsPatch,
  DatabaseLibrary,
  DatabaseLibraryEntry,
  VaultCipher,
  VaultCryptoInfo,
  VaultKdfPreset
} from '@shared/types'
import {
  DEFAULT_VAULT_CRYPTO,
  VAULT_CIPHERS,
  VAULT_KDF_PARAMS,
  VAULT_KDF_PRESETS
} from '@shared/vault-crypto'
import { useI18n } from '../i18n'
import { ConfirmDialog, Modal } from './Modal'
import { DatabasePasswordDialog } from './DatabasePasswordDialog'
import { PageActionMenu } from './PageActionMenu'

type Notify = (kind: 'success' | 'error' | 'info', message: string) => void

interface BackupEditor {
  tabId: string
  name: string
  password: string
  confirm: string
  busy: boolean
  error: string
}

interface CryptoEditor {
  tabId: string
  name: string
  password: string
  cipher: VaultCipher
  kdf: VaultKdfPreset
  /** 这个库当前信封里的参数；读不到时为 null。 */
  current: VaultCryptoInfo | null
  busy: boolean
  error: string
}

interface DatabaseSettingsProps {
  settings: AppSettings
  onSettingsChange: (patch: AppSettingsPatch) => Promise<void>
  /** 关闭标签或改动库之后，让上层重新读一遍标签与数据。 */
  onDatabasesChanged: () => Promise<void>
  /** 锁定或解锁之后刷新保险库状态。 */
  onVaultStatusChange: () => Promise<void>
  /** 解锁要走 App 层的解锁流程（它会重新加载账号数据）。 */
  onUnlockDatabase: (tabId: string, password: string) => Promise<void>
  notify: Notify
}

/**
 * 设置 · 数据库：全应用唯一的库管理中心。
 *
 * 列表和标签条右侧的库列表是同一份数据；每行的「⋯」把安全操作、列表操作和
 * 危险操作分成三组：改密 / 导出 / 锁定解锁，固定 / 定位，最后才是移除。
 * 「移除」只从列表移除（打开着的标签会先关掉），磁盘文件不动。
 */
export function DatabaseSettings({
  settings,
  onSettingsChange,
  onDatabasesChanged,
  onVaultStatusChange,
  onUnlockDatabase,
  notify
}: DatabaseSettingsProps): React.JSX.Element {
  const { formatDate, tr } = useI18n()
  const [library, setLibrary] = useState<DatabaseLibrary | null>(null)
  const [busy, setBusy] = useState(false)
  const [locating, setLocating] = useState(false)
  const [pending, setPending] = useState<string | null>(null)
  const [menuPath, setMenuPath] = useState<string | null>(null)
  const [changeTarget, setChangeTarget] = useState<DatabaseLibraryEntry | null>(null)
  const [backupEditor, setBackupEditor] = useState<BackupEditor | null>(null)
  const [cryptoEditor, setCryptoEditor] = useState<CryptoEditor | null>(null)
  const [unlockTarget, setUnlockTarget] = useState<DatabaseLibraryEntry | null>(null)
  const [removeTarget, setRemoveTarget] = useState<DatabaseLibraryEntry | null>(null)
  const [removing, setRemoving] = useState(false)
  /** 库多起来之后列表要能搜：按名字与路径一起匹配，和标签条那个库列表一致。 */
  /** 哪些库要求解锁前先过 Windows Hello（外壳里的开关）。 */
  const [helloGates, setHelloGates] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const loadBusyRef = useRef(false)
  const locateBusyRef = useRef(false)

  const load = useCallback(async (): Promise<void> => {
    if (loadBusyRef.current) return
    loadBusyRef.current = true
    setBusy(true)
    try {
      const [nextLibrary, status] = await Promise.all([
        window.autologin.data.databaseLibrary(),
        window.autologin.vault.status()
      ])
      setLibrary(nextLibrary)
      setHelloGates(status.helloGates)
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
    void load()
  }, [load])

  async function togglePinned(entry: DatabaseLibraryEntry): Promise<void> {
    setPending(entry.path)
    try {
      setLibrary(
        await window.autologin.data.pinDatabase({ path: entry.path, pinned: !entry.pinned })
      )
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
    } finally {
      setPending(null)
    }
  }

  async function toggleHelloGate(entry: DatabaseLibraryEntry): Promise<void> {
    const tabId = entry.openTabId
    if (!tabId) return
    const enabled = !helloGates.includes(tabId)
    setPending(entry.path)
    if (enabled) {
      notify(
        'info',
        tr(
          '请在弹出的 Windows Hello 窗口完成确认（PIN / 人脸 / 指纹）。',
          'Confirm in the Windows Hello window that just opened.',
          '請在跳出的 Windows Hello 視窗完成確認（PIN / 人臉 / 指紋）。'
        )
      )
    }
    try {
      await window.autologin.vault.setHelloGate({ tabId, enabled })
      const status = await window.autologin.vault.status()
      setHelloGates(status.helloGates)
      await onVaultStatusChange()
      notify(
        'success',
        enabled
          ? tr(
              `「${entry.name}」以后解锁要先过 Windows Hello`,
              `"${entry.name}" will ask Windows Hello before unlocking.`,
              `「${entry.name}」以後解鎖要先過 Windows Hello`
            )
          : tr(
              `「${entry.name}」已关闭 Windows Hello 确认`,
              `Windows Hello is no longer required for "${entry.name}".`,
              `「${entry.name}」已關閉 Windows Hello 確認`
            )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('切换 Windows Hello 失败', 'Could not change Windows Hello', '切換 Windows Hello 失敗')
      )
    } finally {
      setPending(null)
    }
  }

  async function confirmRemove(): Promise<void> {
    const target = removeTarget
    if (!target) return
    setRemoving(true)
    try {
      // 打开着的库先关掉标签，再从列表移除；两处都只动索引，文件留在磁盘上。
      if (target.openTabId) await window.autologin.tabs.delete(target.openTabId)
      await window.autologin.data.forgetRecentDatabase(target.path)
      setRemoveTarget(null)
      await load()
      await onDatabasesChanged()
      await onVaultStatusChange()
      notify(
        'success',
        tr(
          `「${target.name}」已从列表移除`,
          `"${target.name}" was removed from the list.`,
          `「${target.name}」已從清單移除`
        )
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('移除失败', 'Could not remove the entry', '移除失敗')
      )
    } finally {
      setRemoving(false)
    }
  }

  async function locate(): Promise<void> {
    if (locateBusyRef.current || loadBusyRef.current) return
    locateBusyRef.current = true
    setLocating(true)
    try {
      const selection = await window.autologin.data.chooseDatabase()
      if (!selection) return
      await load()
      notify('success', tr('列表已更新', 'The list is up to date', '清單已更新'))
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('无法重新定位数据库', 'Could not locate the database.', '無法重新定位資料庫。')
      )
    } finally {
      locateBusyRef.current = false
      setLocating(false)
    }
  }

  async function lockEntry(entry: DatabaseLibraryEntry): Promise<void> {
    if (!entry.openTabId) return
    setPending(entry.path)
    try {
      await window.autologin.vault.lockTab(entry.openTabId)
      await onVaultStatusChange()
      await load()
      notify(
        'success',
        tr(`「${entry.name}」已锁定`, `"${entry.name}" is locked.`, `「${entry.name}」已鎖定`)
      )
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('锁定数据库失败', 'Could not lock the database.', '鎖定資料庫失敗')
      )
    } finally {
      setPending(null)
    }
  }

  function openBackupEditor(entry: DatabaseLibraryEntry): void {
    if (!entry.openTabId) return
    setBackupEditor({
      tabId: entry.openTabId,
      name: entry.name,
      password: '',
      confirm: '',
      busy: false,
      error: ''
    })
  }

  async function submitBackupExport(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const editor = backupEditor
    if (!editor) return
    const fail = (message: string): void => {
      setBackupEditor({ ...editor, busy: false, error: message })
    }
    if (editor.password.length < 8) {
      fail(
        tr(
          '导出密码至少需要 8 个字符',
          'The export password needs at least 8 characters.',
          '匯出密碼至少需要 8 個字元'
        )
      )
      return
    }
    if (editor.password !== editor.confirm) {
      fail(
        tr(
          '两次输入的导出密码不一致',
          'The export passwords do not match.',
          '兩次輸入的匯出密碼不一致'
        )
      )
      return
    }
    setBackupEditor({ ...editor, busy: true, error: '' })
    try {
      const result = await window.autologin.data.exportTab({
        tabId: editor.tabId,
        format: 'autologin',
        password: editor.password
      })
      setBackupEditor(null)
      if (!result.canceled) {
        notify(
          'success',
          tr(
            `已导出备份：${result.fileName ?? ''}`,
            `Backup exported: ${result.fileName ?? ''}`,
            `已匯出備份：${result.fileName ?? ''}`
          )
        )
      }
    } catch (error) {
      setBackupEditor({
        ...editor,
        busy: false,
        error:
          error instanceof Error
            ? error.message
            : tr('导出备份失败', 'Could not export the backup.', '匯出備份失敗')
      })
    }
  }

  async function openCryptoEditor(entry: DatabaseLibraryEntry): Promise<void> {
    const tabId = entry.openTabId
    if (!tabId) return
    let current: VaultCryptoInfo | null = null
    try {
      current = await window.autologin.vault.tabCrypto(tabId)
    } catch {
      current = null
    }
    const profile = current
      ? { cipher: current.cipher, kdf: current.kdfPreset ?? DEFAULT_VAULT_CRYPTO.kdf }
      : settings.databaseCrypto
    setCryptoEditor({
      tabId,
      name: entry.name,
      password: '',
      cipher: profile.cipher,
      kdf: profile.kdf,
      current,
      busy: false,
      error: ''
    })
  }

  async function submitCryptoEditor(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    const editor = cryptoEditor
    if (!editor || editor.busy) return
    setCryptoEditor({ ...editor, busy: true, error: '' })
    try {
      await window.autologin.vault.changeTabCrypto({
        tabId: editor.tabId,
        password: editor.password,
        cipher: editor.cipher,
        kdf: editor.kdf
      })
      setCryptoEditor(null)
      await onVaultStatusChange()
      await load()
      notify(
        'success',
        tr(
          `「${editor.name}」的加密方式已更新`,
          `Encryption updated for "${editor.name}".`,
          `「${editor.name}」的加密方式已更新`
        )
      )
    } catch (error) {
      setCryptoEditor({
        ...editor,
        busy: false,
        error:
          error instanceof Error
            ? error.message
            : tr('更新加密方式失败', 'Could not update the encryption.', '更新加密方式失敗')
      })
    }
  }

  async function updateToggle(
    patch: AppSettingsPatch,
    label: string
  ): Promise<void> {
    try {
      await onSettingsChange(patch)
    } catch (error) {
      notify('error', error instanceof Error ? error.message : label)
    }
  }

  const entries = library?.entries ?? []
  const keyword = query.trim().toLocaleLowerCase()
  // 名字和路径一起匹配：同名的库要靠路径区分。
  const matchedEntries = keyword
    ? entries.filter((entry) =>
        `${entry.name}\n${entry.path}`.toLocaleLowerCase().includes(keyword)
      )
    : entries
  const pinnedCount = entries.filter((entry) => entry.pinned).length
  const directory = library?.directory ?? ''

  function isExternal(entry: DatabaseLibraryEntry): boolean {
    if (!directory) return false
    return !entry.path.toLocaleLowerCase().startsWith(directory.toLocaleLowerCase())
  }

  return (
    <>
      <div className="settings-card" data-settings-target="database-list">
        <div className="settings-db-settings__head">
          <div>
            <strong>
              {tr('数据库', 'Databases', '資料庫')}
              <InfoTip setting={tr('数据库', 'Databases', '資料庫')}>
                {tr(
                  '这里的列表与标签条右侧的「库列表」是同一份数据，顺序一致。移除只从列表移除，不会删除文件。',
                  'This list matches the tab bar database menu, in the same order. Removing an entry never deletes the file.',
                  '這裡的清單與標籤條右側的「庫清單」是同一份資料，順序一致。移除只從清單移除，不會刪除檔案。'
                )}
              </InfoTip>
            </strong>
            <small>
              {busy
                ? (
                    <span className="settings-db-settings__loading">
                      <LoadingSpinner size={13} />
                      {tr('读取中…', 'Loading…', '讀取中…')}
                    </span>
                  )
                : keyword
                  ? tr(
                      `${matchedEntries.length} 个匹配`,
                      `${matchedEntries.length} matched`,
                      `${matchedEntries.length} 個符合`
                    )
                  : tr(
                      `${entries.length} 个库 · ${pinnedCount} 个已固定`,
                      `${entries.length} databases · ${pinnedCount} pinned`,
                      `${entries.length} 個資料庫 · ${pinnedCount} 個已固定`
                    )}
            </small>
          </div>
          <div className="settings-db-settings__head-actions">
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => void locate()}
              disabled={busy || locating}
              aria-busy={locating}
            >
              {locating ? <LoadingSpinner size={14} /> : <FolderSearch size={14} />}
              {locating
                ? tr('定位中…', 'Locating…', '定位中…')
                : tr('重新定位…', 'Locate file…', '重新定位…')}
            </button>
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => void load()}
              disabled={busy}
              aria-busy={busy}
            >
              {busy ? <LoadingSpinner size={14} /> : <RotateCcw size={14} />}
              {busy
                ? tr('刷新中…', 'Refreshing…', '重新整理中…')
                : tr('刷新', 'Refresh', '重新整理')}
            </button>
          </div>
        </div>
        {entries.length > 0 && (
          <div className="settings-db-settings__search">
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
                className="settings-db-settings__search-clear"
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
        )}
        {entries.length === 0 && !busy ? (
          <p className="settings-db-settings__empty">
            {tr(
              '还没有记录。打开一个库之后，它会出现在这里。',
              'No records yet. Open a database and it will show up here.',
              '還沒有記錄。開啟一個庫之後，它會出現在這裡。'
            )}
          </p>
        ) : (
          <ul className="settings-db-settings__list">
            {keyword && matchedEntries.length === 0 && (
              <li className="settings-db-settings__no-match">
                {tr(
                  `没有找到匹配「${query.trim()}」的数据库`,
                  `No database matches "${query.trim()}"`,
                  `沒有找到符合「${query.trim()}」的資料庫`
                )}
              </li>
            )}
            {matchedEntries.map((entry) => {
              const missing = !entry.exists
              const loading = pending === entry.path
              const opened = Boolean(entry.openTabId)
              const locked = opened && entry.locked === true
              // 路径不再摊在行里：主行给能扫一眼就懂的状态，次行给「几个账号 · 上次打开」。
              const stateLabel = !opened
                ? tr('未打开', 'Closed', '未開啟')
                : locked
                  ? tr('已锁定', 'Locked', '已鎖定')
                  : tr('已解锁', 'Unlocked', '已解鎖')
              const meta = [
                entry.accountCount != null
                  ? tr('{count} 个账号', '{count} accounts', '{count} 個帳號', {
                      count: entry.accountCount
                    })
                  : '',
                entry.lastOpenedAt
                  ? tr('上次打开 {date}', 'Last opened {date}', '上次開啟 {date}', {
                      date: formatDate(entry.lastOpenedAt, { month: 'numeric', day: 'numeric' })
                    })
                  : ''
              ]
                .filter(Boolean)
                .join(' · ')
              return (
                <li
                  key={entry.path}
                  className={`settings-db-settings__row${missing ? ' is-missing' : ''}${
                    menuPath === entry.path ? ' is-menu-open' : ''
                  }`}
                >
                  <span className={`settings-db-settings__mark is-${entry.kind}`}>
                    {entry.name.slice(0, 1).toLocaleUpperCase()}
                  </span>
                  <span className="settings-db-settings__text" title={entry.path}>
                    <span className="settings-db-settings__name">
                      <strong>{entry.name}</strong>
                      {entry.pinned && <Pin size={11} className="settings-db-settings__pin" />}
                      <span className="settings-db-settings__badge is-source">
                        {entry.kind === 'kdbx' ? 'KDBX' : tr('本地', 'Local', '本機')}
                      </span>
                      <span
                        className={`settings-db-settings__badge${
                          opened && !locked ? ' is-open' : ' is-quiet'
                        }`}
                      >
                        {stateLabel}
                      </span>
                      {helloGates.includes(entry.openTabId ?? '') && (
                        <span
                          className="settings-db-settings__badge is-hello"
                          title={tr(
                            '解锁前需要 Windows Hello 确认',
                            'Windows Hello is required before unlocking',
                            '解鎖前需要 Windows Hello 確認'
                          )}
                        >
                          <Fingerprint size={11} aria-hidden="true" />
                          Windows Hello
                        </span>
                      )}
                      {isExternal(entry) && (
                        <span className="settings-db-settings__badge is-quiet">
                          {tr('外部文件', 'External', '外部檔案')}
                        </span>
                      )}
                      {missing && (
                        <span className="settings-db-settings__badge is-missing">
                          {tr('文件已移动', 'Missing', '檔案已移動')}
                        </span>
                      )}
                    </span>
                    <small>{meta}</small>
                  </span>
                  <span className="settings-db-settings__actions">
                    {loading && <LoadingSpinner size={14} />}
                    <PageActionMenu
                      open={menuPath === entry.path}
                      onOpenChange={(next) => setMenuPath(next ? entry.path : null)}
                      label={tr('数据库操作', 'Database actions', '資料庫操作')}
                      busy={loading}
                    >
                      <span className="page-action-menu__label">
                        {tr('安全操作', 'Security', '安全操作')}
                      </span>
                      <button
                        type="button"
                        disabled={!opened || entry.kind === 'kdbx'}
                        title={
                          entry.kind === 'kdbx'
                            ? tr(
                                'KDBX 数据库的密码由 KeePass 管理',
                                'KDBX passwords are managed by KeePass',
                                'KDBX 資料庫的密碼由 KeePass 管理'
                              )
                            : !opened
                              ? tr('先打开这个库才能改密码', 'Open the database first', '先開啟這個資料庫才能改密碼')
                              : undefined
                        }
                        onClick={() => {
                          setMenuPath(null)
                          setChangeTarget(entry)
                        }}
                      >
                        <KeyRound size={14} />
                        {tr('修改密码', 'Change password', '修改密碼')}
                      </button>
                      <button
                        type="button"
                        disabled={!opened || entry.kind === 'kdbx'}
                        title={
                          entry.kind === 'kdbx'
                            ? tr(
                                'KDBX 数据库的加密方式由 KeePass 管理',
                                'KDBX encryption is managed by KeePass',
                                'KDBX 資料庫的加密方式由 KeePass 管理'
                              )
                            : !opened
                              ? tr('先打开这个库才能改加密方式', 'Open the database first', '先開啟這個資料庫才能改加密方式')
                              : undefined
                        }
                        onClick={() => {
                          setMenuPath(null)
                          void openCryptoEditor(entry)
                        }}
                      >
                        <ShieldCheck size={14} />
                        {tr('加密方式…', 'Encryption…', '加密方式…')}
                      </button>
                      <button
                        type="button"
                        disabled={!opened || entry.kind === 'kdbx'}
                        title={
                          entry.kind === 'kdbx'
                            ? tr(
                                'KDBX 数据库的二次验证由 KeePass 管理',
                                'KDBX two-factor prompts are managed by KeePass',
                                'KDBX 資料庫的二次驗證由 KeePass 管理'
                              )
                            : !opened
                              ? tr('先打开这个库才能设置', 'Open the database first', '先開啟這個資料庫才能設定')
                              : undefined
                        }
                        onClick={() => {
                          setMenuPath(null)
                          void toggleHelloGate(entry)
                        }}
                      >
                        <Fingerprint size={14} />
                        {helloGates.includes(entry.openTabId ?? '')
                          ? tr('关闭 Windows Hello 确认', 'Stop asking Windows Hello', '關閉 Windows Hello 確認')
                          : tr('开启 Windows Hello 确认', 'Ask Windows Hello on unlock', '開啟 Windows Hello 確認')}
                      </button>
                      <button
                        type="button"
                        disabled={!opened}
                        onClick={() => {
                          setMenuPath(null)
                          openBackupEditor(entry)
                        }}
                      >
                        <Download size={14} />
                        {tr('导出备份', 'Export backup', '匯出備份')}
                      </button>
                      <button
                        type="button"
                        disabled={!opened}
                        onClick={() => {
                          setMenuPath(null)
                          if (locked) setUnlockTarget(entry)
                          else void lockEntry(entry)
                        }}
                      >
                        {locked ? <LockKeyholeOpen size={14} /> : <LockKeyhole size={14} />}
                        {locked
                          ? tr('解锁', 'Unlock', '解鎖')
                          : tr('立即锁定', 'Lock now', '立即鎖定')}
                      </button>
                      <span className="page-action-menu__sep" aria-hidden="true" />
                      <span className="page-action-menu__label">
                        {tr('列表操作', 'List', '清單操作')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuPath(null)
                          void togglePinned(entry)
                        }}
                      >
                        {entry.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                        {entry.pinned
                          ? tr('取消固定', 'Unpin', '取消固定')
                          : tr('固定到列表', 'Pin to list', '固定至清單')}
                      </button>
                      {missing ? (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuPath(null)
                            void locate()
                          }}
                        >
                          <FolderSearch size={14} />
                          {tr('重新定位…', 'Locate file…', '重新定位…')}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuPath(null)
                            void window.autologin.data.revealExportPath(entry.path)
                          }}
                        >
                          <FolderOpen size={14} />
                          {tr('在文件夹中显示', 'Show in folder', '在資料夾中顯示')}
                        </button>
                      )}
                      <span className="page-action-menu__sep" aria-hidden="true" />
                      <button
                        type="button"
                        className="is-danger"
                        onClick={() => {
                          setMenuPath(null)
                          setRemoveTarget(entry)
                        }}
                      >
                        <Trash2 size={14} />
                        {tr('从列表移除', 'Remove from list', '從清單移除')}
                      </button>
                    </PageActionMenu>
                  </span>
                </li>
              )
            })}
          </ul>
        )}
        {directory && (
          <p className="settings-db-settings__directory">
            <Database size={13} />
            <span>{directory}</span>
          </p>
        )}
      </div>

      <div className="settings-card settings-db-settings__switch-card">
        <div className="switch-row" data-settings-target="restore-last-database">
          <span>
            <strong>
              {tr('启动时恢复上次打开的数据库', 'Restore the last database on launch', '啟動時恢復上次開啟的資料庫')}
              <InfoTip setting={tr('启动时恢复上次打开的数据库', 'Restore the last database on launch', '啟動時恢復上次開啟的資料庫')}>
                {tr(
                  '只恢复到解锁框，不会跳过密码。',
                  'Restores the unlock panel only — the password is still required.',
                  '只恢復到解锁框，不會跳過密碼。'
                )}
              </InfoTip>
            </strong>
          </span>
          <label className="switch-row__hit">
            <input
              type="checkbox"
              checked={settings.restoreLastDatabase !== false}
              onChange={(event) =>
                void updateToggle(
                  { restoreLastDatabase: event.target.checked },
                  tr('设置保存失败', 'Could not save the setting', '設定儲存失敗')
                )
              }
              aria-label={tr('启动时恢复上次打开的数据库', 'Restore the last database on launch', '啟動時恢復上次開啟的資料庫')}
            />
            <span className="switch" aria-hidden="true" />
          </label>
        </div>
        <div className="switch-row switch-row--isolated" data-settings-target="keep-closed-databases">
          <span>
            <strong>
              {tr('关闭标签后仍保留在列表中', 'Keep closed tabs in the list', '關閉標籤後仍保留在清單中')}
              <InfoTip setting={tr('关闭标签后仍保留在列表中', 'Keep closed tabs in the list', '關閉標籤後仍保留在清單中')}>
                {tr(
                  '关闭 = 从标签条移除，记录保留；关掉后关闭标签会同时从列表移除（不删文件）。',
                  'Closing removes the tab but keeps the entry. Turn this off to drop the entry too (the file is never deleted).',
                  '關閉 = 從標籤條移除，記錄保留；關掉後關閉標籤會同時從清單移除（不刪檔案）。'
                )}
              </InfoTip>
            </strong>
          </span>
          <label className="switch-row__hit">
            <input
              type="checkbox"
              checked={settings.keepClosedDatabases !== false}
              onChange={(event) =>
                void updateToggle(
                  { keepClosedDatabases: event.target.checked },
                  tr('设置保存失败', 'Could not save the setting', '設定儲存失敗')
                )
              }
              aria-label={tr('关闭标签后仍保留在列表中', 'Keep closed tabs in the list', '關閉標籤後仍保留在清單中')}
            />
            <span className="switch" aria-hidden="true" />
          </label>
        </div>
      </div>

      {changeTarget && changeTarget.openTabId && (
        <DatabasePasswordDialog
          mode="change"
          databaseName={changeTarget.name}
          onClose={() => setChangeTarget(null)}
          onSubmit={async ({ currentPassword, nextPassword }) => {
            const tabId = changeTarget.openTabId as string
            await window.autologin.vault.changeTabPassword({
              tabId,
              currentPassword: currentPassword ?? '',
              nextPassword
            })
            setChangeTarget(null)
            await onVaultStatusChange()
            await load()
            notify(
              'success',
              tr(
                `「${changeTarget.name}」的密码已更新`,
                `Password updated for "${changeTarget.name}".`,
                `「${changeTarget.name}」的密碼已更新`
              )
            )
          }}
        />
      )}

      {cryptoEditor && (
        <Modal
          className="database-crypto-dialog"
          title={tr('数据库加密方式', 'Database encryption', '資料庫加密方式')}
          width="480px"
          onClose={() => {
            if (!cryptoEditor.busy) setCryptoEditor(null)
          }}
        >
          <form className="database-crypto-form" onSubmit={(event) => void submitCryptoEditor(event)}>
            <p className="modal-description">
              {tr(
                `用「${cryptoEditor.name}」当前的密码重新加密全部内容。密码不会变，只换加密算法与派生强度；过程中不会上传任何数据。`,
                `Re-encrypt everything in "${cryptoEditor.name}" with its current password. The password stays the same; only the cipher and key-derivation strength change.`,
                `用「${cryptoEditor.name}」目前的密碼重新加密全部內容。密碼不會變，只換加密演算法與派生強度。`
              )}
            </p>
            {cryptoEditor.current && (
              <div className="database-crypto__current">
                <span className="database-crypto__current-label">
                  {tr('当前', 'Current', '目前')}
                </span>
                <span className="database-crypto__chip database-crypto__chip--mono">
                  {cryptoEditor.current.cipher}
                </span>
                <span className="database-crypto__chip">
                  {cryptoEditor.current.memoryKiB / 1024} MiB
                </span>
                <span className="database-crypto__chip">
                  {cryptoEditor.current.iterations} {tr('轮', 'rounds', '輪')}
                </span>
              </div>
            )}
            <label className="field">
              <span className="field__label">
                {tr('数据库密码', 'Database password', '資料庫密碼')}
              </span>
              <span className="input-shell">
                <input
                  type="password"
                  value={cryptoEditor.password}
                  placeholder={tr('这个数据库的密码', 'This database password', '這個資料庫的密碼')}
                  onChange={(event) =>
                    setCryptoEditor({ ...cryptoEditor, password: event.target.value })
                  }
                  autoComplete="current-password"
                  data-autofocus
                />
              </span>
            </label>
            <div className="field">
              <span className="field__label">{tr('加密算法', 'Cipher', '加密演算法')}</span>
              <div className="segmented-control" role="group" aria-label={tr('加密算法', 'Cipher', '加密演算法')}>
                {VAULT_CIPHERS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    className={cryptoEditor.cipher === value ? 'is-active' : ''}
                    onClick={() => setCryptoEditor((prev) => (prev ? { ...prev, cipher: value } : prev))}
                  >
                    {value === 'aes-256-gcm' ? 'AES-256-GCM' : 'ChaCha20'}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <span className="field__label">
                {tr('密钥派生强度', 'Key derivation', '金鑰派生強度')}
              </span>
              <div className="segmented-control" role="group" aria-label={tr('密钥派生强度', 'Key derivation', '金鑰派生強度')}>
                {VAULT_KDF_PRESETS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    className={cryptoEditor.kdf === preset ? 'is-active' : ''}
                    onClick={() => setCryptoEditor((prev) => (prev ? { ...prev, kdf: preset } : prev))}
                  >
                    {tr(
                      preset === 'standard' ? '标准' : preset === 'hardened' ? '加强' : '极限',
                      preset === 'standard' ? 'Standard' : preset === 'hardened' ? 'Hardened' : 'Maximum',
                      preset === 'standard' ? '標準' : preset === 'hardened' ? '加強' : '極限'
                    )}
                  </button>
                ))}
              </div>
            </div>
            <p className="database-crypto__hint">
              {tr(
                `${VAULT_KDF_PARAMS[cryptoEditor.kdf].memoryKiB / 1024} MiB 内存 · ${VAULT_KDF_PARAMS[cryptoEditor.kdf].iterations} 轮。强度越高，解锁越慢，暴力破解越难。`,
                `${VAULT_KDF_PARAMS[cryptoEditor.kdf].memoryKiB / 1024} MiB memory · ${VAULT_KDF_PARAMS[cryptoEditor.kdf].iterations} rounds. Higher is slower to unlock and harder to brute-force.`,
                `${VAULT_KDF_PARAMS[cryptoEditor.kdf].memoryKiB / 1024} MiB 記憶體 · ${VAULT_KDF_PARAMS[cryptoEditor.kdf].iterations} 輪。強度越高解鎖越慢，暴力破解越難。`
              )}
            </p>
            {cryptoEditor.error && <p className="form-error">{cryptoEditor.error}</p>}
            <div className="modal-actions">
              <button
                className="button button--ghost"
                type="button"
                onClick={() => setCryptoEditor(null)}
                disabled={cryptoEditor.busy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                className="button button--primary"
                type="submit"
                disabled={cryptoEditor.busy || !cryptoEditor.password}
                aria-busy={cryptoEditor.busy}
              >
                {cryptoEditor.busy && <LoadingSpinner size={14} />}
                {cryptoEditor.busy
                  ? tr('正在重新加密…', 'Re-encrypting…', '正在重新加密…')
                  : tr('重新加密', 'Re-encrypt', '重新加密')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {unlockTarget && unlockTarget.openTabId && (
        <DatabasePasswordDialog
          mode="unlock"
          databaseName={unlockTarget.name}
          helloRequired={helloGates.includes(unlockTarget.openTabId)}
          onClose={() => setUnlockTarget(null)}
          onSubmit={async ({ nextPassword }) => {
            const tabId = unlockTarget.openTabId as string
            const name = unlockTarget.name
            await onUnlockDatabase(tabId, nextPassword)
            setUnlockTarget(null)
            await onVaultStatusChange()
            await load()
            notify(
              'success',
              tr(`「${name}」已解锁`, `"${name}" is unlocked.`, `「${name}」已解鎖`)
            )
          }}
        />
      )}

      {backupEditor && (
        <Modal
          className="backup-export-dialog"
          title={tr('导出数据库备份', 'Export a database backup', '匯出資料庫備份')}
          width="480px"
          onClose={() => {
            if (!backupEditor.busy) setBackupEditor(null)
          }}
        >
          <form
            className="backup-export-form"
            onSubmit={(event) => void submitBackupExport(event)}
          >
            <p className="modal-description">
              {tr(
                `将「${backupEditor.name}」导出为加密的 .autologin 备份，需要为这份文件单独设置导出密码。`,
                `Export "${backupEditor.name}" as an encrypted .autologin backup and set a password for this file.`,
                `將「${backupEditor.name}」匯出為加密的 .autologin 備份，需要為這份檔案單獨設定匯出密碼。`
              )}
            </p>
            <label className="field">
              <span className="field__label">
                {tr('导出密码', 'Export password', '匯出密碼')}
              </span>
              <span className="input-shell">
                <input
                  type="password"
                  value={backupEditor.password}
                  placeholder={tr('至少 8 个字符', 'At least 8 characters', '至少 8 個字元')}
                  onChange={(event) =>
                    setBackupEditor({ ...backupEditor, password: event.target.value })
                  }
                  autoComplete="new-password"
                  data-autofocus
                />
              </span>
            </label>
            <label className="field">
              <span className="field__label">
                {tr('确认导出密码', 'Confirm export password', '確認匯出密碼')}
              </span>
              <span className="input-shell">
                <input
                  type="password"
                  value={backupEditor.confirm}
                  placeholder={tr('再输一次', 'Type it again', '再輸入一次')}
                  onChange={(event) =>
                    setBackupEditor({ ...backupEditor, confirm: event.target.value })
                  }
                  autoComplete="new-password"
                />
              </span>
            </label>
            {backupEditor.error && <p className="form-error">{backupEditor.error}</p>}
            <p className="backup-export-dialog__hint">
              {tr(
                '备份文件不会自动更新，重新打开时会要求输入这里设置的密码。',
                'The backup file is not updated automatically; it asks for this password when reopened.',
                '備份檔案不會自動更新，重新開啟時會要求輸入這裡設定的密碼。'
              )}
            </p>
            <div className="modal-actions">
              <button
                className="button button--ghost"
                type="button"
                onClick={() => setBackupEditor(null)}
                disabled={backupEditor.busy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                className="button button--primary"
                type="submit"
                disabled={
                  backupEditor.busy ||
                  backupEditor.password.length < 8 ||
                  backupEditor.password !== backupEditor.confirm
                }
                aria-busy={backupEditor.busy}
              >
                {backupEditor.busy && <LoadingSpinner size={14} />}
                {tr('选择保存位置…', 'Choose location…', '選擇儲存位置…')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {removeTarget && (
        <ConfirmDialog
          title={tr(
            `移除「${removeTarget.name}」？`,
            `Remove "${removeTarget.name}"?`,
            `移除「${removeTarget.name}」？`
          )}
          description={
            removeTarget.openTabId
              ? tr(
                  '移除后这个数据库会从标签条关闭、并从列表隐藏，账号数据和 .autologin 文件仍保留在本地，可以随时重新打开。',
                  'The database is closed and hidden from the list; its accounts and the .autologin file stay on this device and can be reopened later.',
                  '移除後這個資料庫會從標籤條關閉、並從清單隱藏，帳號資料和 .autologin 檔案仍保留在本機，可以隨時重新開啟。'
                )
              : tr(
                  '移除后这个数据库会从列表隐藏，账号数据和 .autologin 文件仍保留在本地，可以随时重新打开。',
                  'The database is hidden from the list; its accounts and the .autologin file stay on this device and can be reopened later.',
                  '移除後這個資料庫會從清單隱藏，帳號資料和 .autologin 檔案仍保留在本機，可以隨時重新開啟。'
                )
          }
          confirmLabel={tr('移除', 'Remove', '移除')}
          danger
          busy={removing}
          onConfirm={() => void confirmRemove()}
          onClose={() => {
            if (!removing) setRemoveTarget(null)
          }}
        />
      )}
    </>
  )
}
