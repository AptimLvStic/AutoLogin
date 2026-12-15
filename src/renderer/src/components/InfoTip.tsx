import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { CircleHelp, Info } from 'lucide-react'
import { useI18n } from '../i18n'

const GAP = 6
const EDGE = 12

/**
 * 2026-11-27 说明气泡改成挂到 body 的浮层（portal + fixed）。
 *
 * 原来气泡是 `.info-tip` 里的 absolute 元素：设置页的每张卡片都带 transform，
 * 各自形成层叠上下文，气泡的 z-index 只在卡片内部生效，溢出到下一张卡片时
 * 会被后画的卡片整个盖住（用户截图「被遮挡了」）。
 * 现在气泡渲染在 document.body 下，使用 fixed 定位，
 * 既不受卡片层叠上下文限制，也不会被 `.settings-page` 的
 * overflow: hidden 裁掉；空间不够时自动翻到触发按钮上方，左右夹在视口内。
 */
export function InfoTip({
  setting,
  bubbleClassName,
  children
}: {
  setting?: string
  bubbleClassName?: string
  children: React.ReactNode
}): React.JSX.Element {
  const { tr } = useI18n()
  const [open, setOpen] = useState(false)
  const [anchor, setAnchor] = useState<{
    left: number
    top: number
    placement: 'below' | 'above'
  } | null>(null)
  const rootRef = useRef<HTMLSpanElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const bubbleRef = useRef<HTMLSpanElement>(null)
  const timerRef = useRef<number | null>(null)
  const tipId = useId()

  function clearTimer(): void {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current)
      timerRef.current = null
    }
  }

  function showTip(): void {
    setOpen(true)
  }

  function hideTip(): void {
    clearTimer()
    setOpen(false)
  }

  // 气泡挂在 body 上，指针从问号移到气泡会先触发 root 的 mouseleave；
  // 这里留一小段宽限，让指针有机会进到气泡里继续读，进来就取消隐藏。
  function scheduleHide(): void {
    clearTimer()
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null
      setOpen(false)
    }, 160)
  }

  useEffect(() => () => clearTimer(), [])

  // 触发按钮的位置变化（滚动、窗口缩放、页面布局变动）时重新贴靠。
  const placeRef = useRef<() => void>(() => undefined)

  function place(): void {
    const el = buttonRef.current
    if (!el) {
      return
    }
    const rect = el.getBoundingClientRect()
    const panel = setting && el.closest('[role="tabpanel"]')
    if (panel) {
      const bounds = panel.getBoundingClientRect()
      if (rect.bottom < bounds.top || rect.top > bounds.bottom) {
        hideTip()
        return
      }
    }
    const bubble = bubbleRef.current
    const width = bubble?.offsetWidth ?? 220
    const height = bubble?.offsetHeight ?? 0
    let left = Math.min(rect.left, window.innerWidth - EDGE - width)
    left = Math.max(EDGE, left)
    const below = rect.bottom + GAP
    const above = rect.top - GAP - height
    const placement: 'below' | 'above' =
      height > 0 && below + height > window.innerHeight - EDGE && above >= EDGE
        ? 'above'
        : 'below'
    let top = placement === 'above' ? above : below
    if (height > 0) {
      // 卡片入场动画期间触发按钮的位置还会移动，这里兜一层底：
      // 气泡永远不出视口，宁可贴边也不被裁掉。
      top = Math.max(EDGE, Math.min(top, window.innerHeight - EDGE - height))
    }
    setAnchor((current) => {
      if (
        current &&
        current.placement === placement &&
        Math.abs(current.left - left) < 0.5 &&
        Math.abs(current.top - top) < 0.5
      ) {
        return current
      }
      return { left, top, placement }
    })
  }

  placeRef.current = place

  // 打开时先按估算尺寸放一次（气泡还没挂载），挂载后再用真实尺寸校一次，
  // 这样靠近窗口底部时能真的翻到上方，而不是被裁在视口外。
  useLayoutEffect(() => {
    if (!open) {
      setAnchor(null)
      return
    }
    placeRef.current()
    const onScroll = (): void => placeRef.current()
    window.addEventListener('resize', onScroll)
    window.addEventListener('scroll', onScroll, true)
    // 带入场动画的卡片可能在气泡出现后继续位移，
    // 动画结束前后再补测两次，避免气泡停在按动画中间算出来的位置。
    const settle = window.setTimeout(onScroll, 180)
    const settle2 = window.setTimeout(onScroll, 440)
    return () => {
      window.removeEventListener('resize', onScroll)
      window.removeEventListener('scroll', onScroll, true)
      window.clearTimeout(settle)
      window.clearTimeout(settle2)
    }
  }, [open])

  useLayoutEffect(() => {
    if (open && anchor) {
      placeRef.current()
    }
  })

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      hideTip()
      if (!setting) buttonRef.current?.focus()
    }
    const onPointerDown = (event: PointerEvent): void => {
      if (
        event.target instanceof Node &&
        (rootRef.current?.contains(event.target) ||
          bubbleRef.current?.contains(event.target))
      ) {
        return
      }
      setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown)
    }
  }, [open, setting])

  return (
    <span
      ref={rootRef}
      className="info-tip"
      onMouseEnter={() => {
        clearTimer()
        timerRef.current = window.setTimeout(showTip, 300)
      }}
      onMouseLeave={scheduleHide}
    >
      <button
        ref={buttonRef}
        type="button"
        className="info-tip__trigger"
        aria-label={setting
          ? tr('查看{setting}说明', 'About {setting}', '查看{setting}說明', { setting })
          : tr('查看说明', 'Show details', '查看說明')
        }
        aria-expanded={open}
        aria-describedby={open ? tipId : undefined}
        onFocus={() => {
          if (buttonRef.current?.matches(':focus-visible')) showTip()
        }}
        onBlur={(event) => {
          if (
            event.relatedTarget instanceof Node &&
            rootRef.current?.contains(event.relatedTarget)
          ) {
            return
          }
          hideTip()
        }}
        onClick={() => {
          clearTimer()
          if (open) setOpen(false)
          else showTip()
        }}
      >
        {setting ? <Info aria-hidden="true" /> : <CircleHelp size={13} />}
      </button>
      {open && anchor
        ? createPortal(
            <span
              ref={bubbleRef}
              id={tipId}
              className={`info-tip__bubble info-tip__bubble--${anchor.placement}${setting ? ' info-tip__bubble--setting' : ''}${bubbleClassName ? ` ${bubbleClassName}` : ''}`}
              role="tooltip"
              data-placement={anchor.placement}
              onMouseEnter={clearTimer}
              onMouseLeave={hideTip}
              style={{ position: 'fixed', left: anchor.left, top: anchor.top }}
            >
              {children}
            </span>,
            document.body
          )
        : null}
    </span>
  )
}
