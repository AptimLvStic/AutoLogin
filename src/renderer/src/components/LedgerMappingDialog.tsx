import { useState } from 'react'
import { LEDGER_FIELDS, REQUIRED_LEDGER_FIELDS, type LedgerColumns, type LedgerField, type LedgerMapping, type LedgerSheet } from '@shared/ledger-import'
import { useI18n } from '../i18n'
import { Modal } from './Modal'
import { SettingsRow } from './SettingsPrimitives'

const labels: Record<LedgerField, [string, string, string]> = {
  siteName: ['站点名称', 'Site name', '站點名稱'],
  startUrl: ['登录地址', 'Sign-in URL', '登入網址'],
  username: ['用户名', 'Username', '使用者名稱'],
  password: ['密码', 'Password', '密碼'],
  siteGroup: ['分组', 'Group', '分組'],
  autoSubmit: ['自动提交', 'Auto submit', '自動提交'],
  favorite: ['收藏', 'Favorite', '收藏']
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
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const sheet = sheets[sheetIndex]
  const mapped = Object.values(columns)
  const valid = REQUIRED_LEDGER_FIELDS.every((field) => columns[field] !== undefined) &&
    Boolean(sheet?.ambiguous.every((field) => columns[field] !== undefined || ignored.includes(field))) &&
    new Set(mapped).size === mapped.length

  async function preview(event: React.FormEvent): Promise<void> {
    event.preventDefault()
    if (!sheet || !valid || busy) return
    setBusy(true)
    setError('')
    try {
      await onApply({ sheet: sheetIndex, columns })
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
    <Modal title={tr('对应台账列', 'Map ledger columns', '對應台帳欄位')} busy={busy} className="confirm-dialog" onClose={onClose}>
      <form onSubmit={(event) => void preview(event)}>
        <div className="modal-description settings-page--controlled">
          <p>{fileName}</p>
          {sheet?.name && <p>{tr('表头位于第 {row} 行', 'Header at row {row}', '表頭位於第 {row} 列', { row: sheet.headerRow })}</p>}
          <p>{tr(
            '核对自动识别结果。站点名称、登录地址和用户名需要对应到不同的列。',
            'Check the suggested mapping. Site name, sign-in URL, and username each need their own column.',
            '核對自動識別結果。站點名稱、登入網址和使用者名稱需要對應到不同的欄位。'
          )}</p>
          {sheets.length > 1 && (
            <SettingsRow label={tr('工作表', 'Sheet', '工作表')}>
              <select aria-label={tr('工作表', 'Sheet', '工作表')} value={sheetIndex} disabled={busy} onChange={(event) => {
                const index = Number(event.target.value)
                const selected = sheets[index]
                if (!selected) return
                setSheetIndex(index)
                setColumns(suggestedColumns(selected))
                setIgnored([])
                setError('')
              }}>
                {sheets.map((entry, index) => <option key={index} value={index}>{entry.name}</option>)}
              </select>
            </SettingsRow>
          )}
          {LEDGER_FIELDS.map((field) => (
            <SettingsRow key={field} label={tr(...labels[field])}>
              <select aria-label={tr(...labels[field])} value={columns[field] ?? (ignored.includes(field) ? 'ignore' : '')} disabled={busy}
                onChange={(event) => {
                  const value = event.target.value
                  setIgnored((current) => value === 'ignore' ? [...current, field] : current.filter((entry) => entry !== field))
                  setColumns((current) => {
                    const next = { ...current }
                    if (value === '' || value === 'ignore') delete next[field]
                    else next[field] = Number(value)
                    return next
                  })
                  setError('')
                }}>
                <option value="">{sheet?.ambiguous.includes(field)
                  ? tr('有多个候选，请确认', 'Multiple matches, confirm a column', '有多個候選，請確認')
                  : tr('未选择', 'Unassigned', '未選擇')}</option>
                {sheet?.ambiguous.includes(field) && !REQUIRED_LEDGER_FIELDS.some((required) => required === field) && (
                  <option value="ignore">{tr('跳过此字段', 'Skip this field', '跳過此欄位')}</option>
                )}
                {sheet?.headers.map((header, index) => (
                  <option key={index} value={index} disabled={columns[field] !== index && mapped.includes(index)}>
                    {`${index + 1}. ${header}`}
                  </option>
                ))}
              </select>
            </SettingsRow>
          ))}
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <div className="modal-actions">
          <button type="button" className="button" disabled={busy} onClick={onClose}>{tr('取消', 'Cancel', '取消')}</button>
          <button type="submit" className="button button--primary" disabled={!valid || busy}>
            {busy ? tr('正在读取…', 'Reading…', '正在讀取…') : tr('预览账号', 'Preview accounts', '預覽帳號')}
          </button>
        </div>
      </form>
    </Modal>
  )
}
