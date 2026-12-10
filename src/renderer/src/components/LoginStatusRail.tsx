import { AlertTriangle, CheckCircle2, CircleDashed, LoaderCircle, RotateCcw, UserRound } from 'lucide-react'
import type { AccountLoginState, AccountLoginStatus } from '@shared/types'

interface LoginStatusRailProps {
  statuses: AccountLoginStatus[]
  batchActive: boolean
  tr: (zhCN: string, en: string, zhTW: string) => string
  onRetry: (accountId: string) => Promise<void>
  onClearManualHold: (accountId: string) => Promise<void>
}

const STATE_META: Record<
  AccountLoginState,
  {
    label: [string, string, string]
    tone: 'ok' | 'warn' | 'danger' | 'busy' | 'idle'
    Icon: typeof CheckCircle2
  }
> = {
  authenticated: {
    label: ['已登录', 'Signed in', '已登入'],
    tone: 'ok',
    Icon: CheckCircle2
  },
  failed: {
    label: ['失败', 'Failed', '失敗'],
    tone: 'danger',
    Icon: AlertTriangle
  },
  needs_action: {
    label: ['需人工', 'Needs you', '需人工'],
    tone: 'warn',
    Icon: UserRound
  },
  filling: {
    label: ['填充中', 'Filling', '填充中'],
    tone: 'busy',
    Icon: LoaderCircle
  },
  submitting: {
    label: ['提交中', 'Submitting', '提交中'],
    tone: 'busy',
    Icon: LoaderCircle
  },
  opening: {
    label: ['打开中', 'Opening', '開啟中'],
    tone: 'busy',
    Icon: LoaderCircle
  },
  queued: {
    label: ['排队中', 'Queued', '排隊中'],
    tone: 'idle',
    Icon: CircleDashed
  },
  idle: {
    label: ['未登录', 'Not signed in', '未登入'],
    tone: 'idle',
    Icon: CircleDashed
  }
}

const RUNNING_STATES: AccountLoginState[] = ['queued', 'opening', 'filling', 'submitting']

