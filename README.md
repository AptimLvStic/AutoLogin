# AutoLogin

<p align="center">
  <img src="src/renderer/src/assets/app-logo.png" alt="AutoLogin" width="104" />
</p>

<p align="center">
  <a href="https://github.com/AptimLvStic/AutoLogin/releases/tag/v1.0.22">
    <img alt="Version" src="https://img.shields.io/badge/version-1.0.22-5457E5" />
  </a>
  <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%2F11-0078D4" />
  <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2-24C8DB" />
  <img alt="Local first" src="https://img.shields.io/badge/data-stays%20on%20this%20PC-2F855A" />
</p>

<p align="center">
  <strong>把「每天挨个登录」变成「点一下」。</strong><br />
  Windows 10/11 上的本地登录工作台：账号密码、登录步骤、两步验证、批量登录，全在一个窗口里。
</p>

<p align="center">
  <img src="docs/screenshots/accounts.jpg" alt="AutoLogin 账号列表" width="860" />
  <br />
  <sub>一个数据库里放全部账号，勾选几个就能批量登录</sub>
</p>

AutoLogin 不只是一个密码本。除了记住账号密码，它还能把你在某个网站上**完整走一遍的登录过程**记下来——先点哪里、再填哪个框、什么时候等跳转——下次点一下「登录」，它按同样的顺序重放一遍。遇到网站验证码时，流程暂停并交由用户完成。

整个软件只有桌面端：没有云账号，没有同步，没有遥测。密码和登录流程都留在你自己的电脑上。

当前版本：`1.0.22`。

---

## 它解决什么问题

如果你每天要登录好几个后台——云控制台、内部管理站、代码托管、公司邮箱——通常的体验是：翻密码本、复制、粘贴、等跳转、再输一次验证码、最后补一步两步验证。

通用密码管理器的自动填充在这样的页面上经常失灵：登录框藏在弹窗里、账号密码不在同一屏、中间隔着验证码或 SSO 跳转。AutoLogin 换个思路——**你成功登录一次，它把这次操作学下来**，之后照着做。

---

## 三分钟上手

