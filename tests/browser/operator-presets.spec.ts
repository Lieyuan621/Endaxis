import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { test, expect, openProject, perlicaProject } from './helpers';
import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { readOperatorPresetFile } from '../../src/application/editor/operatorBuildPresetFile';
import { perlica, ember, endministrator, gilberta, antal } from '../../src/data/operators';

function preset(id: string, name: string, operator = perlica) {
  return {
    id,
    name,
    build: {
      operator: createDefaultOperatorInstance(operator),
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
    },
  };
}

async function openPresets(page: Page, presets: ReturnType<typeof preset>[]) {
  await page.addInitScript(
    items => localStorage.setItem('endaxis.operator-build-presets', JSON.stringify(items)),
    presets,
  );
  // 局域网 HTTP 预览时仅有 getRandomValues。
  await page.addInitScript(() => Object.defineProperty(crypto, 'randomUUID', { value: undefined }));
  await openProject(page, perlicaProject());
  await page.getByRole('button', { name: '干员预设', exact: true }).press('Enter');
  return page.getByRole('dialog', { name: '干员预设', exact: true });
}

test('导出当前干员的预设，下载后保留筛选和搜索', async ({ page }) => {
  const manager = await openPresets(page, [
    preset('a', 'Alpha'),
    preset('b', 'Beta'),
    preset('c', 'Alpha other', ember),
  ]);
  const search = manager.getByRole('textbox', { name: '搜索预设、干员、武器或装备' });
  await search.fill('Alpha');
  await expect(manager.locator('.operator-presets__result-count')).toHaveText('找到 1 个预设');
  await manager.getByRole('button', { name: '导出预设', exact: true }).click();
  const exporter = page.getByRole('dialog', { name: '导出', exact: true });
  await expect(exporter.locator('article')).toHaveCount(2);
  await expect(exporter.getByRole('tab', { name: '干员预设', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  const downloaded = page.waitForEvent('download');
  await exporter.getByRole('button', { name: '导出所选', exact: true }).click();
  const file = await (await downloaded).path();
  if (!file) throw new Error('预设文件没有下载');
  const presets = readOperatorPresetFile(await readFile(file, 'utf8'));
  expect(presets.map(item => item.id).sort()).toEqual(['a', 'b']);
  await expect(manager).toBeVisible();
  await expect(search).toHaveValue('Alpha');
  await expect(manager.getByRole('button', { name: '筛选干员' })).toContainText('佩丽卡');
});

test('窄屏上的干员筛选按星级和原生编号排列', async ({ page }) => {
  const operators = [gilberta, antal, ember, endministrator, perlica];
  const manager = await openPresets(
    page,
    operators.map(operator => preset(operator.slug, operator.slug, operator)),
  );
  await page.setViewportSize({ width: 390, height: 1000 });
  const filter = manager.getByRole('button', { name: '筛选干员', exact: true });
  const search = manager.locator('.operator-presets__filter-toolbar > .ea-input');
  const buttonBounds = await filter.boundingBox();
  const searchBounds = await search.boundingBox();
  expect(searchBounds!.y).toBeGreaterThan(buttonBounds!.y + buttonBounds!.height);
  expect(await manager.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await filter.click();
  const picker = page.getByRole('group', { name: '筛选干员', exact: true });
  await expect(picker.locator('.preset-operator-filter__group-title')).toHaveText([
    '6 ★',
    '5 ★',
    '4 ★',
  ]);
  const groups = picker.locator('.preset-operator-filter__operator-group');
  expect(
    await groups.evaluateAll(elements =>
      elements.map(group =>
        [...group.querySelectorAll('button')].map(button => button.getAttribute('aria-label')),
      ),
    ),
  ).toEqual([['管理员', '余烬', '洁尔佩塔'], ['佩丽卡'], ['安塔尔']]);
});
