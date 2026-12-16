import { hasScheduledInputs } from '../../core/combat/runtime/scheduledMarkerInputs';
import { firstInputAtOrAfter } from '../../core/combat/runtime/scheduledInputBoundary';
import type { CombatFrameInput } from '../../core/combat/runtime/combatFrameInput';
import {
  CombatInputRuntime,
  type ContinuationPlan,
  type SkillInputGroup,
} from '../../core/combat/runtime/combatInputRuntime';
import type { CombatSkillCastProgram } from '../../core/combat/runtime/combatRuntimeProgram';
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

export interface CombatInputPlan {
  readonly inputs: readonly ScheduledCombatFrameInput[];
  readonly groups?: readonly SkillInputGroup[];
  readonly customSkillPrograms?: readonly CombatSkillCastProgram[];
  readonly continuationPlan?: ContinuationPlan;
}

// 普通输入和接续定义由排程器持有快照，已编译的只读技能程序按引用共享。
function ownPlan({
  inputs,
  groups = [],
  continuationPlan,
  customSkillPrograms = [],
}: CombatInputPlan) {
  return {
    ...structuredClone({ inputs, groups, continuationPlan }),
    customSkillPrograms: [...customSkillPrograms],
  };
}

const scheduleRestoration = Symbol('combat input schedule restoration');
interface SavedSchedule {
  readonly plan: ReturnType<typeof ownPlan>;
  readonly forkSession: () => StandardPlayerDamageCombatSession;
  readonly inputBoundary: number;
  readonly skills?: CombatInputRuntimeState;
}

/**
 * 一个试跑分支的人工输入驱动。战斗只接收当前帧，不持有未来排程。
 * 延长观察直接继续当前分支；回退后重建驱动，禁止沿用旧候选游标。
 */
export class CombatInputSchedule {
  readonly #plan: SavedSchedule['plan'];
  readonly #generation: number;
  #inputBoundary: number;
  #nextIndex: number;
  readonly #customSkillProgramsByCastId = new Map<string, CombatSkillCastProgram>();
  readonly #skills?: CombatInputRuntime;

