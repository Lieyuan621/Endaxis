/**
 * 将新版存档和只读干员定义投影为时间轴 UI 的稳定读取模型。
 * 这里不保存编辑状态、不翻译文本，也不调用战斗模拟；组件只能把身份交给 i18n 和命令层处理。
 */
import type {
  OperatorDefinition,
  OperationType,
  SkillDefinition,
} from '../../core/game-data/operatorDefinition';

import type {
  ScenarioDocument,
  SkillCastDocument,
  TrackIndex,
  TrackDocument,
} from '../../core/project/schema';
import {
  resolveEffectiveSkillDefinition,
  type ResolvedSkillDefinition,
} from '../../core/compiler/resolveSkillDefinition';
import {
  projectOperatorSupport,
  type OperatorSupportViewModel,
} from './library/operatorSupportViewModel';
import {
  projectCastGraphHitMarkers,
  type TimelineHitMarker,
  type TimelineHitPreview,
} from './results/timelineHitProjection';
import {
  layoutSkillGroupPlacement,
  listSkillGroupLibraryPlacements,
  skillPlacementDisplayFrames,
  type SkillGroupLibraryPlacement,
} from '../../application/editor/skillGroupPlacement';
import { orderTimelineSkillLibrary } from './library/skillLibraryOrder';
import {
  resolveSkillCastStartFrames,
  trackSkillCastChains,
} from '../../core/project/skillCastPlacement';
import { resolveOperatorMaxUltimateEnergy } from '../../core/compiler/resolveScenarioResourceRules';
import { estimatePlungingAttackLandingFrames } from '../../core/combat/skills/plungingAttackMotion';
import { MOVEMENT_SETTING_DEFAULT } from '../../data/combat/movementSettingCatalog.generated';
import { PROJECT_FPS, TRACK_INDICES } from '../../core/project/schema';

/** UI 投影读取干员定义的最小端口。 */
export interface TimelineOperatorIndex {
  getOperator(slug: string): OperatorDefinition | null;
}

/** 技能库中一次拖放所代表的单个技能或有序技能链。 */
export interface TimelineSkillLibraryEntryViewModel extends SkillGroupLibraryPlacement<{
  readonly skillKey: string;
  readonly timelineBlockFrames: number;
}> {
  readonly skillGroupKey: string;
}

/** 与放置命令共用输入边界。单段的时长也包含该段的起手帧。 */
export function libraryPlacementFrames(
  entry: TimelineSkillLibraryEntryViewModel,
  skillKey?: string,
): number {
  if (skillKey === undefined) return layoutSkillGroupPlacement(entry.skills).durationFrames;
  const skill = entry.skills.find(segment => segment.skillKey === skillKey);
  return skill ? skillPlacementDisplayFrames(skill.timelineBlockFrames) : 0;
}

/** 技能块、连线共用的显示位置和底色。 */
export interface TimelineSkillBlockLayout {
  readonly trackIndex: TrackIndex;
  readonly left: number;
  readonly width: number;
  readonly stackOrder: number;
  readonly color: string;
}

/** 已放置技能块的稳定身份与几何输入。 */
export interface TimelineSkillCastViewModel {
  readonly id: string;
  readonly startFrame: number;
  readonly durationFrames: number;
  readonly source: SkillCastDocument['source'];
  /** 与预览同一次解析的只读引用。定义缺失时仍保留原始来源供修复。 */
  readonly resolved?: ResolvedSkillDefinition;
  readonly operationType: OperationType | null;
  /** 定义显式声明的强化状态；省略时 UI 不从普通自身 Buff 猜测。 */
  readonly enhancementStateBuffId?: string;
  /** 已投影的命中点；UI 直接消费，不再从存档或定义重新推算。 */
  readonly hitMarkers: readonly TimelineHitMarker[];
  readonly disabled: boolean;
  readonly locked: boolean;
  readonly edited: boolean;
  /** 模板仍存在但内部稳定键已被自由编辑到无法解析时，技能块原地保留并显示此错误。 */
  readonly resolutionIssue?: string;
  readonly color?: string | null;
}

/** 一条轨道在编辑器中需要的定义身份、技能库和已放置动作。 */
export interface TimelineTrackViewModel {
  readonly trackIndex: TrackIndex;
  readonly operatorInstanceId: string | null;
  readonly operatorSlug: string | null;
  readonly operatorElement?: OperatorDefinition['element'];
  /** 静态资源目录仍沿用来源干员 slug，不与项目模板的稳定 ID 混用。 */
  readonly operatorAssetSlug: string | null;
  readonly operatorSupport: OperatorSupportViewModel | null;
  readonly initialUltimateEnergy: number;
  readonly maxUltimateEnergy: number | null;
  readonly skillLibrary: readonly TimelineSkillLibraryEntryViewModel[];
  readonly skillCasts: readonly TimelineSkillCastViewModel[];
  readonly issues: readonly string[];
}

/** 时间轴页面的一次只读投影；模拟结果会在后续作为独立投影并入。 */
export interface TimelineEditorViewModel {
  readonly scenarioId: string;
  readonly scenarioName: string;
  readonly prepFrames: number;
  readonly durationFrames: number;
  readonly tracks: readonly TimelineTrackViewModel[];
}

