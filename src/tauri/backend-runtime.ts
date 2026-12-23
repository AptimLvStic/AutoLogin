import { createHash, randomBytes } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { AsyncLocalStorage } from 'node:async_hooks'
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { isWebviewChannelAllowed } from '@shared/trusted-webviews'
import { writeBackendWire } from './backend-wire'
export { waitForWireCapacity, writeBackendWire } from './backend-wire'
import { ProxyAgent, fetch as undiciFetch, type Response as UndiciResponse } from 'undici'

declare global {
  namespace NodeJS {
    interface Process {
      readonly resourcesPath: string
    }
  }
}

type IpcSender = {
  id: number | null
  send: (channel: string, payload?: unknown) => void
}

export interface IpcMainEvent {
  /** 发起调用的 webview 标签（由 Rust 侧 backend_call 注入）。 */
  senderLabel?: string
  sender: IpcSender
}

export interface IpcMainInvokeEvent extends IpcMainEvent {}

type IpcHandler = (
  event: IpcMainInvokeEvent,
  ...args: unknown[]
) => unknown | Promise<unknown>

type IpcEventListener = (event: IpcMainEvent, ...args: unknown[]) => void

type WindowEventListener = (...args: any[]) => void

interface WireEvent {
  type: 'event'
  channel: string
  payload: unknown
}

interface WireControl {
  type: 'control'
  action: string
  requestId?: number
  payload?: unknown
}

type WireMessage = WireEvent | WireControl

interface PendingNativeRequest {
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

interface UpdateProgress {
  transferred: number
  total: number
  percent: number
  bytesPerSecond: number
}

interface UpdateInfo {
  version: string
  releaseNotes?: unknown
}

interface ProxyConfiguration {
  mode?: 'system' | 'direct' | 'fixed_servers'
  proxyRules?: string
  proxyBypassRules?: string
}

interface LatestFeedEntry {
  version: string
  fileName: string
  url: string
  /** electron-builder 清单里的 sha512（base64），下载后必须校验。 */
  sha512: string
  size?: number
}

const isPackaged = process.env.AUTOLOGIN_IS_PACKAGED !== '0'
const appVersion = process.env.AUTOLOGIN_APP_VERSION?.trim() || '0.0.0'
const appName = 'AutoLogin'
const resourcesPath =
  process.env.AUTOLOGIN_RESOURCE_DIR?.trim() ||
  resolve(process.cwd(), 'resources')
const appDataDirectory =
  process.env.APPDATA?.trim() || join(homedir(), 'AppData', 'Roaming')
const defaultUserDataDirectory = join(appDataDirectory, appName)
const configuredPaths = new Map<string, string>()
const appListeners = new Map<string, Set<WindowEventListener>>()
const ipcHandlers = new Map<string, IpcHandler>()
const ipcEventListeners = new Map<string, Set<IpcEventListener>>()
const windows: BrowserWindow[] = []
const pendingNativeRequests = new Map<number, PendingNativeRequest>()
let nextNativeRequestId = 1
// 统一账号解封要经过本地命令通道，通道没就绪时发出去的请求没人读响应，
// 会在 15 秒后超时。启动早期先不要发，等 stdin 监听挂好再标记就绪。
let nativeChannelReady = false

Object.defineProperty(process, 'resourcesPath', {
  value: resourcesPath,
  configurable: true,
  enumerable: true
})

export function emitBackendEvent(channel: string, payload: unknown): void {
  writeBackendWire(
    { type: 'event', channel, payload },
    channel.includes('progress')
  )
}

function emitControl(action: string, payload?: unknown, requestId?: number): void {
  writeBackendWire({ type: 'control', action, requestId, payload })
}

export function markNativeChannelReady(): void {
  nativeChannelReady = true
}

export function nativeChannelReadyNow(): boolean {
  return nativeChannelReady
}

export class NativeTimeoutError extends Error {
  readonly code = 'NATIVE_TIMEOUT'
  constructor() {
    super('本地页面操作超时，请重试')
    this.name = 'NativeTimeoutError'
  }
}

export function requestNative<T = unknown>(
  action: string,
  payload?: unknown,
  timeoutMilliseconds = 20_000
): Promise<T> {
  const requestId = nextNativeRequestId++
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingNativeRequests.delete(requestId)
      reject(new NativeTimeoutError())
    }, timeoutMilliseconds)
    timer.unref()
    pendingNativeRequests.set(requestId, {
      resolve: (value) => resolve(value as T),
      reject,
      timer
    })
    try {
      emitControl(action, payload, requestId)
    } catch (error) {
      pendingNativeRequests.delete(requestId)
      clearTimeout(timer)
      reject(error instanceof Error ? error : new Error(String(error)))
    }
  })
}

export function resolveNativeRequest(
  requestId: number,
  result: unknown,
  error?: string
): void {
  const pending = pendingNativeRequests.get(requestId)
  if (!pending) return
  pendingNativeRequests.delete(requestId)
  clearTimeout(pending.timer)
  if (error) {
    pending.reject(new Error(error))
  } else {
    pending.resolve(result)
  }
}

