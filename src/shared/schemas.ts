import { z } from 'zod'
import { isDatabaseNameFileSafe } from './database-files'
import { DEFAULT_VAULT_CRYPTO, VAULT_CIPHERS, VAULT_KDF_PRESETS } from './vault-crypto'
import {
  ACCOUNT_TAB_COLORS,
  ACCOUNT_TAB_SOURCES,
  APP_LANGUAGES,
  AUTO_LOCK_OPTIONS,
  COLOR_MODES,
  CREDENTIAL_HISTORY_MAX_ENTRIES,
  DEFAULT_ACCOUNT_TAB_ID,
  DEFAULT_PROXY_TEST_URL,
  FONT_SIZE_SCALE_MAX,
  FONT_SIZE_SCALE_MIN,
  FONT_SIZE_SCALE_STEP,
  GROUP_NAME_MAX_LENGTH,
  GROUP_PATH_MAX_LENGTH,
  DEFAULT_TRASH_RETENTION_DAYS,
  INTERFACE_SCALE_MAX,
  INTERFACE_SCALE_MIN,
  LOGIN_BROWSERS,
  LOGIN_STRATEGIES,
  PROXY_MODES,
  PROXY_PROTOCOLS
} from './types'
import type { RecipeStep } from './types'

const httpUrl = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    try {
      const url = new URL(value)
      return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
      return false
    }
  }, '请输入有效的 http 或 https 地址')

const originSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => {
    try {
      const url = new URL(value)
      return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value
    } catch {
      return false
    }
  }, '来源地址无效')

const idSchema = z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/, '标识格式无效')

const groupNameSchema = z
  .string()
  .trim()
  .min(1, '分组名称不能为空')
  .max(GROUP_NAME_MAX_LENGTH, `分组名称不能超过 ${GROUP_NAME_MAX_LENGTH} 个字符`)
  .regex(/^[\p{L}\p{N} _-]+$/u, '分组名称不能包含特殊字符')

const groupPathSchema = z.string().trim().min(1).max(GROUP_PATH_MAX_LENGTH)
const tabIdSchema = idSchema.default(DEFAULT_ACCOUNT_TAB_ID)
const tabNameSchema = z.string().trim().min(1, '标签页名称不能为空').max(40)
const tabFileSafeNameSchema = tabNameSchema.refine(
  isDatabaseNameFileSafe,
  '数据库名称必须是有效的 Windows 文件名'
)
const tabColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, '标签页颜色无效')
const tabDatabaseFileNameSchema = z
  .string()
  .trim()
  .min(5)
  .max(180)
  .regex(
    /^[^<>:"/\\|?*\u0000-\u001f]+\.(autologin|kdbx|csv|html?)$/i,
    '数据库文件名无效'
  )

const defaultLocalTab = {
  id: DEFAULT_ACCOUNT_TAB_ID,
  name: '本地数据库',
  color: ACCOUNT_TAB_COLORS[0],
  source: 'local' as const,
  hidden: false,
  createdAt: '1970-01-01T00:00:00.000Z',
  updatedAt: '1970-01-01T00:00:00.000Z'
}

export const accountTabSchema = z.object({
  id: idSchema,
  name: tabNameSchema,
  color: tabColorSchema,
  source: z.enum(ACCOUNT_TAB_SOURCES),
  databaseFileName: tabDatabaseFileNameSchema.optional(),
  sourcePath: z.string().min(1).optional(),
  hidden: z.boolean().default(false),
  createdAt: z.string(),
  updatedAt: z.string()
})

const siteIconDataUrlSchema = z
  .string()
  .max(750_000, '账号图标不能超过 750 KB')
  .regex(
    /^data:image\/[a-zA-Z0-9.+-]+;base64,[a-zA-Z0-9+/]+={0,2}$/,
    '账号图标格式无效'
  )

const hudLogoDataUrlSchema = z
  .string()
  .max(750_000, '悬浮球图标不能超过 750 KB')
  .regex(/^data:image\/[a-zA-Z0-9.+-]+;base64,[a-zA-Z0-9+/]+={0,2}$/, '悬浮球图标格式无效')

export const selectorSpecSchema = z.object({
  candidates: z.array(z.string().min(1)).min(1).max(8),
  text: z.string().max(120).optional()
})

/** 智能合并时被折叠的原始步骤，最多保留 30 个（与流程步数上限一致）。 */
const mergedFromSchema = z.array(z.lazy(() => recipeStepSchema)).max(30).optional()

export const recipeStepSchema: z.ZodType<RecipeStep> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({
      id: z.string().min(1),
      type: z.enum(['fillUsername', 'fillPassword']),
      selector: selectorSpecSchema,
      policy: z.enum(['must', 'continue']).optional(),
      mergedFrom: mergedFromSchema
    }),
    z.object({
      id: z.string().min(1),
      type: z.literal('click'),
      selector: selectorSpecSchema,
      navigationExpected: z.boolean().optional(),
      policy: z.enum(['must', 'continue']).optional(),
      mergedFrom: mergedFromSchema
    }),
    z.object({
      id: z.string().min(1),
      type: z.literal('press'),
      selector: selectorSpecSchema,
      key: z.string().min(1).max(30),
      policy: z.enum(['must', 'continue']).optional(),
      mergedFrom: mergedFromSchema
    }),
    z.object({
      id: z.string().min(1),
      type: z.literal('focusChallenge'),
      selector: selectorSpecSchema.optional(),
      policy: z.enum(['must', 'continue']).optional(),
      mergedFrom: mergedFromSchema
    }),
    z.object({
      id: z.string().min(1),
      type: z.literal('paste'),
      selector: selectorSpecSchema,
      source: z.enum(['username', 'password', 'literal']),
      policy: z.enum(['must', 'continue']).optional(),
      mergedFrom: mergedFromSchema
    }),
    z.object({
      id: z.string().min(1),
      type: z.literal('acceptCertWarning'),
      optional: z.literal(true),
      policy: z.enum(['must', 'continue']).optional(),
      mergedFrom: mergedFromSchema
    })
  ])
)

