import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { setTrackOperator } from '../../src/application/editor/trackCommands';
import { si } from '../../src/data/operators/si.generated';
import { timelineZoomPercentToSliderPosition } from '../../src/ui/timeline/interaction/timelineViewport';
import { activeSkillEdge, box, expect, openProject, perlicaProject, test } from './helpers';

test.beforeEach(async ({ page }) => {
  const project = perlicaProject();
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, 1, {
    id: 'track-2',
    operator: createDefaultOperatorInstance(si),
  });
  await openProject(page, project);
});

test('祀的战技按住不跳段，手动选择可覆盖推荐，取消后重新推荐', async ({ page }) => {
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

test('祀的战技推荐只切换图标和分段提示，手动选段才切换名称与时长', async ({ page }) => {
  const lane = page.locator('.track-lane').nth(1);
  const { x, y } = await box(lane);
  await page.keyboard.press('F2');
  const card = page.locator('.skill-item').filter({ hasText: 'C3' });
  const name = card.locator('.skill-secondary');
  const icon = card.locator('.weapon-icon-inner');
  const duration = card.locator('.skill-time');
  const recommended = card.locator('.attack-segment-chip.is-recommended');
  const groupTime = await duration.innerText();
  expect(await activeSkillEdge(card)).toBe(0);
  await page.mouse.move(x + 200, y + 50);
  await page.keyboard.press('2');
  await page.mouse.click(x + 200, y + 50);
  await expect(recommended).toHaveText('C2');
  await expect(recommended).toHaveAttribute('aria-pressed', 'false');
  expect(await activeSkillEdge(card)).toBe(2);
  await expect(name).toHaveText('河山共影');
  await expect(icon).toHaveAttribute('src', /\/si\/battle(?: |%20)02\.webp$/);
  await expect(duration).toHaveText(groupTime);
  await expect(card.locator('.is-selected')).toHaveCount(0);

  const ghost = page.locator('#custom-drag-ghost');
  await page.mouse.move(x + 50, y + 50);
  await page.keyboard.press('2');
  await expect(ghost).toHaveText('战技 2');
  await expect(card.locator('.attack-segment-chip.is-selected')).toHaveText('C2');
  await expect(card.locator('.skill-card')).toHaveAttribute('aria-pressed', 'false');
  expect(await activeSkillEdge(card)).toBe(2);
  await expect(recommended).toHaveCount(0);
  await expect(name).toHaveText('起墨');
  await expect(duration).not.toHaveText(groupTime);
  await page.mouse.move(x + 380, y + 50);
  await expect(ghost).toHaveText('战技 2');
  await page.keyboard.press('2');
  await page.mouse.move(x + 60, y + 50);
  await expect(ghost).toHaveText('战技 3');
  await expect(name).toHaveText('收笔');
  expect(await activeSkillEdge(card)).toBe(3);
  for (const label of ['战技 1', '战技', '战技 2']) {
    await page.keyboard.press('2');
    await expect(ghost).toHaveText(label);
  }
  await page.keyboard.press('2');
  await page.keyboard.press('F1');
  await expect(ghost).toHaveText('战技');
  await page.keyboard.press('F2');
  await expect(ghost).toHaveText('战技 2');
  await page.keyboard.press('Escape');
  await expect(recommended).toHaveText('C2');
  await expect(name).toHaveText('河山共影');
  await expect(duration).toHaveText(groupTime);
  await card.locator('.attack-segment-chip').last().click();
  await expect(recommended).toHaveCount(0);
  await expect(name).toHaveText('收笔');
  await expect(duration).not.toHaveText(groupTime);
  await card.locator('.skill-card').click();
  await expect(recommended).toHaveCount(0);
  await expect(card.locator('.skill-card')).toHaveAttribute('aria-pressed', 'true');
  expect(await activeSkillEdge(card)).toBe(0);
  await expect(duration).toHaveText(groupTime);
  await page.mouse.click(x + 350, y + 50);
  await expect(recommended).toHaveText('C2');
  await page.mouse.click(x + 50, y + 50);
  await expect(recommended).toHaveCount(0);
  await expect(name).toHaveText('河山共影');
  await expect(icon).toHaveAttribute('src', /\/si\/battle(?: |%20)01\.webp$/);
  await page.keyboard.press('2');
  await expect(ghost).toHaveText('战技 1');
  await page.keyboard.press('Escape');
  await page.mouse.click(x + 350, y + 50);
  await expect(recommended).toHaveText('C2');
  await page.keyboard.press('2');
  await expect(ghost).toHaveText('战技 2');
  await page.mouse.click(x + 350, y + 50);
  await expect(recommended).toHaveText('C3');
  await expect(name).toHaveText('河山共影');
  await expect(duration).toHaveText(groupTime);
  await expect(icon).toHaveAttribute('src', /\/si\/battle(?: |%20)03\.webp$/);
  await page.keyboard.press('2');
  await expect(ghost).toHaveText('战技 3');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(recommended).toHaveText('C2');
  await page.keyboard.press('Control+z');
  await expect(recommended).toHaveCount(0);
  await expect(duration).toHaveText(groupTime);
  await expect(lane.locator('.timeline-action-block')).toHaveCount(0);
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
  const blocks = lane.locator('.timeline-action-block');
  await expect(blocks).toHaveCount(3);
  for (const [index, name] of ['河山共影', '起墨', '收笔'].entries()) {
    await expect(blocks.nth(index)).toHaveAccessibleName(`战技 ${index + 1} · ${name}`);
  }
  const labels = blocks.locator('.action-label');
  const fullLabels = ['战技 1', '战技 2', '战技 3'];
  await expect(labels).toHaveText(fullLabels);
  const block = await box(blocks.last());
  const label = await box(labels.last());
  expect(Math.abs(label.y + label.height / 2 - (block.y + block.height / 2))).toBeLessThan(1);

  const scale = page.getByRole('slider', { name: 'SCALE' });
  const zoom = (percent: number) =>
    scale.fill(String(Math.round(timelineZoomPercentToSliderPosition(percent))));
  await zoom(59);
  await expect(labels).toHaveText(['C1', 'C2', 'C3']);
  await zoom(60);
  await expect(labels).toHaveText(fullLabels);
});

test('收起技能库后仍能选轨和放置，换轨后重新选段，普攻仍然整组优先', async ({ page }) => {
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
