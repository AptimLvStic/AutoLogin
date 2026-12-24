import type { RecipeStep } from '../shared/types'
import {
  acceptAgreementCheckboxes,
  canSubmitLoginForm,
  delay,
  executeStep,
  fillGeneric,
  fillInput,
  findChallengeField,
  focusChallenge,
  inspectPage,
  scoreChallenge,
  scoreUsername,
  selectorFor
} from '../shared/form-detection'

type AgentCommand =
  | {
      type: 'fill-generic'
      username: string
      password: string
      autoSubmit: boolean
      recording: boolean
      acceptAgreements?: boolean
    }
  | {
      type: 'fill-manual'
      username: string
      password: string
      autoSubmit: boolean
      acceptAgreements?: boolean
      selectors: {
        username?: string
        password?: string
        submit?: string
      }
    }
  | {
      type: 'test-selector'
      field: 'username' | 'password' | 'submit'
      selector: string
    }
  | { type: 'record-start' }
  | { type: 'record-stop' }
  | { type: 'record-pause' }
  | { type: 'record-resume' }
  | { type: 'record-clear-dedupe' }
  | {
      type: 'record-copy-source'
      source: 'username' | 'password'
      digest: string
      expiresAt: number
    }
  | { type: 'capture-login-form' }
  | { type: 'detect-challenge' }
  | { type: 'detect-login-form' }
  | { type: 'captcha-probe' }
  | { type: 'captcha-fill'; value: string; submit: boolean; acceptAgreements?: boolean }
  | { type: 'captcha-submit'; trusted?: boolean; acceptAgreements?: boolean }
  | { type: 'captcha-refresh' }
  | {
      type: 'run-step'
      step: RecipeStep
      username: string
      password: string
      acceptAgreements?: boolean
    }
  | { type: 'highlight'; step: RecipeStep }

interface AgentBridge {
  handleCommand: (command: AgentCommand) => Promise<unknown>
}

declare global {
  interface Window {
    __autologinSend?: (payload: string) => void
    __autologinAgent?: AgentBridge
  }
}

