import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import sharp from 'sharp';
import type { Page } from '@playwright/test';
import { expect, test, openProject, perlicaProject } from './helpers';
import { syntheticTeamCards } from '../fixtures/syntheticTeamCards';

test.use({ reducedMotion: 'reduce' });

const fixture = fileURLToPath(new URL('../../.local/team-screenshot/result.webp', import.meta.url));
const wide = fileURLToPath(
  new URL('../../.local/team-screenshot/wide-result.jpg', import.meta.url),
);

async function openScan(page: Page, project?: ReturnType<typeof perlicaProject>) {
  if (project) await openProject(page, project);
  else await page.goto('/timeline', { waitUntil: 'domcontentloaded' });
  await page.locator('button[aria-label="文件"]').click();
  const menu = page.locator('.header-project-panel');
  await menu.getByRole('button', { name: '从结算截图导入', exact: true }).press('Enter');
  return page.getByRole('dialog', { name: '从结算截图导入' });
}

// 使用页面的实际识别完成信号，换图后等旧的预览消失、新的四人核对页就绪。
async function waitForCards(page: Page) {
  await page.waitForFunction(() => document.querySelectorAll('.scan-body nav button').length === 4);
}

async function cardImage() {
  return {
    name: 'private.jpg',
    mimeType: 'image/jpeg',
    buffer: await syntheticTeamCards(1920).resize({ height: 540 }).jpeg().toBuffer(),
  };
}

test('仅用正式头像识别裁切、缩放和左右翻转的干员', async ({ page }) => {
  const dialog = await openScan(page);
  // 在内存中合成四张卡片，CI 不需要玩家截图或额外的肖像文件。
  const portraits = await Promise.all(
    ['perlica', 'ember', 'endministrator', 'antal'].map(async (slug, i) => {
      const size = 410 + i * 24;
      const input = await sharp(`public/operators/${slug}/avatar.webp`)
        .resize(size, size)
        .flop(i % 2 === 0)
        .extract({ left: size / 2 - 101 + (i - 2) * 12, top: 0, width: 202, height: size })
        .png()
        .toBuffer();
      return { input, left: 960 + i * 236, top: 360 - size / 2 };
    }),
  );
  await dialog.locator('input[type=file]').setInputFiles({
    name: 'team.jpg',
    mimeType: 'image/jpeg',
    buffer: await syntheticTeamCards(1920).composite(portraits).jpeg({ quality: 65 }).toBuffer(),
  });
  await waitForCards(page);
  await expect(dialog.locator('nav button')).toContainText(['佩丽卡', '余烬', '管理员', '安塔尔']);
});

test('模板加载失败时仍能手动选择，缺项会阻止应用', async ({ page }) => {
  const dialog = await openScan(page);
  await page.route('**/team-artwork-*.webp', route => route.abort());
  await dialog.locator('input[type=file]').setInputFiles(await cardImage());
  await waitForCards(page);
  await expect(dialog).toContainText('识别模板未能加载');
  const armor = dialog.locator('.gear').first();
  await expect(armor).toContainText('装备模板不完整');
  const picker = armor.locator('.gear-head').getByRole('combobox');
  await picker.press('Enter');
  await picker.press('ArrowDown');
  await picker.press('Enter');
  await expect(armor.locator('.gear-head .ea-select')).toHaveText('未装备');
  await expect(armor).not.toContainText('装备模板不完整');
  await expect(dialog.getByRole('button', { name: '应用到当前方案' })).toBeDisabled();
});

test('截图核对沿用配装页的干员精英化和武器突破叫法', async ({ page }) => {
  const dialog = await openScan(page);
  await dialog.locator('input[type=file]').setInputFiles(await cardImage());
  await waitForCards(page);
  await expect(dialog.locator('.defaults')).toContainText('干员的精英化状态和武器的突破状态');
  for (const [section, label] of [
    ['.identity', '精英化'],
    ['.weapon', '突破'],
  ] as const) {
    const fields = dialog.locator(section);
    const level = fields.getByRole('combobox', { name: '等级', exact: true });
    await level.press('Enter');
    const list = page.locator(`[id="${await level.getAttribute('aria-controls')}"]`);
    await list.getByRole('option', { name: '80', exact: true }).click();
    await expect(fields.getByRole('checkbox', { name: label, exact: true })).toBeChecked();
  }
});

test('截图核对期间隔离时间轴快捷键，Esc 先收起选项再关闭弹窗', async ({ page }) => {
  const dialog = await openScan(page);
  await dialog.locator('input[type=file]').setInputFiles(await cardImage());
  await waitForCards(page);
  const tool = page.getByText('连接工具：开启', { exact: true });
  await dialog.getByRole('button', { name: '选择截图' }).press('Alt+L');
  await expect(tool).toHaveCount(0);

  const level = dialog.locator('.identity').getByRole('combobox', { name: '等级' });
  await level.press('Enter');
  await expect(level).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(level).toHaveAttribute('aria-expanded', 'false');
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.keyboard.press('Alt+L');
  await expect(tool).toBeVisible();
});