function trustedEvent(senderLabel?: string): IpcMainInvokeEvent {
  // 本地服务模拟的是真实 Tauri 窗口：sender.id 取自主窗口 webContents，
  // 没有窗口时置 null，真正的身份判断靠 senderLabel。
  const senderId = BrowserWindow.getAllWindows()[0]?.webContents.id ?? null
  return {
    senderLabel,
    sender: {
      id: senderId,
      send: (channel, payload) => emitBackendEvent(channel, payload)
    }
  }
}

const activeRequests = new Set<Promise<unknown>>()
let exiting = false

export async function dispatchBackendRequest(
  channel: string,
  args: unknown[],
  senderLabel?: string
): Promise<unknown> {
  if (!isWebviewChannelAllowed(senderLabel, channel, args)) {
    throw new Error('当前窗口无权执行此操作')
  }
  if (exiting && channel !== 'vault:lock') throw new Error('正在退出，请稍候')
  if (channel === 'app:prepare-exit') {
    exiting = true
    try {
      await Promise.allSettled([...activeRequests, ...inFlightBackendRequests.values()])
      return await performBackendRequest(channel, args, senderLabel)
    } catch (error) {
      exiting = false
      throw error
    }
  }
  if (!isDedupedBackendChannel(channel)) {
    const request = performBackendRequest(channel, args, senderLabel)
    activeRequests.add(request)
    try { return await request } finally { activeRequests.delete(request) }
  }
  const key = `${channel}\u0000${JSON.stringify(args)}`
  const inFlight = inFlightBackendRequests.get(key)
  if (inFlight) return await inFlight
  const running = performBackendRequest(channel, args, senderLabel).finally(() => {
    inFlightBackendRequests.delete(key)
  })
  inFlightBackendRequests.set(key, running)
  return await running
}

/** 同一份数据在飞行中重复提交时复用同一个 Promise，避免写入两次。 */
function isDedupedBackendChannel(channel: string): boolean {
  return DEDUPE_CHANNELS.has(channel) || channel.startsWith('data:import-')
}

const DEDUPE_CHANNELS = new Set(['login:finish-recording', 'tabs:create'])
const inFlightBackendRequests = new Map<string, Promise<unknown>>()
const requestWrites = new AsyncLocalStorage<Promise<void>[]>()

/** 保存由当前 IPC 发起的写盘任务，响应成功前必须等待其完成。 */
export function trackBackendWrite(write: Promise<void>): void {
  requestWrites.getStore()?.push(write)
}

async function performBackendRequest(
  channel: string,
  args: unknown[],
  senderLabel?: string
): Promise<unknown> {
  const handler = ipcHandlers.get(channel)
  if (handler) {
    const writes: Promise<void>[] = []
    return await requestWrites.run(writes, async () => {
      const result = await handler(trustedEvent(senderLabel), ...args)
      await Promise.all(writes)
      return result
    })
  }

  const listeners = ipcEventListeners.get(channel)
  if (listeners?.size) {
    const event = trustedEvent(senderLabel)
    for (const listener of listeners) {
      listener(event, ...args)
    }
    return undefined
  }

  throw new Error(`未知的本地服务命令：${channel}`)
}

export function backendHandlerCount(): number {
  return ipcHandlers.size
}

interface AppRuntime {
  isPackaged: boolean
  requestSingleInstanceLock: () => boolean
  whenReady: () => Promise<void>
  getVersion: () => string
  getAppPath: () => string
  getPath: (name: string) => string
  setPath: (name: string, value: string) => void
  on: (event: string, listener: WindowEventListener) => AppRuntime
  relaunch: () => void
  quit: () => void
  exit: (code?: number) => void
}

export const app: AppRuntime = {
  isPackaged,
  requestSingleInstanceLock: (): boolean => true,
  whenReady: (): Promise<void> => Promise.resolve(),
  getVersion: (): string => appVersion,
  getAppPath: (): string => process.env.AUTOLOGIN_APP_PATH?.trim() || process.cwd(),
  getPath: (name: string): string => {
    const configured = configuredPaths.get(name)
    if (configured) return configured
    if (name === 'userData') {
      return process.env.AUTOLOGIN_USER_DATA_DIR?.trim() || defaultUserDataDirectory
    }
    if (name === 'appData') return appDataDirectory
    if (name === 'exe') return process.env.AUTOLOGIN_EXE_PATH?.trim() || process.execPath
    if (name === 'temp') return tmpdir()
    if (name === 'home') return homedir()
    if (name === 'logs') return join(defaultUserDataDirectory, 'logs')
    return defaultUserDataDirectory
  },
  setPath: (name: string, value: string): void => {
    configuredPaths.set(name, resolve(value))
  },
  on: (event: string, listener: WindowEventListener): AppRuntime => {
    const listeners = appListeners.get(event) ?? new Set<WindowEventListener>()
    listeners.add(listener)
    appListeners.set(event, listeners)
    return app
  },
  relaunch: (): void => emitControl('relaunch'),
  quit: (): void => {
    runAppExitListeners()
    emitControl('exit')
  },
  exit: (code = 0): void => {
    runAppExitListeners()
    emitControl('exit', { code })
    setTimeout(() => process.exit(code), 50).unref()
  }
}

