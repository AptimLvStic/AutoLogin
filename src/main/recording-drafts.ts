import { constants, existsSync, copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { readdir, readFile, rm } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { recipeStepSchema } from '@shared/schemas'
import { safeOrigin } from '@shared/url'
import type { LoginRecipe, RecipeStep } from '@shared/types'
import type { VaultManager } from './vault'
import { appendAppLog } from './app-log'

export const activeDrafts = new Set<string>()
const PENDING_RECIPE_DIRECTORY = 'pending-recipes'

export function resolveRecordingDraftDirectory(
  userDataPath: string,
  configuredDirectory = ''
): string {
  const configured = configuredDirectory.trim()
  return configured
    ? resolve(configured)
    : join(userDataPath, PENDING_RECIPE_DIRECTORY)
}

export function addRecordedStep(
  steps: RecipeStep[],
  step: RecipeStep
): RecipeStep[] {
  let next = steps
  const mergedAway: RecipeStep[] = []
  if (step.type === 'paste' && step.source !== 'literal') {
    const selectorKey =
      step.selector.candidates[0] ??
      step.selector.text ??
      ''
    const replacedType =
      step.source === 'password' ? 'fillPassword' : 'fillUsername'
    next = next.filter((existing) => {
      const replaced =
        existing.type === replacedType &&
        'selector' in existing &&
        existing.selector?.candidates[0] === selectorKey
      if (replaced) mergedAway.push(existing)
      return !replaced
    })
  }
  if (mergedAway.length === 0) return [...next, step]
  return [
    ...next,
    { ...step, mergedFrom: [...(step.mergedFrom ?? []), ...mergedAway] }
  ]
}

interface PendingRecipeFile {
  accountId: string
  siteId: string
  recipeId: string
  name: string
  recipe: LoginRecipe
  createdAt: string
  /** 重新生成流程时写入：合并时按 recipeId 覆盖原流程而不是新增。 */
  replace?: boolean
}

function parsePendingRecipeFile(source: string): PendingRecipeFile | null {
  try {
    const payload = JSON.parse(readFileSync(source, 'utf8')) as PendingRecipeFile
    if (
      !payload?.accountId ||
      !payload.siteId ||
      !payload.recipeId ||
      !payload.name ||
      !payload.recipe
    ) {
      return null
    }
    return payload
  } catch {
    return null
  }
}

export function migratePendingRecipeFiles(
  sourceDirectory: string,
  targetDirectory: string
): number {
  const source = resolve(sourceDirectory)
  const target = resolve(targetDirectory)
  if (source.toLowerCase() === target.toLowerCase()) {
    return 0
  }

  mkdirSync(target, { recursive: true })
  let entries: string[]
  try {
    entries = readdirSync(source)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return 0
    }
    throw error
  }

  let migrated = 0
  for (const entry of entries) {
    if (activeDrafts.has(entry.split('.')[0] ?? '') || existsSync(join(target, entry))) continue
    if (!/\.jsonl?$/.test(entry)) continue
    const sourcePath = join(source, entry)
    if (entry.endsWith('.jsonl')) {
      try {
        const header = JSON.parse(readFileSync(sourcePath, 'utf8').split('\n')[0] ?? '')
        if (header.kind !== 'header' || !header.accountId || !header.siteId) continue
      } catch { continue }
    } else if (!parsePendingRecipeFile(sourcePath)) continue
    mkdirSync(target, { recursive: true })
    copyFileSync(sourcePath, join(target, entry), constants.COPYFILE_EXCL)
    rmSync(sourcePath, { force: true })
    migrated += 1
  }
  return migrated
}

interface DraftLine {
  kind?: string
  accountId?: string
  siteId?: string
  startUrl?: string
  step?: unknown
  url?: string
}

/**
 * 从 append-only 草稿（recording-drafts/<session>.jsonl）恢复一条流程。
 * 这个文件在录制过程中逐步写入，不依赖「结束并保存」是否成功，
 * 所以主进程卡死、被强杀、断电都不会丢。
 */
