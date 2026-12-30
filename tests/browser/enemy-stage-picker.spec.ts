import { devices } from '@playwright/test';
import { expect, openProject, perlicaProject, test } from './helpers';

test('关卡变种可组合搜索、区分同名玩法，选中敌人后保留具体关卡与难度', async ({ page }) => {
  await openProject(page, perlicaProject());
  await page.locator('.enemy-select-module').click();
  await page.getByRole('button', { name: '关卡变种' }).click();
  const picker = page.locator('.stage-picker');
  const search = picker.getByRole('textbox');
  const preview = picker.locator('.stage-enemies');
  await expect(preview.locator('.stage-difficulty').first()).toBeVisible();
  await search.fill('丰碑 三位一体');
  await expect(picker.locator('.stage-entry')).toHaveCount(1);
  await expect(preview).toContainText('凶行揭明·三位一体');
  await search.fill('不存在的关卡');
  await expect(picker.getByRole('status')).toHaveText('未找到匹配的关卡');
  await expect(preview.locator('.stage-enemy')).toHaveCount(0);

  await search.fill('三位一体');
  await picker.getByRole('button', { name: '危境再现', exact: true }).click();
  await expect(preview).toContainText('危境遗影·三位一体');
  await picker.getByRole('button', { name: '影拓丰碑', exact: true }).click();
  const stage = '凶行揭明·三位一体Ⅷ';
  await preview
    .locator('.stage-difficulty')
    .filter({ hasText: stage })
    .locator('.enemy-card')
    .click();
  await page.locator('.enemy-settings-panel .stats-edit-button').click();
  await expect(page.locator('.next-enemy-stats-dialog .stats-header .section-label')).toHaveText(
    stage,
  );
});

test('危机合约按期倒序，协议空间按高阶培养级别升序，搜索保留相对顺序', async ({ page }) => {
  await openProject(page, perlicaProject());
  await page.locator('.enemy-select-module').click();
  await page.getByRole('button', { name: '关卡变种' }).click();
  const picker = page.locator('.stage-picker');
  const rows = picker.locator('.stage-entry');
  const preview = picker.locator('.stage-difficulty-heading strong');
  const search = picker.getByRole('textbox');
  await search.fill('危机合约');
  await expect(rows).toHaveText(['浸蓝测试作战', '重燃测试作战']);
  await expect(preview).toHaveText('浸蓝测试作战');
  await search.clear();

  await picker.getByRole('button', { name: '协议空间', exact: true }).click();
  await expect(rows.locator('small')).toHaveText(
    ['Ⅰ', 'Ⅱ', 'Ⅲ', 'Ⅳ', 'Ⅴ', 'VI'].map(rank => `高阶培养${rank}`),
  );
  await expect(preview).toHaveText('高危材料收集处');
  await search.fill('高阶培养Ⅱ');
  await expect(rows).toHaveCount(1);
  await expect(preview).toHaveText('高危材料填埋场');
});

test('影拓丰碑切换系列时预览首关，清空搜索恢复原系列和关卡', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 660 });
  await openProject(page, perlicaProject());
  await page.locator('.enemy-select-module').click();
  await page.getByRole('button', { name: '关卡变种' }).click();
  const picker = page.locator('.stage-picker');
  await picker.locator('.stage-modes').getByRole('button', { name: '影拓丰碑' }).click();
  const series = picker.locator('.stage-series');
  const expanded = picker.locator('.stage-series[aria-expanded="true"]');
  await expect(series.first()).toContainText('暴君武装');
  await expect(series.last()).toContainText('无机造物');
  await expect(expanded).toContainText('暴君武装');
  await expect(picker.locator('.stage-entry')).toHaveText(['三位一体', '聂菲斯']);
  await expect(picker.locator('.stage-difficulty-heading strong')).toHaveText(
    [...'ⅠⅡⅢⅣⅤⅥⅦⅧ'].map(rank => `凶行揭明·三位一体${rank}`),
  );
  const target = series.filter({ hasText: '大地的弃子' });
  await target.click();
  await expect(expanded).toContainText('大地的弃子');
  await expect(picker.locator('.stage-enemies')).toContainText('弩斧相应');
  const row = picker.getByRole('button', { name: '毒雾求生' });
  await row.click();
  const search = picker.getByRole('textbox');
  await search.fill('丰碑');
  await expect(expanded).toHaveCount(await series.count());
  await picker.getByRole('button', { name: '狂冲盾止', exact: true }).click();
  await search.clear();
  await expect(expanded).toContainText('大地的弃子');
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(row).toBeInViewport({ ratio: 1 });
  await expect(picker.locator('.stage-enemies')).toContainText('毒雾求生');
  await target.click();
  await expect(row).toBeHidden();
});

test.describe('手机关卡变种', () => {
  const { userAgent, viewport } = devices['iPhone SE'];
  test.use({ userAgent, viewport, hasTouch: true, isMobile: true });

  test('点击系列只展开关卡，返回列表时保留该系列', async ({ page }) => {
    await openProject(page, perlicaProject());
    await page.locator('.mobile-editbar__enemy').tap();
    await page.locator('.enemy-select-module').tap();
    await page.getByRole('button', { name: '关卡变种' }).tap();
    const picker = page.locator('.stage-picker');
    await picker.locator('.el-select').tap();
    await page.getByRole('option', { name: '影拓丰碑' }).tap();
    await expect(picker.locator('.stage-series').first()).toContainText('暴君武装');
    const target = picker.locator('.stage-series').filter({ hasText: '无机造物' });
    await target.tap();
    const row = picker.getByRole('button', { name: '安于磐石', exact: true });
    await expect(row).toBeVisible();
    await row.tap();
    await expect(picker.locator('.stage-navigation')).toContainText('无机造物');
    await picker.locator('.stage-back').tap();
    await expect(target).toHaveAttribute('aria-expanded', 'true');
    await expect(row).toHaveAttribute('aria-pressed', 'true');
  });

  test('从关卡详情返回时保留玩法、查询和列表位置', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
    await openProject(page, perlicaProject());
    await page.locator('.mobile-editbar__enemy').tap();
    await page.locator('.enemy-select-module').tap();
    await page.getByRole('button', { name: '关卡变种' }).tap();
    const picker = page.locator('.stage-picker');
    const filter = picker.locator('.el-select');
    await filter.tap();
    await page.getByRole('option', { name: '战争回响' }).tap();
    await picker.getByRole('textbox').fill('记录');
    const list = picker.locator('.stage-list');
    const row = list.getByRole('button', { name: /毁灭记录/ });
    await row.scrollIntoViewIfNeeded();
    const offset = await list.evaluate(el => el.scrollTop);
    expect(offset).toBeGreaterThan(0);
    await row.tap();
    await expect(list).toBeHidden();
    await expect(picker.locator('.stage-enemies')).toContainText('毁灭记录');
    await picker.locator('.stage-back').tap();
    await expect(filter).toContainText('战争回响');
    await expect(picker.getByRole('textbox')).toHaveValue('记录');
    await expect(list).toHaveJSProperty('scrollTop', offset);
  });
});
