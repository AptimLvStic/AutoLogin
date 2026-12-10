/** Excel / WPS 会把以这些字符开头的单元格当公式求值，导出前必须加单引号阻断。 */
const RISKY_PREFIX = /^[=+\-@\t\r]/

/**
 * 导出 CSV 单元格：先给公式注入前缀加单引号，再按 RFC 4180 用双引号包裹并翻倍内部引号。
 * 表头与数据行都必须走这里（列名也可能来自用户数据）。
 */
export function escapeCsvCell(value: string): string {
  const guarded = RISKY_PREFIX.test(value) ? `'${value}` : value
  return `"${guarded.replace(/"/g, '""')}"`
}