async function recoverDraftSession(
  file: string,
  vault: VaultManager,
  userDataPath: string
): Promise<boolean> {
  try {
    const raw = await readFile(file, 'utf8')
    let steps: RecipeStep[] = []
    const origins = new Set<string>()
    let siteId = ''
    let accountId = ''
    let startUrl = ''

    for (const line of raw.split('\n')) {
      if (!line.trim()) continue
      let entry: DraftLine
      try {
        entry = JSON.parse(line) as DraftLine
      } catch {
        continue
      }
      if (entry.kind === 'header') {
        siteId = entry.siteId ?? ''
        accountId = entry.accountId ?? ''
        startUrl = entry.startUrl ?? ''
        const origin = safeOrigin(startUrl)
        if (origin) origins.add(origin)
        continue
      }
      if (entry.kind === 'undo') {
        steps.pop()
        continue
      }
      if (entry.kind !== 'step' || !entry.step) continue
      const parsed = recipeStepSchema.safeParse(entry.step)
      if (parsed.success) {
        steps = addRecordedStep(steps, parsed.data as RecipeStep)
      }
      const origin = safeOrigin(entry.url ?? '')
      if (origin) origins.add(origin)
    }

    if (!accountId || steps.length === 0) {
      return false
    }

    const data = vault.requireData()
    const account = data.accounts.find((item) => item.id === accountId)
    if (!account || (siteId && account.siteId !== siteId)) {
      return false
    }
    const site = data.sites.find((item) => item.id === account.siteId)
    if (site?.startUrl && safeOrigin(site.startUrl) === safeOrigin(startUrl)) {
      startUrl = site.startUrl
    }
    const recipeId = basename(file, '.jsonl')
    if (account.recipes?.some(item => item.id === recipeId)) {
      await vault.saveAsync({ tabIds: [account.tabId] })
      await rm(file, { force: true })
      return false
    }
    if ((account.recipes?.length ?? 0) >= 3) {
      return false
    }

    const now = new Date().toISOString()

    const recipe: LoginRecipe = {
      version: 1,
      startUrl,
      allowedOrigins: [...origins],
      steps,
      manualChallenge: steps.some((step) => step.type === 'focusChallenge'),
      createdAt: now,
      updatedAt: now
    }

    const recipes = account.recipes ?? []
    let sequence = recipes.length + 1
    while (recipes.some((item) => item.name === `录制流程 ${sequence}（恢复）`)) {
      sequence += 1
    }
    account.recipes = [
      ...recipes,
      { id: recipeId, name: `录制流程 ${sequence}（恢复）`, recipe }
    ]
    account.updatedAt = now
    await vault.saveAsync({ tabIds: [account.tabId] })
    await rm(file, { force: true })

    appendAppLog(userDataPath, {
      level: 'success',
      category: 'login',
      message: `已从录制草稿恢复流程（${steps.length} 步）`,
      details: `账号：${account.label}`
    })
    return true
  } catch {
    return false
  }
}

/**
 * 保险库解锁后把遗留的待合并录制流程补回去。
 * 保险库写入卡住或崩溃时，录制结果仍留在 pending-recipes 目录里，不会丢。
 */
let recoveries = Promise.resolve(0)
export function mergePendingRecipes(...args: Parameters<typeof recoverPending>): Promise<number> {
  recoveries = recoveries.catch(() => 0).then(() => recoverPending(...args))
  return recoveries
}

async function recoverPending(
  userDataPath: string,
  vault: VaultManager,
  configuredDirectory = vault.getSettings().recordingDraftDirectory
): Promise<number> {
  let merged = 0
  const directories = [
    ...new Set([
      resolveRecordingDraftDirectory(userDataPath, configuredDirectory),
      resolveRecordingDraftDirectory(userDataPath)
    ])
  ]
  for (const directory of directories) {
    let entries: string[]
    try {
      entries = await readdir(directory)
    } catch {
      continue
    }

    for (const entry of entries.sort()) {
      if (activeDrafts.has(entry.split('.')[0] ?? '')) continue
      if (entry.endsWith('.jsonl')) {
        const recovered = await recoverDraftSession(join(directory, entry), vault, userDataPath)
        if (recovered) {
          merged += 1
        }
        continue
      }
      if (!entry.endsWith('.json')) continue
      const file = join(directory, entry)
      try {
        const payload = JSON.parse(await readFile(file, 'utf8')) as PendingRecipeFile
        if (
          !payload?.accountId ||
          !payload.siteId ||
          !payload.recipeId ||
          !payload.name ||
          !payload.recipe
        ) {
          continue
        }
        const data = vault.requireData()
        const account = data.accounts.find((item) => item.id === payload.accountId)
        if (!account || account.siteId !== payload.siteId) {
          continue
        }
        const recipes = account.recipes ?? []
        const replaceTarget = payload.replace
          ? recipes.find((item) => item.id === payload.recipeId)
          : undefined
        if (replaceTarget) {
          account.recipes = recipes.map((item) =>
            item.id === replaceTarget.id
              ? { id: replaceTarget.id, name: payload.name, recipe: payload.recipe }
              : item
          )
          account.activeRecipeId = replaceTarget.id
          account.updatedAt = new Date().toISOString()
          await vault.saveAsync({ tabIds: [account.tabId] })
          await rm(file, { force: true })
          merged += 1
          continue
        }
        if (
          recipes.some((item) => item.id === payload.recipeId)
        ) {
          await vault.saveAsync({ tabIds: [account.tabId] })
          await rm(file, { force: true })
          continue
        }
        if (recipes.length >= 3 || recipes.some(item => item.name === payload.name)) continue
        account.recipes = [
          ...recipes,
          { id: payload.recipeId, name: payload.name, recipe: payload.recipe }
        ]
        account.activeRecipeId = payload.recipeId
        account.updatedAt = new Date().toISOString()
        await vault.saveAsync({ tabIds: [account.tabId] })
        await rm(file, { force: true })
        merged += 1
      } catch {
        // 单个文件失败时保留它，等下次解锁再试。
      }
    }
  }

  if (merged > 0) {
    appendAppLog(userDataPath, {
      level: 'success',
      category: 'login',
      message: `已补回 ${merged} 个未合并的录制流程`,
      details: '来源：pending-recipes（上次保存未完成）'
    })
  }
  return merged
}
