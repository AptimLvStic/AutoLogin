# AutoLogin

<p align="center">
  <img src="src/renderer/src/assets/app-logo.png" alt="AutoLogin" width="104" />
</p>

<p align="center">
  <a href="https://github.com/AptimLvStic/AutoLogin/releases/tag/v1.0.17">
    <img alt="Version" src="https://img.shields.io/badge/version-1.0.17-5457E5" />
  </a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4" />
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB" />
</p>

AutoLogin 是一款面向 Windows 10/11 x64 的本地优先登录工作台。它不只保存密码，还会记住你在某个站点上的完整登录流程，下次点一下即可重放。

当前版本为 `1.0.17`。桌面外壳使用 Tauri 2，账号、密码、配置、书签和日志都保存在本机；没有 AutoLogin 云账号、云同步或遥测。软件不破解短信验证、扫码或行为验证，也不规避网站风控；图片验证码可选在本机离线识别后自动填入，识别与填写都不离开本机。

## 为什么还要一个密码管理器

Bitwarden、1Password、KeePass 都能保存密码和自动填充，但遇到 SSO 中转、前置验证码、二次跳转或非标准表单时，通用填充仍可能失效。

AutoLogin 的做法是：把一次成功的登录过程完整演一遍，记录点击、输入和页面元素选择器，之后按步骤重放；回放失败时，再回退到通用表单识别。对于需要每天登录多个内部系统的场景，这比反复复制粘贴更直接。

## 核心能力

### 自动登录

- 录制并回放多步骤登录流程，支持编辑动作类型、Selector、拖拽排序和逐条测试。
- 优先回放已保存流程，失败后自动回退到通用用户名 / 密码字段识别。
- 自动填充脚本运行在默认浏览器的独立 CDP world 中，目标页面无法直接访问注入接口。
- 支持“自动识别”和“手动配置”两种模式。手动配置可以自由增删步骤，不限制固定的用户名、密码、提交按钮三行。
- 检测验证码或二次验证区域时停止自动提交，把后续操作交给用户。
- 图片验证码可在本机离线识别并自动填入；识别不出来时仍停下来交还人工。

### 批量登录

- 所选账号会在同一浏览器窗口的多个标签页中依次打开。
- 结果分为成功、失败、待人工处理，并实时显示数量。
- 成功、失败、超时和人工接管记录写入本地脱敏日志，可按日期、站点、分组和状态筛选、分页及批量清理。
- 日志只保存时间、批次、账号名称、站点名称、状态和脱敏原因，不保存密码、Cookie、验证码或完整 URL。

### 悬浮球

- 桌面常驻一枚可拖动的圆形悬浮球，菜单展开时也能拖动，位置在本次运行内记住。
- 圆球旁显示当前网页的主机名，圆点颜色表示匹配结果：绿色是当前页面有对应账号，红色是没有匹配到站点。
- 点击展开菜单：复制用户名、复制密码、复制当前 2FA 验证码；同一站点有多个账号时可切换要复制哪一个，也能直接用另一个账号登录。
- 支持 Ctrl+Shift+U / Ctrl+Shift+P / Ctrl+Shift+O 三个系统级快捷键，可在「设置 → 常规」里关闭。
- 可自定义图标，也可整体关闭；右键菜单里的「隐藏悬浮球」能立刻把球收起，之后在「设置 → 悬浮球」重新打开。

### 图片验证码

- 内置本机离线 OCR 模型（ONNX 小模型随安装包分发），识别登录页上的图片验证码并直接填入。
- 图片、识别结果都只在本机处理，不上传任何服务器；可在「设置 → 常规 → 验证码」关闭。
- 模型对大小写不敏感：第一轮按小写填、被拒后改用大写重试，最多三轮；仍然失败就停下交还人工。
- 账号开启「自动提交」时填完即提交，关闭时只填入、由你手动提交；登录等待人工期间新出现的验证码也会被继续处理。

### 数据库、账号与书签