function runAppExitListeners(): void {
  for (const eventName of ['before-quit', 'window-all-closed']) {
    for (const listener of appListeners.get(eventName) ?? []) {
      try {
        listener()
      } catch (error) {
        console.error(`App event ${eventName} failed`, error)
      }
    }
  }
}

export class BrowserWindow {
  private static activeWindow: BrowserWindow | null = null
  private readonly listeners = new Map<string, Set<WindowEventListener>>()
  readonly webContents = {
    id: 1,
    send: (channel: string, payload?: unknown): void => emitBackendEvent(channel, payload),
    on: (event: string, listener: WindowEventListener): void => {
      this.addListener(this.listeners, event, listener)
    },
    /** 真正把缩放应用到主 WebView2；由 Rust 侧 `set_main_webview_zoom` 执行。 */
    setZoomFactor: (factor: number): void => {
      if (!Number.isFinite(factor)) return
      void requestNative('set-main-webview-zoom', { factor }).catch(() => undefined)
    }
  }

  constructor(_options: Record<string, unknown>) {
    BrowserWindow.activeWindow = this
    windows.push(this)
  }

  static getAllWindows(): BrowserWindow[] {
    return BrowserWindow.activeWindow ? [BrowserWindow.activeWindow] : []
  }

  on(event: string, listener: WindowEventListener): this {
    this.addListener(this.listeners, event, listener)
    return this
  }

  /** 真正把焦点交给主 WebView2；由 Rust 侧 `focus-window` 同时解除最小化。 */
  focus(): void {
    emitControl('focus-window')
  }

  setTitleBarOverlay(payload: unknown): void {
    emitControl('titlebar-overlay', payload)
  }

  private addListener(
    target: Map<string, Set<WindowEventListener>>,
    event: string,
    listener: WindowEventListener
  ): void {
    const listeners = target.get(event) ?? new Set<WindowEventListener>()
    listeners.add(listener)
    target.set(event, listeners)
  }
}

export const ipcMain = {
  handle: (channel: string, handler: IpcHandler): void => {
    if (ipcHandlers.has(channel)) {
      throw new Error(`本地服务命令重复注册：${channel}`)
    }
    ipcHandlers.set(channel, handler)
  },
  removeHandler: (channel: string): void => {
    ipcHandlers.delete(channel)
  },
  on: (channel: string, listener: IpcEventListener): void => {
    const listeners = ipcEventListeners.get(channel) ?? new Set<IpcEventListener>()
    listeners.add(listener)
    ipcEventListeners.set(channel, listeners)
  },
  removeAllListeners: (channel?: string): void => {
    if (channel) {
      ipcEventListeners.delete(channel)
      return
    }
    ipcEventListeners.clear()
  }
}

interface DialogOptions {
  title?: string
  buttonLabel?: string
  defaultPath?: string
  properties?: string[]
  filters?: Array<{ name: string; extensions: string[] }>
  message?: string
  detail?: string
  buttons?: string[]
  type?: string
  noLink?: boolean
  defaultId?: number
  cancelId?: number
}

interface DialogResult {
  canceled: boolean
  filePath?: string
  filePaths: string[]
}

interface MessageBoxResult {
  response: number
  checkboxChecked: boolean
}

