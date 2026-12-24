# AutoLogin 协作规范

适用于整个仓库。进入子目录前，先检查是否有更具体的 `AGENTS.md`。

## 开始与交付

- 动手前明确用户目标、变更范围和验收标准。复杂任务先列步骤及各步的验证方式。需求有多种解读且会影响行为、数据或交付时，列出差异并请用户确认。发现矛盾或缺少关键输入时，暂停受影响的部分。
- 先看 `git status --short`，保留已有变更。用 `rg` 定位入口、调用方和相关测试。以当前源码、配置和测试为准，历史交接文档用于查背景。
- 优先复用已有组件、服务和规则。只改任务相关内容，保持现有代码风格和换行格式。局部修复无需顺手重构、升级依赖或全文件格式化。
- 交付时说明改动、实际验证结果及尚未验证的场景。提交、推送、打标签和发布均按用户授权的范围执行。

## 分支流转

- `main` 是默认分支，用于保存稳定代码。`dev` 是长期集成分支，用于汇总和验证功能变更。
- 开发前先同步 `origin/dev`，再从最新的 `origin/dev` 创建 `feature/<功能名>`。开发和提交在该功能分支上进行。
- 功能完成后，将功能分支推送到 GitHub，发起 `feature/<功能名>` → `dev` 的 PR。功能分支合并后可删除，保留 `dev` 供后续开发。
- `dev` → `main` 按批次合并。同一批次可包含多个已合入 `dev` 的功能或修复，统一完成集成验证后，从本仓库的 `dev` 发起一个 PR。合并前检查该 PR 的全部差异，确认所有待合入的变更均可进入 `main`。优先使用 GitHub 的 `Create a merge commit`，保留两条长期分支的提交关系。

## 合并条件

- 按仓库约定，`dev` 和 `main` 的变更均须通过 PR 合并。维护者在合并前核对来源分支，合入 `dev` 的 PR 应来自符合命名约定的 `feature/*`，合入 `main` 的 PR 应来自本仓库的 `dev`。
- PR 须说明变更范围，并记录验证命令或操作、验证结果及未覆盖的场景。涉及凭据处理、数据库读写与迁移、合并检查配置的变更，须记录与改动对应的专项验证结果。
- `AptimLvStic` 从本仓库发起的 `feature/*` → `dev` 和 `dev` → `main` PR，按仓库约定可免于 Codex Code Review 和人工审批，仍须完成相应验证并满足合并条件。
- 其他作者发起的 PR 须查看 Codex Code Review 的结论，解决阻塞问题，并由 `AptimLvStic` 对最终变更在 GitHub 提交 `Approve`。获批后如新增影响行为的提交，须重新验证并取得批准。需要手动发起审查或修复后复审时，在 PR 中评论 `@codex review`。
- 合并前查看目标分支在 GitHub 上的实际要求，并满足当时适用的分支保护、规则集及必需检查。审批豁免仅适用于仓库约定，GitHub 强制要求以实际配置为准。

## 阻塞项

发现以下任一问题时，须修复并验证后方可合并。

- 真实密码、OTP 密钥、Cookie、令牌或用户数据库进入日志、测试夹具、截图或提交。
- 数据库读取、解封、保存或迁移失败时覆盖原数据，或改动破坏原子写入与失败恢复机制。
- PR 可通过修改自身的工作流、检查名称或权限，伪造必需检查的结果或绕过合并检查。

## 项目结构

AutoLogin 是面向 Windows 10/11 x64 的本地登录工作台，使用 Tauri 2、React、TypeScript 和 Node.js sidecar。开发环境要求见 `README.md`。

| 路径 | 职责 |
| --- | --- |
| `src/renderer/src/` | React 界面、状态、文案和样式，桌面业务调用见 `tauri-api.ts` |
| `src/main/` | 数据库、登录会话、导入导出和更新等本地业务，IPC 入口见 `index.ts` 和各 `*-ipc.ts` |
| `src/shared/` | 跨层类型、Zod 校验和共享规则 |
| `src/tauri/` | Node sidecar 入口、桌面 API 适配和消息传输 |
| `src-tauri/` | Rust 桌面外壳、窗口、WebView2、Windows 原生能力和应用配置 |
| `src/agent/` | 注入受管网页的脚本，随 sidecar 构建 |
| `installer/` | 独立的 Windows 品牌安装器 |
| `tests/unit/` | Vitest 单元测试和 React 组件测试 |
| `docs/` | 正式文档：更新签名 `UPDATE_SIGNING.md`、截图等；设计令牌 `DESIGN_TOKENS.md` 为本地维护（见 `.git/info/exclude`） |

## IPC、数据与隐私

