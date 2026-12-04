import type { CombatReceiptEntry } from '@/core/combat/receipt/combatReceipt';
import { levelEnemies } from '@/core/project/level';
import { enemyTargetInputs } from '@/core/project/scenarioMarkers';
import type { ScenarioDocument } from '@/core/project/schema';
import {
  mergeOverlappingBuffTimelineSegments,
  projectBuffTimelineViz,
} from '@/core/projection/buffTimelineViz';
import { projectResourceChangePoints } from '@/core/projection/resourceChangePoints';
import { projectEnemyMainTargetSegments } from '../results/enemyMainTargetSegments';
import { isEnemyTimelineBuffVisible } from '../results/enemyStatusRows';
import {
  isPhysicalStatusRowBuff,
  projectPhysicalStatusDisplay,
} from '../results/physicalStatusDisplay';

/** 分开保留成功支付和资源不足回执，避免从资源曲线净变化推断技能费用。 */
export function projectHudSpCosts(entries: readonly CombatReceiptEntry[]): Map<string, number> {
  const changes = new Map(
    projectResourceChangePoints(entries).map(point => [point.sequence, point]),
  );
  const paid = new Map<string, number>();
  const unpaid = new Map<string, number>();
  entries.forEach((entry, index) => {
    const castId = entry.data?.castId;
    if (typeof castId !== 'string') return;
    if (entry.event === 'SkillCostUnavailableAtStart' || entry.event === 'SkillCostRejected') {
      const value = entry.data?.spNeed;
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0)
        unpaid.set(castId, value);
    }
    if (entry.event !== 'SkillCostApplied') return;
    let amount = paid.get(castId) ?? 0;
    for (let previousIndex = index - 1; previousIndex >= 0; previousIndex--) {
      const previous = entries[previousIndex]!;
      const change = changes.get(previous.sequence);
      if (
        !change ||
        previous.frame !== entry.frame ||
        previous.sourceId !== entry.sourceId ||
        previous.data?.castId !== castId ||
        previous.data?.skillId !== entry.data?.skillId
      )
        break;
      if (change.resource === 'sp') amount += Math.max(0, -change.requestedValue);
    }
    paid.set(castId, amount);
  });
  return new Map([...unpaid, ...paid]);
}

/** 敌方栏跟随主目标，切换时结束旧目标的展示段。 */
export function projectHudEnemyBuffPhases(
  scenario: ScenarioDocument,
  entries: readonly CombatReceiptEntry[],
  startFrame: number,
  endFrame: number,
) {
  const enemies = levelEnemies(scenario.level);
  const order = enemies.map(enemy => enemy.id);
  const enemyIds = new Set(order);
  const regular = projectBuffTimelineViz(entries, endFrame).filter(
    buff =>
      enemyIds.has(buff.targetId) &&
      !isPhysicalStatusRowBuff(buff) &&
      isEnemyTimelineBuffVisible(buff),
  );
  const physical = enemies.flatMap(({ id, enemy }) =>
    projectPhysicalStatusDisplay(entries, endFrame, {
      enemySuperArmor: enemy.editable.superArmor,
    }).filter(buff => buff.targetId === id),
  );
  const buffs = [...mergeOverlappingBuffTimelineSegments(regular), ...physical];
  const windows =
    enemies.length === 1
      ? [{ start: startFrame, end: endFrame + 1, targetId: order[0] }]
      : projectEnemyMainTargetSegments(
          entries,
          { order, switches: enemyTargetInputs(scenario) },
          startFrame,
          endFrame + 1,
        );
  const windowsByTarget = new Map<string, typeof windows>();
  for (const window of windows) {
    if (window.targetId === undefined) continue;
    const targetWindows = windowsByTarget.get(window.targetId) ?? [];
    targetWindows.push(window);
    windowsByTarget.set(window.targetId, targetWindows);
  }
  return buffs
    .flatMap(buff =>
      (windowsByTarget.get(buff.targetId) ?? []).flatMap(window => {
        const start = Math.max(startFrame, buff.startFrame, window.start);
        const end = Math.min(endFrame, buff.endFrame, window.end);
        return end > start
          ? [{ buff, start, end, endReason: end === window.end ? 'targetChanged' : buff.endReason }]
          : [];
      }),
    )
    .sort(
      (left, right) =>
        left.start - right.start ||
        (left.buff.startSequence ?? -1) - (right.buff.startSequence ?? -1),
    );
}