const DIALOG_SCRIPT = String.raw`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

function Write-DialogResult($value) {
  $json = $value | ConvertTo-Json -Compress -Depth 8
  $bytes = [Text.Encoding]::UTF8.GetBytes($json)
  [Console]::Out.Write('AUTOLOGIN_DIALOG_RESULT:' + [Convert]::ToBase64String($bytes))
}

$requestJson = [Text.Encoding]::UTF8.GetString(
  [Convert]::FromBase64String($env:AUTOLOGIN_DIALOG_REQUEST)
)
$request = $requestJson | ConvertFrom-Json

function Set-DialogDefaultPath($dialog, $defaultPath) {
  if (-not $defaultPath) {
    return
  }
  $path = [string]$defaultPath
  $directory = [IO.Path]::GetDirectoryName($path)
  $fileName = [IO.Path]::GetFileName($path)
  if ($directory -and (Test-Path -LiteralPath $directory)) {
    $dialog.InitialDirectory = $directory
  }
  if ($fileName) {
    $dialog.FileName = $fileName
  }
}

try {
  $owner = New-Object Windows.Forms.Form
  $owner.Text = [string]$request.title
  $owner.ShowInTaskbar = $false
  $owner.TopMost = $true
  $owner.StartPosition = 'CenterScreen'
  $owner.Size = New-Object Drawing.Size(1, 1)
  $owner.Opacity = 0
  $owner.Show()

  if ($request.kind -eq 'message') {
    $message = [string]$request.message
    if ($request.detail) {
      $message = $message + [Environment]::NewLine + [Environment]::NewLine + [string]$request.detail
    }
    $buttons = @($request.buttons)
    $buttonType = if ($buttons.Count -gt 1) {
      [Windows.Forms.MessageBoxButtons]::YesNo
    } else {
      [Windows.Forms.MessageBoxButtons]::OK
    }
    $icon = [Windows.Forms.MessageBoxIcon]::Information
    $result = [Windows.Forms.MessageBox]::Show(
      $owner,
      $message,
      [string]$request.title,
      $buttonType,
      $icon
    )
    $response = if ($buttons.Count -gt 1 -and $result -eq [Windows.Forms.DialogResult]::No) { 1 } else { 0 }
    Write-DialogResult @{ response = $response; checkboxChecked = $false }
    exit 0
  }

  if ($request.kind -eq 'openDirectory') {
    $dialog = New-Object Windows.Forms.FolderBrowserDialog
    $dialog.Description = [string]$request.title
    # Windows PowerShell's FolderBrowserDialog does not expose UseDescriptionForTitle.
    if ($request.defaultPath -and (Test-Path -LiteralPath $request.defaultPath)) {
      $dialog.SelectedPath = [string]$request.defaultPath
    }
    $result = $dialog.ShowDialog($owner)
    if ($result -eq [Windows.Forms.DialogResult]::OK) {
      $paths = @([string]$dialog.SelectedPath)
      $canceled = $false
    } else {
      $paths = @()
      $canceled = $true
    }
    Write-DialogResult @{ canceled = $canceled; filePaths = $paths }
    exit 0
  }

  $filters = @()
  foreach ($filter in @($request.filters)) {
    $patterns = @($filter.extensions | ForEach-Object { "*.$_" }) -join ';'
    $filters += ([string]$filter.name + '|' + $patterns)
  }
  $filterText = $filters -join '|'

  if ($request.kind -eq 'save') {
    $dialog = New-Object Windows.Forms.SaveFileDialog
    $dialog.Title = [string]$request.title
    $dialog.Filter = $filterText
    $dialog.OverwritePrompt = $true
    $dialog.AddExtension = $true
    Set-DialogDefaultPath $dialog ([string]$request.defaultPath)
    $result = $dialog.ShowDialog($owner)
    if ($result -eq [Windows.Forms.DialogResult]::OK) {
      $filePath = [string]$dialog.FileName
      $paths = @($filePath)
      $canceled = $false
    } else {
      $filePath = $null
      $paths = @()
      $canceled = $true
    }
    Write-DialogResult @{ canceled = $canceled; filePath = $filePath; filePaths = $paths }
    exit 0
  } else {
    $dialog = New-Object Windows.Forms.OpenFileDialog
    $dialog.Title = [string]$request.title
    $dialog.Filter = $filterText
    $dialog.Multiselect = (@($request.properties) -contains 'multiSelections')
    $dialog.CheckFileExists = $true
    Set-DialogDefaultPath $dialog ([string]$request.defaultPath)
    $result = $dialog.ShowDialog($owner)
    if ($result -eq [Windows.Forms.DialogResult]::OK) {
      $paths = @($dialog.FileNames)
      $canceled = $false
    } else {
      $paths = @()
      $canceled = $true
    }
  }

  Write-DialogResult @{ canceled = $canceled; filePaths = $paths }
} catch {
  Write-DialogResult @{ error = $_.Exception.Message }
} finally {
  if ($owner) {
    $owner.Close()
    $owner.Dispose()
  }
}
`

async function runDialogRequest(kind: string, options: DialogOptions): Promise<unknown> {
  const properties = options.properties ?? []
  const request = {
    kind: kind === 'open' && properties.includes('openDirectory') ? 'openDirectory' : kind,
    title: options.title ?? appName,
    buttonLabel: options.buttonLabel,
    defaultPath: options.defaultPath,
    properties,
    filters: options.filters ?? [],
    message: options.message,
    detail: options.detail,
    buttons: options.buttons ?? [],
    type: options.type
  }
  const encoded = Buffer.from(JSON.stringify(request), 'utf8').toString('base64')
  return await new Promise((resolvePromise, reject) => {
    const child = spawn(
      'powershell.exe',
      [
        '-NoLogo',
        '-NoProfile',
        '-NonInteractive',
        '-STA',
        '-OutputFormat',
        'Text',
        '-Command',
        DIALOG_SCRIPT
      ],
      {
        env: { ...process.env, AUTOLOGIN_DIALOG_REQUEST: encoded },
        windowsHide: true
      }
    )
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk
    })
    child.once('error', reject)
    child.once('close', (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || '无法打开系统对话框'))
        return
      }
      const output = stdout.trim()
      if (!output) {
        reject(new Error('系统对话框没有返回结果'))
        return
      }
      try {
        const resultPrefix = 'AUTOLOGIN_DIALOG_RESULT:'
        const encodedResult = output.startsWith(resultPrefix)
          ? output.slice(resultPrefix.length)
          : output
        const parsed = JSON.parse(
          Buffer.from(encodedResult, 'base64').toString('utf8')
        ) as Record<string, unknown>
        if (typeof parsed.error === 'string') {
          reject(new Error(parsed.error))
          return
        }
        resolvePromise(parsed)
      } catch (error) {
        reject(error)
      }
    })
  })
}

