import { devices } from '@playwright/test';
import type { OperatorDefinition } from '../../packages/game-data-contract/src/operators';
import { createDefaultOperatorInstance } from '../../src/application/editor/loadoutBuildFactory';
import { placeSkillGroup } from '../../src/application/editor/skillGroupPlacement';
import { setTrackOperator } from '../../src/application/editor/trackCommands';
import { createEmptyProject } from '../../src/core/project/createProject';
import { createTestTrack } from '../../src/core/project/fixtures/track';
import { camille } from '../../src/data/operators/camille.generated';
import { laevatain } from '../../src/data/operators/laevatain.generated';
import { liino } from '../../src/data/operators/liino.generated';
import { tangtang } from '../../src/data/operators/tangtang.generated';
import { typhoeus } from '../../src/data/operators/typhoeus.generated';
import { yvonne } from '../../src/data/operators/yvonne.generated';
import { activeSkillEdge, box, expect, openProject, perlicaProject, test } from './helpers';

function typhoeusProject() {
  const project = perlicaProject();
  const scenario = setTrackOperator(project.scenarios[0]!, 1, {
    id: 'track-2',
    operator: createDefaultOperatorInstance(typhoeus),
  });
  project.scenarios[0] = placeSkillGroup({
    scenario,
    trackIndex: 1,
    operator: typhoeus,
    skillGroupKey: 'battleSkill',
    startFrame: 90,
    ids: { allocate: () => 'typhoeus-battle' },
  }).scenario;
  return project;
}

test('莱万汀只在图标不同的战技形态按钮显示图标，切换时保留主卡亮带', async ({ page }) => {
  const project = perlicaProject();
  project.scenarios[0] = setTrackOperator(project.scenarios[0]!, 1, {
    id: 'track-2',
    operator: createDefaultOperatorInstance(laevatain),
  });
  await openProject(page, project);
  await page.keyboard.press('F2');
  const battle = page.locator('.skill-item').filter({ hasText: '战技' });
  const icons = battle.locator('.skill-variant-button img');
  await expect(page.locator('.skill-variant-button img')).toHaveCount(2);
  await expect(icons.first()).toHaveAttribute('src', /\/laevatain\/battle(?: |%20)01\.webp$/);
  const enhanced = /\/laevatain\/battle(?: |%20)02\.webp$/;
  await expect(icons.last()).toHaveAttribute('src', enhanced);
  await battle.getByRole('button', { name: '强化', exact: true }).click();
  await expect(page.locator('.library-skill-inspector .segment-list strong')).toHaveText('焚灭');
  await expect(battle.locator('.weapon-icon-inner')).toHaveAttribute('src', enhanced);
  expect(await activeSkillEdge(battle)).toBe(0);
  expect(
    await battle
      .locator('.skill-variant-button')
      .evaluateAll(buttons => buttons.map(button => getComputedStyle(button, '::before').opacity)),
  ).toEqual(['0.25', '1']);
});

