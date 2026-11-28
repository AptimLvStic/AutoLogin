import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

export type AnchoredMenuPosition = {
  left: number
  top: number
  width: number
  maxHeight: number
  placement: 'below' | 'above'
}

const MENU_GAP = 6
const VIEWPORT_EDGE = 8
const MIN_WIDTH = 200

/**
 * 抽屉里的下拉菜单必须挂到 body 上：抽屉内部的 section 有 border-radius 和
 * overflow: hidden，菜单一旦比卡片高就会被裁掉（站点分组、选择站点都遇到过）。
 * 这里按触发按钮的位置算 fixed 坐标，并在窗口缩放 / 任意滚动时跟着重新贴。
 */
export function useAnchoredMenu(
  open: boolean,
  triggerRef: RefObject<HTMLElement | null>,
  menuRef: RefObject<HTMLElement | null>,
  maxHeight = 334
): AnchoredMenuPosition | null {
  const [position, setPosition] = useState<AnchoredMenuPosition | null>(null)
  const lastKey = useRef('')

  useLayoutEffect(() => {
    if (!open) {
      lastKey.current = ''
      setPosition(null)
      return
    }

    const measure = (): void => {
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const width = Math.max(rect.width, MIN_WIDTH)
      const natural = Math.min(menuRef.current?.offsetHeight ?? maxHeight, maxHeight)
      const spaceBelow = window.innerHeight - rect.bottom - MENU_GAP - VIEWPORT_EDGE
      const spaceAbove = rect.top - MENU_GAP - VIEWPORT_EDGE
      const placement: AnchoredMenuPosition['placement'] =
        natural > spaceBelow && spaceAbove > spaceBelow ? 'above' : 'below'
      const available = placement === 'above' ? spaceAbove : spaceBelow
      const next: AnchoredMenuPosition = {
        left: Math.min(
          Math.max(VIEWPORT_EDGE, rect.left),
          Math.max(VIEWPORT_EDGE, window.innerWidth - width - VIEWPORT_EDGE)
        ),
        top:
          placement === 'above'
            ? Math.max(VIEWPORT_EDGE, rect.top - Math.min(natural, available) - MENU_GAP)
            : rect.bottom + MENU_GAP,
        width,
        maxHeight: Math.max(120, Math.min(natural, available)),
        placement
      }
      const key = `${next.left}|${next.top}|${next.width}|${next.maxHeight}|${next.placement}`
      if (key === lastKey.current) return
      lastKey.current = key
      setPosition(next)
    }

    measure()
    const frame = requestAnimationFrame(measure)
    const onViewport = (): void => measure()
    window.addEventListener('resize', onViewport)
    document.addEventListener('scroll', onViewport, true)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', onViewport)
      document.removeEventListener('scroll', onViewport, true)
    }
  }, [open, maxHeight, menuRef, triggerRef])

  return position
}
