import { ipcMain, type IpcMainInvokeEvent } from '../tauri/backend-runtime'
import { identityCreateInputSchema, identityUpdateInputSchema, identityRemoveInputSchema, identityImportInputSchema, identityReferenceInputSchema } from '@shared/schemas'
import { DEFAULT_OTP_CONFIG } from '@shared/types'
import type { AccountWithSite, IdentityCreateInput, IdentityUpdateInput, IdentityDeleteResult, IdentityImportCandidate, IdentityImportInput, IdentityReferenceInput, OtpSecretReveal, OtpCode, ReusableIdentity, ReusableIdentityView, VaultData } from '@shared/types'
import type { VaultManager } from './vault'
import type { IdentityVerifier } from './identity-verifier'
import { generateTotp } from './totp'

export function registerIdentityIpc({assertTrustedSender, ensureVaultSecrets, firstIssue, requireId, requireOptionalTabId, vault, listIdentities, listIdentityCandidates, findIdentity, createIdentity, updateIdentity, removeIdentity, importIdentity, applyIdentityToAccounts, safeLogValue, ensureLoginManagersReady, getIdentityVerifier, log}: {
 assertTrustedSender:(event:IpcMainInvokeEvent)=>void; ensureVaultSecrets:()=>Promise<void>; firstIssue:(error:{issues:Array<{message:string}>})=>string; requireId:(value:unknown)=>string; requireOptionalTabId:(value:unknown)=>string|undefined; vault:()=>VaultManager;
 listIdentities:(tabId?:string)=>ReusableIdentityView[]; listIdentityCandidates:(tabId?:string)=>IdentityImportCandidate[]; findIdentity:(data:VaultData,id:string)=>ReusableIdentity;
 createIdentity:(input:IdentityCreateInput)=>Promise<ReusableIdentityView>; updateIdentity:(id:string,input:IdentityUpdateInput)=>Promise<ReusableIdentityView>; removeIdentity:(id:string,mode:'keep'|'remove')=>Promise<IdentityDeleteResult>; importIdentity:(input:IdentityImportInput)=>Promise<ReusableIdentityView>; applyIdentityToAccounts:(input:IdentityReferenceInput)=>Promise<AccountWithSite[]>;
 safeLogValue:(value:string)=>string; ensureLoginManagersReady:()=>Promise<void>; getIdentityVerifier:()=>IdentityVerifier|null; log:(entry:{level:'success';category:'data';message:string;details?:string})=>void
}):void {
  ipcMain.handle('identities:list', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    return listIdentities(requireOptionalTabId(tabId))
  })
  ipcMain.handle('identities:candidates', async (event, tabId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    return listIdentityCandidates(requireOptionalTabId(tabId))
  })
  ipcMain.handle('identities:reveal', async (event, identityId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const identity = findIdentity(vault().requireData(), requireId(identityId))
    return { username: identity.username, password: identity.password }
  })
  ipcMain.handle('identities:otp-secret', async (event, identityId: unknown): Promise<OtpSecretReveal> => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    // 显式查看密钥和 accounts:otp-secret 一样会续期自动锁定。
    const identity = findIdentity(vault().requireData(), requireId(identityId))
    if (!identity.otpSecret) {
      throw new Error('该统一账号尚未配置 OTP')
    }
    return {
      secret: identity.otpSecret,
      issuer: identity.otpIssuer,
      config: identity.otpConfig ?? DEFAULT_OTP_CONFIG,
      expiresAt: Date.now() + 30_000
    }
  })
  ipcMain.handle('identities:otp', async (event, identityId: unknown): Promise<OtpCode> => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    // 只读路径：和 accounts:otp 一样用 peekData，动态码每秒刷新不会续期自动锁定。
    const data = vault().peekData()
    if (!data) {
      throw new Error('保险库已锁定')
    }
    const identity = findIdentity(data, requireId(identityId))
    if (!identity.otpSecret) {
      throw new Error('该统一账号尚未配置 OTP')
    }
    const code = generateTotp(identity.otpSecret, Date.now(), identity.otpConfig)
    return { ...code, issuer: identity.otpIssuer ?? code.issuer }
  })
  ipcMain.handle('identities:create', async (event, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const parsed = identityCreateInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const identity = await createIdentity(parsed.data)
    await vault().flushIdentities()
    log({
      level: 'success',
      category: 'data',
      message: `统一账号已创建：${identity.platformName}`,
      details: `用户名：${safeLogValue(identity.username)}`
    })
    return identity
  })
  ipcMain.handle('identities:update', async (event, identityId: unknown, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const id = requireId(identityId)
    const parsed = identityUpdateInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const identity = await updateIdentity(id, parsed.data)
    await vault().flushIdentities()
    log({
      level: 'success',
      category: 'data',
      message: `统一账号已更新：${identity.platformName}`,
      details: `引用账号 ${identity.referenceCount} 个`
    })
    return identity
  })
  ipcMain.handle('identities:remove', async (event, identityId: unknown, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const id = requireId(identityId)
    const parsed = identityRemoveInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const result = await removeIdentity(id, parsed.data.mode)
    await vault().flushIdentities()
    log({
      level: 'success',
      category: 'data',
      message:
        result.mode === 'remove'
          ? `统一账号已删除，${result.affectedAccounts} 个引用账号移入回收站`
          : `统一账号已删除，${result.affectedAccounts} 个引用账号保留原密码`
    })
    return result
  })
  ipcMain.handle('identities:import', async (event, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const parsed = identityImportInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const identity = await importIdentity(parsed.data)
    await vault().flushIdentities()
    log({
      level: 'success',
      category: 'data',
      message: `统一账号已导入：${identity.platformName}`,
      details: `用户名：${safeLogValue(identity.username)}`
    })
    return identity
  })
  ipcMain.handle('identities:apply', async (event, payload: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const parsed = identityReferenceInputSchema.safeParse(payload)
    if (!parsed.success) throw new Error(firstIssue(parsed.error))
    const accounts = await applyIdentityToAccounts(parsed.data)
    await vault().flushIdentities()
    log({
      level: 'success',
      category: 'data',
      message: `${accounts.length} 个账号已改为引用统一账号`
    })
    return accounts
  })
  ipcMain.handle('identities:verify', async (event, identityId: unknown) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const id = requireId(identityId)
    await ensureLoginManagersReady()
    const verifier = getIdentityVerifier()
    if (!verifier) throw new Error('统一账号验证器尚未准备好')
    return verifier.start(id)
  })
  ipcMain.handle('identities:verify-state', (event) => {
    assertTrustedSender(event)
    return getIdentityVerifier()?.getState() ?? null
  })
  ipcMain.handle('identities:verify-confirm', async (event) => {
    assertTrustedSender(event)
    await ensureVaultSecrets()
    const verifier = getIdentityVerifier()
    if (!verifier) throw new Error('统一账号验证器尚未准备好')
    const state = verifier.confirm()
    if (state.status === 'success') await vault().flushIdentities()
    if (state.status === 'success') {
      log({
        level: 'success',
        category: 'data',
        message: `统一账号已验证：${state.platformName}`
      })
    }
    return state
  })
  ipcMain.handle('identities:verify-cancel', async (event) => {
    assertTrustedSender(event)
    const verifier = getIdentityVerifier()
    if (!verifier) return null
    return verifier.cancel()
  })
}
