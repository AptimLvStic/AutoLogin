import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      // 生产构建由 scripts/build-backend.mjs 注入 bundled IIFE 源码；
      // vitest 用空字符串桩保持同样的默认导出形状。
      'virtual:page-agent-source': resolve('tests/unit/fixtures/virtual-page-agent-source.ts')
    }
  },
  test: {
    include: [
      'tests/unit/**/*.test.ts',
      'tests/unit/**/*.test.tsx'
    ],
    environment: 'node',
    testTimeout: 15000
  }
})
