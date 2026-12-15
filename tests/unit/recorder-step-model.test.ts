import { describe, expect, it } from 'vitest'
import type { RecipeStep } from '../../src/shared/types'
import {
  manualStepCandidate,
  mergedSourceSteps,
  mergedStepCount,
  normalizeRecipeStepsForSave,
  originalStepCount,
  recipeStepsCanBeSaved,
  removeManualStepCandidate,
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

describe('recorder fallback selectors', () => {
  const clickWithBackups: RecipeStep = {
    id: 'click-backups',
    type: 'click',
    selector: {
      candidates: [
        '#submit',
        '[data-testid="submit"]',
        'button[type="submit"]',
        '#login'
      ]
    }
  }

  it('compacts later backups after removing a middle selector', () => {
    const removed = removeManualStepCandidate(clickWithBackups, 2)
    expect(manualStepCandidate(removed, 0)).toBe('#submit')
    expect(manualStepCandidate(removed, 1)).toBe('[data-testid="submit"]')
    expect(manualStepCandidate(removed, 2)).toBe('#login')
    expect(manualStepCandidate(removed, 3)).toBe('')
    expect(manualStepCandidate(removeManualStepCandidate(clickWithBackups, 0), 1)).toBe(
      '[data-testid="submit"]'
    )
  })

  it('keeps non-empty backups when saving and normalizing selector whitespace', () => {
    const normalized = normalizeRecipeStepsForSave([
      {
        ...clickWithBackups,
        selector: {
          candidates: [' #submit ', ' [data-testid="submit"] ', '   ', ' #login ']
        }
      }
    ])

    expect(recipeStepsCanBeSaved(normalized)).toBe(true)
    const step = normalized[0]
    expect(step && 'selector' in step ? step.selector?.candidates : []).toEqual([
      '#submit',
      '[data-testid="submit"]',
      '#login'
    ])
  })

  it('does not promote a backup into the primary slot of an empty challenge step', () => {
    const normalized = normalizeRecipeStepsForSave([
      {
        id: 'challenge-without-primary',
        type: 'focusChallenge',
        selector: { candidates: [' ', '#otp'] }
      }
    ])
    expect(normalized[0]).not.toHaveProperty('selector')
    expect(recipeStepsCanBeSaved(normalized)).toBe(true)
  })
})
