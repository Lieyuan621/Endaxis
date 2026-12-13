/**
 * 把敌人元素效果的瞬时回执整理成时间轴标记。
 *
 * 元素附着和法术异常在原生 HUD 中由其可见 Buff 与 GPUIBuffNode 展示；
 * 附着的施加记录只标识触发时点，持续状态以 Buff 生命周期为准。
 */
import type { CombatReceiptEntry, CombatReceiptValue } from '../combat/receipt/combatReceipt';
import { CombatObjectOrigins } from './combatObjectOrigins';
import { hasHitOverride, isUnattributedDamageReceipt } from './hitEffectProjection';
import {
  findBuffTimelineSegmentForDamage,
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
export function isSkillFollowupBuffDamageReceipt(
  entry: CombatReceiptEntry,
  visibleBuffSegments: readonly BuffTimelineSegment[],
  displayOwners: Readonly<Record<number, BuffTimelineSegment>> = {},
): boolean {
  if (
    !isBuffDamageReceipt(entry) ||
    displayOwners[entry.sequence] !== undefined ||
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

/** 伤害回执只可能归属同一目标、Buff ID 与实例的窗口，避免逐次扫描全部状态段。 */
function indexBuffSegments(segments: readonly BuffTimelineSegment[]) {
  const byInstance = new Map<string, BuffTimelineSegment[]>();
  for (const segment of segments) {
    // 合并段的外层实例可能不是伤害来源，同一原始窗口在一段内只登记一次。
    const add = (item: BuffTimelineSegment) => {
      const key = `${item.targetId}\u0000${item.buffId}\u0000${item.instanceId}`;
      const values = byInstance.get(key);
      if (!values) byInstance.set(key, [segment]);
      else if (values.at(-1) !== segment) values.push(segment);
    };
    add(segment);
    if ('members' in segment && Array.isArray(segment.members)) segment.members.forEach(add);
    if ('windows' in segment && Array.isArray(segment.windows)) segment.windows.forEach(add);
  }
  return byInstance;
}

function buffSegmentsForDamage(
  byInstance: ReadonlyMap<string, readonly BuffTimelineSegment[]>,
  entry: CombatReceiptEntry,
): readonly BuffTimelineSegment[] {
  const buffId = entry.data?.buffId;
  const ownerId = entry.data?.buffOwnerId;
  const instanceId = entry.data?.buffInstanceId;
  if (typeof buffId !== 'string' || typeof ownerId !== 'string' || !Number.isInteger(instanceId))
    return [];
  return byInstance.get(`${ownerId}\u0000${buffId}\u0000${instanceId}`) ?? [];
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
  byInstance: ReadonlyMap<string, readonly BuffTimelineSegment[]>,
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
    if (findBuffTimelineSegmentForDamage(entry, buffSegmentsForDamage(byInstance, entry)))
      return undefined;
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
        const candidates = byInstance.get(`${ownerId}\u0000${buffId}\u0000${instanceId}`);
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
  const lookup = createDamageOwnerLookup(
    entries,
    segments,
    entityBuffs,
    indexBuffSegments(segments),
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

function requireData(entry: CombatReceiptEntry): Readonly<Record<string, CombatReceiptValue>> {
  if (entry.data === undefined) {
    throw new Error(`receipt ${entry.sequence} '${entry.event}' has no data`);
  }
  return entry.data;
}

function requireNumber(
  entry: CombatReceiptEntry,
  data: Readonly<Record<string, CombatReceiptValue>>,
  key: string,
): number {
  const value = data[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`receipt ${entry.sequence} '${entry.event}' has no finite ${key}`);
  }
  return value;
}

function requireString(
  entry: CombatReceiptEntry,
  data: Readonly<Record<string, CombatReceiptValue>>,
  key: string,
): string {
  const value = data[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`receipt ${entry.sequence} '${entry.event}' has no ${key}`);
  }
  return value;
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
  return projectTimelineEffects(
    entries,
    endFrame,
    entityBuffs,
    targetId === undefined ? undefined : [targetId],
  ).enemies.get(targetId)!;
}

/** 同一份回执只判断一次伤害的展示归属。能力实体还可以在敌人状态上显示来源。 */
export function projectTimelineEffects(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  entityBuffs: ReadonlyMap<string, string> = new Map(),
  targetIds?: readonly string[],
  origins = new CombatObjectOrigins(entries),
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
  const { visible: buffs, icons: buffSegments } = projectBuffPresentation(entries, endFrame);
  const byInstance = indexBuffSegments(buffSegments);
  const damageDisplayOwners: Record<number, BuffTimelineSegment> = {};
  const lookup = createDamageOwnerLookup(entries, buffSegments, entityBuffs, byInstance, origins);
  const skillDamages: CombatReceiptEntry[] = [];
  const standaloneDamages: CombatReceiptEntry[] = [];
  for (const entry of entries) {
    if (
      entry.event !== 'DamageApplied' &&
      entry.event !== 'ElementalInflictionApplied' &&
      entry.event !== 'ElementalAttachmentConverted'
    )
      continue;
    if (entry.event === 'DamageApplied') {
      const owner = lookup(entry);
      if (owner) damageDisplayOwners[entry.sequence] = owner;
    }
    const enemyBuffDamage =
      isBuffDamageReceipt(entry) &&
      entry.targetId === entry.data?.buffOwnerId &&
      !isSkillFollowupBuffDamageReceipt(
        entry,
        buffSegmentsForDamage(byInstance, entry),
        damageDisplayOwners,
      );
    const standalone =
      enemyBuffDamage ||
      (entry.event === 'DamageApplied' && typeof entry.data?.spellBurstType === 'string');
    if (entry.event === 'DamageApplied')
      (standalone ? standaloneDamages : skillDamages).push(entry);
    const result = targets.get(targetIds === undefined ? undefined : entry.targetId);
    if (result === undefined) continue;
    if (
      standalone ||
      damageDisplayOwners[entry.sequence] !== undefined ||
      isUnattributedDamageReceipt(entry, origins)
    ) {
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
          element: requireString(entry, data, 'requestedElement'),
        });
      }
      continue;
    }
    if (entry.event === 'ElementalAttachmentConverted') {
      const data = requireData(entry);
      if (!entry.targetId) throw new Error(`receipt ${entry.sequence} has no conversion target`);
      result.attachmentConversions.push({
        frame: entry.frame,
        targetId: entry.targetId,
        consumedBuffId: requireString(entry, data, 'consumedBuffId'),
        consumedInstanceId: requireNumber(entry, data, 'consumedInstanceId'),
        outputBuffId: requireString(entry, data, 'outputBuffId'),
        outputInstanceId: requireNumber(entry, data, 'outputInstanceId'),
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
        ...(result.damageHits.length && buffSegments.length ? { damageBuffs: buffSegments } : {}),
        ...(result.attachmentConversions.length
          ? { attachmentConversions: result.attachmentConversions }
          : {}),
      },
    ]),
  );
  return { enemies, skillDamages, standaloneDamages, buffs };
}