export const loginRecipeSchema = z.object({
  version: z.literal(1),
  startUrl: httpUrl,
  allowedOrigins: z.array(originSchema).min(1),
  steps: z.array(recipeStepSchema).max(30),
  successCheck: z
    .object({
      exactPath: z.boolean().optional(),
      urlPrefix: httpUrl.optional(),
      selector: selectorSpecSchema.optional()
    })
    .optional(),
  manualChallenge: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string()
})

export const siteSchema = z.object({
  id: idSchema,
  tabId: tabIdSchema,
  name: z.string().min(1).max(80),
  startUrl: httpUrl.or(z.literal('')),
  allowedOrigins: z.array(originSchema),
  autoSubmit: z.boolean(),
  group: groupPathSchema.optional(),
  icon: siteIconDataUrlSchema.optional(),
  note: z.string().max(2000).optional(),
  recipe: loginRecipeSchema.optional(),
  needsReview: z.boolean().optional(),
  createdAt: z.string(),
  updatedAt: z.string()
})

export const identityPlatformSchema = z.enum([
  'google',
  'github',
  'apple',
  'microsoft',
  'feishu',
  'custom'
])

export const otpConfigSchema = z.object({
  algorithm: z.enum(['SHA1', 'SHA256', 'SHA512']),
  digits: z.union([z.literal(6), z.literal(7), z.literal(8)]),
  period: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  type: z.literal('totp')
})

/** 统一账号（身份）：只存平台 + 用户名 + 密码，站点账号通过 identityId 引用它。 */
export const reusableIdentitySchema = z.object({
  id: idSchema,
  tabId: tabIdSchema,
  platform: identityPlatformSchema,
  platformName: z.string().trim().min(1).max(40),
  username: z.string().trim().min(1).max(320),
  password: z.string().max(2048),
  enabled: z.boolean().default(true),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUsedAt: z.string().optional(),
  siteUrl: z.string().trim().max(2048).optional(),
  verifiedAt: z.string().optional(),
  otpSecret: z.string().max(512).optional(),
  otpIssuer: z.string().trim().max(120).optional(),
  otpConfig: otpConfigSchema.optional()
})

