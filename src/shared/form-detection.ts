import type { RecipeStep, SelectorSpec } from './types'

export type DetectionConfidence = 'high' | 'medium' | 'low'

export interface Detection {
  username?: HTMLInputElement
  password?: HTMLInputElement
  challenge?: HTMLInputElement
  submit?: HTMLElement
  form?: HTMLFormElement
  confidence: DetectionConfidence
}

export interface FillResult {
  formFound: boolean
  usernameFilled: boolean
  passwordFilled: boolean
  challengeDetected: boolean
  submitted: boolean
  blockedSubmit?: boolean
  confidence: DetectionConfidence
}

export interface StepResult {
  stepId: string
  found: boolean
  challengeDetected: boolean
  clicked: boolean
  manualRequired?: boolean
}

interface FillOptions {
  username: string
  password: string
  autoSubmit: boolean
  /** 提交前先自动勾选用户协议/隐私协议。 */
  acceptAgreements?: boolean
}

export interface AgreementResult {
  /** 本次实际勾选成功的复选框数量。 */
  checked: number
  /** 已勾选的复选框文案，用于日志排查。 */
  labels: string[]
}

const AGREEMENT_TEXT_PATTERN =
  /(同意|协议|協議|隐私|隱私|条款|條款|使用条款|使用條款|已阅读|已閱讀|已詳閱|接受|agree|agreement|terms|privacy|policy|consent|eula)/i

const AGREEMENT_EXCLUDE_PATTERN =
  /(记住|記住|保持登录|保持登入|自动登录|自動登入|下次自动|remember|keep\s+me|stay\s+signed|营销|營銷|推广|推廣|订阅|訂閱|优惠|優惠|newsletter|marketing|promotion|cookie)/i

interface FillHooks {
  recording: boolean
  onRecordStep: (step: RecipeStep) => void
  onChallengeDetected: () => void
}

const DEFERRED_ACTION_DELAY_MS = 50

export async function fillGeneric(
  options: FillOptions,
  hooks: FillHooks
): Promise<FillResult> {
  const detection = await waitForLoginForm()
  const formFound = Boolean(
    detection.username ||
      detection.password ||
      detection.challenge ||
      detection.form ||
      detection.submit
  )
  let usernameFilled = false
  let passwordFilled = false

  if (detection.username && options.username.trim()) {
    fillInput(detection.username, options.username)
    usernameFilled = detection.username.value === options.username
    if (hooks.recording) {
      hooks.onRecordStep(inputStep('fillUsername', detection.username))
    }
  }
  if (detection.password && options.password) {
    fillInput(detection.password, options.password)
    passwordFilled = detection.password.value === options.password
    if (hooks.recording) {
      hooks.onRecordStep(inputStep('fillPassword', detection.password))
    }
  }

  const challenge = detection.challenge ?? findChallengeField()
  if (challenge) {
    focusChallenge(challenge)
    if (hooks.recording) {
      hooks.onRecordStep(inputStep('focusChallenge', challenge))
    }
    hooks.onChallengeDetected()
    return {
      formFound,
      usernameFilled,
      passwordFilled,
      challengeDetected: true,
      submitted: false,
      confidence: detection.confidence
    }
  }

  const shouldSubmit = shouldAutoSubmit({
    autoSubmit: options.autoSubmit,
    confidence: detection.confidence,
    submitDetected: Boolean(detection.submit),
    credentialsFilled: usernameFilled && passwordFilled
  })

  let submitted = false
  if (shouldSubmit && detection.submit) {
    await delay(260)
    const latest = inspectPage()
    const lateChallenge = latest.challenge ?? findChallengeField()
    if (lateChallenge) {
      focusChallenge(lateChallenge)
      if (hooks.recording) {
        hooks.onRecordStep(inputStep('focusChallenge', lateChallenge))
      }
      hooks.onChallengeDetected()
      return {
        formFound: true,
        usernameFilled,
        passwordFilled,
        challengeDetected: true,
        submitted: false,
        confidence: latest.confidence
      }
    }
    let submitTarget = latest.submit
    if (options.acceptAgreements) {
      const agreement = acceptAgreementCheckboxes()
      if (agreement.checked > 0) {
        await delay(120)
        submitTarget = inspectPage().submit
        if (submitTarget) await waitForEnabledControl(submitTarget)
      }
    }
    const ready = inspectPage()
    if (ready.challenge) {
      focusChallenge(ready.challenge)
      if (hooks.recording) {
        hooks.onRecordStep(inputStep('focusChallenge', ready.challenge))
      }
      hooks.onChallengeDetected()
      return { formFound, usernameFilled, passwordFilled, challengeDetected: true, submitted: false, confidence: ready.confidence }
    }
    if (
      ready.submit &&
      ready.username?.value === options.username &&
      ready.password?.value === options.password &&
      canSubmitLoginForm(ready.submit, ready.form)
    ) {
      clickElement(ready.submit)
      submitted = true
    }
  }

  return {
    formFound,
    usernameFilled,
    passwordFilled,
    challengeDetected: false,
    submitted,
    blockedSubmit: shouldSubmit && !submitted,
    confidence: detection.confidence
  }
}

