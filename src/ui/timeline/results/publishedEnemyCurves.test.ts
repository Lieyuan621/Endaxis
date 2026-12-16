import { expect, it } from 'vitest';
import { CombatReceiptHistory } from '../../../core/combat/receipt/combatReceiptHistory';
import { createEmptyScenario } from '../../../core/project/createProject';
import { firstScenarioEnemy } from '../../../core/project/level';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { createScenarioSimulationService } from '../../../application/simulation/createScenarioSimulationService';
import { projectPublishedEnemies } from './publishedEnemyCurves';

it('重排草稿后仍按发布的敌人身份和初值读取曲线，新敌人不回退到首敌', async () => {
  const scenario = createEmptyScenario('curves', 'curves');
  const first = firstScenarioEnemy(scenario);
  const second = structuredClone(first);
  second.id = 'enemy:second';
  second.enemy.editable.hp = 200000;
  second.enemy.editable.stagger.maximum = 600;
  scenario.level = { kind: 'multiEnemies', enemies: [first, second] };
  const published = {
    scenario,
    run: await createScenarioSimulationService(gameDataRepository).simulate(scenario, 1),
  };
  const draft = structuredClone(scenario);
  if (draft.level.kind !== 'multiEnemies') throw new Error('expected multiple enemies');
  draft.level.enemies.reverse();
  draft.battle.prepFrames = 600;
  const enemies = projectPublishedEnemies(published);
  const curves = enemies.get(firstScenarioEnemy(draft).id)!.curves!;

  expect(curves.health.maxValue).toBe(200000);
  expect(curves.poise.maxValue).toBe(600);
  expect(curves.health.points[0]!.frame).toBe(-scenario.battle.prepFrames);
  expect(enemies.has('enemy:new')).toBe(false);
  expect(enemies.get(first.id)!.curves!.health.maxValue).toBe(first.enemy.editable.hp);
});

it('治疗、清零和其他目标的受击不改变状态摘要的末次命中帧', async () => {
  const scenario = createEmptyScenario('summary', 'summary');
  const { id } = firstScenarioEnemy(scenario);
  const run = await createScenarioSimulationService(gameDataRepository).simulate(scenario, 4);
  const hp = run.enemyVitalsById[id]!.initialHealth;
  const history = new CombatReceiptHistory();
  const summary = () =>
    projectPublishedEnemies({ scenario, run: { ...run, receiptHistory: history.snapshot() } }).get(
      id,
    )!.curves!;
  expect(summary().lastDamageFrame).toBeNull();
  history.append({
    frame: 1,
    time: 1 / 30,
    event: 'DamageApplied',
    sourceId: 'operator',
    targetId: id,
    data: { actualDamage: 10, remainingHealth: hp - 10 },
  });
  history.append({
    frame: 2,
    time: 2 / 30,
    event: 'HealingApplied',
    sourceId: id,
    targetId: id,
    data: { actualHealing: 5, currentHealth: hp - 5 },
  });
  history.append({
    frame: 3,
    time: 3 / 30,
    event: 'DamageApplied',
    sourceId: 'operator',
    targetId: 'enemy:other',
    data: { actualDamage: 10, remainingHealth: 90 },
  });
  expect(summary()).toMatchObject({ lastDamageFrame: 1, finalHealth: { current: hp - 5 } });
  history.append({
    frame: 4,
    time: 4 / 30,
    event: 'EnemyHealthCleared',
    sourceId: id,
    targetId: id,
    data: { previousHealth: hp - 5, currentHealth: 0 },
  });
  expect(summary()).toMatchObject({ lastDamageFrame: 1, finalHealth: { current: 0 } });
});
