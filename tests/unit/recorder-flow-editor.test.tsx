// @vitest-environment jsdom

import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { fireEvent } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecipeStep } from '../../src/shared/types'
import { I18nProvider } from '../../src/renderer/src/i18n'
import { RecorderFlowEditor } from '../../src/renderer/src/components/recorder/RecorderFlowEditor'

let container: HTMLDivElement
let root: Root
let latestSteps: RecipeStep[] = []
const onChange = vi.fn()

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean })
    .IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  onChange.mockReset()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const baseStep: RecipeStep = {
  id: 'click-1',
  type: 'click',
  selector: { candidates: ['#submit'] }
}

function Harness({ initialSteps }: { initialSteps: RecipeStep[] }): React.JSX.Element {
  const [steps, setSteps] = useState(initialSteps)
  return (
    <I18nProvider language="zh-CN">
      <RecorderFlowEditor
        steps={steps}
        onChange={(next, invalidatedStepId) => {
          latestSteps = next
          setSteps(next)
          onChange(next, invalidatedStepId)
        }}
        selectorTests={{}}
        selectorTesting={null}
        onTest={() => undefined}
      />
    </I18nProvider>
  )
}

function renderEditor(initialSteps: RecipeStep[]): void {
  latestSteps = initialSteps
  act(() => {
    root.render(<Harness initialSteps={initialSteps} />)
  })
}

function findButton(label: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === label
  )
}

function fallbackInputs(): HTMLInputElement[] {
  return [
    ...container.querySelectorAll<HTMLInputElement>(
      '.rec-candidate__input input'
    )
  ]
}

describe('RecorderFlowEditor fallback selector toolbar', () => {
  it('starts with one add row and renders a real input row only after adding', () => {
    renderEditor([baseStep])

    const emptyAdd = findButton('添加备选选择器（0 / 3）')
    expect(emptyAdd).toBeDefined()
    expect(container.querySelectorAll('.rec-candidate')).toHaveLength(0)
    expect(container.querySelector('.rec-candidate__heading')).toBeNull()

    act(() => emptyAdd?.click())

    expect(container.querySelectorAll('.rec-candidate')).toHaveLength(1)
    expect(container.querySelector('.rec-candidate__count')?.textContent).toBe('1 / 3')
    expect(container.querySelector('.rec-candidate .rec-badge')).toBeNull()
    expect(findButton('添加备选选择器（可选）')).toBeDefined()

    const input = fallbackInputs()[0]
    if (!input) throw new Error('未渲染备选选择器输入框')
    fireEvent.change(input, { target: { value: '[data-testid="submit"]' } })
    const firstStep = latestSteps[0]
    expect(
      firstStep && 'selector' in firstStep
        ? firstStep.selector?.candidates[1]
        : ''
    ).toBe('[data-testid="submit"]')

    const remove = container.querySelector<HTMLButtonElement>(
      'button[aria-label="移除备选选择器 1"]'
    )
    if (!remove) throw new Error('未渲染移除备选选择器按钮')
    act(() => remove.click())

    expect(container.querySelectorAll('.rec-candidate')).toHaveLength(0)
    expect(findButton('添加备选选择器（0 / 3）')).toBeDefined()
  })

  it('compacts later fallbacks on removal and hides the add action at three rows', () => {
    renderEditor([
      {
        ...baseStep,
        selector: {
          candidates: ['#submit', '[data-testid="submit"]', '#login']
        }
      }
    ])

    expect(container.querySelector('.rec-candidate__count')?.textContent).toBe('2 / 3')
    expect(fallbackInputs().map((input) => input.value)).toEqual([
      '[data-testid="submit"]',
      '#login'
    ])

    const firstRemove = container.querySelector<HTMLButtonElement>(
      'button[aria-label="移除备选选择器 1"]'
    )
    if (!firstRemove) throw new Error('未渲染第一项移除按钮')
    act(() => firstRemove.click())

    expect(fallbackInputs().map((input) => input.value)).toEqual(['#login'])
    expect(container.querySelector('.rec-candidate__count')?.textContent).toBe('1 / 3')

    act(() => findButton('添加备选选择器（可选）')?.click())
    act(() => findButton('添加备选选择器（可选）')?.click())
    expect(container.querySelectorAll('.rec-candidate')).toHaveLength(3)
    expect(findButton('添加备选选择器（可选）')).toBeUndefined()
  })
})

describe('RecorderFlowEditor action layout', () => {
  it.each([
    { phase: 'paused' as const, label: '继续试跑' },
    { phase: 'precheck' as const, label: '打开目标页并试跑' }
  ])('keeps $label in the toolbar without duplicating the trial report', ({ phase, label }) => {
    const onTrialContinue = vi.fn()
    const onTrialRun = vi.fn()
    act(() => root.render(
      <I18nProvider language="zh-CN">
        <RecorderFlowEditor
          steps={[baseStep]}
          onChange={() => undefined}
          selectorTests={{}}
          selectorTesting={null}
          onTest={() => undefined}
          onTrialContinue={onTrialContinue}
          onTrialRun={onTrialRun}
          trialReport={{
            phase, ok: false, startedAt: 0, startUrl: '', currentUrl: '',
            openTargetNeeded: phase === 'precheck',
            log: ['等待人工'],
            steps: [{ index: 0, type: 'click', label: '点击元素', status: 'manual', detail: '请手动提交', at: 0 }]
          }}
        />
      </I18nProvider>
    ))
    const button = findButton(label)!
    expect(button.closest('[role="toolbar"]')).toBeTruthy()
    expect(container.querySelector('.rec-trial')).toBeNull()
    expect(container.textContent).not.toContain('等待人工')
    fireEvent.click(button)
    if (phase === 'paused') {
      expect(onTrialContinue).toHaveBeenCalledOnce()
      expect(onTrialRun).not.toHaveBeenCalled()
    } else {
      expect(onTrialRun).toHaveBeenCalledExactlyOnceWith({ openTarget: true })
      expect(onTrialContinue).not.toHaveBeenCalled()
    }
  })

  it('groups action type and error handling in one form row', () => {
    renderEditor([baseStep])

    const row = container.querySelector('.rec-form__row')
    if (!row) throw new Error('未渲染动作类型与容错策略同行布局')
    expect(row.querySelectorAll('.rec-field')).toHaveLength(2)
    expect(row.querySelector('.rec-field__select')?.textContent).toContain('点击元素')
    expect(row.querySelector('[role="radiogroup"]')).not.toBeNull()

    const continueButton = findButton('失败也继续')
    if (!continueButton) throw new Error('未找到失败也继续按钮')
    act(() => continueButton.click())
    expect(latestSteps[0]?.policy).toBe('continue')
    expect(continueButton.getAttribute('aria-checked')).toBe('true')
  })
})
