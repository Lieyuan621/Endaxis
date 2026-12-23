import fs from 'node:fs';
import { chromium } from '@playwright/test';

const dir = import.meta.dirname;
export function launchChrome() {
  return chromium.launch({
    channel: process.env.CI ? undefined : 'chrome',
    headless: true,
    args: ['--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
  });
}
export async function chrome(files, worker, jobs, run) {
  const chrome = await launchChrome();
  const results = [];
  try {
    const origin = 'https://endaxis-kernel.invalid';
    const entries = new Map([
      ['/', '<!doctype html><title>Endaxis core</title>'],
      ['/worker.mjs', worker],
    ]);
    for (const name of files) {
      const file = dir + '/' + name;
      entries.set('/' + name, fs.readFileSync(file));
    }
    for (const job of jobs) {
      const context = await chrome.newContext({ serviceWorkers: 'block' });
      try {
        const page = await context.newPage();
        await context.route('**/*', async route => {
          const url = new URL(route.request().url());
          if (url.origin !== origin || !entries.has(url.pathname)) {
            console.error('Missing browser test resource', url.pathname);
            return route.abort();
          }
          await route.fulfill({
            status: 200,
            body: entries.get(url.pathname),
            contentType:
              url.pathname === '/'
                ? 'text/html'
                : url.pathname.endsWith('.wasm')
                  ? 'application/wasm'
                  : url.pathname.endsWith('.gz')
                    ? 'application/octet-stream'
                    : 'application/javascript',
          });
        });
        await page.goto(origin + '/');
        page.on('console', msg => console.log(msg.text().slice(0, 180)));
        const sample = await page.evaluate(
          run ??
            (opts =>
              new Promise((resolve, reject) => {
                const w = new Worker('/worker.mjs', { type: 'module' });
                w.onerror = e => {
                  w.terminate();
                  reject(Error(e.message + ' ' + e.filename + ':' + e.lineno));
                };
                w.onmessage = ({ data }) => {
                  if (data.progress) {
                    console.log(data.progress);
                    return;
                  }
                  w.terminate();
                  if (data.error) reject(Error(data.error));
                  else resolve(data.result);
                };
                w.postMessage(opts);
              })),
          job,
        );
        results.push({ ...sample, chrome: chrome.version() });
      } finally {
        await context.close();
      }
    }
    return results;
  } finally {
    await chrome.close();
  }
}