function normalizeDialogArgs(
  first: BrowserWindow | DialogOptions,
  second?: DialogOptions
): DialogOptions {
  return (second ?? first) as DialogOptions
}

/**
 * 把用户刚在系统对话框里选定的目录登记给原生打开守卫：Rust 只允许打开这些根目录
 * 与内置的数据目录/下载/桌面/文档，导入数据里写的路径不能冒充用户选择。
 */
async function registerDialogOpenRoot(
  path: string | undefined,
  properties: string[] | undefined
): Promise<void> {
  if (!path) return
  const root = properties?.includes('openDirectory') ? path : dirname(path)
  try {
    // 保存对话框可能指向尚不存在的新目录；导出流程随后会写入文件，先建好目录再登记。
    mkdirSync(root, { recursive: true })
  } catch {
    // 建目录失败时登记也会失败，忽略即可。
  }
  try {
    await requestNative('register-open-root', { path: root })
  } catch {
    // 旧版本地服务没有该通道，保持内置根目录即可。
  }
}

export const dialog = {
  showOpenDialog: async (
    first: BrowserWindow | DialogOptions,
    second?: DialogOptions
  ): Promise<DialogResult> => {
    const options = normalizeDialogArgs(first, second)
    const result = (await runDialogRequest('open', options)) as DialogResult
    const filePaths = Array.isArray(result.filePaths) ? result.filePaths : []
    await registerDialogOpenRoot(filePaths[0] ?? result.filePath, options.properties)
    return {
      canceled: Boolean(result.canceled),
      ...(result.filePath ? { filePath: result.filePath } : {}),
      filePaths
    }
  },
  showSaveDialog: async (
    first: BrowserWindow | DialogOptions,
    second?: DialogOptions
  ): Promise<DialogResult> => {
    const result = (await runDialogRequest(
      'save',
      normalizeDialogArgs(first, second)
    )) as DialogResult
    const filePaths = Array.isArray(result.filePaths) ? result.filePaths : []
    const filePath =
      typeof result.filePath === 'string'
        ? result.filePath
        : typeof filePaths[0] === 'string'
          ? filePaths[0]
          : undefined
    await registerDialogOpenRoot(filePath, undefined)
    return {
      canceled: Boolean(result.canceled),
      ...(filePath ? { filePath } : {}),
      filePaths
    }
  },
  showMessageBox: async (
    first: BrowserWindow | DialogOptions,
    second?: DialogOptions
  ): Promise<MessageBoxResult> => {
    const result = (await runDialogRequest(
      'message',
      normalizeDialogArgs(first, second)
    )) as MessageBoxResult
    return {
      response: Number(result.response) || 0,
      checkboxChecked: false
    }
  }
}

/**
 * 剪贴板走 Rust 原生实现（SEC-07 + PERF-04）：
 * 不再启动 powershell.exe；写入时由原生侧附带排除历史/云同步的格式，
 * 30 秒后的清理也由原生侧比对内容后决定是否清空。
 */
export const clipboard = {
  writeText: async (value: string): Promise<void> => {
    await requestNative('clipboard-write', { text: value })
  },
  readText: async (): Promise<string> =>
    await requestNative<string>('clipboard-read'),
  clearIfEquals: async (value: string): Promise<boolean> =>
    await requestNative<boolean>('clipboard-clear-if-equals', { text: value })
}

