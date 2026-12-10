import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
  writeSync
} from 'node:fs'
import { promises as fsPromises } from 'node:fs'
import { dirname, join } from 'node:path'
import { markStage } from './block-watchdog'
import { randomBytes } from 'node:crypto'
import { createCipheriv, createDecipheriv } from 'node:crypto'
import type { Cipheriv, Decipheriv } from 'node:crypto'
import { argon2id } from 'hash-wasm'
import {
  DEFAULT_VAULT_CRYPTO,
  VAULT_IV_LENGTH,
  VAULT_KEY_LENGTH,
  VAULT_SALT_LENGTH,
  VAULT_TAG_LENGTH,
  isVaultCipher,
  isValidKdfParams,
  kdfParamsFor,
  kdfPresetFor,
  normalizeVaultCrypto
} from '@shared/vault-crypto'
import type {
  VaultCipher,
  VaultCryptoInfo,
  VaultCryptoProfile,
  VaultKdfParams
} from '@shared/vault-crypto'
import { vaultDataSchema } from '@shared/schemas'
import { DEFAULT_APP_SETTINGS } from '@shared/theme'
import { nativeChannelReadyNow, requestNative } from '../tauri/backend-runtime'
import {
  ACCOUNT_TAB_COLORS,
  DEFAULT_ACCOUNT_TAB_ID
} from '@shared/types'
import type {
  AccountTab,
  AppSettings,
  AppSettingsPatch,
  AutoLockMinutes,
  VaultData,
  VaultStatus
} from '@shared/types'

const KEY_LENGTH = VAULT_KEY_LENGTH
const SALT_LENGTH = VAULT_SALT_LENGTH
const IV_LENGTH = VAULT_IV_LENGTH

/**
 * fsync 在慢盘、接近写满的机械盘或被同步软件占用的目录上可能长时间不返回，
 * 一旦挂住会阻塞主进程事件循环，导致所有 IPC（保存、撤销、暂停）一起无响应。
 * 这里给 fsync 设上限：超时后继续完成 rename，数据仍是完整的，
 * 最坏情况是断电时丢掉最后这一次写入，好过整个应用卡死。
 */
const ENVELOPE_SYNC_TIMEOUT_MS = 3_000

export type ExportEnvelopeFormat = 'autologin-vault' | 'autologin-csv'

interface VaultEnvelope {
  format: ExportEnvelopeFormat
  version: 1
  kdf: {
    name: 'argon2id'
    salt: string
    memoryKiB: number
    iterations: number
    parallelism: number
    keyLength: number
  }
  cipher: {
    name: VaultCipher
    iv: string
    tag: string
  }
  ciphertext: string
}

interface DecryptedEnvelope {
  data: VaultData
  key: Buffer
  salt: Buffer
}

export interface VaultSaveOptions {
  tabIds?: string[]
}

export class VaultError extends Error {
  constructor(
    message: string,
    readonly code: 'WRONG_PASSWORD' | 'CORRUPTED' | 'LOCKED' | 'EXISTS' | 'INVALID'
  ) {
    super(message)
    this.name = 'VaultError'
  }
}

interface VaultTabKey {
  key: Buffer
  salt: Buffer
  /** 这个库信封里记录的加密方式：保存时按它重新封装，不跟随设置变化。 */
  cipher: VaultCipher
  kdf: VaultKdfParams
}

/**
 * 锁库时把常驻的库密钥连同盐一起清零，再清空 Map。
 * 不这样做的话，`tabKeys.clear()` 只是丢掉引用，密钥内容仍留在堆里可被内存转储取出。
 * 单独导出便于单测直接验证清零行为。
 */
export function zeroizeTabKeys(
  keys: Map<string, { key: Buffer; salt: Buffer }>
): void {
  for (const entry of keys.values()) {
    entry.key.fill(0)
    entry.salt.fill(0)
  }
  keys.clear()
}

interface VaultShell {
  schemaVersion: 2
  tabs: AccountTab[]
  settings: AppSettings
  favoriteGroups: string[]
  tabBlobs: Record<string, string>
  /**
   * 每个库内容最近一次写盘时的版本号。保存时版本没变就沿用旧的加密载荷，
   * 避免改一个账号把所有库重新加密一遍。
   */
  tabRevisions?: Record<string, number>
  /**
   * 已经尝试过「从本地 KDBX 副本恢复」的库。恢复只做一次：
   * 否则用户把某个库清空后，每次解锁都会被副本重新填满。
   */
  recoveredTabs: Record<string, string>
  /** 书签标签页没有密码，内容以明文保存在外壳里。 */
  plain: TabSlice
  /**
   * 关掉了「解锁前先过 Windows Hello」的库。
   * 默认每个需要密码的库都要过 Hello，所以这里存的是例外。
   * 这是本机安全设置：不进导出快照，也不随数据库一起迁移。
   */
  helloOptOut?: Record<string, true>
  /**
   * 统一账号已经改用 Windows DPAPI 单独封存：外壳文件里只留这个标记，
   * plain.identities 会一直写成空数组，真正的列表存在 vault.identities.dpapi。
   */
  identitiesSealed?: true
}

type TabSlice = {
  sites: VaultData['sites']
  accounts: VaultData['accounts']
  groupDefinitions: VaultData['groupDefinitions']
  deletedAccounts: VaultData['deletedAccounts']
  identities: VaultData['identities']
}

function sliceForTab(data: VaultData, tabId: string): TabSlice {
  return {
    sites: data.sites.filter((item) => item.tabId === tabId),
    accounts: data.accounts.filter((item) => item.tabId === tabId),
    groupDefinitions: data.groupDefinitions.filter((item) => item.tabId === tabId),
    deletedAccounts: data.deletedAccounts.filter((item) => item.tabId === tabId),
    // 统一账号是软件级数据：跟着外壳走，不进任何库的加密载荷，
    // 这样数据库锁着也能读、能改、能看动态码。
    identities: []
  }
}

function parseTabSlice(raw: unknown, tab: AccountTab): TabSlice {
  const source = (raw ?? {}) as Partial<TabSlice>
  const candidate: VaultData = {
    schemaVersion: 1,
    tabs: [tab],
    sites: Array.isArray(source.sites) ? source.sites : [],
    accounts: Array.isArray(source.accounts) ? source.accounts : [],
    groupDefinitions: Array.isArray(source.groupDefinitions) ? source.groupDefinitions : [],
    deletedAccounts: Array.isArray(source.deletedAccounts) ? source.deletedAccounts : [],
    identities: Array.isArray(source.identities) ? source.identities : [],
    favoriteGroups: [],
    settings: DEFAULT_APP_SETTINGS
  }
  const parsed = vaultDataSchema.safeParse(candidate)
  if (!parsed.success) {
    throw new VaultError('数据库内容已损坏', 'CORRUPTED')
  }
  return {
    sites: parsed.data.sites,
    accounts: parsed.data.accounts,
    groupDefinitions: parsed.data.groupDefinitions,
    deletedAccounts: parsed.data.deletedAccounts,
    identities: parsed.data.identities
  }
}