export const accountRecipeSchema = z.object({
  id: idSchema,
  name: z.string().trim().min(1).max(60),
  recipe: loginRecipeSchema
})

const selectorInputSchema = z
  .string()
  .trim()
  .min(1, '请输入 CSS Selector')
  .max(500, 'CSS Selector 不能超过 500 个字符')
  .refine((value) => !/[\u0000-\u001f\u007f]/.test(value), 'CSS Selector 包含无效字符')

export const manualLoginSelectorsSchema = z
  .object({
    username: selectorInputSchema.optional(),
    password: selectorInputSchema.optional(),
    submit: selectorInputSchema.optional()
  })
  .strict()


export const storedAccountSchema = z.object({
  id: idSchema,
  tabId: tabIdSchema,
  siteId: idSchema,
  identityId: idSchema.optional(),
  label: z.string().min(1).max(80),
  username: z.string().max(320),
  needsUsername: z.boolean().optional(),
  needsSecret: z.boolean().optional(),
  password: z.string().max(2048),
  credentialHistory: z
    .array(
      z.object({
        id: idSchema,
        username: z.string().max(320),
        password: z.string().max(2048),
        validFrom: z.string(),
        validUntil: z.string()
      })
    )
    .max(CREDENTIAL_HISTORY_MAX_ENTRIES)
    .default([]),
  credentialUpdatedAt: z.string().optional(),
  favorite: z.boolean(),
  loginStrategy: z.enum(LOGIN_STRATEGIES).default('auto'),
  loginBrowser: z.enum(LOGIN_BROWSERS).default('standalone'),
  pureBrowserMode: z.boolean().optional(),
  manualSelectors: manualLoginSelectorsSchema.optional(),
  manualSteps: z.array(recipeStepSchema).max(30).optional(),
  recipes: z.array(accountRecipeSchema).max(3).default([]),
  activeRecipeId: idSchema.optional(),
  note: z.string().max(2000).optional(),
  hasOtp: z.boolean().optional(),
  otpSecret: z.string().max(512).optional(),
  otpIssuer: z.string().max(120).optional(),
  otpConfig: otpConfigSchema.optional(),
  lastUsedAt: z.string().optional(),
  sortOrder: z.number().int().min(0).max(1_000_000).optional(),
  createdAt: z.string(),
  updatedAt: z.string()
})

const autoLockMinutesSchema = z.union([
  z.literal(AUTO_LOCK_OPTIONS[0]),
  z.literal(AUTO_LOCK_OPTIONS[1]),
  z.literal(AUTO_LOCK_OPTIONS[2]),
  z.literal(AUTO_LOCK_OPTIONS[3]),
  z.literal(AUTO_LOCK_OPTIONS[4])
])

const colorModeSchema = z.enum(COLOR_MODES)
const languageSchema = z.enum(APP_LANGUAGES)

const interfaceScaleSchema = z
  .number()
  .int()
  .min(INTERFACE_SCALE_MIN)
  .max(INTERFACE_SCALE_MAX)
  .multipleOf(5)

const fontSizeScaleSchema = z
  .number()
  .int()
  .min(FONT_SIZE_SCALE_MIN)
  .max(FONT_SIZE_SCALE_MAX)
  .multipleOf(FONT_SIZE_SCALE_STEP)

const groupOrderSchema = z
  .array(groupPathSchema)
  .max(500)
  .refine((groups) => new Set(groups).size === groups.length, '分组顺序不能包含重复项')

export const proxySettingsSchema = z
  .object({
    mode: z.enum(PROXY_MODES).default('custom'),
    enabled: z.boolean(),
    protocol: z.enum(PROXY_PROTOCOLS),
    host: z.string().trim().max(255),
    port: z.number().int().min(1).max(65535),
    bypassList: z.string().trim().max(1000),
    testUrl: z
      .string()
      .trim()
      .max(2048)
      .default(DEFAULT_PROXY_TEST_URL)
      .refine((value) => {
        try {
          const url = new URL(value)
          return url.protocol === 'http:' || url.protocol === 'https:'
        } catch {
          return false
        }
      }, '测试 URL 必须是有效的 http/https 地址')
  })

