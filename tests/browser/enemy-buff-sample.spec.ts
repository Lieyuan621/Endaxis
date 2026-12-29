import { box, expect, openProject, perlicaProject, test } from './helpers';

test('敌人 Buff 默认显示末次受击状态，点击定位才回看，血量始终保留最终结果', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill', 120));
  const hud = page.locator('.enemy-hud-snapshot');
  const icon = hud.getByRole('button', { name: /电磁附着/ });
  const tooltip = page.locator('.timeline-status-pointer-tooltip');
  const gauge = hud.locator('.gauge__value');
  await expect(icon).toBeVisible();
  const health = await gauge.innerText();
  const initial = await box(hud);
  await icon.hover();
  await expect(tooltip).toContainText('电磁附着');
  await expect(tooltip).toContainText('末次受击 4s13f');

  const ruler = page.locator('.ruler-content');
  const lane = page.locator('.track-lane').first();
  await lane.hover({ position: { x: 68, y: 50 } });
  await expect(icon).toBeVisible();
  await ruler.click({ position: { x: 68, y: 48 } });
  await expect(icon).toHaveCount(0);
  await gauge.hover();
  await expect(tooltip).toContainText('回看 1s0f');
  await expect(tooltip).toContainText('Lv.');
  await expect(gauge).toHaveText(health);
  expect(await box(hud)).toEqual(initial);

  await lane.click({ position: { x: 318, y: 50 } });
  await expect(icon).toBeVisible();
  await icon.hover();
  await expect(tooltip).toContainText('回看 6s0f');
  await page.keyboard.press('Escape');
  await expect(tooltip).toContainText('末次受击 4s13f');
  await icon.click();
  await expect(page.locator('.timeline-buff-detail-dialog')).toContainText('电磁附着');
  await expect(tooltip).toHaveCount(0);
});

test('没有受击记录时可回看，Esc 优先取消放置，成功放置后恢复末次受击', async ({ page }) => {
  await page.setViewportSize({ width: 1120, height: 780 });
  await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
  const project = perlicaProject();
  project.scenarios[0]!.battle.simulationRange = { endFrame: 90 };
  await openProject(page, project);
  const hud = page.locator('.enemy-hud-snapshot');
  const lane = page.locator('.track-lane').first();
  await expect(hud).toHaveAccessibleName(/暂无受击记录/);
  await lane.click({ position: { x: 318, y: 50 } });
  await expect(hud).toHaveAccessibleName(/6s0f 超出模拟范围/);
  await page.keyboard.press('F1');
  await page.keyboard.press('2');
  await expect(page.locator('#custom-drag-ghost')).toBeVisible();
  await page.keyboard.down('Escape');
  await page.keyboard.down('Escape');
  await page.keyboard.up('Escape');
  await expect(page.locator('#custom-drag-ghost')).toHaveCount(0);
  await expect(hud).toHaveAccessibleName(/6s0f 超出模拟范围/);
  await page.keyboard.press('Escape');
  await expect(hud).toHaveAccessibleName(/暂无受击记录/);
  await lane.click({ position: { x: 68, y: 50 } });
  await expect(hud).toHaveAccessibleName(/回看 1s0f/);
  await page.keyboard.press('2');
  await lane.click({ position: { x: 100, y: 50 } });
  await expect(hud).toHaveAccessibleName(/末次受击/);
  await expect(hud.getByRole('button', { name: /电磁附着/ })).toBeVisible();
});
