import {
  groupPlacedSkillSequence,
  placeSkillGroup,
} from '../../src/application/editor/skillGroupPlacement';
import { levelEnemies } from '../../src/core/project/level';
import { perlica } from '../../src/data/operators/perlica.generated';
import { box, expect, openProject, perlicaProject, test } from './helpers';

test('长轴拖动战技时附着跟随，取消还原，移出模拟范围后撤销恢复伤害和附着', async ({ page }) => {
  const project = perlicaProject('battleSkill', 5100);
  let scenario = project.scenarios[0]!;
  scenario.battle.durationFrames = 5400;
  scenario.battle.simulationRange = { endFrame: 5160 };
  levelEnemies(scenario.level)[0]!.enemy.editable.hp = 99_999_999;
  for (let startFrame = 0; startFrame < 4800; startFrame += 150) {
    const placed = placeSkillGroup({
      scenario,
      operator: perlica,
      trackIndex: 0,
      skillGroupKey: 'basicAttack',
      startFrame,
      ids: { allocate: () => crypto.randomUUID() },
    });
    scenario = groupPlacedSkillSequence(placed.scenario, placed.skillCastIds);
  }
  project.scenarios[0] = scenario;
  await openProject(page, project);
  await page.locator('.timeline-scroll').evaluate(el => el.scrollTo(el.scrollWidth, 0));
  const skill = page.locator('.timeline-action-block[data-operation-type="battleSkill"]');
  const attachment = page
    .locator('.timeline-buff-bands.is-monitor')
    .getByRole('button', { name: /电磁附着/ });
  const gauge = page.locator('.enemy-hud-snapshot .gauge__value');
  const { x, y } = await box(skill);
  const initialX = (await box(attachment)).x;
  const health = await gauge.innerText();

  async function dragBy(delta: number) {
    await page.mouse.move(x + 15, y + 25);
    await page.mouse.down();
    await page.mouse.move(x + 15 + delta, y + 25, { steps: 5 });
  }
  async function expectRestored() {
    await expect.poll(async () => (await box(skill)).x).toBeCloseTo(x, 0);
    await expect.poll(async () => (await box(attachment)).x).toBeCloseTo(initialX, 0);
    await expect(gauge).toHaveText(health);
  }

  await dragBy(-100);
  await expect.poll(async () => (await box(attachment)).x).toBeCloseTo(initialX - 100, 0);
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expectRestored();

  // 不等中间落点的模拟完成就松手，最后一次战技应在模拟终止线外。
  await dragBy(150);
  await page.mouse.up();
  await expect(attachment).toHaveCount(0);
  await expect(gauge).not.toHaveText(health);
  await page.keyboard.press('Control+z');
  await expectRestored();
});