const defaultProxySettings = {
  mode: 'custom' as const,
  enabled: true,
  protocol: 'http' as const,
  host: '',
  port: 8080,
  bypassList: 'localhost, 127.0.0.1, ::1',
  testUrl: DEFAULT_PROXY_TEST_URL
}

/** 数据库加密方式：算法 + argon2id 强度档位。 */
const vaultCryptoProfileSchema = z.object({
  cipher: z.enum(VAULT_CIPHERS),
  kdf: z.enum(VAULT_KDF_PRESETS)
})

/** Chromium 的 SPKI 指纹：SHA-256 的 base64，末尾最多一个 '=' 填充。 */
const trustedCertificateSpkiSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9+/]{43}={0,1}$/, '证书指纹必须是 SHA-256 的 base64')

export const appSettingsSchema = z.object({
  autoLockMinutes: autoLockMinutesSchema.default(10),
  trashRetentionDays: z
    .union([z.literal(3), z.literal(7), z.literal(15), z.literal(30)])
    .default(DEFAULT_TRASH_RETENTION_DAYS),
  colorMode: colorModeSchema.default('light'),
  language: languageSchema.default('zh-CN'),
  interfaceScale: interfaceScaleSchema.default(110),
  fontSizeScale: fontSizeScaleSchema.default(100).catch(100),
  loginFailureThreshold: z.number().int().min(0).max(10).default(3),
  accountCopyShortcutEnabled: z.boolean().default(false),
  accountCopyShortcut: z.string().trim().min(1).max(40).default('Ctrl+C'),
  accountUsernameCopyShortcut: z.string().trim().min(1).max(40).default('Ctrl+B'),
  accountUrlCopyShortcut: z.string().trim().min(1).max(40).default('Ctrl+U'),
  hudUsernameShortcut: z.string().trim().min(1).max(40).default('Ctrl+Shift+U'),
  hudPasswordShortcut: z.string().trim().min(1).max(40).default('Ctrl+Shift+P'),
  hudOtpShortcut: z.string().trim().min(1).max(40).default('Ctrl+Shift+O'),
  hudFinishShortcut: z.string().trim().min(1).max(40).default('Ctrl+Shift+Enter'),
  proxy: proxySettingsSchema.default(defaultProxySettings),
  recordingDraftDirectory: z.string().trim().max(4096).default(''),
  defaultLoginBrowser: z.enum(LOGIN_BROWSERS).default('builtin'),
  browserExecutablePath: z.string().trim().max(4096).default(''),
  pureBrowserMode: z.boolean().default(true),
  trustedCertificateSpki: z.array(trustedCertificateSpkiSchema).max(64).default([]),
  restoreLastDatabase: z.boolean().default(true),
  keepClosedDatabases: z.boolean().default(true),
  browserUrlMatching: z.boolean().default(true),
  hudEnabled: z.boolean().default(true),
  hudLogo: z.union([z.literal(''), hudLogoDataUrlSchema]).default(''),
  captchaOcrEnabled: z.boolean().default(true),
  showAccountOtp: z.boolean().default(false),
  autoAcceptAgreements: z.boolean().default(true),
  defaultAutoSubmit: z.boolean().default(true),
  databaseCrypto: vaultCryptoProfileSchema.default(DEFAULT_VAULT_CRYPTO),
  defaultDatabaseHello: z.boolean().default(true),
  groupOrder: groupOrderSchema.default([]),
  groupOrders: z.record(z.string(), groupOrderSchema).default({}),
  recentDatabases: z
    .array(
      z.object({
        path: z.string().trim().min(1).max(4096),
        name: z.string().trim().min(1).max(200),
        kind: z.enum(['autologin', 'kdbx']),
        lastOpenedAt: z.string().trim().min(1).max(40)
      })
    )
    .max(24)
    .default([])
})

