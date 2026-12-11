import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { browserTestBudgetMs } from './durationReporter';

const baseURL = process.env.PLAYWRIGHT_FIELDS_BASE_URL ?? 'http://127.0.0.1:4188';
export default defineConfig({
  testDir: '.',
  testMatch: ['field-components.spec.ts', 'timeline-access.spec.ts'],
  workers: 1,
  retries: 0,
  timeout: browserTestBudgetMs,
  expect: { timeout: 3_000 },
  reporter: [['list'], ['./durationReporter.ts']],
  use: {
    baseURL,
    viewport: { width: 1280, height: 1000 },
    screenshot: 'only-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  webServer: process.env.PLAYWRIGHT_FIELDS_BASE_URL
    ? undefined
    : {
        command:
          'npm run dev -- --config tests/browser/fields.vite.config.ts --host 127.0.0.1 --port 4188 --strictPort',
        url: new URL('/tests/browser/fields/main.js', baseURL).href,
        cwd: fileURLToPath(new URL('../..', import.meta.url)),
        reuseExistingServer: false,
        timeout: 30_000,
      },
});
