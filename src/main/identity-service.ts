import { randomUUID } from 'node:crypto'
import { DEFAULT_ACCOUNT_TAB_ID, type AccountWithSite, type IdentityCreateInput, type IdentityDeleteResult, type IdentityImportCandidate, type IdentityImportInput, type IdentityPlatform, type IdentityReferenceInput, type IdentityUpdateInput, type ReusableIdentity, type ReusableIdentityView, type Site, type StoredAccount, type VaultData } from '@shared/types'
import { normalizeIdentitySiteUrl } from '@shared/identity-login'
import { normalizeOtpSecret } from './totp'
import { recordCredentialSnapshot } from './credential-history'
import type { VaultManager } from './vault'

export function createIdentityService({ getVault, moveAccountsToTrash, toPublicAccount }: {
  getVault: () => VaultManager
  moveAccountsToTrash: (accountIds: string[]) => void
  toPublicAccount: (account: StoredAccount, site: Site) => AccountWithSite
}) {
  const IDENTITY_PLATFORM_NAMES: Record<IdentityPlatform, string> = {
    google: 'Google',
    github: 'GitHub',
    apple: 'Apple',
    microsoft: 'Microsoft',
    feishu: '飞书',
    custom: '自定义'
  }

  function resolveIdentityPlatformName(
    platform: IdentityPlatform,
    platformName?: string
  ): string {
    const custom = platformName?.trim()
    if (custom) return custom.slice(0, 40)
    if (platform === 'custom') {
      throw new Error('请输入统一账号的平台名称')
    }
    return IDENTITY_PLATFORM_NAMES[platform]
  }

  function findIdentity(data: VaultData, identityId: string): ReusableIdentity {
    const identity = data.identities.find((entry) => entry.id === identityId)
    if (!identity) throw new Error('统一账号不存在')
    return identity
  }

  function identityReferenceCount(data: VaultData, identityId: string): number {
    return data.accounts.reduce(
      (total, account) => (account.identityId === identityId ? total + 1 : total),
      0
    )
  }

  function toIdentityView(identity: ReusableIdentity, data: VaultData): ReusableIdentityView {
    const { password: _password, otpSecret: _otpSecret, ...rest } = identity
    return {
      ...structuredClone(rest),
      hasOtp: Boolean(identity.otpSecret),
      referenceCount: identityReferenceCount(data, identity.id)
    }
  }

  function identitySortKey(identity: ReusableIdentity): string {
    return identity.lastUsedAt ?? identity.updatedAt
  }

  function listIdentities(_tabId?: string): ReusableIdentityView[] {
    // 统一账号是软件级的全局数据：不管当前在哪个数据库，设置页和账号抽屉都看同一张表。
    const vault = getVault()
    const data = vault.requireData()
    return data.identities
      .slice()
      .sort((a, b) => identitySortKey(b).localeCompare(identitySortKey(a)))
      .map((identity) => toIdentityView(identity, data))
  }

  /** 身份改密/改用户名后，把所有引用账号同步过去（账号自己也存一份值，读密码路径无需改动）。 */
  function syncIdentityToAccounts(
    data: VaultData,
    identity: ReusableIdentity,
    now: string
  ): number {
    let changed = 0
    for (const account of data.accounts) {
      if (account.identityId !== identity.id) continue
      if (
        account.username === identity.username &&
        account.password === identity.password
      ) {
        continue
      }
      recordCredentialSnapshot(account, now)
      account.username = identity.username
      account.password = identity.password
      account.needsUsername = !identity.username
      account.needsSecret = !identity.password
      account.credentialUpdatedAt = now
      account.updatedAt = now
      changed += 1
    }
    return changed
  }

  function syncIdentitiesAfterUnlock(): void {
    const vault = getVault()
    const data = vault.peekData()
    if (!data) return
    const now = new Date().toISOString()
    let changed = 0
    for (const identity of data.identities) {
      changed += syncIdentityToAccounts(data, identity, now)
    }
    // 统一账号被删掉时引用它的库可能正锁着，解锁后把这些悬空的引用清掉。
    const identityIds = new Set(data.identities.map((identity) => identity.id))
    for (const account of data.accounts) {
      if (!account.identityId || identityIds.has(account.identityId)) continue
      account.identityId = undefined
      changed += 1
    }
    if (changed > 0) {
      vault.save()
    }
  }

  async function createIdentity(input: IdentityCreateInput, accountIds: string[] = []): Promise<ReusableIdentityView> {
    const vault = getVault()
    const data = vault.requireData()
    const tabId = input.tabId ?? DEFAULT_ACCOUNT_TAB_ID
    const tab = data.tabs.find((entry) => entry.id === tabId)
    if (!tab) throw new Error('数据库不存在')
    if (tab.source === 'bookmarks') throw new Error('书签数据库不支持统一账号')
    const platformName = resolveIdentityPlatformName(input.platform, input.platformName)
    const siteUrl = normalizeIdentitySiteUrl(input.siteUrl ?? '')
    const otp = input.otpSecret?.trim()
      ? normalizeOtpSecret(input.otpSecret, input.otpConfig)
      : null
    const username = input.username.trim()
    if (!username) throw new Error('请输入统一账号的用户名')
    const duplicate = data.identities.find(
      (identity) =>
        identity.platformName === platformName &&
        identity.username === username
    )
    if (duplicate) {
      throw new Error(`统一账号已存在：${platformName} · ${username}`)
    }
    const now = new Date().toISOString()
    const identity: ReusableIdentity = {
      id: randomUUID(),
      tabId,
      platform: input.platform,
      platformName,
      username,
      password: input.password,
      enabled: input.enabled ?? true,
      createdAt: now,
      updatedAt: now,
      ...(siteUrl ? { siteUrl } : {}),
      ...(otp
        ? {
            otpSecret: otp.secret,
            otpIssuer: input.otpIssuer?.trim() || otp.issuer || platformName,
            otpConfig: otp.config
          }
        : {})
    }
    if (accountIds.length) {
      validateReferences(data, identity, accountIds)
      identity.lastUsedAt = now
    }
    await vault.commitIdentities([...data.identities, identity])
    if (accountIds.length) linkAccounts(data, identity, accountIds, now)
    vault.save()
    return toIdentityView(identity, data)
  }

  async function updateIdentity(
    identityId: string,
    patch: IdentityUpdateInput
  ): Promise<ReusableIdentityView> {
    const vault = getVault()
    const data = vault.requireData()
    const identity = structuredClone(findIdentity(data, identityId))
    const now = new Date().toISOString()
    if (patch.platform !== undefined || patch.platformName !== undefined) {
      const platform = patch.platform ?? identity.platform
      identity.platform = platform
      identity.platformName = resolveIdentityPlatformName(
        platform,
        patch.platformName ?? identity.platformName
      )
    }
    if (patch.username !== undefined) {
      const username = patch.username.trim()
      if (!username) throw new Error('请输入统一账号的用户名')
      identity.username = username
    }
    if (patch.password !== undefined) identity.password = patch.password
    if (patch.enabled !== undefined) identity.enabled = patch.enabled
    if (patch.siteUrl !== undefined) {
      const siteUrl = normalizeIdentitySiteUrl(patch.siteUrl)
      if (siteUrl) identity.siteUrl = siteUrl
      else delete identity.siteUrl
    }
    if (patch.otpSecret !== undefined) {
      const raw = patch.otpSecret.trim()
      if (!raw) {
        delete identity.otpSecret
        delete identity.otpIssuer
        delete identity.otpConfig
      } else {
        const otp = normalizeOtpSecret(raw, patch.otpConfig)
        identity.otpSecret = otp.secret
        identity.otpIssuer = patch.otpIssuer?.trim() || otp.issuer || identity.platformName
        identity.otpConfig = otp.config
      }
    }
    identity.updatedAt = now
    await vault.commitIdentities(data.identities.map((item) => item.id === identityId ? identity : item))
    syncIdentityToAccounts(data, identity, now)
    vault.save()
    return toIdentityView(identity, data)
  }

  async function removeIdentity(
    identityId: string,
    mode: 'keep' | 'remove'
  ): Promise<IdentityDeleteResult> {
    const vault = getVault()
    const data = vault.requireData()
    const identity = findIdentity(data, identityId)
    await vault.commitIdentities(data.identities.filter((entry) => entry.id !== identity.id))
    const referenced = data.accounts.filter((account) => account.identityId === identity.id)
    const now = new Date().toISOString()
    if (mode === 'remove' && referenced.length) {
      for (const account of referenced) {
        account.identityId = undefined
        account.updatedAt = now
      }
      moveAccountsToTrash(referenced.map((account) => account.id))
    } else {
      for (const account of referenced) {
        account.identityId = undefined
        account.updatedAt = now
      }
    }
    vault.save()
    return { mode, affectedAccounts: referenced.length }
  }

  function listIdentityCandidates(_tabId?: string): IdentityImportCandidate[] {
    const vault = getVault()
    const data = vault.requireData()
    const siteMap = new Map(data.sites.map((site) => [site.id, site]))
    const groups = new Map<string, IdentityImportCandidate>()
    for (const account of data.accounts) {
      if (account.identityId) continue
      const username = account.username.trim()
      if (!username) continue
      const site = siteMap.get(account.siteId)
      const key = `${username}\u0000${account.password}`
      const existing = groups.get(key)
      if (existing) {
        existing.accountIds.push(account.id)
        existing.accountCount = existing.accountIds.length
        continue
      }
      groups.set(key, {
        username,
        password: account.password,
        platformName: site?.name?.trim() || username,
        siteName: site?.name ?? '',
        accountIds: [account.id],
        accountCount: 1
      })
    }
    return [...groups.values()].sort((a, b) => b.accountCount - a.accountCount)
  }

  function importIdentity(input: IdentityImportInput): Promise<ReusableIdentityView> {
    return createIdentity(input, input.accountIds)
  }

  function validateReferences(data: VaultData, identity: ReusableIdentity, accountIds: string[]): void {
    if (!identity.enabled) throw new Error('统一账号已停用，不能新建引用')
    const ids = new Set(data.accounts.map((account) => account.id))
    if (accountIds.some((id) => !ids.has(id))) throw new Error('账号不存在')
  }

  async function applyIdentityToAccounts(input: IdentityReferenceInput): Promise<AccountWithSite[]> {
    const vault = getVault()
    const data = vault.requireData()
    const identity = findIdentity(data, input.identityId)
    validateReferences(data, identity, input.accountIds)
    const now = new Date().toISOString()
    await vault.commitIdentities(data.identities.map((item) =>
      item.id === identity.id ? { ...item, lastUsedAt: now } : item
    ))
    const result = linkAccounts(data, identity, input.accountIds, now)
    vault.save()
    return result
  }

  function linkAccounts(data: VaultData, identity: ReusableIdentity, accountIds: string[], now: string): AccountWithSite[] {
    const sites = new Map(data.sites.map((site) => [site.id, site]))
    const result: AccountWithSite[] = []
    for (const accountId of accountIds) {
      const account = data.accounts.find((entry) => entry.id === accountId)
      if (!account) throw new Error('账号不存在')
      if (
        account.username !== identity.username ||
        account.password !== identity.password
      ) {
        recordCredentialSnapshot(account, now)
      }
      account.identityId = identity.id
      account.username = identity.username
      account.password = identity.password
      account.needsUsername = !identity.username
      account.needsSecret = !identity.password
      account.credentialUpdatedAt = now
      account.updatedAt = now
      const site = sites.get(account.siteId)
      if (site) result.push(toPublicAccount(account, site))
    }
    return result
  }

  return { findIdentity, listIdentities, syncIdentitiesAfterUnlock, createIdentity, updateIdentity, removeIdentity, listIdentityCandidates, importIdentity, applyIdentityToAccounts }
}
