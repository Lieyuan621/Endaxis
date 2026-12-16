import { firstInputAtOrAfter } from './scheduledInputBoundary';
import { type ScheduledSkillInput } from '../state/environmentState';
import type { CombatInputExecution } from '../skills/combatInputExecution';
import { sameSkillSimulationInputs } from '../skills/skillSimulationInputs';
import {
  createCombatInputState,
  type CombatInputRuntimeState,
  type SkillInputGroupRuntimeState,
} from '../state/environmentState';

/** 一条持久连续组；禁用成员已由编译器跳过，锚点身份仍指向原始组头。 */
export interface SkillInputGroup {
  readonly anchorCastId: string;
  readonly castIds: readonly string[];
}

interface SkillInputGroupRuntime {
  readonly order: number;
  readonly inputs: readonly ScheduledSkillInput[];
  readonly state: SkillInputGroupRuntimeState;
}

/** 临时规划的锚点与后续身份。递归段的身份预先分配，实际技能由施放时的路由决定。 */
export type ContinuationPlan = {
  readonly castIds: readonly string[];
} & (
  | { readonly mode: 'continuation' | 'compact' }
  | {
      readonly mode: 'recursive';
      readonly terminalSkillKey: string;
      readonly allowedSkillKeys: readonly string[];
    }
);

/**
 * 固定排程和逐帧输入复用同一套接续判定。调用期间可查询、提交本帧输入，
 * 排程只持有声明和进度，不保存执行端口。
 */
export interface SkillSchedulePhase extends CombatInputExecution {
  readonly frame: number;
  /** 只检查前段实际块边界，不把技能路由或资源许可变成自动等待条件。 */
  canContinue(previous: ScheduledSkillInput): boolean;
  resolveContinuation(
    input: ScheduledSkillInput,
    previous: ScheduledSkillInput,
    plan: ContinuationPlan,
  ): string | undefined;
}

export interface CombatInputRuntimeOptions {
  readonly currentFrame: number;
  readonly inputs: readonly ScheduledSkillInput[];
  readonly skillInputGroups?: readonly SkillInputGroup[];
  readonly continuationPlan?: ContinuationPlan;
  /** 恢复时绑定已经复制的输入游标；固定输入与组程序仍由当前编译结果提供。 */
  readonly inputBoundary?: number;
  readonly restoredState?: CombatInputRuntimeState;
}

/** 保持输入顺序并在当前帧同步提交施放请求。 */
export class CombatInputRuntime {
  readonly runtimeState: CombatInputRuntimeState;
  #nextInputIndex: number;
  get fixedInputs() {
    return this.#inputs;
  }
  readonly #inputs: readonly ScheduledSkillInput[];
  readonly #continuationInputs: readonly ScheduledSkillInput[];
  readonly #plan: ContinuationPlan | undefined;
  // 仅登记已开始并还有后续输入的组，顺序与声明一致。切面恢复时直接从游标重建。
  #activeGroups: SkillInputGroupRuntime[] = [];
  readonly #groupByCastId = new Map<string, SkillInputGroupRuntime>();
  readonly #declarationOrder = new Map<ScheduledSkillInput, number>();