if (!window.__autologinAgent) {
  let recording = false
  let recordingPaused = false
  let recordingListenersAttached = false
  const recordedKeys = new Set<string>()
  let clipboardSource:
    | {
        source: 'username' | 'password'
        digest: string
        expiresAt: number
      }
    | null = null
  let pendingPointerTarget: Element | null = null
  let pendingPointerAt = 0
  let lastActivityReport = 0
  let pendingEnterTimer: number | null = null

  attachActivityListeners()

  window.__autologinAgent = {
    handleCommand
  }

  async function handleCommand(command: AgentCommand): Promise<unknown> {
    await waitForDom()
    if (!command || typeof command !== 'object') {
      return null
    }

    if (command.type === 'record-start') {
      recording = true
      recordingPaused = false
      recordedKeys.clear()
      attachRecordingListeners()
      void captureInitialForm()
      return { ok: true }
    }

    if (command.type === 'record-stop') {
      recording = false
      recordingPaused = false
      recordedKeys.clear()
      clipboardSource = null
      pendingPointerTarget = null
      if (pendingEnterTimer !== null) {
        window.clearTimeout(pendingEnterTimer)
        pendingEnterTimer = null
      }
      return { ok: true }
    }

    if (command.type === 'record-pause') {
      recordingPaused = true
      return { ok: true }
    }

    if (command.type === 'record-resume') {
      recordingPaused = false
      attachRecordingListeners()
      return { ok: true }
    }

    if (command.type === 'record-clear-dedupe') {
      recordedKeys.clear()
      return { ok: true }
    }

    if (command.type === 'record-copy-source') {
      clipboardSource = {
        source: command.source,
        digest: command.digest,
        expiresAt: command.expiresAt
      }
      return { ok: true }
    }

    if (command.type === 'capture-login-form') {
      return captureCurrentFormSteps()
    }

    if (command.type === 'detect-login-form') {
      const { username, password } = inspectPage()
      return { detected: Boolean(password || username?.autocomplete === 'username') }
    }

    if (command.type === 'detect-challenge') {
      const challenge = findChallengeField()
      if (challenge) {
        focusChallenge(challenge)
      }
      return { detected: Boolean(challenge) }
    }

    if (command.type === 'captcha-probe') {
      const challenge = findChallengeField()
      if (!challenge) {
        return { detected: false }
      }
      const image = findChallengeImage(challenge)
      return {
        detected: true,
        input: pageRect(challenge),
        image: image ? pageRect(image) : null,
        imageKey: image ? challengeImageKey(image) : '',
        imageDataUrl: image ? challengeImageDataUrl(image) : '',
        submit: Boolean(findSubmitElementForInput(challenge)),
        value: challenge.value ?? ''
      }
    }

    if (command.type === 'captcha-fill') {
      const challenge = findChallengeField()
      if (!challenge) {
        return { filled: false, submitted: false }
      }
      fillInput(challenge, command.value)
      if (!command.submit) {
        return { filled: true, submitted: false }
      }
      if (command.acceptAgreements) {
        acceptAgreementCheckboxes()
      }
      await delay(90)
      const submit = findSubmitElementForInput(challenge)
      if (submit) {
        submit.click()
        return { filled: true, submitted: true }
      }
      const form = challenge.closest('form')
      if (form) {
        if (typeof form.requestSubmit === 'function') {
          form.requestSubmit()
        } else {
          form.submit()
        }
        return { filled: true, submitted: true }
      }
      challenge.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
      )
      challenge.dispatchEvent(
        new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true })
      )
      return { filled: true, submitted: false }
    }

    if (command.type === 'captcha-submit') {
      const challenge = findChallengeField()
      if (!challenge) {
        return { filled: false, submitted: false, reason: 'no-challenge' }
      }
      if (command.acceptAgreements) {
        acceptAgreementCheckboxes()
      }
      await delay(command.trusted ? 60 : 120)
      const submit = findSubmitElementForInput(challenge)
      if (submit) {
        submit.scrollIntoView({ block: 'center', inline: 'center' })
        await delay(40)
        const rect = viewportRect(submit)
        if (command.trusted) {
          // 交给主进程用 CDP 发真实鼠标事件：isTrusted 为真，且不依赖元素是否监听 click。
          return { filled: true, submitted: false, reason: 'click-target', rect }
        }
        submit.click()
        return { filled: true, submitted: true, reason: 'click', rect }
      }
      const challengeRect = viewportRect(challenge)
      if (command.trusted) {
        // 没有可点的按钮：点中验证码输入框后发真实 Enter，交给页面的表单隐式提交。
        return {
          filled: true,
          submitted: false,
          reason: challenge.closest('form') ? 'form-enter' : 'enter',
          rect: challengeRect,
          pressEnterAfter: true
        }
      }
      const form = challenge.closest('form')
      if (form) {
        if (typeof form.requestSubmit === 'function') {
          form.requestSubmit()
        } else {
          form.submit()
        }
        return { filled: true, submitted: true, reason: 'form' }
      }
      challenge.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true })
      )
      challenge.dispatchEvent(
        new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', bubbles: true })
      )
      return { filled: true, submitted: false, reason: 'enter' }
    }

    if (command.type === 'captcha-refresh') {
      const control = findChallengeRefreshControl()
      if (control) {
        control.click()
        return { refreshed: true }
      }
      const challenge = findChallengeField()
      const image = challenge ? findChallengeImage(challenge) : null
      if (image && !(image as Element).closest('a[href]')) {
        ;(image as Element).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
        return { refreshed: true }
      }
      return { refreshed: false }
    }

    if (command.type === 'fill-generic') {
      recording = command.recording
      if (recording) {
        attachRecordingListeners()
      }
      return fillGeneric(
        {
          username: command.username,
          password: command.password,
          autoSubmit: command.autoSubmit,
          acceptAgreements: command.acceptAgreements
        },
        {
          recording,
          onRecordStep: recordStep,
          onChallengeDetected: () => sendEvent({ type: 'challenge-detected' })
        }
      )
    }

    if (command.type === 'fill-manual') {
      const usernameInput = findInputBySelector(command.selectors.username, 'username')
      const passwordInput = findInputBySelector(command.selectors.password, 'password')
      const submitElement = findElementBySelector(command.selectors.submit)
      let usernameFilled = false
      let passwordFilled = false

      if (usernameInput && command.username.trim() && !usernameInput.matches(':disabled, [readonly]')) {
        fillInput(usernameInput, command.username)
        usernameFilled = usernameInput.value === command.username
      }
      if (passwordInput && command.password && !passwordInput.matches(':disabled, [readonly]')) {
        fillInput(passwordInput, command.password)
        passwordFilled = passwordInput.value === command.password
      }

      const challenge = findChallengeField()
      if (challenge) {
        focusChallenge(challenge)
        sendEvent({ type: 'challenge-detected' })
        return {
          formFound: Boolean(usernameInput || passwordInput || submitElement),
          usernameFilled,
          passwordFilled,
          challengeDetected: true,
          submitted: false,
          confidence: usernameFilled && passwordFilled ? 'high' : 'low'
        }
      }

      const shouldSubmit =
        command.autoSubmit &&
        usernameFilled &&
        passwordFilled &&
        submitElement instanceof HTMLElement
      let submitted = false
      if (shouldSubmit && submitElement) {
        if (command.acceptAgreements) {
          acceptAgreementCheckboxes()
        }
        await delay(120)
        const clickTarget =
          command.acceptAgreements && command.selectors.submit
            ? (findElementBySelector(command.selectors.submit) ?? submitElement)
            : submitElement
        const lateChallenge = findChallengeField()
        if (lateChallenge) {
          focusChallenge(lateChallenge)
          return { formFound: true, usernameFilled, passwordFilled, challengeDetected: true, submitted, confidence: 'high' }
        }
        if (
          usernameInput?.isConnected && usernameInput.value === command.username &&
          passwordInput?.isConnected && passwordInput.value === command.password &&
          usernameInput.form === passwordInput.form &&
          canSubmitLoginForm(clickTarget, passwordInput.form ?? clickTarget.closest('form'))
        ) {
          clickTarget.focus()
          clickTarget.click()
          submitted = true
        }
      }

      return {
        formFound: Boolean(usernameInput || passwordInput || submitElement),
        usernameFilled,
        passwordFilled,
        challengeDetected: false,
        submitted,
        blockedSubmit: shouldSubmit && !submitted,
        confidence:
          usernameFilled && passwordFilled && submitElement
            ? 'high'
            : usernameFilled || passwordFilled
              ? 'medium'
              : 'low'
      }
    }

    if (command.type === 'test-selector') {
      let matches: Element[]
      try {
        matches = Array.from(document.querySelectorAll(command.selector))
      } catch {
        return {
          found: false,
          visible: false,
          count: 0,
          message: '样式定位器格式无效'
        }
      }
      const visible = matches.filter(isVisibleElement)
      const candidate = visible[0]
      const typeMatches =
        command.field === 'username'
          ? candidate instanceof HTMLInputElement && candidate.type !== 'password'
          : command.field === 'password'
            ? candidate instanceof HTMLInputElement && candidate.type === 'password'
            : candidate instanceof HTMLElement
      return {
        found: Boolean(candidate && typeMatches),
        visible: visible.length > 0,
        count: matches.length,
        message:
          matches.length === 0
            ? '未找到匹配元素'
            : !visible.length
              ? '元素存在但当前不可见'
              : !typeMatches
                ? '元素类型与目标字段不匹配'
                : '已找到可见的匹配元素'
      }
    }

    if (command.type === 'run-step') {
      return executeStep(command.step, command.username, command.password, {
        acceptAgreements: command.acceptAgreements
      })
    }

    if (command.type === 'highlight') {
      const found = highlightStep(command.step)
      return { found, highlighted: found }
    }

    return null
  }

  /** 试跑慢动作回放：给即将操作的输入框/按钮描边闪烁，便于用户看清每一步。 */
  function highlightStep(step: RecipeStep): boolean {
    if (step.type === 'acceptCertWarning') {
      return false
    }
    const selector = 'selector' in step ? step.selector : undefined
    if (!selector) {
      return false
    }
    let target: Element | null = null
    for (const candidate of selector.candidates) {
      try {
        target = document.querySelector(candidate)
      } catch {
        target = null
      }
      if (target) break
    }
    if (!target && selector.text) {
      const wanted = selector.text.trim()
      if (wanted) {
        const clickable = Array.from(
          document.querySelectorAll('button, a, input, label, [role="button"], [contenteditable="true"]')
        )
        target =
          clickable.find((element) => (element.textContent ?? '').trim() === wanted) ?? null
      }
    }
    if (!(target instanceof HTMLElement) && !(target instanceof SVGElement)) {
      return false
    }
    const element = target as HTMLElement
    element.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const previousOutline = element.style.outline
    const previousOffset = element.style.outlineOffset
    const previousTransition = element.style.transition
    element.style.transition = 'outline-color 120ms ease'
    // 闪烁两下，比单纯描边更容易被眼睛捕捉到。
    const pulse = (on: boolean): void => {
      element.style.outline = on ? '3px solid #4A55E0' : '3px solid transparent'
      element.style.outlineOffset = on ? '3px' : '0px'
    }
    pulse(true)
    window.setTimeout(() => pulse(false), 340)
    window.setTimeout(() => pulse(true), 680)
    window.setTimeout(() => pulse(false), 1020)
    window.setTimeout(() => {
      element.style.outline = previousOutline
      element.style.outlineOffset = previousOffset
      element.style.transition = previousTransition
    }, 1500)
    return true
  }

  function attachRecordingListeners(): void {
    if (recordingListenersAttached) {
      return
    }
    recordingListenersAttached = true

    document.addEventListener(
      'focusin',
      (event) => {
        if (!isRecordingActive()) {
          return
        }
        const target = eventTarget(event)
        if (!(target instanceof HTMLInputElement)) {
          return
        }
        if (scoreChallenge(target) >= 3) {
          recordInputStep('focusChallenge', target)
          sendEvent({ type: 'challenge-detected' })
        } else if (target.type === 'password') {
          recordInputStep('fillPassword', target)
        } else if (scoreUsername(target) >= 2) {
          recordInputStep('fillUsername', target)
        }
      },
      true
    )

    document.addEventListener(
      'input',
      (event) => {
        if (!isRecordingActive()) return
        const target = eventTarget(event)
        if (!(target instanceof HTMLInputElement)) return
        recordInputFromElement(target)
      },
      true
    )

    document.addEventListener(
      'change',
      (event) => {
        if (!isRecordingActive()) return
        const target = eventTarget(event)
        if (!(target instanceof HTMLInputElement)) return
        recordInputFromElement(target)
      },
      true
    )

    document.addEventListener(
      'keydown',
      (event) => {
        if (!isRecordingActive() || event.key !== 'Enter') return
        const target = eventTarget(event)
        if (!(target instanceof HTMLInputElement)) return
        if (pendingEnterTimer !== null) {
          window.clearTimeout(pendingEnterTimer)
        }
        pendingEnterTimer = window.setTimeout(() => {
          pendingEnterTimer = null
          const submit = findSubmitElementForInput(target)
          if (submit) {
            recordStep(clickStepFor(submit))
          } else {
            recordStep({
              id: crypto.randomUUID(),
              type: 'press',
              selector: selectorFor(target),
              key: 'Enter'
            })
          }
        }, 120)
      },
      true
    )

    document.addEventListener(
      'submit',
      (event) => {
        if (!isRecordingActive()) return
        if (pendingEnterTimer !== null) {
          window.clearTimeout(pendingEnterTimer)
          pendingEnterTimer = null
        }
        const form = event.target
        if (!(form instanceof HTMLFormElement)) return
        const submit = findSubmitElementForInput(form)
        if (submit) {
          recordStep(clickStepFor(submit))
          return
        }
        const active = document.activeElement
        if (active instanceof HTMLInputElement) {
          recordStep({
            id: crypto.randomUUID(),
            type: 'press',
            selector: selectorFor(active),
            key: 'Enter'
          })
        }
      },
      true
    )

    document.addEventListener(
      'mousedown',
      (event) => {
        if (!isRecordingActive()) {
          return
        }
        const target = eventTarget(event)
        if (!(target instanceof Element)) {
          return
        }
        pendingPointerTarget = target
        pendingPointerAt = Date.now()
      },
      true
    )

    document.addEventListener(
      'click',
      (event) => {
        if (!isRecordingActive() || event.button !== 0) return
        const target = eventTarget(event)
        if (!(target instanceof Element)) return
        const clicked =
          pendingPointerTarget &&
          Date.now() - pendingPointerAt <= 500 &&
          (target === pendingPointerTarget || target.contains(pendingPointerTarget))
            ? pendingPointerTarget
            : target
        pendingPointerTarget = null
        recordClickStep(clicked)
      },
      true
    )

    document.addEventListener(
      'contextmenu',
      (event) => {
        if (!isRecordingActive()) return
        const target = eventTarget(event)
        if (!(target instanceof Element)) return
        const clicked =
          pendingPointerTarget &&
          Date.now() - pendingPointerAt <= 500
            ? pendingPointerTarget
            : target
        pendingPointerTarget = null
        recordClickStep(clicked, false)
      },
      true
    )

    document.addEventListener(
      'paste',
      (event) => {
        if (!isRecordingActive()) return
        const target = eventTarget(event)
        if (!(target instanceof HTMLInputElement) && !(target instanceof HTMLTextAreaElement)) {
          return
        }
        const value = event.clipboardData?.getData('text/plain') ?? ''
        void recordPasteStep(target, value)
      },
      true
    )
  }

  function recordClickStep(target: Element, navigationExpected?: boolean): void {
    const clickable =
      target.closest(
        'button, input, select, textarea, a, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [onclick]'
      ) ?? target
    if (!(clickable instanceof HTMLElement)) return
    recordStep({
      id: crypto.randomUUID(),
      type: 'click',
      selector: selectorFor(clickable),
      navigationExpected:
        navigationExpected ??
        Boolean(
          clickable.closest(
            'a[href], button, input[type="submit"], [role="button"], [role="link"]'
          )
        )
    })
  }

  function clickStepFor(target: Element): RecipeStep {
    const clickable =
      target.closest(
        'button, input, select, textarea, a, label, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [onclick]'
      ) ?? target
    const element = clickable instanceof Element ? clickable : target
    return {
      id: crypto.randomUUID(),
      type: 'click',
      selector: selectorFor(element),
      navigationExpected: Boolean(
        element.closest('a[href], button, input[type="submit"], [role="button"], [role="link"]')
      )
    }
  }

  const SUBMIT_BUTTON_SELECTOR =
    'button, input[type="submit"], button[type="button"], input[type="button"], [role="button"], button[type="submit"]'
  // 有些后台系统的「登录」是 div/span/a 做出来的，没有 form 也没有 button。
  const SUBMIT_HINT_SELECTOR =
    'a[href], [onclick], [class*="btn"], [class*="button"], [class*="login"], [class*="submit"], [class*="enter"]'

  function submitText(element: Element): string {
    return [
      element.textContent ?? '',
      element.getAttribute('aria-label') ?? '',
      element.getAttribute('value') ?? '',
      element.getAttribute('title') ?? ''
    ]
      .join(' ')
      .replace(/\s+/g, '')
      .toLowerCase()
  }

  /** 宽松匹配：按钮类元素只要带提交语义就算。 */
  function looksLikeSubmitButton(element: Element): boolean {
    return /(登录|登入|登陆|提交|继续|下一步|sign\sin|log\sin|login|continue|next|submit)/.test(
      submitText(element)
    )
  }

  /** 严格匹配：给 div/span/a 用，避免把整块「登录页面」容器当成按钮。 */
  function looksLikeSubmitControl(element: Element): boolean {
    const text = submitText(element)
    if (!text || text.length > 12) return false
    return /^(登录|登入|登陆|提交|确定|继续|下一步|立即登录|登录\/?注册|sign\sin|log\sin|login|continue|next|submit)$/.test(
      text
    )
  }

  function findSubmitElementForInput(target: Element): HTMLElement | null {
    const form = target.closest('form')
    const scopes: ParentNode[] = form ? [form, document] : [document]
    const visible = (element: Element): element is HTMLElement =>
      element instanceof HTMLElement && isVisibleElement(element)
    const isButton = (element: Element): element is HTMLElement =>
      visible(element) && looksLikeSubmitButton(element)
    const maxArea = (window.innerWidth || 1) * (window.innerHeight || 1) * 0.3
    const isControl = (element: Element): element is HTMLElement => {
      if (!visible(element)) return false
      if (!looksLikeSubmitControl(element)) return false
      const rect = element.getBoundingClientRect()
      // 太小的（图标）或太大（整页容器）都不算按钮。
      return rect.width >= 24 && rect.height >= 14 && rect.width * rect.height <= maxArea
    }
    for (const scope of scopes) {
      const button = Array.from(scope.querySelectorAll(SUBMIT_BUTTON_SELECTOR)).find(isButton)
      if (button) return button
      const implicit = scope.querySelector('button[type="submit"], input[type="submit"]')
      if (implicit && visible(implicit)) return implicit
      const control = Array.from(scope.querySelectorAll(SUBMIT_HINT_SELECTOR)).find(isControl)
      if (control) return control
    }
    return null
  }

  interface AgentRect {
    x: number
    y: number
    width: number
    height: number
  }

  function pageRect(element: Element): AgentRect {
    const rect = element.getBoundingClientRect()
    return {
      x: Math.round((rect.left + window.scrollX) * 100) / 100,
      y: Math.round((rect.top + window.scrollY) * 100) / 100,
      width: Math.round(rect.width * 100) / 100,
      height: Math.round(rect.height * 100) / 100
    }
  }

  /** 视口坐标：CDP 的 Input.dispatchMouseEvent 用的是这一套。 */
  function viewportRect(element: Element): AgentRect {
    const rect = element.getBoundingClientRect()
    return {
      x: Math.round(rect.left * 100) / 100,
      y: Math.round(rect.top * 100) / 100,
      width: Math.round(rect.width * 100) / 100,
      height: Math.round(rect.height * 100) / 100
    }
  }

  function challengeMetadata(element: Element): string {
    return [
      element.tagName,
      element.getAttribute('src') ?? '',
      element.getAttribute('alt') ?? '',
      element.getAttribute('title') ?? '',
      element.getAttribute('class') ?? '',
      element.getAttribute('id') ?? '',
      element.getAttribute('name') ?? ''
    ].join(' ')
  }

  function findChallengeImage(challenge: HTMLInputElement): Element | null {
    const inputRect = challenge.getBoundingClientRect()
    const inputForm = challenge.closest('form')
    const candidates = Array.from(
      document.querySelectorAll(
        'img, canvas, [style*="background-image"], [class*="captcha" i], [class*="verify" i], [id*="captcha" i], [id*="verify" i]'
      )
    ).filter((element): element is HTMLElement => {
      if (!(element instanceof HTMLElement)) return false
      if (!isVisibleElement(element)) return false
      const text = (element.textContent ?? '').trim()
      if (text.length > 24) return false
      if (element.querySelector('input, textarea, button')) return false
      const rect = element.getBoundingClientRect()
      if (rect.width < 32 || rect.width > 520) return false
      if (rect.height < 14 || rect.height > 220) return false
      const ratio = rect.width / rect.height
      return ratio >= 0.8 && ratio <= 8
    })
    let best: { element: HTMLElement; score: number } | null = null
    for (const element of candidates) {
      const rect = element.getBoundingClientRect()
      const metadata = challengeMetadata(element)
      let score = 0
      if (/(captcha|验证码|校验码|图形码|imgcode|checkcode|verify|verification)/i.test(metadata)) {
        score += 6
      }
      if (element.tagName === 'IMG' || element.tagName === 'CANVAS') score += 3
      if (/\.(png|jpe?g|gif|webp)(\?|$)/i.test(element.getAttribute('src') ?? '')) score += 1
      if (inputForm && element.closest('form') === inputForm) score += 3
      const verticalGap = Math.abs(
        rect.top + rect.height / 2 - (inputRect.top + inputRect.height / 2)
      )
      if (verticalGap <= 60) score += 3
      else if (verticalGap <= 140) score += 1
      if (rect.width / rect.height >= 1.6) score += 1
      if (/(登录|登入|提交|sign\s*in|log\s*in|submit)/i.test(element.textContent ?? '')) score -= 8
      if (!best || score > best.score) {
        best = { element, score }
      }
    }
    if (!best || best.score < 4) {
      return null
    }
    return best.element
  }

  function challengeImageDataUrl(image: Element): string {
    const MAX_IMAGE_WIDTH = 520
    try {
      if (image instanceof HTMLImageElement) {
        const width = image.naturalWidth || image.width
        const height = image.naturalHeight || image.height
        if (!width || !height || width > MAX_IMAGE_WIDTH * 2) return ''
        const canvas = document.createElement('canvas')
        canvas.width = width
        canvas.height = height
        const context = canvas.getContext('2d')
        if (!context) return ''
        context.drawImage(image, 0, 0, width, height)
        return canvas.toDataURL('image/png')
      }
      if (image instanceof HTMLCanvasElement) {
        if (!image.width || !image.height || image.width > MAX_IMAGE_WIDTH * 2) return ''
        return image.toDataURL('image/png')
      }
    } catch {
      return ''
    }
    return ''
  }

  function challengeImageKey(image: Element): string {
  if (image instanceof HTMLImageElement) {
    return (image.currentSrc || image.src || '').slice(-160)
  }
  if (image instanceof HTMLCanvasElement) {
    try {
      return 'canvas:' + image.toDataURL().slice(-64)
    } catch {
      return 'canvas'
    }
  }
  const background = window.getComputedStyle(image).backgroundImage || ''
  return background.slice(0, 160)
}

