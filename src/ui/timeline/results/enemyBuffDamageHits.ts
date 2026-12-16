import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import {
  findBuffTimelineSegmentForDamage,
  type BuffTimelineSegment,
} from '../../../core/projection/buffTimelineViz';
import { isBuffDamageReceipt, type EnemyEffectViz } from '../../../core/projection/enemyEffectViz';

/** 只对已经分给敌人状态栏的伤害分组，图标元数据不参与归属判断。 */
export function groupEnemyBuffDamageHits({
  damageHits: entries = [],
  damageDisplayOwners: displayOwners = {},
}: Pick<EnemyEffectViz, 'damageHits' | 'damageDisplayOwners'>) {
  const groups = new Map<string, CombatReceiptEntry[]>();
  for (const entry of entries) {
    if (typeof entry.data?.spellBurstType === 'string') continue;
    const owner = displayOwners[entry.sequence];
    if (!owner && (!isBuffDamageReceipt(entry) || entry.targetId !== entry.data?.buffOwnerId))
      continue;
    const key = JSON.stringify([
      entry.targetId,
      entry.frame,
      owner?.buffId ?? entry.data?.buffId,
      owner?.instanceId ?? entry.data?.buffInstanceId,
    ]);
    const group = groups.get(key) ?? [];
    group.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** 仅使用执行实例的可见段；末帧伤害可归属结束段，叠层边界优先使用新段。 */
export function findBuffDamageSegment<T extends BuffTimelineSegment>(
  entry: CombatReceiptEntry,
  segments: readonly T[],
): T | undefined {
  return (
    findBuffTimelineSegmentForDamage(entry, segments) ??
    segments.find(
      segment =>
        'windows' in segment &&
        Array.isArray(segment.windows) &&
        findBuffTimelineSegmentForDamage(entry, segment.windows) !== undefined,
    )
  );
}