export const appSettingsPatchSchema = z
  .object({
    autoLockMinutes: autoLockMinutesSchema.optional(),
    trashRetentionDays: z
      .union([z.literal(3), z.literal(7), z.literal(15), z.literal(30)])
      .optional(),
    colorMode: colorModeSchema.optional(),
    language: languageSchema.optional(),
    interfaceScale: interfaceScaleSchema.optional(),
    fontSizeScale: fontSizeScaleSchema.optional(),
    loginFailureThreshold: z.number().int().min(0).max(10).optional(),
    accountCopyShortcutEnabled: z.boolean().optional(),
    accountCopyShortcut: z.string().trim().min(1).max(40).optional(),
    accountUsernameCopyShortcut: z.string().trim().min(1).max(40).optional(),
    accountUrlCopyShortcut: z.string().trim().min(1).max(40).optional(),
    hudUsernameShortcut: z.string().trim().min(1).max(40).optional(),
    hudPasswordShortcut: z.string().trim().min(1).max(40).optional(),
    hudOtpShortcut: z.string().trim().min(1).max(40).optional(),
    hudFinishShortcut: z.string().trim().min(1).max(40).optional(),
    proxy: proxySettingsSchema.optional(),
    recordingDraftDirectory: z.string().trim().max(4096).optional(),
    defaultLoginBrowser: z.enum(LOGIN_BROWSERS).optional(),
    browserExecutablePath: z.string().trim().max(4096).optional(),
    pureBrowserMode: z.boolean().optional(),
    trustedCertificateSpki: z.array(trustedCertificateSpkiSchema).max(64).optional(),
    restoreLastDatabase: z.boolean().optional(),
    keepClosedDatabases: z.boolean().optional(),
    browserUrlMatching: z.boolean().optional(),
    hudEnabled: z.boolean().optional(),
    hudLogo: z.union([z.literal(''), hudLogoDataUrlSchema]).optional(),
    captchaOcrEnabled: z.boolean().optional(),
    showAccountOtp: z.boolean().optional(),
    autoAcceptAgreements: z.boolean().optional(),
    defaultAutoSubmit: z.boolean().optional(),
    databaseCrypto: vaultCryptoProfileSchema.optional(),
    defaultDatabaseHello: z.boolean().optional(),
    groupOrder: groupOrderSchema.optional(),
    groupOrders: z.record(z.string(), groupOrderSchema).optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少需要更新一项设置'
  })

export const vaultDataSchema = z.object({
  schemaVersion: z.literal(1),
  tabs: z.array(accountTabSchema).default([defaultLocalTab]),
  sites: z.array(siteSchema),
  accounts: z.array(storedAccountSchema),
  groupDefinitions: z
    .array(
      z.object({
        tabId: tabIdSchema,
        path: groupPathSchema,
        name: z.string().trim().min(1).max(GROUP_PATH_MAX_LENGTH),
        createdAt: z.string(),
        updatedAt: z.string()
      })
    )
    .max(500)
    .default([]),
  deletedAccounts: z
    .array(
      z.object({
        account: storedAccountSchema,
        site: siteSchema,
        tabId: tabIdSchema,
        deletedAt: z.string()
      })
    )
    .max(500)
    .default([]),
  identities: z.array(reusableIdentitySchema).max(2000).default([]),
  favoriteGroups: z.array(groupPathSchema).default([]),
  settings: appSettingsSchema
})

export const masterPasswordSchema = z.string().min(10, '主密码至少需要 10 个字符').max(256)

export const siteInputSchema = z.object({
  id: idSchema.optional(),
  tabId: tabIdSchema.optional(),
  name: z.string().trim().min(1, '请输入站点名称').max(80),
  startUrl: httpUrl.or(z.literal('')),
  allowedOrigins: z.array(originSchema).optional(),
  autoSubmit: z.boolean(),
  group: groupPathSchema.optional(),
  icon: siteIconDataUrlSchema.optional()
})

export const siteIconFetchInputSchema = z
  .object({
    url: httpUrl
  })
  .strict()

export const groupCreateInputSchema = z
  .object({
    tabId: tabIdSchema.optional(),
    parentPath: groupPathSchema.optional(),
    name: groupNameSchema
  })
  .strict()

export const groupMoveInputSchema = z
  .object({
    tabId: tabIdSchema.optional(),
    fromPath: groupPathSchema,
    parentPath: groupPathSchema.optional()
  })
  .strict()

