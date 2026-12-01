/**
 * 数据库加密方式：加密算法 + argon2id 密钥派生强度。
 *
 * 主进程用它决定每个库信封里写什么参数，渲染进程用它渲染「常规 · 安全」里的选择器。
 * 解锁时一律按信封里记录的参数派生密钥（不按当前设置），所以改设置不会把老库锁死。
 */

export const VAULT_CIPHERS = ['aes-256-gcm', 'chacha20-poly1305'] as const
export type VaultCipher = (typeof VAULT_CIPHERS)[number]

export const VAULT_KDF_PRESETS = ['standard', 'hardened', 'maximum'] as const
export type VaultKdfPreset = (typeof VAULT_KDF_PRESETS)[number]

/** argon2id 的三个可调参数。 */
export interface VaultKdfParams {
  memoryKiB: number
  iterations: number
  parallelism: number
}

/** 用户选择的加密方式（存进设置，作为新建数据库的默认值）。 */
export interface VaultCryptoProfile {
  cipher: VaultCipher
  kdf: VaultKdfPreset
}

/** 从某个库的信封里读出来的真实参数。 */
export interface VaultCryptoInfo extends VaultKdfParams {
  cipher: VaultCipher
  /** 参数正好等于某个预设时给出预设名，否则为 null（例如从其它版本导入的库）。 */
  kdfPreset: VaultKdfPreset | null
}

export const VAULT_KEY_LENGTH = 32
export const VAULT_SALT_LENGTH = 16
export const VAULT_IV_LENGTH = 12
/** GCM 与 ChaCha20-Poly1305 的认证标签都是 16 字节。 */
export const VAULT_TAG_LENGTH = 16

/** 三档强度：内存越大、轮数越多，暴力破解越难，解锁也越慢。 */
export const VAULT_KDF_PARAMS: Record<VaultKdfPreset, VaultKdfParams> = {
  standard: { memoryKiB: 64 * 1024, iterations: 3, parallelism: 1 },
  hardened: { memoryKiB: 128 * 1024, iterations: 4, parallelism: 1 },
  maximum: { memoryKiB: 256 * 1024, iterations: 6, parallelism: 1 }
}

/** 解析信封时接受的参数范围：允许老版本与未来版本的文件，但拒绝明显被篡改的值。 */
export const VAULT_KDF_LIMITS = {
  minMemoryKiB: 8 * 1024,
  maxMemoryKiB: 512 * 1024,
  minIterations: 1,
  maxIterations: 10,
  minParallelism: 1,
  maxParallelism: 4
} as const

export const DEFAULT_VAULT_CRYPTO: VaultCryptoProfile = {
  cipher: 'aes-256-gcm',
  kdf: 'standard'
}

export function isVaultCipher(value: unknown): value is VaultCipher {
  return typeof value === 'string' && (VAULT_CIPHERS as readonly string[]).includes(value)
}

export function isVaultKdfPreset(value: unknown): value is VaultKdfPreset {
  return typeof value === 'string' && (VAULT_KDF_PRESETS as readonly string[]).includes(value)
}

/** 把任意输入收敛成一个可用的加密方式，坏值一律回落到默认。 */
export function normalizeVaultCrypto(value: unknown): VaultCryptoProfile {
  if (!value || typeof value !== 'object') {
    return { ...DEFAULT_VAULT_CRYPTO }
  }
  const record = value as { cipher?: unknown; kdf?: unknown }
  return {
    cipher: isVaultCipher(record.cipher) ? record.cipher : DEFAULT_VAULT_CRYPTO.cipher,
    kdf: isVaultKdfPreset(record.kdf) ? record.kdf : DEFAULT_VAULT_CRYPTO.kdf
  }
}

export function kdfParamsFor(preset: VaultKdfPreset): VaultKdfParams {
  return VAULT_KDF_PARAMS[preset] ?? VAULT_KDF_PARAMS.standard
}

/** 参数正好匹配某个预设时返回预设名，否则 null。 */
export function kdfPresetFor(params: VaultKdfParams): VaultKdfPreset | null {
  for (const preset of VAULT_KDF_PRESETS) {
    const candidate = VAULT_KDF_PARAMS[preset]
    if (
      candidate.memoryKiB === params.memoryKiB &&
      candidate.iterations === params.iterations &&
      candidate.parallelism === params.parallelism
    ) {
      return preset
    }
  }
  return null
}

export function isValidKdfParams(value: Partial<VaultKdfParams> | null | undefined): boolean {
  if (!value) return false
  const { memoryKiB, iterations, parallelism } = value
  if (!Number.isInteger(memoryKiB) || !Number.isInteger(iterations) || !Number.isInteger(parallelism)) {
    return false
  }
  return (
    (memoryKiB as number) >= VAULT_KDF_LIMITS.minMemoryKiB &&
    (memoryKiB as number) <= VAULT_KDF_LIMITS.maxMemoryKiB &&
    (iterations as number) >= VAULT_KDF_LIMITS.minIterations &&
    (iterations as number) <= VAULT_KDF_LIMITS.maxIterations &&
    (parallelism as number) >= VAULT_KDF_LIMITS.minParallelism &&
    (parallelism as number) <= VAULT_KDF_LIMITS.maxParallelism
  )
}

/** 同一套参数？用于界面判断「当前库已经是这个加密方式」。 */
export function sameVaultCrypto(a: VaultCryptoInfo, profile: VaultCryptoProfile): boolean {
  if (a.cipher !== profile.cipher) return false
  const params = kdfParamsFor(profile.kdf)
  return (
    a.memoryKiB === params.memoryKiB &&
    a.iterations === params.iterations &&
    a.parallelism === params.parallelism
  )
}
