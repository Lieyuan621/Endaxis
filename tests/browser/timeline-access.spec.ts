import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import type {} from '../../src/ui/timeline/useTimelineReadOnly';
import { expect, test } from './helpers';

test.use({ locale: 'zh-CN' });

async function renameScenario(page: Page, name: string) {
  await page.getByRole('button', { name: '重命名当前方案' }).click();
  const field = page.locator('.ts-title-wrapper input');
  await field.fill(name);
  await field.press('Enter');
  await expect(page.locator('.ts-title-wrapper')).toHaveAttribute('title', name);
}

test('分享预览可以切换并导出所选方案', async ({ page }) => {
  await page.goto('/tests/browser/index.html?timelineAccess=share');
  for (const name of ['重命名当前方案', '复制当前方案', '删除当前方案', '新建方案']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeDisabled();
  }
  await page.getByRole('button', { name: '第二方案', exact: true }).click();
  await expect(page.locator('.ts-title-wrapper')).toHaveAttribute('title', '第二方案');
  await page.getByRole('button', { name: '文件', exact: true }).click();
  const menu = page.locator('.header-project-panel');
  await expect(menu.getByRole('button', { name: '导入文件', exact: true })).toBeDisabled();
  await expect(menu.getByRole('button', { name: '从结算截图导入', exact: true })).toBeDisabled();
  await menu.getByRole('button', { name: '导出', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '导出', exact: true });
  await dialog.getByRole('radio', { name: '当前方案', exact: true }).click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /导出 JSON/ }).click();
  const exported = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(exported.activeScenarioId).toBe('second');
  expect(exported.scenarios.map((scenario: { name: string }) => scenario.name)).toEqual([
    '第二方案',
  ]);
});

test('项目中单个只读方案的控件随当前方案切换', async ({ page }) => {
  await page.goto('/tests/browser/index.html?timelineAccess=restricted');
  const rename = page.getByRole('button', { name: '重命名当前方案' });
  await expect(rename).toBeDisabled();
  await expect(page.getByRole('button', { name: '新建方案' })).toBeEnabled();
  await page.getByRole('button', { name: '第二方案', exact: true }).click();
  await renameScenario(page, '已编辑方案');
  await page.getByRole('button', { name: '首个方案', exact: true }).click();
  await expect(rename).toBeDisabled();
  await expect(page.getByRole('button', { name: '已编辑方案', exact: true })).toBeVisible();
});

test('截图导入只允许修改可编辑的方案', async ({ page }) => {
  await page.goto('/tests/browser/index.html?timelineAccess=restricted');
  const files = page.getByRole('button', { name: '文件', exact: true });
  const entry = page.getByRole('button', { name: '从结算截图导入', exact: true });
  await files.click();
  await expect(entry).toBeDisabled();
  await files.click();
  await page.getByRole('button', { name: '第二方案', exact: true }).click();
  await files.click();
  await expect(entry).toBeEnabled();
});

test('开发控制台能单独切换各方案的只读设置', async ({ page }) => {
  await page.goto('/tests/browser/index.html?timelineAccess=restricted');
  const rename = page.getByRole('button', { name: '重命名当前方案' });
  await expect(rename).toBeDisabled();
  await page.evaluate(() => window.endaxisSetReadOnly!('scenario', false));
  await expect(rename).toBeEnabled();
  await page.getByRole('button', { name: '第二方案', exact: true }).click();
  await page.evaluate(() => window.endaxisSetReadOnly!('scenario', true));
  await expect(rename).toBeDisabled();
  await expect(page.getByRole('button', { name: '新建方案' })).toBeEnabled();
  await page.getByRole('button', { name: '首个方案', exact: true }).click();
  await expect(rename).toBeEnabled();
});

test('开发控制台可以解除宿主设置的项目只读', async ({ page }) => {
  await page.goto('/tests/browser/index.html?timelineAccess=share');
  const add = page.getByRole('button', { name: '新建方案' });
  await expect(add).toBeDisabled();
  await page.evaluate(() => window.endaxisSetReadOnly!('scenario', false));
  await expect(add).toBeDisabled();
  await page.evaluate(() => window.endaxisSetReadOnly!('project', false));
  await expect(add).toBeEnabled();
  await page.reload();
  await expect(add).toBeDisabled();
});
