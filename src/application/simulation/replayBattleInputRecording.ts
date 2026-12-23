import { mapSkillCasts } from '../../core/project/scenarioTracks';
import {
  projectBattleInputFrames,
  type BattleInputFrame,
  type BattleInputRecording,
} from '../../core/input-recording/battleInputRecording';
import { COMBAT_FRAMES_PER_SECOND } from '../../core/combat/time/combatClock';
import { MAX_BATTLE_DURATION_FRAMES, type ScenarioDocument } from '../../core/project/schema';
import { markersOfKind } from '../../core/project/scenarioMarkers';
import type { CombatReceiptView } from '../../core/combat/receipt/combatReceiptHistory';
import { assertScenarioSimulationEndFrame } from './scenarioSimulationInputs';
import {
  jumpKey,
  projectRecordedPlayerActions,
  recordedSkillBlockStart,
  type RecordedSkillAction,
} from './recordedPlayerActions';

export interface BattleInputReplayOptions {
  readonly fromFrame?: number;
  readonly endFrame?: number;
  /** 保留在重推起点前的连续组成员，起跳帧由其所在方案的时间轴解析。 */
  readonly linkedPlungeStartFrames?: Readonly<Record<string, number>>;
}

type RecordedSkillButtonEvent = { readonly pressIndex: number; readonly timeUs: number } & (
  | { readonly kind: 'press' | 'release' | 'cancel' | 'ultimate'; readonly operatorId: string }
  | { readonly kind: 'combo' }
);
type RecordedAttackButtonChange =
  { readonly kind: 'press'; readonly pressIndex: number } | { readonly kind: 'release' | 'reset' };

interface RecordedFrame {
  readonly frame: number;
  readonly recordedJump?: { readonly pressIndex: number };
  readonly attackButtonChanges?: readonly RecordedAttackButtonChange[];
  /** 已由重推起点之前的下落攻击消费的按压。 */
  readonly consumedAttackPresses?: readonly number[];
  readonly skillButtonEvents?: readonly RecordedSkillButtonEvent[];
  /** 键位映射指向的队员。本帧至多受理一次，pressIndex 指向实际按下的采样。 */
  readonly recordedControlSwitch?: (
    { readonly operatorId: string } | { readonly rotation: readonly string[] }
  ) & { readonly pressIndex: number };
  readonly recordedDodge?: {
    readonly dodgeId: string;
    readonly pressIndex: number;
    readonly hasMovementInput: boolean;
  };
}

export interface RecordingPass {
  readonly scenario: ScenarioDocument;
  readonly inputs: readonly RecordedFrame[];
  readonly fromFrame: number;
  readonly endFrame: number;
  readonly probe?: ReadonlyMap<string, { operatorId: string; frame: number }>;
}