function projectSkillCast(
  skillCast: SkillCastDocument,
  resolved: ResolvedSkillDefinition | null,
  resolutionIssue: string | undefined,
  hitMarkers: readonly TimelineHitMarker[] = [],
): TimelineSkillCastViewModel {
  const operationType = resolved?.group.operationType ?? null;
  return {
    id: skillCast.id,
    // 定义全部解析后，再统一补上连续组中各成员的预计位置。
    startFrame: skillCast.placement.startFrame ?? 0,
    durationFrames: resolved !== null ? resolved.definition.timelineBlockFrames : 0,
    source: skillCast.source,
    ...(resolved ? { resolved } : {}),
    operationType,
    ...(resolved?.definition.enhancementStateBuffId === undefined
      ? {}
      : { enhancementStateBuffId: resolved.definition.enhancementStateBuffId }),
    hitMarkers,
    disabled: skillCast.presentation?.disabled ?? false,
    locked: skillCast.presentation?.locked ?? false,
    edited: skillCast.customDefinition !== undefined,
    ...(resolutionIssue === undefined ? {} : { resolutionIssue }),
    ...(skillCast.presentation?.color === undefined ? {} : { color: skillCast.presentation.color }),
  };
}

export function projectTimelineTrack(
  track: TrackDocument | null,
  trackIndex: TrackIndex,
  index: TimelineOperatorIndex,
): TimelineTrackViewModel {
  if (track === null) {
    return {
      trackIndex,
      operatorInstanceId: null,
      operatorSlug: null,
      operatorAssetSlug: null,
      operatorSupport: null,
      initialUltimateEnergy: 0,
      maxUltimateEnergy: null,
      skillLibrary: [],
      skillCasts: [],
      issues: [],
    };
  }

  const issues: string[] = [];
  const operatorInstance = track.operator;
  if (track.operator === null) {
    issues.push(`missing operator instance`);
  }
  const operator =
    operatorInstance === null ? null : index.getOperator(operatorInstance.operatorSlug);
  if (operatorInstance !== null && operator === null) {
    issues.push(`missing operator definition '${operatorInstance.operatorSlug}'`);
  }

  const skillLibrary = orderTimelineSkillLibrary(
    operator === null || operatorInstance === null
      ? []
      : operator.skillGroups.flatMap(group => {
          const plunge =
            group.operationType === 'plungingAttack' ? operator.plungingAttack : undefined;
          const landingFrames = plunge
            ? estimatePlungingAttackLandingFrames(
                {
                  ...MOVEMENT_SETTING_DEFAULT,
                  startDurationSeconds: plunge.startDurationSeconds,
                  downSpeed: plunge.downSpeed ?? MOVEMENT_SETTING_DEFAULT.plungingAttackDownSpeed,
                },
                PROJECT_FPS,
                operator.skills.find(skill => skill.key === plunge.startSkillId),
              )
            : 0;
          return listSkillGroupLibraryPlacements(group, operator).map(entry => ({
            ...entry,
            skillGroupKey: group.key,
            skills: entry.skills.map(skill => ({
              skillKey: skill.key,
              timelineBlockFrames: skill.timelineBlockFrames + landingFrames,
            })),
          }));
        }),
  );

  const previews = new Map<SkillDefinition, readonly TimelineHitPreview[]>();
  const skillCasts = track.skillCasts.map(skillCast => {
    let resolved: ResolvedSkillDefinition | null = null;
    let hitMarkers: readonly TimelineHitMarker[] = [];
    let resolutionIssue: string | undefined;
    if (operator !== null && operatorInstance !== null) {
      try {
        resolved = resolveEffectiveSkillDefinition(skillCast, operator);
        hitMarkers = projectCastGraphHitMarkers(skillCast, resolved.definition, operator, previews);
      } catch (error) {
        resolutionIssue = error instanceof Error ? error.message : String(error);
        issues.push(`cast '${skillCast.id}': ${resolutionIssue}`);
      }
    }
    return projectSkillCast(skillCast, resolved, resolutionIssue, hitMarkers);
  });
  const durations = new Map(skillCasts.map(cast => [cast.id, cast.durationFrames]));
  const startFrames = resolveSkillCastStartFrames(
    trackSkillCastChains(track),
    cast => durations.get(cast.id) ?? 0,
  );
  let maxUltimateEnergy = track.initialState.maxUltimateEnergyOverride ?? null;
  if (maxUltimateEnergy === null && operator !== null && operatorInstance !== null) {
    try {
      maxUltimateEnergy = resolveOperatorMaxUltimateEnergy(operator, operatorInstance) ?? null;
    } catch (error) {
      issues.push(error instanceof Error ? error.message : String(error));
    }
  }

  return {
    trackIndex,
    operatorInstanceId: track.id,
    operatorSlug: operatorInstance?.operatorSlug ?? null,
    operatorElement: operator?.element,
    operatorAssetSlug: operator?.assetSlug ?? operator?.slug ?? null,
    operatorSupport: operator === null ? null : projectOperatorSupport(operator),
    initialUltimateEnergy: track.initialState.ultimateEnergy,
    maxUltimateEnergy,
    skillLibrary,
    skillCasts: skillCasts.map(cast => ({ ...cast, startFrame: startFrames.get(cast.id)! })),
    issues,
  };
}

/** 从一个场景生成不含任何可变引用的时间轴页面模型。 */
export function projectTimelineEditor(
  scenario: ScenarioDocument,
  index: TimelineOperatorIndex,
): TimelineEditorViewModel {
  return {
    scenarioId: scenario.id,
    scenarioName: scenario.name,
    prepFrames: scenario.battle.prepFrames,
    durationFrames: scenario.battle.durationFrames,
    tracks: TRACK_INDICES.map(trackIndex =>
      projectTimelineTrack(scenario.tracks[trackIndex], trackIndex, index),
    ),
  };
}
