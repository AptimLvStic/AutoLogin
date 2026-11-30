/** 统计报表 CSV：统一包引号、内部引号翻倍、把换行压成空格，避免导出后在 Excel 里串行。 */
export function csvCell(value: string): string {
  return `"${value.replace(/\s+/g, ' ').trim().replace(/"/g, '""')}"`
}

/** 生成报表文本：前置 BOM（Excel 才按 UTF-8 读中文），行尾用 CRLF。 */
export function buildCsv(header: string[], rows: string[][]): string {
  return '\ufeff' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')
}
