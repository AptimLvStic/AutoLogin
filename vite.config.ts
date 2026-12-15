import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  root: resolve('src/renderer'),
  resolve: {
    alias: {
      '@shared': resolve('src/shared')
    }
  },
  optimizeDeps: {
    noDiscovery: true,
    include: [
      'react',
      'react-dom/client',
      'lucide-react',
      '@tauri-apps/api/core',
      '@tauri-apps/api/event',
      'jsqr',
      'qrcode-generator'
    ]
  },
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    watch: {
      // 编辑器原子保存会在被监视目录里留下临时目录；Vite 的 watcher 偶发 EBUSY 后整个 dev server 退出。
      ignored: ['**/*.tmpdir/**', '**/.*.tmpdir/**']
    }
  },
  build: {
    outDir: resolve('dist'),
    emptyOutDir: true,
    // PERF-09：首屏只保留壳层与账号列表。React / Tauri / 图标等三方依赖单独成块，
    // 页面模块（设置、抽屉、洞察、日志、浏览器）走 React.lazy 的天然异步块，
    // 这样既有稳定可缓存的 vendor 块，又不会把首屏不需要的页面算进初始体积。
    rollupOptions: {
      output: {
        manualChunks(id: string): string | undefined {
          const normalized = id.replace(/\\/g, '/')
          if (normalized.includes('/node_modules/')) {
            if (/\/node_modules\/(react|react-dom|scheduler)\//.test(normalized)) {
              return 'react'
            }
            if (normalized.includes('/node_modules/@tauri-apps/')) {
              return 'tauri-apps'
            }
            if (normalized.includes('/node_modules/lucide-react/')) {
              return 'icons'
            }
            if (normalized.includes('/node_modules/jsqr/')) {
              // jsQR 只有扫码抽屉用得到，跟着抽屉块按需加载。
              return 'drawer'
            }
            return 'vendor'
          }
          if (/\/components\/(AccountDrawer|OtpSecretEditor|CredentialHistoryDialog)\.tsx$/.test(normalized)) {
            return 'drawer'
          }
          if (/\/components\/(SettingsPage|DatabaseSettings|SettingsSearch|IdentityManager)\.tsx$/.test(normalized)) {
            return 'settings'
          }
          if (/\/components\/(AccountTabs|DatabaseShelf|PageSizePicker)\.tsx$/.test(normalized)) {
            // 账号列表/表格骨架（标签栏、数据库架、每页条数）——首屏必需但独立成块，
            // 后续列表相关改动不会让整个入口 chunk 失效。
            return 'virtual'
          }
          return undefined
        }
      }
    }
  }
})