/** 账号页右侧的实时登录状态栏：跨批次显示每个账号最近一次结果。 */
export function LoginStatusRail({
  statuses,
  batchActive,
  tr,
  onRetry,
  onClearManualHold
}: LoginStatusRailProps): React.JSX.Element {
  const total = statuses.length
  const held = statuses.filter((item) => item.manualHold)
  const needsAction = statuses.filter((item) => item.state === 'needs_action')
  const failed = statuses.filter((item) => !item.manualHold && item.state === 'failed')
  const running = statuses.filter((item) => RUNNING_STATES.includes(item.state))
  const signedIn = statuses.filter((item) => item.state === 'authenticated')
  const resolved = statuses.filter(
    (item) => item.state === 'authenticated' || item.state === 'failed' || item.state === 'needs_action'
  ).length
  const percent = total > 0 ? Math.round((resolved / total) * 100) : 0
  const manualCount = new Set([...held, ...needsAction].map((item) => item.accountId)).size

  return (
    <aside
      className={`login-status-rail${batchActive ? ' is-running' : ''}`}
      aria-label={tr('登录状态', 'Login status', '登入狀態')}
    >
      <header className="login-status-rail__head">
        <div className="login-status-rail__head-row">
          <h2>{tr('登录状态', 'Login status', '登入狀態')}</h2>
          <span className="login-status-rail__progress-text">
            {total > 0
              ? tr(`${resolved} / ${total} 有结论`, `${resolved} / ${total} resolved`, `${resolved} / ${total} 有結論`)
              : tr('暂无记录', 'No records', '暫無記錄')}
          </span>
        </div>
        <div
          className="login-status-rail__progress"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent}
          aria-label={tr('登录结论进度', 'Resolved progress', '登入結論進度')}
        >
          <span className="login-status-rail__progress-fill" style={{ width: `${percent}%` }} />
        </div>
        <div className="login-status-rail__stats">
          <span className="login-status-rail__stat">
            <i className="login-status-rail__dot" aria-hidden="true" />
            {tr('全部', 'All', '全部')} {total}
          </span>
          <span className="login-status-rail__stat login-status-rail__stat--busy">
            <i className="login-status-rail__dot" aria-hidden="true" />
            {tr('进行中', 'Running', '進行中')} {running.length}
          </span>
          <span className="login-status-rail__stat login-status-rail__stat--warn">
            <i className="login-status-rail__dot" aria-hidden="true" />
            {tr('需人工', 'Needs you', '需人工')} {manualCount}
          </span>
          <span className="login-status-rail__stat login-status-rail__stat--danger">
            <i className="login-status-rail__dot" aria-hidden="true" />
            {tr('失败', 'Failed', '失敗')} {failed.length}
          </span>
          <span className="login-status-rail__stat login-status-rail__stat--ok">
            <i className="login-status-rail__dot" aria-hidden="true" />
            {tr('已登录', 'Signed in', '已登入')} {signedIn.length}
          </span>
        </div>
        <p className="login-status-rail__hint">
          {tr(
            '每次批量登录后自动更新；连续 3 次未成功转人工',
            'Updates after each batch run; 3 failures in a row hand it to you',
            '每次批次登入後自動更新；連續 3 次未成功轉人工'
          )}
        </p>
      </header>
      {total === 0 ? (
        <p className="login-status-rail__empty">
          {tr(
            '还没有登录记录。在左侧选中账号批量登录后，这里会实时显示状态。',
            'No login records yet. Run a batch login and the live status shows up here.',
            '尚無登入記錄。在左側選取帳號批次登入後，這裡會即時顯示狀態。'
          )}
        </p>
      ) : (
        <ul className="login-status-rail__list">
          {statuses.map((status) => {
            const meta = STATE_META[status.state] ?? STATE_META.idle
            const showManualActions = status.manualHold
            return (
              <li
                key={status.accountId}
                className={`login-status-rail__item login-status-rail__item--${meta.tone}${
                  status.manualHold ? ' is-held' : ''
                }`}
              >
                <span className={`login-status-rail__status-icon login-status-rail__status-icon--${meta.tone}`}>
                  <meta.Icon
                    size={14}
                    className={meta.tone === 'busy' ? 'login-status-rail__spinner' : undefined}
                    aria-hidden="true"
                  />
                </span>
                <div className="login-status-rail__item-body">
                  <div className="login-status-rail__item-line">
                    <span className="login-status-rail__name" title={status.accountLabel}>
                      {status.accountLabel || tr('未命名账号', 'Unnamed account', '未命名帳號')}
                    </span>
                    <span className="login-status-rail__meta" title={[status.siteName, status.groupName].filter(Boolean).join(' · ')}>
                      {[status.siteName, status.groupName].filter(Boolean).join(' · ') || '—'}
                    </span>
                  </div>
                  <p className={`login-status-rail__state login-status-rail__state--${meta.tone}`}>
                    {tr(...meta.label)}
                  </p>
                  {status.message ? (
                    <p className="login-status-rail__message" title={status.message}>
                      {status.message}
                    </p>
                  ) : null}
                  {status.consecutiveFailures > 0 && !status.manualHold ? (
                    <p className="login-status-rail__streak">
                      {tr(
                        `连续失败 ${status.consecutiveFailures}/3，再失败 ${Math.max(0, 3 - status.consecutiveFailures)} 次转人工`,
                        `${status.consecutiveFailures}/3 failures in a row, ${Math.max(0, 3 - status.consecutiveFailures)} more before handing to you`,
                        `連續失敗 ${status.consecutiveFailures}/3，再失敗 ${Math.max(0, 3 - status.consecutiveFailures)} 次轉人工`
                      )}
                    </p>
                  ) : null}
                  {showManualActions ? (
                    <div className="login-status-rail__actions">
                      <button
                        type="button"
                        className="login-status-rail__action"
                        disabled={batchActive}
                        onClick={() => void onRetry(status.accountId)}
                        title={tr('重新自动登录', 'Retry automatic login', '重新自動登入')}
                      >
                        <RotateCcw size={12} />
                        {tr('重试', 'Retry', '重試')}
                      </button>
                      <button
                        type="button"
                        className="login-status-rail__action login-status-rail__action--ghost"
                        onClick={() => void onClearManualHold(status.accountId)}
                        title={tr(
                          '我已手动处理，恢复自动登录',
                          'I handled it manually, restore automatic login',
                          '我已手動處理，恢復自動登入'
                        )}
                      >
                        {tr('已处理', 'Handled', '已處理')}
                      </button>
                    </div>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </aside>
  )
}