/** 采样和裁剪只处理录制的边沿输入，手排技能和标记由战斗程序统一调度。 */
export function projectBattleInputRecording(
  scenario: ScenarioDocument,
  recording: BattleInputRecording,
  offsetFrames: number,
  options: BattleInputReplayOptions,
  execute: (pass: RecordingPass) => CombatReceiptView,
) {
  if (!Number.isSafeInteger(offsetFrames) || Math.abs(offsetFrames) > MAX_BATTLE_DURATION_FRAMES)
    throw new RangeError('录制偏移超出时间轴范围');
  const endFrame = options.endFrame ?? scenario.battle.durationFrames;
  assertScenarioSimulationEndFrame(scenario, endFrame);
  const fromFrame = options.fromFrame ?? 0;
  if (
    !Number.isSafeInteger(fromFrame) ||
    fromFrame < 0 ||
    fromFrame > scenario.battle.durationFrames + 1
  )
    throw new RangeError('重推起点超出时间轴范围');
  const samples = projectBattleInputFrames(recording, COMBAT_FRAMES_PER_SECOND);
  const jumpFrames = new Set(
    samples.filter(sample => sample.jumpPressed).map(sample => sample.frame + offsetFrames),
  );
  const run = (document: ScenarioDocument, pass: ReplayPass) => {
    const request = prepareRecording(
      document,
      { recording, samples, offsetFrames, fromFrame, endFrame },
      pass,
    );
    const history = execute(request);
    const actions = projectRecordedPlayerActions(history);
    if (!pass.probe)
      actions.skills = actions.skills.filter(skill => recordedSkillBlockStart(skill) >= fromFrame);
    actions.jumps = actions.jumps.filter(jump => jump.frame >= fromFrame);
    return { history, actions };
  };
  const plungeAnchors = new Map<string, { operatorId: string; frame: number }>();
  const probeCastIds = new Set<string>();
  if (fromFrame > 0) {
    for (const track of scenario.tracks) {
      if (!track) continue;
      for (const cast of track.skillCasts) {
        const start = cast.placement.startFrame ?? options.linkedPlungeStartFrames?.[cast.id];
        if (
          start !== undefined &&
          start < fromFrame &&
          jumpFrames.has(start) &&
          !cast.presentation?.disabled &&
          cast.source.kind === 'operatorSkill' &&
          cast.source.skillGroupKey === 'plungingAttack'
        ) {
          plungeAnchors.set(jumpKey(track.id, start), { operatorId: track.id, frame: start });
          probeCastIds.add(cast.id);
        }
      }
    }
  }
  // 下落块已包含起跳，但空中按下可能在重推起点之后。移开这些块，复用当前阵容与手排前缀
  // 逐帧运行到起点；若仍在对应的自由跳跃中，仅继续到它接入普攻或落地。
  let consumed: readonly RecordedSkillAction[] = [];
  const pairedJumps = new Set<number>();
  if (plungeAnchors.size) {
    const probeScenario = mapSkillCasts(scenario, cast =>
      probeCastIds.has(cast.id)
        ? { ...cast, presentation: { ...cast.presentation, disabled: true } }
        : cast,
    );
    const probe = run(probeScenario, { probe: plungeAnchors });
    for (const entry of probe.history) {
      if (
        entry.event === 'PlayerJumpAccepted' &&
        entry.sourceId &&
        plungeAnchors.has(jumpKey(entry.sourceId, entry.frame))
      ) {
        pairedJumps.add(entry.frame);
      }
    }
    consumed = probe.actions.skills.filter(
      s => s.jumpFrame !== undefined && plungeAnchors.has(jumpKey(s.operatorId, s.jumpFrame)),
    );
  }
  return run(scenario, { consumed, pairedJumps }).actions;
}

interface ReplayPass {
  readonly consumed?: readonly RecordedSkillAction[];
  readonly pairedJumps?: ReadonlySet<number>;
  readonly probe?: RecordingPass['probe'];
}

