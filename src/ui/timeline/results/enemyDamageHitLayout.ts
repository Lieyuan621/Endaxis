import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import {
  indexBuffSegments,
  type BuffTimelineSegment,
  type PositionedBuffTimelineSegment,
} from '../../../core/projection/buffTimelineViz';
import type { EnemyEffectViz } from '../../../core/projection/enemyEffectViz';
import { groupEnemyBurstDamageHits } from './enemyBurstDamageGroups';
import { findBuffDamageSegment, groupEnemyBuffDamageHits } from './enemyBuffDamageHits';
import { layoutEnemyStatusRows, positionEnemyStatuses } from './enemyStatusRows';

/** 状态图标、伤害入口与点击详情使用同一次分行结果。 */
export function layoutEnemyEffects<
  T extends BuffTimelineSegment,
  E extends { startFrame: number; endFrame: number },
>(
  viz: EnemyEffectViz,
  buffs: readonly T[],
  attachmentIds: ReadonlySet<string>,
  entities: readonly E[] = [],
) {
  const rows = layoutEnemyStatusRows(buffs, viz.markers, attachmentIds, entities);
  const display = positionEnemyStatuses(buffs, rows);
  const damageHits = layoutEnemyDamageHits(viz, display.segments, {
    attachmentRow: rows.attachmentRow,
    standaloneRow: rows.rowCount,
  });
  return {
    ...display,
    entityLanes: rows.entityLanes,
    markerPositions: rows.markerPositions,
    rowCount: rows.rowCount,
    attachmentRow: rows.attachmentRow,
    damageHits,
  };
}

/** 同目标、同帧、同行的回执共用入口，保留各自的原始身份与顺序。 */
export function layoutEnemyDamageHits<T extends PositionedBuffTimelineSegment>(
  viz: Pick<EnemyEffectViz, 'damageHits' | 'damageBuffs' | 'damageDisplayOwners'>,
  buffs: readonly T[],
  rows: { attachmentRow: number; standaloneRow: number },
) {
  const entries = viz.damageHits ?? [];
  if (!entries.length) return [];
  const displayOwners = viz.damageDisplayOwners ?? {};
  const byInstance = indexBuffSegments(buffs);
  const candidates = [
    ...groupEnemyBurstDamageHits(entries).map(group => ({
      group,
      row: rows.attachmentRow,
      standalone: false,
    })),
    ...groupEnemyBuffDamageHits(entries, viz.damageBuffs ?? [], displayOwners).map(group => {
      const entry = group[0]!;
      const owner = displayOwners[entry.sequence];
      // 锚点是展示段的身份，不伪造回执中的 buffId / buffInstanceId 来寻找轨道。
      const containsOwner = (buff: BuffTimelineSegment): boolean =>
        owner !== undefined &&
        buff.targetId === owner.targetId &&
        buff.instanceId === owner.instanceId &&
        buff.buffId === owner.buffId &&
        buff.startFrame <= owner.startFrame &&
        buff.endFrame >= owner.endFrame;
      const displaySegment =
        owner === undefined
          ? findBuffDamageSegment(entry, byInstance.forDamage(entry))
          : byInstance
              .get(owner.targetId, owner.instanceId)
              .find(
                buff =>
                  containsOwner(buff) ||
                  ('windows' in buff &&
                    Array.isArray(buff.windows) &&
                    (buff.windows as readonly BuffTimelineSegment[]).some(containsOwner)),
              );
      const row = displaySegment?.lane;
      // 没有可见持续条的伤害仍有独立入口，不受 Buff 图标和头顶栏开关影响。
      return { group, row: row ?? rows.standaloneRow, standalone: row === undefined };
    }),
  ];
  // 上游已筛出敌人栏的回执。没有可见锚点的伤害也需要保留入口。
  const represented = new Set(
    candidates.flatMap(candidate => candidate.group.map(hit => hit.sequence)),
  );
  for (const entry of entries) {
    if (entry.event === 'DamageApplied' && !represented.has(entry.sequence)) {
      candidates.push({ group: [entry], row: rows.standaloneRow, standalone: true });
    }
  }
  const positions = new Map<
    string,
    { group: CombatReceiptEntry[]; row: number; standalone: boolean }
  >();
  for (const { group, row, standalone } of candidates) {
    const first = group[0]!;
    const key = JSON.stringify([first.targetId, first.frame, row]);
    const position = positions.get(key) ?? { group: [], row, standalone };
    position.group.push(...group);
    positions.set(key, position);
  }
  for (const position of positions.values()) {
    position.group.sort((a, b) => a.sequence - b.sequence);
  }
  return [...positions.values()];
}
