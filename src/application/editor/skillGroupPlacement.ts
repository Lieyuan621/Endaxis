/**
 * 技能库的分组只决定展示与放置；不得参与运行时技能路由或替换。
 * 本文件是基础链、具名形态、换槽技能和内部技能在编辑器放置层的唯一解释器。
 */
import type { ScenarioDocument, SkillCastDocument, TrackIndex } from '../../core/project/schema';
import { replaceTrack, requireTrack } from '../../core/project/scenarioTracks';
import { resolveUniquePlayerActionForSkill } from '../../core/game-data/resolvePlayerActionRoute';
import type { TimelineDocumentIdAllocator } from './projectDocumentIdAllocator';
import { linkSkillCasts } from './skillCastCommands';
import type { RecursiveSkillChain } from '../simulation/recursiveSkillChain';
import type {
  SkillDefinition,
  OperatorDefinition,
  SkillGroupDefinition,
} from '../../core/game-data/operatorDefinition';

import { requireOperatorSkill } from '../../core/game-data/operatorSkillDefinitions';
import type { OperationType } from '../../../packages/game-data-contract/src/primitives';

export interface SkillGroupLibraryPlacement<TSkill = SkillDefinition> {
  /** 同一技能组的基础链和每个形态各有一个放置入口。 */
  readonly entryKey: string;
  readonly variantKey?: string;
  readonly operationType: OperationType;
  readonly skills: readonly TSkill[];
  /** 只修饰技能名称，不参与放置身份或运行时解析。 */
  readonly nameKey?: string;
}

/** 局部边界在技能更新后到达；默认块体覆盖至下一次输入，零宽内部技能仍保持零宽。 */
export function skillPlacementDisplayFrames(localBoundaryFrames: number): number {
  return localBoundaryFrames > 0 ? localBoundaryFrames + 1 : 0;
}

/**
 * 新放置链的默认布局，不读取或改写已有技能块。
 * 释放帧的技能 delta 为零，输入又先于技能更新，因此下一段默认晚一个输入边界。
 * 这里仍是未计攻速、时间膨胀的放置建议，不保证任意战斗状态下都可续段。
 */
export function layoutSkillGroupPlacement(
  skills: readonly Pick<SkillDefinition, 'timelineBlockFrames'>[],
): { readonly offsets: readonly number[]; readonly durationFrames: number } {
  const offsets: number[] = [];
  let durationFrames = 0;
  skills.forEach(skill => {
    offsets.push(durationFrames);
    durationFrames += skillPlacementDisplayFrames(skill.timelineBlockFrames);
  });
  return { offsets, durationFrames };
}

function resolvePlacementSequence(
  group: SkillGroupDefinition,
  operator: OperatorDefinition,
): readonly SkillDefinition[] {
  return (group.placementSequenceSkillKeys ?? group.skillIds).map(skillKey => {
    if (!group.skillIds.includes(skillKey)) {
      throw new Error(`skill group '${group.key}' placement sequence has no skill '${skillKey}'`);
    }
    return requireOperatorSkill(operator, skillKey);
  });
}

/** 枚举技能库中可见的卡片；有序换槽技能只进入基础链，不重复生成独立卡片。 */
export function listSkillGroupLibraryPlacements(
  group: SkillGroupDefinition,
  operator: OperatorDefinition,
): readonly SkillGroupLibraryPlacement[] {
  const baseSkills = resolvePlacementSequence(group, operator);
  return [
    {
      entryKey: `${group.key}:base`,
      operationType: group.operationType,
      skills: baseSkills,
      ...(group.nameKey === undefined ? {} : { nameKey: group.nameKey }),
    },
    ...(group.variants ?? []).map(variant => {
      const skills = variant.skillIds.map(id => requireOperatorSkill(operator, id));
      return {
        entryKey: `${group.key}:variant:${variant.key}`,
        variantKey: variant.key,
        operationType: group.operationType,
        skills,
        ...((variant.nameKey ?? group.nameKey) === undefined
          ? {}
          : { nameKey: variant.nameKey ?? group.nameKey }),
      };
    }),
  ];
}

/** 解析一次技能库放置实际写入时间轴的技能链。 */
export function resolveSkillGroupPlacementSkills(
  group: SkillGroupDefinition,
  operator: OperatorDefinition,
  variantKey?: string,
  skillKey?: string,
): readonly SkillDefinition[] {
  const variant =
    variantKey === undefined
      ? undefined
      : group.variants?.find(candidate => candidate.key === variantKey);
  if (variantKey !== undefined && variant === undefined) {
    throw new Error(`skill group '${group.key}' has no variant '${variantKey}'`);
  }

  const defaultSkills =
    variant === undefined
      ? resolvePlacementSequence(group, operator)
      : variant.skillIds.map(id => requireOperatorSkill(operator, id));
  if (skillKey === undefined) return defaultSkills;

  const candidates = (variant?.skillIds ?? group.skillIds).map(id =>
    requireOperatorSkill(operator, id),
  );
  const selected = candidates.filter(skill => skill.key === skillKey);
  if (selected.length === 0) {
    throw new Error(`skill group '${group.key}' has no skill '${skillKey}'`);
  }
  return selected;
}

export interface PlaceSkillGroupInput {
  readonly scenario: ScenarioDocument;
  readonly trackIndex: TrackIndex;
  readonly operator: OperatorDefinition;
  readonly skillGroupKey: string;
  readonly variantKey?: string;
  /** 只放置技能组中的指定技能；省略时按声明顺序放置完整技能组。 */
  readonly skillKey?: string;
  readonly startFrame: number;
  readonly ids: TimelineDocumentIdAllocator;
}

