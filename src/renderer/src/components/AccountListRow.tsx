import { forwardRef, memo, useRef } from 'react'
import { ArrowUpRight, Check, Globe2, MoreHorizontal, Pencil } from 'lucide-react'
import type { AccountWithSite } from '@shared/types'
import { InfoTip } from './InfoTip'
import { OtpLiveCode } from './OtpLiveCode'
import { SiteMark } from './SiteMark'

type Translate = (zhCN: string, en: string, zhTW: string, variables?: Record<string, string | number>) => string
type AccountColumnKey = 'username' | 'group' | 'updated' | 'url'
type AccountColumnResizeKey = 'site' | AccountColumnKey | 'actions'

export function siteDomain(startUrl: string): string {
  try {
    return new URL(startUrl).hostname.replace(/^www\./i, '')
  } catch {
    return startUrl.replace(/^https?:\/\//i, '').split('/')[0] ?? startUrl
  }
}

export function accountColumnOrderStyle(
  columnOrder: readonly AccountColumnKey[],
  key: AccountColumnResizeKey
): number {
  if (key === 'site') return 1
  if (key === 'actions') return columnOrder.length + 2
  const index = columnOrder.indexOf(key)
  return index < 0 ? columnOrder.length + 1 : index + 2
}

export function displayGroup(account: AccountWithSite, tr: Translate): string {
  // 列表只展示路径末段（如「厂商 / R&D」→「R&D」）；完整路径由分组树表达。
  const path = account.site.group?.trim()
  if (!path) return tr('未分组', 'Ungrouped', '未分組')
  const segments = path.split('/').map((segment) => segment.trim()).filter(Boolean)
  return segments[segments.length - 1] ?? path
}

export const SelectionCheckbox = forwardRef<
  HTMLInputElement,
  {
    checked: boolean
    label: string
    onChange: (shiftKey: boolean) => void
    disabled?: boolean
  }
>(function SelectionCheckbox({ checked, label, onChange, disabled }, ref): React.JSX.Element {
  return (
    <label
      className={`selection-checkbox${checked ? ' is-checked' : ''}`}
      onClick={(event) => event.stopPropagation()}
    >
      <input
        ref={ref}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) =>
          onChange(Boolean((event.nativeEvent as MouseEvent).shiftKey))
        }
        aria-label={label}
      />
      <span aria-hidden="true">
        <Check size={12} />
      </span>
    </label>
  )
})

function RowHighlight({ text, query }: { text: string; query: string }): React.JSX.Element {
  const needle = query.trim().toLowerCase()
  if (!needle) return <>{text}</>
  const index = text.toLowerCase().indexOf(needle)
  if (index < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, index)}
      <mark className="row-highlight">{text.slice(index, index + needle.length)}</mark>
      {text.slice(index + needle.length)}
    </>
  )
}

