import { useEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Minus, Square, X } from 'lucide-react'
import logoUrl from '../assets/app-logo.png'

export type WindowAction =
  | 'minimize'
  | 'toggle-maximize'
  | 'close'
  | 'drag'
  | 'resize-east'
  | 'resize-west'

export function WindowTitlebar({ onAction, showControls }: {
  onAction: (action: WindowAction) => void
  showControls: boolean
}): React.JSX.Element {
  const stopTracking = useRef<(() => void) | null>(null)
  useEffect(() => () => stopTracking.current?.(), [])

  function isInteractiveTarget(target: EventTarget | null): boolean {
    return (
      target instanceof Element &&
      target.closest(
        '.window-titlebar__controls, .window-titlebar__status, .window-titlebar__resize-edge'
      ) !== null
    )
  }

  return createPortal(
    <div
      className="window-titlebar"
      onMouseDown={(event) => {
        const target = event.target
        if (event.button !== 0 || isInteractiveTarget(target)) return
        stopTracking.current?.()
        const start = { x: event.screenX, y: event.screenY }
        const cleanup = (): void => {
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', cleanup)
          stopTracking.current = null
        }
        const move = (moveEvent: MouseEvent): void => {
          if (!(moveEvent.buttons & 1)) { cleanup(); return }
          if (Math.hypot(moveEvent.screenX - start.x, moveEvent.screenY - start.y) < 4) return
          cleanup()
          onAction('drag')
        }
        stopTracking.current = cleanup
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', cleanup)
      }}
      onDoubleClick={(event) => {
        if (isInteractiveTarget(event.target)) return
        event.preventDefault()
        stopTracking.current?.()
        onAction('toggle-maximize')
      }}
    >
      <img className="window-titlebar__logo" src={logoUrl} alt="" draggable={false} />
      <span>AutoLogin</span>
      <div id="titlebar-login-status" className="window-titlebar__status" />
      {showControls && (
        <div className="window-titlebar__controls">
          <button type="button" aria-label="最小化" onClick={() => onAction('minimize')}><Minus size={14} /></button>
          <button type="button" aria-label="最大化或还原" onClick={() => onAction('toggle-maximize')}><Square size={12} /></button>
          <button type="button" className="window-titlebar__close" aria-label="关闭" onClick={() => onAction('close')}><X size={14} /></button>
        </div>
      )}
      {showControls && (
        <div
          className="window-titlebar__resize-edge window-titlebar__resize-edge--east"
          aria-hidden="true"
          onMouseDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            onAction('resize-east')
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        />
      )}
      {showControls && (
        <div
          className="window-titlebar__resize-edge window-titlebar__resize-edge--west"
          aria-hidden="true"
          onMouseDown={(event) => {
            if (event.button !== 0) return
            event.preventDefault()
            event.stopPropagation()
            onAction('resize-west')
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        />
      )}
    </div>,
    document.body
  )
}
