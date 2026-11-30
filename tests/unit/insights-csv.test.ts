import { describe, expect, it } from 'vitest'
import { buildCsv, csvCell } from '../../src/renderer/src/insights-csv'

describe('统计报表 CSV', () => {
  it('单元格统一加引号并翻倍内部引号', () => {
    expect(csvCell('ops@example.com')).toBe('"ops@example.com"')
    expect(csvCell('说"你好"')).toBe('"说""你好"""')
  })

  it('把换行、制表符压成单个空格并去掉首尾空白', () => {
    expect(csvCell('  第一行\n第二行\t第三列  ')).toBe('"第一行 第二行 第三列"')
  })

  it('前置 BOM，用 CRLF 分行，首行是表头', () => {
    const text = buildCsv(['分类', '站点'], [['重复密码', 'GitHub'], ['站点多账号', 'GitLab']])
    expect(text.startsWith('\ufeff')).toBe(true)
    expect(text.slice(1)).toBe(
      ['"分类","站点"', '"重复密码","GitHub"', '"站点多账号","GitLab"'].join('\r\n')
    )
    expect(text.includes('\n\n')).toBe(false)
  })

  it('空表格也能生成只有表头的文件', () => {
    expect(buildCsv(['分类'], [])).toBe('\ufeff"分类"')
  })
})