test('识别仅下载一次版本化模板，不上传文件或拉取图标原图', async ({ page }) => {
  const dialog = await openScan(page);
  await expect(dialog).toContainText('不会上传');
  const input = dialog.locator('input[type=file]');
  const origin = new URL(page.url()).origin;
  const requests: string[] = [];
  const downloads: string[] = [];
  page.on('download', download => downloads.push(download.suggestedFilename()));
  page.on('request', request => {
    const url = new URL(request.url());
    if (url.origin === origin && url.protocol.startsWith('http'))
      requests.push(request.method() + ' ' + url.pathname);
  });
  const picture = await cardImage();
  for (let i = 0; i < 2; i++) {
    await input.setInputFiles(picture);
    await waitForCards(page);
    await expect(dialog).not.toContainText('识别模板未能加载');
  }
  expect(requests.filter(r => r.includes('team-artwork-'))).toHaveLength(1);
  expect(
    requests.filter(
      r =>
        !r.startsWith('GET ') ||
        r.includes('private.jpg') ||
        /\/(operators|weapons|equipment)\//.test(r),
    ),
  ).toEqual([]);
  expect(downloads).toEqual([]);
  // 空卡的灰色背景不能自动选中干员，装备仍可展开核对全部候选。
  await expect(dialog.locator('nav button')).toContainText(Array(4).fill('请选择'));
  const list = dialog.locator('.gear').first().locator('.candidates');
  await expect(list.locator('button:not(.show-all)')).toHaveCount(2);
  await list.locator('.show-all').press('Enter');
  expect(await list.locator('button:not(.show-all)').count()).toBeGreaterThan(2);
});

test.describe('手机配队', () => {
  test.use({
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/129.0 Mobile Safari/537.36',
    hasTouch: true,
    viewport: { width: 390, height: 844 },
  });
  test('可从更多菜单直接选图，取消或选错图不加载模板和干员头像', async ({ page }) => {
    await page.goto('/timeline');
    const requests: string[] = [];
    page.on('request', r => {
      if (/team-artwork-|\/operators\/[^/]+\/avatar\.webp/.test(r.url())) requests.push(r.url());
    });
    await page.locator('.mobile-more-trigger').click();
    await page.getByRole('button', { name: '从结算截图导入', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '从结算截图导入' });
    await dialog.locator('input[type=file]').setInputFiles({
      name: 'wrong.png',
      mimeType: 'image/png',
      buffer: await sharp({ create: { width: 800, height: 600, channels: 3, background: '#333' } })
        .png()
        .toBuffer(),
    });
    await expect(dialog.getByRole('alert')).toContainText('未找到');
    await dialog.getByRole('button', { name: '取消', exact: true }).click();
    await expect(dialog).toBeHidden();
    expect(requests).toEqual([]);
  });
});

test('超宽截图保留四名干员和同图装备的全部候选', async ({ page }) => {
  test.skip(!existsSync(wide), '此用例使用本机超宽截图');
  const dialog = await openScan(page);
  await dialog.locator('input[type=file]').setInputFiles(wide);
  await waitForCards(page);
  const members = dialog.locator('nav button');
  await expect(members).toContainText(['提弗洛斯', '诀', '祀', '梨诺']);
  await members.nth(1).press('Enter');
  await expect(dialog.locator('.weapon .ea-select').first()).toContainText('四二式·肃阵');
  const armor = dialog.locator('.gear').first().locator('.candidates');
  for (const name of ['长息轻护甲', '长息轻护甲·壹型'])
    await expect(armor.getByRole('button', { name, exact: true })).toBeVisible();
});

test('从干员选择器导入后取消，保留原干员', async ({ page }) => {
  await openProject(page, perlicaProject());
  await page
    .getByRole('button', { name: /点击更换干员/ })
    .first()
    .click();
  await page
    .locator('.selector-header')
    .getByRole('button', { name: '从结算截图导入', exact: true })
    .press('Enter');
  const dialog = page.getByRole('dialog', { name: '从结算截图导入' });
  await dialog.getByRole('button', { name: '取消', exact: true }).press('Enter');
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('button', { name: '干员预设', exact: true })).toHaveCount(1);
});

test('导入前预览替换的技能块并保留有歧义的装备', async ({ page }) => {
  test.skip(!existsSync(fixture), '此用例使用本机结算截图');
  const dialog = await openScan(page, perlicaProject('basicAttack', 60));
  await dialog.locator('input[type=file]').setInputFiles(fixture);
  await waitForCards(page);
  await expect(dialog.locator('nav button')).toContainText(['明河', '陈千语', '管理员', '骏卫']);
  await expect(dialog.locator('.impact')).toContainText('4 个技能块');
  await expect(dialog.locator('.weapon .ea-select').first()).toContainText('唤月');
  await expect(dialog.getByRole('button', { name: '应用到当前方案' })).toBeDisabled();
});