export function canSubmitLoginForm(target: HTMLElement, form?: HTMLFormElement | null): boolean {
  return target.isConnected &&
    !target.matches(':disabled, [aria-disabled="true"]') &&
    Array.from(form?.elements ?? []).every((control) =>
      !('validity' in control && 'willValidate' in control && control.willValidate) ||
      (control as HTMLInputElement).validity.valid
    )
}

export function shouldAutoSubmit(input: {
  autoSubmit: boolean
  confidence: DetectionConfidence
  submitDetected: boolean
  credentialsFilled: boolean
}): boolean {
  return (
    input.autoSubmit &&
    input.confidence === 'high' &&
    input.submitDetected &&
    input.credentialsFilled
  )
}

export function executeStep(
  step: RecipeStep,
  username: string,
  password: string,
  options: { acceptAgreements?: boolean } = {}
): StepResult {
  if (step.type === 'acceptCertWarning') {
    return { stepId: step.id, found: false, challengeDetected: false, clicked: false }
  }

  if (step.type === 'focusChallenge') {
    const challenge = step.selector ? findBySelector(step.selector) : findChallengeField()
    if (challenge instanceof HTMLInputElement) {
      focusChallenge(challenge)
      return {
        stepId: step.id,
        found: true,
        challengeDetected: true,
        clicked: false
      }
    }
    return { stepId: step.id, found: false, challengeDetected: false, clicked: false }
  }

  const element = findBySelector(step.selector)
  if (!element) {
    return { stepId: step.id, found: false, challengeDetected: false, clicked: false }
  }

  if (step.type === 'fillUsername' && element instanceof HTMLInputElement) {
    if (!username.trim()) return { stepId: step.id, found: true, challengeDetected: false, clicked: false, manualRequired: true }
    fillInput(element, username)
    return { stepId: step.id, found: true, challengeDetected: false, clicked: false }
  }

  if (step.type === 'fillPassword' && element instanceof HTMLInputElement) {
    if (!password) return { stepId: step.id, found: true, challengeDetected: false, clicked: false, manualRequired: true }
    fillInput(element, password)
    return { stepId: step.id, found: true, challengeDetected: false, clicked: false }
  }

  if (
    step.type === 'paste' &&
    (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement)
  ) {
    if (step.source === 'literal') {
      return {
        stepId: step.id,
        found: true,
        challengeDetected: false,
        clicked: false,
        manualRequired: true
      }
    }
    fillTextControl(element, step.source === 'password' ? password : username)
    return { stepId: step.id, found: true, challengeDetected: false, clicked: false }
  }

  const challenge = findChallengeField()
  if (challenge && challengeSharesForm(element, challenge)) {
    focusChallenge(challenge)
    return {
      stepId: step.id,
      found: true,
      challengeDetected: true,
      clicked: false
    }
  }

  if (step.type === 'click') {
    if (options.acceptAgreements && scoreSubmit(element) >= 4) {
      acceptAgreementCheckboxes()
    }
    if (scoreSubmit(element) >= 4 && !canSubmitLoginForm(element, element.closest('form'))) {
      return { stepId: step.id, found: true, challengeDetected: false, clicked: false, manualRequired: true }
    }
    clickElement(element)
    return { stepId: step.id, found: true, challengeDetected: false, clicked: true }
  }

  if (step.type === 'press') {
    if (
      options.acceptAgreements &&
      element instanceof HTMLInputElement &&
      element.type === 'password'
    ) {
      acceptAgreementCheckboxes()
    }
    if (step.key === 'Enter' && !canSubmitLoginForm(element, element.closest('form'))) {
      return { stepId: step.id, found: true, challengeDetected: false, clicked: false, manualRequired: true }
    }
    window.setTimeout(() => pressElement(element, step.key), DEFERRED_ACTION_DELAY_MS)
    return { stepId: step.id, found: true, challengeDetected: false, clicked: true }
  }

  return { stepId: step.id, found: false, challengeDetected: false, clicked: false }
}