export class VaultManager {
  private readonly shellPath: string
  private readonly backupPath: string
  private readonly legacyPath: string
  private shell: VaultShell | null = null
  private data: VaultData | null = null
  private readonly tabKeys = new Map<string, VaultTabKey>()
  private lockTimer: NodeJS.Timeout | null = null
  private autoLockMinutes: AutoLockMinutes = 10
  private beforeSaveListener: ((data: VaultData) => void) | null = null
  private saveListener:
    | ((data: VaultData, options?: VaultSaveOptions) => void)
    | null = null
  private readonly identitiesSealPath: string
  /** 最后一次成功封存的统一账号 JSON，用来判断这次保存是不是真的动了它。 */
  private sealedIdentityJson: string | null = null
  /** 本次运行从封存文件里解出来的统一账号。 */
  private sealedIdentities: VaultData['identities'] | null = null
  private identitiesSealed = false
  /** 本次进程里是否真的把 DPAPI 封存解出来过（identitiesSealed 只表示「落盘是封存格式」）。 */
  private identitiesHydrated = false
  /** 解不开封存文件（换了 Windows 账号或电脑）时不再覆盖它。 */
  private identitySealBroken = false
  private sealRun: Promise<void> | null = null
  private pendingIdentityJson: string | null = null
  /** 解封结果共享给所有调用方，避免并发重复解密。 */
  private unsealRun: Promise<void> | null = null
  /** 各库内容的版本号：只有显式标记为脏的库才会在下次保存时重新加密。 */
  private tabRevisions: Record<string, number> = {}
  /** 外壳文件按顺序异步落盘，避免 fsync 阻塞主进程事件循环。 */
  private shellWriteQueue: Promise<void> = Promise.resolve()
  /** 已转义过的库密文缓存：不变的库无需每次保存都重新 JSON 转义。 */
  private tabBlobJson = new Map<string, { blob: string; json: string }>()

  constructor(userDataPath: string, private readonly onLocked: () => void) {
    mkdirSync(userDataPath, { recursive: true })
    this.shellPath = join(userDataPath, 'vault.json')
    this.backupPath = join(userDataPath, 'vault.json.bak')
    this.legacyPath = join(userDataPath, 'vault.enc')
    this.identitiesSealPath = join(userDataPath, 'vault.identities.dpapi')
  }

  /** 备份/覆盖安装只认这一个路径：新格式是 vault.json，迁移前是 vault.enc。 */
  get path(): string {
    return existsSync(this.shellPath) ? this.shellPath : this.legacyPath
  }

  get backup(): string {
    return this.backupPath
  }

  get legacyPasswordRequired(): boolean {
    return !existsSync(this.shellPath) && existsSync(this.legacyPath)
  }

  status(): VaultStatus {
    this.initShell()
    return {
      initialized: existsSync(this.shellPath) || existsSync(this.legacyPath),
      unlocked: this.tabKeys.size > 0,
      autoLockMinutes: this.autoLockMinutes,
      legacyPasswordRequired: this.legacyPasswordRequired,
      // 默认全部开启：这里返回的是「需要 Hello 的库」，界面按它显示徽标。
      helloGates: (this.shell?.tabs ?? [])
        .filter((tab) => tab.source !== 'bookmarks' && !this.shell?.helloOptOut?.[tab.id])
        .map((tab) => tab.id),
      tabs: (this.shell?.tabs ?? []).map((tab) => ({
        id: tab.id,
        locked: this.isTabLocked(tab.id)
      }))
    }
  }

  /**
   * 读取明文外壳（标签页列表、外观设置、各库的加密载荷）。启动、状态查询、
   * 备份恢复之后都必须走这里，确保内存视图和磁盘一致。
   */
  initShell(): boolean {
    if (this.data) return true
    if (!existsSync(this.shellPath)) return false
    try {
      const raw = JSON.parse(readFileSync(this.shellPath, 'utf8')) as Partial<VaultShell>
      if (raw.schemaVersion !== 2 || !Array.isArray(raw.tabs) || !raw.settings) {
        return false
      }
      // 统一账号可能已经改用 DPAPI 单独封存：这时外壳里的 identities 是空的，
      // 真正的列表要等 loadSealedIdentities() 解出来再填回去。
      this.identitiesSealed = raw.identitiesSealed === true
      this.shell = {
        schemaVersion: 2,
        tabs: raw.tabs,
        settings: raw.settings,
        favoriteGroups: Array.isArray(raw.favoriteGroups) ? raw.favoriteGroups : [],
        tabBlobs:
          raw.tabBlobs && typeof raw.tabBlobs === 'object' ? { ...raw.tabBlobs } : {},
        recoveredTabs:
          raw.recoveredTabs && typeof raw.recoveredTabs === 'object'
            ? { ...raw.recoveredTabs }
            : {},
        helloOptOut:
          raw.helloOptOut && typeof raw.helloOptOut === 'object'
            ? { ...raw.helloOptOut }
            : {},
        plain: {
          sites: Array.isArray(raw.plain?.sites) ? raw.plain.sites : [],
          accounts: Array.isArray(raw.plain?.accounts) ? raw.plain.accounts : [],
          groupDefinitions: Array.isArray(raw.plain?.groupDefinitions)
            ? raw.plain.groupDefinitions
            : [],
          deletedAccounts: Array.isArray(raw.plain?.deletedAccounts)
            ? raw.plain.deletedAccounts
            : [],
          identities:
            this.identitiesSealed && this.sealedIdentities
              ? [...this.sealedIdentities]
              : Array.isArray(raw.plain?.identities)
                ? raw.plain.identities
                : []
        }
      }
      this.tabRevisions = { ...(raw.tabRevisions ?? {}) }
      this.assembleData()
      this.autoLockMinutes = this.shell.settings.autoLockMinutes
      return true
    } catch {
      return false
    }
  }

  /** 只读外壳里的标签页：没解锁也能拿到 source / 名称这类元信息。 */
  peekTab(tabId: string): AccountTab | null {
    this.initShell()
    return this.shell?.tabs.find((item) => item.id === tabId) ?? null
  }

  isTabLocked(tabId: string): boolean {
    const tab = this.shell?.tabs.find((item) => item.id === tabId)
    if (!tab) return true
    if (tab.source === 'bookmarks') return false
    return !this.tabKeys.has(tabId)
  }

  /** 这个库解锁前是否要求先通过 Windows Hello。 */
  requiresHello(tabId: string): boolean {
    this.initShell()
    const tab = this.shell?.tabs.find((item) => item.id === tabId)
    // 默认开启：只有用户明确关掉过的库才跳过 Windows Hello。
    if (!tab || tab.source === 'bookmarks') return false
    return this.shell?.helloOptOut?.[tabId] !== true
  }

  /** 打开/关闭某个库的 Windows Hello 解锁验证。返回开关后的状态。 */
  setHelloGate(tabId: string, enabled: boolean): boolean {
    const shell = this.requireShell()
    if (!shell.tabs.some((item) => item.id === tabId)) {
      throw new VaultError('数据库不存在', 'INVALID')
    }
    const next: Record<string, true> = {}
    for (const [id, value] of Object.entries(shell.helloOptOut ?? {})) {
      if (value && id !== tabId) next[id] = true
    }
    // 默认开启，所以「关掉」才需要记录。
    if (!enabled) next[tabId] = true
    shell.helloOptOut = next
    this.shell = shell
    if (this.data) {
      this.persistShell()
    } else {
      // 库锁着也要能关掉这个开关，所以这里只重写外壳文件。
      this.writeShellFile(shell, true)
    }
    return this.requiresHello(tabId)
  }

  async create(): Promise<VaultStatus> {
    if (existsSync(this.shellPath) || existsSync(this.legacyPath)) {
      throw new VaultError('保险库已存在', 'EXISTS')
    }
    this.shell = {
      schemaVersion: 2,
      tabs: [],
      settings: structuredClone(DEFAULT_APP_SETTINGS),
      favoriteGroups: [],
      tabBlobs: {},
      recoveredTabs: {},
      helloOptOut: {},
      plain: {
        sites: [],
        accounts: [],
        groupDefinitions: [],
        deletedAccounts: [],
        identities: []
      }
    }
    this.wipeTabKeys()
    this.assembleData()
    this.autoLockMinutes = this.shell.settings.autoLockMinutes
    this.persistShell()
    await this.flushShellWrite()
    this.scheduleLock()
    return this.status()
  }

