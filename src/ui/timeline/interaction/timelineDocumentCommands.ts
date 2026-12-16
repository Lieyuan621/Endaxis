import {
  linkSkillCasts,
  replaceSkillCastPlacements,
  withSkillCastPlacement,
} from '../../../application/editor/skillCastCommands';
import {
  connectionsWithoutCasts,
  mapScenarioTracks,
  mapSkillCasts,
  replaceTrack,
  requireTrack,
} from '../../../core/project/scenarioTracks';
import {
  operatorOwner,
  resolveScenarioMarkerTrack,
  appendScenarioMarkers,
  markerSupportsPreparation,
  dodgeInputs,
  resolveDodgeMarkerLastInputFrame,
  type InteractionMarker,
  type ScenarioMarkerDocument,
  type TrackDodgeInput,
} from '../../../core/project/scenarioMarkers';
import type { CombatBuffDefinitionAttributeModifier } from '../../../../packages/game-data-contract/src/buffs';
import { validateGlobalConfig } from '../../../core/project/scenarioValidation';
/**
 * 时间轴编辑器对存档执行的最小不可变命令。
 *
 * 组件不得直接改写持久化对象；后续撤销历史应记录这些命令的输入与输出，而不是 DOM 状态。
 */
import {
  resolveSkillCastGroupSelection,
  resolveGroupInsertionTargets,
} from './skillCastGroupInteraction';
import type { HitOverrideField, HitOverrideValue } from '../../../core/project/hitOverrides';
import type {
  BattleDocument,
  GlobalConfigDocument,
  ScenarioDocument,
  TrackIndex,
  SkillCastDocument,
} from '../../../core/project/schema';
import { getSkillCastPlacementChains } from '../../../core/project/skillCastPlacement';
import { MIN_COLLAPSIBLE_PREP_FRAMES } from '../timelineGeometry';

export type EditableBattleResourceRule = keyof Pick<
  BattleDocument['resourceRules'],
  'maxSp' | 'initialSp' | 'spRecoveryPerSecond'
>;

export function canCollapseTimelinePrep(scenario: ScenarioDocument): boolean {
  return scenario.battle.prepFrames >= MIN_COLLAPSIBLE_PREP_FRAMES;
}

/** 缩短轴时保留全部已放置的起点，包括暂时禁用的技能和模拟区间边界。 */
function battleContentBounds(scenario: ScenarioDocument) {
  const { simulationRange } = scenario.battle;
  let first = 0;
  let last = Math.max(0, simulationRange?.startFrame ?? 0, simulationRange?.endFrame ?? 0);
  for (const track of scenario.tracks) {
    if (track === null) continue;
    for (const cast of track.skillCasts) {
      const frame = cast.placement.startFrame;
      if (frame === undefined) continue;
      first = Math.min(first, frame);
      last = Math.max(last, frame);
    }
  }
  for (const marker of scenario.markers) {
    first = Math.min(first, marker.frame);
    last = Math.max(
      last,
      marker.kind === 'dodge' ? resolveDodgeMarkerLastInputFrame(marker) : marker.frame,
    );
  }
  return { first, last };
}

/** 准备区短到放不下折叠栏时同时恢复展开视图。 */
export function setBattlePrepFrames(
  scenario: ScenarioDocument,
  requestedPrepFrames: number,
): ScenarioDocument {
  if (!Number.isSafeInteger(requestedPrepFrames) || requestedPrepFrames < 0) {
    throw new RangeError('prepFrames must be a non-negative integer');
  }
  const prepFrames = Math.max(requestedPrepFrames, -battleContentBounds(scenario).first);
  const battle =
    scenario.battle.prepFrames === prepFrames
      ? scenario.battle
      : { ...scenario.battle, prepFrames };
  const editor =
    prepFrames < MIN_COLLAPSIBLE_PREP_FRAMES && !scenario.editor.prepExpanded
      ? { ...scenario.editor, prepExpanded: true }
      : scenario.editor;
  if (battle === scenario.battle && editor === scenario.editor) return scenario;
  return { ...scenario, battle, editor };
}

/** 折叠只改变准备区的编辑投影，不改变任何技能、标记或模拟帧。 */
export function setTimelinePrepExpanded(
  scenario: ScenarioDocument,
  prepExpanded: boolean,
): ScenarioDocument {
  const allowedExpanded = prepExpanded || !canCollapseTimelinePrep(scenario);
  if (scenario.editor.prepExpanded === allowedExpanded) return scenario;
  return { ...scenario, editor: { ...scenario.editor, prepExpanded: allowedExpanded } };
}

