import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Ellipsis } from 'lucide-react'
import { LoadingSpinner } from './LoadingSpinner'

/** 面板与触发按钮之间的间距，以及距视口边缘的安全距离。 */
const PANEL_GAP = 6
const PANEL_EDGE = 8
/** 打开前用来判断「下面放不放得下」的估计高度，不必精确。 */
const PANEL_ESTIMATE = 300

export function PageActionMenu({
  open,
  onOpenChange,
  label,
  children,
  busy = false,
  disabled = false
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  label: string
  children: ReactNode
  busy?: boolean
  disabled?: boolean
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  /**
   * 面板挂到 body 上（position: fixed），坐标贴着触发按钮算：
   * 这样它不会被滚动容器裁掉，也不会被后来绘制的兄弟节点盖住。
   * top / bottom 二选一：向上弹时锚 bottom，面板长多高都不用再量。
   */
  const [placement, setPlacement] = useState<{
    top: number | null
    bottom: number | null
    right: number
  } | null>(null)

  useLayoutEffect(() => {
    if (!open) {
      setPlacement(null)
      return
    }
    const place = (): void => {
      const trigger = containerRef.current?.querySelector('.page-action-menu__trigger')
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      const up = rect.bottom + PANEL_GAP + PANEL_ESTIMATE > window.innerHeight
      const right = Math.max(PANEL_EDGE, window.innerWidth - rect.right)
      setPlacement(
        up
          ? { top: null, bottom: window.innerHeight - rect.top + PANEL_GAP, right }
          : { top: rect.bottom + PANEL_GAP, bottom: null, right }
      )
    }
    place()
    window.addEventListener('resize', place)
    // 页面与列表都可能各自滚动，capture 才能收到内层容器的滚动。
    document.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    const closeOnPointer = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        (containerRef.current?.contains(event.target) ||
          panelRef.current?.contains(event.target))
      ) {
        return
      }
      onOpenChange(false)
    }
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') onOpenChange(false)
    }
    document.addEventListener('pointerdown', closeOnPointer)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('pointerdown', closeOnPointer)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [onOpenChange, open])

  return (
    <div className="page-action-menu" ref={containerRef}>
      <button
        type="button"
        className="button button--ghost button--small button--icon-only page-action-menu__trigger"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled || busy}
        onClick={() => onOpenChange(!open)}
      >
        {busy ? <LoadingSpinner size={15} /> : <Ellipsis size={17} />}
      </button>
      {open && placement
        ? createPortal(
            <div
              ref={panelRef}
              className="page-action-menu__panel page-action-menu__panel--fixed"
              data-placement={placement.top === null ? 'up' : 'down'}
              role="menu"
              aria-label={label}
              style={{
                top: placement.top ?? undefined,
                bottom: placement.bottom ?? undefined,
                right: placement.right
              }}
            >
              {children}
            </div>,
            document.body
          )
        : null}
    </div>
  )
}