async function waitForLoginForm(): Promise<Detection> {
  let detection = inspectPage()
  for (let attempt = 0; attempt < 10; attempt += 1) {
    if (detection.username && detection.password) {
      return detection
    }
    await delay(180)
    detection = inspectPage()
  }
  return detection
}

export function inspectPage(): Detection {
  const usernameCandidates = Array.from(document.querySelectorAll('input'))
    .filter(isVisible)
    .filter(isUsernameCandidate)
    .map((element) => ({
      element: element as HTMLInputElement,
      score: scoreUsername(element as HTMLInputElement)
    }))
    .sort((a, b) => b.score - a.score)

  const passwordCandidates = Array.from(document.querySelectorAll('input[type="password"]'))
    .filter(isVisible)
    .filter((element) => !element.matches(':disabled, [readonly]'))
    .filter((element) => element.getAttribute('autocomplete') !== 'new-password')
    .map((element) => ({
      element: element as HTMLInputElement,
      score: scorePassword(element as HTMLInputElement)
    }))
    .sort((a, b) => b.score - a.score)

  const challenge = findChallengeField()
  const password = passwordCandidates[0]?.element
  const passwordForm = password?.form ?? null
  const username = usernameCandidates.find(({ element }) =>
    element !== challenge &&
    (password ? element.form === passwordForm : element.autocomplete === 'username')
  )?.element
  const form = passwordForm ?? username?.form ?? null
  const submit = password || username || challenge ? findSubmitElement(form) : undefined
  const confidence: DetectionConfidence =
    password && username && submit ? 'high' : password && username ? 'medium' : 'low'

  return { username, password, challenge, submit, form: form ?? undefined, confidence }
}

function isUsernameCandidate(element: Element): boolean {
  if (!(element instanceof HTMLInputElement) || element.type === 'password') {
    return false
  }
  if (element.matches(':disabled, [readonly]')) return false
  const blockedTypes = new Set([
    'hidden',
    'submit',
    'button',
    'checkbox',
    'radio',
    'file',
    'image',
    'reset',
    'search'
  ])
  if (blockedTypes.has(element.type)) {
    return false
  }
  return scoreUsername(element) >= 2
}

export function scoreUsername(input: HTMLInputElement): number {
  const autocomplete = (input.autocomplete || '').toLowerCase()
  const metadata = fieldMetadata(input)
  let score = 0
  if (autocomplete === 'username') score += 5
  if (input.type === 'email' || autocomplete === 'email') score += 4
  if (/(user|email|login|account|phone|mobile)/i.test(metadata)) score += 3
  if (/(用户名|邮箱|账号|手机号|手机|登录名)/i.test(metadata)) score += 3
  if (input.form?.querySelector('input[type="password"]')) score += 2
  if (input.value) score += 1
  return score
}

function scorePassword(input: HTMLInputElement): number {
  const autocomplete = (input.autocomplete || '').toLowerCase()
  const metadata = fieldMetadata(input)
  let score = 5
  if (autocomplete === 'current-password') score += 4
  if (/(password|passwd|pwd)/i.test(metadata)) score += 2
  if (/(密码|口令)/i.test(metadata)) score += 2
  if (input.form?.querySelector('input:not([type="password"])')) score += 1
  return score
}

export function findChallengeField(): HTMLInputElement | undefined {
  const inputs = Array.from(document.querySelectorAll('input')).filter(
    (element): element is HTMLInputElement =>
      element instanceof HTMLInputElement &&
      isVisible(element) &&
      !['password', 'hidden', 'submit', 'button', 'checkbox', 'radio'].includes(element.type)
  )
  const scored = inputs
    .map((input) => ({ input, score: scoreChallenge(input) }))
    .filter((entry) => entry.score >= 3)
    .sort((a, b) => b.score - a.score)
  if (scored[0]) {
    return scored[0].input
  }

  const challengeVisual = Array.from(
    document.querySelectorAll('img, canvas, iframe, [class*="captcha" i], [id*="captcha" i]')
  ).some((element) => {
    const metadata = `${element.getAttribute('src') ?? ''} ${element.getAttribute('alt') ?? ''} ${element.getAttribute('class') ?? ''} ${element.getAttribute('id') ?? ''}`
    return /(captcha|验证码|verify|verification)/i.test(metadata) && isVisible(element)
  })
  if (!challengeVisual) {
    return undefined
  }
  return inputs.find((input) => scoreChallenge(input) >= 1)
}