- 支持多个数据库标签页，格式包括 `.autologin`、`.kdbx`、`.csv` 和浏览器书签 `.html` / `.htm`。
- 标签名称与数据库文件名绑定；重命名数据库时同步重命名磁盘文件，并保留原文件后缀。
- 支持导入 KDBX、标准 CSV 和浏览器导出的书签 HTML；支持导出 AutoLogin、CSV、KDBX 和浏览器书签格式。
- 导入同名数据库时自动加序号（例如 `bookmarks 2`），不会因为标签重名而失败；单库导出的 `.autologin` 快照以文件名作为标签名。
- KDBX / CSV 导入会先显示可选预览；缺地址、缺用户名或缺密码的条目由用户决定是否导入，并在列表中标记待补全状态。
- 账号支持站点、分组、多账号、搜索、批量打开、列宽调整和显示列配置。
- 改密码时保留历史版本，可按时间查看、逐条复制或一键还原。
- 两步验证（OTP）在账号抽屉里可以查看密钥、复制当前验证码，也能导出或导入令牌备份（JSON 含明文密钥，需自行妥善保管）。
- 每个数据库可以单独开启「解锁时用 Windows Hello 确认」，开启后解锁要额外按指纹、做人脸或输入 PIN；新建数据库默认开启。
- 设置 → 账号管理里的「统一账号」可以集中维护 Google / GitHub / Microsoft 等身份，被引用的账号会同步更新；统一账号卡片和账号引用处显示对应平台的图标，带两步验证的账号还会直接显示动态码。
- 统一账号的摘要用 Windows DPAPI 加密后落盘，数据库锁定时也能在 设置 → 账号管理 里查看和编辑。
- 书签支持分组、访问默认浏览器和批量打开，不包含账号密码、自动提交或登录流程。
- 账号与书签共用回收站，可恢复或永久删除，并显示记录来源标签。
- 内置密码生成器、闲置自动锁定、三语界面、亮暗模式、主题与界面比例、网络代理、数据目录迁移和自动备份位置设置。
- 设置分为常规、账号管理、数据库、数据与备份、关于与更新五栏；隐私与数据安全以要点卡片的形式收在「关于与更新」里，也可以单独打开完整说明。
- 默认使用内置浏览器；独立浏览器默认启用纯净模式，启动前清洗扩展和崩溃恢复配置。

## 安全设计

| 环节 | 实现 |
| --- | --- |
| 数据库密码派生 | Argon2id，每个数据库独立盐值；预设分标准（64 MiB / 3 次）、加强（128 MiB / 4 次）、最大（256 MiB / 6 次），可在新建与单库设置中切换 |
| 数据库加密 | 每个数据库单独加密，可选 AES-256-GCM 或 ChaCha20-Poly1305，使用随机 16 字节盐和 12 字节 nonce；切换加密方式会整库重加密 |
| 落盘方式 | 临时文件 → `fsync` → 原子替换，失败时回滚 |
| 数据库密码 | 只在本地 sidecar 内存中使用，不写入磁盘；锁定或闲置超时后清理 |
| 启动备份 | 加密快照滚动保留最新 3 份 |
| 统一账号摘要 | 用 Windows DPAPI（当前 Windows 用户绑定）加密后写入 `vault.json`，拷走文件在本机之外无法解开 |
| 解锁二次确认 | 可选 Windows Hello（PIN / 人脸 / 指纹），建库默认开启，只对这台电脑生效，不随备份导出 |
| 浏览器自动化 | 通过仅绑定 `127.0.0.1` 的随机 CDP 端口连接 Chrome / Edge 或内置 WebView2 |
| 页面隔离 | 自动填充代码运行在独立的 `autologin-agent` world |
| 网络行为 | 无遥测、无云同步、无远程字体、不请求远程 favicon |
| 剪贴板 | 复制密码 30 秒后，仅在内容未变化时自动清除 |
| 验证码识别 | 本机离线 ONNX 模型，验证码图片、识别结果不出本机，不请求任何第三方打码服务 |

为兼容使用 IP 地址、自签名证书或私有 CA 的内网站点，AutoLogin 启动的受管 Chromium 会忽略证书链错误。该设置不修改系统浏览器或其他浏览器窗口，但会降低受管会话对中间人攻击的防护，请仅在可信网络中使用。

> **CSV 导出默认加密。** 导出 CSV 时会要求设置一个独立密码，并写出 `autologin-csv` 加密信封；导入时需输入该密码。旧版未加密的 CSV 仍可直接导入，导入后只把记录写入加密保险库，不会保留原 CSV 文件。

更完整的数据处理说明见 [PRIVACY.md](PRIVACY.md)。

## 浏览器支持

