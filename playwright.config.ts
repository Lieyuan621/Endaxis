import { defineConfig } from '@playwright/test';
import { browserTestBudgetMs } from './tests/browser/durationReporter';

const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4187';

export default defineConfig({
  testDir: './tests/browser',
  // Component fixtures are served by their dedicated Vite config, not the app preview.
  testIgnore: ['**/field-components.spec.ts', '**/timeline-access.spec.ts'],
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: browserTestBudgetMs,
  expect: { timeout: 3_000 },
  reporter: [['list'], ['html', { open: 'never' }], ['./tests/browser/durationReporter.ts']],
  use: {
    baseURL,
    viewport: { width: 1440, height: 1000 },
    locale: 'zh-CN',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        browserName: 'chromium',
        // Chromium 无头模式默认隐藏滚动条，无法验收真实的滑块拖动。
        launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
      },
    },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: 'npm run preview -- --host 127.0.0.1 --port 4187 --strictPort',
        url: baseURL,
        reuseExistingServer: false,
        timeout: 30_000,
      },
});
