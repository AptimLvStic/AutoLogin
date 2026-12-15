import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown } from 'lucide-react'

export type ThemedSelectOption = {
  value: string
  label: string
}

type ThemedSelectProps = {
  value: string
  options: ThemedSelectOption[]
  onChange: (value: string) => void
  ariaLabel?: string
  disabled?: boolean
  className?: string
  testId?: string
  /** 短选项菜单：按触发按钮收紧宽度，并与触发按钮右边缘对齐。 */
  compactMenu?: boolean
}

type MenuPosition = {
  left: number
  top: number
  width: number
  placement: 'below' | 'above'
}

/**
 * 主题化下拉：原生 <select> 的弹出层由系统绘制，永远是白底系统字体，
 * 在暗色主题下尤其突兀。这里用按钮 + portal 菜单自己绘制，配色全部走
 * --al-bg-overlay / --al-border-default / --al-accent 变量，和内置浏览器的账号菜单一致。
 */
export function ThemedSelect({
  value,
  options,
  onChange,
  ariaLabel,
  disabled = false,
  className,
  testId,
  compactMenu = false
}: ThemedSelectProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<MenuPosition | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const selectedIndex = options.findIndex((option) => option.value === value)
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined

  function measure(): void {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const width = compactMenu
      ? Math.max(Math.ceil(rect.width + 32), 96)
      : Math.max(rect.width, 168)
    const menuHeight = Math.min(menuRef.current?.offsetHeight ?? 264, 264)
    const below = rect.bottom + 6
    const above = rect.top - menuHeight - 6
    const overflowBottom = below + menuHeight > window.innerHeight - 8
    const overflowTop = above < 8
    const placement: MenuPosition['placement'] =
      overflowBottom && !overflowTop
        ? 'above'
        : overflowBottom && overflowTop && rect.top > window.innerHeight - rect.bottom
          ? 'above'
          : 'below'
    const preferredLeft = compactMenu ? rect.right - width : rect.left
    const left = Math.max(8, Math.min(preferredLeft, window.innerWidth - width - 8))
    const top = Math.max(
      8,
      Math.min(placement === 'above' ? above : below, window.innerHeight - menuHeight - 8)
    )
    setPosition({
      left,
      top,
      width,
      placement
    })
  }

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent): void {
      const target = event.target as Node
      if (triggerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
    function onViewportChange(event: Event): void {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return
      const trigger = triggerRef.current
      if (!trigger) return
      const rect = trigger.getBoundingClientRect()
      if (
        rect.bottom < 0 ||
        rect.top > window.innerHeight ||
        rect.right < 0 ||
        rect.left > window.innerWidth
      ) {
        setOpen(false)
        return
      }
      measure()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
    }
  }, [open, compactMenu])

  useLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }
    measure()
    const frame = requestAnimationFrame(() => {
      const menu = menuRef.current
      if (!menu) return
      const target =
        menu.querySelector<HTMLButtonElement>('[role="option"][aria-selected="true"]') ??
        menu.querySelector<HTMLButtonElement>('[role="option"]')
      target?.focus()
      measure()
    })
    return () => cancelAnimationFrame(frame)
  }, [open, options.length, compactMenu])

  function choose(next: string): void {
    onChange(next)
    setOpen(false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }

  function openMenu(): void {
    if (disabled) return
    setOpen(true)
  }

  function onMenuKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? []
    )
    const current = items.indexOf(document.activeElement as HTMLButtonElement)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const delta = event.key === 'ArrowDown' ? 1 : -1
      const next = (current + delta + items.length) % items.length
      items[next]?.focus()
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      items[event.key === 'Home' ? 0 : items.length - 1]?.focus()
      return
    }
    if (event.key === 'Tab') {
      setOpen(false)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      const target = document.activeElement as HTMLElement | null
      const next = target?.dataset.value
      if (next) choose(next)
    }
  }

  return (
    <>
      <button
        type="button"
        ref={triggerRef}
        className={`themed-select__trigger${className ? ` ${className}` : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        disabled={disabled}
        data-testid={testId}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={(event) => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            openMenu()
          }
        }}
      >
        <span className="themed-select__label">{selected?.label ?? ''}</span>
        <ChevronDown size={14} className="themed-select__chevron" />
      </button>
      {open &&
        position &&
        createPortal(
          <div
            className="themed-select__menu"
            role="listbox"
            ref={menuRef}
            style={{
              left: position.left,
              top: position.top,
              width: position.width
            }}
            onKeyDown={onMenuKeyDown}
          >
            {options.map((option) => {
              const active = option.value === value
              return (
                <button
                  type="button"
                  key={option.value}
                  role="option"
                  aria-selected={active}
                  data-value={option.value}
                  tabIndex={-1}
                  className="themed-select__option"
                  onClick={() => choose(option.value)}
                >
                  <span className="themed-select__option-label">{option.label}</span>
                  {active && <Check size={13} className="themed-select__check" />}
                </button>
              )
            })}
          </div>,
          document.body
        )}
    </>
  )
}
