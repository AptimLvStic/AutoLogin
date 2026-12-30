import { read, utils } from 'xlsx'

export const MAX_LEDGER_ROWS = 1_000
export const MAX_LEDGER_COLUMNS = 128
export const LEDGER_HEADER_SCAN_ROWS = 20
const MAX_SHEETS = 32
const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024

export interface LedgerTable {
  name: string
  rows: string[][]
  firstRow: number
}

function validateXlsxArchive(buffer: Buffer): void {
  const earliestEnd = Math.max(0, buffer.length - 65_557)
  for (let end = buffer.length - 22; end >= earliestEnd; end -= 1) {
    if (buffer.readUInt32LE(end) !== 0x06054b50 ||
        end + 22 + buffer.readUInt16LE(end + 20) !== buffer.length) continue
    const entries = buffer.readUInt16LE(end + 10)
    const centralSize = buffer.readUInt32LE(end + 12)
    let cursor = buffer.readUInt32LE(end + 16)
    if (entries > 4_096 || cursor + centralSize !== end) break
    let expanded = 0
    for (let index = 0; index < entries; index += 1) {
      if (cursor + 46 > end || buffer.readUInt32LE(cursor) !== 0x02014b50) {
        throw new Error('Excel 压缩文件目录无效')
      }
      expanded += buffer.readUInt32LE(cursor + 24)
      if (expanded > MAX_ARCHIVE_BYTES) throw new Error('Excel 解压后超过 64 MB')
      cursor += 46 + buffer.readUInt16LE(cursor + 28) +
        buffer.readUInt16LE(cursor + 30) + buffer.readUInt16LE(cursor + 32)
    }
    if (cursor === end) return
    break
  }
  throw new Error('Excel 压缩文件目录无效')
}

export function readLedgerWorkbook(buffer: Buffer, extension: '.xlsx' | '.xls'): LedgerTable[] {
  if (extension === '.xlsx') validateXlsxArchive(buffer)
  else if (!buffer.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))) {
    throw new Error('文件不是受支持的 Excel 97–2003 .xls 工作簿')
  }

  let workbook: ReturnType<typeof read>
  try {
    workbook = read(buffer, {
      type: 'buffer',
      sheetRows: MAX_LEDGER_ROWS + LEDGER_HEADER_SCAN_ROWS + 1,
      cellFormula: false,
      cellHTML: false
    })
  } catch {
    throw new Error('无法读取 Excel 工作簿，请确认文件完好且未加密')
  }
  if (workbook.SheetNames.length > MAX_SHEETS) throw new Error('工作簿最多支持 32 张工作表')

  return workbook.SheetNames.flatMap((name) => {
    const sheet = workbook.Sheets[name]
    if (!sheet?.['!ref']) return []
    const range = utils.decode_range(sheet['!ref'])
    if (range.e.c - range.s.c + 1 > MAX_LEDGER_COLUMNS) {
      throw new Error('工作表最多支持 128 列')
    }
    const rows = utils.sheet_to_json<string[]>(sheet, {
      header: 1,
      raw: false,
      defval: '',
      blankrows: true
    })
    return rows.some((row) => row.some((cell) => cell !== ''))
      ? [{ name, rows, firstRow: range.s.r + 1 }]
      : []
  })
}