  /** 旧版单一主密码保险库：迁移成「每个库各自密码」，一次输入即可全部打开。 */
  async unlock(password: string): Promise<VaultStatus> {
    return this.unlockLegacy(password)
  }

  async unlockLegacy(password: string): Promise<VaultStatus> {
    if (!existsSync(this.legacyPath)) {
      throw new VaultError('保险库尚未创建', 'INVALID')
    }
    const text = readFileSync(this.legacyPath, 'utf8')
    const envelope = parseEnvelope(text, 'autologin-vault')
    const decrypted = await decryptEnvelope(envelope, password)
    const parsed = vaultDataSchema.safeParse(decrypted.data)
    if (!parsed.success) {
      decrypted.key.fill(0)
      throw new VaultError('保险库文件已损坏', 'CORRUPTED')
    }
    const data = parsed.data
    const salt = Buffer.from(envelope.kdf.salt, 'base64')
    const tabBlobs: Record<string, string> = {}
    for (const tab of data.tabs) {
      if (tab.source === 'bookmarks') continue
      const slice = sliceForTab(data, tab.id)
      tabBlobs[tab.id] = JSON.stringify(
        buildEnvelopeFromKey(
          Buffer.from(JSON.stringify(slice), 'utf8'),
          decrypted.key,
          salt,
          'autologin-vault',
          envelope.cipher.name,
          envelopeKdf(envelope)
        )
      )
    }
    const shell: VaultShell = {
      schemaVersion: 2,
      tabs: data.tabs,
      settings: data.settings,
      favoriteGroups: data.favoriteGroups,
      tabBlobs,
      recoveredTabs: {},
      plain: this.plainSlice(data)
    }
    this.writeShellFile(shell, false)
    this.shell = shell
    this.data = data
    this.wipeTabKeys()
    for (const tab of data.tabs) {
      if (tab.source === 'bookmarks') continue
      this.tabKeys.set(tab.id, {
        key: Buffer.from(decrypted.key),
        salt: Buffer.from(salt),
        cipher: envelope.cipher.name,
        kdf: envelopeKdf(envelope)
      })
    }
    // 临时解出的明文密钥已复制进上面的常驻项，这里把原 Buffer 清零。
    decrypted.key.fill(0)
    this.autoLockMinutes = data.settings.autoLockMinutes
    // 新格式外壳先落盘，再改旧文件的扩展名；顺序反了会在中途崩溃时丢库。
    await this.flushShellWrite()
    renameSync(this.legacyPath, this.legacyPath + '.migrated')
    if (existsSync(this.legacyPath + '.bak')) {
      try {
        rmSync(this.legacyPath + '.bak', { force: true })
      } catch {
        // 旧备份删不掉不影响迁移，下次清扫再处理。
      }
    }
    this.scheduleLock()
    // 旧库迁移过来的统一账号也改走 DPAPI 封存。
    this.unsealRun = Promise.resolve()
    this.queueIdentitySeal()
    return this.status()
  }

  /** 清空全部常驻库密钥，并先把密钥材料清零。 */
  private wipeTabKeys(): void {
    zeroizeTabKeys(this.tabKeys)
  }

  /** 关闭全部数据库；外壳与设置仍然可用。 */
  lock(): VaultStatus {
    this.clearLockTimer()
    for (const tabId of Array.from(this.tabKeys.keys())) {
      this.dropTabRows(tabId)
    }
    this.wipeTabKeys()
    this.onLocked()
    return this.status()
  }

  lockTab(tabId: string): VaultStatus {
    const tabKey = this.tabKeys.get(tabId)
    if (tabKey) {
      this.dropTabRows(tabId)
      tabKey.key.fill(0)
      tabKey.salt.fill(0)
      this.tabKeys.delete(tabId)
    }
    this.clearLockTimer()
    this.scheduleLock()
    this.onLocked()
    return this.status()
  }

  async unlockTab(tabId: string, password: string): Promise<VaultStatus> {
    const shell = this.requireShell()
    const tab = shell.tabs.find((item) => item.id === tabId)
    if (!tab) {
      throw new VaultError('数据库不存在', 'INVALID')
    }
    if (tab.source === 'bookmarks') {
      return this.status()
    }
    const existing = shell.tabBlobs[tabId]
    if (!existing) {
      // 没有载荷时不能凭空派生一把密钥：那样“解锁”出来的是一份空数据库，
      // 下次保存还会把这个空壳写成该库的真实内容（历史上 KDBX 导入丢失数据的成因之一）。
      throw new VaultError(
        '这个数据库还没有可解锁的数据；请删除后重新创建，或重新导入原文件',
        'INVALID'
      )
    }
    const envelope = parseEnvelope(existing, 'autologin-vault')
    const decrypted = await decryptEnvelope(envelope, password)
    const slice = parseTabSlice(decrypted.data, tab)
    this.tabKeys.set(tabId, {
      key: decrypted.key,
      salt: Buffer.from(envelope.kdf.salt, 'base64'),
      cipher: envelope.cipher.name,
      kdf: envelopeKdf(envelope)
    })
    this.mergeSlice(tabId, slice)
    this.scheduleLock()
    return this.status()
  }

  /**
   * 为新建（或导入）的数据库建立第一把密钥，并把内存里的行写成它的加密载荷。
   * 导入路径必须先调用这里，否则这些行在下次 persistShell() 时会因为没有密钥被丢弃。
   */
  async adoptTabKey(tabId: string, password: string): Promise<VaultStatus> {
    const shell = this.requireShell()
    if (!this.data) {
      this.assembleData()
    }
    // 导入流程会先替换 data.tabs 再造密钥，此时外壳里的 tabs 还是旧数组；
    // 两边都查一次，否则刚导入的库会被判成「数据库不存在」。
    const tab =
      shell.tabs.find((item) => item.id === tabId) ??
      this.data?.tabs.find((item) => item.id === tabId)
    if (!tab) {
      throw new VaultError('数据库不存在', 'INVALID')
    }
    if (tab.source === 'bookmarks') {
      return this.status()
    }
    const profile = this.defaultCryptoProfile()
    const params = kdfParamsFor(profile.kdf)
    const salt = randomBytes(SALT_LENGTH)
    const key = await deriveKey(password, salt, params)
    this.tabKeys.set(tabId, { key, salt, cipher: profile.cipher, kdf: params })
    // 有了密钥、行也在内存里，就不需要再从 KDBX 副本恢复这个库了。
    shell.recoveredTabs[tabId] = new Date().toISOString()
    this.scheduleLock()
    this.save()
    return this.status()
  }

  /** 这个标签页是否已经有加密载荷（只有有载荷的库才谈得上“解锁”）。 */
  tabHasStoredData(tabId: string): boolean {
    this.initShell()
    return Boolean(this.shell?.tabBlobs[tabId])
  }

  /** 是否已经为这个库做过一次「从 KDBX 副本恢复」。 */
  tabRecovered(tabId: string): boolean {
    this.initShell()
    return Boolean(this.shell?.recoveredTabs[tabId])
  }

  markTabRecovered(tabId: string): void {
    const shell = this.requireShell()
    shell.recoveredTabs[tabId] = new Date().toISOString()
    this.save()
  }

  async verifyTabPassword(tabId: string, password: string): Promise<boolean> {
    const shell = this.requireShell()
    const tab = shell.tabs.find((item) => item.id === tabId)
    if (tab?.source === 'bookmarks') return true
    const blob = shell.tabBlobs[tabId]
    if (!blob) return false
    try {
      const envelope = parseEnvelope(blob, 'autologin-vault')
      const decrypted = await decryptEnvelope(envelope, password)
      decrypted.key.fill(0)
      return true
    } catch {
      return false
    }
  }

