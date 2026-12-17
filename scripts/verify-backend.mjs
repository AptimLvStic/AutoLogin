import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync
} from 'node:fs'
import { join, resolve } from 'node:path'

const root = process.cwd()
const backendPath = resolve(root, 'dist-backend/backend.cjs')
const sourceRoots = [
  resolve(root, 'src/agent'),
  resolve(root, 'src/main'),
  resolve(root, 'src/shared'),
  resolve(root, 'src/tauri')
]
const buildTagSource = readFileSync(resolve(root, 'src/main/index.ts'), 'utf8')
const buildTag = buildTagSource.match(/const BUILD_TAG = '([^']+)'/)?.[1]
if (!buildTag) {
  throw new Error('无法从 src/main/index.ts 读取 BUILD_TAG')
}
const requiredMarkers = [buildTag, 'startBlockWatchdog']

if (!existsSync(backendPath)) {
  throw new Error('dist-backend/backend.cjs 不存在，请先运行 npm run build:backend')
}

function latestSourceTimestamp(directory) {
  let latest = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      latest = Math.max(latest, latestSourceTimestamp(path))
      continue
    }
    if (!entry.name.endsWith('.ts')) continue
    latest = Math.max(latest, statSync(path).mtimeMs)
  }
  return latest
}

const latestSource = Math.max(...sourceRoots.map(latestSourceTimestamp))
const backendStat = statSync(backendPath)
if (backendStat.mtimeMs + 1 < latestSource) {
  throw new Error(
    `dist-backend/backend.cjs 已过期：后台 ${new Date(
      backendStat.mtimeMs
    ).toISOString()}，源码 ${new Date(latestSource).toISOString()}`
  )
}

const contents = readFileSync(backendPath, 'utf8')
const missing = requiredMarkers.filter((marker) => !contents.includes(marker))
if (missing.length > 0) {
  throw new Error(`Tauri 后台产物缺少关键修复：${missing.join('、')}`)
}

// Recovery is deliberately lazy-loaded from src/main/index.ts only when the
// vault is unlocked. Esbuild can therefore omit that code from the backend
// entry bundle. Verify the recovery implementation in source instead of
// incorrectly requiring its private helper name to appear in the bundle.
const recordingDraftSource = readFileSync(
  resolve(root, 'src/main/recording-drafts.ts'),
  'utf8'
)
const requiredRecoverySource = [
  'async function recoverDraftSession(',
  "entry.kind === 'header'",
  "entry.kind === 'undo'",
  'vault.saveAsync({ tabIds: [account.tabId] })',
  'await rm(file, { force: true })'
]
const missingRecovery = requiredRecoverySource.filter(
  (marker) => !recordingDraftSource.includes(marker)
)
if (missingRecovery.length > 0) {
  throw new Error(
    `录制草稿恢复源码缺少关键逻辑：${missingRecovery.join('、')}`
  )
}

console.log(
  `Verified dist-backend/backend.cjs (${backendStat.size} bytes, ${new Date(
    backendStat.mtimeMs
  ).toISOString()}) and recording-draft recovery source`
)
