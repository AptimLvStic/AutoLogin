import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Search, X } from 'lucide-react'
import { useI18n } from '../i18n'
import type { SettingsModule } from './SettingsPage'
import '../settings-search.css'

interface SettingsSearchEntry {
  id: string
  module: SettingsModule
  /** 结果里显示的名字。 */
  label: string
  /** 参与搜索的别名，三种语言都放进来，英文、缩写、口语说法都行。 */
  keywords: string[]
  /** 跳转时用来认行的界面原文；不填就用 label。 */
  match?: string[]
  /** 先在卡片里找（数据库列表这类只有卡片标题的设置用）。 */
  scope?: 'card'
}

const HIGHLIGHT_CLASS = 'settings-search-target'
const HIGHLIGHT_MS = 1800
/** 切完分区后等一帧再找行，面板可能还在挂载。 */
const REVEAL_DELAY_MS = 90
const REVEAL_RETRY_MS = 140
const REVEAL_ATTEMPTS = 4

const ROW_SELECTORS = ['.settings-row', '.switch-row', '.settings-storage__row', '.settings-storage__backups-head']
const SECTION_SELECTORS = ['.privacy-summary', '.about-hero', '.settings-panel']

function normalize(value: string): string {
  return value.replace(/\s+/g, '').toLocaleLowerCase()
}

function textOf(element: Element): string {
  return normalize(element.textContent ?? '')
}

function firstMatch(elements: HTMLElement[], needles: string[]): HTMLElement | null {
  for (const element of elements) {
    const text = textOf(element)
    if (needles.some((needle) => text.includes(needle))) return element
  }
  return null
}

function collect(page: Element, selector: string): HTMLElement[] {
  return Array.from(page.querySelectorAll<HTMLElement>(selector)).filter(
    (element) => element.closest('.settings-page__sticky') === null
  )
}

/** 只找当前分区里已经渲染出来的元素；找不到就交给调用方重试。 */
function findSearchTarget(
  rawNeedles: string[],
  preferCard: boolean
): HTMLElement | null {
  const page = document.querySelector('.settings-page')
  if (!page) return null
  const needles = rawNeedles.map(normalize).filter((needle) => needle.length > 0)
  if (needles.length === 0) return null

  const cards = collect(page, '.settings-card')
  const cardHit = preferCard ? firstMatch(cards, needles) : null
  if (cardHit) return cardHit

  for (const selector of ROW_SELECTORS) {
    const hit = firstMatch(collect(page, selector), needles)
    if (hit) return hit
  }

  // 卡片会互相嵌套，取文字最少的那张，命中范围最小。
  const smallestCard = cards
    .filter((card) => needles.some((needle) => textOf(card).includes(needle)))
    .sort((left, right) => (left.textContent?.length ?? 0) - (right.textContent?.length ?? 0))[0]
  if (smallestCard) return smallestCard

  for (const selector of SECTION_SELECTORS) {
    const hit = firstMatch(collect(page, selector), needles)
    if (hit) return hit
  }
  return null
}

