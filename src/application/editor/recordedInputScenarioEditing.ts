import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import { pruneHitOverrides } from '../../core/project/hitOverrides';
import { operatorOwner, type ScenarioMarkerDocument } from '../../core/project/scenarioMarkers';
import {
  MAX_BATTLE_DURATION_FRAMES,
  type ScenarioDocument,
  type TrackIndex,
} from '../../core/project/schema';
import {
  recordedSkillBlockStart,
  type RecordedPlayerActions,
  type RecordedSkillAction,
} from '../simulation/recordedPlayerActions';
import type { BattleInputReplayOptions } from '../simulation/replayBattleInputRecording';

/** 将战斗实际受理的技能写成固定帧块，同时保留当时的玩家操作和该操作选中的技能。 */
export function materializeRecordedSkills(
  scenario: ScenarioDocument,
  actions: readonly RecordedSkillAction[],
  repository: Pick<GameDataRepository, 'getOperator'>,
  allocateCastId: () => string,
): ScenarioDocument {
  const tracks = scenario.tracks.map(track =>
    track ? { ...track, skillCasts: [...track.skillCasts] } : null,
  ) as ScenarioDocument['tracks'];
  for (const action of actions) {
    const track = tracks.find(row => row?.id === action.operatorId);
    const operator = track?.operator && repository.getOperator(track.operator.operatorSlug);
    if (!track || !operator) throw new Error(`找不到录制技能的干员 ${action.operatorId}`);
    const groups = operator.skillGroups.filter(
      group =>
        group.skillIds.includes(action.skillId) ||
        group.variants?.some(variant => variant.skillIds.includes(action.skillId)),
    );
    if (groups.length !== 1) throw new Error(`技能库无法唯一定位录制技能 ${action.skillId}`);
    track.skillCasts.push({
      id: allocateCastId(),
      source: {
        kind: 'operatorSkill',
        skillGroupKey: groups[0]!.key,
        skillKey: action.skillId,
        action: action.action,
      },
      placement: { startFrame: recordedSkillBlockStart(action) },
    });
  }
  return { ...scenario, tracks };
}

interface InferenceOptions {
  offsetFrames: number;
  fromFrame: number;
  castStartFrames?: ReadonlyMap<string, number>;
}

interface PreparedRecordingInference {
  scenario: ScenarioDocument;
  replayOptions: BattleInputReplayOptions;
  offsetFrames: number;
  recording: BattleInputRecording;
}

export function prepareRecordedInputInference(
  scenario: ScenarioDocument,
  recording: BattleInputRecording,
  { offsetFrames, fromFrame: requested, castStartFrames }: InferenceOptions,
): PreparedRecordingInference {
  const fromFrame = Math.max(requested, scenario.inheritance?.frame ?? 0);
  const clearAll = !scenario.inheritance && fromFrame === 0;
  if (!Number.isSafeInteger(offsetFrames) || Math.abs(offsetFrames) > MAX_BATTLE_DURATION_FRAMES)
    throw new RangeError('录制偏移超出时间轴范围');
  const durationFrames = scenario.battle.durationFrames;
  if (!Number.isSafeInteger(requested) || requested < 0 || fromFrame > durationFrames + 1)
    throw new RangeError('重推起点超出时间轴范围');

  const retained = new Set<string>();
  const linkedPlungeStartFrames: Record<string, number> = Object.create(null);
  const tracks = scenario.tracks.map(track => {
    if (!track) return null;
    const kept = clearAll
      ? []
      : track.skillCasts.filter(cast => {
          const start = cast.placement.startFrame ?? castStartFrames?.get(cast.id);
          if (start === undefined) throw new Error(`连续组中技能 ${cast.id} 的当前起点尚未确定`);
          if (start >= fromFrame) return false;
          if (
            cast.placement.afterCastId !== undefined &&
            cast.source.kind === 'operatorSkill' &&
            cast.source.skillGroupKey === 'plungingAttack'
          ) {
            linkedPlungeStartFrames[cast.id] = start;
          }
          return true;
        });
    kept.forEach(cast => retained.add(cast.id));
    return {
      ...track,
      skillCasts: kept.map(cast => {
        const predecessor = cast.placement.afterCastId;
        if (predecessor === undefined || retained.has(predecessor)) return cast;
        return { ...cast, placement: { startFrame: castStartFrames!.get(cast.id)! } };
      }),
    };
  }) as ScenarioDocument['tracks'];
  const markers = scenario.markers.flatMap((marker): ScenarioMarkerDocument[] => {
    if (marker.kind === 'cycleBoundary') return [marker];
    if (clearAll || marker.frame >= fromFrame) return [];
    if (
      marker.kind === 'dodge' &&
      marker.mode.kind === 'perfectDodge' &&
      marker.frame + marker.mode.successDelayFrames >= fromFrame
    )
      return [{ ...marker, mode: { kind: 'dodge' } }];
    return [marker];
  });
  const battle = { ...scenario.battle, durationFrames };
  if (clearAll) {
    delete battle.hitCriticalOverrides;
    delete battle.hitWeaknessBreaks;
  }
  const { inputRecording: _recording, ...plain } = scenario;
  const cleaned = pruneHitOverrides(scenario, {
    ...plain,
    tracks,
    markers,
    battle,
    connections: scenario.connections.filter(
      c => retained.has(c.from.skillCastId) && retained.has(c.to.skillCastId),
    ),
  });
  return {
    scenario: cleaned,
    offsetFrames,
    recording,
    replayOptions: {
      fromFrame,
      endFrame: durationFrames,
      ...(Object.keys(linkedPlungeStartFrames).length && { linkedPlungeStartFrames }),
    },
  };
}

interface RecordingAuthoringOptions {
  repository: Pick<GameDataRepository, 'getOperator'>;
  allocateCastId: () => string;
  allocateMarkerId: (kind: 'controlSwitch' | 'dodge') => string;
}

/** 将实际受理的输入写成普通动作。单独跳跃可从原始按键查看。 */
export function applyRecordedInputInference(
  prepared: PreparedRecordingInference,
  actions: RecordedPlayerActions,
  { repository, allocateCastId, allocateMarkerId }: RecordingAuthoringOptions,
): ScenarioDocument {
  const scenario = materializeRecordedSkills(
    prepared.scenario,
    actions.skills,
    repository,
    allocateCastId,
  );
  const markers = [...scenario.markers];
  function owner(operatorId: string) {
    const index = scenario.tracks.findIndex(track => track?.id === operatorId && track.operator);
    if (index < 0) throw new Error(`找不到录制动作的干员 ${operatorId}`);
    return operatorOwner(scenario, index as TrackIndex);
  }
  for (const action of actions.controlSwitches)
    markers.push({
      kind: 'controlSwitch',
      id: allocateMarkerId('controlSwitch'),
      frame: action.frame,
      owner: owner(action.operatorId),
    });
  for (const action of actions.dodges)
    markers.push({
      kind: 'dodge',
      id: allocateMarkerId('dodge'),
      frame: action.frame,
      owner: owner(action.operatorId),
      direction: action.direction,
      mode: { kind: 'dodge' },
    });
  return {
    ...scenario,
    markers,
    inputRecording: { startFrame: prepared.offsetFrames, recording: prepared.recording },
  };
}
