import {
  projectBattleInputFrames,
  type BattleInputFrame,
  type BattleInputRecording,
} from '../../core/input-recording/battleInputRecording';
import type { RecordedSkillButtonEvent } from '../../core/combat/skills/recordedSkillButtons';
import type { RecordedAttackButtonChange } from '../../core/combat/skills/recordedAttackInput';
import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import { COMBAT_FRAMES_PER_SECOND } from '../../core/combat/time/combatClock';
import { MAX_BATTLE_DURATION_FRAMES, type ScenarioDocument } from '../../core/project/schema';
import type { PlayerSkillInput } from '../../core/game-data/operatorDefinition';
import { resolveScenarioInitialFrame } from '../../core/project/skillCastPlacement';
import { CombatInputSchedule, type ScheduledCombatFrameInput } from './combatInputSchedule';
import { assertScenarioSimulationEndFrame } from './runStandardPlayerDamageScenarioSimulation';
import type { ScenarioSimulationService } from './scenarioSimulationService';

interface RecordedPlayerAction {
  readonly operatorId: string;
  readonly frame: number;
  readonly pressIndex: number;
}

export type RecordedControlSwitchAction = RecordedPlayerAction;
export type RecordedJumpAction = RecordedPlayerAction;

export interface RecordedSkillAction extends RecordedPlayerAction {
  readonly action: PlayerSkillInput;
  readonly skillId: string;
  /** 本次录制中独立受理、随后转为下落攻击的跳跃。技能受理时间仍在 frame。 */
  readonly jumpFrame?: number;
}

export function recordedSkillBlockStart(action: RecordedSkillAction): number {
  return action.jumpFrame ?? action.frame;
}

function jumpKey(operatorId: string, frame: number): string {
  return `${frame}:${operatorId}`;
}

export interface RecordedDodgeAction extends RecordedPlayerAction {
  readonly direction: 'forward' | 'backward';
}

export interface RecordedPlayerActions {
  readonly skills: readonly RecordedSkillAction[];
  readonly controlSwitches: readonly RecordedControlSwitchAction[];
  readonly dodges: readonly RecordedDodgeAction[];
  readonly jumps: readonly RecordedJumpAction[];
}

export interface BattleInputReplayOptions {
  readonly fromFrame?: number;
  readonly endFrame?: number;
  /** 保留在重推起点前的连续组成员，起跳帧由其所在方案的时间轴解析。 */
  readonly linkedPlungeStartFrames?: Readonly<Record<string, number>>;
}

/** 在同一逐帧会话中执行手排内容与录制输入，从战斗回执读取实际受理的操作。 */
export function replayBattleInputRecording(
  service: ScenarioSimulationService,
  scenario: ScenarioDocument,
  recording: BattleInputRecording,
  offsetFrames = 0,
  options: BattleInputReplayOptions = {},
) {
  const requested = options.fromFrame ?? 0;
  if (!Number.isSafeInteger(requested) || requested < 0)
    throw new RangeError('重推起点超出时间轴范围');
  const fromFrame = Math.max(requested, scenario.inheritance?.frame ?? 0);
  const request = { ...options, fromFrame };
  const samples = projectBattleInputFrames(recording, COMBAT_FRAMES_PER_SECOND);
  const jumpFrames = new Set(
    samples.filter(sample => sample.jumpPressed).map(sample => sample.frame + offsetFrames),
  );
  const run = (document: ScenarioDocument, pass: ReplayPass) =>
    runRecording(service, document, { recording, samples, offsetFrames }, request, pass);
  const plungeAnchors = new Map<string, number>();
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
          plungeAnchors.set(jumpKey(track.id, start), start);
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
    const probeTracks = scenario.tracks.map(
      track =>
        track && {
          ...track,
          skillCasts: track.skillCasts.map(cast =>
            probeCastIds.has(cast.id)
              ? { ...cast, presentation: { ...cast.presentation, disabled: true } }
              : cast,
          ),
        },
    ) as ScenarioDocument['tracks'];
    const probe = run({ ...scenario, tracks: probeTracks }, { probe: plungeAnchors });
    for (const entry of probe.session.runtime.readHistory().entries()) {
      if (
        entry.event === 'PlayerJumpAccepted' &&
        entry.sourceId &&
        plungeAnchors.has(jumpKey(entry.sourceId, entry.frame))
      ) {
        pairedJumps.add(entry.frame);
      }
    }
    consumed = probe.skills.filter(
      s => s.jumpFrame !== undefined && plungeAnchors.has(jumpKey(s.operatorId, s.jumpFrame)),
    );
  }
  return run(scenario, { consumed, pairedJumps });
}

interface ReplayPass {
  readonly consumed?: readonly RecordedSkillAction[];
  readonly pairedJumps?: ReadonlySet<number>;
  readonly probe?: ReadonlyMap<string, number>;
}

