import { escapeCsvCell } from '@shared/csv'

/** 生成报表文本：前置 BOM（Excel 才按 UTF-8 读中文），行尾用 CRLF，单元格统一走防公式注入转义。 */
export function buildCsv(header: string[], rows: string[][]): string {
  return '\ufeff' + [header, ...rows].map((row) => row.map(escapeCsvCell).join(',')).join('\r\n')
}
