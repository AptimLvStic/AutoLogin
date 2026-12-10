import { describe, expect, it } from 'vitest'
import { buildCsv } from '../../src/renderer/src/insights-csv'

describe('统计报表 CSV', () => {
  it('前置 BOM，用 CRLF 分行，首行是表头', () => {
    const text = buildCsv(['分类', '站点'], [['重复密码', 'GitHub'], ['站点多账号', 'GitLab']])
    expect(text.startsWith('\ufeff')).toBe(true)
    expect(text.slice(1)).toBe(
      ['"分类","站点"', '"重复密码","GitHub"', '"站点多账号","GitLab"'].join('\r\n')
    )
    expect(text.includes('\n\n')).toBe(false)
  })

  it('表头与数据里的公式前缀都会被单引号阻断', () => {
    expect(buildCsv(['=分类'], [['+cmd', '-1', '@x']])).toBe(
      '\ufeff"\'=分类"\r\n"\'+cmd","\'-1","\'@x"'
    )
  })

  it('引号、逗号、换行按 CSV 规则转义且不丢内容', () => {
    expect(buildCsv(['说明'], [['说"你好", 第一行\n第二行']])).toBe(
      '\ufeff"说明"\r\n"说""你好"", 第一行\n第二行"'
    )
  })

  it('空表格也能生成只有表头的文件', () => {
    expect(buildCsv(['分类'], [])).toBe('\ufeff"分类"')
  })
})
