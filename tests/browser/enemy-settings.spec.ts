import { devices, type Locator } from '@playwright/test';
import { firstScenarioEnemy } from '../../src/core/project/level';
import { box, expect, openProject, perlicaProject, test } from './helpers';

function resistanceProject() {
  const project = perlicaProject();
  firstScenarioEnemy(project.scenarios[0]!).enemy.editable.resistances = {
    physical: 50,
    heat: -20,
    cryo: 100,
    electric: 20.5,
    nature: -100,
  };
  return project;
}

async function expectFullSummary(panel: Locator) {
  const row = panel.locator('.summary-row--resistance');
  await expect(row.locator('dt')).toHaveText(['物理', '灼热', '寒冷', '电磁', '自然']);
  await expect(row.locator('dd')).toHaveText(['50', '-20', '100', '20.5', '-100']);
  await expect
    .poll(() =>
      panel
        .locator('.stats-summary, .summary-row--resistance, dd')
        .evaluateAll(nodes =>
          nodes.every(
            node => node.scrollWidth <= node.clientWidth && node.scrollHeight <= node.clientHeight,
          ),
        ),
    )
    .toBe(true);
}

test('最窄敌人栏在默认高度和短窗口下完整显示五种抗性', async ({ page }) => {
  await openProject(page, resistanceProject());
  const panel = page.locator('.left-panel .enemy-settings-panel');
  await expect(panel).toHaveCSS('width', '200px');
  await expectFullSummary(panel);
  await page.setViewportSize({ width: 1440, height: 768 });
  await expectFullSummary(panel);
  await expect(panel.locator('.stats-edit-button')).toBeInViewport({ ratio: 1 });
});

test('收起两段监视区后，滚动敌人属性不会挤掉自定义属性按钮', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'endaxis:timeline-workbench-layout:v1',
      JSON.stringify({ bottomPanelHeight: 126 }),
    );
    localStorage.setItem(
      'endaxis:resource-monitor-section-collapse:v1',
      JSON.stringify({ affliction: true, poise: true }),
    );
  });
  await openProject(page, resistanceProject());
  const panel = page.locator('.left-panel .enemy-settings-panel');
  const edit = panel.getByRole('button', { name: '自定义属性' });
  const summary = panel.locator('.stats-summary');
  await expect(summary).toHaveAttribute('aria-busy', 'false');
  await expect(edit).toBeInViewport({ ratio: 1 });
  const before = await box(edit);
  expect(before.height).toBeGreaterThanOrEqual(28);
  await summary.evaluate(el => {
    el.scrollTop = el.scrollHeight;
  });
  expect(await summary.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await expect(panel.locator('.summary-row--resistance')).toBeInViewport({ ratio: 1 });
  expect(await box(edit)).toEqual(before);
  await edit.click();
  await expect(page.locator('.next-enemy-stats-dialog')).toBeVisible();
});

test.describe('移动端敌人属性', () => {
  const { userAgent, viewport } = devices['iPhone SE'];
  test.use({ userAgent, viewport, hasTouch: true, isMobile: true });

  test('亮色窄屏抽屉展示完整抗性并能打开属性编辑', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
    await openProject(page, resistanceProject());
    await page.locator('.mobile-editbar__enemy').tap();
    const panel = page.locator('.mobile-drawer .enemy-settings-panel');
    await expectFullSummary(panel);
    const edit = panel.getByRole('button', { name: '自定义属性' });
    await expect(edit).toBeInViewport({ ratio: 1 });
    await edit.tap();
    await expect(page.locator('.next-enemy-stats-dialog')).toBeVisible();
  });
});
