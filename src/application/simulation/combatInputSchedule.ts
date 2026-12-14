import { firstInputAtOrAfter } from '../../core/combat/runtime/scheduledInputBoundary';
import type {
  CombatFrameInput,
  CombatSkillInputPhase,
} from '../../core/combat/runtime/combatFrameInput';
import {
  CombatInputRuntime,
  type ContinuationPlan,
  type SkillInputGroup,
} from '../../core/combat/runtime/combatInputRuntime';
import type { CombatSkillCastProgram } from '../../core/combat/runtime/combatRuntimeAssembly';
import {
  createCombatInputState,
  type CombatInputRuntimeState,
  type CombatSkillInput,
  type ScheduledSkillInput,
} from '../../core/combat/state/environmentState';
import type { StandardPlayerDamageCombatSession } from './standardPlayerDamageCombatSession';

/** 排程器在指定帧提交的一组人工输入。同帧技能按数组顺序，切人及人工标记保留各自的执行阶段。 */
export interface ScheduledCombatFrameInput extends CombatFrameInput {
  readonly skills?: readonly (CombatSkillInput & Pick<ScheduledSkillInput, 'declarationOrder'>)[];
  readonly frame: number;
}

const scheduleRestoration = Symbol('combat input schedule restoration');
interface SavedSchedule {
  readonly continuationPlan?: ContinuationPlan;
  readonly forkSession: () => StandardPlayerDamageCombatSession;
  readonly inputs: readonly ScheduledCombatFrameInput[];
  readonly groups: readonly SkillInputGroup[];
  readonly customSkillPrograms: readonly CombatSkillCastProgram[];
  readonly inputBoundary: number;
  readonly skills: CombatInputRuntimeState | undefined;
}
interface ScheduleRestoration {
  readonly [scheduleRestoration]: Pick<SavedSchedule, 'skills'>;
}

/**
 * 一个试跑分支的人工输入驱动。战斗只接收当前帧，不持有未来排程。
 * 延长观察直接继续当前分支；回退后重建驱动，禁止沿用旧候选游标。
 */
export class CombatInputSchedule {
  readonly #inputs: readonly ScheduledCombatFrameInput[];
  readonly #generation: number;
  #expectedFrame: number;
  #expectedInitialInputPending: boolean;
  #nextIndex = 0;
  readonly #groups: readonly SkillInputGroup[];
  readonly #customSkillProgramsByCastId: ReadonlyMap<string, CombatSkillCastProgram>;
  readonly #continuationPlan?: ContinuationPlan;
  #skills: CombatInputRuntime | undefined;
  #phase: CombatSkillInputPhase | undefined;

