/**
 * 把敌人元素效果的瞬时回执整理成时间轴标记。
 *
 * 元素附着和法术异常在原生 HUD 中由其可见 Buff 与 GPUIBuffNode 展示；
 * 附着的施加记录只标识触发时点，持续状态以 Buff 生命周期为准。
 */
import { requireData, requireNumber, requireString } from './receiptFields';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { CombatObjectOrigins } from './combatObjectOrigins';
import { isEnemyTimelineBuffVisible, isRegularEnemyTimelineBuff } from './enemyStatusVisibility';
import { hasHitOverride, isUnattributedDamageReceipt } from './hitEffectProjection';
import {
  findBuffTimelineSegmentForDamage,
  indexBuffSegments,
  projectBuffPresentation,
  type BuffTimelineSegment,
} from './buffTimelineViz';

export function isBuffDamageReceipt(entry: CombatReceiptEntry): boolean {
  return (
    entry.event === 'DamageApplied' &&
    typeof entry.data?.buffId === 'string' &&
    typeof entry.data.buffOwnerId === 'string' &&
    Number.isInteger(entry.data.buffInstanceId)
  );
}

/**
 * 没有独立可视 Buff 身份、但完整继承了技能释放身份的 Buff 伤害属于技能追加命中。
 * 它应回挂技能块并使用触发命中样式，而不是在敌人状态区制造默认图标。
 */
function isSkillFollowupBuffDamageReceipt(
  entry: CombatReceiptEntry,
  visibleBuffSegments: readonly BuffTimelineSegment[],
): boolean {
  if (
    !isBuffDamageReceipt(entry) ||
    entry.targetId !== entry.data?.buffOwnerId ||
    (entry.producedBy?.kind !== 'buff' && entry.producedBy?.kind !== 'globalBuff')
  ) {
    return false;
  }
  const data = entry.data;
  if (data === undefined) return false;
  return (
    typeof data.castId === 'string' &&
    data.castId.length > 0 &&
    typeof data.hitId === 'string' &&
    data.hitId.length > 0 &&
    typeof data.stepKey === 'string' &&
    data.stepKey.length > 0 &&
    typeof data.skillType === 'string' &&
    data.skillType.length > 0 &&
    findBuffTimelineSegmentForDamage(entry, visibleBuffSegments) === undefined
  );
}

/** 一个不由持续 Buff 段表达的瞬时效果标记。 */
export interface EnemyEffectMarker {
  readonly damageSequence?: number;
  readonly hasOverride?: boolean;
  readonly frame: number;
  readonly kind: 'burst' | 'attachmentTrigger';
  /** 只参与转换的输入元素，不代表创建了持续附着。 */
  readonly element?: string;
  readonly burstType?: string;
}

export interface EnemyEffectViz {
  /** 隐藏伤害执行者对应的可见祖先；仅为展示寻址，不改写伤害来源。 */
  readonly damageDisplayOwners?: Readonly<Record<number, BuffTimelineSegment>>;
  readonly markers: readonly EnemyEffectMarker[];
  /** 实际伤害回执本身提供身份与详情，不按时间匹配爆发图标。 */
  readonly damageHits?: readonly CombatReceiptEntry[];
  /** 伤害来源的展示元数据；即便头顶状态栏隐藏，仍可用于瞬时伤害图标。 */
  readonly damageBuffs?: readonly BuffTimelineSegment[];
  readonly attachmentConversions?: readonly AttachmentConversion[];
}

/** 延迟命中仍归到产生它的实例中最后开始的状态段，不延长状态寿命。 */
function lastWindow(
  segments: readonly BuffTimelineSegment[] | undefined,
  entry: CombatReceiptEntry,
  buffId?: string,
  instanceId?: number,
) {
  let best: BuffTimelineSegment | undefined;
  for (const segment of segments ?? []) {
    if (segment.targetId !== entry.targetId || segment.startFrame > entry.frame) continue;
    if (buffId !== undefined && (segment.buffId !== buffId || segment.instanceId !== instanceId))
      continue;
    if (!best || segment.startFrame > best.startFrame) best = segment;
  }
  return best;
}

