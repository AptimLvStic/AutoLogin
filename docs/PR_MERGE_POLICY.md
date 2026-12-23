# PR 合并检查

`scripts/pr-merge-policy.mjs` 读取 GitHub 中当前的 PR 和审查状态，把结果发布到 GitHub 生成的 PR 测试合并提交。维护者 PR 必须由 AptimLvStic 从本仓库发起才可免人工审批。其他 PR 需要 AptimLvStic 对当前 head 提交的 `Approve`。

## 部署

1. 注册只安装在 AutoLogin 的 GitHub App，授予 `Pull requests: Read` 和 `Checks: Read and write`。将 App 私钥保存在运行主机的密钥存储。
2. 在独立的可信主机上部署经确认的脚本版本。使用 Node.js 22 或更高版本，设置 `PR_POLICY_APP_ID`、`PR_POLICY_INSTALLATION_ID` 和指向私钥文件的 `PR_POLICY_KEY_PATH`。通过单实例调度定期运行 `node scripts/pr-merge-policy.mjs`，禁止重叠执行。部署版本和密钥由维护者管理，PR 构建任务无权修改服务或读取密钥。
3. 在切换 ruleset 前，先用测试 PR 验证 App 能发布 GitHub 实际用于合并判定的结果。覆盖允许与禁止的来源、维护者 PR、外部 PR 的当前审批、推送后旧审批失效，以及撤回审批。状态变动在下一轮检查反映到 GitHub。
4. 验证后，分别将 `dev` 和 `main` 的必需检查切换到 `Trusted PR policy for dev` 和 `Trusted PR policy for main`，两项都绑定到专用 App ID。确认新门槛生效，再移除对所有 PR 统一要求独立审批的旧门槛。保留必需 PR、禁止强推和禁止删除的规则。