export const accountCreateInputSchema = z.object({
  siteId: idSchema,
  identityId: idSchema.optional(),
  label: z.string().trim().min(1, '请输入账号名称').max(80),
  // Credentials are optional so entries can be created now and completed later.
  username: z.string().trim().max(320),
  password: z.string().max(2048),
  favorite: z.boolean().optional(),
  loginStrategy: z.enum(LOGIN_STRATEGIES).optional(),
  loginBrowser: z.enum(LOGIN_BROWSERS).optional(),
  pureBrowserMode: z.boolean().optional(),
  manualSelectors: manualLoginSelectorsSchema.optional(),
  manualSteps: z.array(recipeStepSchema).max(30).optional(),
  note: z.string().max(2000).optional(),
  otpSecret: z.string().max(512).optional(),
  otpIssuer: z.string().max(120).optional(),
  otpConfig: otpConfigSchema.optional()
})

export const accountUpdateInputSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  // null 表示解除引用（把当前用户名密码留在账号自己身上）
  identityId: idSchema.nullable().optional(),
  username: z.string().trim().max(320).optional(),
  password: z.string().max(2048).optional(),
  favorite: z.boolean().optional(),
  activeRecipeId: idSchema.optional(),
  loginStrategy: z.enum(LOGIN_STRATEGIES).optional(),
  loginBrowser: z.enum(LOGIN_BROWSERS).optional(),
  pureBrowserMode: z.boolean().optional(),
  manualSelectors: manualLoginSelectorsSchema.optional(),
  manualSteps: z.array(recipeStepSchema).max(30).optional(),
  note: z.string().max(2000).optional(),
  otpSecret: z.string().max(512).optional(),
  otpIssuer: z.string().max(120).optional(),
  otpConfig: otpConfigSchema.optional()
})

export const identityCreateInputSchema = z.object({
  tabId: tabIdSchema.optional(),
  platform: identityPlatformSchema,
  platformName: z.string().trim().min(1).max(40).optional(),
  username: z.string().trim().min(1, '请输入统一账号的用户名').max(320),
  password: z.string().max(2048),
  enabled: z.boolean().optional(),
  siteUrl: z.string().trim().max(2048).optional(),
  otpSecret: z.string().max(512).optional(),
  otpIssuer: z.string().trim().max(120).optional(),
  otpConfig: otpConfigSchema.optional()
})

export const identityUpdateInputSchema = z
  .object({
    platform: identityPlatformSchema.optional(),
    platformName: z.string().trim().min(1).max(40).optional(),
    username: z.string().trim().min(1, '请输入统一账号的用户名').max(320).optional(),
    password: z.string().max(2048).optional(),
    enabled: z.boolean().optional(),
    siteUrl: z.string().trim().max(2048).optional(),
    otpSecret: z.string().max(512).optional(),
    otpIssuer: z.string().trim().max(120).optional(),
    otpConfig: otpConfigSchema.optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, { message: '至少需要更新一项' })

export const identityRemoveInputSchema = z
  .object({ mode: z.enum(['keep', 'remove']) })
  .strict()

export const identityImportInputSchema = identityCreateInputSchema.extend({
  accountIds: z.array(idSchema).max(500).optional()
})

export const identityReferenceInputSchema = z
  .object({
    identityId: idSchema,
    accountIds: z
      .array(idSchema)
      .min(1)
      .max(500)
      .refine((ids) => new Set(ids).size === ids.length, '账号标识不能重复')
  })
  .strict()

export const accountRecipeUpdateInputSchema = z
  .object({
    accountId: idSchema,
    recipeId: idSchema,
    steps: z.array(recipeStepSchema).max(30)
  })
  .strict()

export const accountBatchStrategyInputSchema = z
  .object({
    accountIds: z
      .array(idSchema)
      .min(1)
      .max(500)
      .refine((ids) => new Set(ids).size === ids.length, '账号标识不能重复'),
    loginStrategy: z.enum(LOGIN_STRATEGIES),
    loginBrowser: z.enum(LOGIN_BROWSERS).optional(),
    autoSubmit: z.boolean().optional(),
    pureBrowserMode: z.boolean().optional(),
    manualSelectors: manualLoginSelectorsSchema.optional(),
    manualSteps: z.array(recipeStepSchema).max(30).optional()
  })
  .strict()

export const accountIdsSchema = z
  .array(idSchema)
  .min(1)
  .max(500)
  .refine((ids) => new Set(ids).size === ids.length, '账号标识不能重复')

export const accountBatchIconFetchInputSchema = accountIdsSchema

export const accountBatchIconInputSchema = z
  .object({
    accountIds: accountIdsSchema,
    icon: siteIconDataUrlSchema
  })
  .strict()

export const accountDuplicateInputSchema = accountIdsSchema
export const accountDeleteManyInputSchema = accountIdsSchema

export const accountReorderInputSchema = z
  .object({
    accountIds: accountIdsSchema,
    tabId: tabIdSchema.optional()
  })
  .strict()

export const accountMoveInputSchema = z
  .object({
    accountIds: accountIdsSchema,
    groupPath: groupPathSchema.optional(),
    tabId: tabIdSchema.optional()
  })
  .strict()

export const databasePasswordSchema = z
  .string()
  .min(10, '数据库密码至少需要 10 个字符')
  .max(256)

export const accountTabCreateInputSchema = z
  .object({
    name: tabFileSafeNameSchema.optional(),
    color: tabColorSchema.optional(),
    source: z.enum(['local', 'bookmarks']).optional(),
    password: databasePasswordSchema.optional(),
    helloGate: z.boolean().optional()
  })
  .strict()
  .optional()

export const accountTabUpdateInputSchema = z
  .object({
    name: tabFileSafeNameSchema.optional(),
    color: tabColorSchema.optional()
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, {
    message: '至少需要更新一项标签页属性'
  })

export const loginStartSchema = z.object({
  accountId: idSchema,
  mode: z.enum(['login', 'record']),
  /** 重新生成流程时传入：录制完成会替换这条原流程。 */
  replaceRecipeId: idSchema.optional()
})

export const loginFinishRecordingSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional()
  })
  .strict()
  .optional()

