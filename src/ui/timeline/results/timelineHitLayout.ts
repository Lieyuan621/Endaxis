import type { EnemyEffectViz } from '../../../core/projection/enemyEffectViz';
import type {
  OperatorPassiveUiTimelineSegment,
  PositionedOperatorPassiveUiTimelineSegment,
} from '../../../core/projection/operatorPassiveUiTimelineViz';
import type { TimelineHitMarker } from './timelineHitProjection';
import type { TimelineHitEffectLabel, TimelineHitOccurrence } from './timelineHitEffects';

export interface EntityStatusHit {
  castId: string;
  hitId: string;
  frame: number;
  lane: number;
  stackIndex: number;
  hasOverride: boolean;
  title: string;
}

interface StatusRow {
  startFrame: number;
  endFrame: number;
  lane: number;
  hits: EntityStatusHit[];
  counts: Map<string, number>;
}

/** 仅直接由能力实体产生的命中可挂在实体状态条上。缩放和滚动只改变坐标，不重新判断归属。 */
export function layoutTimelineHits(
  occurrences: ReadonlyMap<string, readonly TimelineHitOccurrence[]>,
  compatibleCasts: ReadonlySet<string> | null,
  operatorSegments: ReadonlyMap<string, readonly PositionedOperatorPassiveUiTimelineSegment[]>,
  enemyLanes: ReadonlyMap<OperatorPassiveUiTimelineSegment, number>,
  enemy: Pick<EnemyEffectViz, 'damageHits' | 'damageDisplayOwners'>,
  title: (label: TimelineHitEffectLabel) => string,
) {
  const byCast = new Map<string, TimelineHitOccurrence[]>();
  const byOperator = new Map<string, EntityStatusHit[]>();
  const onEnemy: EntityStatusHit[] = [];
  const byInstance = new Map<number, StatusRow[]>();
  function index(
    segment: OperatorPassiveUiTimelineSegment,
    lane: number,
    hits: EntityStatusHit[],
    counts: Map<string, number>,
  ) {
    if (segment.kind !== 'abilityEntityCount') return;
    const row = { startFrame: segment.startFrame, endFrame: segment.endFrame, lane, hits, counts };
    for (const entity of segment.entities) {
      const rows = byInstance.get(entity.instanceId);
      if (rows) rows.push(row);
      else byInstance.set(entity.instanceId, [row]);
    }
  }
  for (const [id, segments] of operatorSegments) {
    const hits: EntityStatusHit[] = [];
    byOperator.set(id, hits);
    const counts = new Map<string, number>();
    for (const segment of segments) index(segment, segment.lane, hits, counts);
  }
  const counts = new Map<string, number>();
  for (const [segment, lane] of enemyLanes) index(segment, lane, onEnemy, counts);

  const displayedOnBuff = new Set<string>();
  for (const entry of enemy.damageHits ?? []) {
    if (entry.producedBy?.kind === 'abilityEntity' && enemy.damageDisplayOwners?.[entry.sequence])
      displayedOnBuff.add(JSON.stringify([entry.data?.castId, entry.data?.hitId, entry.frame]));
  }
  for (const [castId, hits] of occurrences) {
    if (!compatibleCasts?.has(castId)) continue;
    const visible: TimelineHitOccurrence[] = [];
    for (const hit of hits) {
      const { frame, entityInstanceId, hitId } = hit;
      const row =
        entityInstanceId === undefined
          ? undefined
          : byInstance
              .get(entityInstanceId)
              ?.find(s => s.startFrame <= frame && frame <= s.endFrame);
      if (!row) {
        if (!displayedOnBuff.size || !displayedOnBuff.has(JSON.stringify([castId, hitId, frame])))
          visible.push(hit);
        continue;
      }
      const key = `${row.lane}:${frame}`;
      const stackIndex = row.counts.get(key) ?? 0;
      row.counts.set(key, stackIndex + 1);
      row.hits.push({
        castId,
        hitId,
        frame,
        lane: row.lane,
        stackIndex,
        hasOverride: hit.hasOverride,
        title: title(hit.label),
      });
    }
    if (visible.length) byCast.set(castId, visible);
  }
  // 首次模拟前只预览无条件命中。已有回执时，即使某次释放一条命中也没有，也不能补回预览。
  function forCast(cast: { id: string; hitMarkers: readonly TimelineHitMarker[] }) {
    if (compatibleCasts === null)
      return {
        kind: 'preview',
        hits: cast.hitMarkers.filter(marker => !marker.conditional),
      } as const;
    // 重新编组后，旧释放的直接命中和附加伤害都不能挂到新位置。
    if (!compatibleCasts.has(cast.id)) return null;
    return { kind: 'published', hits: byCast.get(cast.id) ?? [] } as const;
  }
  return { forCast, byOperator, onEnemy };
}