export function scoreChallenge(input: HTMLInputElement): number {
  const metadata = fieldMetadata(input)
  const autocomplete = (input.autocomplete || '').toLowerCase()
  let score = 0
  if (autocomplete === 'one-time-code') score += 6
  if (
    /(captcha|otp|verification|verify|one[-_ ]?time[-_ ]?code|security[-_ ]?code|sms[-_ ]?code|auth(?:entication)?[-_ ]?code)/i.test(
      metadata
    )
  ) {
    score += 4
  } else if (/\bcode\b/i.test(metadata)) {
    score += 1
  }
  if (/(验证码|校验码|动态码|短信码|安全码|图形码)/i.test(metadata)) score += 4
  if (input.maxLength > 0 && input.maxLength <= 8) score += 1
  return score
}

function challengeSharesForm(element: HTMLElement, challenge: HTMLElement): boolean {
  const targetForm = element.closest('form')
  const challengeForm = challenge.closest('form')
  if (targetForm || challengeForm) {
    return Boolean(targetForm && challengeForm && targetForm === challengeForm)
  }
  const targetDialog = element.closest('[role="dialog"]')
  return Boolean(targetDialog && targetDialog === challenge.closest('[role="dialog"]'))
}

export function findSubmitElement(form: HTMLFormElement | null): HTMLElement | undefined {
  const scope: ParentNode = form ?? document
  const candidates = Array.from(
    scope.querySelectorAll(
      'button, input[type="submit"], [role="button"], a[role="button"], button[type="button"]'
    )
  ).filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement && isVisible(element)
  )
  const scored = candidates
    .map((element) => ({ element, score: scoreSubmit(element) }))
    .filter((entry) => entry.score >= 2)
    .sort((a, b) => b.score - a.score)
  return scored[0]?.element
}

export function scoreSubmit(element: HTMLElement): number {
  const text = `${element.textContent ?? ''} ${element.getAttribute('aria-label') ?? ''} ${element.getAttribute('value') ?? ''}`.trim()
  let score = 0
  if (element instanceof HTMLButtonElement && element.type === 'submit') score += 4
  if (element instanceof HTMLInputElement && element.type === 'submit') score += 4
  if (/(登录|登入|登陆|提交|继续|下一步|sign\s*in|log\s*in|login|continue|next|submit)/i.test(text)) {
    score += 5
  }
  if (element.getAttribute('form') === 'login') score += 1
  return score
}

/**
 * 扫描页面上与「用户协议 / 隐私协议」相关的复选框，把没勾的勾上。
 * 登录提交前调用：站点把协议勾选作为提交前置条件时，不勾就无法登录。
 */
export function acceptAgreementCheckboxes(): AgreementResult {
  if (typeof document === 'undefined') {
    return { checked: 0, labels: [] }
  }
  const candidates = Array.from(
    document.querySelectorAll<HTMLElement>('input[type="checkbox"], [role="checkbox"]')
  )
  const labels: string[] = []
  for (const element of candidates) {
    if (isCheckboxChecked(element) || !isCheckboxAvailable(element)) {
      continue
    }
    const text = checkboxLabelText(element)
    if (!isAgreementText(text)) {
      continue
    }
    tickCheckbox(element)
    if (isCheckboxChecked(element)) {
      labels.push(text.slice(0, 120))
    }
  }
  return { checked: labels.length, labels }
}

function isAgreementText(text: string): boolean {
  if (!text) {
    return false
  }
  return AGREEMENT_TEXT_PATTERN.test(text) && !AGREEMENT_EXCLUDE_PATTERN.test(text)
}

/** 复选框自身或它的文字 label 至少有一个可见，才认为用户能勾选。 */
function isCheckboxAvailable(element: HTMLElement): boolean {
  if (element.getAttribute('aria-disabled') === 'true') {
    return false
  }
  if (element instanceof HTMLInputElement && element.disabled) {
    return false
  }
  if (isVisible(element)) {
    return true
  }
  if (element instanceof HTMLInputElement) {
    const label = element.labels?.[0] ?? element.closest('label')
    return Boolean(label && isVisible(label))
  }
  return false
}

