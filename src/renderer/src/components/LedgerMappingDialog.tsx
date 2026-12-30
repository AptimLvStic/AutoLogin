import { useState } from 'react'
import { LEDGER_FIELDS, REQUIRED_LEDGER_FIELDS, type LedgerColumns, type LedgerField, type LedgerMapping, type LedgerSheet } from '@shared/ledger-import'
import { GROUP_PATH_MAX_LENGTH } from '@shared/types'
import { useI18n } from '../i18n'
import { InfoTip } from './InfoTip'
import { Modal } from './Modal'
import { ThemedSelect } from './ThemedSelect'

const labels: Record<LedgerField, [string, string, string]> = {
  siteName: ['站点名称', 'Site name', '站點名稱'],
  startUrl: ['登录地址', 'Sign-in URL', '登入網址'],
  username: ['用户名', 'Username', '使用者名稱'],
  password: ['密码', 'Password', '密碼'],
  siteGroup: ['分组列（可选）', 'Group column (optional)', '分組欄（選填）']
}

function mappingKey(sheet: LedgerSheet): string {
  return `autologin.ledger-mapping.${sheet.signature}`
}

function suggestedColumns(sheet: LedgerSheet): LedgerColumns {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(mappingKey(sheet)) ?? 'null')
    if (value && typeof value === 'object') {
      const saved: LedgerColumns = {}
      for (const field of LEDGER_FIELDS) {
        const column = (value as Record<string, unknown>)[field]
        if (typeof column === 'number' && Number.isInteger(column) && column >= 0 && column < sheet.headers.length) {
          saved[field] = column
        }
      }
      const indexes = Object.values(saved)
      if (REQUIRED_LEDGER_FIELDS.every((field) => saved[field] !== undefined) &&
          new Set(indexes).size === indexes.length) return saved
    }
  } catch {
    return sheet.suggested
  }
  return sheet.suggested
}