test('提弗洛斯战技后推荐浮空普攻和浮空连携，快捷键在推荐组内轮换，仍可手选普通段', async ({
  page,
}) => {
  await openProject(page, typhoeusProject());
  await page.keyboard.press('F2');
  const attack = page.locator('.skill-item').filter({ hasText: 'A1' });
  const recommended = page.locator('.skill-variant-button.is-recommended');
  await expect(recommended).toHaveText(['浮空', '浮空']);
  await expect(page.locator('.skill-variant-button img')).toHaveCount(0);
  expect(await activeSkillEdge(attack)).toBe(0);
  await expect(attack.locator('.is-recommended')).toHaveAttribute('aria-pressed', 'false');
  const ghost = page.locator('#custom-drag-ghost');
  const lane = await box(page.locator('.track-lane').nth(1));
  await page.mouse.move(lane.x + 280, lane.y + 50);
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('浮空普攻');
  await expect(attack.locator('.skill-card')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('1');
  await expect(attack.locator('.attack-segment-chip.is-selected')).toHaveText('重击');
  await expect(ghost).toContainText('重击');
  await page.keyboard.press('3');
  await expect(ghost).toHaveText('浮空连携');
  await page.keyboard.press('Escape');
  await expect(recommended).toHaveText(['浮空', '浮空']);

  const normal = attack.getByRole('button', { name: '普通', exact: true });
  await normal.click();
  await expect(attack.locator('.skill-primary')).toHaveText('普攻');
  await attack.locator('.attack-segment-chip').first().click();
  await expect(normal).toHaveAttribute('aria-pressed', 'true');
  await expect(attack.locator('.attack-segment-chip.is-selected')).toHaveText('A1');
  expect(await activeSkillEdge(attack)).toBe(1);
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('普攻');
  await page.keyboard.press('Escape');
  await expect(recommended).toHaveText(['浮空', '浮空']);

  const ruler = await box(page.locator('.ruler-viewport'));
  await page.mouse.click(ruler.x + 60, ruler.y + ruler.height - 6);
  await page.mouse.move(lane.x + 230, lane.y + 50);
  await expect(recommended).toHaveText(['普通', '普通']);
  await page.keyboard.press('3');
  await expect(ghost).toHaveText('连携');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(recommended).toHaveText(['浮空', '浮空']);
});

test('拖动战技时保留原推荐，落点和撤销按定位时间重新取样', async ({ page }) => {
  await openProject(page, typhoeusProject());
  await page.keyboard.press('F2');
  const skill = page.locator('.track-lane').nth(1).locator('.timeline-action-block');
  const recommended = page.locator('.skill-variant-button.is-recommended');
  const { x, y } = await box(skill);
  const ruler = await box(page.locator('.ruler-viewport'));
  await page.mouse.click(x + 35, ruler.y + ruler.height - 6);
  await expect(recommended).toHaveText(['浮空', '浮空']);
  await page.mouse.move(x + 15, y + 25);
  await page.mouse.down();
  await page.mouse.move(x + 165, y + 25, { steps: 6 });
  await expect.poll(async () => (await box(skill)).x).toBeGreaterThan(x + 100);
  await expect(recommended).toHaveText(['浮空', '浮空']);
  await page.mouse.up();
  await expect(recommended).toHaveText(['普通', '普通']);
  await page.keyboard.press('Control+z');
  await expect(recommended).toHaveText(['浮空', '浮空']);
});

function yvonneHeavyAttackProject() {
  const project = createEmptyProject({ createdWith: 'browser-test' });
  let scenario = project.scenarios[0]!;
  scenario.battle.durationFrames = 900;
  // 汤汤先挂寒冷，伊冯战技冻结敌人，触发「科技连击」。
  for (const [trackIndex, operator, startFrame] of [
    [0, tangtang, 0],
    [1, yvonne, 80],
  ] as const) {
    scenario = setTrackOperator(scenario, trackIndex, {
      id: operator.slug,
      operator: createDefaultOperatorInstance(operator),
    });
    scenario = placeSkillGroup({
      scenario,
      trackIndex,
      operator,
      skillGroupKey: 'battleSkill',
      startFrame,
      ids: { allocate: () => `${operator.slug}-battle` },
    }).scenario;
  }
  project.scenarios[0] = scenario;
  return project;
}

test('伊冯科技连击优先选重击，轮换保留整组，放置消耗后撤销恢复推荐', async ({ page }) => {
  await openProject(page, yvonneHeavyAttackProject());
  await page.keyboard.press('F2');
  const card = page.locator('.skill-item').filter({ hasText: 'A1' });
  const recommended = card.locator('.attack-segment-chip.is-recommended');
  const ghost = page.locator('#custom-drag-ghost');
  const lane = page.locator('.track-lane').nth(1);
  const { x, y } = await box(lane);
  await expect(recommended).toHaveText('重击');
  await expect(card.locator('.skill-variant-button.is-recommended')).toHaveText('普通');
  await expect(card.locator('.skill-primary')).toHaveText('普攻');
  await page.mouse.move(x + 260, y + 50);
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('重击');
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('普攻');
  await expect(card.locator('.skill-card')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('重击');
  await page.mouse.click(x + 260, y + 50);
  await expect(lane.locator('.timeline-action-block .action-label')).toHaveText(['战技', '重击']);
  await expect(recommended).toHaveCount(0);
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('普攻');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+z');
  await expect(recommended).toHaveText('重击');
});

function variantProject(operator: OperatorDefinition, skillGroupKey: string, ultimateEnergy = 0) {
  const project = createEmptyProject({ createdWith: 'browser-test' });
  const scenario = project.scenarios[0]!;
  scenario.battle.durationFrames = 960;
  scenario.tracks[1] = createTestTrack('track-2', operator.slug, {
    initialState: { ultimateEnergy },
  });
  project.scenarios[0] = placeSkillGroup({
    scenario,
    trackIndex: 1,
    operator,
    skillGroupKey,
    startFrame: 0,
    ids: { allocate: () => `${operator.slug}-${skillGroupKey}` },
  }).scenario;
  return project;
}

test('卡缪终结技后推荐追猎，快捷键预览显示招式名，落轴仍显示战技*', async ({ page }) => {
  await openProject(page, variantProject(camille, 'ultimate', 130));
  await page.keyboard.press('F2');
  const card = page.locator('.skill-item').filter({ hasText: '追猎' });
  await expect(card.locator('.skill-variant-button.is-recommended')).toHaveText('追猎');
  await expect(card.locator('.skill-secondary')).toHaveText('追猎');
  await expect(card.locator('.skill-primary')).toHaveText('战技');
  await card.getByRole('button', { name: '普通', exact: true }).click();
  await expect(card.locator('.skill-secondary')).toHaveText('驱火焚影');
  await card.getByRole('button', { name: '追猎', exact: true }).click();
  await expect(page.locator('.library-skill-inspector .segment-list strong')).toHaveText('追猎');
  await page.keyboard.press('Escape');

  const lane = page.locator('.track-lane').nth(1);
  const { x, y } = await box(lane);
  await page.mouse.move(x + 300, y + 50);
  await page.keyboard.press('2');
  await expect(page.locator('#custom-drag-ghost')).toHaveText('追猎');
  await page.mouse.click(x + 300, y + 50);
  await expect(lane.locator('.timeline-action-block .action-label')).toHaveText([
    '终结技',
    '战技*',
  ]);
  const pursuit = lane.getByRole('button', { name: '战技* · 追猎', exact: true });
  await pursuit.locator('.hit-marker:not([title=""])').first().click();
  const context = page.locator('.hit-damage-detail-dialog .hit-context');
  await expect(context.getByText('卡缪 · 追猎', { exact: true })).toBeVisible();
  await expect(context.getByText('连携技', { exact: true })).toBeVisible();
});

test('伊冯终结技收尾只在重击窗口推荐强化重击，窗口结束后还原普通普攻', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
  await openProject(page, variantProject(yvonne, 'ultimate', 220));
  await page.keyboard.press('F2');
  const attack = page.locator('.skill-item').filter({ hasText: 'A1' });
  const recommended = attack.locator('.attack-segment-chip.is-recommended');
  const ghost = page.locator('#custom-drag-ghost');
  await expect(attack.locator('.skill-primary')).toHaveText('强化普攻');
  await expect(recommended).toHaveCount(0);
  const ruler = await box(page.locator('.ruler-viewport'));
  const seek = (seconds: number) =>
    page.mouse.click(ruler.x + seconds * 50, ruler.y + ruler.height - 6);
  await seek(10);
  await expect(recommended).toHaveText('重击');
  await page.keyboard.press('1');
  await expect(ghost).toHaveText('重击*');
  await page.keyboard.press('Escape');
  await seek(13);
  await expect(attack.locator('.skill-primary')).toHaveText('普攻');
  await expect(recommended).toHaveCount(0);
});

test.describe('窄屏变种技能库', () => {
  test.use({
    userAgent: devices['iPad Pro 11 landscape'].userAgent,
    viewport: { width: 320, height: 680 },
    hasTouch: true,
    isMobile: true,
  });

  test('梨诺战技后推荐姿态中止，点放提示与时间轴保留招式名', async ({ page }) => {
    await openProject(page, variantProject(liino, 'battleSkill'));
    await page.locator('.mobile-editbar__library').tap();
    const card = page.locator('.skill-library-item').filter({ hasText: '姿态中止' });
    await expect(card.locator('.skill-variant-button.is-recommended')).toHaveText('姿态中止');
    await expect(card.locator('.skill-library-meta')).toHaveText(/^战技 ·/);
    await expect(card.locator('.skill-library-main strong')).toHaveText('姿态中止');
    await card.locator('.skill-library-main').tap();
    await expect(page.locator('.mobile-placement-banner strong')).toHaveText('姿态中止');
    const lane = page.locator('.mobile-track-col').nth(1);
    await lane.tap({ position: { x: 30, y: 260 } });
    await expect(lane.locator('.mobile-action-text')).toHaveText(['战技', '姿态中止']);
  });

  test('伊冯的重击提示不替代主卡，可直接点放该段', async ({ page }) => {
    await openProject(page, yvonneHeavyAttackProject());
    await page.locator('.mobile-editbar__library').tap();
    const card = page.locator('.skill-library-item').filter({ hasText: 'A1' });
    const heavy = card.locator('.skill-segment-button.is-recommended');
    await expect(heavy).toHaveText('重击');
    await expect(card.locator('.skill-library-meta')).toContainText('普攻');
    await heavy.tap();
    await expect(page.locator('.mobile-placement-banner strong')).toHaveText('重击');
    const lane = page.locator('.mobile-track-col').nth(1);
    await lane.tap({ position: { x: 30, y: 260 } });
    await expect(lane.getByRole('button', { name: '重击', exact: true })).toHaveCount(1);
  });

  // 在战技前放普通段，在战技后放浮空段。
  for (const [variant, label, y] of [
    ['普通', 'A1', 60],
    ['浮空', 'A1*', 250],
  ] as const) {
    test(`亮色下切换到${variant}后保持抽屉打开，点放首段得到${label}`, async ({ page }) => {
      await page.addInitScript(() => localStorage.setItem('endaxis:appearance:v1', 'light'));
      await openProject(page, typhoeusProject());
      await page.locator('.mobile-editbar__library').tap();
      const card = page.locator('.skill-library-item').filter({ hasText: 'A1' });
      await expect(card.locator('.skill-variant-button.is-recommended')).toHaveText('浮空');
      await card.getByRole('button', { name: '普通', exact: true }).tap();
      if (variant === '浮空') await card.getByRole('button', { name: '浮空', exact: true }).tap();
      await expect(card.locator('.skill-variant-button[aria-pressed="true"]')).toHaveText(variant);
      await expect(card.locator('.skill-library-main')).toHaveAttribute('aria-pressed', 'false');
      expect(await activeSkillEdge(card)).toBe(0);
      await expect(page.locator('.mobile-placement-banner')).toHaveCount(0);
      await card.locator('.skill-segment-button').first().tap();
      await expect(page.locator('.mobile-placement-banner strong')).toHaveText(label);
      const lane = page.locator('.mobile-track-col').nth(1);
      await lane.tap({ position: { x: 30, y } });
      await expect(lane.locator('.mobile-action-block')).toHaveCount(2);
      await expect(lane.getByRole('button', { name: label, exact: true })).toHaveCount(1);
    });
  }
});