function isCheckboxChecked(element: HTMLElement): boolean {
  if (element instanceof HTMLInputElement) {
    return element.checked || element.getAttribute('aria-checked') === 'true'
  }
  return (
    element.getAttribute('aria-checked') === 'true' ||
    element.getAttribute('data-state') === 'checked'
  )
}

/** 复选框关联的文字：label、aria 属性，以及最近的几层祖先节点。 */
function checkboxLabelText(element: HTMLElement): string {
  const parts: string[] = []
  const ariaLabel = element.getAttribute('aria-label')
  if (ariaLabel) {
    parts.push(ariaLabel)
  }
  const labelledBy = element.getAttribute('aria-labelledby')
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      const node = document.getElementById(id)
      if (node?.textContent) {
        parts.push(node.textContent)
      }
    }
  }
  if (element instanceof HTMLInputElement) {
    parts.push(element.getAttribute('title') ?? '')
    for (const label of Array.from(element.labels ?? [])) {
      parts.push(label.textContent ?? '')
    }
  } else {
    parts.push(element.getAttribute('title') ?? '')
    parts.push(element.textContent ?? '')
  }
  const closestLabel = element.closest('label')
  if (closestLabel?.textContent) {
    parts.push(closestLabel.textContent)
  }
  const next = element.nextElementSibling?.textContent
  if (next) {
    parts.push(next)
  }
  const previous = element.previousElementSibling?.textContent
  if (previous) {
    parts.push(previous)
  }
  // 只有「这块文字只属于这一个复选框」时才算它的标签；一旦祖先容器里还有别的复选框，
  // 继续往上取文字会把整张表单的「同意协议」误当成「记住我」的文案。
  let ancestor = element.parentElement
  for (let depth = 0; ancestor && depth < 3; depth += 1) {
    const checkboxCount = ancestor.querySelectorAll(
      'input[type="checkbox"], [role="checkbox"]'
    ).length
    if (checkboxCount > 1) {
      break
    }
    const text = (ancestor.textContent ?? '').trim()
    if (text) {
      parts.push(text.slice(0, 240))
    }
    ancestor = ancestor.parentElement
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim()
}

function tickCheckbox(element: HTMLElement): void {
  try {
    element.scrollIntoView?.({ block: 'center' })
  } catch {
    // Scrolling is a nicety; some test DOMs do not implement it.
  }
  element.click()
  if (isCheckboxChecked(element)) {
    return
  }
  dispatchMouseFallback(element)
  if (isCheckboxChecked(element)) {
    return
  }
  if (element instanceof HTMLInputElement) {
    element.checked = true
    element.dispatchEvent(new Event('input', { bubbles: true }))
    element.dispatchEvent(new Event('change', { bubbles: true }))
  }
}

function dispatchMouseFallback(element: HTMLElement): void {
  const pointer = (type: string): void => {
    if (typeof PointerEvent !== 'function') {
      return
    }
    element.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerType: 'mouse',
        isPrimary: true
      })
    )
  }
  pointer('pointerdown')
  element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  pointer('pointerup')
  element.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }))
  element.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

/** 勾上协议后，等站点把提交按钮从 disabled 放开。 */
async function waitForEnabledControl(element: HTMLElement, timeoutMs = 900): Promise<void> {
  const disabled = (): boolean =>
    (element instanceof HTMLButtonElement || element instanceof HTMLInputElement) &&
    element.disabled
  const startedAt = Date.now()
  while (disabled() && Date.now() - startedAt < timeoutMs) {
    await delay(80)
  }
}

function fieldMetadata(input: HTMLInputElement): string {
  const labels = Array.from(input.labels ?? [])
    .map((label) => label.textContent ?? '')
    .join(' ')
  return [
    input.name,
    input.id,
    input.placeholder,
    input.getAttribute('aria-label') ?? '',
    input.getAttribute('data-testid') ?? '',
    labels
  ].join(' ')
}

export function fillInput(input: HTMLInputElement, value: string): void {
  fillTextControl(input, value)
}

