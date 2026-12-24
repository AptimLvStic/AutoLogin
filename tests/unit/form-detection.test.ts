// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RecipeStep } from '../../src/shared/types'

import {
  acceptAgreementCheckboxes,
  executeStep,
  fillGeneric,
  findChallengeField,
  inspectPage,
  shouldAutoSubmit
} from '../../src/shared/form-detection'

const rect = {
  bottom: 40,
  height: 40,
  left: 0,
  right: 200,
  top: 0,
  width: 200,
  x: 0,
  y: 0,
  toJSON: () => ({})
} as DOMRect

beforeEach(() => {
  document.body.innerHTML = ''
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue({
    0: rect,
    length: 1,
    item: () => rect
  } as unknown as DOMRectList)
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    value: vi.fn()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('generic form detection', () => {
  it('recognizes a standard username, password and submit form', () => {
    document.body.innerHTML = `
      <form>
        <label for="username">用户名</label>
        <input id="username" name="username" autocomplete="username" />
        <label for="password">密码</label>
        <input id="password" name="password" type="password" autocomplete="current-password" />
        <button id="login" type="submit">登录</button>
      </form>
    `

    const detection = inspectPage()
    expect(detection.username?.id).toBe('username')
    expect(detection.password?.id).toBe('password')
    expect(detection.submit?.id).toBe('login')
    expect(detection.confidence).toBe('high')
  })

  it('detects OTP and captcha fields but ignores a normal promo code field', () => {
    document.body.innerHTML = `
      <form>
        <input id="username" name="username" autocomplete="username" />
        <input id="password" name="password" type="password" />
        <input id="otp" name="verificationCode" maxlength="6" autocomplete="one-time-code" />
        <button type="submit">登录</button>
      </form>
      <form>
        <input id="promo" name="promoCode" maxlength="8" />
      </form>
    `

    expect(findChallengeField()?.id).toBe('otp')

    document.body.innerHTML = `
      <form>
        <input id="promo" name="promoCode" maxlength="8" />
        <button type="submit">提交</button>
      </form>
    `
    expect(findChallengeField()).toBeUndefined()
  })

  it('uses a visible captcha image to find an adjacent short code field', () => {
    document.body.innerHTML = `
      <form>
        <img alt="图形验证码" src="/captcha.png" />
        <input id="code" name="code" maxlength="6" />
        <button type="submit">登录</button>
      </form>
    `
    expect(findChallengeField()?.id).toBe('code')
  })

  it('leaves a manually filled captcha unchanged and requires manual submission', () => {
    document.body.innerHTML = `
      <form>
        <input name="username" value="synthetic-user" required />
        <input name="password" type="password" value="synthetic-password" required />
        <input id="captcha" autocomplete="one-time-code" required />
        <button id="submit" type="submit">登录</button>
      </form>
    `
    const captcha = document.querySelector<HTMLInputElement>('#captcha')!
    const submit = vi.fn()
    document.querySelector('form')!.addEventListener('submit', submit)
    captcha.value = 'manual-code'
    const result = executeStep(
      { id: 'submit', type: 'click', selector: { candidates: ['#submit'] } },
      'synthetic-user',
      'synthetic-password'
    )
    expect(result).toMatchObject({ found: true, challengeDetected: true, clicked: false })
    expect(captcha.value).toBe('manual-code')
    expect(submit).not.toHaveBeenCalled()
  })

  it('fills the revealed login form without mistaking an unrelated field or a captcha for the username', async () => {
    document.body.innerHTML = `
      <input id="newsletter" autocomplete="email" />
      <button id="open-login">登录</button>
    `
    expect(inspectPage().submit).toBeUndefined()
    document.querySelector('#open-login')?.insertAdjacentHTML('afterend', `
      <form>
        <input id="member" required />
        <input id="password" type="password" required />
        <input id="captcha" name="loginCode" autocomplete="one-time-code" required />
        <button type="submit">登录</button>
      </form>
    `)
    const submit = vi.fn((event: Event) => event.preventDefault())
    document.querySelector('form')?.addEventListener('submit', submit)
    const result = await fillGeneric(
      { username: 'synthetic-user', password: 'synthetic-password', autoSubmit: true },
      { recording: false, onRecordStep: vi.fn(), onChallengeDetected: vi.fn() }
    )
    expect(result).toMatchObject({ usernameFilled: true, passwordFilled: true, challengeDetected: true, submitted: false })
    expect(document.querySelector<HTMLInputElement>('#member')?.value).toBe('synthetic-user')
    expect(document.querySelector<HTMLInputElement>('#newsletter')?.value).toBe('')
    expect(document.querySelector<HTMLInputElement>('#captcha')?.value).toBe('')
    expect(submit).not.toHaveBeenCalled()
  })

  it.each([
    { username: '', password: 'synthetic-password', extraField: '', blockedSubmit: false },
    { username: 'synthetic-user', password: '', extraField: '', blockedSubmit: false },
    { username: 'synthetic-user', password: 'synthetic-password', extraField: '<input name="tenant" required />', blockedSubmit: true }
  ])('does not click submit with missing credentials or another invalid required field', async ({ username, password, extraField, blockedSubmit }) => {
    document.body.innerHTML = `
      <form>
        <input autocomplete="username" required />
        <input type="password" required />
        ${extraField}
        <button type="submit">登录</button>
      </form>
    `
    const click = vi.spyOn(document.querySelector('button')!, 'click')
    const result = await fillGeneric(
      { username, password, autoSubmit: true },
      { recording: false, onRecordStep: vi.fn(), onChallengeDetected: vi.fn() }
    )
    expect(result).toMatchObject({ usernameFilled: Boolean(username), submitted: false, blockedSubmit })
    expect(click).not.toHaveBeenCalled()
  })
})

describe('recipe step safety', () => {
  it('does not pause a next-step click because of a challenge in another form', () => {
    document.body.innerHTML = `
      <form id="identity">
        <input id="username" name="username" autocomplete="username" />
        <button id="next" type="button">下一步</button>
      </form>
      <form id="second-factor">
        <input id="otp" name="verificationCode" maxlength="6" />
      </form>
    `
    const step: RecipeStep = {
      id: 'next-step',
      type: 'click',
      selector: { candidates: ['#next'] }
    }
    const result = executeStep(step, 'user', 'secret')
    expect(result.found).toBe(true)
    expect(result.clicked).toBe(true)
    expect(result.challengeDetected).toBe(false)
  })

  it('pauses before a submit click when the challenge belongs to the same form', () => {
    document.body.innerHTML = `
      <form>
        <input id="username" name="username" autocomplete="username" />
        <input id="password" name="password" type="password" />
        <input id="otp" name="verificationCode" maxlength="6" />
        <button id="login" type="submit">登录</button>
      </form>
    `
    const step: RecipeStep = {
      id: 'submit',
      type: 'click',
      selector: { candidates: ['#login'] }
    }
    const result = executeStep(step, 'user', 'secret')
    expect(result.challengeDetected).toBe(true)
    expect(result.clicked).toBe(false)
    expect(document.activeElement?.id).toBe('otp')
  })
})

describe('agreement checkboxes', () => {
  it('ticks agreement and privacy boxes but leaves unrelated ones alone', () => {
    document.body.innerHTML = `
      <form>
        <label><input id="agree" type="checkbox" /> 我已阅读并同意《用户协议》和《隐私政策》</label>
        <label><input id="remember" type="checkbox" /> 记住我</label>
        <label><input id="promo" type="checkbox" /> 接收营销推广订阅</label>
        <label><input id="cookie" type="checkbox" /> 接受 Cookie 协议</label>
      </form>
    `

    const checked = (id: string): boolean =>
      (document.querySelector(id) as HTMLInputElement).checked

    const result = acceptAgreementCheckboxes()
    expect(result.checked).toBe(1)
    expect(checked('#agree')).toBe(true)
    expect(checked('#remember')).toBe(false)
    expect(checked('#promo')).toBe(false)
    expect(checked('#cookie')).toBe(false)
  })

  it('ticks a custom role=checkbox control once the page marks it checked', () => {
    document.body.innerHTML = `
      <div id="custom" role="checkbox" aria-checked="false" aria-label="我已同意隐私政策"></div>
    `
    const control = document.querySelector('#custom')!
    control.addEventListener('click', () => control.setAttribute('aria-checked', 'true'))

    const result = acceptAgreementCheckboxes()
    expect(result.checked).toBe(1)
    expect(control.getAttribute('aria-checked')).toBe('true')
  })

  it('ticks a visually hidden native checkbox whose label is visible', () => {
    document.body.innerHTML = `
      <label>
        <input id="hidden-agree" type="checkbox" style="display: none" />
        同意用户协议
      </label>
    `

    const result = acceptAgreementCheckboxes()
    expect(result.checked).toBe(1)
    expect((document.querySelector('#hidden-agree') as HTMLInputElement).checked).toBe(true)
  })

  it('ticks the agreement before the submit click in the generic flow', async () => {
    vi.useFakeTimers()
    try {
      const order: string[] = []
      document.body.innerHTML = `
        <form>
          <input id="username" name="username" autocomplete="username" />
          <input id="password" name="password" type="password" autocomplete="current-password" />
          <label><input id="agree" type="checkbox" /> 我已同意用户协议</label>
          <button id="login" type="submit">登录</button>
        </form>
      `
      document.querySelector('#agree')!.addEventListener('change', () => order.push('agree'))
      document
        .querySelector('#login')!
        .addEventListener('click', (event) => {
          event.preventDefault()
          order.push('submit')
        })

      const pending = fillGeneric(
        { username: 'user', password: 'secret', autoSubmit: true, acceptAgreements: true },
        {
          recording: false,
          onRecordStep: () => undefined,
          onChallengeDetected: () => undefined
        }
      )
      await vi.advanceTimersByTimeAsync(2_000)
      const result = await pending

      expect(result.submitted).toBe(true)
      expect((document.querySelector('#agree') as HTMLInputElement).checked).toBe(true)
      expect(order).toEqual(['agree', 'submit'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not tick agreements when the setting is off', async () => {
    vi.useFakeTimers()
    try {
      document.body.innerHTML = `
        <form>
          <input id="username" name="username" autocomplete="username" />
          <input id="password" name="password" type="password" autocomplete="current-password" />
          <label><input id="agree" type="checkbox" /> 我已同意用户协议</label>
          <button id="login" type="submit">登录</button>
        </form>
      `
      document
        .querySelector('#login')!
        .addEventListener('click', (event) => event.preventDefault())

      const pending = fillGeneric(
        { username: 'user', password: 'secret', autoSubmit: true, acceptAgreements: false },
        {
          recording: false,
          onRecordStep: () => undefined,
          onChallengeDetected: () => undefined
        }
      )
      await vi.advanceTimersByTimeAsync(2_000)
      await pending

      expect((document.querySelector('#agree') as HTMLInputElement).checked).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('submit policy', () => {
  it('submits only once when all safety conditions are met', () => {
    expect(
      shouldAutoSubmit({
        autoSubmit: true,
        confidence: 'high',
        submitDetected: true,
        credentialsFilled: true
      })
    ).toBe(true)
    expect(
      shouldAutoSubmit({
        autoSubmit: false,
        confidence: 'high',
        submitDetected: true,
        credentialsFilled: true
      })
    ).toBe(false)
    expect(
      shouldAutoSubmit({
        autoSubmit: true,
        confidence: 'medium',
        submitDetected: true,
        credentialsFilled: true
      })
    ).toBe(false)
  })
})