  constructor(
    readonly session: StandardPlayerDamageCombatSession,
    inputs: readonly ScheduledCombatFrameInput[],
    groups: readonly SkillInputGroup[] = [],
    customSkillPrograms: readonly CombatSkillCastProgram[] = [],
    restoration?: ScheduleRestoration,
    plan?: ContinuationPlan,
  ) {
    const restored = restoration?.[scheduleRestoration];
    if (restoration !== undefined && restored === undefined) {
      throw new Error('input schedule restoration requires an owned checkpoint');
    }
    if (
      (session.compiled.inputs?.length ?? 0) > 0 ||
      (session.compiled.externalEvents?.length ?? 0) > 0 ||
      (session.compiled.skillInputGroups?.length ?? 0) > 0 ||
      session.compiled.continuationPlan !== undefined
    ) {
      throw new Error('candidate schedule requires a session without prearranged inputs');
    }
    const boundary = session.runtime.frame + (session.runtime.initialInputPending ? 0 : 1);
    validateFrames(inputs, restored ? Number.NEGATIVE_INFINITY : boundary);
    const continuationPlan = plan && structuredClone(plan);
    this.#continuationPlan = continuationPlan;
    this.#inputs = structuredClone(inputs);
    this.#groups = structuredClone(groups);
    const scheduledSkills = new Map(
      customSkillPrograms.length === 0
        ? []
        : this.#inputs.flatMap(input =>
            (input.skills ?? []).flatMap(skill =>
              skill.castId === undefined ? [] : [[skill.castId, skill] as const],
            ),
          ),
    );
    const programsByCastId = new Map<string, CombatSkillCastProgram>();
    for (const binding of customSkillPrograms) {
      const skill = scheduledSkills.get(binding.castId);
      if (skill === undefined) {
        throw new Error(`skill program '${binding.castId}' has no scheduled input`);
      }
      if (
        binding.program.operatorId !== skill.operatorId ||
        binding.program.skillId !== skill.skillId
      ) {
        throw new Error(`skill program '${binding.castId}' does not match its scheduled input`);
      }
      if (programsByCastId.has(binding.castId)) {
        throw new Error(`duplicate scheduled skill program '${binding.castId}'`);
      }
      programsByCastId.set(binding.castId, binding);
    }
    this.#customSkillProgramsByCastId = programsByCastId;
    this.#nextIndex = firstInputAtOrAfter(this.#inputs, boundary);
    this.#generation = session.runtime.generation;
    this.#expectedFrame = session.runtime.frame;
    this.#expectedInitialInputPending = session.runtime.initialInputPending;
    if (groups.length > 0 || continuationPlan !== undefined) {
      const requirePhase = () => {
        if (this.#phase === undefined)
          throw new Error('skill schedule requires the current input phase');
        return this.#phase;
      };
      this.#skills = new CombatInputRuntime({
        inputBoundary: boundary,
        clock: {
          get frame() {
            return session.runtime.frame;
          },
        },
        inputs: this.#inputs.flatMap(input =>
          (input.skills ?? []).map(skill => ({ ...skill, frame: input.frame })),
        ),
        execution: {
          submit: (input, frame) => this.#submitSkill(requirePhase(), input, frame),
          groupBlocked: input => requirePhase().groupBlocked(input),
        },
        skillInputGroups: {
          groups: this.#groups,
          canContinue: previous => requirePhase().canContinue(previous),
        },
        ...(continuationPlan && {
          continuationPlan: {
            ...continuationPlan,
            resolve: (input, previous) =>
              requirePhase().resolveContinuation(input, previous, continuationPlan),
          },
        }),
        ...(restored?.skills === undefined ? {} : { restoredState: restored.skills }),
      });
    }
  }

  save(): CombatInputScheduleCheckpoint {
    this.#assertCurrent();
    return new CombatInputScheduleCheckpoint({
      forkSession: this.session.captureFork(),
      continuationPlan: this.#continuationPlan,
      inputBoundary: this.#expectedFrame + (this.#expectedInitialInputPending ? 0 : 1),
      skills: this.#skills === undefined ? undefined : structuredClone(this.#skills.runtimeState),
      inputs: this.#inputs,
      groups: this.#groups,
      customSkillPrograms: [...this.#customSkillProgramsByCastId.values()],
    });
  }

  #frameInput(input?: ScheduledCombatFrameInput): CombatFrameInput {
    if (this.#skills === undefined && this.#customSkillProgramsByCastId.size === 0)
      return input ?? {};
    return {
      ...input,
      skills: phase => {
        if (this.#skills === undefined) {
          for (const skill of input?.skills ?? []) {
            this.#submitSkill(phase, { ...skill, frame: input!.frame }, input!.frame);
          }
        } else {
          this.#phase = phase;
          try {
            this.#skills.applyCurrentFrame();
          } finally {
            this.#phase = undefined;
          }
        }
      },
    };
  }

  #submitSkill(
    phase: CombatSkillInputPhase,
    input: ScheduledSkillInput,
    actualFrame: number,
  ): boolean {
    if (input.castId !== undefined) {
      const binding = this.#customSkillProgramsByCastId.get(input.castId);
      if (binding !== undefined) return phase.submit(input, actualFrame, binding);
    }
    return phase.submit(input, actualFrame);
  }

  #assertCurrent(): void {
    const runtime = this.session.runtime;
    if (runtime.generation !== this.#generation) {
      throw new Error('candidate schedule belongs to a previous combat generation');
    }
    if (
      runtime.frame !== this.#expectedFrame ||
      runtime.initialInputPending !== this.#expectedInitialInputPending
    ) {
      throw new Error('combat session advanced outside its candidate schedule');
    }
  }

  advanceToFrame(endFrame: number, replayPrefix?: CombatFrameInput['replayPrefix']): void {
    const runtime = this.session.runtime;
    this.#assertCurrent();
    if (!Number.isSafeInteger(endFrame) || endFrame < runtime.frame) {
      throw new RangeError('candidate end frame must be at or after the current frame');
    }
    const frameInput = (input?: ScheduledCombatFrameInput) => {
      const submitted = this.#frameInput(input);
      return !replayPrefix
        ? submitted
        : {
            ...submitted,
            replayPrefix,
          };
    };
    if (runtime.initialInputPending) {
      const input = this.#inputs[this.#nextIndex];
      runtime.applyInitialInput(frameInput(input?.frame === runtime.frame ? input : undefined));
      if (input?.frame === runtime.frame) this.#nextIndex += 1;
    }
    if (this.#skills !== undefined || replayPrefix) {
      while (runtime.frame < endFrame) {
        const input = this.#inputs[this.#nextIndex];
        const due = input?.frame === runtime.frame + 1;
        runtime.advanceInputFrame(frameInput(due ? input : undefined));
        if (due) this.#nextIndex += 1;
      }
    }
    while (this.#nextIndex < this.#inputs.length) {
      const input = this.#inputs[this.#nextIndex]!;
      if (input.frame > endFrame) break;
      this.session.advanceToFrame(input.frame - 1);
      runtime.advanceInputFrame(this.#frameInput(input));
      this.#nextIndex += 1;
    }
    this.session.advanceToFrame(endFrame);
    this.#expectedFrame = runtime.frame;
    this.#expectedInitialInputPending = runtime.initialInputPending;
  }
}

