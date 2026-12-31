import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { isEnemyInstanceId } from '../../../core/game-data/logicalAbilityEntity';
import {
  layoutBuffTimelineSegments,
  mergeOverlappingBuffTimelineSegments,
  type BuffTimelineSegment,
  type DisplayBuffTimelineSegment,
  type PositionedDisplayBuffTimelineSegment,
} from '../../../core/projection/buffTimelineViz';
import type { EnemyEffectViz } from '../../../core/projection/enemyEffectViz';
import {
  layoutOperatorPassiveUiTimelineSegments,
  type OperatorPassiveUiTimelineSegment,
  type PositionedOperatorPassiveUiTimelineSegment,
} from '../../../core/projection/operatorPassiveUiTimelineViz';
import { layoutEnemyDamageHits, layoutEnemyEffects } from './enemyDamageHitLayout';
import { layoutEnemyOverviewStatuses } from './enemyStatusRows';
import { isRegularEnemyTimelineBuff } from '../../../core/projection/enemyStatusVisibility';

export function laneCount(segments: readonly { readonly lane: number }[]): number {
  return segments.reduce((count, segment) => Math.max(count, segment.lane + 1), 0);
}

function append<T>(groups: Map<string, T[]>, id: string, value: T) {
  const items = groups.get(id);
  if (items) items.push(value);
  else groups.set(id, [value]);
}

/** 干员上下分行，特殊状态接在上栏之后。敌人由详情或总览按状态分区排版。 */
export function layoutTimelineStatuses(
  buffs: readonly BuffTimelineSegment[],
  physical: readonly DisplayBuffTimelineSegment[],
  passives: readonly OperatorPassiveUiTimelineSegment[],
) {
  const byTarget = new Map<string, BuffTimelineSegment[]>();
  for (const segment of buffs) {
    if (isEnemyInstanceId(segment.targetId) && !isRegularEnemyTimelineBuff(segment)) continue;
    append(byTarget, segment.targetId, segment);
  }
  const enemies = new Map<string, DisplayBuffTimelineSegment[]>();
  const upper = new Map<string, readonly PositionedDisplayBuffTimelineSegment[]>();
  const lower = new Map<string, readonly PositionedDisplayBuffTimelineSegment[]>();
  for (const [id, segments] of byTarget) {
    const displayed = mergeOverlappingBuffTimelineSegments(segments);
    if (isEnemyInstanceId(id)) enemies.set(id, [...displayed]);
    else {
      upper.set(id, layoutBuffTimelineSegments(displayed.filter(s => s.placement === 'upper')));
      lower.set(id, layoutBuffTimelineSegments(displayed.filter(s => s.placement === 'lower')));
    }
  }
  for (const segment of physical) append(enemies, segment.targetId, segment);

  const byOperator = new Map<string, OperatorPassiveUiTimelineSegment[]>();
  const enemyEntities: OperatorPassiveUiTimelineSegment[] = [];
  for (const segment of passives) {
    if (segment.kind === 'abilityEntityCount' && segment.placement === 'enemy')
      enemyEntities.push(segment);
    else append(byOperator, segment.operatorId, segment);
  }
  const operatorPassives = new Map<string, readonly PositionedOperatorPassiveUiTimelineSegment[]>();
  for (const [id, segments] of byOperator) {
    operatorPassives.set(
      id,
      layoutOperatorPassiveUiTimelineSegments(segments, laneCount(upper.get(id) ?? [])),
    );
  }
  function forOperator(id: string | null) {
    return {
      upper: id === null ? [] : (upper.get(id) ?? []),
      lower: id === null ? [] : (lower.get(id) ?? []),
      passives: id === null ? [] : (operatorPassives.get(id) ?? []),
    };
  }
  return { enemies, enemyEntities, operatorPassives, forOperator };
}

type TimelineStatuses = ReturnType<typeof layoutTimelineStatuses>;

export function layoutEnemyDetail(
  viz: EnemyEffectViz,
  id: string,
  statuses: TimelineStatuses,
  attachments: ReadonlySet<string>,
) {
  return layoutEnemyEffects(
    viz,
    statuses.enemies.get(id) ?? [],
    attachments,
    statuses.enemyEntities,
  );
}

/** 总览隐藏实体轨道，因此该实体的直接命中需要回到对应敌人的状态栏。 */
export function layoutEnemyOverview(
  effects: ReadonlyMap<string | undefined, EnemyEffectViz>,
  statuses: TimelineStatuses,
  skillDamages: readonly CombatReceiptEntry[],
  attachments: ReadonlySet<string>,
  enemyEntities: readonly OperatorPassiveUiTimelineSegment[] = statuses.enemyEntities,
) {
  const entityIds = new Set(
    enemyEntities.flatMap(segment =>
      segment.kind === 'abilityEntityCount'
        ? segment.entities.map(entity => entity.instanceId)
        : [],
    ),
  );
  const extra = new Map<string, CombatReceiptEntry[]>();
  if (entityIds.size) {
    for (const entry of skillDamages) {
      if (
        entry.targetId !== undefined &&
        entry.producedBy?.kind === 'abilityEntity' &&
        entityIds.has(entry.producedBy.instanceId)
      )
        append(extra, entry.targetId, entry);
    }
  }
  function layout(id: string, viz: EnemyEffectViz) {
    const status = layoutEnemyOverviewStatuses(
      statuses.enemies.get(id) ?? [],
      attachments,
      viz.markers,
    );
    const hits = extra.get(id);
    if (hits) {
      const bySequence = new Map(viz.damageHits?.map(entry => [entry.sequence, entry]));
      for (const entry of hits) bySequence.set(entry.sequence, entry);
      viz = { ...viz, damageHits: [...bySequence.values()] };
    }
    const damageHits = layoutEnemyDamageHits(viz, status.segments, {
      attachmentRow: status.attachmentRow,
      standaloneRow: -1,
    });
    return {
      ...status,
      markers: viz.markers,
      attachmentConversions: viz.attachmentConversions,
      damageHits,
    };
  }
  const rows = new Map<string, ReturnType<typeof layout>>();
  for (const [id, viz] of effects) if (id !== undefined) rows.set(id, layout(id, viz));
  return rows;
}