function findChallengeRefreshControl(): HTMLElement | null {
    const challenge = findChallengeField()
    const scope: ParentNode = challenge?.closest('form') ?? document
    const candidates = Array.from(scope.querySelectorAll('a, button, span, div')).filter(
      (element): element is HTMLElement => {
        if (!(element instanceof HTMLElement)) return false
        if (!isVisibleElement(element)) return false
        const text = (element.textContent ?? '').trim()
        if (!text || text.length > 12) return false
        if (element.querySelector('a, button, input, img')) return false
        return /^(换一张|换一个|换张|刷新|看不清|点击刷新|点击更换|重新获取|refresh|change)$/i.test(text)
      }
    )
    return candidates[0] ?? null
  }

  function recordInputStep(
    type: 'fillUsername' | 'fillPassword' | 'focusChallenge',
    input: HTMLInputElement
  ): void {
    recordStep({
      id: crypto.randomUUID(),
      type,
      selector: selectorFor(input)
    })
  }

  function recordInputFromElement(input: HTMLInputElement): void {
    if (scoreChallenge(input) >= 3) {
      recordInputStep('focusChallenge', input)
      sendEvent({ type: 'challenge-detected' })
      return
    }
    if (input.type === 'password') {
      recordInputStep('fillPassword', input)
      return
    }
    if (isLikelyUsernameInput(input)) {
      recordInputStep('fillUsername', input)
    }
  }

  function isLikelyUsernameInput(input: HTMLInputElement): boolean {
    if (
      ['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'image', 'reset', 'search'].includes(
        input.type
      ) ||
      !isVisibleElement(input)
    ) {
      return false
    }
    if (input.type === 'email' || input.type === 'tel') return true
    if (scoreUsername(input) >= 1) return true
    const form = input.closest('form')
    if (form?.querySelector('input[type="password"]')) return true
    const textInputs = Array.from(document.querySelectorAll('input')).filter(
      (element): element is HTMLInputElement =>
        element instanceof HTMLInputElement &&
        isVisibleElement(element) &&
        !['password', 'hidden', 'submit', 'button', 'checkbox', 'radio'].includes(
          element.type
        )
    )
    return textInputs.length === 1 && textInputs[0] === input
  }

  function recordStep(step: RecipeStep): void {
    const selectorKey =
      step.type === 'acceptCertWarning'
        ? ''
        : step.type === 'focusChallenge'
        ? (step.selector?.candidates.join('|') ?? '')
        : step.selector.candidates.join('|')
    const key = `${step.type}:${selectorKey}:${step.type === 'paste' ? step.source : ''}`
    if (recordedKeys.has(key)) {
      return
    }
    recordedKeys.add(key)
    sendEvent({ type: 'record-action', step })
  }

  function captureCurrentFormSteps(): RecipeStep[] {
    const detection = inspectPage()
    const steps: RecipeStep[] = []
    if (detection.username) {
      steps.push({
        id: crypto.randomUUID(),
        type: 'fillUsername',
        selector: selectorFor(detection.username)
      })
    }
    if (detection.password) {
      steps.push({
        id: crypto.randomUUID(),
        type: 'fillPassword',
        selector: selectorFor(detection.password)
      })
    }
    return steps
  }

  async function captureInitialForm(): Promise<void> {
    await waitForDom()
    for (const delayMs of [0, 350, 900]) {
      if (!isRecordingActive()) return
      if (delayMs > 0) await delay(delayMs)
      const steps = captureCurrentFormSteps()
      if (steps.length === 0) continue
      for (const step of steps) recordStep(step)
      return
    }
  }

  function eventTarget(event: Event): Element | null {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : []
    const target = path.find((entry) => entry instanceof Element)
    return target instanceof Element
      ? target
      : event.target instanceof Element
        ? event.target
        : null
  }

  function isRecordingActive(): boolean {
    return recording && !recordingPaused
  }

  async function recordPasteStep(
    target: HTMLInputElement | HTMLTextAreaElement,
    value: string
  ): Promise<void> {
    let source: 'username' | 'password' | 'literal' = 'literal'
    if (clipboardSource && clipboardSource.expiresAt >= Date.now()) {
      const digest = await digestText(value)
      if (digest === clipboardSource.digest) {
        source = clipboardSource.source
        clipboardSource = null
      }
    }
    recordStep({
      id: crypto.randomUUID(),
      type: 'paste',
      selector: selectorFor(target),
      source
    })
  }

  async function digestText(value: string): Promise<string> {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(value)
    )
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('')
  }

  function findElementBySelector(selector: string | undefined): HTMLElement | null {
    if (!selector) return null
    try {
      const element = document.querySelector(selector)
      return element instanceof HTMLElement && isVisibleElement(element) ? element : null
    } catch {
      return null
    }
  }

  function findInputBySelector(
    selector: string | undefined,
    kind: 'username' | 'password'
  ): HTMLInputElement | null {
    const element = findElementBySelector(selector)
    if (!(element instanceof HTMLInputElement)) {
      return null
    }
    if (kind === 'password' && element.type !== 'password') {
      return null
    }
    if (kind === 'username' && element.type === 'password') {
      return null
    }
    return element
  }

  function isVisibleElement(element: Element): boolean {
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

  function attachActivityListeners(): void {
    const report = (): void => {
      const now = Date.now()
      if (now - lastActivityReport < 15_000) {
        return
      }
      lastActivityReport = now
      sendEvent({ type: 'activity' })
    }
    for (const eventName of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const) {
      document.addEventListener(eventName, report, { capture: true, passive: true })
    }
  }

  async function waitForDom(): Promise<void> {
    if (document.readyState !== 'loading') {
      return
    }
    await new Promise<void>((resolve) => {
      document.addEventListener('DOMContentLoaded', () => resolve(), { once: true })
    })
  }

  function sendEvent(payload: unknown): void {
    if (typeof window.__autologinSend !== 'function') {
      return
    }
    window.__autologinSend(JSON.stringify(payload))
  }

  void delay(0)
}