export function LedgerMappingDialog({ fileName, sheets, onApply, onClose }: {
  fileName: string
  sheets: LedgerSheet[]
  onApply: (mapping: LedgerMapping) => Promise<void>
  onClose: () => void
}): React.JSX.Element {
  const { tr } = useI18n()
  const [sheetIndex, setSheetIndex] = useState(() => Math.max(0, sheets.findIndex((sheet) =>
    REQUIRED_LEDGER_FIELDS.every((field) => sheet.suggested[field] !== undefined || sheet.ambiguous.includes(field))
  )))
  const [columns, setColumns] = useState<LedgerColumns>(() => {
    const initial = sheets[sheetIndex]
    return initial ? suggestedColumns(initial) : {}
  })
  const [ignored, setIgnored] = useState<LedgerField[]>([])
  const [groupName, setGroupName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sheet = sheets[sheetIndex]
  const manualGroupLabel = tr('分组名称（可选）', 'Group name (optional)', '分組名稱（選填）')
  const mapped = Object.values(columns)
  const valid = REQUIRED_LEDGER_FIELDS.every((field) => columns[field] !== undefined) &&
    Boolean(sheet?.ambiguous.every((field) => field === 'siteGroup' || columns[field] !== undefined || ignored.includes(field))) &&
    new Set(mapped).size === mapped.length

  async function preview(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!sheet || !valid || busy) return
    setBusy(true)
    setError('')
    try {
      const targetGroup = groupName.trim()
      await onApply({ sheet: sheetIndex, columns, ...(targetGroup ? { groupName: targetGroup } : {}) })
      try {
        localStorage.setItem(mappingKey(sheet), JSON.stringify(columns))
      } catch {
        return
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tr('无法预览台账', 'Could not preview the ledger', '無法預覽台帳'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={tr('对应台账列', 'Map ledger columns', '對應台帳欄位')} busy={busy} className="confirm-dialog ledger-mapping-dialog" onClose={onClose}>
      <form onSubmit={(event) => void preview(event)}>
        <div className="modal-description ledger-mapping-dialog__body">
          <div className="ledger-mapping-dialog__file">
            <strong>{fileName}</strong>
            {sheet?.name && <span>{tr('表头位于第 {row} 行', 'Header at row {row}', '表頭位於第 {row} 列', { row: sheet.headerRow })}</span>}
          </div>
          <p>{tr(
            '核对自动识别结果。站点名称、登录地址和用户名需要对应到不同的列。',
            'Check the suggested mapping. Site name, sign-in URL, and username each need their own column.',
            '核對自動識別結果。站點名稱、登入網址和使用者名稱需要對應到不同的欄位。'
          )}</p>
          <div className="ledger-mapping-dialog__fields">
            {sheets.length > 1 && (
              <div className="ledger-mapping-dialog__row">
                <span>{tr('工作表', 'Sheet', '工作表')}</span>
                <ThemedSelect ariaLabel={tr('工作表', 'Sheet', '工作表')} value={String(sheetIndex)} disabled={busy}
                  options={sheets.map((entry, index) => ({ value: String(index), label: entry.name }))}
                  onChange={(value) => {
                    const index = Number(value)
                    const selected = sheets[index]
                    if (!selected) return
                    setSheetIndex(index)
                    setColumns(suggestedColumns(selected))
                    setIgnored([])
                    setError('')
                  }} />
              </div>
            )}
            {LEDGER_FIELDS.map((field) => {
              const label = tr(...labels[field])
              const ambiguous = field !== 'siteGroup' && sheet?.ambiguous.includes(field)
              const options = [{ value: 'unassigned', label: ambiguous
                ? tr('有多个候选，请确认', 'Multiple matches, confirm a column', '有多個候選，請確認')
                : tr('未选择', 'Unassigned', '未選擇') }]
              if (ambiguous && !REQUIRED_LEDGER_FIELDS.some((required) => required === field)) {
                options.push({ value: 'ignore', label: tr('跳过此字段', 'Skip this field', '跳過此欄位') })
              }
              sheet?.headers.forEach((header, index) => {
                if (columns[field] === index || !mapped.includes(index)) options.push({
                  value: String(index),
                  label: `${index + 1}. ${header || tr('无标题列', 'Untitled column', '無標題欄')}`
                })
              })
              return (
                <div className="ledger-mapping-dialog__row" key={field}>
                  <span>{label}</span>
                  <ThemedSelect ariaLabel={label} value={String(columns[field] ?? (ignored.includes(field) ? 'ignore' : 'unassigned'))}
                    options={options} disabled={busy} onChange={(value) => {
                      setIgnored((current) => value === 'ignore' ? [...current, field] : current.filter((entry) => entry !== field))
                      setColumns((current) => {
                        const next = { ...current }
                        if (value === 'unassigned' || value === 'ignore') delete next[field]
                        else next[field] = Number(value)
                        return next
                      })
                      setError('')
                    }} />
                </div>
              )
            })}
            <div className="ledger-mapping-dialog__row">
              <span className="ledger-mapping-dialog__field-label">
                <span>{manualGroupLabel}</span>
                <InfoTip setting={manualGroupLabel} bubbleClassName="ledger-mapping-dialog__group-tip">
                  {tr(
                    '填写分组名称后，本次选中的账号统一导入该分组；不填写则使用所选分组列。两项都留空时，导入到一级（未分组）。',
                    'A group name overrides the selected group column. Leave both blank to import at the top level (ungrouped).',
                    '填寫分組名稱後，本次選取的帳號統一匯入該分組；不填寫則使用所選分組欄。兩項都留空時，匯入到第一層（未分組）。'
                  )}
                </InfoTip>
              </span>
              <label className="input-shell">
                <input aria-label={manualGroupLabel} value={groupName} maxLength={GROUP_PATH_MAX_LENGTH} disabled={busy}
                  onChange={(event) => {
                    setGroupName(event.target.value)
                    setError('')
                  }} />
              </label>
            </div>
          </div>
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <div className="modal-actions">
          <button type="button" className="button button--ghost" disabled={busy} onClick={onClose}>{tr('取消', 'Cancel', '取消')}</button>
          <button type="submit" className="button button--primary" disabled={!valid || busy}>
            {busy ? tr('正在读取…', 'Reading…', '正在讀取…') : tr('预览账号', 'Preview accounts', '預覽帳號')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
