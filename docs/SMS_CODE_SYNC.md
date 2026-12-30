# 手机短信验证码同步

Android 和 iPhone 可以将匹配规则的短信验证码发到 Windows 上运行的 AutoLogin。电脑需开机并保持 AutoLogin 主窗口打开，无需解锁数据库。验证码在内存中保留两分钟；日常可从右下角提示或「任务状态 → 短信验证码」复制。断开连接期间没有收到的验证码需要重新请求。

## 1. 在电脑配置 Tailscale Funnel

**Funnel 会公开接收地址，即使手机和电脑在同一 Wi-Fi 下也是如此。** 手机无需安装 Tailscale、开 VPN 或安装额外证书。不要分享配对密钥，也不要分享包含密钥的快捷指令、任务、截图或请求记录。

1. 打开「设置 → 短信验证码」。未开启时选择「开启并生成密钥」；已开启时选择「复制配对密钥」，不用更换。新密钥用 Windows DPAPI 封存，同一 Windows 用户可以再次查看或复制。旧版只保存摘要的密钥仍然有效，但不能回读；可从已有手机配置找回。
2. 在 Windows 安装并登录 Tailscale。打开终端，先检查既有 Funnel 和 Serve 路由：

   ```powershell
   tailscale funnel status
   tailscale serve status
   ```

   已有正确的 Funnel 路由就复用。如果同一 HTTPS 端口已有其他服务，不要覆盖或将其他服务转为公开。
3. 尚未配置且没有冲突时，运行启动命令。首次运行按 Tailscale 提示授权；密钥不写进命令。

   ```powershell
   tailscale funnel --bg --set-path=/sms-code http://127.0.0.1:47653/sms-code
   tailscale funnel status
   ```

4. 确认 `/sms-code` 已公开并转发到 `http://127.0.0.1:47653/sms-code`。手机填写输出中以 `/sms-code` 结尾的**完整 HTTPS 地址**，例如 `https://my-pc.example-tailnet.ts.net/sms-code`。不要重复追加路径，不要填 `127.0.0.1`。Wi-Fi 和移动数据使用同一个地址。