/** 排程切面独立于原会话。声明只读共享，分支各自恢复战斗和接续游标。 */
class CombatInputScheduleCheckpoint {
  readonly #saved: SavedSchedule;

  constructor(saved: SavedSchedule) {
    this.#saved = saved;
  }

  /** 保留已有排程，可在保存点之后追加输入。 */
  fork(
    additions: readonly ScheduledCombatFrameInput[] = [],
    addedGroups: readonly SkillInputGroup[] = [],
    addedCustomSkillPrograms: readonly CombatSkillCastProgram[] = [],
  ): CombatInputSchedule {
    return this.#resume(
      'append',
      additions,
      addedGroups,
      addedCustomSkillPrograms,
      this.#saved.continuationPlan,
    );
  }

  /** 只替换未提交的输入。已启动或已停止的连续组保留原定义和游标。 */
  replaceFuture(
    inputs: readonly ScheduledCombatFrameInput[],
    groups: readonly SkillInputGroup[] = [],
    customSkillPrograms: readonly CombatSkillCastProgram[] = [],
    continuationPlan?: ContinuationPlan,
  ): CombatInputSchedule {
    return this.#resume('replace', inputs, groups, customSkillPrograms, continuationPlan);
  }

  #resume(
    mode: 'append' | 'replace',
    additions: readonly ScheduledCombatFrameInput[],
    addedGroups: readonly SkillInputGroup[],
    addedPrograms: readonly CombatSkillCastProgram[],
    continuationPlan?: ContinuationPlan,
  ): CombatInputSchedule {
    const saved = this.#saved;
    validateFrames(additions, saved.inputBoundary);
    const retained =
      mode === 'append'
        ? saved.inputs
        : saved.inputs.slice(0, firstInputAtOrAfter(saved.inputs, saved.inputBoundary));
    const retainedIds = new Set<string>();
    for (const input of retained)
      for (const skill of input.skills ?? [])
        if (skill.castId !== undefined) retainedIds.add(skill.castId);

    const groups: SkillInputGroup[] = [];
    const cursors: CombatInputRuntimeState['groups'] = [];
    saved.groups.forEach((group, i) => {
      const cursor = saved.skills!.groups[i]!;
      if (
        mode === 'replace' &&
        cursor.nextIndex === 0 &&
        cursor.previous === null &&
        !cursor.stopped
      )
        return;
      groups.push(group);
      cursors.push(cursor);
      for (const id of group.castIds) retainedIds.add(id);
    });

    const addedIds = new Set<string>();
    for (const input of additions)
      for (const { castId } of input.skills ?? []) {
        if (castId === undefined) continue;
        if (retainedIds.has(castId) || addedIds.has(castId))
          throw new Error(`added cast '${castId}' must have a new identity`);
        addedIds.add(castId);
      }
    const anchors = new Set(groups.map(group => group.anchorCastId));
    for (const group of addedGroups) {
      if (anchors.has(group.anchorCastId) || group.castIds.some(id => !addedIds.has(id)))
        throw new Error('added groups must contain only new casts and have new anchors');
      anchors.add(group.anchorCastId);
    }

    const inputs =
      mode === 'append' ? appendInputs(retained, additions) : [...retained, ...additions];
    const programs = saved.customSkillPrograms.filter(binding => retainedIds.has(binding.castId));
    const addedState = createCombatInputState(addedGroups);
    const skills = {
      continuation:
        mode === 'append' && saved.skills
          ? structuredClone(saved.skills.continuation)
          : addedState.continuation,
      groups: [...structuredClone(cursors), ...addedState.groups],
    };
    return new CombatInputSchedule(
      saved.forkSession(),
      inputs,
      [...groups, ...addedGroups],
      [...programs, ...addedPrograms],
      { [scheduleRestoration]: { skills } },
      continuationPlan,
    );
  }
}

