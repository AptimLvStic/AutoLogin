import { describe, expect, it } from 'vitest'
import {
  collapseGroupSubtree,
  flattenGroupTree,
  type GroupSummary
} from '../../src/shared/group-tree'
import { GROUP_PATH_SEPARATOR } from '../../src/shared/types'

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

describe('collapsing a group subtree', () => {
  const sep = GROUP_PATH_SEPARATOR
  const parentsWithChildren = new Set([`a${sep}b`, `a${sep}b${sep}c`])

  it('writes the parent and every multi-level descendant that has children', () => {
    const next = collapseGroupSubtree(new Set<string>(), 'a', parentsWithChildren)

    expect([...next].sort()).toEqual(
      ['a', `a${sep}b`, `a${sep}b${sep}c`].sort()
    )
    // 叶路径（a / d）与无关路径不写入。
    expect(next.has(`a${sep}d`)).toBe(false)
    expect(next.has('b')).toBe(false)
  })

  it('keeps unrelated collapsed paths untouched', () => {
    const current = new Set(['b', `x${sep}y`])
    const next = collapseGroupSubtree(current, 'a', parentsWithChildren)

    expect(next.has('b')).toBe(true)
    expect(next.has(`x${sep}y`)).toBe(true)
    expect(next.has('a')).toBe(true)
    expect(next.has(`a${sep}b`)).toBe(true)
    expect(next.has(`a${sep}b${sep}c`)).toBe(true)
    // 入参集合不被原地修改。
    expect([...current].sort()).toEqual(['b', `x${sep}y`].sort())
  })

  it('is idempotent and returns the same reference when nothing changes', () => {
    const first = collapseGroupSubtree(new Set<string>(), 'a', parentsWithChildren)
    const second = collapseGroupSubtree(first, 'a', parentsWithChildren)

    expect(second).toBe(first)
  })

  it('returns the same reference when parent and descendants are already collapsed', () => {
    const current = new Set(['a', `a${sep}b`, `a${sep}b${sep}c`])
    expect(collapseGroupSubtree(current, 'a', parentsWithChildren)).toBe(current)
  })

  it('adds only the parent itself for a leaf group', () => {
    const next = collapseGroupSubtree(new Set<string>(), `a${sep}d`, parentsWithChildren)
    expect([...next]).toEqual([`a${sep}d`])
  })

  it('does not touch parent paths outside the subtree', () => {
    const next = collapseGroupSubtree(new Set<string>(), 'a', parentsWithChildren)
    // 前缀相同的兄弟路径（ab）不能被误伤。
    expect(next.has('ab')).toBe(false)
    expect(next.has(`b${sep}c`)).toBe(false)
  })
})
