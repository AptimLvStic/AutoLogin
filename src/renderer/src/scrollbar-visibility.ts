/**
 * Scrollbar visibility policy:
 * - thumbs are invisible at rest;
 * - they surface while the container scrolls;
 * - they also surface when the pointer sits over the scrollbar strip, so the
 *   bar can be found and dragged without starting a scroll first.
 *
 * The global stylesheet keys visibility off `is-scrolling` / `is-scrollbar-hover`.
 */
const HIDE_DELAY_MS = 900
const HOVER_ZONE_PX = 14

const timers = new WeakMap<Element, number>()
let hovered: HTMLElement | null = null
let hoverFrame = 0
let hoverPoint: { x: number; y: number } | null = null

function markScrolling(target: Element): void {
  target.classList.add('is-scrolling')
  const existing = timers.get(target)
  if (existing !== undefined) window.clearTimeout(existing)
  timers.set(
    target,
    window.setTimeout(() => {
      target.classList.remove('is-scrolling')
      timers.delete(target)
    }, HIDE_DELAY_MS),
  )
}

function findScrollbarTarget(x: number, y: number): HTMLElement | null {
  let node: Element | null = document.elementFromPoint(x, y)
  while (node) {
    if (node instanceof HTMLElement) {
      const style = window.getComputedStyle(node)
      const canScrollY = /(auto|scroll|overlay)/.test(style.overflowY)
      const canScrollX = /(auto|scroll|overlay)/.test(style.overflowX)
      const scrollsY = canScrollY && node.scrollHeight > node.clientHeight + 1
      const scrollsX = canScrollX && node.scrollWidth > node.clientWidth + 1
      if (scrollsY || scrollsX) {
        const rect = node.getBoundingClientRect()
        const nearRight = scrollsY && x >= rect.right - HOVER_ZONE_PX && x <= rect.right + 1
        const nearBottom = scrollsX && y >= rect.bottom - HOVER_ZONE_PX && y <= rect.bottom + 1
        if (nearRight || nearBottom) return node
      }
    }
    node = node.parentElement
  }
  return null
}

function updateHovered(): void {
  hoverFrame = 0
  if (!hoverPoint) return
  const next = findScrollbarTarget(hoverPoint.x, hoverPoint.y)
  if (next === hovered) return
  hovered?.classList.remove('is-scrollbar-hover')
  hovered = next
  hovered?.classList.add('is-scrollbar-hover')
}

function scheduleHoverUpdate(): void {
  if (hoverFrame) return
  hoverFrame = window.requestAnimationFrame(updateHovered)
}

export function installScrollbarVisibility(): void {
  // Scroll events do not bubble, so listen on the capture phase at the root.
  document.addEventListener(
    'scroll',
    (event) => {
      const target = event.target
      if (target instanceof Document) {
        markScrolling(document.documentElement)
        return
      }
      if (target instanceof Element) markScrolling(target)
    },
    true,
  )

  document.addEventListener(
    'pointermove',
    (event) => {
      hoverPoint = { x: event.clientX, y: event.clientY }
      scheduleHoverUpdate()
    },
    true,
  )

  document.addEventListener('pointerleave', () => {
    hoverPoint = null
    hovered?.classList.remove('is-scrollbar-hover')
    hovered = null
  })
}
