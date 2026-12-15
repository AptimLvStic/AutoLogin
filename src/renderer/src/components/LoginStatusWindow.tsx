import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import type {
  AccountLoginStatus,
  AppLanguage,
  LoginBatchState
} from '@shared/types'
import { translate } from '../i18n'
import { LoginStatusRail } from './LoginStatusRail'

type Snapshot = {
  statuses: AccountLoginStatus[]
  batchState: LoginBatchState | null
  batchActive: boolean
  failureThreshold: number
  language: AppLanguage
  colorMode: string
  fontScale: string
  dockSide: 'left' | 'right'
}
type Action =
  | 'retry'
  | 'retryMany'
  | 'cancelBatch'
  | 'clearHold'
  | 'dismiss'
  | 'dismissFinished'
  | 'locate'
  | 'close'
  | 'toggleSide'
type Message =
  | { type: 'ready' }
  | { type: 'snapshot'; data: Snapshot }
  | {
      type: 'action'
      action: Action
      accountId?: string
      accountIds?: string[]
      id: number
    }
  | { type: 'result'; id: number; error?: string }

const CHANNEL = 'autologin-login-status-window'
// 依次执行窗口创建和销毁，避免快速切换时异步命令乱序。
let windowCommand = Promise.resolve()

function setWindowVisible(visible: boolean, side: 'left' | 'right'): Promise<void> {
  const next = windowCommand
    .catch(() => undefined)
    .then(() => invoke<void>('set_login_status_visible', { visible, side }))
  windowCommand = next
  return next
}

export function useLoginStatusWindow(options: {
  open: boolean
  statuses: AccountLoginStatus[]
  batchState: LoginBatchState | null
  batchActive: boolean
  failureThreshold: number
  language: AppLanguage
  onClose: () => void
  onRetry: (id: string) => Promise<void>
  onRetryMany: (ids: string[]) => Promise<void>
  onCancelBatch: () => Promise<void>
  onClearHold: (id: string) => Promise<void>
  onDismiss: (id: string) => Promise<void>
  onDismissFinished: () => Promise<void>
  onLocate: (id: string) => void
}): void {
  const [side, setSide] = useState<'left' | 'right'>(() => {
    try {
      return localStorage.getItem('autologin.login-status.side') === 'left'
        ? 'left'
        : 'right'
    } catch {
      return 'right'
    }
  })
  const sideRef = useRef(side)
  sideRef.current = side
  const current = useRef(options)
  current.current = options
  const channel = useRef<BroadcastChannel | null>(null)

  const sendSnapshot = (): void => {
    const value = current.current
    const root = document.documentElement
    channel.current?.postMessage({
      type: 'snapshot',
      data: {
        statuses: value.statuses,
        batchState: value.batchState,
        batchActive: value.batchActive,
        failureThreshold: value.failureThreshold,
        language: value.language,
        colorMode: root.dataset.colorMode ?? 'light',
        fontScale: root.style.getPropertyValue('--al-font-scale'),
        dockSide: sideRef.current
      }
    } satisfies Message)
  }

  useEffect(() => {
    if (!isTauri()) return
    const bus = new BroadcastChannel(CHANNEL)
    channel.current = bus
    const observer = new MutationObserver(sendSnapshot)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-color-mode', 'style']
    })
    bus.onmessage = (event: MessageEvent<Message>) => {
      const message = event.data
      if (message.type === 'ready') {
        sendSnapshot()
        return
      }
      if (message.type !== 'action') return
      const handler = async (): Promise<void> => {
        const value = current.current
        switch (message.action) {
          case 'close':
            value.onClose()
            break
          case 'toggleSide':
            setSide((currentSide) => (currentSide === 'left' ? 'right' : 'left'))
            break
          case 'retry':
            await value.onRetry(message.accountId!)
            break
          case 'retryMany':
            await value.onRetryMany(message.accountIds ?? [])
            break
          case 'cancelBatch':
            await value.onCancelBatch()
            break
          case 'clearHold':
            await value.onClearHold(message.accountId!)
            break
          case 'dismiss':
            await value.onDismiss(message.accountId!)
            break
          case 'dismissFinished':
            await value.onDismissFinished()
            break
          case 'locate':
            value.onLocate(message.accountId!)
            break
        }
      }
      void handler().then(
        () => bus.postMessage({ type: 'result', id: message.id } satisfies Message),
        (error: unknown) =>
          bus.postMessage({
            type: 'result',
            id: message.id,
            error: error instanceof Error ? error.message : String(error)
          } satisfies Message)
      )
    }
    return () => {
      observer.disconnect()
      channel.current = null
      bus.close()
      void setWindowVisible(false, sideRef.current).catch((error: unknown) =>
        console.error(error)
      )
    }
  }, [])

  useEffect(() => {
    if (isTauri()) sendSnapshot()
  }, [
    options.statuses,
    options.batchState,
    options.batchActive,
    options.failureThreshold,
    options.language,
    options.open,
    side
  ])

  useEffect(() => {
    if (!isTauri()) return
    try {
      localStorage.setItem('autologin.login-status.side', side)
    } catch {
      // 存储不可用时仍可切换。
    }
    void setWindowVisible(options.open, side).catch((error: unknown) => {
      console.error(error)
      if (options.open) current.current.onClose()
    })
  }, [options.open, side])
}