AutoLogin 提供内置浏览器和独立浏览器两种启动方式，默认使用内置浏览器，也可以按账号单独指定。两种方式都由登录流程通过仅绑定 `127.0.0.1` 的随机 CDP 端口接管。

| 启动方式 | 实现 |
| --- | --- |
| 内置浏览器（默认） | 在 AutoLogin 窗口内嵌入 WebView2 页签，使用账号独立的页面配置目录，不需要额外安装浏览器 |
| 独立浏览器 | 启动 Windows 默认的 Chromium 浏览器，在独立配置目录中打开页面，默认启用纯净模式 |

独立浏览器只能启动 Chromium 内核浏览器：

| 浏览器 | 支持状态 |
| --- | --- |
| Google Chrome | 支持并作为主要测试目标 |
| Microsoft Edge | 支持并作为主要测试目标 |
| Brave / Vivaldi / Chromium / Thorium / Opera | 可识别，未正式验证，兼容性不作保证 |
| Firefox | 不支持 |
| Internet Explorer | 不支持 |

如果默认浏览器为 Firefox 或 IE，使用独立浏览器前请先将 Chrome 或 Edge 设为 Windows 默认浏览器。

## 下载安装

- 最新版本：[AutoLogin v1.0.17](https://github.com/AptimLvStic/AutoLogin/releases/tag/v1.0.17)
- 当前安装包：`AutoLogin_1.0.17_x64-setup.exe`
- 安装向导与软件同一套界面设计（不是 Windows 原生安装框），可在欢迎页自选是否创建桌面快捷方式与开始菜单项。
- 安装包尚未配置 Authenticode 代码签名，Windows SmartScreen 可能显示“未知发布者”提示。

启动软件本身不需要密码；每个数据库有自己的密码，新建数据库时设置，之后可在数据库标签右键中修改。数据库密码无法找回，也没有后门；忘记后只能清除该数据库或本机数据重新创建。书签数据库不设密码。

安装版支持应用内更新。更新源优先使用项目 CDN，CDN 不可用时回退到 GitHub Releases。

## 数据保存位置

安装版默认数据目录与安装目录同级，但位于安装目录外部：

```text
<安装目录的上一级>\AutoLogin-Data
```

例如软件安装在 `D:\Tools\AutoLogin`，默认数据目录为 `D:\Tools\AutoLogin-Data`。这样既与软件位置保持同级，也不会因覆盖升级而写入安装目录。

可在“设置 → 数据保存位置”中迁移到其他本地目录。自定义路径会持久化到 `%APPDATA%\AutoLogin` 下的位置指针，常规覆盖升级不会把它重置为默认目录。从旧版升级时，如果 `%APPDATA%\AutoLogin` 仍保存着数据，会先校验并迁移到新的默认目录；迁移失败则继续使用旧目录，避免数据被隐藏。

自动备份默认保存在数据目录下的 `backups` 文件夹，也可在“设置 → 自动备份”中单独选择保存位置。切换后，新备份写入新目录，已有备份保留在原目录。

目录中的主要文件：

```text
AutoLogin-Data\
├─ vault.json                # 外壳：数据库列表、应用设置、统一账号、各库加密载荷
├─ vault.json.bak
├─ backups\                 # 自动备份默认位置
├─ tabs\
│  ├─ autologin\<数据库名>.autologin
│  ├─ kdbx\<数据库名>.kdbx
│  ├─ csv\<数据库名>.csv
│  └─ bookmarks\<数据库名>.html
├─ BrowserProfiles\
├─ session-index.json
└─ logs\
   ├─ app.jsonl
   └─ login-failures.jsonl
```

位置设置指针保存在：

```text
%APPDATA%\AutoLogin\
├─ data-location.json
├─ data-location.bak.json
├─ backup-location.json
└─ backup-location.bak.json
```

- 关闭数据库标签页只隐藏页面，不会删除对应的磁盘文件。
- 本地库和 AutoLogin 导出库使用 AES-256-GCM 加密；`vault.json` 外壳中的数据库列表与设置是明文，账号和密码等内容都在各自数据库的加密载荷里。跨库复用的「统一账号」是例外：为了数据库锁定时也能查看和修改，它们保存在外壳明文区里，不受数据库密码保护。
- 从 1.0.10 及更早版本升级时，旧的 `vault.enc` 会自动迁移为 `vault.json`，原文件重命名为 `vault.enc.migrated`；原主密码成为每个已有数据库的初始密码。
- KDBX、CSV 和书签文件按原格式保存在各自目录中。
- 网站 Cookie、缓存和本地存储由 Windows 默认浏览器及用户级机制保护，不受数据库密码直接加密。
- 卸载程序默认保留用户数据；如需彻底删除，请先在设置中执行“清除全部本地数据”。

## 技术架构

```text
┌──────────────────────────────────────────────┐
│ Rust / Tauri 2 桌面外壳                       │
│ 窗口管理 · IPC 路由 · Sidecar 生命周期 · 更新  │
├──────────────────────────────────────────────┤
│ Node.js Sidecar                              │
│ 保险库 · CDP 自动化 · 导入导出 · 日志         │
├──────────────────────────────────────────────┤
│ React 渲染层                                 │
│ 界面 · 表单 · 状态管理 · 多语言               │
└──────────────────────────────────────────────┘
                   │ JSON-RPC
                   ▼
      Windows 默认 Chrome / Edge（CDP）
```

主要目录：

```text
src/main/        本地业务层、保险库、导入导出、浏览器自动化
src/agent/       注入目标页面的自动填充代理源码
src/renderer/    React 界面与样式
src/shared/      共享类型、Schema、URL 与数据库文件规则
src/tauri/       Node sidecar 入口与桌面 API 适配层
src-tauri/       Rust 桌面外壳、IPC、窗口与打包配置
tests/           单元与组件测试
resources/       应用图标与更新配置
```

## 从源码运行

前置环境：

- Windows 10 22H2 或 Windows 11 x64
- Node.js 22 或更新版本
- Rust `1.90` 或更新版本
- Visual Studio C++ Build Tools 与 Windows 10/11 SDK
- Microsoft Edge WebView2 Runtime

安装依赖并启动开发环境：

```powershell
npm ci
npm run dev
```

类型检查、单元测试与生产构建：

```powershell
npm run typecheck
npm test
npm run build
```

打包主题化安装程序（欢迎页、进度页、完成页都是 AutoLogin 的界面，而不是 Windows 原生安装向导）：

```powershell
cd installer
npm ci
node scripts/sync-version.mjs   # 把根 package.json 的版本号同步进安装器
node scripts/pack-tauri.mjs     # 把程序与运行期资源打成 payload.tar.br
npm run tauri:build
```

产物：

```text
installer/src-tauri/target/release/autologin-setup.exe
```

安装器支持 `/S`（静默安装）与 `/R`（装完启动），应用内更新就是用这两个参数调起它。发布流程（`.github/workflows/release.yml`）会先构建主程序，再构建安装器，并把安装器作为 Release 附件与更新源上传。

也可直接使用：

```powershell
npm run package
```

## 已知限制

- 图片验证码由本机离线模型自动识别；短信验证、扫码、点选/行为验证和网站风控仍需人工处理，识别准确率受验证码样式影响，失败时会交还人工。
- 自动填充只正式支持 Windows 默认的 Google Chrome 和 Microsoft Edge。
- 同一批次内不要同时登录同一站点的多个账号；批量登录共享受管配置目录，Cookie 可能互相覆盖。
- KDBX 导入只支持使用主密码的 `.kdbx` 数据库，不读取密钥文件、附件或 TOTP 字段。
- CSV 文件包含明文账号密码，使用和删除时需自行注意安全。
- 不承诺兼容所有登录页，尤其是强反自动化、要求浏览器扩展或受企业策略限制的网站。
- 未签名安装包可能触发 Windows SmartScreen 提示。

## 隐私

AutoLogin 不收集遥测，不上传保险库、账号、密码或浏览记录。只有执行应用更新检查或用户主动打开站点时，才会发起相应的 HTTPS 请求。软件内「设置 → 隐私说明」有一份要点摘要，完整条款见下一节与 [PRIVACY.md](PRIVACY.md)。

详见 [PRIVACY.md](PRIVACY.md)。

## 反馈

- 问题与建议：[GitHub Issues](https://github.com/AptimLvStic/AutoLogin/issues)
- 发布记录：[GitHub Releases](https://github.com/AptimLvStic/AutoLogin/releases)

提交日志或截图前，请先移除真实账号、密码、Cookie、数据库文件和内网地址。

## 许可证

当前仓库标记为 `UNLICENSED`，尚未提供 `LICENSE` 文件。除仓库中明确声明的内容外，不授予复制、分发、修改或商业使用许可。
