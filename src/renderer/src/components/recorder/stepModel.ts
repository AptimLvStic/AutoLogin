import type {
  AccountWithSite,
  RecipeStep,
  SelectorSpec,
  SelectorTestField
} from '@shared/types'

export type ManualStepAction =
  | 'fillUsername'
  | 'fillPassword'
  | 'click'
  | 'press'
  | 'focusChallenge'
  | 'paste'
  | 'acceptCertWarning'

export const MANUAL_STEP_ACTIONS: ManualStepAction[] = [
  'fillUsername',
  'fillPassword',
  'click',
  'press',
  'focusChallenge',
  'paste',
  'acceptCertWarning'
]

/** 备选选择器槽位：candidates[0] 是主选择器，1..3 是备选。 */
export const MANUAL_STEP_CANDIDATE_SLOTS = 4

export function initialManualSteps(account: AccountWithSite | undefined): RecipeStep[] {
  if (account?.manualSteps?.length) {
    return structuredClone(account.manualSteps)
  }
  if (!account?.manualSelectors) return []
  return manualSelectorsToSteps(account.manualSelectors)
}

export function manualSelectorsToSteps(
  selectors: AccountWithSite['manualSelectors']
): RecipeStep[] {
  if (!selectors) return []
  return (
    [
      ['fillUsername', selectors.username],
      ['fillPassword', selectors.password],
      ['click', selectors.submit]
    ] as const
  ).flatMap(([action, selector]) =>
    selector?.trim() ? [createManualStep(action, selector)] : []
  )
}

export function createManualStep(
  action: ManualStepAction,
  selector = '',
  key = 'Enter',
  pasteSource: 'username' | 'password' | 'literal' = 'username'
): RecipeStep {
  const base = {
    id: crypto.randomUUID(),
    selector: { candidates: [selector] }
  }
  if (action === 'acceptCertWarning') {
    return {
      id: crypto.randomUUID(),
      type: 'acceptCertWarning',
      optional: true
    }
  }
  if (action === 'paste') {
    return {
      ...base,
      type: 'paste',
      source: pasteSource
    }
  }
  if (action === 'click') {
    return { ...base, type: 'click', navigationExpected: true }
  }
  if (action === 'press') {
    return { ...base, type: 'press', key }
  }
  return { ...base, type: action }
}

export function manualStepSelectorSpec(step: RecipeStep): SelectorSpec {
  return 'selector' in step && step.selector ? step.selector : { candidates: [''] }
}

export function manualStepSelector(step: RecipeStep): string {
  return manualStepSelectorSpec(step).candidates[0] ?? ''
}

/** 取第 index 个候选（0 = 主选择器，1..3 = 备选），越界返回空串。 */
export function manualStepCandidate(step: RecipeStep, index: number): string {
  return manualStepSelectorSpec(step).candidates[index] ?? ''
}

export function updateManualStepSelector(
  step: RecipeStep,
  value: string
): RecipeStep {
  if (step.type === 'acceptCertWarning') return step
  return {
    ...step,
    selector: {
      ...manualStepSelectorSpec(step),
      candidates: [value]
    }
  } as RecipeStep
}

/** 只改主选择器或某一个备选槽位，其余候选原样保留（数据模型不变）。 */
export function updateManualStepCandidate(
  step: RecipeStep,
  index: number,
  value: string
): RecipeStep {
  if (step.type === 'acceptCertWarning') return step
  const spec = manualStepSelectorSpec(step)
  const candidates = Array.from(
    { length: MANUAL_STEP_CANDIDATE_SLOTS },
    (_, slot) => spec.candidates[slot] ?? ''
  )
  candidates[index] = value
  return {
    ...step,
    selector: {
      ...spec,
      candidates
    }
  } as RecipeStep
}

/** 移除一个备选槽位，并把后续备选前移，避免留下空洞。 */
export function removeManualStepCandidate(
  step: RecipeStep,
  index: number
): RecipeStep {
  if (
    step.type === 'acceptCertWarning' ||
    index <= 0 ||
    index >= MANUAL_STEP_CANDIDATE_SLOTS
  ) {
    return step
  }
  const spec = manualStepSelectorSpec(step)
  const candidates = Array.from(
    { length: MANUAL_STEP_CANDIDATE_SLOTS },
    (_, slot) => spec.candidates[slot] ?? ''
  )
  candidates.splice(index, 1)
  candidates.push('')
  while (
    candidates.length > 1 &&
    !(candidates[candidates.length - 1] ?? '').trim()
  ) {
    candidates.pop()
  }
  return {
    ...step,
    selector: {
      ...spec,
      candidates
    }
  } as RecipeStep
}

export function changeManualStepType(
  step: RecipeStep,
  action: ManualStepAction
): RecipeStep {
  const selector = manualStepSelectorSpec(step)
  if (action === 'acceptCertWarning') {
    return {
      id: step.id,
      type: 'acceptCertWarning',
      optional: true
    }
  }
  if (action === 'paste') {
    return {
      id: step.id,
      type: 'paste',
      selector,
      source: step.type === 'paste' ? step.source : 'username'
    }
  }
  if (action === 'click') {
    return {
      id: step.id,
      type: 'click',
      selector,
      navigationExpected: true
    }
  }
  if (action === 'press') {
    return {
      id: step.id,
      type: 'press',
      selector,
      key: step.type === 'press' ? step.key : 'Enter'
    }
  }
  return { id: step.id, type: action, selector }
}