  constructor(options: CombatInputRuntimeOptions) {
    const groups = options.skillInputGroups ?? [];
    const indexCasts = groups.length > 0 || options.continuationPlan !== undefined;
    // 只有唯一的施放身份能被接续组引用，null 表示重名。
    const inputsByCastId = new Map<string, ScheduledSkillInput | null>();
    let previousFrame = Number.NEGATIVE_INFINITY;
    for (const [index, input] of options.inputs.entries()) {
      if (!Number.isInteger(input.frame)) {
        throw new RangeError(`inputs[${index}].frame must be an integer`);
      }
      if (input.frame < previousFrame) {
        throw new Error('scheduled skill inputs must be ordered by frame');
      }
      previousFrame = input.frame;
      this.#declarationOrder.set(input, input.declarationOrder ?? index);
      if (indexCasts && input.castId !== undefined)
        inputsByCastId.set(input.castId, inputsByCastId.has(input.castId) ? null : input);
    }
    this.#plan = options.continuationPlan;
    const castIds = options.continuationPlan?.castIds ?? [];
    const continuationIds = new Set(castIds);
    if (options.continuationPlan !== undefined) {
      if (castIds.length < 2 || continuationIds.size !== castIds.length) {
        throw new Error('continuation plan requires at least two unique cast IDs');
      }
      const planned: ScheduledSkillInput[] = [];
      for (const [index, castId] of castIds.entries()) {
        const match = inputsByCastId.get(castId);
        if (index > 0 && options.continuationPlan.mode === 'recursive') {
          if (match !== undefined)
            throw new Error(`recursive input '${castId}' is already scheduled`);
          // 复用组头的操作语义，新释放不继承首段的自定义参数。
          planned.push({ ...planned[0]!, castId, simulationInputs: undefined });
        } else {
          if (!match)
            throw new Error(`continuation plan cast '${castId}' must match exactly one input`);
          planned.push(match);
        }
      }
      this.#continuationInputs = planned;
      if (planned.some(input => input.operatorId !== planned[0]!.operatorId))
        throw new Error('continuation plan inputs must belong to the same operator');
    } else {
      this.#continuationInputs = [];
    }
    const deferredCastIds = new Set(castIds.slice(1));
    const anchors = new Set<string>();
    this.runtimeState = options.restoredState ?? createCombatInputState(groups);
    if (this.runtimeState.groups.length !== groups.length) {
      throw new Error('restored skill input groups do not match program length');
    }
    groups.forEach((group, groupIndex) => {
      if (group.anchorCastId.length === 0 || anchors.has(group.anchorCastId))
        throw new Error('skill input groups require unique non-empty anchors');
      anchors.add(group.anchorCastId);
      if (group.castIds.length === 0) throw new Error('skill input group has no enabled members');
      const inputs = group.castIds.map(castId => {
        const match = inputsByCastId.get(castId);
        if (!match)
          throw new Error(`skill input group cast '${castId}' must match exactly one input`);
        if (this.#groupByCastId.has(castId) || continuationIds.has(castId))
          throw new Error(`skill input group cast '${castId}' belongs to multiple groups`);
        return match;
      });
      if (new Set(group.castIds).size !== group.castIds.length)
        throw new Error('skill input group requires unique cast IDs');
      if (inputs.some(input => input.operatorId !== inputs[0]!.operatorId))
        throw new Error('skill input group inputs must belong to the same operator');
      const state = this.runtimeState.groups[groupIndex];
      if (state?.anchorCastId !== group.anchorCastId) {
        throw new Error(`restored skill input group '${groupIndex}' does not match anchor`);
      }
      validateGroupState(state, inputs, options.currentFrame);
      const runtime = { inputs, state, order: groupIndex };
      group.castIds.forEach(castId => this.#groupByCastId.set(castId, runtime));
      group.castIds.slice(1).forEach(castId => deferredCastIds.add(castId));
      if (state.previous && !state.stopped && state.nextIndex < inputs.length)
        this.#activeGroups.push(runtime);
    });
    this.#inputs = options.inputs.filter(
      input => input.castId === undefined || !deferredCastIds.has(input.castId),
    );
    this.#nextInputIndex = firstInputAtOrAfter(this.#inputs, options.inputBoundary ?? -Infinity);
    validateContinuationState(
      this.runtimeState.continuation,
      this.#continuationInputs,
      options.currentFrame,
      options.continuationPlan,
    );
  }

  /** 存在未完成的接续时，必须每帧询问可输入条件，即使下一次固定输入还很远。 */
  get hasPendingContinuation(): boolean {
    const state = this.runtimeState.continuation;
    return (
      this.#activeGroups.length > 0 ||
      (state.previous !== null &&
        !state.stopped &&
        state.nextIndex < this.#continuationInputs.length)
    );
  }

  /** 初始帧和后续帧均由调用者在技能输入阶段提交。同帧按声明顺序消费。 */
  applyCurrentFrame(phase: SkillSchedulePhase): void {
    const actualFrame = phase.frame;
    if (
      !this.hasPendingContinuation &&
      (this.#inputs[this.#nextInputIndex]?.frame ?? Infinity) > actualFrame
    )
      return;
    const ready: {
      readonly input: ScheduledSkillInput;
      readonly group?: SkillInputGroupRuntime;
      readonly continuation?: boolean;
      readonly order: number;
    }[] = [];
    while (true) {
      const input = this.#inputs[this.#nextInputIndex];
      if (input === undefined || input.frame > actualFrame) break;
      this.#nextInputIndex += 1;
      ready.push({ input, order: this.#declarationOrder.get(input)! });
    }
    // 就绪状态在输入阶段开始时读取；本帧刚启动的组不能在同帧再推进一段。
    for (const group of this.#activeGroups) {
      const previous = group.state.previous;
      const input = group.inputs[group.state.nextIndex];
      if (
        group.state.stopped ||
        previous === null ||
        input === undefined ||
        actualFrame <= previous.frame ||
        !phase.canContinue(previous)
      )
        continue;
      ready.push({
        input: { ...input, frame: actualFrame },
        group,
        order: this.#declarationOrder.get(input)!,
      });
    }
    const plan = this.#plan;
    const state = this.runtimeState.continuation;
    const next = this.#continuationInputs[state.nextIndex];
    const anchor = this.#continuationInputs[0];
    if (plan && next && state.previous && !state.stopped && actualFrame > state.previous.frame) {
      // 递归段和写回后的技能块保持相同轨道顺序。手选紧凑排列仍在其余输入之后尝试。
      const order = plan.mode === 'recursive' ? this.#declarationOrder.get(anchor!)! : Infinity;
      ready.push({ input: { ...next, frame: actualFrame }, order, continuation: true });
    }
    if (ready.length > 1)
      ready.sort((left, right) => left.input.frame - right.input.frame || left.order - right.order);
    for (const candidate of ready) {
      const { input } = candidate;
      if (candidate.continuation) {
        if (!state.stopped && state.previous && plan) {
          const skillId = phase.resolveContinuation(input, state.previous, plan);
          if (skillId !== undefined)
            this.#submitContinuation(
              phase,
              skillId === input.skillId ? input : { ...input, skillId },
            );
        }
        continue;
      }
      if (candidate.group?.state.stopped) continue;
      if (
        anchor !== undefined &&
        input.castId !== anchor.castId &&
        input.operatorId === anchor.operatorId &&
        state.previous !== null &&
        plan?.mode !== 'compact'
      ) {
        // 接续不能越过同一干员已有的其他操作。
        state.stopped = true;
      }
      const accepted = phase.submit(input, phase.frame);
      const ownGroup =
        input.castId === undefined ? undefined : this.#groupByCastId.get(input.castId);
      if (ownGroup !== undefined) {
        ownGroup.state.previous = { ...input, frame: actualFrame };
        ownGroup.state.nextIndex += 1;
        if (!accepted) this.#stopGroup(phase, ownGroup, 'inputRejected');
        else if (ownGroup.state.nextIndex === ownGroup.inputs.length) this.#deactivate(ownGroup);
        else if (ownGroup.state.nextIndex === 1) {
          this.#activeGroups.push(ownGroup);
          if (this.#activeGroups.length > 1) this.#activeGroups.sort((a, b) => a.order - b.order);
        }
      }
      if (candidate.group === undefined && accepted) {
        this.#stopOtherGroupsForInput(phase, input, ownGroup);
      }
      if (anchor !== undefined && input.castId === anchor.castId) {
        state.previous = { ...input, frame: actualFrame };
        if (!accepted && plan?.mode !== 'compact') state.stopped = true;
      }
    }
  }

  #submitContinuation(phase: SkillSchedulePhase, input: ScheduledSkillInput) {
    // 每个实际帧只接一段，重复调用也不得连跳。
    this.runtimeState.continuation.nextIndex += 1;
    this.runtimeState.continuation.previous = input;
    const accepted = phase.submit(input, phase.frame);
    if (accepted) this.#stopOtherGroupsForInput(phase, input);
    const plan = this.#plan!;
    if (
      (!accepted && plan.mode !== 'compact') ||
      (plan.mode === 'recursive' && input.skillId === plan.terminalSkillKey)
    )
      this.runtimeState.continuation.stopped = true;
  }

  #stopOtherGroupsForInput(
    phase: SkillSchedulePhase,
    input: ScheduledSkillInput,
    ownGroup?: SkillInputGroupRuntime,
  ): void {
    for (const group of this.#activeGroups) {
      if (
        group === ownGroup ||
        group.state.stopped ||
        group.state.previous === null ||
        group.state.previous.operatorId !== input.operatorId ||
        group.inputs[group.state.nextIndex] === undefined
      )
        continue;
      // 另一项作者操作已接管本轨道。即使前段自然结束而没有中断回执，也不跨过它补放旧组。
      this.#stopGroup(phase, group, 'interruptedByFixedInput', input.castId);
    }
  }

  #deactivate(group: SkillInputGroupRuntime): void {
    // 终止同轨组时仍在枚举原来的集合。
    this.#activeGroups = this.#activeGroups.filter(item => item !== group);
  }

  #stopGroup(
    phase: SkillSchedulePhase,
    group: SkillInputGroupRuntime,
    reason: 'inputRejected' | 'interruptedByFixedInput',
    interruptingCastId?: string,
  ): void {
    group.state.stopped = true;
    this.#deactivate(group);
    const next = group.inputs[group.state.nextIndex];
    // 最后一段失败已有输入回执；只有尚未启动的后缀需要额外阻断事实。
    if (next === undefined || group.state.previous === null) return;
    phase.groupBlocked({
      frame: phase.frame,
      operatorId: group.state.previous.operatorId,
      anchorCastId: group.state.anchorCastId,
      castId: next.castId!,
      previousCastId: group.state.previous.castId!,
      reason,
      ...(interruptingCastId === undefined ? {} : { interruptingCastId }),
    });
  }
}

export function sameScheduledSkillInput(
  left: ScheduledSkillInput | null,
  right: ScheduledSkillInput | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.frame === right.frame &&
      left.operatorId === right.operatorId &&
      left.skillId === right.skillId &&
      left.action === right.action &&
      left.operationType === right.operationType &&
      left.castId === right.castId &&
      sameSkillSimulationInputs(left.simulationInputs, right.simulationInputs) &&
      left.declarationOrder === right.declarationOrder)
  );
}