export function SettingsSearch({
  modules,
  onModuleChange
}: {
  modules: Record<SettingsModule, { label: string }>
  onModuleChange: (module: SettingsModule) => void
}): React.JSX.Element {
  const { tr } = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const restoreFocus = useRef(false)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const listRef = useRef<HTMLUListElement | null>(null)
  const revealTimer = useRef<number | null>(null)
  const highlighted = useRef<HTMLElement | null>(null)
  /** 高亮是被鼠标指到的（true）还是键盘走到的（false）；只给键盘滚列表。 */
  const pointerActive = useRef(false)

  const entries = useMemo<SettingsSearchEntry[]>(() => {
    return [
      {
        id: 'default-sign-in',
        module: 'browser',
        label: tr('默认登录方式', 'Default browser', '預設登入方式'),
        keywords: ['默认登录方式', '默认', '内嵌', '独立', '浏览器', 'Default browser', 'browser', 'sign in', '預設登入方式'],
        match: ['默认登录方式', 'Default browser', '預設登入方式']
      },
      {
        id: 'pure-browser',
        module: 'browser',
        label: tr('纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式'),
        keywords: ['纯净浏览器', '纯净', '扩展', '插件', 'Pure browser mode', 'extension'],
        match: ['纯净浏览器模式', 'Pure browser mode', '純淨瀏覽器模式']
      },
      {
        id: 'floating-badge',
        module: 'general',
        label: tr('悬浮球', 'Floating badge', '懸浮球'),
        keywords: ['悬浮球', '悬浮', '浮条', 'Floating badge', 'floating', 'badge', 'hud', '懸浮球'],
        match: ['显示悬浮球', 'Show the floating badge', '顯示懸浮球', '悬浮球']
      },
      {
        id: 'badge-icon',
        module: 'general',
        label: tr('悬浮球图标', 'Floating badge icon', '懸浮球圖示'),
        keywords: ['悬浮球图标', '图标', 'logo', 'icon', 'Floating badge icon', '圖片'],
        match: ['悬浮球图标', 'Floating badge icon', '懸浮球圖示']
      },
      {
        id: 'match-from-page',
        module: 'general',
        label: tr('按网页自动匹配', 'Match from the open page', '依網頁自動比對'),
        keywords: ['按网页自动匹配', '网页匹配', '自动匹配', '地址栏', 'Match from the open page', 'match', 'page'],
        match: ['按网页自动匹配', 'Match from the open page', '依網頁自動比對']
      },
      {
        id: 'theme',
        module: 'general',
        label: tr('主题', 'Theme', '主題'),
        keywords: ['主题', '外观', '亮色', '暗色', '跟随系统', 'Theme', 'dark', 'light', 'system', '外觀'],
        match: ['主题', 'Theme', '主題']
      },
      {
        id: 'language',
        module: 'general',
        label: tr('界面语言', 'Language', '介面語言'),
        keywords: ['界面语言', '语言', '简体', '繁體', '英文', 'Language', 'english', 'chinese'],
        match: ['界面语言', 'Language', '介面語言']
      },
      {
        id: 'interface-scale',
        module: 'general',
        label: tr('界面缩放', 'Interface scale', '介面縮放'),
        keywords: ['界面缩放', '缩放', '放大', '比例', 'Interface scale', 'scale', 'zoom'],
        match: ['界面缩放', 'Interface scale', '介面縮放']
      },
      {
        id: 'text-size',
        module: 'general',
        label: tr('文字大小', 'Text size', '文字大小'),
        keywords: ['文字大小', '字号', '字体大小', 'Text size', 'font', 'text'],
        match: ['文字大小', 'Text size', '文字大小']
      },
      {
        id: 'shortcuts',
        module: 'general',
        label: tr('内部快捷键', 'Shortcuts', '內部快速鍵'),
        keywords: ['快捷键', '内部快捷键', '悬浮球快捷键', '全局快捷键', '键盘', 'Enable shortcuts', 'shortcut', 'hotkey', '快速鍵'],
        match: ['启用内部快捷键', 'Enable shortcuts', '啟用內部快速鍵', '悬浮球：复制账号', '悬浮球：复制密码', '悬浮球：复制验证码', '悬浮球：完成录制', 'Floating badge: copy username', 'Floating badge: copy password', 'Floating badge: copy code', 'Floating badge: finish recording', '懸浮球：複製帳號', '懸浮球：複製密碼', '懸浮球：複製驗證碼', '懸浮球：完成錄製']
      },
      {
        id: 'copy-password-shortcut',
        module: 'general',
        label: tr('复制密码', 'Copy password', '複製密碼'),
        keywords: ['密码复制快捷键', '复制密码', 'copy password', 'password shortcut', '複製密碼'],
        match: ['复制密码', 'Copy password', '複製密碼']
      },
      {
        id: 'copy-account-shortcut',
        module: 'general',
        label: tr('复制账号', 'Copy account', '複製帳號'),
        keywords: ['账号复制快捷键', '复制账号', '用户名', 'copy account', 'username', '複製帳號'],
        match: ['复制账号', 'Copy account', '複製帳號']
      },
      {
        id: 'copy-url-shortcut',
        module: 'general',
        label: tr('复制 URL', 'Copy URL', '複製 URL'),
        keywords: ['URL 复制快捷键', '复制 URL', '网址', 'copy url', 'site url', '複製 URL'],
        match: ['复制 URL', 'Copy URL', '複製 URL']
      },
      {
        id: 'proxy-mode',
        module: 'browser',
        label: tr('代理模式', 'Proxy mode', '代理模式'),
        keywords: ['代理', '代理模式', '网络代理', 'network proxy', '網路代理', '网络', '直连', 'Proxy mode', 'proxy', 'network', 'system'],
        match: ['代理模式', 'Proxy mode', '代理模式']
      },
      {
        id: 'proxy-server',
        module: 'browser',
        label: tr('代理服务器', 'Proxy server', '代理伺服器'),
        keywords: ['代理服务器', '代理地址', '端口', '协议', 'Proxy server', 'proxy address', 'port'],
        match: ['代理服务器', 'Proxy server', '代理伺服器']
      },
      {
        id: 'auto-lock',
        module: 'security',
        label: tr('自动锁定', 'Auto-lock', '自動鎖定'),
        keywords: ['自动锁定', '闲置', '安全', 'auto-lock', 'idle', 'lock', '自動鎖定'],
        match: ['自动锁定', 'Auto-lock', '自動鎖定']
      },
      {
        id: 'login-failure-threshold',
        module: 'security',
        label: tr('自动登录失败阈值', 'Sign-in failure threshold', '自動登入失敗閾值'),
        keywords: ['登录失败阈值', '登录失败', '失败次数', '转人工', 'failure threshold', 'consecutive failures', 'manual'],
        match: ['自动登录失败阈值', 'Sign-in failure threshold', '自動登入失敗閾值']
      },
      {
        id: 'cipher',
        module: 'security',
        label: tr('加密算法', 'Cipher', '加密演算法'),
        keywords: ['新数据库加密', '加密算法', '加密', 'cipher', 'encryption', '加密演算法'],
        match: ['加密算法', 'Cipher', '加密演算法']
      },
      {
        id: 'key-derivation',
        module: 'security',
        label: tr('密钥派生强度', 'Key derivation', '金鑰派生強度'),
        keywords: ['密钥派生', '加密强度', 'argon2', 'key derivation', '金鑰派生'],
        match: ['密钥派生强度', 'Key derivation', '金鑰派生強度']
      },
      {
        id: 'browser-executable',
        module: 'browser',
        label: tr('登录浏览器', 'Sign-in browser', '登入瀏覽器'),
        keywords: ['登录浏览器', '浏览器路径', 'chrome', 'edge', 'sign-in browser', '登入瀏覽器'],
        match: ['登录浏览器', 'Sign-in browser', '登入瀏覽器']
      },
      {
        id: 'auto-accept',
        module: 'browser',
        label: tr('自动勾选协议', 'Auto-accept agreements', '自動勾選協議'),
        keywords: ['自动勾选协议', '协议', 'auto-accept agreements', '自動勾選協議'],
        match: ['自动勾选协议', 'Auto-accept agreements', '自動勾選協議']
      },
      {
        id: 'auto-submit',
        module: 'browser',
        label: tr('自动提交', 'Auto submit', '自動提交'),
        keywords: ['自动提交', '登录提交', '验证码', '图形验证码', 'auto submit', 'captcha', '自動提交', '驗證碼'],
        match: ['自动提交', 'Auto submit', '自動提交']
      },
      {
        id: 'proxy-bypass',
        module: 'browser',
        label: tr('绕过代理', 'Bypass list', '略過代理'),
        keywords: ['绕过代理', '代理排除', 'bypass', '略過代理'],
        match: ['绕过代理', 'Bypass list', '略過代理']
      },
      {
        id: 'proxy-test',
        module: 'browser',
        label: tr('测试地址', 'Test URL', '測試網址'),
        keywords: ['代理测试', '测试连接', 'test connection', '測試連線']
      },
      {
        id: 'unified-accounts',
        module: 'accounts',
        label: tr('统一账号', 'Unified accounts', '統一帳號'),
        keywords: ['统一账号', '共享凭据', '引用', 'Unified accounts', 'unified', 'credential', 'shared'],
        match: ['统一账号', 'Unified accounts', '統一帳號']
      },
      {
        id: 'database-list',
        module: 'databases',
        label: tr('数据库列表', 'Database list', '資料庫清單'),
        keywords: ['数据库列表', '库列表', '固定', '移除', 'Database list', 'databases', 'pin', 'remove'],
        match: ['数据库', 'Databases', '資料庫'],
        scope: 'card'
      },
      {
        id: 'restore-last-database',
        module: 'databases',
        label: tr('启动时恢复上次打开的数据库', 'Restore the last database on launch', '啟動時恢復上次開啟的資料庫'),
        keywords: ['启动时恢复上次打开的数据库', '恢复上次', '启动', 'Restore the last database on launch', 'restore', 'launch'],
        match: ['启动时恢复上次打开的数据库', 'Restore the last database on launch', '啟動時恢復上次開啟的資料庫']
      },
      {
        id: 'keep-closed-databases',
        module: 'databases',
        label: tr('关闭标签后仍保留在列表中', 'Keep closed tabs in the list', '關閉標籤後仍保留在清單中'),
        keywords: ['关闭标签后仍保留在列表中', '关闭标签', '保留', 'Keep closed tabs in the list', 'closed tabs', 'keep'],
        match: ['关闭标签后仍保留在列表中', 'Keep closed tabs in the list', '關閉標籤後仍保留在清單中']
      },
      {
        id: 'storage-locations',
        module: 'data',
        label: tr('存储位置', 'Storage locations', '儲存位置'),
        keywords: ['存储位置', '数据目录', '路径', 'Storage locations', 'storage', 'folder', 'path', 'directory'],
        match: ['存储位置', 'Storage locations', '儲存位置']
      },
      {
        id: 'data-and-logs',
        module: 'data',
        label: tr('数据与日志', 'Data and logs', '資料與日誌'),
        keywords: ['数据与日志', '数据目录', '日志', '错误日志', 'error logs', '錯誤日誌', 'Data and logs', 'data', 'logs'],
        match: ['数据与日志', 'Data and logs', '資料與日誌']
      },
      {
        id: 'recording-drafts',
        module: 'data',
        label: tr('录制副本', 'Recording drafts', '錄製副本'),
        keywords: ['录制副本', '副本', '录制', 'Recording drafts', 'recording', 'drafts'],
        match: ['录制副本', 'Recording drafts', '錄製副本']
      },
      {
        id: 'automatic-backups',
        module: 'data',
        label: tr('自动备份', 'Automatic backups', '自動備份'),
        keywords: ['自动备份', '备份', '一键恢复', 'Automatic backups', 'backup', 'restore'],
        match: ['自动备份', 'Automatic backups', '自動備份']
      },
      {
        id: 'recent-backups',
        module: 'data',
        label: tr('最近的备份', 'Recent backups', '最近的備份'),
        keywords: ['恢复备份', '还原备份', 'restore backup', '還原備份']
      },
      {
        id: 'trash-retention',
        module: 'data',
        label: tr('回收站保留天数', 'Trash retention', '資源回收筒保留天數'),
        keywords: ['回收站', '回收站保留天数', '保留天数', '删除', '清除', '书签', 'resource', 'bookmark', 'trash', 'Trash retention', 'retention'],
        match: ['回收站保留天数', 'Trash retention', '資源回收筒保留天數']
      },
      {
        id: 'features',
        module: 'about',
        label: tr('功能介绍', 'Features', '功能介紹'),
        keywords: ['功能介绍', '产品介绍', 'features', '功能介紹']
      },
      {
        id: 'privacy-notice',
        module: 'about',
        label: tr('隐私说明', 'Privacy notice', '隱私說明'),
        keywords: ['隐私说明', '隐私', '条款', 'Privacy notice', 'privacy', 'terms'],
        match: ['隐私与数据安全', 'Privacy and data safety', '隱私與資料安全']
      },
      {
        id: 'version-and-updates',
        module: 'about',
        label: tr('版本与更新', 'Version and updates', '版本與更新'),
        keywords: ['版本与更新', '版本', '更新', 'Version and updates', 'version', 'update'],
        match: ['当前版本', 'Current version', '目前版本']
      },
      {
        id: 'check-updates',
        module: 'about',
        label: tr('检查更新', 'Check now', '檢查更新'),
        keywords: ['检查更新', '更新', 'Check now', 'check update', 'upgrade'],
        match: ['检查更新', 'Check now', '檢查更新']
      },
      {
        id: 'sms-code-sync',
        module: 'sms',
        label: tr('短信验证码', 'SMS codes', '簡訊驗證碼'),
        keywords: ['短信', '配对密钥', 'Android', 'iPhone', 'SMS', 'pairing key', '簡訊', '配對金鑰'],
        match: ['接收与配对', 'Reception and pairing', '接收與配對'],
        scope: 'card'
      },
      {
        id: 'sms-setup-guide',
        module: 'sms',
        label: tr('配置指引', 'Setup guide', '設定指南'),
        keywords: ['短信配置', 'Tailscale', 'Funnel', 'Tasker', '快捷指令', 'Shortcuts', '收件排查', '簡訊設定', '捷徑'],
        scope: 'card'
      },
      {
        id: 'sms-delivery-check',
        module: 'sms',
        label: tr('收件验收', 'Delivery check', '收件驗收'),
        keywords: ['测试码', '最近收到', 'Test code', '測試碼']
      },
      {
        id: 'sms-local-listener',
        module: 'sms',
        label: tr('电脑接收状态', 'PC reception status', '電腦接收狀態'),
        keywords: ['本机监听', '重试监听', 'Local listener', '本機監聽']
      },
      {
        id: 'sms-pairing-actions',
        module: 'sms',
        label: tr('手机配对', 'Phone pairing', '手機配對'),
        keywords: ['更换密钥', '关闭接收', 'Rotate key', '更換金鑰']
      }
    ]
  }, [tr])

  const normalizedQuery = normalize(query)
  const results = useMemo<SettingsSearchEntry[]>(() => {
    if (!normalizedQuery) return []
    return entries.filter((entry) =>
      [entry.label, ...entry.keywords].some((keyword) => normalize(keyword).includes(normalizedQuery))
    )
  }, [entries, normalizedQuery])

  const activeEntry = results[Math.min(activeIndex, results.length - 1)] ?? null

  const reveal = useCallback((entry: SettingsSearchEntry, attempt: number): void => {
    const target = findSearchTarget(entry.match ?? [entry.label], entry.scope === 'card')
    if (!target) {
      if (attempt < REVEAL_ATTEMPTS) {
        revealTimer.current = window.setTimeout(
          () => reveal(entry, attempt + 1),
          REVEAL_RETRY_MS
        )
      }
      return
    }
    if (highlighted.current && highlighted.current !== target) {
      highlighted.current.classList.remove(HIGHLIGHT_CLASS)
    }
    if (target instanceof HTMLDetailsElement) target.open = true
    highlighted.current = target
    target.classList.add(HIGHLIGHT_CLASS)
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    revealTimer.current = window.setTimeout(() => {
      target.classList.remove(HIGHLIGHT_CLASS)
      if (highlighted.current === target) highlighted.current = null
    }, HIGHLIGHT_MS)
  }, [])

  const choose = useCallback(
    (entry: SettingsSearchEntry): void => {
      restoreFocus.current = true
      setOpen(false)
      setQuery('')
      setActiveIndex(0)
      onModuleChange(entry.module)
      if (revealTimer.current !== null) window.clearTimeout(revealTimer.current)
      revealTimer.current = window.setTimeout(
        () => reveal(entry, 0),
        REVEAL_DELAY_MS
      )
    },
    [onModuleChange, reveal]
  )

  // Ctrl/⌘+K 聚焦搜索框。
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key.toLowerCase() !== 'k') return
      if (!event.ctrlKey && !event.metaKey) return
      if (event.altKey) return
      // 有别的对话框压在上面时让给它，别抢焦点。
      if (document.querySelector('.modal-backdrop')) return
      event.preventDefault()
      setOpen(true)
      inputRef.current?.focus()
      inputRef.current?.select()
    }
    document.addEventListener('keydown', onKeyDown, true)
    return () => document.removeEventListener('keydown', onKeyDown, true)
  }, [])

  useEffect(() => {
    if (open || !restoreFocus.current) return
    restoreFocus.current = false
    inputRef.current?.focus({ preventScroll: true })
  }, [open])

  useEffect(() => {
    if (!open) return
    function onPointerDown(event: PointerEvent): void {
      const root = rootRef.current
      if (!root) return
      if (event.target instanceof Node && root.contains(event.target)) return
      setOpen(false)
    }
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return
      if (document.querySelector('.modal-backdrop')) return
      restoreFocus.current = true
      setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  // 键盘上下移动时只滚列表，不带着整页一起跳。
  useEffect(() => {
    if (pointerActive.current) return
    const list = listRef.current
    if (!list) return
    const item = list.children.item(activeIndex)
    if (!(item instanceof HTMLElement)) return
    // offsetTop 的参照物是最近的定位祖先，
    // 不是列表本身；用矩形差算才和 scrollTop 同一坐标系。
    const listRect = list.getBoundingClientRect()
    const itemRect = item.getBoundingClientRect()
    const top = itemRect.top - listRect.top + list.scrollTop
    const bottom = top + itemRect.height
    if (top < list.scrollTop) list.scrollTop = top
    else if (bottom > list.scrollTop + list.clientHeight) {
      list.scrollTop = bottom - list.clientHeight
    }
  }, [activeIndex, results.length])

  useEffect(() => {
    return () => {
      if (revealTimer.current !== null) window.clearTimeout(revealTimer.current)
      if (highlighted.current) highlighted.current.classList.remove(HIGHLIGHT_CLASS)
      highlighted.current = null
    }
  }, [])

  function onInputKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (results.length === 0) return
      pointerActive.current = false
      setActiveIndex((index) => (index + 1) % results.length)
      return
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.length === 0) return
      pointerActive.current = false
      setActiveIndex((index) => (index - 1 + results.length) % results.length)
      return
    }
    if (event.key === 'Enter') {
      event.preventDefault()
      if (open && activeEntry) choose(activeEntry)
      return
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      restoreFocus.current = true
      setOpen(false)
    }
  }

  const label = tr('搜索设置', 'Search settings', '搜尋設定')
  const shortcutHint = useMemo(() => {
    const isMac =
      typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform)
    return isMac ? '⌘ K' : 'Ctrl K'
  }, [])

  const resultsList =
    results.length === 0 ? (
      <p className="settings-search__empty" role="status">
        {tr('没有匹配的设置', 'No settings match', '沒有符合的設定')}
      </p>
    ) : (
      <ul
        className="settings-search__results"
        id="settings-search-results"
        role="listbox"
        aria-label={tr('设置项', 'Settings', '設定項')}
        ref={listRef}
      >
        {results.map((entry, index) => (
          <li
            key={entry.id}
            id={`settings-search-option-${entry.id}`}
            className={
              'settings-search__result' + (index === activeIndex ? ' is-active' : '')
            }
            role="option"
            aria-selected={index === activeIndex}
            onPointerMove={() => {
              // 鼠标只是指到某一行就把它标成当前项，但不跟着滚列表：
              // 一滚，指针下的行就换人，会连锁往下滑。
              if (activeIndex !== index) {
                pointerActive.current = true
                setActiveIndex(index)
              }
            }}
            onPointerLeave={() => {
              pointerActive.current = false
            }}
            onClick={() => choose(entry)}
          >
            <span className="settings-search__result-label">{entry.label}</span>
            {entry.label !== modules[entry.module].label && (
              <span className="settings-search__result-module">
                {modules[entry.module].label}
              </span>
            )}
          </li>
        ))}
      </ul>
    )

  const resultsFooter = (
    <div className="settings-search__footer" aria-hidden="true">
      <span>↑↓ {tr('选择', 'navigate', '選擇')}</span>
      <span>Enter {tr('打开', 'open', '開啟')}</span>
      <span>Esc {tr('关闭', 'close', '關閉')}</span>
    </div>
  )

  return (
    <div className="settings-search" ref={rootRef}>
      <div className="settings-search__field">
        <Search size={15} aria-hidden="true" />
        <input
          ref={inputRef}
          className="settings-search__input"
          type="text"
          value={query}
          placeholder={label}
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-haspopup="listbox"
          aria-expanded={open && normalizedQuery.length > 0}
          aria-controls="settings-search-results"
          aria-activedescendant={
            open && activeEntry ? `settings-search-option-${activeEntry.id}` : undefined
          }
          autoComplete="off"
          spellCheck={false}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value)
            setActiveIndex(0)
            setOpen(true)
          }}
          onKeyDown={onInputKeyDown}
        />
        {query.length > 0 ? (
          <button
            type="button"
            className="settings-search__clear"
            aria-label={tr('清除', 'Clear', '清除')}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              setQuery('')
              setActiveIndex(0)
              setOpen(true)
              inputRef.current?.focus()
            }}
          >
            <X size={13} aria-hidden="true" />
          </button>
        ) : (
          <span className="settings-search__trigger-key" aria-hidden="true">
            {shortcutHint}
          </span>
        )}
      </div>

      {open && normalizedQuery.length > 0 ? (
        <div className="settings-search__panel" role="dialog" aria-label={label}>
          {resultsList}
          {resultsFooter}
        </div>
      ) : null}
    </div>
  )
}