- 改 IPC 时沿真实调用路径检查请求参数、Zod 校验、返回值、事件和错误处理。改设置时同时核对共享类型、默认值、持久化和旧数据缺省行为。
- 调整窗口权限时同时核对 `src-tauri/capabilities/default.json` 与 `src/shared/trusted-webviews.ts`，只开放窗口实际需要的通道。改等待时间时沿用 `src/shared/timeouts.json`。sidecar 的 stdout 保留给消息协议。
- 改数据库、备份、导入导出或数据目录时，检查旧格式兼容和失败后的状态。保留原子写入与恢复语义，避免把读取或解封失败当作空数据写回。涉及迁移、锁定或保存重试时，用临时目录和合成数据验证。
- 保持本地优先，不引入云同步、遥测或外部凭据处理。真实密码、OTP 密钥、Cookie、令牌和用户数据库不得进入日志、测试夹具、截图或提交。网络行为或数据处理有变化时，核对 `PRIVACY.md`、安装器隐私说明和 `README.md` 的相关描述。
- 保留浏览器页面隔离和人工接管路径。登录改动按影响范围检查内置 WebView2 与独立 Chromium 的行为。遇到需要人工完成的验证时交还控制权。

## 界面与样式

- 优先复用现有组件和交互约定。用户可见文案沿用 `tr(简体中文, 英文, 繁体中文)`。调整弹窗、菜单或按钮时检查受影响的键盘焦点、关闭操作及加载状态。
- 共享样式修改落在对应的 `src/renderer/src/styles/` 模块。按语义复用 `00-tokens.css` 中的令牌。新增共享样式模块时同步 `styles/imports.ts` 的运行时入口与 `styles.css` 的 `@import` 清单，保持两处级联顺序一致。
- 涉及颜色、字号、间距、圆角、阴影、动效或亮暗主题的改动，先读 `docs/DESIGN_TOKENS.md` 的按语义选令牌规则与审阅清单，再动 `00-tokens.css`。新增令牌须说明适用语义、确认无同义项，并同步该文档的令牌字典与可复制 CSS；文档中的选择器、CSS 值与 `00-tokens.css` 不一致时以代码为准并修正文档。文档不在当前环境时，以 `00-tokens.css` 和 `tests/unit/design-tokens.test.ts` 的断言为准。
- 登录侧栏挤窄账号区时保留已有列及其宽度，表头与数据行共用横向滚动容器。视觉对比使用相同窗口尺寸、数据、主题和界面状态，并按改动验证窄窗口、亮暗主题及字号缩放。

## 按改动验证

从最接近变更的检查开始。表中命令默认在仓库根目录运行。

| 改动 | 验证 |
| --- | --- |
| TypeScript 行为 | `npm run typecheck:tauri`，并用 `npm test -- tests/unit/<对应测试文件>` 验证相关行为 |
| 渲染层或样式 | `npm run build:renderer`，有布局或交互变化时实测相关界面 |
| 设计令牌或共享样式 | `npm test -- tests/unit/design-tokens.test.ts`，并核对 `docs/DESIGN_TOKENS.md` 的令牌字典与 `00-tokens.css` 是否一致 |
| sidecar 或页面脚本 | `npm run build:backend` 成功后执行 `npm run verify:backend`，验证桌面行为前重启开发实例以加载新产物 |
| 数据库、权限或认证 | 覆盖受影响的成功、拒绝或恢复路径，再运行 `npm test` |
| Rust、原生能力或打包 | 用当前 Windows 环境验证受影响的原生入口，涉及主程序构建时运行 `npm run build` |
| 仅文档 | 核对命令、路径、差异和工作区状态 |

`npm run dev` 启动完整桌面开发环境。`npm run dev:renderer` 仅启动渲染层预览。使用桌面开发实例验证数据库操作时，给 `AUTOLOGIN_USER_DATA_DIR` 指定独立测试目录的绝对路径。

## 安装与发布

- 主程序使用根目录的 `npm run build`。品牌安装器按 `.github/workflows/release.yml` 的步骤在 `installer/` 安装依赖、同步版本、打入主程序资源并构建。
- 发布使用 `vMAJOR.MINOR.PATCH` 标签。按当前流程核对根 npm 清单和锁文件、主程序 Tauri 和 Cargo 版本、`BUILD_TAG`、安装器版本配置、`README.md` 与 `RELEASE_NOTES.md`。
- 发布后核对标签指向、工作流结果、Release 安装器与 `latest.yml`。使用远端安装包核对清单中的大小和 SHA-512，并验证 Pages 更新源。签名相关步骤见 `docs/UPDATE_SIGNING.md`。

## 仓库文件管理

- 仓库只存放项目源码、测试、配置、正式文档和构建所需资源。正式文档放在对应的文档目录，避免在根目录保留重复副本。
- 评审截图、报告预览、临时脚本、浏览器测试配置、性能快照和其他一次性产物写到仓库外的会话产物目录或系统临时目录。
- 使用项目命令生成依赖、缓存和构建产物。已有发布流程使用的 outputs/ 只存放生成物，并保留受 Git 跟踪的占位文件。
- 交付前运行 git status --short，核对新增文件与当前任务直接相关。清理时先检查预览和 Git 跟踪状态，保留用户的未提交源码、正式文档与测试。
