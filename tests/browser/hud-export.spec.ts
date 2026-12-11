import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import { expect, openProject, perlicaProject, test } from './helpers';

test('从导出弹窗下载当前方案及其 HUD 图标', async ({ page }, testInfo) => {
  await openProject(page, perlicaProject('basicAttack'));
  await page.getByRole('button', { name: '文件', exact: true }).click();
  await page
    .locator('.header-project-panel')
    .getByRole('button', { name: '导出', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: '导出', exact: true });
  const button = dialog.getByRole('button', { name: /导出 HUD 提示包/ });
  await expect(button).toBeVisible();
  const downloadPromise = page.waitForEvent('download');
  await button.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.endaxis-hud$/);
  const path = testInfo.outputPath('editor-export.endaxis-hud');
  await download.saveAs(path);

  const zip = unzipSync(await readFile(path));
  const plan = JSON.parse(new TextDecoder().decode(zip['plan.json']));
  expect(plan).toMatchObject({
    kind: 'EndaxisHudPlan',
    schemaVersion: 1,
    tracks: [{ slot: 1, name: '佩丽卡' }],
    actions: Array.from({ length: 4 }, () => ({ type: 'basicAttack' })),
    resources: { skillPoints: { max: 300 }, ultimateEnergy: [{ max: expect.any(Number) }] },
  });
  expect(plan.actions.at(-1)).toMatchObject({ heavyAttack: true });
  const avatar = plan.tracks[0].avatar;
  const icon = plan.actions[0].icon;
  expect(avatar).toMatch(/^assets\//);
  expect(icon).toMatch(/^assets\//);
  expect(zip[avatar]?.byteLength).toBeGreaterThan(100);
  expect(zip[icon]?.byteLength).toBeGreaterThan(100);
  expect(plan.actions.every((action: { icon: string }) => action.icon === icon)).toBe(true);
});

test('打包期间编辑当前方案时停止下载旧方案', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill'));
  const downloads: string[] = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  const icon = '**/operators/**/avatar.webp';
  const gate = Promise.withResolvers<void>();
  await page.route(icon, async route => {
    if (route.request().resourceType() === 'fetch') await gate.promise;
    await route.continue();
  });
  try {
    await page.getByRole('button', { name: '文件', exact: true }).press('Enter');
    await page
      .locator('.header-project-panel')
      .getByRole('button', { name: '导出', exact: true })
      .press('Enter');
    const dialog = page.getByRole('dialog', { name: '导出', exact: true });
    const iconRequested = page.waitForRequest(
      request => request.url().endsWith('/avatar.webp') && request.resourceType() === 'fetch',
    );
    await dialog.getByRole('button', { name: /导出 HUD 提示包/ }).press('Enter');
    await iconRequested;
    await dialog.getByRole('button', { name: '关闭此对话框' }).press('Enter');
    const blocks = page.locator('.timeline-action-block');
    await blocks.first().click();
    await page.keyboard.press('Delete');
    await expect(blocks).toHaveCount(0);
  } finally {
    gate.resolve();
  }
  await expect(page.getByText('方案已更改，请重新导出 HUD 提示包', { exact: true })).toBeVisible();
  expect(downloads).toEqual([]);
});
