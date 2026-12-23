import { sampleCombatGauge } from '../../../core/projection/combatHudSnapshot';
import { projectEnemyHealthCurveFromReceipt } from '../../../core/projection/enemyHealthCurves';
import { levelEnemies } from '../../../core/project/level';
import { enemyTargetInputs } from '../../../core/project/scenarioMarkers';
import type { EnemyInstanceDocument } from '../../../core/project/schema';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { projectEnemyTimelines } from './enemyTimelines';
import { timelineReceiptGroups } from './timelineReceiptGroups';
import {
  projectPoiseCurve,
  readPoiseChanges,
  projectPoiseKnotSegments,
} from '../../../core/projection/poiseCurves';
import type { PublishedScenarioSimulation } from '../useScenarioSimulation';

/** 曲线的实例身份、初值和准备区间全部来自同一次发布，不受草稿排序影响。 */
export function projectPublishedEnemies(published: PublishedScenarioSimulation) {
  const { scenario, run } = published;
  const enemies = levelEnemies(scenario.level);
  const initialFrame = -scenario.battle.prepFrames;
  const timelines = projectEnemyTimelines(
    timelineReceiptGroups(run.receiptHistory).vitals,
    { order: enemies.map(e => e.id), switches: enemyTargetInputs(scenario) },
    initialFrame,
    run.frame,
  );
  return new Map(
    enemies.map(instance => {
      const { entries, ...timeline } = timelines.get(instance.id)!;
      return [
        instance.id,
        { ...timeline, curves: projectEnemyCurves(instance, run, entries, initialFrame) },
      ];
    }),
  );
}

function projectEnemyCurves(
  { id: enemyId, enemy }: EnemyInstanceDocument,
  run: PublishedScenarioSimulation['run'],
  entries: readonly CombatReceiptEntry[],
  initialFrame: number,
) {
  const vitals = run.enemyVitalsById[enemyId];
  if (!vitals) return null;
  const stagger = enemy.editable.stagger;
  const health = projectEnemyHealthCurveFromReceipt(
    { health: vitals.initialHealth, maxHealth: vitals.maxHealth },
    entries,
    initialFrame,
    enemyId,
  );
  const changes = readPoiseChanges(entries, enemyId);

  const { maximum, knotThresholds, knotBreakDurationFrames } = stagger;
  return {
    health,
    // 血量保留治疗与清零的结果，状态摘要只在该敌人实际受击时取样。
    finalHealth: sampleCombatGauge(health.points, health.maxValue, run.frame),
    lastDamageFrame: entries.findLast(entry => entry.event === 'DamageApplied')?.frame ?? null,
    poise: projectPoiseCurve(
      { poise: vitals.initialPoise, maxPoise: vitals.maxPoise },
      changes,
      initialFrame,
    ),
    thresholds: knotThresholds,

    knots: projectPoiseKnotSegments(
      changes,
      maximum,
      knotThresholds,
      knotBreakDurationFrames,
      run.frame,
    ),
  };
}
