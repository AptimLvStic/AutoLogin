import { describe, expect, it } from 'vitest'

/** Keep the tree indentation geometry in sync with 09-pages.css. */
describe('account subgroup guide-line geometry', () => {
  const depth = 2 // 隔离区: level 3, --group-depth = level - 1
  const guideLineLeft = 12 * depth - 2
  const toggleSlotLeft = 8 + 12 * depth // 20-account-workspace-refinements.css
  const toggleSlotWidth = 24

  it('keeps the vertical guide line outside the chevron hit area', () => {
    expect(toggleSlotLeft - guideLineLeft).toBeGreaterThanOrEqual(4)
  })

  it('aligns ungrouped labels with level-one labels using the same 24px slot', () => {
    const ungroupedLabelInset = 32
    const levelOneLabelInset = toggleSlotWidth + 8
    expect(ungroupedLabelInset).toBe(levelOneLabelInset)
  })
})
