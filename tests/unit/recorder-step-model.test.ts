import { describe, expect, it } from 'vitest'
import type { RecipeStep } from '../../src/shared/types'
import {
  mergedSourceSteps,
  mergedStepCount,
  originalStepCount,
  undoMergedSteps
} from '../../src/renderer/src/components/recorder/stepModel'

const mergedFill: RecipeStep = {
  id: 'fill-1',
  type: 'fillPassword',
  selector: { candidates: ['#password'] }
}

const mergedPaste: RecipeStep = {
  id: 'paste-1',
  type: 'paste',
  selector: { candidates: ['#password'] },
  source: 'password',
  mergedFrom: [mergedFill]
}

const click: RecipeStep = {
  id: 'click-1',
  type: 'click',
  selector: { candidates: ['#submit'] }
}

describe('recorder step merge provenance', () => {
  it('exposes merged original steps and counts them', () => {
    expect(mergedSourceSteps(mergedPaste)).toEqual([mergedFill])
    expect(mergedSourceSteps(click)).toEqual([])
    expect(mergedStepCount([mergedFill, mergedPaste, click])).toBe(1)
    expect(originalStepCount([mergedFill, mergedPaste, click])).toBe(4)
  })

  it('restores original steps when merging is undone', () => {
    expect(undoMergedSteps([mergedPaste, click])).toEqual([mergedFill, click])
    expect(undoMergedSteps([click])).toEqual([click])
  })

  it('keeps provenance through a full undo round-trip', () => {
    const undone = undoMergedSteps([mergedPaste])
    expect(mergedStepCount(undone)).toBe(0)
    expect(undone.map((step) => step.id)).toEqual(['fill-1'])
  })
})
