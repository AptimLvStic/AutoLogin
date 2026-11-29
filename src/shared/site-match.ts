import type { AccountWithSite } from './types'
import { safeOrigin } from './url'

/** 站点认得的来源：登录地址 + 允许的来源。 */
function siteOrigins(account: AccountWithSite): string[] {
  const origins = new Set<string>()
  const add = (value: string | undefined): void => {
    if (!value) return
    const origin = safeOrigin(value) || safeOrigin(`https://${value.replace(/^\/+/, '')}`)
    if (origin) origins.add(origin.toLowerCase())
  }
  add(account.site.startUrl)
  for (const allowed of account.site.allowedOrigins ?? []) add(allowed)
  return [...origins]
}

/** 只差一个 www 前缀的地址算同一处：站点里常填 feishu.cn，地址栏却是 www.feishu.cn。 */
function sameHost(origin: string, candidate: string): boolean {
  if (origin === candidate) return true
  try {
    const left = new URL(origin)
    const right = new URL(candidate)
    return (
      left.port === right.port &&
      left.protocol === right.protocol &&
      stripWww(left.hostname) === stripWww(right.hostname)
    )
  } catch {
    return false
  }
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, '')
}

function matches(origin: string, account: AccountWithSite): boolean {
  return siteOrigins(account).some((candidate) => sameHost(origin, candidate))
}

/**
 * 一个站点底下常常存着好几个账号（同一个地址换着登）。这里把对上的账号
 * 全部挑出来，最近用过的排在最前面；浮条菜单靠它在一个站点多个账号之间切换。
 */
export function matchAccountsForUrl(
  url: string,
  accounts: readonly AccountWithSite[]
): AccountWithSite[] {
  const origin = safeOrigin(url).toLowerCase()
  if (!origin) return []
  return accounts
    .filter((account) => matches(origin, account))
    .sort((left, right) =>
      (right.lastUsedAt ?? '').localeCompare(left.lastUsedAt ?? '')
    )
}

/**
 * 从当前网页地址里挑出该用哪个账号：先按地址对上站点，多个命中时优先
 * 最近用过的那个。对不上就返回 null，浮条保持空态。
 */
export function matchAccountForUrl(
  url: string,
  accounts: readonly AccountWithSite[]
): AccountWithSite | null {
  return matchAccountsForUrl(url, accounts)[0] ?? null
}
