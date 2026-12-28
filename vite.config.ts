/// <reference types="vitest/config" />
import { fileURLToPath, URL } from 'node:url';

import { configDefaults, defineConfig } from 'vitest/config';
import vue from '@vitejs/plugin-vue';
import vueDevTools from 'vite-plugin-vue-devtools';

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    // public 绝对 URL 保持浏览器路径，不能在 Windows SSR 测试中转为无盘符的文件导入。
    vue({ template: { transformAssetUrls: { includeAbsolute: false } } }),
    vueDevTools(),
  ],
  base: '/',
  build: {
    rollupOptions: {
      output: {
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          const path = id.replaceAll('\\', '/');
          // A saved project imports individual definitions. Keep those imports smaller than the
          // full catalogs, while avoiding hundreds of requests when a selector loads everything.
          const weaponFamily = path.match(
            /\/src\/data\/equipment\/generated-weapons\/([^/]+)\//,
          )?.[1];
          if (weaponFamily) return `weapon-${weaponFamily}`;
          const gearFamily = path.match(/\/src\/data\/equipment\/generated\/([^/]+)\//)?.[1];
          if (gearFamily === '_standalone') {
            const tier = path.match(/\/item_equip_t(\d+)_/)?.[1] ?? 'other';
            return `gear-standalone-t${tier}`;
          }
          if (gearFamily) return `gear-${gearFamily}`;
        },
      },
    },
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  server: {
    // preview 继承这些响应头。页面与模拟 Worker 都需要跨源隔离才能共享 Wasm 内存。
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
    // Rebuilds create thousands of short-lived source, audit, and WebP files. They are loaded
    // explicitly by the compiler when needed; watching them only causes Windows directory locks
    // and unnecessary dev-server reload work.
    watch: { ignored: ['**/tmp/**', '**/.local/**'] },
  },
  test: {
    // 超时用于发现卡死，不作为性能断言。完整编译和源码扫描在 CI 上可能超过 5 秒。
    // 初始化也可能生成整份候选，采用相同预算；更重的类型检查单独声明上限。
    testTimeout: 30_000,
    hookTimeout: 30_000,
    setupFiles: ['./src/test/prepareLocalization.ts'],
    // Rebuild/audit evidence belongs in the ignored temporary workspace and may
    // itself contain focused Vitest probes. It must never become part of the
    // repository test suite.
    exclude: [
      ...configDefaults.exclude,
      'tmp/**',
      '.local/**',
      'tests/browser/**',
      // 编辑器测试由 node:test 执行，统一交给 test:editor-schema。
      'tools/editor/**/*.test.ts',
    ],
  },
});
