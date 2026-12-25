import { useEffect, useRef, useState } from 'react'
import { invoke, isTauri } from '@tauri-apps/api/core'
import type {
  AccountLoginStatus,
  AppLanguage,
  LoginBatchState,
  TrialProgress
} from '@shared/types'
import { translate } from '../i18n'
import type { SmsRelayState } from '@shared/sms-relay'
import { LoginStatusRail, type RecordingRailState, type RecordingRailAction } from './LoginStatusRail'

type Snapshot = {
  smsState?: SmsRelayState
  statuses: AccountLoginStatus[]
  recordingState?: RecordingRailState | null
  trialProgress?: TrialProgress | null
  batchState: LoginBatchState | null
  batchActive: boolean
  failureThreshold: number
  language: AppLanguage
  colorMode: string
  fontScale: string
  accountHosts: Record<string, string>
}
type Action =
  | 'copySms'
  | 'retrySms'
  | 'openSmsSettings'
  | 'retry'
  | 'retryMany'
  | 'cancelBatch'
  | 'clearHold'
  | 'dismiss'
  | 'dismissFinished'
  | 'dismissTrial'
  | 'locate'
  | 'focusPage'
  | 'confirmComplete'
  | 'recording'
  | 'close'
type Message =
  | { type: 'ready' }
  | { type: 'snapshot'; data: Snapshot }
  | {
      type: 'action'
      action: Action
      accountId?: string
      accountIds?: string[]
      recordingAction?: RecordingRailAction
      trialStartedAt?: TrialProgress['report']['startedAt']
      id: number
    }
  | { type: 'result'; id: number; error?: string }

const CHANNEL = 'autologin-login-status-window'
// 依次执行窗口创建和销毁，避免快速切换时异步命令乱序。
let windowCommand = Promise.resolve()

function setWindowVisible(visible: boolean): Promise<void> {
  const next = windowCommand
    .catch(() => undefined)
    .then(() => invoke<void>('set_login_status_visible', { visible }))
  windowCommand = next
  return next
}

export function useLoginStatusWindow(options: {
  open: boolean
  smsState?: SmsRelayState
  onCopySms?: (id: string) => Promise<void>
  onRetrySms?: () => Promise<void>
  onOpenSmsSettings?: () => void
  statuses: AccountLoginStatus[]
  recordingState?: RecordingRailState | null
  trialProgress?: TrialProgress | null
  onRecordingAction?: (action: RecordingRailAction) => Promise<void>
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
  onDismissTrial: (startedAt: TrialProgress['report']['startedAt']) => Promise<void>
  onLocate: (id: string) => void
  onFocusPage: (id: string) => Promise<void>
  onConfirmComplete: (id: string) => Promise<void>
  accountHosts: Record<string, string>
}): void {
  const current = useRef(options)
  current.current = options
  const channel = useRef<BroadcastChannel | null>(null)

  const sendSnapshot = (): void => {
    const value = current.current
    const root = document.documentElement
    channel.current?.postMessage({
      type: 'snapshot',
      data: {
        smsState: value.smsState,
        statuses: value.statuses,
        recordingState: value.recordingState,
        trialProgress: value.trialProgress,
        batchState: value.batchState,
        batchActive: value.batchActive,
        failureThreshold: value.failureThreshold,
        language: value.language,
        colorMode: root.dataset.colorMode ?? 'light',
        fontScale: root.style.getPropertyValue('--al-font-scale'),
        accountHosts: value.accountHosts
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
          case 'copySms':
            if (!value.onCopySms || !value.smsState?.entries.some((entry) => entry.id === message.accountId)) {
              throw new Error('SMS code unavailable')
            }
            await value.onCopySms(message.accountId!)
            break
          case 'retrySms':
            if (!value.onRetrySms || !value.smsState?.enabled || value.smsState.listening) throw new Error('SMS listener retry unavailable')
            await value.onRetrySms()
            break
          case 'openSmsSettings':
            if (value.smsState?.enabled === false) value.onOpenSmsSettings?.()
            break
          case 'close':
            value.onClose()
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
          case 'dismissTrial':
            if (message.trialStartedAt !== undefined) await value.onDismissTrial(message.trialStartedAt)
            break
          case 'locate':
            value.onLocate(message.accountId!)
            break
          case 'focusPage':
            await value.onFocusPage(message.accountId!)
            break
          case 'confirmComplete':
            await value.onConfirmComplete(message.accountId!)
            break
          case 'recording':
            if (!value.onRecordingAction || !message.recordingAction) throw new Error('Recording action unavailable')
            await value.onRecordingAction(message.recordingAction)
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
      void setWindowVisible(false).catch((error: unknown) =>
        console.error(error)
      )
    }
  }, [])

  useEffect(() => {
    if (isTauri()) sendSnapshot()
  }, [
    options.statuses,
    options.smsState,
    options.recordingState,
    options.trialProgress,
    options.batchState,
    options.batchActive,
    options.failureThreshold,
    options.language,
    options.accountHosts,
    options.open
  ])

  useEffect(() => {
    if (!isTauri()) return
    void setWindowVisible(options.open).catch((error: unknown) => {
      console.error(error)
      if (options.open) current.current.onClose()
    })
  }, [options.open])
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
    payload: { accountId?: string; accountIds?: string[]; recordingAction?: RecordingRailAction; trialStartedAt?: TrialProgress['report']['startedAt'] } = {}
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
        recordingAction: payload.recordingAction,
        trialStartedAt: payload.trialStartedAt,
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
      smsState={snapshot.smsState}
      onCopySms={(id) => action('copySms', { accountId: id })}
      onRetrySms={() => action('retrySms')}
      onOpenSmsSettings={() => action('openSmsSettings')}
      statuses={snapshot.statuses}
      recordingState={snapshot.recordingState}
      trialProgress={snapshot.trialProgress}
      onRecordingAction={(recordingAction) => action('recording', { recordingAction })}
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
      onDismissTrial={(trialStartedAt) => action('dismissTrial', { trialStartedAt })}
      onLocate={(id) => void action('locate', { accountId: id }).catch(() => undefined)}
      onFocusPage={(id) => action('focusPage', { accountId: id })}
      onConfirmComplete={(id) => action('confirmComplete', { accountId: id })}
      accountHosts={snapshot.accountHosts}
    />
  )
}