function runRecording(
  service: ScenarioSimulationService,
  scenario: ScenarioDocument,
  {
    recording,
    samples,
    offsetFrames,
  }: {
    recording: BattleInputRecording;
    samples: readonly BattleInputFrame[];
    offsetFrames: number;
  },
  options: BattleInputReplayOptions,
  { consumed = [], pairedJumps, probe }: ReplayPass,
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
  // 继承方案已包含冻结的历史输入；本次从头执行这些输入，恢复分界帧的战斗状态。
  const { inheritance, ...sessionScenario } = scenario;
  const plan = service.compileInputSchedule(sessionScenario);
  const frames = new Map<number, ScheduledCombatFrameInput>(
    plan.inputs.map(input => [input.frame, input]),
  );
  const recordedChanges = new Map<number, RecordedAttackButtonChange[]>();
  const probeFrames = probe && new Set(probe.values());
  const authoredDodgeIds = new Set(
    plan.inputs.flatMap(input => (input.dodges ?? []).map(dodge => dodge.dodgeId)),
  );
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
      frame >= Math.max(0, inheritance?.frame ?? 0) &&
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
  const firstFrame = Math.min(resolveScenarioInitialFrame(scenario), inputs[0]?.frame ?? 0);
  const session = service.createInputCombatSession(sessionScenario, firstFrame, endFrame);
  const schedule = new CombatInputSchedule(session, inputs, plan.groups, plan.customSkillPrograms);
  if (fromFrame > firstFrame)
    schedule.advanceToFrame(Math.min(endFrame, fromFrame - 1), probe ? 'airAttackProbe' : true);
  if (probe) {
    while (
      session.runtime.frame < endFrame &&
      scenario.tracks.some(track => {
        if (!track) return false;
        const start = session.runtime.freeJumpStartFrame(track.id);
        return start !== undefined && probe.has(jumpKey(track.id, start));
      })
    )
      schedule.advanceToFrame(session.runtime.frame + 1);
  } else schedule.advanceToFrame(endFrame);
  const actions = projectRecordedPlayerActions(session.runtime.readHistory().entries());
  if (!probe)
    actions.skills = actions.skills.filter(skill => recordedSkillBlockStart(skill) >= fromFrame);
  actions.jumps = actions.jumps.filter(jump => jump.frame >= fromFrame);
  return { session, ...actions };
}

export function projectRecordedPlayerActions(entries: Iterable<CombatReceiptEntry>) {
  const skills: (RecordedSkillAction & { castId: string })[] = [];
  const controlSwitches: RecordedControlSwitchAction[] = [];
  const dodges: RecordedDodgeAction[] = [];
  const unpairedJumps = new Map<string, RecordedJumpAction>();
  for (const entry of entries) {
    if (
      entry.event !== 'PlayerSkillStarted' &&
      entry.event !== 'PlayerControlSwitchAccepted' &&
      entry.event !== 'PlayerDodgeAccepted' &&
      entry.event !== 'PlayerJumpAccepted'
    )
      continue;
    const pressIndex = entry.data?.pressIndex;
    if (!entry.sourceId || typeof pressIndex !== 'number')
      throw new Error(`录制操作 ${entry.event} 的回执缺少干员或按压来源`);
    const source = { operatorId: entry.sourceId, frame: entry.frame, pressIndex };
    if (entry.event === 'PlayerSkillStarted') {
      const skillId = entry.data?.skillId;
      const action = entry.data?.action;
      const castId = entry.data?.castId;
      if (
        typeof castId !== 'string' ||
        typeof skillId !== 'string' ||
        (action !== 'basicAttack' &&
          action !== 'battleSkill' &&
          action !== 'ultimate' &&
          action !== 'comboSkill')
      )
        throw new Error('录制施放回执缺少技能或输入类型');
      const jumpFrame = entry.data?.jumpFrame;
      // 起跳可能已由手排或固化标记执行，此时只固化剩余的空中普攻。
      const usesRecordedJump =
        typeof jumpFrame === 'number' &&
        unpairedJumps.delete(jumpKey(source.operatorId, jumpFrame));
      skills.push({ ...source, action, skillId, castId, ...(usesRecordedJump && { jumpFrame }) });
    } else if (entry.event === 'PlayerDodgeAccepted') {
      const direction = entry.data?.direction;
      if (direction !== 'forward' && direction !== 'backward')
        throw new Error('录制闪避回执缺少方向');
      dodges.push({ ...source, direction });
    } else if (entry.event === 'PlayerJumpAccepted') {
      unpairedJumps.set(jumpKey(source.operatorId, source.frame), source);
    } else controlSwitches.push(source);
  }
  return { skills, controlSwitches, dodges, jumps: [...unpairedJumps.values()] };
}