export function LoginStatusWindow(): React.JSX.Element {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null)
  const channel = useRef<BroadcastChannel | null>(null)
  const pending = useRef(
    new Map<number, { resolve: () => void; reject: (error: Error) => void }>()
  )
  const sequence = useRef(0)

  useEffect(() => {
    document.body.classList.add('login-status-window')
    const bus = new BroadcastChannel(CHANNEL)
    channel.current = bus
    bus.onmessage = (event: MessageEvent<Message>) => {
      const message = event.data
      if (message.type === 'snapshot') {
        setSnapshot(message.data)
        const root = document.documentElement
        if (root.dataset.colorMode !== message.data.colorMode) {
          root.dataset.colorMode = message.data.colorMode
        }
        const scale = message.data.fontScale || '1'
        if (root.style.getPropertyValue('--al-font-scale') !== scale) {
          root.style.setProperty('--al-font-scale', scale)
        }
      } else if (message.type === 'result') {
        const request = pending.current.get(message.id)
        if (!request) return
        pending.current.delete(message.id)
        if (message.error) request.reject(new Error(message.error))
        else request.resolve()
      }
    }
    bus.postMessage({ type: 'ready' } satisfies Message)
    return () => {
      channel.current = null
      bus.close()
      document.body.classList.remove('login-status-window')
      for (const request of pending.current.values()) {
        request.reject(new Error('Window closed'))
      }
      pending.current.clear()
    }
  }, [])

  const action = (
    name: Action,
    payload: { accountId?: string; accountIds?: string[] } = {}
  ): Promise<void> =>
    new Promise((resolve, reject) => {
      const bus = channel.current
      if (!bus) {
        reject(new Error('Window is not ready'))
        return
      }
      const id = ++sequence.current
      pending.current.set(id, { resolve, reject })
      bus.postMessage({
        type: 'action',
        action: name,
        accountId: payload.accountId,
        accountIds: payload.accountIds,
        id
      } satisfies Message)
    })

  if (!snapshot) return <></>
  const tr = (
    zh: string,
    en: string,
    tw: string,
    variables?: Record<string, string | number>
  ): string => translate(snapshot.language, zh, en, tw, variables)
  return (
    <LoginStatusRail
      open
      drawerMode={false}
      statuses={snapshot.statuses}
      batchState={snapshot.batchState}
      batchActive={snapshot.batchActive}
      failureThreshold={snapshot.failureThreshold}
      tr={tr}
      locale={snapshot.language === 'en' ? 'en-US' : snapshot.language}
      onOpenChange={() => void action('close').catch(() => undefined)}
      onRetry={(id) => action('retry', { accountId: id })}
      onRetryMany={(ids) => action('retryMany', { accountIds: ids })}
      onCancelBatch={() => action('cancelBatch')}
      onClearManualHold={(id) => action('clearHold', { accountId: id })}
      onDismissStatus={(id) => action('dismiss', { accountId: id })}
      onDismissFinished={() => action('dismissFinished')}
      onLocate={(id) => void action('locate', { accountId: id }).catch(() => undefined)}
      dockSide={snapshot.dockSide}
      onToggleDockSide={() => void action('toggleSide').catch(() => undefined)}
    />
  )
}