  constructor(
    readonly session: StandardPlayerDamageCombatSession,
    source:
      | CombatInputPlan
      | { readonly [scheduleRestoration]: Pick<SavedSchedule, 'plan' | 'skills'> } = { inputs: [] },
  ) {
    if (hasScheduledInputs(session.compiled)) {
      throw new Error('candidate schedule requires a session without prearranged inputs');
    }
    const boundary = session.runtime.nextInputFrame;
    let restoredState: CombatInputRuntimeState | undefined;
    if (scheduleRestoration in source) {
      this.#plan = source[scheduleRestoration].plan;
      restoredState = source[scheduleRestoration].skills;
    } else {
      validateFrames(source.inputs, boundary);
      this.#plan = ownPlan(source);
    }
    const { inputs, groups, continuationPlan, customSkillPrograms } = this.#plan;
    const scheduledSkills = new Map<string, CombatSkillInput>();
    if (customSkillPrograms.length) {
      for (const input of inputs)
        for (const skill of input.skills ?? [])
          if (skill.castId !== undefined) scheduledSkills.set(skill.castId, skill);
    }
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
      if (this.#customSkillProgramsByCastId.has(binding.castId)) {
        throw new Error(`duplicate scheduled skill program '${binding.castId}'`);
      }
      this.#customSkillProgramsByCastId.set(binding.castId, binding);
    }
    this.#nextIndex = firstInputAtOrAfter(inputs, boundary);
    this.#generation = session.runtime.generation;
    this.#inputBoundary = boundary;
    if (groups.length || continuationPlan || this.#customSkillProgramsByCastId.size) {
      this.#skills = new CombatInputRuntime({
        currentFrame: session.runtime.frame,
        inputBoundary: boundary,
        inputs: inputs.flatMap(input =>
          (input.skills ?? []).map(skill => ({ ...skill, frame: input.frame })),
        ),
        skillInputGroups: groups,
        continuationPlan,
        restoredState,
      });
    }
  }

  save(): CombatInputScheduleCheckpoint {
    this.#assertCurrent();
    return new CombatInputScheduleCheckpoint({
      forkSession: this.session.captureFork(),
      plan: this.#plan,
      inputBoundary: this.#inputBoundary,
      skills: this.#skills && structuredClone(this.#skills.runtimeState),
    });
  }

  #frameInput(input?: ScheduledCombatFrameInput): CombatFrameInput {
    const schedule = this.#skills;
    if (!schedule) return input ?? {};
    const programs = this.#customSkillProgramsByCastId;
    return {
      ...input,
      skills: phase =>
        schedule.applyCurrentFrame(
          programs.size === 0
            ? phase
            : {
                ...phase,
                submit: (skill, frame) =>
                  phase.submit(
                    skill,
                    frame,
                    skill.castId === undefined ? undefined : programs.get(skill.castId),
                  ),
              },
        ),
    };
  }

  #assertCurrent(): void {
    const runtime = this.session.runtime;
    if (runtime.generation !== this.#generation) {
      throw new Error('candidate schedule belongs to a previous combat generation');
    }
    if (runtime.nextInputFrame !== this.#inputBoundary) {
      throw new Error('combat session advanced outside its candidate schedule');
    }
  }

  advanceToFrame(endFrame: number, replayPrefix?: CombatFrameInput['replayPrefix']): void {
    const runtime = this.session.runtime;
    this.#assertCurrent();
    if (!Number.isSafeInteger(endFrame) || endFrame < runtime.frame) {
      throw new RangeError('candidate end frame must be at or after the current frame');
    }
    const { inputs } = this.#plan;
    const frameInput = (input?: ScheduledCombatFrameInput) => {
      const submitted = this.#frameInput(input);
      return replayPrefix ? { ...submitted, replayPrefix } : submitted;
    };
    if (runtime.initialInputPending) {
      const input = inputs[this.#nextIndex];
      runtime.applyInitialInput(frameInput(input?.frame === runtime.frame ? input : undefined));
      if (input?.frame === runtime.frame) this.#nextIndex += 1;
    }
    while (runtime.frame < endFrame) {
      const input = inputs[this.#nextIndex];
      const due = input?.frame === runtime.frame + 1;
      if (!due && !replayPrefix && !this.#skills?.hasPendingContinuation) {
        // 无需提交输入的区间仍逐帧推进战斗、长按和预输入，不为每帧构建接续回调。
        this.session.advanceToFrame(Math.min(endFrame, (input?.frame ?? Infinity) - 1));
        continue;
      }
      runtime.advanceInputFrame(frameInput(due ? input : undefined));
      if (due) this.#nextIndex += 1;
    }
    this.#inputBoundary = runtime.nextInputFrame;
  }
}

/** 排程切面独立于原会话。声明只读共享，分支各自恢复战斗和接续游标。 */
class CombatInputScheduleCheckpoint {
  readonly #saved: SavedSchedule;

  constructor(saved: SavedSchedule) {
    this.#saved = saved;
  }

  /** 保留已有排程，可在保存点之后追加输入。 */
  fork(additions?: Omit<CombatInputPlan, 'continuationPlan'>): CombatInputSchedule {
    if (additions) return this.#resume('append', additions);
    const { plan, skills, forkSession } = this.#saved;
    return new CombatInputSchedule(forkSession(), {
      [scheduleRestoration]: { plan, skills: structuredClone(skills) },
    });
  }

  /** 只替换未提交的输入。已启动或已停止的连续组保留原定义和游标。 */
  replaceFuture(plan: CombatInputPlan): CombatInputSchedule {
    return this.#resume('replace', plan);
  }

  #resume(mode: 'append' | 'replace', plan: CombatInputPlan): CombatInputSchedule {
    const saved = this.#saved;
    validateFrames(plan.inputs, saved.inputBoundary);
    const {
      inputs: additions,
      groups: addedGroups,
      customSkillPrograms: addedPrograms,
      continuationPlan,
    } = ownPlan(plan);
    const retained =
      mode === 'append'
        ? saved.plan.inputs
        : saved.plan.inputs.slice(0, firstInputAtOrAfter(saved.plan.inputs, saved.inputBoundary));
    const retainedIds = new Set<string>();
    for (const input of retained)
      for (const skill of input.skills ?? [])
        if (skill.castId !== undefined) retainedIds.add(skill.castId);

    const groups: SkillInputGroup[] = [];
    const cursors: CombatInputRuntimeState['groups'] = [];
    saved.plan.groups.forEach((group, i) => {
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
    const programs = saved.plan.customSkillPrograms.filter(binding =>
      retainedIds.has(binding.castId),
    );
    const addedState = createCombatInputState(addedGroups);
    const skills = {
      continuation:
        mode === 'append' && saved.skills
          ? structuredClone(saved.skills.continuation)
          : addedState.continuation,
      groups: [...structuredClone(cursors), ...addedState.groups],
    };
    const next = {
      inputs,
      groups: [...groups, ...addedGroups],
      customSkillPrograms: [...programs, ...addedPrograms],
      continuationPlan: mode === 'append' ? saved.plan.continuationPlan : continuationPlan,
    };
    return new CombatInputSchedule(saved.forkSession(), {
      [scheduleRestoration]: { plan: next, skills },
    });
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

function appendList<T>(existing?: readonly T[], addition?: readonly T[]) {
  return existing && addition ? [...existing, ...addition] : (existing ?? addition);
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
      controlledOperatorId:
        input.controlledOperatorId === undefined
          ? existing?.controlledOperatorId
          : input.controlledOperatorId,
      skills: appendList(
        existing?.skills,
        input.skills?.map(skill => ({ ...skill, declarationOrder: order++ })),
      ),
      consumableUses: appendList(existing?.consumableUses, input.consumableUses),
      externalEvents: appendList(existing?.externalEvents, input.externalEvents),
      dodges: appendList(existing?.dodges, input.dodges),
      attackButtonChanges: appendList(existing?.attackButtonChanges, input.attackButtonChanges),
      consumedAttackPresses: appendList(
        existing?.consumedAttackPresses,
        input.consumedAttackPresses,
      ),
      // 长按阈值以采样时刻计算；同一采样时刻仍按追加顺序执行。
      skillButtonEvents:
        existing?.skillButtonEvents && input.skillButtonEvents
          ? [...existing.skillButtonEvents, ...input.skillButtonEvents].sort(
              (a, b) => a.timeUs - b.timeUs,
            )
          : (existing?.skillButtonEvents ?? input.skillButtonEvents),
    });
  }
  return [...frames.values()].sort((left, right) => left.frame - right.frame);
}
