/** 固定排程和逐帧会话共用的技能块及标记编译。与动作图和具体执行宿主无关。 */
import { resolveBattleSettings } from '../project/battleSettings';
import type { SkillInputGroup } from '../combat/runtime/combatInputRuntime';
import type {
  ScheduledSkillInput,
  ScheduledDodgeInput,
  ScheduledExternalCombatEventInput,
  ScheduledConsumableUseInput,
} from '../combat/state/environmentState';
import type { OperatorDefinition } from '../game-data/operatorDefinition';
import { resolveUniquePlayerActionForSkill } from '../game-data/resolvePlayerActionRoute';
import type { ScenarioDocument, SkillCastDocument } from '../project/schema';
import {
  consumableInputs,
  controlSwitchInputs,
  dodgeInputs,
  interactionMarkers,
  resolveDodgeMarkerLastInputFrame,
  resolveScenarioMarkerTrack,
} from '../project/scenarioMarkers';
import { getSkillCastPlacementChains } from '../project/skillCastPlacement';
import { resolveEffectiveSkillDefinition } from './resolveSkillDefinition';

/** 只解析本次操作身份及参数；固定技能定义的编译与输入帧无关。 */
export function compileSkillCastPlayerInput(
  operatorId: string,
  cast: SkillCastDocument,
  operator: OperatorDefinition,
  frame: number,
): ScheduledSkillInput {
  if (cast.source.kind === 'custom') {
    throw new Error(
      `skill cast '${cast.id}' is a presentation-only custom action without a SkillDefinition`,
    );
  }
  const resolved = resolveEffectiveSkillDefinition(cast, operator);
  const action =
    cast.source.action ?? resolveUniquePlayerActionForSkill(operator, resolved.definition.key);
  return {
    frame,
    operatorId,
    skillId: resolved.definition.key,
    operationType: resolved.group.operationType,
    ...(action === undefined ? {} : { action }),
    castId: cast.id,
    ...(cast.simulationInputs === undefined
      ? {}
      : { simulationInputs: structuredClone(cast.simulationInputs) }),
  };
}

/**
 * 接续顺序按链接计算，提交顺序按存档声明计算。禁用的块仍占用声明序号，
 * 禁用组头只保留其锚点帧，后续启用的成员从该帧开始。
 */
export function compileScenarioSkillInputs(
  tracks: readonly {
    track: NonNullable<ScenarioDocument['tracks'][number]>;
    operator: OperatorDefinition | null;
  }[],
) {
  const inputs: (ScheduledSkillInput & { readonly declarationOrder: number })[] = [];
  const groups: SkillInputGroup[] = [];
  let order = 0;
  for (const { track, operator } of tracks) {
    const anchors = new Map<string, number>();
    for (const { anchor, casts } of getSkillCastPlacementChains(track.skillCasts)) {
      const frame = anchor.placement.startFrame;
      if (frame === undefined)
        throw new Error(`skill input chain '${anchor.id}' has no anchor frame`);
      const castIds: string[] = [];
      for (const cast of casts) {
        if (cast.presentation?.disabled) continue;
        anchors.set(cast.id, frame);
        castIds.push(cast.id);
      }
      if (casts.length > 1 && castIds.length) groups.push({ anchorCastId: anchor.id, castIds });
    }
    for (const cast of track.skillCasts) {
      const declarationOrder = order++;
      if (cast.presentation?.disabled) continue;
      if (!operator) throw new Error(`track '${track.id}' has no operator definition`);
      inputs.push({
        ...compileSkillCastPlayerInput(track.id, cast, operator, anchors.get(cast.id)!),
        declarationOrder,
      });
    }
  }
  inputs.sort((left, right) => left.frame - right.frame);
  return { inputs, groups };
}

/** 把轨道引用解析为本场稳定干员实例；不为缺席轨道制造虚拟受击者。 */
function compileScenarioExternalEventInputs(
  scenario: ScenarioDocument,
): readonly ScheduledExternalCombatEventInput[] {
  const { automaticPickup } = resolveBattleSettings(scenario.battle);
  const activeOperatorIds = scenario.tracks.flatMap(track => (track === null ? [] : [track.id]));
  return interactionMarkers(scenario)
    .filter(marker => {
      if (marker.kind === 'comboCooldownControl') return activeOperatorIds.length > 0;
      return marker.kind !== 'pickup' || !automaticPickup;
    })
    .map((marker): ScheduledExternalCombatEventInput => {
      const { frame, kind } = marker;
      if (kind === 'comboCooldownControl')
        return { frame, kind, mode: marker.mode, operatorIds: activeOperatorIds };
      const trackIndex = resolveScenarioMarkerTrack(scenario.tracks, marker.owner);
      const track = scenario.tracks[trackIndex];
      if (!track)
        throw new Error(`interaction marker '${marker.id}' references empty track ${trackIndex}`);
      return kind === 'pickup'
        ? { frame, kind, operatorId: track.id, group: marker.group }
        : { frame, kind, operatorId: track.id };
    })
    .sort((left, right) => left.frame - right.frame);
}

export function compileScenarioMarkerInputs(scenario: ScenarioDocument) {
  const dashes: ScheduledDodgeInput[] = [];
  const successes: ScheduledDodgeInput[] = [];
  for (const marker of dodgeInputs(scenario)) {
    const track = scenario.tracks[marker.trackIndex];
    if (!track)
      throw new Error(`dodge marker '${marker.id}' references empty track ${marker.trackIndex}`);
    const { id: dodgeId, frame, direction } = marker;
    const operatorId = track.id;
    dashes.push({ kind: 'dash', frame, dodgeId, operatorId, direction });
    if (marker.mode.kind === 'perfectDodge') {
      successes.push({
        kind: 'perfectDodgeSuccess',
        frame: resolveDodgeMarkerLastInputFrame(marker),
        dodgeId,
        operatorId,
      });
    }
  }
  // 稳定排序保留同帧声明顺序。同一帧的全部 Dash 都要先于成功事件。
  const dodges = dashes.concat(successes).sort((a, b) => a.frame - b.frame);
  const consumableUses: ScheduledConsumableUseInput[] = [];
  for (const track of scenario.tracks) {
    if (!track) continue;
    for (const use of consumableInputs(scenario, track.id)) {
      if (!track.operator)
        throw new Error(`track '${track.id}' cannot use a consumable without an operator`);
      consumableUses.push({
        frame: use.frame,
        useId: use.id,
        operatorId: track.id,
        consumableId: use.consumableId,
      });
    }
  }
  const switches = controlSwitchInputs(scenario);
  return {
    switches,
    scheduledSwitches: switches.map(marker => ({
      frame: marker.frame,
      operatorId: scenario.tracks[marker.trackIndex]?.id ?? null,
    })),
    consumableUses,
    dodges,
    externalEvents: compileScenarioExternalEventInputs(scenario),
  };
}