export function nextManualStepType(steps: RecipeStep[]): ManualStepAction {
  if (!steps.some((step) => step.type === 'fillUsername')) return 'fillUsername'
  if (!steps.some((step) => step.type === 'fillPassword')) return 'fillPassword'
  if (!steps.some((step) => step.type === 'click')) return 'click'
  return 'focusChallenge'
}

export function manualStepsAreComplete(steps: RecipeStep[]): boolean {
  return (
    steps.length > 0 &&
    steps.every(
      (step) =>
        step.type === 'acceptCertWarning' ||
        Boolean(manualStepSelector(step).trim())
    ) &&
    steps.some((step) => step.type === 'fillUsername') &&
    steps.some((step) => step.type === 'fillPassword')
  )
}

export function normalizeManualSteps(steps: RecipeStep[]): RecipeStep[] {
  return steps.map((step) => {
    if (step.type === 'acceptCertWarning') return { ...step }
    const selector = manualStepSelectorSpec(step)
    return {
      ...step,
      selector: {
        ...selector,
        candidates: selector.candidates.map((candidate) => candidate.trim()).filter(Boolean)
      }
    } as RecipeStep
  })
}

export function normalizeRecipeStepsForSave(steps: RecipeStep[]): RecipeStep[] {
  return steps.map((step) => {
    if (step.type === 'acceptCertWarning') return step
    const selector = manualStepSelectorSpec(step)
    const primary = selector.candidates[0]?.trim() ?? ''
    if (step.type === 'focusChallenge' && !primary) {
      const { selector: _selector, ...withoutSelector } = step
      return withoutSelector
    }
    const backups = selector.candidates
      .slice(1, MANUAL_STEP_CANDIDATE_SLOTS)
      .map((candidate) => candidate.trim())
      .filter(Boolean)
    return {
      ...step,
      ...(step.type === 'press' ? { key: step.key.trim() } : {}),
      selector: {
        ...selector,
        candidates: primary ? [primary, ...backups] : []
      }
    } as RecipeStep
  })
}

export function recipeStepsCanBeSaved(steps: RecipeStep[]): boolean {
  return steps.every((step) => {
    if (step.type === 'acceptCertWarning') return true
    if (step.type === 'focusChallenge' && !('selector' in step)) return true
    const selector = manualStepSelector(step).trim()
    if (!selector) return false
    return step.type !== 'press' || Boolean(step.key.trim())
  })
}

/** 试跑容错策略：未设置时按「必须成功」处理。 */
export function manualStepPolicy(step: RecipeStep): 'must' | 'continue' {
  return step.policy === 'continue' ? 'continue' : 'must'
}

export function setManualStepPolicy(
  step: RecipeStep,
  policy: 'must' | 'continue'
): RecipeStep {
  return { ...step, policy } as RecipeStep
}

/** 被智能合并折叠掉的原始步骤；没有合并记录时为空数组。 */
export function mergedSourceSteps(step: RecipeStep): RecipeStep[] {
  return step.mergedFrom ?? []
}

/** 当前列表里有多少个步骤带合并记录。 */
export function mergedStepCount(steps: RecipeStep[]): number {
  return steps.filter((step) => mergedSourceSteps(step).length > 0).length
}

/** 合并前的原始步数：当前步数 + 被折叠掉的步骤数。 */
export function originalStepCount(steps: RecipeStep[]): number {
  return (
    steps.length +
    steps.reduce((count, step) => count + mergedSourceSteps(step).length, 0)
  )
}

/** 撤销智能合并：每个带合并记录的步骤还原成被折叠的原始步骤。 */
export function undoMergedSteps(steps: RecipeStep[]): RecipeStep[] {
  return steps.flatMap((step) => {
    const sources = mergedSourceSteps(step)
    return sources.length > 0 ? sources : [step]
  })
}

export function selectorTestFieldForAction(
  action: RecipeStep['type']
): SelectorTestField {
  if (action === 'fillUsername') return 'username'
  if (action === 'fillPassword') return 'password'
  if (action === 'paste') return 'username'
  return 'submit'
}

export function selectorPlaceholderForAction(
  action: RecipeStep['type']
): string {
  if (action === 'fillUsername') return 'input[name="username"], #username'
  if (action === 'fillPassword') return 'input[type="password"], #password'
  if (action === 'focusChallenge') return 'input[name="otp"], #verification-code'
  if (action === 'paste') return 'input[name="password"], #password'
  return 'button[type="submit"], #login'
}

export function manualStepActionLabel(
  action: ManualStepAction,
  tr: (zhCN: string, en: string, zhTW: string) => string
): string {
  switch (action) {
    case 'fillUsername':
      return tr('输入用户名', 'Fill username', '輸入使用者名稱')
    case 'fillPassword':
      return tr('输入密码', 'Fill password', '輸入密碼')
    case 'click':
      return tr('点击元素', 'Click element', '點擊元素')
    case 'press':
      return tr('按下按键', 'Press key', '按下按鍵')
    case 'focusChallenge':
      return tr('聚焦验证码', 'Focus challenge', '聚焦驗證碼')
    case 'paste':
      return tr('粘贴凭据', 'Paste credential', '貼上憑證')
    case 'acceptCertWarning':
      return tr('跳过证书拦截', 'Accept certificate warning', '略過憑證攔截')
  }
}