[Tailscale Funnel 命令说明](https://tailscale.com/docs/reference/tailscale-cli/funnel)

## 2. 在手机创建可复用的发送动作

选手机对应的操作方式。地址和配对密钥只在发送动作内配置一次；新站点规则不重复填写。发送方法为 `POST`，请求头如下：

```text
Authorization: Bearer <PAIRING_KEY>
Content-Type: application/json
```

用实际配对密钥替换 `<PAIRING_KEY>`。手动试发时的 JSON 是 `{"code":"012345"}`。`code` 必须是包含 4–8 位数字的字符串，以保留前导零；不发送整条短信。

### Android：Tasker

1. 允许 Tasker 接收短信并在后台运行。
2. 在 `Tasks` 新建独立发送任务。添加 `Variable Set`，将 `%par1` 设为 `012345`，并加上条件 `%par1` **未设置**（`Isn't Set`）。这样手动运行时有测试值，自动化调用时不会覆盖实际验证码。
3. 在同一任务添加 `HTTP Request`：`Method` 为 `POST`，`URL` 填完整 Funnel HTTPS 地址，`Headers` 填上方两行，`Body` 填 `{"code":"%par1"}`。

[Tasker HTTP Request](https://tasker.joaoapps.com/userguide/en/help/ah_http_request.html)

### iPhone：快捷指令

1. 新建一个独立发送快捷指令。添加「如果」：快捷指令输入有值时，将输入作为验证码文本；否则用「文本」动作提供 `012345`。让两个分支都输出验证码文本。
2. 在「如果」之后添加「获取 URL 内容」：填完整 Funnel HTTPS 地址，方法选 `POST`，添加上方请求头。请求体选 JSON，增加文本字段 `code`，值绑定「如果的结果」。首次运行如出现访问该地址的提示，确认是自己的 Funnel 地址后允许。

## 3. 在设置页验收

### 第一关：手机手动试发

直接运行步骤 2 的 Tasker 任务或发送快捷指令，不传入参数。在电脑当前设置页的「收件验收」卡片核对 `012345` 和本次接收时间。两项都一致再接入短信自动化。「仅本机监听就绪」不代表手机可连通。

### 第二关：真实短信触发自动化

先跑通一个站点。触发条件同时限制**可信发件人和站点签名**。测试时使用你控制的另一部手机作为发件人，签名用 `示例系统`。下面的正则只匹配紧跟 `验证码 ` 的 4–8 位数字；真实站点需按实际模板调整。

```regex
(?<=验证码 )[0-9]{4,8}(?![0-9])
```

- **Tasker**：创建 `Event → Phone → Received Text`，类型选 `SMS`，填 `Sender`，`Content` 填 `*示例系统*`。在关联任务用 `Variable Search Replace` 对 `%evtprm3`（短信正文）查找正则，关闭替换，匹配存入 `%codes`。仅在 `%codes(#)` 等于 `1` 时执行 `Perform Task`，选择步骤 2 的发送任务，`Parameter 1` 填 `%codes(1)`。
- **iPhone**：在「快捷指令 → 自动化」新建「信息」自动化，填写发件人与「信息包含」（填站点签名，不填正则），选择「立即运行」。用「匹配文本」处理触发短信的正文，统计匹配数；仅当数量为 `1` 时取第一项作为文本，通过「运行快捷指令」的输入传给步骤 2 的发送快捷指令。动作名称可能随 iOS 版本变化。

从另一部手机发送一条真实短信 `【示例系统】验证码 076543`，不要手动运行发送动作。在设置页「收件验收」核对 `076543` 和新的接收时间。通过后把规则换成目标站点实际的发件人、签名和验证码格式；其他站点创建各自规则，复用同一个发送动作。

首次用当前网络测一次。需要在移动数据或锁屏下使用时，分别关闭 Wi-Fi 或锁屏后用新的测试码补测。当前场景通过不代表其他场景也通过。

[Tasker 短信事件](https://tasker.joaoapps.com/userguide/en/help/eh_received_sms.html) · [Apple 信息触发条件](https://support.apple.com/guide/shortcuts/communication-triggers-apdd711f9dff/ios)

## 排障与本机诊断

| 失败位置 | 下一步 |
| --- | --- |
| 拿不到 Funnel 地址 | 检查电脑是否已登录 Tailscale、是否获准使用 Funnel，以及 `tailscale funnel status` 是否显示公开的 `/sms-code` 路由。 |
| 手机手动试发无收件 | 核对当前网络、完整 HTTPS 地址和 AutoLogin 主窗口与本机监听状态。超时或证书错误时不要关闭证书校验。 |
| 手动成功，短信却未触发 | 检查真实发件人和签名、Android 短信权限和后台运行、iPhone 立即运行和首次访问授权。确认只有一个匹配，并且验证码作为输入传给同一个发送动作。 |

只有收到 HTTP 响应时再对照状态码：

| 状态码 | 含义与检查 |
| --- | --- |
| `204` | 接收成功，响应体为空。相同验证码、来源和发件人合并为一条，刷新接收时间和有效期，并重新提醒。有效期为电脑收到后的两分钟。 |
| `400` / `415` | 检查 JSON、`Content-Type` 和 `code` 是否为带引号的 4–8 位数字。未知字段或不符合限制的字符也会得到 `400`。 |
| `401` | 检查 `Bearer` 后有一个空格，并使用当前密钥。 |
| `404` | 检查方法为 `POST`、路径为 `/sms-code`。本机接收器允许一个尾斜杠，忽略查询串；不要把验证码或密钥放进 URL。 |
| `413` | JSON 请求体超过 512 字节。只发送验证码及可选标签，不发送整条短信。 |
| `423` / `502` | 检查主窗口、接收状态和 Funnel 本机目标。 |

**本机诊断不代表手机可连通。** 如需隔离网络问题，仅在 AutoLogin 所在电脑用 HTTP 客户端向 `http://127.0.0.1:47653/sms-code` 发送 `POST`，沿用步骤 2 的请求头和合成 JSON。诊断只聚合本机收到并拒绝的请求，Funnel 或网络层拦截的请求不会出现在这里。

可选接口字段：`source` 最长 40 字符，允许字母、数字、空格及 `._()-`；`sender` 最长 64 字符，还允许组合标记及 `+@`，不代表身份已验证。不要传短信正文。

## 停用与密钥泄露处理

不再使用时，关闭本指引创建的 Funnel 路径，并重新检查状态。不要用 `reset` 清空其他 Funnel 配置。

```powershell
tailscale funnel --bg --set-path=/sms-code off
tailscale funnel status
```

密钥疑似泄露时，在 AutoLogin 选择「更换密钥」，再更新每台手机的发送动作。更换密钥会立即撤销旧密钥；每台手机只需更新一次，不必逐条修改站点规则。