function fillTextControl(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string
): void {
  input.focus()
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  if (setter) {
    setter.call(input, value)
  } else {
    input.value = value
  }
  input.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: value }))
  input.dispatchEvent(new Event('change', { bubbles: true }))
  input.blur()
}

export function focusChallenge(challenge?: HTMLInputElement): void {
  if (!challenge) {
    return
  }
  challenge.focus()
  challenge.scrollIntoView({ block: 'center', behavior: 'smooth' })
  challenge.select()
}

export function selectorFor(element: Element): SelectorSpec {
  const candidates: string[] = []
  const push = (selector: string | undefined): void => {
    if (selector && !candidates.includes(selector)) {
      candidates.push(selector)
    }
  }

  const dataTestId = element.getAttribute('data-testid')
  if (dataTestId) {
    push(`[data-testid="${cssEscape(dataTestId)}"]`)
  }

  const id = element.id
  if (id && document.querySelectorAll(`#${cssEscape(id)}`).length === 1) {
    push(`#${cssEscape(id)}`)
  }

  const name = element.getAttribute('name')
  if (name) {
    push(`${element.tagName.toLowerCase()}[name="${cssEscape(name)}"]`)
  }

  const autocomplete = element.getAttribute('autocomplete')
  if (autocomplete) {
    push(`${element.tagName.toLowerCase()}[autocomplete="${cssEscape(autocomplete)}"]`)
  }

  const ariaLabel = element.getAttribute('aria-label')
  if (ariaLabel) {
    push(`${element.tagName.toLowerCase()}[aria-label="${cssEscape(ariaLabel)}"]`)
  }

  push(cssPath(element))

  const text = element.textContent?.trim().replace(/\s+/g, ' ').slice(0, 80)
  return {
    candidates: candidates.slice(0, 8),
    text: text || undefined
  }
}

function inputStep(
  type: 'fillUsername' | 'fillPassword' | 'focusChallenge',
  input: HTMLInputElement
): RecipeStep {
  return {
    id: crypto.randomUUID(),
    type,
    selector: selectorFor(input)
  }
}

function clickElement(element: HTMLElement): void {
  element.focus()
  window.setTimeout(() => element.click(), DEFERRED_ACTION_DELAY_MS)
}

function pressElement(element: HTMLElement, key: string): void {
  element.focus()
  element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  element.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }))
  if (key === 'Enter') {
    const form = element.closest('form')
    if (form && typeof form.requestSubmit === 'function') {
      form.requestSubmit()
    }
  }
}

function findBySelector(selector: SelectorSpec): HTMLElement | null {
  for (const candidate of selector.candidates) {
    try {
      const element = document.querySelector(candidate)
      if (element instanceof HTMLElement && isVisible(element)) {
        return element
      }
    } catch {
      // Ignore a stale or unsupported selector and try the next fallback.
    }
  }

  if (selector.text) {
    const normalized = selector.text.toLowerCase()
    const candidates = Array.from(
      document.querySelectorAll('button, input[type="submit"], [role="button"]')
    )
    return (
      (candidates.find((element) => {
        const text = `${element.textContent ?? ''} ${element.getAttribute('value') ?? ''}`
          .trim()
          .replace(/\s+/g, ' ')
          .toLowerCase()
        return text === normalized || text.includes(normalized)
      }) as HTMLElement | undefined) ?? null
    )
  }
  return null
}

function cssPath(element: Element): string {
  const parts: string[] = []
  let current: Element | null = element
  while (current && current !== document.body && parts.length < 5) {
    let part = current.tagName.toLowerCase()
    if (current.id) {
      part = `#${cssEscape(current.id)}`
      parts.unshift(part)
      break
    }
    const parent = current.parentElement
    if (parent) {
      const siblings = Array.from(parent.children).filter(
        (child) => child.tagName === current?.tagName
      )
      if (siblings.length > 1) {
        part += `:nth-of-type(${siblings.indexOf(current) + 1})`
      }
    }
    parts.unshift(part)
    current = current.parentElement
  }
  return parts.join(' > ')
}

function isVisible(element: Element): boolean {
  if (!(element instanceof HTMLElement)) {
    return false
  }
  const style = window.getComputedStyle(element)
  return (
    style.display !== 'none' &&
    style.visibility !== 'hidden' &&
    style.opacity !== '0' &&
    element.getClientRects().length > 0
  )
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value)
  }
  return value.replace(/(["\\])/g, '\\$1')
}

export function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}