export const loginBatchStartSchema = z.array(idSchema).min(1).max(500)

export const loginTrialCancelSchema = z.object({ startedAt: z.number().int().nonnegative() }).strict()

export const loginTrialStartSchema = z
  .object({
    openTarget: z.boolean().optional(),
    accountId: idSchema.optional()
  })
  .strict()

export const embeddedBrowserBoundsSchema = z
  .object({
    x: z.number().finite().min(-100_000).max(100_000),
    y: z.number().finite().min(-100_000).max(100_000),
    width: z.number().finite().min(1).max(100_000),
    height: z.number().finite().min(1).max(100_000)
  })
  .strict()

export const selectorTestInputSchema = z
  .object({
    accountId: idSchema,
    field: z.enum(['username', 'password', 'submit']),
    selector: selectorInputSchema,
    url: httpUrl.optional(),
    steps: z.array(recipeStepSchema).max(30).optional()
  })
  .strict()

export const favoriteGroupInputSchema = z.object({
  groupName: groupPathSchema,
  favorite: z.boolean()
})

export const groupRenameInputSchema = z
  .object({
    tabId: tabIdSchema.optional(),
    fromName: groupPathSchema,
    toName: groupNameSchema
  })
  .strict()

export const groupDeleteInputSchema = z
  .object({
    tabId: tabIdSchema.optional(),
    groupName: groupPathSchema
  })
  .strict()

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  nextPassword: masterPasswordSchema
})

export const vaultHelloGateSchema = z
  .object({
    tabId: idSchema,
    enabled: z.boolean()
  })
  .strict()

export const vaultTabUnlockSchema = z
  .object({
    tabId: idSchema,
    password: z.string().min(1).max(256)
  })
  .strict()

export const vaultTabPasswordSchema = z
  .object({
    tabId: idSchema,
    currentPassword: z.string().min(1).max(256),
    nextPassword: databasePasswordSchema
  })
  .strict()

export const vaultTabCryptoSchema = z
  .object({
    tabId: idSchema,
    password: z.string().min(1).max(256),
    cipher: z.enum(VAULT_CIPHERS),
    kdf: z.enum(VAULT_KDF_PRESETS)
  })
  .strict()

