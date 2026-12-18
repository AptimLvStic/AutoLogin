// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { focusActiveSearch } from '../../src/renderer/src/app-search'

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks() })
describe('application search shortcut', () => {
  it('expands the higher-priority collapsed search and focuses it', () => {
    document.body.innerHTML = `<input data-app-search data-app-search-priority="10"><div class="search-field--expandable"><button class="search-field__toggle"></button><input data-app-search data-app-search-priority="20" style="display:none"></div>`
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([{}] as unknown as DOMRectList)
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => { fn(0); return 1 })
    const toggle = document.querySelector<HTMLButtonElement>('button')!
    const input = document.querySelectorAll<HTMLInputElement>('input')[1]!
    toggle.onclick = () => { input.style.display = 'block' }
    expect(focusActiveSearch()).toBe(true)
    expect(document.activeElement).toBe(input)
  })
})
