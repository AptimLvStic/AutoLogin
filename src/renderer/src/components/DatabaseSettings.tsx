import { useCallback, useEffect, useState } from 'react'
import { InfoTip } from './InfoTip'
import {
  Database,
  FolderOpen,
  FolderSearch,
  LoaderCircle,
  Pin,
  PinOff,
  RotateCcw,
  Trash2
} from 'lucide-react'
import type { AppSettings, AppSettingsPatch, DatabaseLibrary, DatabaseLibraryEntry } from '@shared/types'
import { useI18n } from '../i18n'

type Notify = (kind: 'success' | 'error' | 'info', message: string) => void

interface DatabaseSettingsProps {
  settings: AppSettings
  onSettingsChange: (patch: AppSettingsPatch) => Promise<void>
  notify: Notify
}

/**
 * 设置 · 数据库（方案「数据库打开流程重构」原型 C）。
 *
 * 列表和标签条右侧的库列表是同一份数据：固定谁、去掉谁、在文件夹里看看它在哪。
 * 「移除」只从列表移除，不删磁盘文件；两个开关分别负责开机和关掉之后还能找回来。
 */
export function DatabaseSettings({
  settings,
  onSettingsChange,
  notify
}: DatabaseSettingsProps): React.JSX.Element {
  const { tr } = useI18n()
  const [library, setLibrary] = useState<DatabaseLibrary | null>(null)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<string | null>(null)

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

  async function forget(entry: DatabaseLibraryEntry): Promise<void> {
    setPending(entry.path)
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
    } finally {
      setPending(null)
    }
  }

  async function locate(): Promise<void> {
    const selection = await window.autologin.data.chooseDatabase()
    if (!selection) return
    await load()
    notify(
      'success',
      tr('列表已更新', 'The list is up to date', '清單已更新')
    )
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
  const pinnedCount = entries.filter((entry) => entry.pinned).length
  const directory = library?.directory ?? ''

  function isExternal(entry: DatabaseLibraryEntry): boolean {
    if (!directory) return false
    return !entry.path.toLocaleLowerCase().startsWith(directory.toLocaleLowerCase())
  }

  return (
    <>
      <div className="settings-card">
        <div className="settings-db-settings__head">
          <div>
            <strong>
              {tr('数据库', 'Databases', '資料庫')}
              <InfoTip>
                {tr(
                  '这里的列表与标签条右侧的「库列表」是同一份数据，顺序一致。移除只从列表移除，不会删除文件。',
                  'This list matches the tab bar database menu, in the same order. Removing an entry never deletes the file.',
                  '這裡的清單與標籤條右側的「庫清單」是同一份資料，順序一致。移除只從清單移除，不會刪除檔案。'
                )}
              </InfoTip>
            </strong>
            <small>
              {busy
                ? tr('读取中…', 'Loading…', '讀取中…')
                : tr(
                    `${entries.length} 个库 · ${pinnedCount} 个已固定`,
                    `${entries.length} databases · ${pinnedCount} pinned`,
                    `${entries.length} 個資料庫 · ${pinnedCount} 個已固定`
                  )}
            </small>
          </div>
          <div className="settings-db-settings__head-actions">
            <button type="button" className="button button--ghost button--small" onClick={() => void locate()}>
              <FolderSearch size={14} />
              {tr('重新定位…', 'Locate file…', '重新定位…')}
            </button>
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => void load()}
              disabled={busy}
            >
              <RotateCcw size={14} />
              {tr('刷新', 'Refresh', '重新整理')}
            </button>
          </div>
        </div>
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
            {entries.map((entry) => {
              const missing = !entry.exists
              const loading = pending === entry.path
              return (
                <li
                  key={entry.path}
                  className={`settings-db-settings__row${missing ? ' is-missing' : ''}`}
                >
                  <span className={`settings-db-settings__mark is-${entry.kind}`}>
                    {entry.name.slice(0, 1).toLocaleUpperCase()}
                  </span>
                  <span className="settings-db-settings__text">
                    <span className="settings-db-settings__name">
                      <strong>{entry.name}</strong>
                      {entry.pinned && <Pin size={11} className="settings-db-settings__pin" />}
                      {entry.openTabId && (
                        <span className="settings-db-settings__badge">
                          {tr('已打开', 'Open', '已開啟')}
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
                    <small title={entry.path}>{entry.path}</small>
                  </span>
                  <span className="settings-db-settings__actions">
                    {loading && <LoaderCircle size={14} className="spin" />}
                    <button
                      type="button"
                      onClick={() => void togglePinned(entry)}
                      title={
                        entry.pinned
                          ? tr('取消固定', 'Unpin', '取消固定')
                          : tr('固定', 'Pin', '固定')
                      }
                    >
                      {entry.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                    </button>
                    {missing ? (
                      <button
                        type="button"
                        onClick={() => void locate()}
                        title={tr('重新定位…', 'Locate file…', '重新定位…')}
                      >
                        <FolderSearch size={14} />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void window.autologin.data.revealExportPath(entry.path)}
                        title={tr('在文件夹中显示', 'Show in folder', '在資料夾中顯示')}
                      >
                        <FolderOpen size={14} />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void forget(entry)}
                      title={tr('从列表移除', 'Remove from list', '從清單移除')}
                    >
                      <Trash2 size={14} />
                    </button>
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
        <div className="switch-row">
          <span>
            <strong>
              {tr('启动时恢复上次打开的数据库', 'Restore the last database on launch', '啟動時恢復上次開啟的資料庫')}
            </strong>
            <small>
              {tr(
                '只恢复到解锁框，不会跳过密码。',
                'Restores the unlock panel only — the password is still required.',
                '只恢復到解锁框，不會跳過密碼。'
              )}
            </small>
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
        <div className="switch-row switch-row--isolated">
          <span>
            <strong>
              {tr('关闭标签后仍保留在列表中', 'Keep closed tabs in the list', '關閉標籤後仍保留在清單中')}
            </strong>
            <small>
              {tr(
                '关闭 = 从标签条移除，记录保留；关掉后关闭标签会同时从列表移除（不删文件）。',
                'Closing removes the tab but keeps the entry. Turn this off to drop the entry too (the file is never deleted).',
                '關閉 = 從標籤條移除，記錄保留；關掉後關閉標籤會同時從清單移除（不刪檔案）。'
              )}
            </small>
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
    </>
  )
}
