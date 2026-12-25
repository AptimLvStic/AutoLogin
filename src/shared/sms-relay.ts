export const SMS_RELAY_PORT = 47653
export const SMS_RELAY_PATH = '/sms-code'
export const SMS_RELAY_CODE_TTL_MS = 120_000
export const SMS_RELAY_MAX_CODES = 8
export const SMS_RELAY_MAX_BODY_BYTES = 512
export const SMS_RELAY_FAILURES = [400, 401, 404, 413, 415, 423] as const
export type SmsRelayFailure = (typeof SMS_RELAY_FAILURES)[number]

export interface SmsRelayEntry {
  id: string
  source: string
  sender?: string
  receivedAt: number
  expiresAt: number
}

export interface SmsRelayState {
  enabled: boolean
  listening: boolean
  port: number | null
  entries: SmsRelayEntry[]
  keyRecoverable?: boolean
  lastReceivedAt?: number
  listenerError?: 'EADDRINUSE' | 'EACCES' | 'UNKNOWN'
  failures?: Partial<Record<SmsRelayFailure, { count: number; lastAt: number }>>
}
