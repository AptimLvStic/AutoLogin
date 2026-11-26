import { useEffect, useRef, useState, type RefObject } from 'react'
import type { Notify } from './Toast'
import {
  Database,
  Download,
  FileDown,
  FileSpreadsheet,
  Import,
  KeyRound,
  LoaderCircle,
  LockKeyhole,
  MoreHorizontal,
  Plus,
  Upload
} from 'lucide-react'
import type {
  AutologinSelection,
  CsvFileSelection,
  CsvImportMode,
  DataImportResult,
  FileOperationResult,
  ImportPreview,
  KdbxSelection,
  LocalDatabaseOpenSelection
} from '@shared/types'
import { useI18n } from '../i18n'
import { LoadingSpinner } from './LoadingSpinner'
import { Modal } from './Modal'
import { fileToastActions } from '../toast-actions'
import { ImportPreviewDialog } from './ImportPreviewDialog'

const MIN_DATABASE_IMPORT_FEEDBACK_MS = 450

export function AccountTransferControls({
  tabId,
  onCreateTab,
  onImported,
  notify,
  onExportRecords,
  renderControls = true,
  openDatabaseRequest = 0,
  openSelectionRequest = null,
  onDatabaseBusyChange,
  creatingTab = false,
  moreButtonRef,
  onCreateDatabase,
  onOpenLibrary,
  tabLocked = false
}: {
  tabId: string
  onCreateTab: () => Promise<void>
  onImported: (result: DataImportResult) => void
  notify: Notify
  onExportRecords?: () => void
  renderControls?: boolean
  openDatabaseRequest?: number
  /** 上层（标签条库列表）已经拿到选择结果，这里只需要弹密码框。 */
  openSelectionRequest?: {
    nonce: number
    selection: LocalDatabaseOpenSelection
  } | null
  onDatabaseBusyChange?: (busy: boolean) => void
  creatingTab?: boolean
  /** 上层把「库列表」下拉锚定到这个「…」按钮上。 */
  moreButtonRef?: RefObject<HTMLButtonElement | null>
  /** 菜单里的「新建数据库」。 */
  onCreateDatabase?: () => void
  /** 菜单里的「库列表…」：由上层打开库列表下拉。 */
  onOpenLibrary?: () => void
  /** 当前数据库已锁定：只留新建与库列表，导入导出置灰。 */
  tabLocked?: boolean
}): React.JSX.Element {
  const { tr } = useI18n()
  const [menuOpen, setMenuOpen] = useState(false)
  const [importBusy, setImportBusy] = useState(false)
  const [templateBusy, setTemplateBusy] = useState(false)
  const [kdbxSelection, setKdbxSelection] = useState<KdbxSelection | null>(null)
  const [databasePassword, setDatabasePassword] = useState('')
  const [kdbxError, setKdbxError] = useState('')
  const [kdbxBusy, setKdbxBusy] = useState(false)
  const [autologinSelection, setAutologinSelection] =
    useState<AutologinSelection | null>(null)
  const [autologinPassword, setAutologinPassword] = useState('')
  const [autologinError, setAutologinError] = useState('')
  const [autologinBusy, setAutologinBusy] = useState(false)
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null)
  const [importPreviewBusy, setImportPreviewBusy] = useState(false)
  const [csvSelection, setCsvSelection] = useState<CsvFileSelection | null>(null)
  const [csvPassword, setCsvPassword] = useState('')
  const [csvError, setCsvError] = useState('')
  const [csvBusy, setCsvBusy] = useState(false)
  const groupRef = useRef<HTMLDivElement>(null)
  const lastOpenDatabaseRequestRef = useRef(0)

  useEffect(() => {
    onDatabaseBusyChange?.(
      creatingTab ||
        importBusy ||
        kdbxBusy ||
        autologinBusy ||
        csvBusy ||
        Boolean(importPreview) ||
        importPreviewBusy
    )
  }, [
    autologinBusy,
    creatingTab,
    csvBusy,
    importBusy,
    importPreview,
    importPreviewBusy,
    kdbxBusy,
    onDatabaseBusyChange
  ])

  useEffect(() => {
    if (
      openDatabaseRequest <= 0 ||
      lastOpenDatabaseRequestRef.current === openDatabaseRequest
    ) {
      return
    }
    lastOpenDatabaseRequestRef.current = openDatabaseRequest
    void chooseDatabase()
  }, [openDatabaseRequest])

  useEffect(() => {
    if (!openSelectionRequest) return
    setMenuOpen(false)
    handleOpenSelection(openSelectionRequest.selection)
  }, [openSelectionRequest?.nonce])

  useEffect(() => {
    if (!menuOpen) return
    const closeOnPointer = (event: PointerEvent): void => {
      if (event.target instanceof Node && groupRef.current?.contains(event.target)) {
        return
      }
      setMenuOpen(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setMenuOpen(false)
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [menuOpen])

  function acceptImport(result: DataImportResult): void {
    onImported(result)
  }

  function handleDatabaseImportResult(
    result: Awaited<ReturnType<typeof window.autologin.data.importDatabase>>
  ): void {
    if ('token' in result) {
      setImportPreview(result)
      return
    }
    acceptImport(result)
  }

  async function importCsv(mode: CsvImportMode): Promise<void> {
    if (importBusy) return
    setMenuOpen(false)
    setImportBusy(true)
    try {
      const selection = await window.autologin.data.chooseCsv({ mode, tabId })
      if (!selection) {
        notify('info', tr('已取消导入 CSV', 'CSV import cancelled.', '已取消匯入 CSV'))
        return
      }
      if (selection.encrypted) {
        setCsvSelection(selection)
        setCsvPassword('')
        setCsvError('')
        return
      }
      const result = await window.autologin.data.importCsv({ token: selection.token })
      if (result) setImportPreview(result)
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('导入 CSV 失败', 'Could not import CSV.', '匯入 CSV 失敗')
      )
    } finally {
      setImportBusy(false)
    }
  }

  async function importCsvWithPassword(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!csvSelection) return
    if (!csvPassword) {
      setCsvError(
        tr('请输入导出时设置的密码', 'Enter the password set when exporting.', '請輸入匯出時設定的密碼')
      )
      return
    }
    if (csvBusy) return
    const startedAt = Date.now()
    setCsvBusy(true)
    setCsvError('')
    try {
      const result = await window.autologin.data.importCsv({
        token: csvSelection.token,
        password: csvPassword
      })
      setCsvSelection(null)
      setCsvPassword('')
      if (result) setImportPreview(result)
    } catch (error) {
      setCsvError(
        error instanceof Error
          ? error.message
          : tr('导入 CSV 失败', 'Could not import CSV.', '匯入 CSV 失敗')
      )
    } finally {
      const remaining = MIN_DATABASE_IMPORT_FEEDBACK_MS - (Date.now() - startedAt)
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining))
      }
      setCsvBusy(false)
    }
  }

  async function chooseDatabase(): Promise<void> {
    if (importBusy) return
    setMenuOpen(false)
    setImportBusy(true)
    try {
      const selection = await window.autologin.data.chooseDatabase()
      if (!selection) {
        notify('info', tr('已取消打开数据库', 'Opening the database was cancelled.', '已取消開啟資料庫'))
        return
      }
      handleOpenSelection(selection)
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('打开本地数据库失败', 'Could not open the local database.', '開啟本機資料庫失敗')
      )
    } finally {
      setImportBusy(false)
    }
  }

  function handleOpenSelection(selection: LocalDatabaseOpenSelection): void {
    if (selection.kind === 'existing') {
      onImported({
        source: selection.source,
        tabId: selection.tabId,
        tabName: selection.tabName,
        sitesCreated: 0,
        accountsCreated: 0,
        skipped: 0,
        groupsCreated: 0,
        maxDepth: 0,
        groupPaths: [],
        skipDetails: [],
        warnings: []
      })
      notify(
        'success',
        tr(
          `已打开数据库：${selection.tabName}`,
          `Database opened: ${selection.tabName}`,
          `已開啟資料庫：${selection.tabName}`
        )
      )
      return
    }
    if (selection.kind === 'kdbx') {
      setKdbxSelection(selection)
      setDatabasePassword('')
      setKdbxError('')
      return
    }
    setAutologinSelection(selection)
    setAutologinPassword('')
    setAutologinError('')
  }

  async function importKdbx(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!kdbxSelection || !databasePassword) {
      setKdbxError(
        tr('请输入数据库主密码', 'Enter the database master password.', '請輸入資料庫主密碼')
      )
      return
    }
    if (kdbxBusy) return
    const startedAt = Date.now()
    setKdbxBusy(true)
    setKdbxError('')
    try {
      const result = await window.autologin.data.importDatabase({
        token: kdbxSelection.token,
        password: databasePassword
      })
      setKdbxSelection(null)
      setDatabasePassword('')
      handleDatabaseImportResult(result)
    } catch (error) {
      setKdbxError(
        error instanceof Error
          ? error.message
          : tr('导入 KDBX 数据库失败', 'Could not import the KDBX database.', '匯入 KDBX 資料庫失敗')
      )
    } finally {
      const remaining = MIN_DATABASE_IMPORT_FEEDBACK_MS - (Date.now() - startedAt)
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining))
      }
      setKdbxBusy(false)
    }
  }

  async function importAutologin(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!autologinSelection || !autologinPassword) {
      setAutologinError(
        tr('请输入导出密码', 'Enter the export password.', '請輸入匯出密碼')
      )
      return
    }
    if (autologinBusy) return
    const startedAt = Date.now()
    setAutologinBusy(true)
    setAutologinError('')
    try {
      const result = await window.autologin.data.importDatabase({
        token: autologinSelection.token,
        password: autologinPassword
      })
      setAutologinSelection(null)
      setAutologinPassword('')
      handleDatabaseImportResult(result)
    } catch (error) {
      setAutologinError(
        error instanceof Error
          ? error.message
          : tr(
              '导入 AutoLogin 配置文件失败',
              'Could not import the AutoLogin configuration.',
              '匯入 AutoLogin 設定檔失敗'
            )
      )
    } finally {
      const remaining = MIN_DATABASE_IMPORT_FEEDBACK_MS - (Date.now() - startedAt)
      if (remaining > 0) {
        await new Promise((resolve) => window.setTimeout(resolve, remaining))
      }
      setAutologinBusy(false)
    }
  }

  async function exportCsvTemplate(): Promise<void> {
    if (templateBusy) return
    setMenuOpen(false)
    setTemplateBusy(true)
    try {
      const result = await window.autologin.data.exportCsvTemplate()
      if (!result.canceled) {
        notify(
          'success',
          tr(
            `CSV 模板已保存：${result.fileName ?? ''}`,
            `CSV template saved: ${result.fileName ?? ''}`,
            `CSV 範本已儲存：${result.fileName ?? ''}`
          ),
          fileToastActions(tr, result.filePath)
        )
      } else {
        notify('info', tr('已取消保存 CSV 模板', 'CSV template save cancelled.', '已取消儲存 CSV 範本'))
      }
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('保存 CSV 模板失败', 'Could not save CSV template.', '儲存 CSV 範本失敗')
      )
    } finally {
      setTemplateBusy(false)
    }
  }

  async function cancelImportPreview(): Promise<void> {
    if (!importPreview || importPreviewBusy) return
    const token = importPreview.token
    setImportPreview(null)
    try {
      await window.autologin.data.cancelImportPreview({ token })
    } catch {
      // The pending preview also expires in the main process.
    }
  }

  async function commitImport(
    selectedIndexes: number[],
    databasePassword?: string
  ): Promise<void> {
    if (!importPreview || importPreviewBusy) return
    setImportPreviewBusy(true)
    try {
      const result = await window.autologin.data.commitImport({
        token: importPreview.token,
        selectedIndexes,
        ...(databasePassword ? { databasePassword } : {})
      })
      setImportPreview(null)
      acceptImport(result)
    } catch (error) {
      notify(
        'error',
        error instanceof Error
          ? error.message
          : tr('导入所选记录失败', 'Could not import the selected entries.', '匯入所選項目失敗')
      )
    } finally {
      setImportPreviewBusy(false)
    }
  }

  return (
    <>
      {renderControls && (
        <div className="account-transfer-controls">
          <button
            type="button"
            className="account-tabs__tool account-tabs__create"
            onClick={() => onCreateDatabase?.()}
            disabled={!onCreateDatabase || creatingTab}
            aria-label={tr('新建数据库', 'New database', '新增資料庫')}
            title={tr('新建数据库', 'New database', '新增資料庫')}
          >
            {creatingTab ? (
              <LoaderCircle size={16} className="spin" />
            ) : (
              <Plus size={16} />
            )}
            <span className="account-tabs__create-label">
              {tr('新建数据库', 'New database', '新增資料庫')}
            </span>
          </button>
          <div className="account-tabs__tool-group" ref={groupRef}>
            <button
              ref={moreButtonRef}
              type="button"
              className="account-tabs__tool account-tabs__more"
              onClick={() => setMenuOpen((open) => !open)}
              disabled={
                creatingTab ||
                importBusy ||
                templateBusy ||
                kdbxBusy ||
                autologinBusy
              }
              aria-label={tr(
                '更多数据库操作',
                'More database actions',
                '更多資料庫操作'
              )}
              title={tr(
                '更多数据库操作',
                'More database actions',
                '更多資料庫操作'
              )}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
            >
              {creatingTab ||
              importBusy ||
              templateBusy ||
              kdbxBusy ||
              autologinBusy ? (
                <LoaderCircle size={16} className="spin" />
              ) : (
                <MoreHorizontal size={17} />
              )}
            </button>
            {menuOpen && (
              <div className="account-import-menu account-more-menu" role="menu">
                <span className="account-import-menu__label">
                  {tr('数据库', 'Databases', '資料庫')}
                </span>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onCreateDatabase?.()
                  }}
                  disabled={!onCreateDatabase || creatingTab}
                >
                  <Plus size={15} />
                  <span>{tr('新建数据库', 'New database', '新增資料庫')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenLibrary?.()
                  }}
                  disabled={!onOpenLibrary}
                >
                  <Database size={15} />
                  <span>{tr('库列表…', 'Database list…', '資料庫清單…')}</span>
                </button>
                <span className="account-import-menu__divider" aria-hidden="true" />
                <span className="account-import-menu__label">
                  {tr('导入', 'Import', '匯入')}
                </span>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void importCsv('current')}
                  disabled={tabLocked}
                >
                  <FileSpreadsheet size={15} />
                  <span>
                    {tr(
                      '当前数据库导入标准CSV',
                      'Import standard CSV into current database',
                      '目前資料庫匯入標準CSV'
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void importCsv('new')}
                  disabled={tabLocked}
                >
                  <Upload size={15} />
                  <span>
                    {tr(
                      '新数据库导入标准CSV',
                      'Import standard CSV into new database',
                      '新資料庫匯入標準CSV'
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => void exportCsvTemplate()}
                  disabled={tabLocked}
                >
                  <FileDown size={15} />
                  <span>
                    {tr('下载 CSV 模板', 'Download CSV template', '下載 CSV 範本')}
                  </span>
                </button>
                <span className="account-import-menu__divider" aria-hidden="true" />
                <span className="account-import-menu__label">
                  {tr('导出', 'Export', '匯出')}
                </span>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false)
                    onExportRecords?.()
                  }}
                  disabled={tabLocked || !tabId || !onExportRecords}
                >
                  <Download size={15} />
                  <span>
                    {tr(
                      '导出（账号数据 / 记录）',
                      'Export (accounts / records)',
                      '匯出（帳號資料 / 記錄）'
                    )}
                  </span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {kdbxSelection && (
        <Modal
          title={tr('输入 KDBX 主密码', 'Enter KDBX master password', '輸入 KDBX 主密碼')}
          eyebrow={tr('KDBX 解密导入', 'KDBX ENCRYPTED IMPORT', 'KDBX 解密匯入')}
          onClose={() => {
            if (kdbxBusy) return
            setKdbxSelection(null)
            setDatabasePassword('')
            setKdbxError('')
          }}
          width="520px"
        >
          <form
            className="kdbx-password-form"
            onSubmit={importKdbx}
            aria-busy={kdbxBusy}
          >
            <div className="kdbx-file-summary">
              <span className="kdbx-file-summary__icon">
                <Import size={15} />
              </span>
              <code title={kdbxSelection.fileName}>{kdbxSelection.fileName}</code>
              <span className="settings-location__badge">
                {formatBytes(kdbxSelection.size)}
              </span>
            </div>
            <p className="modal-description">
              {tr(
                '主密码只在主进程内存中用于解密此文件，不会写入日志或保存到磁盘。',
                'The master password is used only in main-process memory to decrypt this file. It is never logged or written to disk.',
                '主密碼只在主程序記憶體中用於解密此檔案，不會寫入日誌或儲存到磁碟。'
              )}
            </p>
            <label className="field">
              <span className="field__label">
                {tr('数据库主密码', 'Database master password', '資料庫主密碼')}
              </span>
              <span className="input-shell">
                <KeyRound size={16} />
                <input
                  type="password"
                  value={databasePassword}
                  onChange={(event) => setDatabasePassword(event.target.value)}
                  data-autofocus
                  autoComplete="current-password"
                  disabled={kdbxBusy}
                />
              </span>
            </label>
            {kdbxBusy && (
              <div className="database-import-progress" role="status" aria-live="polite">
                <span className="database-import-progress__spinner">
                  <LoadingSpinner size={18} />
                </span>
                <span className="database-import-progress__copy">
                  <strong>
                    {tr(
                      '正在解密并导入数据库…',
                      'Decrypting and importing the database…',
                      '正在解密並匯入資料庫…'
                    )}
                  </strong>
                  <small>
                    {tr(
                      '正在校验主密码、读取账号与分组，请稍候',
                      'Verifying the master password and reading accounts and groups. Please wait.',
                      '正在驗證主密碼、讀取帳號與分組，請稍候'
                    )}
                  </small>
                </span>
                <span className="database-import-progress__track" aria-hidden="true" />
              </div>
            )}
            {kdbxError && <p className="form-error">{kdbxError}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="button button--ghost"
                onClick={() => {
                  setKdbxSelection(null)
                  setDatabasePassword('')
                  setKdbxError('')
                }}
                disabled={kdbxBusy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className={`button button--primary${kdbxBusy ? ' is-loading' : ''}`}
                disabled={kdbxBusy}
                aria-busy={kdbxBusy}
              >
                {kdbxBusy ? (
                  <LoadingSpinner size={15} />
                ) : (
                  <Import size={15} />
                )}
                {kdbxBusy
                  ? tr('正在解密…', 'Decrypting…', '正在解密…')
                  : tr('解密并导入', 'Decrypt and import', '解密並匯入')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {autologinSelection && (
        <Modal
          title={tr(
            '输入 AutoLogin 导出密码',
            'Enter the AutoLogin export password',
            '輸入 AutoLogin 匯出密碼'
          )}
          eyebrow={tr(
            'AutoLogin 配置导入',
            'AUTOLOGIN ENCRYPTED IMPORT',
            'AutoLogin 設定匯入'
          )}
          onClose={() => {
            if (autologinBusy) return
            setAutologinSelection(null)
            setAutologinPassword('')
            setAutologinError('')
          }}
          width="520px"
        >
          <form
            className="kdbx-password-form"
            onSubmit={importAutologin}
            aria-busy={autologinBusy}
          >
            <div className="kdbx-file-summary">
              <span className="kdbx-file-summary__icon">
                <LockKeyhole size={15} />
              </span>
              <code title={autologinSelection.fileName}>
                {autologinSelection.fileName}
              </code>
              <span className="settings-location__badge">
                {formatBytes(autologinSelection.size)}
              </span>
            </div>
            <p className="modal-description">
              {tr(
                '此密码是导出该配置时设置的导出密码，不是当前保险库的主密码。解密后的账号会导入新的标签页，不会覆盖当前保险库。',
                'Use the export password set when this file was exported, not your current vault master password. Imported accounts are added to new tabs without replacing the current vault.',
                '此密碼是匯出該設定時設定的匯出密碼，不是目前保險庫的主密碼。解密後的帳號會匯入新標籤頁，不會覆蓋目前保險庫。'
              )}
            </p>
            <label className="field">
              <span className="field__label">
                {tr('导出密码', 'Export password', '匯出密碼')}
              </span>
              <span className="input-shell">
                <KeyRound size={16} />
                <input
                  type="password"
                  value={autologinPassword}
                  onChange={(event) => setAutologinPassword(event.target.value)}
                  data-autofocus
                  autoComplete="current-password"
                  disabled={autologinBusy}
                />
              </span>
            </label>
            {autologinBusy && (
              <div className="database-import-progress" role="status" aria-live="polite">
                <span className="database-import-progress__spinner">
                  <LoadingSpinner size={18} />
                </span>
                <span className="database-import-progress__copy">
                  <strong>
                    {tr(
                      '正在解密并导入配置…',
                      'Decrypting and importing the configuration…',
                      '正在解密並匯入設定…'
                    )}
                  </strong>
                  <small>
                    {tr(
                      '正在校验导出密码、读取账号与分组，请稍候',
                      'Verifying the export password and reading accounts and groups. Please wait.',
                      '正在驗證匯出密碼、讀取帳號與分組，請稍候'
                    )}
                  </small>
                </span>
                <span className="database-import-progress__track" aria-hidden="true" />
              </div>
            )}
            {autologinError && <p className="form-error">{autologinError}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="button button--ghost"
                onClick={() => {
                  setAutologinSelection(null)
                  setAutologinPassword('')
                  setAutologinError('')
                }}
                disabled={autologinBusy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className={`button button--primary${autologinBusy ? ' is-loading' : ''}`}
                disabled={autologinBusy}
                aria-busy={autologinBusy}
              >
                {autologinBusy ? (
                  <LoadingSpinner size={15} />
                ) : (
                  <Import size={15} />
                )}
                {autologinBusy
                  ? tr('正在解密…', 'Decrypting…', '正在解密…')
                  : tr('解密并导入', 'Decrypt and import', '解密並匯入')}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {importPreview && (
        <ImportPreviewDialog
          preview={importPreview}
          busy={importPreviewBusy}
          onClose={() => void cancelImportPreview()}
          onConfirm={commitImport}
        />
      )}

      {csvSelection && (
        <Modal
          title={tr('输入 CSV 导出密码', 'Enter the CSV export password', '輸入 CSV 匯出密碼')}
          eyebrow={tr('CSV 加密导入', 'ENCRYPTED CSV IMPORT', 'CSV 加密匯入')}
          onClose={() => {
            if (csvBusy) return
            setCsvSelection(null)
            setCsvPassword('')
            setCsvError('')
          }}
          width="520px"
        >
          <form
            className="kdbx-password-form"
            onSubmit={importCsvWithPassword}
            aria-busy={csvBusy}
          >
            <div className="kdbx-file-summary">
              <span className="kdbx-file-summary__icon">
                <FileSpreadsheet size={15} />
              </span>
              <code title={csvSelection.fileName}>{csvSelection.fileName}</code>
              <span className="settings-location__badge">
                {formatBytes(csvSelection.size)}
              </span>
            </div>
            <p className="modal-description">
              {tr(
                '该 CSV 文件已加密。请输入导出它时设置的导出密码，而不是当前保险库的主密码。',
                'This CSV file is encrypted. Enter the export password set when it was exported, not your current vault master password.',
                '此 CSV 檔案已加密。請輸入匯出它時設定的匯出密碼，而不是目前保險庫的主密碼。'
              )}
            </p>
            <label className="field">
              <span className="field__label">
                {tr('导出密码', 'Export password', '匯出密碼')}
              </span>
              <span className="input-shell">
                <KeyRound size={16} />
                <input
                  type="password"
                  value={csvPassword}
                  onChange={(event) => setCsvPassword(event.target.value)}
                  data-autofocus
                  autoComplete="current-password"
                  disabled={csvBusy}
                />
              </span>
            </label>
            {csvBusy && (
              <div className="database-import-progress" role="status" aria-live="polite">
                <span className="database-import-progress__spinner">
                  <LoadingSpinner size={18} />
                </span>
                <span className="database-import-progress__copy">
                  <strong>
                    {tr(
                      '正在解密并导入 CSV…',
                      'Decrypting and importing the CSV…',
                      '正在解密並匯入 CSV…'
                    )}
                  </strong>
                  <small>
                    {tr(
                      '正在校验导出密码、读取账号与分组，请稍候',
                      'Verifying the export password and reading accounts and groups. Please wait.',
                      '正在驗證匯出密碼、讀取帳號與分組，請稍候'
                    )}
                  </small>
                </span>
                <span className="database-import-progress__track" aria-hidden="true" />
              </div>
            )}
            {csvError && <p className="form-error">{csvError}</p>}
            <div className="modal-actions">
              <button
                type="button"
                className="button button--ghost"
                onClick={() => {
                  setCsvSelection(null)
                  setCsvPassword('')
                  setCsvError('')
                }}
                disabled={csvBusy}
              >
                {tr('取消', 'Cancel', '取消')}
              </button>
              <button
                type="submit"
                className={`button button--primary${csvBusy ? ' is-loading' : ''}`}
                disabled={csvBusy}
                aria-busy={csvBusy}
              >
                {csvBusy ? <LoadingSpinner size={15} /> : <Import size={15} />}
                {csvBusy
                  ? tr('正在解密…', 'Decrypting…', '正在解密…')
                  : tr('解密并导入', 'Decrypt and import', '解密並匯入')}
              </button>
            </div>
          </form>
        </Modal>
      )}

    </>
  )
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