export const loginLogQuerySchema = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    siteId: idSchema.optional(),
    siteName: z.string().trim().max(80).optional(),
    groupName: z.string().trim().max(80).optional(),
    status: z.enum(['success', 'error', 'timeout', 'manual']).optional()
  })
  .strict()
  .optional()

export const loginLogDeleteSchema = z
  .array(z.string().min(1).max(256))
  .min(1)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, { message: '日志标识不能重复' })

export const appLogQuerySchema = z.number().int().min(1).max(500).optional()

export const appLogDeleteSchema = z
  .array(idSchema)
  .min(1)
  .max(100)
  .refine((ids) => new Set(ids).size === ids.length, { message: '日志标识不能重复' })

export const dataLocationConflictInputSchema = z
  .object({
    directory: z.string().trim().min(1).max(32767),
    action: z.enum(['load', 'overwrite'])
  })
  .strict()

export const proxyTestInputSchema = proxySettingsSchema

export const kdbxSelectionImportSchema = z
  .object({
    token: z.string().regex(/^[a-f0-9-]{36}$/),
    password: z.string().min(1, '请输入 KeePassXC 数据库主密码').max(256)
  })
  .strict()

export const autologinSelectionImportSchema = kdbxSelectionImportSchema

export const clipboardSecretInputSchema = z
  .object({
    value: z.string().min(1, '剪贴板内容不能为空').max(4096)
  })
  .strict()

export const exportPasswordSchema = z
  .string()
  .min(8, '导出密码至少需要 8 个字符')
  .max(256)

export const dataExportInputSchema = z
  .object({
    tabId: idSchema,
    format: z.enum(['autologin', 'csv', 'csv-plain', 'kdbx']).optional(),
    password: exportPasswordSchema.optional(),
    fileName: z
      .string()
      .trim()
      .max(80, '文件名不能超过 80 个字符')
      .regex(/^[^<>:"/\\|?*\u0000-\u001f]*$/, '文件名不能包含 \\ / : * ? " < > |')
      .optional()
  })
  .strict()

export const accountExportInputSchema = z
  .object({
    tabId: idSchema.optional(),
    accountIds: z.array(idSchema).max(5000).optional(),
    format: z.enum(['csv', 'json', 'md']),
    fields: z
      .array(
        z.enum(['site', 'url', 'group', 'username', 'password', 'note', 'otp', 'lastUsedAt'])
      )
      .min(1, '至少选择一个导出字段'),
    includePasswords: z.boolean().default(false),
    masterPassword: z.string().max(256).optional(),
    fileName: z
      .string()
      .trim()
      .max(80, '文件名不能超过 80 个字符')
      .regex(/^[^<>:"/\\|?*\u0000-\u001f]*$/, '文件名不能包含 \\ / : * ? " < > |')
      .optional()
  })
  .strict()

export const csvImportInputSchema = z
  .object({
    mode: z.enum(['current', 'new']),
    tabId: idSchema
  })
  .strict()

export const csvSelectionImportSchema = z
  .object({
    token: z.string().regex(/^[a-f0-9-]{36}$/),
    password: z.string().min(1, '请输入导出时设置的密码').max(256).optional(),
    mapping: z.strictObject({
      sheet: z.number().int().min(0).max(31),
      columns: z.strictObject({
        siteName: z.number().int().min(0).max(127).optional(),
        startUrl: z.number().int().min(0).max(127).optional(),
        username: z.number().int().min(0).max(127).optional(),
        password: z.number().int().min(0).max(127).optional(),
        siteGroup: z.number().int().min(0).max(127).optional(),
        autoSubmit: z.number().int().min(0).max(127).optional(),
        favorite: z.number().int().min(0).max(127).optional()
      })
    }).optional()
  })
  .strict()

export const importCommitInputSchema = z
  .object({
    token: idSchema,
    selectedIndexes: z
      .array(z.number().int().min(0).max(999))
      .max(1_000)
      .refine(
        (indexes) => new Set(indexes).size === indexes.length,
        '导入条目不能重复'
      ),
    databasePassword: databasePasswordSchema.optional()
  })
  .strict()

export const importPreviewCancelInputSchema = z
  .object({
    token: idSchema
  })
  .strict()