export type { CombatInputScheduleCheckpoint };

function validateFrames(inputs: readonly ScheduledCombatFrameInput[], boundary: number): void {
  let previous = boundary - 1;
  for (const { frame } of inputs) {
    if (!Number.isSafeInteger(frame) || frame <= previous)
      throw new RangeError(
        'candidate frames must be ordered, unique and after the saved input boundary',
      );
    previous = frame;
  }
}

function appendInputs(
  inputs: readonly ScheduledCombatFrameInput[],
  additions: readonly ScheduledCombatFrameInput[],
): readonly ScheduledCombatFrameInput[] {
  // 新增操作排在既有声明之后；不能以调用方的排序号插到既有同帧操作之前。
  if (additions.length === 0) return inputs;
  const existingSkills = inputs.flatMap(input => input.skills ?? []);
  let order =
    existingSkills.reduce(
      (max, skill, index) => Math.max(max, skill.declarationOrder ?? index),
      -1,
    ) + 1;
  const frames = new Map(inputs.map(input => [input.frame, input]));
  for (const input of additions) {
    const existing = frames.get(input.frame);
    frames.set(input.frame, {
      ...existing,
      ...input,
      ...(input.controlledOperatorId === undefined && existing?.controlledOperatorId !== undefined
        ? { controlledOperatorId: existing.controlledOperatorId }
        : {}),
      skills: [
        ...(existing?.skills ?? []),
        ...(input.skills ?? []).map(skill => ({ ...skill, declarationOrder: order++ })),
      ],
      consumableUses: [...(existing?.consumableUses ?? []), ...(input.consumableUses ?? [])],
      externalEvents: [...(existing?.externalEvents ?? []), ...(input.externalEvents ?? [])],
    });
  }
  return [...frames.values()].sort((left, right) => left.frame - right.frame);
}