function createDamageOwnerLookup(
  entries: readonly CombatReceiptEntry[],
  segments: readonly BuffTimelineSegment[],
  entityBuffs: ReadonlyMap<string, string>,
  byInstance: ReturnType<typeof indexBuffSegments>,
  origins?: CombatObjectOrigins,
) {
  const entitySegments = new Map<number, BuffTimelineSegment[]>();
  if (entityBuffs.size) {
    origins ??= new CombatObjectOrigins(entries);
    for (const segment of segments) {
      const buff = origins.get({
        kind: 'buff',
        ownerId: segment.targetId,
        instanceId: segment.instanceId,
      });
      const producer = buff.fact?.producedBy;
      if (producer?.kind !== 'abilityEntity') continue;
      const id = origins.get(producer).fact?.data?.abilityEntityId;
      if (typeof id !== 'string' || entityBuffs.get(id) !== segment.buffId) continue;
      const values = entitySegments.get(producer.instanceId) ?? [];
      values.push(segment);
      entitySegments.set(producer.instanceId, values);
    }
  }
  return (entry: CombatReceiptEntry): BuffTimelineSegment | undefined => {
    const abilityDamage = entry.producedBy?.kind === 'abilityEntity';
    if (abilityDamage) {
      const assigned = lastWindow(entitySegments.get(entry.producedBy.instanceId), entry);
      if (assigned) return assigned;
    } else if (!isBuffDamageReceipt(entry) || entry.targetId !== entry.data?.buffOwnerId) {
      return undefined;
    }
    if (findBuffTimelineSegmentForDamage(entry, byInstance.forDamage(entry))) return undefined;
    let owner: BuffTimelineSegment | undefined;
    origins ??= new CombatObjectOrigins(entries);
    // 仅沿创建关系查找；增益提供者、触发事件和运行来源都不是展示父级。
    const result = origins.findAncestor(
      origins.get({ kind: 'receipt', sequence: entry.sequence }),
      node => {
        if (node.ref.kind !== 'buff' || node.ref.ownerId !== entry.targetId) return false;
        const buffId = node.fact?.data?.buffId;
        if (typeof buffId !== 'string') return false;
        const { ownerId, instanceId } = node.ref;
        const candidates = byInstance.get(ownerId, instanceId);
        owner = abilityDamage
          ? lastWindow(candidates, entry, buffId, instanceId)
          : findBuffTimelineSegmentForDamage(
              {
                ...entry,
                data: {
                  ...entry.data,
                  buffId,
                  buffOwnerId: node.ref.ownerId,
                  buffInstanceId: node.ref.instanceId,
                },
              },
              candidates ?? [],
            );
        return owner !== undefined;
      },
      // Start 可先产生伤害再写入出生回执；时间归属由状态段检查，不截断同帧出生关系。
      { throughSequence: Infinity },
    );
    return result.status === 'found' ? owner : undefined;
  };
}

export function projectBuffDamageDisplayOwners(
  entries: readonly CombatReceiptEntry[],
  segments: readonly BuffTimelineSegment[],
  entityBuffs: ReadonlyMap<string, string> = new Map(),
  origins?: CombatObjectOrigins,
): Readonly<Record<number, BuffTimelineSegment>> {
  const visible = segments.filter(isEnemyTimelineBuffVisible);
  const lookup = createDamageOwnerLookup(
    entries,
    visible,
    entityBuffs,
    indexBuffSegments(visible),
    origins,
  );
  const owners: Record<number, BuffTimelineSegment> = {};
  for (const entry of entries) {
    if (entry.event !== 'DamageApplied') continue;
    const owner = lookup(entry);
    if (owner) owners[entry.sequence] = owner;
  }
  return owners;
}

export interface AttachmentConversion {
  readonly frame: number;
  readonly targetId: string;
  readonly consumedBuffId: string;
  readonly consumedInstanceId: number;
  readonly outputBuffId: string;
  readonly outputInstanceId: number;
}

/**
 * 持续状态不在这里生成 segment：原生可见 Buff 生命周期是唯一展示身份。
 */
export function projectEnemyEffectViz(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  entityBuffs: ReadonlyMap<string, string> = new Map(),
  targetId?: string,
): EnemyEffectViz {
  return projectTimelineEffects(entries, endFrame, {
    entityBuffs,
    targetIds: targetId === undefined ? undefined : [targetId],
  }).enemies.get(targetId)!;
}

interface TimelineEffectOptions {
  readonly entityBuffs?: ReadonlyMap<string, string>;
  readonly targetIds?: readonly string[];
  readonly origins?: CombatObjectOrigins;
  readonly buffPresentation?: ReturnType<typeof projectBuffPresentation>;
  /** 物理异常行合并破防和异常，只使用实际绘制的状态段。 */
  readonly physicalStatuses?: readonly BuffTimelineSegment[];
  /** 模拟回执里的构筑初始化动作也带有 castId，只有已发布方案的技能块能显示命中。 */
  readonly hasSkillCast?: (castId: string) => boolean;
}