// PERF-09：账号行是列表里最热的组件，导出成 memo 组件；配合下面 useCallback 化的
// tr / formatLastUsed，翻页与勾选时未变化的行不再重新渲染。
export const AccountListRow = memo(function AccountListRowInner({
  account,
  bookmark,
  checked,
  index,
  tr,
  query = '',
  visibleColumns,
  columnOrder,
  formatLastUsed,
  onToggleSelection,
  onShiftSelect,
  onEdit,
  onContextMenu,
  onKeyboardMenu,
  onMore,
  onLogin,
  onCopyOtp,
  showAccountOtp,
  recorded = false,
  showCompleteAction = false
}: {
  account: AccountWithSite
  bookmark: boolean
  checked: boolean
  index: number
  tr: Translate
  query?: string
  visibleColumns: Set<AccountColumnKey>
  columnOrder: AccountColumnKey[]
  formatLastUsed: (value?: string) => string
  onToggleSelection?: (shiftKey: boolean) => void
  onShiftSelect?: () => void
  onEdit: () => void
  onContextMenu: (event: React.MouseEvent<HTMLElement>) => void
  onKeyboardMenu?: (x: number, y: number) => void
  onMore: (event: React.MouseEvent<HTMLButtonElement>) => void
  onLogin: () => void
  onCopyOtp?: () => void
  showAccountOtp: boolean
  recorded?: boolean
  showCompleteAction?: boolean
}): React.JSX.Element {
  const actionLabel = bookmark
    ? tr('访问', 'Visit', '造訪')
    : showCompleteAction
      ? tr('补全', 'Complete', '補全')
      : tr('登录', 'Sign in', '登入')
  const rowClickHandledRef = useRef(false)

  return (
    <article
      tabIndex={0}
      data-account-id={account.id}
      aria-label={tr(
        `账号 ${account.site.name}${account.username ? ` · ${account.username}` : ''}`,
        `Account ${account.site.name}${account.username ? ` · ${account.username}` : ''}`,
        `帳號 ${account.site.name}${account.username ? ` · ${account.username}` : ''}`
      )}
      onKeyDown={(event) => {
        if (event.target !== event.currentTarget) return
        if (event.key === 'Enter') {
          event.preventDefault()
          onEdit()
          return
        }
        if (event.key === ' ') {
          event.preventDefault()
          onToggleSelection?.(event.shiftKey)
          return
        }
        if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
          event.preventDefault()
          const rect = event.currentTarget.getBoundingClientRect()
          onKeyboardMenu?.(rect.left + 24, rect.top + rect.height / 2)
          return
        }
        if (
          event.key === 'ArrowUp' ||
          event.key === 'ArrowDown' ||
          event.key === 'Home' ||
          event.key === 'End'
        ) {
          const list = event.currentTarget.parentElement
          const rows = Array.from(
            list?.querySelectorAll<HTMLElement>('.account-row') ?? []
          )
          if (rows.length < 2) return
          const current = rows.indexOf(event.currentTarget)
          const next =
            event.key === 'Home'
              ? rows[0]
              : event.key === 'End'
                ? rows[rows.length - 1]
                : rows[current + (event.key === 'ArrowDown' ? 1 : -1)]
          if (!next || next === event.currentTarget) return
          event.preventDefault()
          next.focus()
        }
      }}
      className={`account-row${checked ? ' is-selected' : ''}${
        account.site.needsReview ? ' needs-review' : ''
      }${account.needsSecret ? ' needs-secret' : ''}`}
      style={{ '--row-index': Math.min(index, 8) } as React.CSSProperties}
      onDoubleClick={(event) => {
        if (event.target instanceof Element && event.target.closest('button, input, label')) {
          return
        }
        if (rowClickHandledRef.current) {
          rowClickHandledRef.current = false
          onToggleSelection?.(false)
        }
        onEdit()
      }}
      onClick={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest('button, input, label')
        ) {
          rowClickHandledRef.current = false
          return
        }
        if (event.detail > 1) {
          return
        }
        event.preventDefault()
        rowClickHandledRef.current = true
        onToggleSelection?.(event.shiftKey)
      }}
      onContextMenu={onContextMenu}
    >
      <SelectionCheckbox
        checked={checked}
        label={tr(
          `选择站点 ${account.site.name}`,
          `Select ${account.site.name}`,
          `選擇站點 ${account.site.name}`
        )}
        onChange={(shiftKey) => onToggleSelection?.(shiftKey)}
      />
      <div
        className="account-identity"
        data-column-key="site"
        style={{ order: accountColumnOrderStyle(columnOrder, 'site') }}
      >
        <SiteMark site={account.site} />
        <div>
          <div className="account-name-line">
            <strong>
              <RowHighlight text={account.site.name} query={query} />
            </strong>
            {(account.site.needsReview || account.needsUsername || account.needsSecret) && (
              <InfoTip bubbleClassName="account-status-tip">
                <span className="account-status-tip__row">
                  <span className="account-status-dot" aria-hidden="true" />
                  <span className="account-status-tip__text">
                    {[
                      account.site.needsReview &&
                        tr('缺少登录地址', 'No sign-in URL', '缺少登入位址'),
                      account.needsUsername &&
                        tr('缺少用户名', 'No username', '缺少使用者名稱'),
                      account.needsSecret &&
                        tr('缺少密码', 'No password', '缺少密碼')
                    ]
                      .filter(Boolean)
                      .join(
                        tr(' · ', ' · ', ' · ')
                      )}
                  </span>
                </span>
              </InfoTip>
            )}
            {account.hasOtp && onCopyOtp && (
              <OtpLiveCode
                target={{ accountId: account.id }}
                onCopy={onCopyOtp}
                masked={!showAccountOtp}
                className="account-otp-badge"
                ariaLabel={tr('复制两步验证动态码', 'Copy two-factor code', '複製兩步驟驗證動態碼')}
              />
            )}

          </div>
          <small className="account-site-domain">
            <span className="account-site-domain__text">
              {account.site.startUrl
                ? siteDomain(account.site.startUrl)
                : '—'}
            </span>
            {recorded && (
              <span
                className="account-needs-badge is-recorded"
              >
                <Check size={10} aria-hidden="true" />
                {tr('已录制', 'Recorded', '已錄製')}
              </span>
            )}
          </small>
        </div>
      </div>
      <div
        className={`account-username${
          visibleColumns.has('username') ? '' : ' is-column-hidden'
        }`}
        data-column-key="username"
        style={{ order: accountColumnOrderStyle(columnOrder, 'username') }}
      >
        <strong className={account.needsUsername ? 'is-placeholder' : ''}>
          {account.needsUsername ? (
            '—'
          ) : (
            <RowHighlight text={account.username} query={query} />
          )}
        </strong>
      </div>
      <div
        className={`account-group-cell${
          visibleColumns.has('group') ? '' : ' is-column-hidden'
        }`}
        data-column-key="group"
        style={{ order: accountColumnOrderStyle(columnOrder, 'group') }}
      >
        <span>{displayGroup(account, tr)}</span>
      </div>
      <time
        className={`account-updated${
          visibleColumns.has('updated') ? '' : ' is-column-hidden'
        }`}
        data-column-key="updated"
        style={{ order: accountColumnOrderStyle(columnOrder, 'updated') }}
        dateTime={account.updatedAt}
      >
        {formatLastUsed(account.updatedAt)}
      </time>
      <div
        className={`account-site-url${
          visibleColumns.has('url') ? '' : ' is-column-hidden'
        }`}
        data-column-key="url"
        style={{ order: accountColumnOrderStyle(columnOrder, 'url') }}
      >
        {account.site.startUrl}
      </div>
      <div
        className="account-actions"
        data-column-key="actions"
        style={{ order: accountColumnOrderStyle(columnOrder, 'actions') }}
      >
        <button
          className="row-login-button"
          onClick={(event) => {
            event.stopPropagation()
            onLogin()
          }}
          aria-label={actionLabel}
          title={actionLabel}
        >
          {bookmark ? (
            <Globe2 size={15} />
          ) : showCompleteAction ? (
            <Pencil size={15} />
          ) : null}
          <span>{actionLabel}</span>
          <ArrowUpRight size={15} />
        </button>
        <button
          type="button"
          className="row-more-button"
          onClick={(event) => {
            event.stopPropagation()
            onMore(event)
          }}
          aria-label={tr('更多操作', 'More actions', '更多操作')}
          title={tr('更多操作', 'More actions', '更多操作')}
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
    </article>
  )
})