/** 放置后的新场景及本次创建的技能块身份。 */
export interface SkillPlacement {
  readonly scenario: ScenarioDocument;
  readonly skillCastIds: readonly string[];
}

export interface PlaceSkillGroupResult extends SkillPlacement {
  readonly extension?: RecursiveSkillChain;
  readonly fallback?: SkillPlacement;
}

/**
 * 把一次技能库放置最终产生的多段技能按本次放置顺序连成连续组。
 * 调用时规划已经结束，各段仍保存固定起点；这里只保留首段起点，不重建技能身份。
 */
export function groupPlacedSkillSequence(
  scenario: ScenarioDocument,
  skillCastIds: readonly string[],
): ScenarioDocument {
  if (skillCastIds.length < 2) return scenario;
  const selectedIds = new Set(skillCastIds);
  if (selectedIds.size !== skillCastIds.length) {
    throw new Error('placed skill sequence contains duplicate cast IDs');
  }

  const matching = scenario.tracks.filter(track =>
    track?.skillCasts.some(cast => selectedIds.has(cast.id)),
  );
  const track = matching[0];
  if (!track || matching.length !== 1)
    throw new Error('placed skill sequence must belong to one track');
  const byId = new Map(track.skillCasts.map(cast => [cast.id, cast]));
  if (skillCastIds.some(id => !byId.has(id)))
    throw new Error('placed skill sequence contains a missing cast ID');
  if (byId.get(skillCastIds[0]!)!.placement.startFrame === undefined)
    throw new Error('placed skill sequence requires an absolute first cast');
  return linkSkillCasts(scenario, skillCastIds);
}

/** 按声明或指定单段放置，调用者可直接使用确定的放置结果。 */
export function placeSkillGroup(input: PlaceSkillGroupInput): SkillPlacement {
  return place(input, false);
}

/** 技能库整组放置可以先放首段，后续技能和数量由模拟决定。 */
export function placeLibrarySkillGroup(input: PlaceSkillGroupInput): PlaceSkillGroupResult {
  return place(input, true);
}

function place(input: PlaceSkillGroupInput, followPolicy: boolean): PlaceSkillGroupResult {
  if (!Number.isInteger(input.startFrame) || input.startFrame < -input.scenario.battle.prepFrames) {
    throw new RangeError('startFrame must be an integer within the visible timeline');
  }
  const track = requireTrack(input.scenario, input.trackIndex);
  const operatorInstance = track.operator;
  if (operatorInstance === null)
    throw new Error(`track ${input.trackIndex} has no operator instance`);
  if (operatorInstance.operatorSlug !== input.operator.slug) {
    throw new Error(
      `track '${track.id}' operator references '${operatorInstance.operatorSlug}', not '${input.operator.slug}'`,
    );
  }
  const group = input.operator.skillGroups.find(candidate => candidate.key === input.skillGroupKey);
  if (group === undefined) {
    throw new Error(
      `operator '${input.operator.slug}' has no skill group '${input.skillGroupKey}'`,
    );
  }

  const groupSkills = resolveSkillGroupPlacementSkills(
    group,
    input.operator,
    input.variantKey,
    input.skillKey,
  );

  function append(created: SkillCastDocument[]): SkillPlacement {
    return {
      scenario: replaceTrack(input.scenario, input.trackIndex, {
        ...track,
        skillCasts: [...track.skillCasts, ...created],
      }),
      skillCastIds: created.map(cast => cast.id),
    };
  }

  const policy =
    !followPolicy || input.skillKey !== undefined
      ? undefined
      : input.variantKey === undefined
        ? group.placementPolicy
        : group.variants?.find(variant => variant.key === input.variantKey)?.placementPolicy;
  const sequence = policy ? fallbackSequence(groupSkills, policy) : groupSkills;
  const { offsets } = layoutSkillGroupPlacement(sequence);
  const casts = sequence.map((skill, index): SkillCastDocument => {
    const action = resolveUniquePlayerActionForSkill(input.operator, skill.key);
    return {
      id: input.ids.allocate('skillCast'),
      source: {
        kind: 'operatorSkill',
        skillGroupKey: group.key,
        skillKey: skill.key,
        ...(action === undefined ? {} : { action }),
      },
      placement: { startFrame: input.startFrame + offsets[index]! },
    };
  });
  if (!policy) return append(casts);
  // 递推和兜底共用同一批身份。仅为超过兜底长度的可选段另行分配。
  const fallback = append(casts);
  const reservedCastIds = fallback.skillCastIds.slice(1);
  while (reservedCastIds.length < policy.maxSegments - 1)
    reservedCastIds.push(input.ids.allocate('skillCast'));
  return {
    ...append([casts[0]!]),
    fallback,
    extension: {
      allowedSkillKeys: groupSkills.map(skill => skill.key),
      terminalSkillKey: policy.terminalSkillKey,
      reservedCastIds,
    },
  };
}

function fallbackSequence(
  skills: readonly SkillDefinition[],
  policy: NonNullable<SkillGroupDefinition['placementPolicy']>,
) {
  const byKey = new Map(skills.map(skill => [skill.key, skill]));
  const { firstSkillKey, terminalSkillKey, fallback, maxSegments } = policy;
  if (!byKey.has(firstSkillKey)) throw new Error('placement policy has no first skill');
  if (!byKey.has(terminalSkillKey)) throw new Error('placement policy has no terminal skill');
  if (
    fallback[0] !== firstSkillKey ||
    fallback.at(-1) !== terminalSkillKey ||
    fallback.some(key => !byKey.has(key))
  )
    throw new Error('placement fallback must use group skills and match endpoints');
  if (!Number.isSafeInteger(maxSegments) || maxSegments < fallback.length)
    throw new Error('placement policy limit must cover the fallback sequence');
  return fallback.map(key => byKey.get(key)!);
}