/**
 * 修改实际战斗轴长度。缩短时沿用旧版的内容下限：不删除、不裁剪、也不移动任何已放置对象。
 * 技能的运行时结束点不是项目字段，因此这里只保护稳定的技能起点和标记帧。
 */
export function setBattleDurationFrames(
  scenario: ScenarioDocument,
  requestedDurationFrames: number,
): ScenarioDocument {
  if (!Number.isSafeInteger(requestedDurationFrames) || requestedDurationFrames <= 0) {
    throw new RangeError('durationFrames must be a positive integer');
  }
  const durationFrames = Math.max(battleContentBounds(scenario).last, requestedDurationFrames);
  if (scenario.battle.durationFrames === durationFrames) return scenario;
  return { ...scenario, battle: { ...scenario.battle, durationFrames } };
}

/**
 * 更新项目持久化的共享技力规则。命令同时维护初始值不超过上限的不变量，避免 UI、校验器和模拟器
 * 分别修正同一输入；未开放编辑的原生运行时规则仍由后续应用装配层提供。
 */
export function updateBattleResourceRule(
  scenario: ScenarioDocument,
  field: EditableBattleResourceRule,
  value: number,
): ScenarioDocument {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${field} must be a non-negative finite number`);
  }

  const current = scenario.battle.resourceRules;
  const normalizedValue = field === 'initialSp' ? Math.min(value, current.maxSp) : value;
  const next = {
    ...current,
    [field]: normalizedValue,
  };
  next.initialSp = Math.min(next.initialSp, next.maxSp);
  if (next[field] === current[field] && next.initialSp === current.initialSp) return scenario;
  return { ...scenario, battle: { ...scenario.battle, resourceRules: next } };
}

/** 全局配置使用可撤销的方案命令。 */
export function setGlobalConfig(
  scenario: ScenarioDocument,
  config: GlobalConfigDocument,
): ScenarioDocument {
  const issues: { path: string; message: string }[] = [];
  validateGlobalConfig(config, 'globalConfig', issues);
  if (issues.length)
    throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
  return { ...scenario, globalConfig: JSON.parse(JSON.stringify(config)) as GlobalConfigDocument };
}

/** 编辑自定义数值时直接更新场景 Buff，执行统一交给机制初始化。 */
export function setScenarioBuffAttributes(
  scenario: ScenarioDocument,
  modifiers: readonly CombatBuffDefinitionAttributeModifier[],
): ScenarioDocument {
  if (
    JSON.stringify(scenario.globalConfig.customBuff?.attributeModifiers ?? []) ===
    JSON.stringify(modifiers)
  )
    return scenario;
  return setGlobalConfig(scenario, {
    ...scenario.globalConfig,
    customBuff: {
      stackingType: 'unlimited',
      presentation: { visible: false },
      actionGraph: { main: { nodes: {} }, macros: {} },
      ...scenario.globalConfig.customBuff,
      attributeModifiers: [...modifiers],
    },
  });
}

function locateSkillCast(scenario: ScenarioDocument, trackIndex: TrackIndex, skillCastId: string) {
  const track = requireTrack(scenario, trackIndex);
  const castIndex = track.skillCasts.findIndex(cast => cast.id === skillCastId);
  if (castIndex < 0) {
    throw new Error(`track ${trackIndex} has no skill cast '${skillCastId}'`);
  }
  return { trackIndex, track, castIndex, cast: track.skillCasts[castIndex]! };
}

function skillCastFrame(
  cast: SkillCastDocument,
  resolvedStartFrames?: ReadonlyMap<string, number>,
): number {
  const frame = resolvedStartFrames?.get(cast.id) ?? cast.placement.startFrame;
  if (frame === undefined || !Number.isInteger(frame))
    throw new Error(`resolved integer start frame is required for skill cast '${cast.id}'`);
  return frame;
}

/** 把同轨连续选区变成手动链；已有链必须完整选中，技能块和连线身份均不重建。 */
export function createSkillCastGroup(
  scenario: ScenarioDocument,
  castIds: ReadonlySet<string>,
  resolvedStartFrames: ReadonlyMap<string, number>,
): ScenarioDocument {
  const selection = resolveSkillCastGroupSelection(scenario, castIds, resolvedStartFrames);
  if (!selection.ok || selection.alreadyGrouped) return scenario;
  return linkSkillCasts(scenario, selection.castIds);
}

/** 将独立技能插到组内指定成员之前；保留组首、原成员顺序和所有实例身份。 */
export function insertSkillCastIntoGroup(
  scenario: ScenarioDocument,
  castId: string,
  beforeCastId: string,
): ScenarioDocument {
  const target = resolveGroupInsertionTargets(scenario, castId)?.targets.find(chain =>
    chain.casts.some(cast => cast.id === beforeCastId),
  );
  if (!target) return scenario;
  const index = target.casts.findIndex(cast => cast.id === beforeCastId);
  if (index <= 0) return scenario;
  return replaceSkillCastPlacements(
    scenario,
    new Map([
      [castId, { afterCastId: target.casts[index - 1]!.id }],
      [beforeCastId, { afterCastId: castId }],
    ]),
  );
}

/** 显式解散涉及的完整链，以用户当前看到的起点变成独立块；后台重算不得调用此命令。 */
export function dissolveSkillCastGroups(
  scenario: ScenarioDocument,
  castIds: ReadonlySet<string>,
  resolvedStartFrames: ReadonlyMap<string, number>,
): ScenarioDocument {
  const placements = new Map<string, SkillCastDocument['placement']>();
  for (const track of scenario.tracks) {
    if (track === null) continue;
    for (const chain of getSkillCastPlacementChains(track.skillCasts)) {
      if (chain.casts.length < 2 || !chain.casts.some(cast => castIds.has(cast.id))) continue;
      for (const cast of chain.casts)
        placements.set(cast.id, { startFrame: skillCastFrame(cast, resolvedStartFrames) });
    }
  }
  return replaceSkillCastPlacements(scenario, placements);
}

export type SkillCastPresentationChange =
  { field: 'disabled' | 'locked'; value: boolean } | { field: 'color'; value: string | null };

export function setSkillCastPresentation(
  scenario: ScenarioDocument,
  ids: ReadonlySet<string>,
  { field, value }: SkillCastPresentationChange,
): ScenarioDocument {
  if (value === '') throw new TypeError('color must not be empty');
  const fallback = field === 'color' ? null : false;
  return mapSkillCasts(scenario, cast => {
    if (!ids.has(cast.id) || (cast.presentation?.[field] ?? fallback) === value) return cast;
    return { ...cast, presentation: { ...cast.presentation, [field]: value } };
  });
}

function replaceSimulationInputs(
  scenario: ScenarioDocument,
  { trackIndex, track, castIndex, cast }: ReturnType<typeof locateSkillCast>,
  simulationInputs: NonNullable<SkillCastDocument['simulationInputs']>,
): ScenarioDocument {
  const skillCasts = track.skillCasts.slice();
  const { simulationInputs: _previous, ...withoutInputs } = cast;
  skillCasts[castIndex] = Object.keys(simulationInputs).length
    ? { ...withoutInputs, simulationInputs }
    : withoutInputs;
  return replaceTrack(scenario, trackIndex, { ...track, skillCasts });
}

/** 设置技能块独立随机种子；null 表示重新跟随场景全局种子。 */
export function setSkillCastRandomSeed(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  skillCastId: string,
  seed: number | null,
): ScenarioDocument {
  if (seed !== null && (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff)) {
    throw new RangeError('skill cast random seed must be a 32-bit unsigned integer');
  }
  const found = locateSkillCast(scenario, trackIndex, skillCastId);
  if ((found.cast.simulationInputs?.randomSeed ?? null) === seed) return scenario;
  const inputs = { ...found.cast.simulationInputs };
  if (seed === null) delete inputs.randomSeed;
  else inputs.randomSeed = seed;
  return replaceSimulationInputs(scenario, found, inputs);
}

/**
 * 一次删除任意轨道上的多个动作，并统一清理连线。
 * 不存在的 ID 会被忽略，便于临时选择集合在撤销、重做或切换干员后安全收敛。
 */
export function removeSkillCasts(
  scenario: ScenarioDocument,
  skillCastIds: ReadonlySet<string>,
): ScenarioDocument {
  if (skillCastIds.size === 0) return scenario;

  const next = mapScenarioTracks(scenario, track => {
    if (!track.skillCasts.some(cast => skillCastIds.has(cast.id))) return track;
    const placements = new Map<string, SkillCastDocument['placement']>();
    for (const chain of getSkillCastPlacementChains(track.skillCasts)) {
      const survivors = chain.casts.filter(cast => !skillCastIds.has(cast.id));
      survivors.forEach((cast, index) => {
        placements.set(
          cast.id,
          index === 0
            ? { startFrame: chain.anchor.placement.startFrame! }
            : { afterCastId: survivors[index - 1]!.id },
        );
      });
    }
    const remaining = track.skillCasts
      .filter(cast => !skillCastIds.has(cast.id))
      .map(cast => withSkillCastPlacement(cast, placements.get(cast.id)));
    return { ...track, skillCasts: remaining };
  });
  return next === scenario
    ? scenario
    : { ...next, connections: connectionsWithoutCasts(scenario, skillCastIds) };
}

function requireTimelineMarkerFrame(
  scenario: ScenarioDocument,
  frame: number,
  minimumFrame = 0,
): void {
  if (
    !Number.isSafeInteger(frame) ||
    frame < minimumFrame ||
    frame > scenario.battle.durationFrames
  ) {
    throw new RangeError('timeline marker frame must be an integer inside the editable timeline');
  }
}

export function setSimulationRangeBoundary(
  scenario: ScenarioDocument,
  boundary: 'start' | 'end',
  frame: number,
): ScenarioDocument {
  requireTimelineMarkerFrame(scenario, frame);
  const current = scenario.battle.simulationRange ?? {};
  const simulationRange =
    boundary === 'start'
      ? {
          ...current,
          startFrame: frame,
          ...(current.endFrame !== undefined && current.endFrame < frame
            ? { endFrame: frame }
            : {}),
        }
      : {
          ...current,
          endFrame: frame,
          ...(current.startFrame !== undefined && current.startFrame > frame
            ? { startFrame: frame }
            : {}),
        };
  if (
    simulationRange.startFrame === current.startFrame &&
    simulationRange.endFrame === current.endFrame
  ) {
    return scenario;
  }
  return { ...scenario, battle: { ...scenario.battle, simulationRange } };
}

export function clearSimulationRangeBoundary(
  scenario: ScenarioDocument,
  boundary: 'start' | 'end',
): ScenarioDocument {
  const current = scenario.battle.simulationRange;
  if (current === undefined || current[`${boundary}Frame`] === undefined) return scenario;
  const simulationRange = { ...current };
  delete simulationRange[`${boundary}Frame`];
  if (simulationRange.startFrame === undefined && simulationRange.endFrame === undefined) {
    const { simulationRange: _removed, ...battle } = scenario.battle;
    return { ...scenario, battle };
  }
  return { ...scenario, battle: { ...scenario.battle, simulationRange } };
}

function placeScenarioMarker(scenario: ScenarioDocument, marker: ScenarioMarkerDocument) {
  requireTimelineMarkerFrame(
    scenario,
    marker.frame,
    markerSupportsPreparation(marker.kind) ? -scenario.battle.prepFrames : 0,
  );
  return appendScenarioMarkers(scenario, [marker]);
}

export function addCycleBoundary(
  scenario: ScenarioDocument,
  id: string,
  frame: number,
): ScenarioDocument {
  return placeScenarioMarker(scenario, { kind: 'cycleBoundary', id, frame });
}

export function addControlSwitch(
  scenario: ScenarioDocument,
  id: string,
  frame: number,
  trackIndex: TrackIndex,
): ScenarioDocument {
  requireTrack(scenario, trackIndex);
  return placeScenarioMarker(scenario, {
    kind: 'controlSwitch',
    id,
    frame,
    owner: operatorOwner(scenario, trackIndex),
  });
}

export function setControlSwitchTrack(
  scenario: ScenarioDocument,
  id: string,
  trackIndex: TrackIndex,
): ScenarioDocument {
  requireTrack(scenario, trackIndex);
  const previous = scenario.markers.find(
    marker => marker.kind === 'controlSwitch' && marker.id === id,
  );
  if (
    previous?.kind !== 'controlSwitch' ||
    resolveScenarioMarkerTrack(scenario.tracks, previous.owner) === trackIndex
  )
    return scenario;
  return {
    ...scenario,
    markers: scenario.markers.map(marker =>
      marker.kind === 'controlSwitch' && marker.id === id
        ? { ...marker, owner: operatorOwner(scenario, trackIndex) }
        : marker,
    ),
  };
}

export function addDodgeMarker(
  scenario: ScenarioDocument,
  marker: TrackDodgeInput,
): ScenarioDocument {
  requireTrack(scenario, marker.trackIndex);
  resolveDodgeMarkerLastInputFrame(marker);
  if (marker.mode.kind === 'perfectDodge' && marker.mode.successDelayFrames < 0) {
    throw new RangeError('perfect dodge success delay must be non-negative');
  }
  return placeScenarioMarker(scenario, {
    kind: 'dodge',
    id: marker.id,
    frame: marker.frame,
    direction: marker.direction,
    mode: marker.mode,
    owner: operatorOwner(scenario, marker.trackIndex),
  });
}

/** 更新闪避方向、目标轨道或极限闪避声明；时间由移动命令单独维护。 */
export function updateDodgeMarker(
  scenario: ScenarioDocument,
  id: string,
  patch: Partial<Pick<TrackDodgeInput, 'trackIndex' | 'direction' | 'mode'>>,
): ScenarioDocument {
  const current = dodgeInputs(scenario);
  const index = current.findIndex(item => item.id === id);
  if (index < 0) return scenario;
  const updated = { ...current[index]!, ...patch };
  requireTrack(scenario, updated.trackIndex);
  if (updated.mode.kind === 'perfectDodge' && updated.mode.successDelayFrames < 0) {
    throw new RangeError('perfect dodge success delay must be non-negative');
  }
  resolveDodgeMarkerLastInputFrame(updated);
  return {
    ...scenario,
    markers: scenario.markers.map(marker =>
      marker.kind === 'dodge' && marker.id === id
        ? {
            ...marker,
            direction: updated.direction,
            mode: updated.mode,
            owner: operatorOwner(scenario, updated.trackIndex),
          }
        : marker,
    ),
  };
}

export function placeInteractionMarker(
  scenario: ScenarioDocument,
  marker: InteractionMarker,
): ScenarioDocument {
  if (marker.kind !== 'comboCooldownControl' && marker.owner.scope === 'emptySlot')
    throw new Error('interaction requires an operator');
  return placeScenarioMarker(scenario, marker);
}

export function setSkillCastInitialBlackboard(
  scenario: ScenarioDocument,
  trackIndex: TrackIndex,
  skillCastId: string,
  values: Readonly<Record<string, number>>,
): ScenarioDocument {
  const entries = Object.entries(values);
  if (entries.some(([key, value]) => !key || !Number.isFinite(value)))
    throw new Error('invalid skill initial blackboard');
  const found = locateSkillCast(scenario, trackIndex, skillCastId);
  const inputs = { ...found.cast.simulationInputs };
  const previous = inputs.initialBlackboard;
  if (
    Object.keys(previous ?? {}).length === entries.length &&
    entries.every(([key, value]) => previous?.[key] === value)
  )
    return scenario;
  if (entries.length) inputs.initialBlackboard = { ...values };
  else delete inputs.initialBlackboard;
  return replaceSimulationInputs(scenario, found, inputs);
}

/** undefined 清除标记；暴击覆盖保留明确的不暴击。 */
export function setHitOverride(
  scenario: ScenarioDocument,
  field: HitOverrideField,
  key: string,
  value: boolean | undefined,
): ScenarioDocument {
  if (field === 'hitWeaknessBreaks' && !value) value = undefined;
  if (field === 'hitWeaknessBreaks' && value && scenario.battle.hitWeaknessBreaks?.[key])
    return scenario;
  if (scenario.battle[field]?.[key] === value) return scenario;
  const overrides: Record<string, HitOverrideValue> = { ...scenario.battle[field] };
  if (value === undefined) delete overrides[key];
  else overrides[key] = value;
  const battle = { ...scenario.battle, [field]: overrides };
  if (!Object.keys(overrides).length) delete battle[field];
  return { ...scenario, battle };
}

export function setHitWeaknessBreakStagger(
  scenario: ScenarioDocument,
  key: string,
  stagger: number,
): ScenarioDocument {
  if (!Number.isFinite(stagger) || stagger < 0)
    throw new RangeError('weakness break stagger must be a finite non-negative number');
  const marks = scenario.battle.hitWeaknessBreaks;
  const mark = marks?.[key];
  if (!mark || stagger === (mark === true ? 0 : mark.stagger)) return scenario;
  return {
    ...scenario,
    battle: {
      ...scenario.battle,
      hitWeaknessBreaks: { ...marks, [key]: stagger ? { stagger } : true },
    },
  };
}