/** 同一份回执只判断一次伤害的展示归属。能力实体还可以在敌人状态上显示来源。 */
export function projectTimelineEffects(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  {
    entityBuffs = new Map(),
    targetIds,
    origins = new CombatObjectOrigins(entries),
    buffPresentation,
    physicalStatuses = [],
    hasSkillCast,
  }: TimelineEffectOptions = {},
): {
  readonly buffs: readonly BuffTimelineSegment[];
  enemies: ReadonlyMap<string | undefined, EnemyEffectViz>;
  skillDamages: readonly CombatReceiptEntry[];
  /** 与技能命中分开显示的伤害，可能和技能同帧同 hitId。 */
  standaloneDamages: readonly CombatReceiptEntry[];
} {
  if (!Number.isInteger(endFrame) || endFrame < 0) {
    throw new RangeError('endFrame must be a non-negative integer');
  }
  const targets = new Map<
    string | undefined,
    {
      markers: EnemyEffectMarker[];
      damageHits: CombatReceiptEntry[];
      attachmentConversions: AttachmentConversion[];
    }
  >();
  for (const id of targetIds ?? [undefined])
    targets.set(id, { markers: [], damageHits: [], attachmentConversions: [] });
  const { visible: buffs, icons } = buffPresentation ?? projectBuffPresentation(entries, endFrame);
  // 图标元数据只用于独立命中。隐藏的中间 Buff 不占用伤害的展示位置。
  const displaySegments = buffs.filter(isRegularEnemyTimelineBuff);
  displaySegments.push(...physicalStatuses);
  const byInstance = indexBuffSegments(displaySegments);
  const damageDisplayOwners: Record<number, BuffTimelineSegment> = {};
  const lookup = createDamageOwnerLookup(
    entries,
    displaySegments,
    entityBuffs,
    byInstance,
    origins,
  );
  const skillDamages: CombatReceiptEntry[] = [];
  const standaloneDamages: CombatReceiptEntry[] = [];
  for (const entry of entries) {
    if (
      entry.event !== 'DamageApplied' &&
      entry.event !== 'ElementalInflictionApplied' &&
      entry.event !== 'ElementalAttachmentConverted'
    )
      continue;
    const owner = entry.event === 'DamageApplied' ? lookup(entry) : undefined;
    if (owner) damageDisplayOwners[entry.sequence] = owner;
    // 同一命中点可能只有部分目标带状态。先逐次决定归属，避免合并技能命中后隐藏其他目标。
    const standalone =
      entry.event === 'DamageApplied' &&
      (owner !== undefined ||
        (isBuffDamageReceipt(entry) &&
          entry.targetId === entry.data?.buffOwnerId &&
          !isSkillFollowupBuffDamageReceipt(entry, byInstance.forDamage(entry))) ||
        typeof entry.data?.spellBurstType === 'string' ||
        (typeof entry.data?.castId === 'string' && hasSkillCast?.(entry.data.castId) === false));
    if (entry.event === 'DamageApplied')
      (standalone ? standaloneDamages : skillDamages).push(entry);
    const result = targets.get(targetIds === undefined ? undefined : entry.targetId);
    if (result === undefined) continue;
    if (standalone || isUnattributedDamageReceipt(entry, origins)) {
      result.damageHits.push(entry);
      if (typeof entry.data?.spellBurstType === 'string') {
        result.markers.push({
          frame: entry.frame,
          kind: 'burst',
          damageSequence: entry.sequence,
          hasOverride: hasHitOverride(entry),
          burstType: entry.data.spellBurstType,
        });
      }
      continue;
    }
    if (entry.event === 'ElementalInflictionApplied') {
      const data = requireData(entry);
      if (data.outcomeKind === 'compoundStatus') {
        result.markers.push({
          frame: entry.frame,
          kind: 'attachmentTrigger',
          element: requireString(entry, 'requestedElement'),
        });
      }
      continue;
    }
    if (entry.event === 'ElementalAttachmentConverted') {
      if (!entry.targetId) throw new Error(`receipt ${entry.sequence} has no conversion target`);
      result.attachmentConversions.push({
        frame: entry.frame,
        targetId: entry.targetId,
        consumedBuffId: requireString(entry, 'consumedBuffId'),
        consumedInstanceId: requireNumber(entry, 'consumedInstanceId'),
        outputBuffId: requireString(entry, 'outputBuffId'),
        outputInstanceId: requireNumber(entry, 'outputInstanceId'),
      });
      continue;
    }
  }
  const hasOwners = Object.keys(damageDisplayOwners).length > 0;
  const enemies = new Map(
    [...targets].map(([id, result]) => [
      id,
      {
        markers: result.markers,
        ...(hasOwners ? { damageDisplayOwners } : {}),
        ...(result.damageHits.length ? { damageHits: result.damageHits } : {}),
        ...(result.damageHits.length && icons.length ? { damageBuffs: icons } : {}),
        ...(result.attachmentConversions.length
          ? { attachmentConversions: result.attachmentConversions }
          : {}),
      },
    ]),
  );
  return { enemies, skillDamages, standaloneDamages, buffs };
}
