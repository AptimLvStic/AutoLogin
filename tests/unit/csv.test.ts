import { describe, expect, it } from 'vitest'
import { parse } from 'csv-parse/sync'
import { escapeCsvCell } from '../../src/shared/csv'
import { buildCsv } from '../../src/renderer/src/insights-csv'
import { exportRowsToCsv, type AccountExportRow } from '../../src/shared/export'

describe('escapeCsvCell', () => {
  it('六种公式前缀都会先加单引号再包双引号', () => {
    for (const prefix of ['=', '+', '-', '@', '\t', '\r']) {
      expect(escapeCsvCell(`${prefix}cmd`)).toBe(`"'${prefix}cmd"`)
    }
  })

  it('普通值只加双引号，内部引号翻倍', () => {
    expect(escapeCsvCell('ops@example.com')).toBe('"ops@example.com"')
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""')
    expect(escapeCsvCell('')).toBe('""')
  })

  it('逗号与换行原样保留在引号内', () => {
    expect(escapeCsvCell('a,b')).toBe('"a,b"')
    expect(escapeCsvCell('line1\nline2')).toBe('"line1\nline2"')
  })
})

describe('CSV 导出往返', () => {
  it('账号导出保护公式前缀并保留特殊字符', () => {
    const base: AccountExportRow = { site: '', url: '', group: '', username: '', password: '', note: '', otp: '', lastUsedAt: '' }
    const values = ['=1+1', '+cmd', '-1', '@cmd', '\tcmd', '\rcmd', 'a,"b"\nline']
    const rows = values.map((site) => ({ ...base, site }))
    const parsed = parse(exportRowsToCsv(rows, ['site']), { bom: true }) as string[][]
    expect(parsed).toEqual([['站点'], ...values.map((value, index) => [index < 6 ? `'${value}` : value])])
  })
  it('含引号、逗号、换行的单元格经 buildCsv 生成后可被 csv-parse 原样读回', () => {
    const header = ['分类', '站点']
    const rows = [
      ['重复密码', 'GitHub, Inc.'],
      ['站点多账号', '说"你好"'],
      ['换行', '第一行\n第二行']
    ]
    const parsed = parse(buildCsv(header, rows), {
      bom: true,
      relax_quotes: true
    }) as string[][]
    expect(parsed).toEqual([header, ...rows])
  })

  it('数据行里的公式前缀不会在 CSV 中直接以 = + - @ 开头', () => {
    const dataRow = buildCsv(['分类'], [['=1+1']]).split('\r\n')[1] ?? ''
    expect(dataRow.startsWith('"\'=')).toBe(true)
  })
})
