import type { Page } from '@playwright/test';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import { createEmptyProject } from '../../src/core/project/createProject';
import { createTestTrack } from '../../src/core/project/fixtures/track';
import { minghe } from '../../src/data/operators/minghe.generated';
import { box, expect, openProject, perlicaProject, test } from './helpers';

test.use({ reducedMotion: 'no-preference' });

function recordBuffMotion(page: Page) {
  return page.evaluateHandle(() => {
    const names: string[] = [];
    document.addEventListener('animationstart', event => {
      if (event.animationName.startsWith('timeline-buff-')) names.push(event.animationName);
    });
    return names;
  });
}

test('撤销删除时淡入新增 Buff，拖动、微调和减少动态效果时即时更新', async ({ page }) => {
  await openProject(page, perlicaProject('battleSkill', 120));
  const buff = page.locator('.enemy-snapshot-buffs .enemy-snapshot-buff').first();
  const skill = page.locator('.timeline-action-block').first();
  await expect(buff).toBeVisible();
  const motions = await recordBuffMotion(page);
  const hud = page.locator('.enemy-hud-snapshot');
  const sample = await hud.getAttribute('aria-label');
  const { x, y } = await box(skill);
  await page.mouse.move(x + 20, y + 25);
  await page.mouse.down();
  await page.mouse.move(x + 70, y + 25, { steps: 4 });
  await page.mouse.up();
  // 等待最终战斗结果，避免只检查到技能块已经跟随指针移动。
  await expect.poll(() => hud.getAttribute('aria-label')).not.toBe(sample);
  await skill.click();
  await page.keyboard.press('d');
  await page.keyboard.press('d');
  await page.keyboard.press('Delete');
  await expect(buff).toHaveCount(0);
  expect(await motions.jsonValue()).toEqual([]);
  await page.keyboard.press('Control+z');
  await expect(buff).toBeVisible();
  await expect.poll(() => motions.jsonValue()).toContain('timeline-buff-enter');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await skill.click();
  await page.keyboard.press('Delete');
  await expect(buff).toHaveCount(0);
  await motions.evaluate(names => (names.length = 0));
  await page.keyboard.press('Control+z');
  await expect(buff).toBeVisible();
  await buff.click();
  await expect(page.locator('.timeline-buff-detail-dialog')).toBeVisible();
  expect(await motions.jsonValue()).toEqual([]);
});

test('亮色下移除连携后分别提示叠层和持续条终点变化', async ({ page }) => {
  await page.setViewportSize({ width: 2100, height: 900 });
  await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
  const project = createEmptyProject({ createdWith: 'browser-test' });
  const scenario = project.scenarios[0]!;
  scenario.tracks[0] = createTestTrack('track-1', minghe.slug, {
    operator: { potential: 5, talentStates: { 0: 2, 1: 2 } },
    initialState: { ultimateEnergy: 68 },
  });
  for (const [skillGroupKey, startFrame] of [
    ['battleSkill', 0],
    ['comboSkill', 420],
    ['ultimate', 630],
  ] as const) {
    project.scenarios[0] = placeSkillGroup({
      scenario: project.scenarios[0]!,
      operator: minghe,
      trackIndex: 0,
      skillGroupKey,
      startFrame,
      ids: { allocate: () => crypto.randomUUID() },
    }).scenario;
  }
  await openProject(page, project);
  const motions = await recordBuffMotion(page);
  await page.locator('.timeline-action-block[data-operation-type="comboSkill"]').click();
  await page.keyboard.press('Delete');
  await expect
    .poll(() => motions.jsonValue())
    .toEqual(expect.arrayContaining(['timeline-buff-layers', 'timeline-buff-end']));
});