function validateGroupState(
  state: SkillInputGroupRuntimeState,
  inputs: readonly ScheduledSkillInput[],
  currentFrame: number,
): void {
  if (
    !Number.isSafeInteger(state.nextIndex) ||
    state.nextIndex < 0 ||
    state.nextIndex > inputs.length
  )
    throw new Error(`restored skill input group '${state.anchorCastId}' cursor is out of range`);
  const expectedPrevious = state.nextIndex === 0 ? undefined : inputs[state.nextIndex - 1];
  if (
    (expectedPrevious === undefined) !== (state.previous === null) ||
    (expectedPrevious !== undefined && !sameInputIdentity(expectedPrevious, state.previous!)) ||
    (state.previous !== null && state.previous.frame > currentFrame)
  ) {
    throw new Error(
      `restored skill input group '${state.anchorCastId}' previous input does not match`,
    );
  }
}

function validateContinuationState(
  state: CombatInputRuntimeState['continuation'],
  inputs: readonly ScheduledSkillInput[],
  currentFrame: number,
  plan?: ContinuationPlan,
): void {
  const maximum = Math.max(1, inputs.length);
  if (!Number.isSafeInteger(state.nextIndex) || state.nextIndex < 1 || state.nextIndex > maximum)
    throw new Error('restored continuation input cursor is out of range');
  if (state.previous === null) {
    if (state.nextIndex !== 1) {
      throw new Error('restored continuation previous input does not match');
    }
    return;
  }
  const expectedPrevious = inputs[state.nextIndex - 1];
  const allowed =
    plan?.mode === 'recursive' && state.nextIndex > 1 ? plan.allowedSkillKeys : undefined;
  if (
    expectedPrevious === undefined ||
    !sameInputIdentity(expectedPrevious, state.previous, allowed) ||
    state.previous.frame > currentFrame
  ) {
    throw new Error('restored continuation previous input does not match');
  }
}

function sameInputIdentity(
  left: ScheduledSkillInput,
  right: ScheduledSkillInput,
  allowedKeys?: readonly string[],
): boolean {
  return (
    left.operatorId === right.operatorId &&
    (allowedKeys ? allowedKeys.includes(right.skillId) : left.skillId === right.skillId) &&
    left.castId === right.castId &&
    left.action === right.action &&
    left.operationType === right.operationType &&
    left.declarationOrder === right.declarationOrder
  );
}