function runDetachedProcess(executable: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    child.once('error', reject)
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

export const shell = {
  openExternal: async (value: string): Promise<void> => {
    const url = new URL(value)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error('只能打开 http 或 https 地址')
    }
    await runDetachedProcess('rundll32.exe', ['url.dll,FileProtocolHandler', value])
  },
  openPath: async (path: string): Promise<string> => {
    if (!existsSync(path)) return '文件不存在'
    try {
      await requestNative('open-path', { path })
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return ''
  },
  /** 仅供主进程打开其配置的数据、日志、录制和备份目录。 */
  openConfiguredDirectory: async (path: string): Promise<string> => {
    if (!existsSync(path)) return '文件不存在'
    try {
      await requestNative('register-open-root', { path })
      await requestNative('open-path', { path })
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return ''
  },
  /** 在资源管理器里选中文件；返回空串表示成功，否则是给用户看的错误文案。 */
  showItemInFolder: async (path: string): Promise<string> => {
    if (!existsSync(path)) return '文件已不存在'
    try {
      await requestNative('reveal-path', { path })
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    return ''
  }
}

interface SystemProxyInfo {
  proxy: string | null
  autoConfigUrl: string | null
  autodetect: boolean
}

const SYSTEM_PROXY_CACHE_MS = 60_000
let systemProxyCache: { value: SystemProxyInfo; at: number } | null = null
let systemProxyLoading: Promise<SystemProxyInfo> | null = null
let pacFallbackLogged = false

/** 设置页修改代理后调用，下一次请求立即重新读取系统配置。 */
export function invalidateSystemProxyCache(): void {
  systemProxyCache = null
  systemProxyLoading = null
}

function trimmedOrNull(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

async function loadWindowsSystemProxy(): Promise<SystemProxyInfo> {
  try {
    const raw = await requestNative<{
      proxy?: unknown
      autoConfigUrl?: unknown
      autodetect?: unknown
    }>('read-system-proxy')
    return {
      proxy: trimmedOrNull(raw.proxy),
      autoConfigUrl: trimmedOrNull(raw.autoConfigUrl),
      autodetect: raw.autodetect === true
    }
  } catch {
    // 旧版本地服务没有该通道时按直连处理，保持与升级前一致。
    return { proxy: null, autoConfigUrl: null, autodetect: false }
  }
}

function normalizeProxyServer(server: string | null): string | null {
  if (!server) return null
  const byProtocol = server
    .split(';')
    .map((entry) => entry.split('='))
    .find(
      ([protocol]) =>
        protocol?.toLowerCase() === 'https' || protocol?.toLowerCase() === 'http'
    )
  const hostPort = (byProtocol?.[1] ?? server).trim()
  if (!hostPort) return null
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(hostPort) ? hostPort : `http://${hostPort}`
}

/**
 * 系统代理启动时读一次并缓存：Rust 侧用 WinHTTP/注册表 API 读取，不再每请求 spawn reg.exe。
 * 设置页变更通过 invalidateSystemProxyCache() 立即失效，另有 60 秒 TTL 兜底系统外部变更。
 */
async function readWindowsSystemProxy(): Promise<string | null> {
  if (!nativeChannelReady) return null
  const now = Date.now()
  if (!systemProxyCache || now - systemProxyCache.at > SYSTEM_PROXY_CACHE_MS) {
    if (!systemProxyLoading) {
      systemProxyLoading = loadWindowsSystemProxy()
        .then((value) => {
          systemProxyCache = { value, at: Date.now() }
          return value
        })
        .finally(() => {
          systemProxyLoading = null
        })
    }
    await systemProxyLoading
  }
  const info = systemProxyCache?.value
  if (!info) return null
  if (info.autoConfigUrl) {
    // PAC 需要执行脚本，undici 的 ProxyAgent 不支持；降级直连并明确记录，避免静默失败。
    if (!pacFallbackLogged) {
      pacFallbackLogged = true
      console.warn(
        `检测到系统 PAC 代理（${info.autoConfigUrl}），当前按直连处理；如需代理请改用自定义代理`
      )
    }
    return null
  }
  return normalizeProxyServer(info.proxy)
}

const proxyDispatchers = new Map<string, ProxyAgent>()

function proxyDispatcher(proxyUrl: string | null): ProxyAgent | undefined {
  if (!proxyUrl) return undefined
  const existing = proxyDispatchers.get(proxyUrl)
  if (existing) return existing
  const agent = new ProxyAgent(proxyUrl)
  proxyDispatchers.set(proxyUrl, agent)
  return agent
}

class BackendSession {
  private proxy: ProxyConfiguration = { mode: 'system' }

  setProxy(configuration: ProxyConfiguration): Promise<void> {
    this.proxy = configuration
    return Promise.resolve()
  }

  closeAllConnections(): Promise<void> {
    return Promise.resolve()
  }

  async fetch(input: RequestInfo | URL, init?: RequestInit): Promise<UndiciResponse> {
    const proxyUrl =
      this.proxy.mode === 'fixed_servers'
        ? this.proxy.proxyRules
        : this.proxy.mode === 'system'
          ? await readWindowsSystemProxy()
          : null
    const dispatcher = proxyDispatcher(proxyUrl ?? null)
    return undiciFetch(input as Parameters<typeof undiciFetch>[0], {
      ...(init as Parameters<typeof undiciFetch>[1]),
      ...(dispatcher ? { dispatcher } : {})
    })
  }
}

const defaultSession = new BackendSession()

export const session = {
  defaultSession,
  fromPartition: (_partition: string): BackendSession => new BackendSession()
}

export const net = {
  // 与 session.defaultSession 共用同一套代理解析与 dispatcher 缓存。
  fetch: async (input: string | URL | Request, init?: RequestInit): Promise<UndiciResponse> =>
    defaultSession.fetch(input, init)
}

type UpdateFeed =
  | { provider: 'github'; owner: string; repo: string }
  | { provider: 'generic'; url: string }

/**
 * 规范化 electron-builder 清单里的 sha512：base64，解码后必须正好 64 字节。
 * 返回 `null` 表示缺失或格式错误——调用方必须拒绝更新，而不是降级放行。
 */
function normalizeSha512(value: string): string | null {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null
  const digest = Buffer.from(value, 'base64')
  if (digest.byteLength !== 64) return null
  return digest.toString('base64')
}

export function parseLatestYml(contents: string): LatestFeedEntry {
  const version = /^version:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(contents)?.[1]
  const fileName =
    /^\s*-\s*url:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(contents)?.[1] ??
    /^path:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(contents)?.[1]
  const sizeText = /^\s*size:\s*(\d+)\s*$/m.exec(contents)?.[1]
  const sha512Text = /^\s*sha512:\s*['"]?([^'"\s]+)['"]?\s*$/m.exec(contents)?.[1]
  if (!version || !fileName) {
    throw new Error('更新清单缺少版本或安装包信息')
  }
  const sha512 = sha512Text ? normalizeSha512(sha512Text) : null
  if (!sha512) {
    throw new Error(
      '更新清单缺少有效的 sha512 校验值，已拒绝本次更新；发布流水线必须重新生成包含 sha512 的 latest.yml'
    )
  }
  return {
    version,
    fileName,
    url: fileName,
    sha512,
    ...(sizeText ? { size: Number(sizeText) } : {})
  }
}

function feedLatestUrl(feed: UpdateFeed): string {
  if (feed.provider === 'generic') {
    return new URL('latest.yml', feed.url.endsWith('/') ? feed.url : `${feed.url}/`).toString()
  }
  return `https://github.com/${feed.owner}/${feed.repo}/releases/latest/download/latest.yml`
}

function feedDownloadUrl(feed: UpdateFeed, entry: LatestFeedEntry): string {
  if (feed.provider === 'generic') {
    return new URL(entry.fileName, feed.url.endsWith('/') ? feed.url : `${feed.url}/`).toString()
  }
  return `https://github.com/${feed.owner}/${feed.repo}/releases/download/v${entry.version}/${entry.fileName}`
}

function isAsyncIterableBody(value: unknown): value is AsyncIterable<Uint8Array> {
  return (
    typeof value === 'object' &&
    value !== null &&
    Symbol.asyncIterator in value &&
    typeof value[Symbol.asyncIterator] === 'function'
  )
}

interface UpdatePackageStream {
  body: AsyncIterable<Uint8Array>
  destination: string
  expectedSha512: string
  totalHint?: number
  token?: { cancelled?: boolean, signal?: AbortSignal }
  onProgress?: (progress: UpdateProgress) => void
}

const DOWNLOAD_PROGRESS_INTERVAL_MS = 150

/** 响应体可能已被 undici 解压，压缩后的 Content-Length 不能作为解压后字节数的分母。 */
export function updateDownloadTotal(
  manifestSize: number | undefined,
  contentLength: string | null,
  contentEncoding: string | null
): number {
  if (Number.isSafeInteger(manifestSize) && (manifestSize ?? 0) > 0) return manifestSize!
  if (contentEncoding && contentEncoding.trim().toLowerCase() !== 'identity') return 0
  const length = Number(contentLength)
  return Number.isSafeInteger(length) && length > 0 ? length : 0
}

async function removePartialDownload(destination: string): Promise<void> {
  // pipeline 失败时会销毁写入流；Windows 上句柄释放略有延迟，用重试避免残留临时文件。
  await rm(destination, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined)
}

/**
 * 流式写入更新包，边写边算 SHA-512（PERF-06：不再把整包读进内存再 Buffer.concat）。
 * 进度事件沿用 150ms 节流；取消、写入异常或哈希不匹配都会删除临时文件。
 */
export async function writeUpdatePackage(options: UpdatePackageStream): Promise<number> {
  const { body, destination, expectedSha512, token, onProgress } = options
  const sizeHint = options.totalHint ?? 0
  const expectedTotal = Number.isSafeInteger(sizeHint) && sizeHint > 0 ? sizeHint : 0
  const hash = createHash('sha512')
  let transferred = 0
  let lastPublishedAt = 0
  const startedAt = Date.now()

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      if (token?.cancelled) {
        callback(new Error('更新下载已取消'))
        return
      }
      hash.update(chunk)
      transferred += chunk.byteLength
      const now = Date.now()
      if (onProgress && now - lastPublishedAt >= DOWNLOAD_PROGRESS_INTERVAL_MS) {
        lastPublishedAt = now
        const seconds = Math.max((now - startedAt) / 1000, 0.001)
        // 清单或服务器给出的大小不可靠时，不继续展示错误的总大小。
        const total = transferred <= expectedTotal ? expectedTotal : 0
        onProgress({
          transferred,
          total,
          percent: total > 0 ? Math.min(99, (transferred / total) * 100) : 0,
          bytesPerSecond: transferred / seconds
        })
      }
      callback(null, chunk)
    }
  })

  try {
    await pipeline(
      Readable.from(body, { objectMode: false }),
      meter,
      // flush: 关闭前 fsync，避免安装器读到尚未落盘的安装包。
      createWriteStream(destination, { flags: 'wx', mode: 0o600, flush: true })
    )
  } catch (error) {
    await removePartialDownload(destination)
    throw error
  }

  if (token?.cancelled) {
    await removePartialDownload(destination)
    throw new Error('更新下载已取消')
  }

  const actual = hash.digest('base64')
  if (actual !== expectedSha512) {
    await removePartialDownload(destination)
    throw new Error('安装包校验失败：哈希不匹配')
  }
  return transferred
}

class BackendAutoUpdater extends EventEmitter {
  autoDownload = false
  autoInstallOnAppQuit = true
  allowDowngrade = false
  logger: {
    info: (message: string) => void
    warn: (message: string) => void
    error: (message: string) => void
  } | null = null

  private feed: UpdateFeed = {
    provider: 'github',
    owner: process.env.AUTOLOGIN_UPDATE_OWNER?.trim() || 'AptimLvStic',
    repo: process.env.AUTOLOGIN_UPDATE_REPO?.trim() || 'AutoLogin'
  }
  private latest: LatestFeedEntry | null = null
  private installerPath = ''
  private installerNonce = ''

  setFeedURL(next: UpdateFeed): void {
    this.feed = next
    this.latest = null
  }

  async checkForUpdates(): Promise<{ updateInfo: UpdateInfo } | null> {
    const response = await net.fetch(feedLatestUrl(this.feed), {
      headers: {
        'Cache-Control': 'no-cache',
        'User-Agent': `${appName}/${appVersion}`
      }
    })
    if (!response.ok) {
      throw new Error(`更新源返回 HTTP ${response.status}`)
    }
    this.latest = parseLatestYml(await response.text())
    return {
      updateInfo: {
        version: this.latest.version
      }
    }
  }

  async downloadUpdate(token?: { cancelled?: boolean, signal?: AbortSignal }): Promise<void> {
    if (!this.latest) {
      throw new Error('尚未获取更新清单')
    }
    const latest = this.latest
    // 重新下载会让旧安装包与旧 nonce 失效，避免下载失败后误装上一次的包。
    this.installerPath = ''
    this.installerNonce = ''
    const response = await net.fetch(feedDownloadUrl(this.feed, latest), {
      signal: token?.signal,
      headers: { 'User-Agent': `${appName}/${appVersion}`, 'Accept-Encoding': 'identity' }
    })
    if (!response.ok || !response.body) {
      throw new Error(`下载安装包失败：HTTP ${response.status}`)
    }

    const total = updateDownloadTotal(
      latest.size,
      response.headers.get('content-length'),
      response.headers.get('content-encoding')
    )
    // nonce 由主进程生成：Rust 只接受登记过的「临时目录 + .exe + 一次性令牌」，
    // 调用方无法把任意路径塞给 install_update。
    const nonce = randomBytes(32).toString('hex')
    const destination = join(
      tmpdir(),
      `${appName}-${latest.version}-${Date.now()}-${nonce.slice(0, 12)}.exe`
    )
    const startedAt = Date.now()
    const body = response.body
    if (!isAsyncIterableBody(body)) {
      throw new Error('下载响应缺少可流式读取的响应体')
    }
    const transferred = await writeUpdatePackage({
      body,
      destination,
      expectedSha512: latest.sha512,
      totalHint: total,
      token,
      onProgress: (progress) => !token?.cancelled && this.emit('download-progress', progress)
    })

    try {
      await requestNative(
        'register-update-installer',
        { nonce, path: destination, sha512: latest.sha512, version: latest.version },
        15_000
      )
    } catch (error) {
      await removePartialDownload(destination)
      throw error
    }

    if (token?.cancelled) {
      await requestNative('forget-update-installer', { nonce }, 5000).catch(() => undefined)
      await removePartialDownload(destination)
      throw new Error('更新下载已取消')
    }
    this.installerPath = destination
    this.installerNonce = nonce
    this.emit('download-progress', {
      transferred,
      total: transferred,
      percent: 100,
      bytesPerSecond: transferred / Math.max((Date.now() - startedAt) / 1000, 0.001)
    } satisfies UpdateProgress)
    this.emit('update-downloaded', {
      version: latest.version
    } satisfies UpdateInfo)
  }

  async quitAndInstall(_isSilent?: boolean, _isForceRunAfter?: boolean): Promise<void> {
    if (!this.installerNonce || !this.installerPath || !existsSync(this.installerPath)) {
      throw new Error('更新安装包不存在')
    }
    // 只传一次性 nonce：Rust 侧消费登记表并重新校验路径、扩展名与哈希来源，
    // 不再接受调用方直接传入的 exe 路径。
    const nonce = this.installerNonce
    this.installerNonce = ''
    this.installerPath = ''
    await requestNative('install-update', { nonce }, 15_000)
  }

  on(event: 'download-progress', listener: (progress: UpdateProgress) => void): this
  on(event: 'update-downloaded', listener: (info: UpdateInfo) => void): this
  on(event: 'error', listener: (error: Error) => void): this
  on(event: string, listener: (...args: any[]) => void): this {
    return super.on(event, listener)
  }
}

export const autoUpdater = new BackendAutoUpdater()

export class CancellationToken {
  private readonly controller = new AbortController()
  readonly signal = this.controller.signal
  cancelled = false

  cancel(): void {
    this.cancelled = true
    this.controller.abort()
  }
}
