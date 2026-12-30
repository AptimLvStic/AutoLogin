import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { utils, write } from 'xlsx'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { inspectCsvFile, parseCsvImport } from '../../src/main/data-transfer'

let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'autologin-ledger-'))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

it.each(['xlsx', 'xls'] as const)('imports mapped %s sheets and retains text digits', async (extension) => {
  const workbook = utils.book_new()
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([['说明'], ['合成测试数据']]), '说明')
  utils.book_append_sheet(workbook, utils.aoa_to_sheet([
    ['合成密码台账'],
    ['系统名称', '访问地址', '登录账号', '登录密码', '管理密码', '系统分类'],
    ['示例', 'https://example.test/', '001007', '  demo-login  ', 'demo-admin', '测试分组']
  ]), '登录台账')
  const path = join(directory, `ledger.${extension}`)
  await writeFile(path, write(workbook, { type: 'buffer', bookType: extension === 'xls' ? 'biff8' : 'xlsx' }))
  const inspection = await inspectCsvFile(path)
  const sheet = inspection.sheets?.[1]
  expect(sheet).toMatchObject({
    name: '登录台账',
    headerRow: 2,
    suggested: { siteName: 0, startUrl: 1, username: 2, siteGroup: 5 },
    ambiguous: ['password']
  })
  expect(JSON.stringify(inspection)).not.toContain('demo-login')
  expect(JSON.stringify(inspection)).not.toContain('demo-admin')
  const parsed = await parseCsvImport(path, undefined, {
    sheet: 1, columns: { ...sheet?.suggested, password: 3 }
  }, inspection.fingerprint)
  expect(parsed.candidates).toEqual([expect.objectContaining({
    siteName: '示例', username: '001007', password: '  demo-login  ', siteGroup: '测试分组', rowNumber: 3
  })])
})

it('maps nonstandard CSV columns by index and rejects remapping a modified file', async () => {
  const path = join(directory, 'custom.csv')
  await writeFile(path, '项目;入口;操作员;口令\n示例;example.test;00021;"a;b"')
  const inspection = await inspectCsvFile(path)
  expect(inspection.sheets?.[0]).toMatchObject({ suggested: { password: 3 } })
  await expect(parseCsvImport(path)).rejects.toThrow('请指定')
  const columns = { siteName: 0, startUrl: 1, username: 2, password: 3 }
  await expect(parseCsvImport(path, undefined, { sheet: 0, columns: { ...columns, password: 2 } }))
    .rejects.toThrow('不同')
  const parsed = await parseCsvImport(path, undefined, { sheet: 0, columns }, inspection.fingerprint)
  expect(parsed.candidates[0]).toMatchObject({ username: '00021', password: 'a;b', startUrl: 'https://example.test/' })
  await writeFile(path, '项目;入口;操作员;口令\n示例;example.test;00021;changed')
  await expect(parseCsvImport(path, undefined, { sheet: 0, columns }, inspection.fingerprint))
    .rejects.toThrow('文件已变更')
})

it.each([true, false])('uses the application auto-submit default %s instead of mapped ledger metadata', async (defaultAutoSubmit) => {
  const path = join(directory, 'metadata.csv')
  await writeFile(path, `站点名称,登录地址,用户名,自动提交,收藏\n示例,https://example.test/,demo,${!defaultAutoSubmit},true`)
  const inspection = await inspectCsvFile(path)
  const columns = inspection.sheets?.[0]?.suggested
  expect(columns).toEqual({ siteName: 0, startUrl: 1, username: 2 })
  const result = await parseCsvImport(path, undefined, { sheet: 0, columns: columns! }, inspection.fingerprint, defaultAutoSubmit)
  expect(result.candidates[0]).toMatchObject({ autoSubmit: defaultAutoSubmit, favorite: false })
})

it('imports at the top level, uses a selected group column, or applies a manual group override', async () => {
  const path = join(directory, 'groups.csv')
  await writeFile(path, '站点名称,登录地址,用户名,分组\n示例,https://example.test/,demo,表格分组')
  const columns = { siteName: 0, startUrl: 1, username: 2 }
  const ungrouped = await parseCsvImport(path, undefined, { sheet: 0, columns })
  expect(ungrouped.candidates[0]?.siteGroup).toBeUndefined()
  const mappedColumns = { ...columns, siteGroup: 3 }
  const mapped = await parseCsvImport(path, undefined, { sheet: 0, columns: mappedColumns })
  expect(mapped.candidates[0]?.siteGroup).toBe('表格分组')
  for (const selected of [columns, mappedColumns]) {
    const manual = await parseCsvImport(path, undefined, { sheet: 0, columns: selected, groupName: '手工分组' })
    expect(manual.candidates[0]?.siteGroup).toBe('手工分组')
  }
})
