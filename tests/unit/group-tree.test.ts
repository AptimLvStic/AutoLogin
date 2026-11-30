import { describe, expect, it } from 'vitest'
import {
  flattenGroupTree,
  type GroupSummary
} from '../../src/shared/group-tree'

function group(path: string, parentPath: string | null): GroupSummary {
  return {
    key: path,
    name: path.split(' / ').at(-1) ?? path,
    actualName: path,
    parentPath,
    level: path.split(' / ').length,
    count: 0,
    accounts: []
  }
}

function ungroupedGroup(): GroupSummary {
  return {
    key: '__ungrouped__',
    name: '未分组',
    actualName: null,
    parentPath: null,
    level: 1,
    count: 0,
    accounts: []
  }
}

describe('group tree flattening', () => {
  it('does not duplicate descendants when a partially loaded parent is recovered later', () => {
    const parent = group('导入分组', null)
    const orphanedChild = group('缺失父级 / 子分组', '缺失父级')
    const orphanedLeaf = group('缺失父级 / 子分组 / 末级', '缺失父级 / 子分组')
    const order = new Map([
      [parent.actualName!, 0],
      [orphanedChild.actualName!, 1],
      [orphanedLeaf.actualName!, 2]
    ])

    const flattened = flattenGroupTree(
      [parent, orphanedChild, orphanedLeaf],
      order,
      'zh-CN'
    )

    expect(flattened.map((entry) => entry.key)).toEqual([
      parent.key,
      orphanedChild.key,
      orphanedLeaf.key
    ])
    expect(new Set(flattened.map((entry) => entry.key)).size).toBe(flattened.length)
  })

  it('keeps the ungrouped row above every named group', () => {
    const ungrouped = ungroupedGroup()
    const alpha = group('研发', null)
    const beta = group('个人', null)
    // 旧数据可能把某个分组排在「未分组」前面，渲染时仍要把未分组顶到最上。
    const order = new Map([
      [alpha.actualName!, 0],
      [ungrouped.key, 1],
      [beta.actualName!, 2]
    ])

    const flattened = flattenGroupTree([alpha, ungrouped, beta], order, 'zh-CN')

    expect(flattened.map((entry) => entry.key)).toEqual([
      ungrouped.key,
      alpha.key,
      beta.key
    ])
  })
})
