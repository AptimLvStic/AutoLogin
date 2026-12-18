import React, { type Dispatch, type SetStateAction } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { PageSizePicker } from './PageSizePicker'
import { accountPageItems } from './account-list-model'

export type AccountPageSize = 10 | 20 | 50 | 100 | 200
export const ACCOUNT_PAGE_SIZES: AccountPageSize[] = [10, 20, 50, 100, 200]

export function AccountPagination({
  view, count, accountPageSize, setAccountPageSize, currentAccountPage,
  accountPageCount, setAccountPage, tr
}: {
  view: 'accounts' | 'bookmarks'
  count: number
  accountPageSize: AccountPageSize
  setAccountPageSize: Dispatch<SetStateAction<AccountPageSize>>
  currentAccountPage: number
  accountPageCount: number
  setAccountPage: Dispatch<SetStateAction<number>>
  tr: (zhCN: string, en: string, zhTW: string, variables?: Record<string, string | number>) => string
}): React.JSX.Element {
  return (
    <>
      <span aria-live="polite">
        {tr(
          view === 'bookmarks' ? '共 {count} 个书签' : '共 {count} 个账号',
          view === 'bookmarks' ? '{count} bookmarks' : '{count} accounts',
          view === 'bookmarks' ? '共 {count} 個書籤' : '共 {count} 個帳號',
          { count }
        )}
      </span>
      <div className="account-pagination__controls">
        <PageSizePicker
          ariaLabel={tr('账号每页条数', 'Accounts per page', '帳號每頁筆數')}
          value={accountPageSize}
          options={ACCOUNT_PAGE_SIZES}
          onChange={(nextPageSize) => setAccountPageSize(nextPageSize as AccountPageSize)}
        />
        <div className="account-pagination__nav">
          <button
            type="button"
            className="icon-button icon-button--small"
            onClick={() => setAccountPage((value) => Math.max(1, value - 1))}
            disabled={currentAccountPage <= 1}
            aria-label={tr('上一页', 'Previous page', '上一頁')}
          >
            <ChevronLeft size={16} />
          </button>
          {accountPageCount > 1 && (
            <nav className="account-pagination__pages" aria-label={tr('分页', 'Pagination', '分頁')}>
              {accountPageItems(currentAccountPage, accountPageCount).map((item, index) =>
                item === 'gap' ? (
                  <span key={`gap-${index}`} className="account-pagination__gap" aria-hidden="true">…</span>
                ) : (
                  <button
                    key={item}
                    type="button"
                    className={`account-pagination__page${item === currentAccountPage ? ' is-active' : ''}`}
                    onClick={() => setAccountPage(item)}
                    aria-current={item === currentAccountPage ? 'page' : undefined}
                  >
                    {item}
                  </button>
                )
              )}
            </nav>
          )}
          <button
            type="button"
            className="icon-button icon-button--small"
            onClick={() => setAccountPage((value) => Math.min(accountPageCount, value + 1))}
            disabled={currentAccountPage >= accountPageCount}
            aria-label={tr('下一页', 'Next page', '下一頁')}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </>
  )
}