  async changeTabPassword(tabId: string, currentPassword: string, nextPassword: string): Promise<void> {
    const shell = this.requireShell()
    const tab = shell.tabs.find((item) => item.id === tabId)
    if (!tab) {
      throw new VaultError('数据库不存在', 'INVALID')
    }
    if (tab.source === 'bookmarks') {
      throw new VaultError('书签数据库不需要密码', 'INVALID')
    }
    const blob = shell.tabBlobs[tabId]
    if (!blob) {
      const profile = this.defaultCryptoProfile()
      const params = kdfParamsFor(profile.kdf)
      const salt = randomBytes(SALT_LENGTH)
      const key = await deriveKey(nextPassword, salt, params)
      this.tabKeys.set(tabId, { key, salt, cipher: profile.cipher, kdf: params })
      this.save()
      return
    }
    const envelope = parseEnvelope(blob, 'autologin-vault')
    const decrypted = await decryptEnvelope(envelope, currentPassword)
    const slice = this.tabKeys.has(tabId) && this.data
      ? sliceForTab(this.data, tabId)
      : parseTabSlice(decrypted.data, tab)
    decrypted.key.fill(0)
    const salt = randomBytes(SALT_LENGTH)
    const kdf = envelopeKdf(envelope)
    const key = await deriveKey(nextPassword, salt, kdf)
    this.tabKeys.set(tabId, { key, salt, cipher: envelope.cipher.name, kdf })
    if (!this.data) {
      this.assembleData()
    }
    this.mergeSlice(tabId, slice)
    this.save()
  }

  /** 这个库当前用的加密方式（只读信封元数据，不需要密码）。 */
  tabCrypto(tabId: string): VaultCryptoInfo | null {
    this.initShell()
    const blob = this.shell?.tabBlobs[tabId]
    if (!blob) return null
    try {
      const envelope = parseEnvelope(blob, 'autologin-vault')
      const kdf = envelopeKdf(envelope)
      return { cipher: envelope.cipher.name, ...kdf, kdfPreset: kdfPresetFor(kdf) }
    } catch {
      return null
    }
  }

  /**
   * 换加密方式：用当前密码解开这个库，再用新的算法与强度重新派生密钥并重写信封。
   * 密码不变，所以调用方只需要一次密码输入。
   */
  async changeTabCrypto(
    tabId: string,
    password: string,
    cipher: VaultCipher,
    kdf: VaultKdfParams
  ): Promise<void> {
    const shell = this.requireShell()
    const tab = shell.tabs.find((item) => item.id === tabId)
    if (!tab) {
      throw new VaultError('数据库不存在', 'INVALID')
    }
    if (tab.source === 'bookmarks') {
      throw new VaultError('书签数据库不需要密码', 'INVALID')
    }
    const blob = shell.tabBlobs[tabId]
    if (!blob) {
      throw new VaultError('这个数据库还没有可解锁的数据', 'INVALID')
    }
    if (!isValidKdfParams(kdf)) {
      throw new VaultError('加密参数不合法', 'INVALID')
    }
    const envelope = parseEnvelope(blob, 'autologin-vault')
    const decrypted = await decryptEnvelope(envelope, password)
    const slice = this.tabKeys.has(tabId) && this.data
      ? sliceForTab(this.data, tabId)
      : parseTabSlice(decrypted.data, tab)
    decrypted.key.fill(0)
    const salt = randomBytes(SALT_LENGTH)
    const key = await deriveKey(password, salt, kdf)
    this.tabKeys.set(tabId, { key, salt, cipher, kdf })
    if (!this.data) {
      this.assembleData()
    }
    this.mergeSlice(tabId, slice)
    this.save()
  }

  /** 新建/导入数据库时使用的默认加密方式（来自设置）。 */
  private defaultCryptoProfile(): VaultCryptoProfile {
    return normalizeVaultCrypto(this.getSettings().databaseCrypto)
  }

  requireData(): VaultData {
    // 外壳（含明文区）在启动时就已经装配好，统一账号这类软件级数据不需要解锁数据库也能读。
    if (!this.data) {
      this.initShell()
    }
    if (!this.data) {
      throw new VaultError('保险库已锁定', 'LOCKED')
    }
    return this.data
  }

  peekData(): VaultData | null {
    return this.data
  }

  getSettings(): AppSettings {
    // 旧库文件里没有新加的设置项，读的时候补上默认值，不用迁移。
    const stored = this.data?.settings ?? this.shell?.settings
    return stored ? { ...DEFAULT_APP_SETTINGS, ...stored } : DEFAULT_APP_SETTINGS
  }

  updateSettings(patch: AppSettingsPatch): AppSettings {
    const data = this.requireData()
    data.settings = { ...data.settings, ...patch }
    if (this.shell) this.shell.settings = data.settings
    this.autoLockMinutes = data.settings.autoLockMinutes
    // 设置只写外壳，不碰任何库的密文与库文件。
    this.save({ tabIds: [] })
    return data.settings
  }

  setSaveListener(
    listener: (data: VaultData, options?: VaultSaveOptions) => void
  ): void {
    this.saveListener = listener
  }

  setBeforeSaveListener(listener: (data: VaultData) => void): void {
    this.beforeSaveListener = listener
  }

  save(options?: VaultSaveOptions): void {
    const data = this.requireData()
    this.beforeSaveListener?.(data)
    // 全量保存（没传 tabIds）时所有库都视为脏的，保持旧行为；
    // 传了 tabIds 就只重加密这些库，其余库沿用上一版密文。
    if (options?.tabIds === undefined) {
      for (const tab of data.tabs) this.markTabDirty(tab.id)
    } else {
      for (const tabId of options.tabIds) this.markTabDirty(tabId)
    }
    this.persistShell()
    this.queueIdentitySeal()
    this.saveListener?.(data, options)
    this.touch()
  }

  /** 库内容变了才自增版本号；persistShell 用它判断能否复用旧密文。 */
  private markTabDirty(tabId: string): void {
    this.tabRevisions[tabId] = (this.tabRevisions[tabId] ?? 0) + 1
  }

  private tabRevision(tabId: string): number {
    return this.tabRevisions[tabId] ?? 0
  }

  /** 等外壳文件真正落盘（异步队列排空）。改完数据立刻要读盘/退出的路径调它。 */
  async flushShellWrite(): Promise<void> {
    await this.shellWriteQueue
  }

  async saveAsync(options?: VaultSaveOptions): Promise<void> {
    markStage('vault.saveAsync 进入')
    this.save(options)
    markStage('vault.saveAsync 写盘完成')
    await this.flushShellWrite()
    await fsPromises.access(this.shellPath)
  }

  touch(): void {
    if (!this.data) return
    this.scheduleLock()
  }

  private scheduleLock(): void {
    this.clearLockTimer()
    if (this.autoLockMinutes <= 0) return
    if (this.tabKeys.size === 0) return
    const timeout = this.autoLockMinutes * 60 * 1000
    this.lockTimer = setTimeout(() => {
      this.lockTimer = null
      this.lock()
    }, timeout)
    this.lockTimer.unref?.()
  }

  private clearLockTimer(): void {
    if (this.lockTimer) {
      clearTimeout(this.lockTimer)
      this.lockTimer = null
    }
  }

  private requireShell(): VaultShell {
    this.initShell()
    if (!this.shell) {
      throw new VaultError('保险库尚未创建', 'LOCKED')
    }
    return this.shell
  }

  private assembleData(): void {
    const shell = this.shell
    if (!shell) {
      this.data = null
      return
    }
    this.data = {
      schemaVersion: 1,
      tabs: shell.tabs,
      sites: [...shell.plain.sites],
      accounts: [...shell.plain.accounts],
      groupDefinitions: [...shell.plain.groupDefinitions],
      deletedAccounts: [...shell.plain.deletedAccounts],
      identities: [...shell.plain.identities],
      favoriteGroups: shell.favoriteGroups,
      settings: shell.settings
    }
  }

