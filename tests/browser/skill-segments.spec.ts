import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import { setTrackOperator } from '../../src/application/editor/trackCommands';
import { arcane } from '../../src/data/operators/arcane.generated';
import { box, expect, openProject, perlicaProject, test } from './helpers';

test('打开已有方案按全队最后一次操作推荐诀的终结技，其他轨道放技后可过期', async ({ page }) => {
  const project = perlicaProject();
  const scenario = setTrackOperator(project.scenarios[0]!, 1, {
    id: 'track-2',
    operator: createDefaultOperatorInstance(arcane),
  });
  project.scenarios[0] = placeSkillGroup({
    scenario,
    trackIndex: 1,
    operator: arcane,
    skillGroupKey: 'ultimate',
    skillKey: 'chr_0032_lizhiyan_ultimate_skill',
    startFrame: 60,
    ids: { allocate: () => 'arcane-ultimate' },
  }).scenario;
  await page.setViewportSize({ width: 2100, height: 900 });
  await openProject(page, project);
  await page.keyboard.press('F2');
  const card = page.locator('.skill-item').filter({ hasText: 'U2' });
  const name = card.locator('.skill-secondary');
  const recommended = card.locator('.attack-segment-chip.is-recommended');
  const duration = card.locator('.skill-time');
  const ghost = page.locator('#custom-drag-ghost');
  await expect(recommended).toHaveText('U2');
  await expect(name).toHaveText('破晦');
  await expect(card.locator('.weapon-icon-inner')).toHaveAttribute(
    'src',
    /\/arcane\/ultimate(?: |%20)03\.webp$/,
  );
  const groupTime = await duration.innerText();
  await page.keyboard.press('4');
  await expect(ghost).toHaveText('终结技 2');
  await expect(recommended).toHaveCount(0);
  await expect(name).toHaveText('破晦诀明');
  await expect(duration).not.toHaveText(groupTime);
  await page.keyboard.press('Escape');
  await expect(recommended).toHaveText('U2');

  const { x, y } = await box(page.locator('.track-lane').first());
  await page.keyboard.press('F1');
  await page.mouse.move(x + 1300, y + 50);
  await page.keyboard.press('2');
  await page.mouse.click(x + 1300, y + 50);
  await expect(page.locator('.timeline-action-block')).toHaveCount(2);
  await page.keyboard.press('F2');
  await expect(name).toHaveText('破晦');
  await expect(recommended).toHaveCount(0);
  await expect(duration).toHaveText(groupTime);
  await page.keyboard.press('4');
  await expect(ghost).toHaveText('终结技 1');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(recommended).toHaveText('U2');
  await expect(name).toHaveText('破晦');
});

test('诀的形态决定首段图标，点击和快捷键选中二段后沿用二段的名称、图标和时长', async ({ page }) => {
  const project = perlicaProject();
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, 0, {
    id: 'track-1',
    operator: createDefaultOperatorInstance(arcane),
    weapon: {
      weaponSlug: 'wpn_funnel_0006',
      level: 90,
      tuned: true,
      potential: 0,
      traitLevels: [9, 9, 4],
    },
  });
  await page.setViewportSize({ width: 1120, height: 780 });
  await openProject(page, project);
  await page.keyboard.press('F1');
  const card = page.locator('.skill-item').filter({ hasText: 'U2' });
  const chips = card.locator('.attack-segment-chip');
  const icon = card.locator('.weapon-icon-inner');
  const first = /\/arcane\/ultimate(?: |%20)02\.webp$/;
  const second = /\/arcane\/ultimate(?: |%20)03\.webp$/;
  await expect(chips.first().locator('img')).toHaveAttribute('src', first);
  await expect(chips.last().locator('img')).toHaveAttribute('src', second);
  const duration = await card.locator('.skill-time').innerText();
  await chips.last().click();
  await expect(page.locator('.library-skill-inspector h3')).toHaveText('破晦诀明');
  await expect(icon).toHaveAttribute('src', second);
  await expect(card.locator('.skill-time')).not.toHaveText(duration);
  await card.locator('.skill-card').click();
  await expect(card.locator('.skill-secondary')).toHaveText('破晦');
  await expect(icon).toHaveAttribute('src', first);
  await expect(card.locator('.skill-time')).toHaveText(duration);
  const lane = await box(page.locator('.track-lane').first());
  await page.mouse.move(lane.x + 112, lane.y + 48);
  await page.keyboard.press('4');
  await expect(card.locator('.skill-secondary')).toHaveText('破晦阵');
  await page.keyboard.press('4');
  await expect(card.locator('.skill-secondary')).toHaveText('破晦诀明');
  await expect(icon).toHaveAttribute('src', second);
  await page.mouse.click(lane.x + 112, lane.y + 48);
  const placed = page.locator('.timeline-action-block');
  await expect(placed).toHaveCount(1);
  await expect(placed).toHaveAccessibleName('终结技 2 · 破晦诀明');
  await expect(placed.locator('.action-label')).toHaveText('终结技 2');
  await placed.click();
  await expect(page.locator('.properties-panel h3')).toContainText('破晦诀明');
  await page.keyboard.press('Control+z');
  await expect(placed).toHaveCount(0);
});
