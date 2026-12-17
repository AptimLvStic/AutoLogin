/**
 * 样式模块入口。
 *
 * 由 `main.tsx` 直接 import 这里，而不是通过 styles.css 的 `@import` 链：
 * Vite 开发模式对 CSS 里的 `@import` 只能整体热更新入口文件，链内模块改动经常
 * 不会触发 HMR，表现为窗口一直停留在旧样式（改完必须手动重启 dev）。改成 JS
 * 侧逐个 import 后，每个模块都在 Vite 的模块图里，任何一处改动都能单独热更新。
 *
 * 顺序即级联顺序：新增模块追加到末尾，不要随意调整。
 */
import './00-tokens.css'
import './01-base.css'
import './03-shell.css'
import './04-drawer-form.css'
import './05-settings.css'
import './06-app-shell.css'
import './07-account-workflows.css'
import './08-browser-auth.css'
import './09-pages.css'
import './10-aurora.css'
import './11-drawer-otp.css'
import './12-insights.css'
import './13-identity.css'
import './14-tabs.css'
import './15-tabrail.css'
import './16-settings-v2.css'
import './17-layout-overrides.css'
import './17-batch-strategy.css'
import './17-interface-theme.css'
import './17-settings-storage.css'
import './17-interface-detail.css'
import './18-rows.css'
import './19-hello.css'
import './20-account-workspace.css'
import './20-split-page-layout.css'
import './20-account-workspace-refinements.css'
import './21-scrollbars.css'
import './22-account-editor-base.css'
import './22-recording-controls.css'
import './22-account-editor-layout.css'
import './23-login-status.css'
import './24-identity-form.css'
import './25-recipe-details.css'
