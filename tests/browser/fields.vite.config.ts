import { fileURLToPath } from 'node:url';
import vue from '@vitejs/plugin-vue';
import { defineConfig } from 'vite';

export default defineConfig({
  cacheDir: 'node_modules/.vite-fields',
  plugins: [vue({ template: { transformAssetUrls: { includeAbsolute: false } } })],
  resolve: { alias: { '@': fileURLToPath(new URL('../../src', import.meta.url)) } },
  optimizeDeps: { entries: ['tests/browser/index.html'] },
  server: {
    watch: null,
    warmup: {
      clientFiles: [
        './tests/browser/fields/Harness.vue',
        './tests/browser/fields/main.js',
        './tests/browser/timeline-access.js',
      ],
    },
  },
});