function prepareRecording(
  scenario: ScenarioDocument,
  {
    recording,
    samples,
    offsetFrames,
    fromFrame,
    endFrame,
  }: {
    recording: BattleInputRecording;
    samples: readonly BattleInputFrame[];
    offsetFrames: number;
    fromFrame: number;
    endFrame: number;
  },
  { consumed = [], pairedJumps, probe }: ReplayPass,
): RecordingPass {
  const frames = new Map<number, RecordedFrame>();
  const recordedChanges = new Map<number, RecordedAttackButtonChange[]>();
  const probeFrames = probe && new Set(Array.from(probe.values(), jump => jump.frame));
  const authoredDodgeIds = new Set(markersOfKind(scenario, 'dodge').map(marker => marker.id));
  function append(frame: number, change: RecordedAttackButtonChange) {
    const changes = recordedChanges.get(frame);
    if (changes) changes.push(change);
    else recordedChanges.set(frame, [change]);
  }
  let croppedAttack: number | undefined;
  const croppedSlots = new Map<number, number>();
  for (const sample of samples) {
    const frame = sample.frame + offsetFrames;
    if (frame > endFrame) break;
    if (frame < 0) {
      // 负偏移剪掉战斗前的点击，只带入仍按住的物理控件。
      if (sample.attack)
        croppedAttack = sample.attack.pressed ? (sample.sampleIndex ?? undefined) : undefined;
      for (const change of sample.slotSkillChanges ?? []) {
        if (change.kind === 'press') croppedSlots.set(change.trackIndex, change.pressIndex);
        else croppedSlots.delete(change.trackIndex);
      }
      continue;
    }
    const canCast = frame >= fromFrame;
    if (sample.slotSkillChanges?.length || sample.ultimateRequests?.length || sample.comboPressed) {
      const timeUs =
        (sample.sampleIndex === null
          ? recording.durationUs
          : recording.samples[sample.sampleIndex]!.timeUs) +
        (offsetFrames * 1e6) / COMBAT_FRAMES_PER_SECOND;
      const events: RecordedSkillButtonEvent[] = [];
      for (const change of sample.slotSkillChanges ?? []) {
        const track = scenario.tracks[change.trackIndex];
        if (track?.operator)
          events.push({
            kind: change.kind,
            operatorId: track.id,
            pressIndex: change.pressIndex,
            timeUs,
          });
      }
      for (const request of sample.ultimateRequests ?? []) {
        const track = scenario.tracks[request.trackIndex];
        if (track?.operator)
          events.push({
            kind: 'ultimate',
            operatorId: track.id,
            pressIndex: request.pressIndex,
            timeUs,
          });
      }
      if (canCast && sample.comboPressed && sample.sampleIndex !== null)
        events.push({ kind: 'combo', pressIndex: sample.sampleIndex, timeUs });
      if (events.length > 0) {
        const previous = frames.get(frame);
        frames.set(frame, {
          ...previous,
          frame,
          skillButtonEvents: [...(previous?.skillButtonEvents ?? []), ...events],
        });
      }
    }
    if (sample.attack) {
      if (sample.attack.pressed && sample.sampleIndex !== null) {
        append(frame, { kind: 'press', pressIndex: sample.sampleIndex });
      } else if (!sample.attack.pressed) {
        append(frame, { kind: sample.attack.reset ? 'reset' : 'release' });
      }
    }
    if (sample.sampleIndex === null) continue;
    if (
      sample.jumpPressed &&
      (!probeFrames || probeFrames.has(frame)) &&
      !pairedJumps?.has(frame) &&
      !frames.get(frame)?.recordedJump
    ) {
      frames.set(frame, {
        ...frames.get(frame),
        frame,
        recordedJump: { pressIndex: sample.sampleIndex },
      });
    }
    if (!canCast) continue;
    if (sample.dodgePressed && !frames.get(frame)?.recordedDodge) {
      let dodgeId = `recorded-dodge:${sample.sampleIndex}`;
      while (authoredDodgeIds.has(dodgeId)) dodgeId += ':';
      frames.set(frame, {
        ...frames.get(frame),
        frame,
        recordedDodge: {
          dodgeId,
          pressIndex: sample.sampleIndex,
          hasMovementInput: sample.hasMovementInput === true,
        },
      });
    }
    if (!sample.switchRequests) continue;
    // 同帧的最后一次点击覆盖此前请求；同一采样指向不同位置时无法确定目标。
    const lastClick = sample.switchRequests.at(-1);
    const click = sample.switchRequests.every(r => r.trackIndex === lastClick?.trackIndex)
      ? lastClick
      : undefined;
    const track =
      click && click.trackIndex !== 'next' ? scenario.tracks[click.trackIndex] : undefined;
    const target =
      click?.trackIndex === 'next'
        ? { rotation: scenario.tracks.flatMap(t => (t?.operator ? [t.id] : [])) }
        : track?.operator
          ? { operatorId: track.id }
          : undefined;
    const previous = frames.get(frame);
    if (click && target) {
      frames.set(frame, {
        ...previous,
        frame,
        recordedControlSwitch: { ...target, pressIndex: click.pressIndex },
      });
    } else if (previous?.recordedControlSwitch) {
      const { recordedControlSwitch: _superseded, ...rest } = previous;
      frames.set(frame, rest);
    }
  }
  if (croppedAttack !== undefined)
    recordedChanges.set(0, [
      { kind: 'press', pressIndex: croppedAttack },
      ...(recordedChanges.get(0) ?? []),
    ]);
  if (croppedSlots.size) {
    const held: RecordedSkillButtonEvent[] = [];
    for (const [slot, pressIndex] of croppedSlots) {
      const track = scenario.tracks[slot];
      if (track?.operator)
        held.push({ kind: 'press', operatorId: track.id, pressIndex, timeUs: 0 });
    }
    const zero = frames.get(0);
    frames.set(0, {
      ...zero,
      frame: 0,
      skillButtonEvents: [...held, ...(zero?.skillButtonEvents ?? [])],
    });
  }
  for (const [frame, attackButtonChanges] of recordedChanges) {
    frames.set(frame, { ...frames.get(frame), frame, attackButtonChanges });
  }
  for (const skill of consumed) {
    // 保留的下落块或移到前半段的动作已消费此按压。按住仍能在下一帧继续攻击。
    for (let frame = fromFrame; frame <= Math.min(endFrame, skill.frame); frame++) {
      const input = frames.get(frame);
      frames.set(frame, {
        ...input,
        frame,
        consumedAttackPresses: [...(input?.consumedAttackPresses ?? []), skill.pressIndex],
      });
    }
  }
  const inputs = [...frames.values()].sort((a, b) => a.frame - b.frame);
  return { scenario, inputs, fromFrame, endFrame, probe };
}