  /** 书签库的明文行（无密码库），写外壳时整体保存。 */
  private plainSlice(data: VaultData): TabSlice {
    const bookmarkTabIds = new Set(
      data.tabs.filter((tab) => tab.source === 'bookmarks').map((tab) => tab.id)
    )
    const pick = <T extends { tabId: string }>(rows: T[]): T[] =>
      rows.filter((row) => bookmarkTabIds.has(row.tabId))
    return {
      sites: pick(data.sites),
      accounts: pick(data.accounts),
      groupDefinitions: pick(data.groupDefinitions),
      deletedAccounts: pick(data.deletedAccounts),
      // 统一账号对所有库共用，始终明文保存在外壳里（和书签库同一级别），
      // 数据库锁定只保护库里的站点与账号，不影响统一账号。
      identities: [...data.identities]
    }
  }

  /** 只丢掉这个库里加密的行；统一账号存在外壳明文区，锁库/解锁都不该动它。 */
  private dropTabRows(tabId: string): void {
    const data = this.data
    if (!data) return
    data.sites = data.sites.filter((item) => item.tabId !== tabId)
    data.accounts = data.accounts.filter((item) => item.tabId !== tabId)
    data.groupDefinitions = data.groupDefinitions.filter((item) => item.tabId !== tabId)
    data.deletedAccounts = data.deletedAccounts.filter((item) => item.tabId !== tabId)
  }

  private mergeSlice(tabId: string, slice: TabSlice): void {
    const data = this.requireData()
    this.dropTabRows(tabId)
    data.sites.push(...slice.sites.map((item) => ({ ...item, tabId })))
    data.accounts.push(...slice.accounts.map((item) => ({ ...item, tabId })))
    data.groupDefinitions.push(
      ...slice.groupDefinitions.map((item) => ({ ...item, tabId }))
    )
    data.deletedAccounts.push(...slice.deletedAccounts.map((item) => ({ ...item, tabId })))
    // 统一账号常驻外壳明文区，解锁时只补进旧格式里还留在载荷内的那些；
    // 已经在壳里的以壳里的为准（可能是锁定期间改过的）。
    // 旧版本可能按库各存一份，所以除了 id 还要按「平台 + 用户名」去重。
    const knownIdentityIds = new Set(data.identities.map((item) => item.id))
    const knownIdentityKeys = new Set(
      data.identities.map((item) => `${item.platformName}\u0000${item.username}`)
    )
    for (const identity of slice.identities) {
      const key = `${identity.platformName}\u0000${identity.username}`
      if (knownIdentityIds.has(identity.id) || knownIdentityKeys.has(key)) continue
      knownIdentityIds.add(identity.id)
      knownIdentityKeys.add(key)
      data.identities.push({ ...identity, tabId })
    }
  }

  /**
   * 启动时把 DPAPI 封存的统一账号解出来。必须在任何统一账号接口之前调用一次：
   * 外壳文件里已经不存明文，没解出来就等于这些账号不存在。
   */
  loadSealedIdentities(): Promise<void> {
    if (!this.unsealRun) {
      this.unsealRun = this.unsealIdentities().finally(() => {
        // 没解出来就不要把失败缓存住：启动早期本地命令通道可能还没就绪，
        // 后面的请求要能再试一次，否则统一账号在整个进程里都显示为空。
        if (!this.identitiesHydrated) this.unsealRun = null
      })
    }
    return this.unsealRun
  }

  private async unsealIdentities(): Promise<void> {
    this.initShell()
    if (!this.shell) return
    if (existsSync(this.identitiesSealPath)) {
      // 本地命令通道还没挂上 stdin 监听时发请求只会等到超时，先放过这一次。
      if (!nativeChannelReadyNow()) return
      try {
        const opened = await dpapiUnprotectBytes(readSealBytes(this.identitiesSealPath))
        // 封存内容是统一账号数组；早期版本可能包了一层 { identities }，两种都认。
        const parsed = JSON.parse(opened.toString('utf8')) as unknown
        const listed = Array.isArray(parsed)
          ? parsed
          : (parsed as { identities?: unknown } | null)?.identities
        const identities = (
          Array.isArray(listed) ? listed : []
        ) as VaultData['identities']
        this.applySealedIdentities(identities)
        this.sealedIdentityJson = JSON.stringify(identities)
        this.identitiesSealed = true
        this.identitiesHydrated = true
        this.identitySealBroken = false
        return
      } catch (error) {
        if (isNativeTimeout(error)) {
          // 通道超时属于启动时序问题，不是密文坏了，留给下一次请求重试。
          return
        }
        // 换 Windows 账号或换电脑后 DPAPI 解不开：保留封存文件，本次运行退回明文外壳。
        this.identitySealBroken = true
        console.error('统一账号解封失败', error)
        return
      }
    }
    if (this.data && this.data.identities.length > 0) {
      // 第一次升级：把外壳里已有的明文统一账号封存起来，再把明文摘干净。
      this.queueIdentitySeal()
    }
  }

  /** 统一账号有变化就排队封存；失败时保留外壳明文，不会删掉用户的数据。 */
  private queueIdentitySeal(): void {
    if (this.identitySealBroken) return
    const data = this.data
    if (!data) return
    if (!this.identitiesSealed && data.identities.length === 0) return
    const json = JSON.stringify(data.identities)
    if (this.identitiesSealed && json === this.sealedIdentityJson) return
    // 还没解出封存内容时绝不能覆盖密文：那等于把已有统一账号洗成空。
    if (this.identitiesSealed && !this.identitiesHydrated) return
    this.pendingIdentityJson = json
    if (this.sealRun) return
    this.sealRun = this.runIdentitySeal().finally(() => {
      this.sealRun = null
    })
  }

  /** 等封存真正落盘：统一账号的写操作返回界面之前调它，保证立刻关机也不丢。 */
  async flushIdentities(): Promise<void> {
    this.queueIdentitySeal()
    const running = this.sealRun
    if (running) await running
    if (this.pendingIdentityJson !== null) await this.flushIdentities()
  }

  private async runIdentitySeal(): Promise<void> {
    while (this.pendingIdentityJson !== null) {
      const json = this.pendingIdentityJson
      this.pendingIdentityJson = null
      try {
        const sealed = await dpapiProtectBytes(Buffer.from(json, 'utf8'))
        this.writeIdentitySealFile(sealed)
        this.sealedIdentityJson = json
        if (!this.identitiesSealed) {
          this.identitiesSealed = true
          // 外壳里那份明文现在没用了，按新格式重写一次（只剩一个标记）。
          if (this.shell && this.data) {
            this.persistShell()
            this.scrubShellBackup()
          }
        }
      } catch (error) {
        // 封存失败就继续用明文外壳：宁可少一层保护，也不能让统一账号消失。
        console.error('统一账号 DPAPI 封存失败', error)
        return
      }
    }
  }

  /** 刚切换成封存时，vault.json.bak 里可能还留着上一版明文统一账号，洗掉。 */
  private scrubShellBackup(): void {
    try {
      if (!existsSync(this.backupPath) || !this.shell) return
      const parsed = JSON.parse(readFileSync(this.backupPath, 'utf8')) as Partial<VaultShell>
      if (!Array.isArray(parsed.plain?.identities) || parsed.plain.identities.length === 0) {
        return
      }
      const cleaned: VaultShell = {
        ...this.shell,
        identitiesSealed: true,
        plain: { ...this.shell.plain, identities: [] }
      }
      writeFileSync(this.backupPath, JSON.stringify(cleaned, null, 2), { mode: 0o600 })
    } catch (error) {
      console.error('清理保险库备份失败', error)
    }
  }

