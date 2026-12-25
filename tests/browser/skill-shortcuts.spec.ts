import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { setTrackOperator } from '../../src/application/editor/trackCommands';
import { si } from '../../src/data/operators/si.generated';
import { box, expect, openProject, perlicaProject, test } from './helpers';

test.beforeEach(async ({ page }) => {
  const project = perlicaProject();
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, 1, {
    id: 'track-2',
    operator: createDefaultOperatorInstance(si),
  });
  await openProject(page, project);
});

test('祀的战技先选单段，按住不跳段，放置或取消后从第一段重新开始', async ({ page }) => {
  const lane = page.locator('.track-lane').nth(1);
  const ghost = page.locator('#custom-drag-ghost');
  const selected = page.locator('.attack-segment-chip.is-selected');
  const { x, y } = await box(lane);
  await page.mouse.move(x + 200, y + 50);
  await page.keyboard.press('F2');
  await page.keyboard.down('2');
  await page.keyboard.down('2');
  await page.keyboard.up('2');
  await expect(ghost).toContainText('战技 1');
  await expect(selected).toHaveText('C1');
  await page.keyboard.press('2');
  await expect(ghost).toContainText('战技 2');
  await expect(selected).toHaveText('C2');
  await page.mouse.click(x + 200, y + 50);
  await expect(lane.locator('.timeline-action-block .action-label')).toHaveText(['战技 2']);
  await expect(ghost).toHaveCount(0);

  await page.keyboard.press('2');
  await expect(ghost).toContainText('战技 1');
  await page.keyboard.press('2');
  await page.keyboard.press('Escape');
  await expect(ghost).toHaveCount(0);
  await page.keyboard.press('2');
  await expect(ghost).toContainText('战技 1');
  await expect(lane.locator('.timeline-action-block')).toHaveCount(1);
});

test('战技最后一段后可选整组并循环，整组按顺序放置三个技能块', async ({ page }) => {
  const lane = page.locator('.track-lane').nth(1);
  const ghost = page.locator('#custom-drag-ghost');
  const { x, y } = await box(lane);
  await page.mouse.move(x + 200, y + 50);
  await page.keyboard.press('F2');
  for (const label of ['战技 1', '战技 2', '战技 3', '战技', '战技 1']) {
    await page.keyboard.press('2');
    await expect(ghost).toHaveText(label);
  }
  await page.keyboard.press('2');
  await page.keyboard.press('2');
  await page.keyboard.press('2');
  await expect(page.locator('.attack-segment-chip.is-selected')).toHaveCount(0);
  await page.mouse.click(x + 200, y + 50);
  await expect(lane.locator('.timeline-action-block .action-label')).toHaveText([
    '战技 1',
    '战技 2',
    '战技 3',
  ]);
});

test('收起技能库后仍能选轨和放置，换轨重置段数，普攻仍然整组优先', async ({ page }) => {
  const library = page.getByRole('button', { name: '干员技能库', exact: true });
  const ghost = page.locator('#custom-drag-ghost');
  const lanes = page.locator('.track-lane');
  await library.click();
  await expect(library).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('F2');
  await page.keyboard.press('2');
  await page.keyboard.press('2');
  await expect(ghost).toContainText('战技 2');
  await page.keyboard.press('F1');
  await page.keyboard.press('F2');
  await expect(ghost).toContainText('战技 1');
  await page.keyboard.press('F1');
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('普攻');
  const { x, y } = await box(lanes.first());
  await page.mouse.click(x + 200, y + 50);
  await expect(lanes.first().locator('.timeline-action-block')).toHaveCount(4);
  await expect(lanes.nth(1).locator('.timeline-action-block')).toHaveCount(0);
  await expect(library).toHaveAttribute('aria-pressed', 'false');
});

test('折叠时用 Tab 换轨、重复选择单段技能和右键取消后再选普攻', async ({ page }) => {
  await page.getByRole('button', { name: '干员技能库', exact: true }).click();
  const ghost = page.locator('#custom-drag-ghost');
  const lane = page.locator('.track-lane').first();
  const { x, y } = await box(lane);
  await page.mouse.move(x + 200, y + 50);
  await page.keyboard.press('F1');
  await page.keyboard.press('2');
  await page.keyboard.press('2');
  await expect(ghost).toHaveText('战技');
  await page.keyboard.press('Tab');
  await expect(ghost).toHaveText('战技 1');
  await page.keyboard.press('Shift+Tab');
  await expect(ghost).toHaveText('战技');
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('普攻');
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('重击');
  await page.mouse.click(x + 200, y + 50, { button: 'right' });
  await expect(ghost).toHaveCount(0);
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('普攻');
  await expect(lane.locator('.timeline-action-block')).toHaveCount(0);
});
