import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { basename, resolve } from 'node:path'

if (process.platform !== 'win32') {
  throw new Error('AutoLogin Tauri packaging currently targets Windows only')
}

const nodeSource = process.execPath
if (!existsSync(nodeSource)) {
  throw new Error(`Node runtime not found: ${nodeSource}`)
}

const targetDirectory = resolve('src-tauri/resources/bin')
const target = resolve(targetDirectory, 'node.exe')
mkdirSync(targetDirectory, { recursive: true })
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
if (!existsSync(target) || digest(nodeSource) !== digest(target)) {
  copyFileSync(nodeSource, target)
}
console.log(`Prepared Tauri sidecar runtime from ${basename(nodeSource)} -> ${target}`)