  private writeIdentitySealFile(sealed: Buffer): void {
    const tempPath = this.identitiesSealPath + '.' + process.pid + '.tmp'
    // 覆盖之前留一份上一版密文：万一哪次写入了错误内容，还能人工捞回来。
    if (existsSync(this.identitiesSealPath)) {
      try {
        copyFileSync(this.identitiesSealPath, this.identitiesSealPath + '.prev')
      } catch {
        /* 备份失败不影响本次写入 */
      }
    }
    writeFileSync(tempPath, sealed, { mode: 0o600 })
    renameSync(tempPath, this.identitiesSealPath)
  }

  private applySealedIdentities(identities: VaultData['identities']): void {
    this.sealedIdentities = identities.map((identity) => ({ ...identity }))
    if (this.data) this.data.identities = [...this.sealedIdentities]
    if (this.shell) this.shell.plain.identities = [...this.sealedIdentities]
  }

  private persistShell(): void {
    const shell = this.requireShell()
    const data = this.requireData()
    const savedRevisions = shell.tabRevisions ?? {}
    const tabBlobs: Record<string, string> = {}
    for (const tab of data.tabs) {
      // 书签数据库没有密码，数据以明文保存在外壳的 plain 字段里。
      if (tab.source === 'bookmarks') continue
      const tabKey = this.tabKeys.get(tab.id)
      const existing = shell.tabBlobs[tab.id]
      const unchanged =
        existing !== undefined && savedRevisions[tab.id] === this.tabRevision(tab.id)
      if (tabKey && !unchanged) {
        const slice = sliceForTab(data, tab.id)
        tabBlobs[tab.id] = JSON.stringify(
          buildEnvelopeFromKey(
            Buffer.from(JSON.stringify(slice), 'utf8'),
            tabKey.key,
            tabKey.salt,
            'autologin-vault',
            tabKey.cipher,
            tabKey.kdf
          )
        )
      } else if (existing !== undefined) {
        tabBlobs[tab.id] = existing
      }
    }
    const next: VaultShell = {
      schemaVersion: 2,
      tabs: data.tabs,
      settings: data.settings,
      favoriteGroups: data.favoriteGroups,
      tabBlobs,
      tabRevisions: { ...this.tabRevisions },
      recoveredTabs: shell.recoveredTabs,
      helloOptOut: this.helloOptOutSet(shell, data.tabs),
      plain: this.plainSlice(data)
    }
    this.writeShellFile(next, true)
    this.shell = next
  }

  /** 已经删掉的库不该继续占着开关，写盘时按当前标签页列表收割一次。 */
  private helloOptOutSet(shell: VaultShell, tabs: AccountTab[]): Record<string, true> {
    const passwordTabs = new Set(
      tabs.filter((tab) => tab.source !== 'bookmarks').map((tab) => tab.id)
    )
    const next: Record<string, true> = {}
    for (const [tabId, value] of Object.entries(shell.helloOptOut ?? {})) {
      if (value && passwordTabs.has(tabId)) next[tabId] = true
    }
    return next
  }

  private writeShellFile(shell: VaultShell, keepBackup: boolean): void {
    // 统一账号走 DPAPI 封存后，外壳里一律写成空数组，避免明文再落回 vault.json。
    const persisted: VaultShell = {
      ...shell,
      ...(this.identitiesSealed ? { identitiesSealed: true as const } : {}),
      plain: {
        ...shell.plain,
        identities: this.identitiesSealed ? [] : shell.plain.identities
      }
    }
    // 大部分库密文不会变：已转义过的 blob 直接复用，只有变化的那个库需要重新扫描。
    // 否则每次保存都要对 15MB 的 base64 文本做一遍 JSON 转义，单次保存会卡在 50ms 上下。
    const { tabBlobs, ...rest } = persisted
    const blobParts: string[] = []
    for (const [tabId, blob] of Object.entries(tabBlobs)) {
      blobParts.push(`${JSON.stringify(tabId)}:${this.escapedTabBlob(tabId, blob)}`)
    }
    for (const cachedTabId of this.tabBlobJson.keys()) {
      if (!(cachedTabId in tabBlobs)) this.tabBlobJson.delete(cachedTabId)
    }
    const head = JSON.stringify(rest)
    const serialized = `${head.slice(0, -1)},"tabBlobs":{${blobParts.join(',')}}}`
    this.shellWriteQueue = this.shellWriteQueue
      .then(() => this.writeShellFileNow(serialized, keepBackup))
      .catch((error) => {
        // 一次写盘失败不能让后续写盘永远卡住，保留日志继续排队。
        console.error('保险库外壳写盘失败', error)
      })
  }

  /** 返回 blob 对应的 JSON 字符串字面量；同一份 blob 只转义一次。 */
  private escapedTabBlob(tabId: string, blob: string): string {
    const cached = this.tabBlobJson.get(tabId)
    if (cached && cached.blob === blob) return cached.json
    const json = JSON.stringify(blob)
    this.tabBlobJson.set(tabId, { blob, json })
    return json
  }

  private async writeShellFileNow(
    serialized: string,
    keepBackup: boolean
  ): Promise<void> {
    if (keepBackup && existsSync(this.shellPath)) {
      try {
        await fsPromises.copyFile(this.shellPath, this.backupPath)
      } catch {
        // 备份失败不影响主文件写入。
      }
    }
    const tempPath = this.shellPath + '.' + process.pid + '.tmp'
    const file = await fsPromises.open(tempPath, 'w', 0o600)
    try {
      await file.writeFile(serialized)
      await file.sync()
    } finally {
      await file.close()
    }
    await fsPromises.rename(tempPath, this.shellPath)
  }

  async exportEncryptedTo(destination: string, password: string): Promise<void> {
    const data = this.requireData()
    const serialized = await encryptBufferWithPassword(
      Buffer.from(JSON.stringify(data), 'utf8'),
      password,
      'autologin-vault'
    )
    writeSerializedEnvelope(destination, serialized)
  }

  /** 只把给定的库快照导出成 .autologin 配置，不会带上保险库里的其它库。 */
  async exportSnapshotEncryptedTo(
    destination: string,
    snapshot: VaultData,
    password: string
  ): Promise<void> {
    const serialized = await encryptBufferWithPassword(
      Buffer.from(JSON.stringify(snapshot), 'utf8'),
      password,
      'autologin-vault'
    )
    writeSerializedEnvelope(destination, serialized)
  }

  async copyEncryptedTo(destination: string): Promise<void> {
    await this.flushShellWrite()
    copyFileSync(this.path, destination)
  }

  async readEncryptedSnapshot(sourcePath: string, password: string): Promise<VaultData> {
    const text = await fsPromises.readFile(sourcePath, 'utf8')
    const envelope = parseEnvelope(text, 'autologin-vault')
    const decrypted = await decryptEnvelope(envelope, password)
    const parsed = vaultDataSchema.safeParse(decrypted.data)
    decrypted.key.fill(0)
    if (!parsed.success) {
      throw new VaultError('保险库文件已损坏', 'CORRUPTED')
    }
    return parsed.data
  }

  /** 单库镜像文件：用该库自己的密钥加密，锁定状态下禁止写。 */
  writeTabSnapshot(destination: string, tabId: string, snapshot: VaultData): void {
    const tabKey = this.tabKeys.get(tabId)
    if (!tabKey) {
      throw new VaultError('数据库已锁定', 'LOCKED')
    }
    const envelope = buildEnvelopeFromKey(
      Buffer.from(JSON.stringify(snapshot), 'utf8'),
      tabKey.key,
      tabKey.salt,
      'autologin-vault',
      tabKey.cipher,
      tabKey.kdf
    )
    writeSerializedEnvelope(destination, JSON.stringify(envelope))
  }