1. **下载安装**：[最新版 v1.0.22](https://github.com/AptimLvStic/AutoLogin/releases/tag/v1.0.22)，安装包为 `AutoLogin_1.0.22_x64-setup.exe`。
2. **新建数据库**：第一次打开时建一个数据库，设一个只有你知道的密码。这个密码保护库里所有账号，忘了无法找回；可开启 Windows Hello，在输入密码后使用指纹、人脸或 PIN 二次确认。
3. **把账号放进去**：手动新建，或从 KDBX、CSV、浏览器书签导入。
4. **登录一次给它看**：第一次点「登录」，按平时的习惯正常操作，AutoLogin 会把步骤录下来；也可以登录后点「录制新流程」补录。
5. **以后只点一下**：再登录时点「登录」，剩下的交给它。

> 想先试试？软件里所有功能都能在本地离线使用，不需要注册任何账号。

---

## 主要功能

### 录制一次，以后一键重放

<p align="center">
  <img src="docs/screenshots/recorded-flow.jpg" alt="账号详情里的录制流程" width="860" />
  <br />
  <sub>账号详情：站点、分组、用户名、密码、两步验证，以及已保存的登录流程</sub>
</p>

- 点「登录」时 AutoLogin 回放已保存的流程；没有录制过流程时，回退到通用的「用户名 + 密码」识别。
- 一个账号最多保存 3 套登录流程，可以切换当前使用哪一套。
- 流程回放失败不会卡住：自动退回通用识别，还不行就把页面交还给你。

### 登录流程可以像清单一样改

<p align="center">
  <img src="docs/screenshots/flow-steps.jpg" alt="录制流程详情" width="860" />
  <br />
  <sub>每一步是什么动作、选中哪个元素，都能看、能改、能单独测试</sub>
</p>

- 支持「点击元素」「输入用户名」「输入密码」「粘贴凭据」等动作，可拖拽排序、逐条「测试」、删除或新增步骤。
- 改成「手动配置」模式后，步骤完全由你决定，不局限于固定的三行表单。
- 页面上出现验证码或二次验证区域时，自动提交会停下来，把控制权交回给你。

### 批量登录

在账号列表里勾选多个账号，点「批量登录」，它们会在同一个浏览器窗口的不同标签页里依次打开。任务状态侧栏可查看登录进度及正在进行的录制，并在录制标签中查看和操作录制流程；每次批量登录都会写一条脱敏日志，可按日期、站点、分组、状态筛选和清理。

> 日志只记录时间、批次、账号名称、站点名称、状态和失败原因，不保存密码、Cookie、验证码或完整 URL。

Windows 锁屏时，AutoLogin 会锁定已打开的数据库，解锁后需重新解锁数据库。

### 两步验证就在手边

<p align="center">
  <img src="docs/screenshots/two-step.jpg" alt="账号里的两步验证卡片" width="860" />
  <br />
  <sub>动态码实时刷新，可以一键复制；密钥单独加密保存，需要时再查看</sub>
</p>

- 账号详情里展开「两步验证」就能看到当前动态码和剩余秒数。
- 登录时自动算好并填入，不用切到手机上看。
- 支持导出 / 导入令牌备份（JSON 里是明文密钥，请自己保管好）。

### 网站验证码由用户完成

页面出现图形验证码或其他验证步骤时，AutoLogin 暂停自动提交。请在浏览器中检查账号和密码，再手动完成验证并提交。

在「设置 → 短信验证码」配对手机后，Android 和 iPhone 可通过你配置的 HTTPS 入口转发验证码，无需解锁数据库。收到验证码时，AutoLogin 窗口右下角会弹出复制提示；窗口失焦时，有效码的提示等回到前台后才开始倒计时。也可在「任务状态 → 短信验证码」查看并复制仍有效的条目。[手机配置和网络说明](docs/SMS_CODE_SYNC.md)

### 桌面悬浮球

桌面常驻一个可拖动的圆形小图标，旁边显示当前网页的域名：

- 绿点表示当前网站有对应账号，红点表示没匹配到。
- 点开可以复制用户名、密码、当前两步验证码；同一站点有多个账号时可以切换。
- 复制账号、密码、验证码和完成录制的全局快捷键可在「设置 → 常规 → 快捷键」中自定义。
- 不想要了可以在设置里关掉，或右键菜单里直接隐藏。

### 账号体检

<p align="center">
  <img src="docs/screenshots/health.jpg" alt="统计与重复密码检查" width="860" />
  <br />
  <sub>哪些账号在用同一个密码、哪些很久没更新，一眼看清，可导出报表</sub>
</p>

按当前数据库统计账号和站点数量，并列出重复密码、长期未更新等需要留意的账号。点击概览指标可筛选明细；报表只包含汇总和计数，不含密码。

### 数据库、导入导出与书签

- 一个窗口里可以开多个数据库标签，格式支持 `.autologin`、`.kdbx`、`.csv` 和浏览器书签 `.html` / `.htm`。
- 从 KDBX、CSV、浏览器书签导入；导出为 AutoLogin、CSV、KDBX 或浏览器书签格式。
- 密码台账可直接导入。打开数据库的「更多操作」，选择「从台账导入到当前数据库」或「从台账导入到新数据库」，支持 Excel `.xlsx`、Excel 97–2003 `.xls` 和 `.csv`。确认工作表与自动识别的列，再预览并勾选要导入的账号。相同表头会带出上次确认的映射。每次导入一张工作表，最多 1,000 行。
- 导入 KDBX / CSV 前可以先预览，缺地址或用户名密码的条目由你决定要不要导。
- 账号支持站点、分组、多账号、搜索、批量打开、列宽与显示列调整。
- 改密码保留历史版本，可以按时间查看、复制或还原。
- 账号和书签共用一个回收站，可恢复或永久删除。
- 书签支持分组和批量打开，但不含账号密码，也不会自动登录。
- 「统一账号」可以集中维护 Google / GitHub / Microsoft 等身份，被引用的账号会同步更新。

### 设置

<p align="center">
  <img src="docs/screenshots/settings.jpg" alt="设置页" width="860" />
  <br />
  <sub>按分类调整外观、浏览器、安全和数据备份等选项</sub>
</p>

设置分为常规、浏览器与登录、安全、统一账号、数据库、数据与备份、关于与更新七个分类，包含登录方式、悬浮球、主题、语言、网络代理、自动锁定以及数据与备份位置等选项。自动锁定可选择「从不」；安全设置可调整新建数据库的 Windows Hello 默认选项，已有数据库不受影响。

---

## 安全设计

一句话版本：**密码只在你的电脑上，用你设的密码加过密；联网只为打开网站本身。**

| 环节 | 实现 |
| --- | --- |
| 数据库密码派生 | Argon2id，每个数据库独立盐值；可选标准（64 MiB / 3 次）、加强（128 MiB / 4 次）、最大（256 MiB / 6 次） |
| 数据库加密 | 每个数据库单独加密，可选 AES-256-GCM 或 ChaCha20-Poly1305，随机 16 字节盐与 12 字节 nonce；切换算法会整库重新加密 |
| 落盘方式 | 临时文件 → `fsync` → 原子替换；写盘失败向等待保存的操作报告错误 |
| 数据库密码 | 只在本地进程内存里使用，不写入磁盘；锁定或闲置超时后清理 |
| 启动备份 | 加密快照滚动保留最新 3 份 |
| 统一账号 | 使用 Windows DPAPI 绑定当前 Windows 用户，单独封存于本机 |
| 解锁二次确认 | 可选 Windows Hello（PIN / 人脸 / 指纹）；新建数据库的默认选项可在安全设置中调整，不改变已有数据库 |
| 浏览器自动化 | 通过仅绑定 `127.0.0.1` 的随机 CDP 端口连接 Chrome / Edge 或内置 WebView2 |
| 页面隔离 | 自动填充代码运行在独立的 `autologin-agent` world，目标页面访问不到注入接口 |
| 网络行为 | 无遥测、无云同步、无远程字体；检查更新及用户发起的站点图标获取会访问网络 |
| 剪贴板 | 复制密码 30 秒后，若内容没有被改动会自动清空 |
| 网站验证码 | 暂停自动提交，由用户在浏览器中完成 |

独立受控浏览器默认校验 TLS 证书。内置浏览器会自动跳过可识别内网地址的证书错误；这些连接无法通过证书验证服务器身份。公网地址仍执行正常校验；普通域名即使解析到内网也不会自动放行。

> **注意导出格式。** 账号报表可导出为 CSV、JSON 或 Markdown；选择包含密码时需要验证数据库密码，导出文件仍是明文，请妥善保管。加密传输使用独立的加密导出流程。

更完整的数据处理说明见 [PRIVACY.md](PRIVACY.md)。

---

## 浏览器支持

AutoLogin 提供两种打开方式，默认用内置浏览器，也可以按账号单独指定：

| 启动方式 | 说明 |
| --- | --- |
| 内置浏览器（默认） | 在 AutoLogin 窗口里嵌入 WebView2 标签页，使用账号独立的页面配置目录，无需另装浏览器 |
| 独立浏览器 | 启动 Windows 默认的 Chromium 浏览器，在独立配置目录中打开，默认启用纯净模式 |

独立浏览器只能唤起 Chromium 内核：

| 浏览器 | 支持情况 |
| --- | --- |
| Google Chrome | 支持，主要测试目标 |
| Microsoft Edge | 支持，主要测试目标 |
| Brave / Vivaldi / Chromium / Thorium / Opera | 可识别，未正式验证 |
| Firefox | 不支持 |
| Internet Explorer | 不支持 |

如果默认浏览器是 Firefox 或 IE，请先把 Chrome / Edge 设为 Windows 默认浏览器，再使用独立浏览器。

---

## 下载与安装

- 最新版本：[AutoLogin v1.0.22](https://github.com/AptimLvStic/AutoLogin/releases/tag/v1.0.22)
- 安装包：`AutoLogin_1.0.22_x64-setup.exe`
- 安装向导也是 AutoLogin 自己的界面，欢迎页可以自选是否创建桌面快捷方式与开始菜单项。
- 安装包目前没有 Authenticode 签名，Windows SmartScreen 可能提示「未知发布者」，选择「仍要运行」即可。
- 安装版支持应用内更新，更新源优先走项目 CDN，失败时回退到 GitHub Releases。
- 当前安装包未签名，未配置发布者指纹时应用内更新只校验下载哈希，不验证发布者身份。

启动软件本身不需要密码；每个数据库有自己的密码，新建时设置，之后可在数据库标签右键修改。**数据库密码无法找回**，忘记后只能清除该数据库或本机数据重新创建。

---

## 数据保存在哪

安装版默认数据目录与安装目录同级，但在安装目录之外：

```text
<安装目录的上一级>\AutoLogin-Data
```

例如软件装在 `D:\Tools\AutoLogin`，数据就在 `D:\Tools\AutoLogin-Data`。这样覆盖升级不会把数据写进安装目录。可以在「设置 → 数据保存位置」迁移到其他本地文件夹；自定义路径记录在 `%APPDATA%\AutoLogin` 下，常规升级不会重置。

```text
AutoLogin-Data\
├─ vault.json                # 外壳：数据库列表、应用设置与各库加密载荷
├─ vault.json.bak
├─ vault.identities.dpapi    # 本机 Windows 用户封存的统一账号
├─ backups\                  # 自动备份默认位置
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

几个容易踩的点：

- 关闭数据库标签只是收起页面，不会删除磁盘文件。
- `vault.json` 外壳里的数据库列表、设置及书签等可能是明文；受密码保护的数据库内容保存在各库的加密载荷里。统一账号另外使用 Windows DPAPI 封存。
- 网站 Cookie、缓存和本地存储由 Windows 和你常用的浏览器机制保护，不受数据库密码直接加密。
- 卸载程序默认保留用户数据；要彻底删除，先在设置里执行「清除全部本地数据」。

---

## 常见问题

**忘记数据库密码怎么办？**
没有办法找回，这是加密设计的必然结果。可以清除该数据库重建，或改用「统一账号」里单独保存的凭据补救一部分。

**它会把密码上传到服务器吗？**
不会。除了检查更新和打开你自己要登录的网站，软件不发起其他网络请求；PRIVACY.md 有完整的网络行为清单。

**遇到图片验证码怎么办？**
在浏览器中检查必填项，手动输入图片验证码并提交。

**能登录需要短信验证或扫码的网站吗？**
短信、扫码、点选和行为验证不做破解，也不绕过网站风控。AutoLogin 会把页面停在需要你操作的位置。

**为什么批量登录同一站点的多个账号会打架？**
批量登录共享受管浏览器配置目录，同站点的 Cookie 可能互相覆盖。建议同一批次里不要放同站点的多个账号。

**支持 macOS 或 Linux 吗？**
目前只支持 Windows 10/11 x64：Tauri 外壳、Windows Hello、DPAPI 和 WebView2 都依赖 Windows。

---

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

---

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

打包主题化安装程序（安装、旧版本卸载进度和卸载界面使用 AutoLogin 主题）：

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

`npm run build` 仅构建主程序，不生成 NSIS 安装向导；交付时使用上述品牌安装器。安装路径可以在品牌界面中直接编辑。卸载只删除安装清单中的程序文件，保留数据库与其他用户文件。

安装器支持 `/S` 静默安装；带 `/R` 的应用内更新会显示品牌进度界面并在完成后启动应用（兼容旧版传入的 `/S /R`）。发布流程（`.github/workflows/release.yml`）会先构建主程序，再构建安装器，并把安装器作为 Release 附件与更新源上传。

`npm run package` 是主程序构建命令的别名；生成可分发安装器仍需执行上面的安装器打包步骤。

---

## 已知限制

- 图片验证码、短信、扫码、点选和行为验证由用户在浏览器中完成。
- 自动填充只正式支持 Windows 默认的 Google Chrome 和 Microsoft Edge。
- 同一批次内不要同时登录同一站点的多个账号，Cookie 可能互相覆盖。
- KDBX 导入只支持使用主密码的 `.kdbx`，不读取密钥文件、附件或 TOTP 字段。
- CSV 文件包含明文账号密码，使用和删除时请自行注意安全。
- 不承诺兼容所有登录页，尤其是强反自动化、要求浏览器扩展或受企业策略限制的网站。
- 安装包未签名，可能触发 Windows SmartScreen 提示。

---

## 隐私

AutoLogin 不收集遥测，不上传保险库、账号、密码或浏览记录。检查更新、主动打开站点或获取站点图标时，会向相应地址发起网络请求。

软件内「设置 → 关于与更新 → 隐私说明」有一份要点摘要，完整条款见 [PRIVACY.md](PRIVACY.md)。

---

## 反馈

- 问题与建议：[GitHub Issues](https://github.com/AptimLvStic/AutoLogin/issues)
- 发布记录：[GitHub Releases](https://github.com/AptimLvStic/AutoLogin/releases)

提交日志或截图前，请先移除真实账号、密码、Cookie、数据库文件和内网地址。

---

## 许可证

本项目采用 [MIT 许可证](LICENSE)。
