function isVisibleElement(element: HTMLElement): boolean {
  const style = window.getComputedStyle(element)
  return style.display !== 'none' && style.visibility !== 'hidden' && element.getClientRects().length > 0
}

export function focusActiveSearch(): boolean {
  const modalLayers = Array.from(document.querySelectorAll<HTMLElement>('.modal-layer')).filter(isVisibleElement)
  const scope: ParentNode = modalLayers.at(-1) ?? document
  const candidates = Array.from(scope.querySelectorAll<HTMLInputElement>('input[data-app-search]'))
    .map((input, index) => {
      const container = input.closest<HTMLElement>('.search-field--expandable')
      const toggle = container?.querySelector<HTMLButtonElement>('.search-field__toggle') ?? null
      return { input, index, toggle, available: isVisibleElement(input) || Boolean(container && toggle && isVisibleElement(container)) }
    })
    .filter(({ input, available }) => !input.disabled && !input.readOnly && available)
    .sort((a, b) => Number(b.input.dataset.appSearchPriority ?? 0) - Number(a.input.dataset.appSearchPriority ?? 0) || b.index - a.index)
  const selected = candidates[0]
  if (!selected) return false
  const focus = (): void => {
    selected.input.focus({ preventScroll: false })
    selected.input.select()
  }
  if (!isVisibleElement(selected.input) && selected.toggle) {
    selected.toggle.click()
    window.requestAnimationFrame(focus)
  } else {
    focus()
  }
  return true
}