  writeEncryptedSnapshot(destination: string, snapshot: VaultData): void {
    const tabId = snapshot.tabs[0]?.id
    if (!tabId) {
      throw new VaultError('快照缺少数据库标识', 'INVALID')
    }
    this.writeTabSnapshot(destination, tabId, snapshot)
  }

  async restoreEncryptedFrom(sourcePath: string): Promise<void> {
    await this.flushShellWrite()
    const text = readFileSync(sourcePath, 'utf8')
    let parsed: Partial<VaultShell> | null = null
    try {
      parsed = JSON.parse(text) as Partial<VaultShell>
    } catch {
      parsed = null
    }
    if (!parsed || parsed.schemaVersion !== 2 || !parsed.tabBlobs) {
      throw new VaultError(
        '该备份来自旧版单一主密码保险库，已无法在新版本中直接恢复',
        'INVALID'
      )
    }
    this.wipeTabKeys()
    this.clearLockTimer()
    this.shell = null
    this.data = null
    copyFileSync(sourcePath, this.shellPath)
    if (existsSync(this.backupPath)) {
      try {
        rmSync(this.backupPath, { force: true })
      } catch {
        // 忽略
      }
    }
    this.initShell()
    // 统一账号是 DPAPI 封存的本机数据，不跟着 vault.json 走：
    // 恢复备份之后仍然沿用当前这份，别让它们变成空列表。
    if (this.sealedIdentities) {
      this.identitiesSealed = true
      this.applySealedIdentities(this.sealedIdentities)
    }
  }

  clearAllFiles(): void {
    this.wipeTabKeys()
    this.clearLockTimer()
    this.shell = null
    this.data = null
    this.unsealRun = null
    this.sealedIdentities = null
    this.sealedIdentityJson = null
    this.pendingIdentityJson = null
    this.identitiesSealed = false
    this.identitySealBroken = false
    for (const target of [
      this.shellPath,
      this.backupPath,
      this.legacyPath,
      this.legacyPath + '.bak',
      this.legacyPath + '.migrated',
      this.identitiesSealPath
    ]) {
      try {
        rmSync(target, { force: true })
      } catch {
        // 忽略
      }
    }
  }
}
/** 信封里记录的 argon2id 参数：解锁一律按文件里的值派生，不按当前设置。 */
function envelopeKdf(envelope: VaultEnvelope): VaultKdfParams {
  return {
    memoryKiB: envelope.kdf.memoryKiB,
    iterations: envelope.kdf.iterations,
    parallelism: envelope.kdf.parallelism
  }
}

async function deriveKey(
  password: string,
  salt: Buffer,
  params: VaultKdfParams
): Promise<Buffer> {
  const key = await argon2id({
    password,
    salt,
    parallelism: params.parallelism,
    iterations: params.iterations,
    memorySize: params.memoryKiB,
    hashLength: KEY_LENGTH,
    outputType: 'binary'
  })
  return Buffer.from(key)
}

async function decryptEnvelope(
  envelope: VaultEnvelope,
  password: string
): Promise<{ data: unknown; key: Buffer }> {
  const salt = Buffer.from(envelope.kdf.salt, 'base64')
  const key = await deriveKey(password, salt, envelopeKdf(envelope))
  try {
    const decipher = createDecipheriv(
      envelope.cipher.name,
      key,
      Buffer.from(envelope.cipher.iv, 'base64')
    ) as Decipheriv & { setAuthTag(tag: Buffer): void }
    decipher.setAuthTag(Buffer.from(envelope.cipher.tag, 'base64'))
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final()
    ])
    return { data: JSON.parse(plaintext.toString('utf8')), key }
  } catch {
    key.fill(0)
    throw new VaultError('密码不正确，或加密文件已损坏', 'WRONG_PASSWORD')
  }
}

/**
 * 用任意密码把一个二进制载荷封装成 AutoLogin 信封（argon2id + AES-256-GCM）。
 * 导出数据库（autologin-vault）与加密 CSV（autologin-csv）共用这套格式。
 */
export async function encryptBufferWithPassword(
  plaintext: Buffer,
  password: string,
  format: ExportEnvelopeFormat
): Promise<string> {
  const salt = randomBytes(SALT_LENGTH)
  const params = kdfParamsFor(DEFAULT_VAULT_CRYPTO.kdf)
  const key = await deriveKey(password, salt, params)
  try {
    return JSON.stringify(
      buildEnvelopeFromKey(plaintext, key, salt, format, DEFAULT_VAULT_CRYPTO.cipher, params)
    )
  } finally {
    key.fill(0)
  }
}

export async function decryptBufferWithPassword(
  serialized: string,
  password: string,
  format: ExportEnvelopeFormat
): Promise<Buffer> {
  const envelope = parseEnvelope(serialized, format)
  const salt = Buffer.from(envelope.kdf.salt, 'base64')
  const key = await deriveKey(password, salt, envelopeKdf(envelope))
  try {
    const decipher = createDecipheriv(
      envelope.cipher.name,
      key,
      Buffer.from(envelope.cipher.iv, 'base64')
    ) as Decipheriv & { setAuthTag(tag: Buffer): void }
    decipher.setAuthTag(Buffer.from(envelope.cipher.tag, 'base64'))
    return Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
      decipher.final()
    ])
  } catch {
    throw new VaultError('密码不正确或文件已损坏', 'WRONG_PASSWORD')
  } finally {
    key.fill(0)
  }
}

/**
 * 只读文件开头判断是否为加密载荷，避免在「选择文件」阶段就做完整 JSON 解析。
 */
export function detectEnvelopeFormat(text: string): ExportEnvelopeFormat | null {
  const head = text.slice(0, 256)
  if (!head.startsWith('{') || !head.includes('"format"')) {
    return null
  }
  if (head.includes('"autologin-csv"')) return 'autologin-csv'
  if (head.includes('"autologin-vault"')) return 'autologin-vault'
  return null
}

function buildEnvelopeFromKey(
  plaintext: Buffer,
  key: Buffer,
  salt: Buffer,
  format: ExportEnvelopeFormat,
  cipherName: VaultCipher,
  kdf: VaultKdfParams
): VaultEnvelope {
  const iv = randomBytes(IV_LENGTH)
  const cipher = createCipheriv(cipherName, key, iv) as Cipheriv & {
    getAuthTag(): Buffer
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()])
  const tag = cipher.getAuthTag()

  return {
    format,
    version: 1,
    kdf: {
      name: 'argon2id',
      salt: salt.toString('base64'),
      memoryKiB: kdf.memoryKiB,
      iterations: kdf.iterations,
      parallelism: kdf.parallelism,
      keyLength: KEY_LENGTH
    },
    cipher: {
      name: cipherName,
      iv: iv.toString('base64'),
      tag: tag.toString('base64')
    },
    ciphertext: ciphertext.toString('base64')
  }
}

function parseEnvelope(text: string, format: ExportEnvelopeFormat): VaultEnvelope {
  const label = format === 'autologin-vault' ? '保险库文件' : 'CSV 文件'
  try {
    const parsed = JSON.parse(text) as Partial<VaultEnvelope>
    const kdf = parsed.kdf
    const cipher = parsed.cipher
    if (
      parsed.format !== format ||
      parsed.version !== 1 ||
      !kdf ||
      kdf.name !== 'argon2id' ||
      kdf.keyLength !== KEY_LENGTH ||
      !isValidKdfParams({
        memoryKiB: kdf.memoryKiB,
        iterations: kdf.iterations,
        parallelism: kdf.parallelism
      }) ||
      !cipher ||
      !isVaultCipher(cipher.name) ||
      !isBase64OfLength(kdf.salt, SALT_LENGTH) ||
      !isBase64OfLength(cipher.iv, IV_LENGTH) ||
      !isBase64OfLength(cipher.tag, VAULT_TAG_LENGTH) ||
      !isNonEmptyBase64(parsed.ciphertext)
    ) {
      throw new Error('invalid envelope')
    }
    return parsed as VaultEnvelope
  } catch {
    throw new VaultError(`${label}已损坏或格式不正确`, 'CORRUPTED')
  }
}

