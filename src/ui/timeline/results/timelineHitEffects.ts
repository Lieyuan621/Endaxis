/**
 * 把模拟日志里的伤害、附着，对应到具体技能块的命中点上。
 *
 * 伤害按技能块、步骤键和执行帧对应；子技能未继承施放信息时沿对象产生链归属。
 * 附着按技能块和执行帧对应。本模块只做对应，不计算伤害。
 */
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import {
  hasHitOverride,
  type HitDamageReceipt,
  projectHitDamageReceipts,
  projectHitInflictionReceipts,
} from '../../../core/projection/hitEffectProjection';
import { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import { projectTimelineEffects } from '../../../core/projection/enemyEffectViz';

/** 一个命中点上发生的伤害（保持日志顺序）。 */
export interface TimelineHitDamageEffect {
  readonly targetId: string;
  readonly value: number;
  readonly damageType: string;
  readonly isCritical: boolean;
}

/** 一个命中点上发生的元素附着。 */
export interface TimelineHitInflictionEffect {
  readonly targetId: string;
  readonly element: string;
  readonly outcomeKind: string;
  readonly currentLayers: number;
}

/** 一个命中点上的全部效果，键是命中点的 id。 */
export interface TimelineHitEffectLabel {
  readonly damage: readonly TimelineHitDamageEffect[];
  readonly infliction: readonly TimelineHitInflictionEffect[];
}

export interface TimelineHitOccurrence {
  hitId: string;
  stepKey: string;
  frame: number;
  triggered: boolean;
  stackIndex: number;
  linkBuffed: boolean;
  hasOverride: boolean;
  label: TimelineHitEffectLabel;
  entityInstanceId?: number;
}

const COMBO_BUFF_DAMAGE_MODIFIER_ID = 'buff_common_affixes_skillimbue_atk';

export type TimelineHitReceipts = ReturnType<typeof projectTimelineHitReceipts>;

/** 技能命中、元素附着与详情共享同一次模拟的回执索引。 */
export function projectTimelineHitReceipts(
  entries: readonly CombatReceiptEntry[],
  origins = new CombatObjectOrigins(entries),
  damages = projectTimelineEffects(
    entries,
    entries.reduce((maximum, entry) => Math.max(maximum, entry.frame), 0),
    undefined,
    [],
    origins,
  ).skillDamages,
) {
  return {
    origins,
    damages: projectHitDamageReceipts(damages, origins),
    inflictions: projectHitInflictionReceipts(entries),
  };
}

/** 定义hitId可重复执行；帧区分可视命中，同帧同身份伤害仍合并查看。 */
export function projectTimelineHitOccurrences(projected: TimelineHitReceipts, targetId?: string) {
  const { origins } = projected;
  const receipts =
    targetId === undefined
      ? projected
      : {
          damages: projected.damages.filter(hit => hit.targetId === targetId),
          inflictions: projected.inflictions.filter(hit => hit.targetId === targetId),
        };
  // 同一命中点可同时作用于多个目标。先分组再归因，避免每个标记重扫所有伤害。
  const damages = new Map<string, HitDamageReceipt[]>();
  for (const hit of receipts.damages) {
    if (!hit.castId || !hit.hitId) continue;
    const key = JSON.stringify([hit.castId, hit.hitId, hit.frame]);
    const group = damages.get(key);
    if (group) group.push(hit);
    else damages.set(key, [hit]);
  }
  const inflictions = new Map<string, TimelineHitInflictionEffect[]>();
  for (const {
    castId,
    frame,
    targetId,
    element,
    outcomeKind,
    currentLayers,
  } of receipts.inflictions) {
    if (!castId) continue;
    const key = JSON.stringify([castId, frame]);
    const effect = { targetId, element, outcomeKind, currentLayers };
    const group = inflictions.get(key);
    if (group) group.push(effect);
    else inflictions.set(key, [effect]);
  }
  const byCast = new Map<string, TimelineHitOccurrence[]>();
  for (const hit of receipts.damages) {
    if (!hit.castId || !hit.hitId || !hit.stepKey) continue;
    const key = JSON.stringify([hit.castId, hit.hitId, hit.frame]);
    const group = damages.get(key);
    if (!group) continue;
    damages.delete(key);
    const list = byCast.get(hit.castId) ?? [];
    const sources = group.map(item => origins.get({ kind: 'receipt', sequence: item.sequence }));
    // 同帧更早的伤害记录可能缺少步骤信息，来源跟随实际用于绘制命中点的记录。
    const producer = origins.get({ kind: 'receipt', sequence: hit.sequence }).fact?.producedBy;
    list.push({
      ...(producer?.kind === 'abilityEntity' ? { entityInstanceId: producer.instanceId } : {}),
      triggered: sources.some(
        source =>
          origins.findAncestor(
            source,
            node => node.ref.kind === 'buff' || node.ref.kind === 'globalBuff',
          ).status === 'found',
      ),
      stackIndex: 0,
      hitId: hit.hitId,
      stepKey: hit.stepKey,
      frame: hit.frame,
      hasOverride: sources.some(source => source.fact !== undefined && hasHitOverride(source.fact)),
      linkBuffed: sources.some(source =>
        source.fact?.appliedDamageModifiers?.some(
          modifier => modifier.buffId === COMBO_BUFF_DAMAGE_MODIFIER_ID,
        ),
      ),
      label: {
        damage: group.map(({ targetId, value, damageType, isCritical }) => ({
          targetId,
          value,
          damageType,
          isCritical,
        })),
        infliction: inflictions.get(JSON.stringify([hit.castId, hit.frame])) ?? [],
      },
    });
    byCast.set(hit.castId, list);
  }
  // 同帧的不同伤害操作分别可点选；普通命中也需要错开，不能由后画的固定伤害遮住附加伤害。
  for (const list of byCast.values()) {
    const byFrame = new Map<number, typeof list>();
    for (const hit of list) {
      const frameHits = byFrame.get(hit.frame) ?? [];
      frameHits.push(hit);
      byFrame.set(hit.frame, frameHits);
    }
    for (const frameHits of byFrame.values()) {
      let index = 0;
      for (const hit of frameHits) if (!hit.triggered) hit.stackIndex = index++;
      index = Math.max(1, index);
      for (const hit of frameHits) if (hit.triggered) hit.stackIndex = index++;
    }
  }
  return byCast;
}

/** 省略帧时选第一次命中。附着按施放和帧归组，多目标详情保留原始回执顺序。 */
export function projectTimelineHitDetailEntries(
  { origins, damages, inflictions }: TimelineHitReceipts,
  castId: string,
  hitId: string,
  executionFrame?: number,
  targetId?: string,
): readonly CombatReceiptEntry[] {
  const hits = damages.filter(
    hit =>
      hit.castId === castId &&
      hit.hitId === hitId &&
      (targetId === undefined || hit.targetId === targetId),
  );
  const frame = executionFrame ?? hits[0]?.frame;
  const selected = hits.filter(hit => hit.frame === frame).map(hit => hit.sequence);
  if (!selected.length) return [];
  for (const effect of inflictions) {
    if (
      effect.castId === castId &&
      effect.frame === frame &&
      (targetId === undefined || effect.targetId === targetId)
    )
      selected.push(effect.sequence);
  }
  return selected.sort((a, b) => a - b).map(sequence => origins.receipt(sequence)!);
}
