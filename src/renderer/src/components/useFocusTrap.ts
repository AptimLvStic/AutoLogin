import { useEffect, useRef, type RefObject } from 'react'

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])'
].join(', ')

export interface FocusTrapOptions {
  /** 为 false 时不做任何事（用于可开关的弹层）。 */
  active?: boolean
  /** 按下 Escape 时调用。内嵌弹层请自行判断后决定是否冒到外层。 */
  onEscape?: () => void
  /** 打开时若焦点已经在层内（例如 autoFocus 字段），就不再抢焦点。 */
  skipWhenFocusInside?: boolean
}

/**
 * 把 Tab / Shift+Tab 关在 ref 指向的容器里，并在挂载时把焦点移进来、
 * 卸载时还给打开前的元素。Modal 与账号编辑抽屉共用这一套，避免两套标准。
 */
export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  { active = true, onEscape, skipWhenFocusInside = false }: FocusTrapOptions = {}
): void {
  const onEscapeRef = useRef(onEscape)

  useEffect(() => {
    onEscapeRef.current = onEscape
  }, [onEscape])

  useEffect(() => {
    if (!active) return
    const panel = ref.current
    if (!panel) return

    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!(skipWhenFocusInside && panel.contains(document.activeElement))) {
      const target =
        panel.querySelector<HTMLElement>(
          '[data-autofocus], input:not([disabled]), select:not([disabled]), textarea:not([disabled])'
        ) ??
        panel.querySelector<HTMLElement>('button:not([disabled]), [tabindex]:not([tabindex="-1"])')
      target?.focus()
    }

    const onKeyDown = (event: KeyboardEvent): void => {
      const dialogs = Array.from(
        document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')
      )
      if (dialogs.length > 0 && dialogs[dialogs.length - 1] !== panel) return
      if (event.key === 'Escape') {
        // 说明气泡打开时 Esc 先关闭气泡，不关闭它所在的外层弹层。
        if (document.querySelector('.info-tip__bubble')) return
        onEscapeRef.current?.()
        return
      }
      if (event.key !== 'Tab') return
      const items = Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
        (element) => element.offsetParent !== null
      )
      if (items.length === 0) return
      const first = items[0]!
      const last = items[items.length - 1]!
      const current = document.activeElement
      const inside = current instanceof Node && panel.contains(current)
      if (event.shiftKey) {
        if (!inside || current === first) {
          event.preventDefault()
          last.focus()
        }
      } else if (!inside || current === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (previous && previous.isConnected) previous.focus()
    }
  }, [active, ref, skipWhenFocusInside])
}