function writeSerializedEnvelope(destination: string, serialized: string): void {
  const tempPath = `${destination}.${process.pid}.export.tmp`
  mkdirSync(dirname(destination), { recursive: true })
  const file = openSync(tempPath, 'w', 0o600)
  try {
    writeSync(file, serialized)
    fsyncSync(file)
  } finally {
    closeSync(file)
  }

  try {
    renameSync(tempPath, destination)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'EEXIST' || code === 'EPERM') {
      rmSync(destination, { force: true })
      renameSync(tempPath, destination)
    } else {
      rmSync(tempPath, { force: true })
      throw error
    }
  }
}

function normalizeUnlockError(error: unknown): VaultError {
  if (error instanceof VaultError) {
    return error
  }
  return new VaultError('密码不正确，或加密文件已损坏', 'WRONG_PASSWORD')
}

function isBase64OfLength(value: unknown, length: number): boolean {
  if (typeof value !== 'string' || !isBase64(value)) {
    return false
  }
  return Buffer.from(value, 'base64').length === length
}

function isNonEmptyBase64(value: unknown): boolean {
  return typeof value === 'string' && value.length > 0 && isBase64(value)
}

function isBase64(value: string): boolean {
  return value.length % 4 === 0 && /^[a-zA-Z0-9+/]*={0,2}$/.test(value)
}

function createLocalTab(): AccountTab {
  const now = new Date().toISOString()
  return {
    id: DEFAULT_ACCOUNT_TAB_ID,
    name: '本地数据库',
    color: ACCOUNT_TAB_COLORS[0],
    source: 'local',
    hidden: false,
    createdAt: now,
    updatedAt: now
  }
}

function normalizeVaultData(input: VaultData, dataDirectory: string): VaultData {
  const data = structuredClone(input)
  data.tabs = data.tabs.filter(
    (tab) => !isMissingLegacyLocalTab(tab, data, dataDirectory)
  )
  const tabsById = new Map<string, AccountTab>()
  for (const tab of data.tabs) {
    if (!tabsById.has(tab.id)) tabsById.set(tab.id, tab)
  }

  const hasOrphanedData =
    data.sites.length > 0 ||
    data.accounts.length > 0 ||
    data.groupDefinitions.length > 0 ||
    data.deletedAccounts.length > 0
  if (tabsById.size === 0 && hasOrphanedData) {
    const local = createLocalTab()
    data.tabs.unshift(local)
    tabsById.set(local.id, local)
  }
  data.tabs = [...tabsById.values()]

  const normalizeTabId = (tabId: string | undefined): string =>
    tabId && tabsById.has(tabId) ? tabId : data.tabs[0]!.id

  for (const site of data.sites) {
    site.tabId = normalizeTabId(site.tabId)
  }
  for (const account of data.accounts) {
    account.tabId = normalizeTabId(account.tabId)
    const site = data.sites.find((entry) => entry.id === account.siteId)
    if (site) account.tabId = site.tabId
  }
  for (const group of data.groupDefinitions) {
    group.tabId = normalizeTabId(group.tabId)
  }
  for (const record of data.deletedAccounts) {
    record.tabId = normalizeTabId(record.tabId)
    record.site.tabId = record.tabId
    record.account.tabId = record.tabId
  }

  for (const tab of data.tabs) {
    const tabAccounts = data.accounts.filter((account) => account.tabId === tab.id)
    let nextSortOrder = Math.max(
      -1,
      ...tabAccounts.map((account) =>
        typeof account.sortOrder === 'number' ? account.sortOrder : -1
      )
    )
    for (const account of tabAccounts) {
      if (typeof account.sortOrder !== 'number') {
        nextSortOrder += 1
        account.sortOrder = nextSortOrder
      }
    }
  }

  const legacyGroupOrderTabId = tabsById.has(DEFAULT_ACCOUNT_TAB_ID)
    ? DEFAULT_ACCOUNT_TAB_ID
    : data.tabs[0]?.id
  if (
    legacyGroupOrderTabId &&
    !data.settings.groupOrders[legacyGroupOrderTabId] &&
    data.settings.groupOrder.length > 0
  ) {
    data.settings.groupOrders[legacyGroupOrderTabId] = [...data.settings.groupOrder]
  }
  if (data.settings.proxy.mode === 'custom') {
    data.settings.proxy.enabled = true
  }
  return data
}

function isMissingLegacyLocalTab(
  tab: AccountTab,
  data: VaultData,
  dataDirectory: string
): boolean {
  if (
    tab.id !== DEFAULT_ACCOUNT_TAB_ID ||
    tab.source !== 'local' ||
    tab.name !== '本地账号'
  ) {
    return false
  }
  const hasData =
    data.sites.some((site) => site.tabId === tab.id) ||
    data.accounts.some((account) => account.tabId === tab.id) ||
    data.groupDefinitions.some((group) => group.tabId === tab.id) ||
    data.deletedAccounts.some((record) => record.tabId === tab.id)
  if (hasData) return false

  const fileNames = new Set([
    ...(tab.databaseFileName ? [tab.databaseFileName] : []),
    '本地账号.autologin',
    'tab-local.autologin'
  ])
  return [...fileNames].every(
    (fileName) =>
      !existsSync(join(dataDirectory, 'tabs', 'autologin', fileName)) &&
      !existsSync(join(dataDirectory, 'tabs', fileName))
  )
}

/** 本地命令通道超时：属于启动时序问题，不代表 DPAPI 密文坏了。 */
function isNativeTimeout(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('超时')
}

const IDENTITY_SEAL_ENTROPY = 'AutoLogin.VaultShell.Identities.v1'

interface DpapiPayload {
  data: string | number[]
}

function dpapiBytesFromPayload(payload: DpapiPayload): Buffer {
  // 新格式是 base64 字符串；旧版本传过 JSON 数字数组，仍兼容读取。
  return typeof payload.data === 'string'
    ? Buffer.from(payload.data, 'base64')
    : Buffer.from(payload.data)
}

/** 旧版封存文件可能是 `{"data":[...]}` 的 JSON 文本，读取时兼容一次。 */
function readSealBytes(path: string): Buffer {
  const raw = readFileSync(path)
  const text = raw.toString('utf8').trim()
  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const parsed = JSON.parse(text) as unknown
      const listed = Array.isArray(parsed)
        ? parsed
        : (parsed as { data?: unknown } | null)?.data
      if (Array.isArray(listed)) return Buffer.from(listed as number[])
    } catch {
      /* 不是 JSON，按二进制密文处理 */
    }
  }
  return raw
}

async function dpapiProtectBytes(plain: Buffer): Promise<Buffer> {
  const result = await requestNative<DpapiPayload>(
    'dpapi-protect',
    { data: plain.toString('base64'), entropy: IDENTITY_SEAL_ENTROPY },
    15_000
  )
  return dpapiBytesFromPayload(result)
}

async function dpapiUnprotectBytes(sealed: Buffer): Promise<Buffer> {
  const result = await requestNative<DpapiPayload>(
    'dpapi-unprotect',
    { data: sealed.toString('base64'), entropy: IDENTITY_SEAL_ENTROPY },
    15_000
  )
  return dpapiBytesFromPayload(result)
}
