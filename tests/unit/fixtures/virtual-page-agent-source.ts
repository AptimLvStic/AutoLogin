// vitest 专用桩：生产构建里 virtual:page-agent-source 是 scripts/build-backend.mjs
// 把 src/agent/page-agent.ts 打成 IIFE 后的字符串（默认导出）。测试不需要真实
// 注入脚本，只需满足 src/main/external-browser.ts 的导入形状。
const pageAgentSource = ''

export default pageAgentSource
