import { createOperationData } from './operationStepData';
import { inheritCombatOperationContext } from './inheritCombatOperationContext';
import {
  type CompiledCondition,
  type CompiledTargetQuery,
  type CompiledValueInput,
  type CompiledGraphStepForKind,
  conditionInputExpression,
} from '../../compiler/compiledGraphData';
import type { RuntimeTargetGroup, RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import { singleTargetList, runtimeTargetFromEntityId } from '../../game-data/logicalAbilityEntity';
import { resolveDirectActionTargets } from '../abilities/targetContextOperationExecutor';
import type {
  ActionRegistrationState,
  ActionGraphExecutionState,
  ActionSequenceState,
  TimelineRuntimeState,
  ActionGraphNodeData,
  GraphLeafStepData,
  OperationStepData,
} from '../state/actionState';
import { createActionSequenceHostState } from '../state/actionState';
import type { ProjectileCallbackState } from '../state/instanceState';
import { COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';
import type { BuffReference } from '../state/foundationState';
import { CombatActionEventListener } from './combatActionEventListener';

import type {
  CompiledTimelineAction,
  ResolvedCombatStepForKind,
  ResolvedCombatStepParameters,
  ResolvedActionSequence,
  ResolvedCombatOperationStep,
  ResolvedCombatStep,
} from '../../compiler/combatProgram';
import { isCombatOperationStep } from '../../compiler/combatProgram';
import type {
  CompiledActionGraph,
  CompiledGraphOperation,
} from '../../compiler/compileActionGraph';
import type { AbilityEntityTargetRef } from '../../game-data/logicalAbilityEntity';
import { ProjectileCallbackRuntime } from '../abilities/projectileCallbackRuntime';
import { RuntimeTargetContext } from '../abilities/runtimeTargetContext';
import type { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import { operationProducer } from '../receipt/combatObjectIdentity';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import {
  type TimelineActionLifecycleSink,
  TimelineActionProcessor,
} from '../timeline/timelineActionProcessor';
import { ActionBlackboard, resolveActionValueOperand } from './actionBlackboard';
import { resolveProjectileSchedule } from '../abilities/resolveProjectileSchedule';
import { ActionGraphExecution, type ActionGraphExecutionHost } from './actionGraphExecution';
import { CombatStep, type ActionResetReason } from './combatStep';

export interface CombatActionSequenceRuntimeHooks {
  readonly stepReached?: (step: ResolvedCombatStep | ResolvedCombatOperationStep) => void;
  readonly conditionEvaluated?: (condition: CompiledCondition, passed: boolean) => void;
}

class OperationStep extends CombatStep {
  #data: OperationStepData;

  constructor(
    readonly step: ResolvedCombatOperationStep,
    readonly runtime: CombatActionSequenceRuntime,
    readonly operationContext: CombatOperationContext,
  ) {
    super();
    this.#data = createOperationData(step);
  }

  override get executionData(): OperationStepData {
    return this.#data;
  }

  override bindExecutionData(data: ActionGraphNodeData): void {
    if (data.kind !== this.#data.kind) throw new Error(`expected ${this.#data.kind} step data`);
    this.#data = data;
  }

  execute(): void {
    this.tryExecute();
  }

  override tryExecute(): boolean {
    this.runtime.hooks.stepReached?.(this.step);
    return this.runtime.operations.execute(this.step, this.operationContext, this.#data);
  }

  override end(): void {
    this.runtime.operations.end?.(this.step, this.operationContext, this.#data);
  }

  override reset(): void {
    this.runtime.operations.prepare?.(this.step, this.operationContext, this.#data);
  }
}

/** SetHpFloor持有句柄；回调即时结束，父End仅回收句柄，Reset重置同一子程序。 */
class HealthFloorStep extends CombatStep {
  readonly operation: OperationStep;
  #body: ActionGraphExecution | undefined;
  constructor(
    readonly step: ResolvedCombatStepForKind<'setHealthFloor'>,
    readonly runtime: CombatActionSequenceRuntime,
    readonly context: CombatOperationContext,
  ) {
    super();
    this.operation = new OperationStep(step, runtime, context);
  }
  override get executionData() {
    const data = this.operation.executionData;
    if (data.kind !== 'setHealthFloor') throw new Error('expected health floor callback state');
    return data;
  }
  override bindExecutionData(data: ActionGraphNodeData): void {
    this.operation.bindExecutionData(data);
    if (this.executionData.body !== null) this.#getBody();
  }
  #getBody(): ActionGraphExecution | undefined {
    if (!this.step.afterSet) return undefined;
    if (!this.#body) {
      this.#body = this.runtime.createSequence(
        this.step.afterSet,
        {
          ...this.context,
          event: undefined,
          eventSkillCastInfo: undefined,
          modifierContext: undefined,
        },
        this.executionData.body ?? undefined,
      );
      this.executionData.body = this.#body.runtimeState;
    }
    return this.#body;
  }
  execute(): void {
    this.tryExecute();
  }
  override tryExecute(): boolean {
    this.operation.tryExecute();
    this.#getBody()?.executeInstant();
    return true;
  }
  override end(): void {
    this.operation.end();
  }
  override reset(reason?: ActionResetReason): void {
    this.operation.reset();
    this.#getBody()?.reset(reason);
  }
}

/** 原生 ContinuousFindTargetAction 复用单次查询，只额外保存计时和输入句柄。 */
class ContinuousTargetQueryStep extends CombatStep {
  #data: Extract<GraphLeafStepData, { kind: 'continuousTargetQuery' }> = {
    kind: 'continuousTargetQuery',
    timer: 0,
    lastFindTime: 0,
    inputTarget: null,
  };
  constructor(
    readonly step: ResolvedCombatStepForKind<'findTargets'>,
    readonly runtime: CombatActionSequenceRuntime,
    readonly context: CombatOperationContext,
  ) {
    super();
  }
  override get executionData() {
    return this.#data;
  }
  override bindExecutionData(data: ActionGraphNodeData): void {
    if (data.kind !== 'continuousTargetQuery')
      throw new Error('expected continuous target query state');
    this.#data = data;
  }
  execute(): void {
    this.runtime.hooks.stepReached?.(this.step);
    this.runtime.operations.execute(this.step, this.context);
    this.#data.timer = 0;
    this.#data.lastFindTime = 0;
    this.#data.inputTarget = this.context.actionInputTargets?.[0]
      ? { ...this.context.actionInputTargets?.[0] }
      : null;
  }
  override tick(delta: number): void {
    const state = this.#data;
    state.timer = Math.fround(state.timer + Math.fround(delta));
    if (
      Math.fround(state.timer - state.lastFindTime) <=
      Math.fround(this.step.parameters.continuousIntervalSeconds!)
    )
      return;
    this.runtime.operations.execute(this.step, {
      ...this.context,
      actionInputTargets: singleTargetList(state.inputTarget ?? undefined),
    });
    state.lastFindTime = state.timer;
  }
  override end(): void {
    this.#data.timer = 0;
    this.#data.lastFindTime = 0;
    this.#data.inputTarget = null;
  }
  override reset(): void {
    this.end();
  }
}

class ProjectileLaunchStep extends CombatStep {
  constructor(
    readonly step: ResolvedCombatStepForKind<'launchProjectile'>,
    readonly runtime: CombatActionSequenceRuntime,
    readonly operationContext: CombatOperationContext,
  ) {
    super();
  }

  execute(): void {
    this.tryExecute();
  }

  override tryExecute(): boolean {
    const parent = this.operationContext;
    const launch = parent.launchProjectile;
    if (launch === undefined) throw new Error('projectile launch requires a runtime');
    const targets = this.step.parameters.targets;
    const emitters = this.step.parameters.emitters;
    if ((targets || emitters) && !parent.targetContext)
      throw new Error('projectile launch requires a target context');
    // 原生先固定两组查询；同步 launch 回调修改 Context 不改变本次遍历。
    const selected = targets
      ? parent.targetContext!.get(targets.contextKey).map(target => ({ ...target }))
      : undefined;
    const emitterTargets = emitters
      ? parent.targetContext!.get(emitters.contextKey).map(target => ({ ...target }))
      : undefined;
    const emitterCount = emitterTargets?.length ?? 1;
    const filter = this.step.parameters.onlyHitTargets;
    if (filter && !this.runtime.operations.queryTargets)
      throw new Error('projectile hit filter requires a target query');
    const onlyHitTargets = filter
      ? this.runtime.operations.queryTargets!(filter, parent).map(target => ({ ...target }))
      : undefined;
    for (let emitterIndex = 0; emitterIndex < emitterCount; emitterIndex++) {
      // _Launch 每个发射点准备一次黑板；同一点的每枚投射物持有独立副本。
      const prepared = parent.blackboard.createLocalScope(
        {},
        this.step.parameters.inheritActionBlackboard,
        this.step.parameters.entityInitialValues ?? {},
        this.step.parameters.entityAssignments,
      );
      if (selected) {
        for (const target of selected)
          this.launchSingle(
            {
              ...parent,
              currentTarget: target,
              actionInputTargets: singleTargetList(target),
            },
            prepared.forkEntityScope(),
            onlyHitTargets,
          );
      } else {
        this.launchSingle(parent, prepared.forkEntityScope(), onlyHitTargets);
      }
    }
    return true;
  }

  private launchSingle(
    parent: CombatOperationContext,
    blackboard: ActionBlackboard,
    onlyHitTargets?: readonly RuntimeTargetRef[],
  ): void {
    const launch = parent.launchProjectile!;
    const sourceId =
      this.step.parameters.source === 'actionOwner'
        ? (parent.actionOwnerId ?? parent.buffOwnerId ?? this.runtime.ownerOperatorId)
        : (parent.actionSourceId ?? parent.buffSourceId ?? this.runtime.ownerOperatorId);
    let entity: AbilityEntityTargetRef | undefined;
    const callbacks = this.step.callbacks.map(({ event, skill }) => {
      const createHost = parent.createCallbackSkillHost;
      const definitionOperatorId = this.runtime.ownerOperatorId;
      if (createHost === undefined || definitionOperatorId === undefined)
        throw new Error('projectile callback requires a skill host and definition operator');
      const context: CombatOperationContext = {
        blackboard: blackboard.detachedSnapshot(),
        targetContext: new RuntimeTargetContext(),
        skillCastInfo:
          parent.skillCastInfo === undefined
            ? undefined
            : Object.freeze({ ...parent.skillCastInfo }),
        launchProjectile: launch,
        createCallbackSkillHost: createHost,
      };
      const state: ProjectileCallbackState = {
        event,
        programId: null,
        definitionOperatorId,
        skillId: skill.skillId,
        blackboard: context.blackboard.runtimeState,
        skillCastInfo: context.skillCastInfo ?? null,
        host: null,
      };
      return {
        program: skill,
        runtime: new ProjectileCallbackRuntime(state, () => {
          if (entity === undefined) throw new Error('projectile callback started before launch');
          return createHost(
            skill,
            {
              ...context,
              actionInputTargets: singleTargetList(state.inputTarget),
              actionOwnerId: `ability-entity:${entity.instanceId}`,
              actionSourceId: sourceId,
              actionOwnerAbilityEntity: entity,
            },
            this.runtime.operations,
          );
        }),
      };
    });
    const launched = launch({
      projectileId: this.step.parameters.projectileId,
      faction: this.step.parameters.faction,
      schedule: resolveProjectileSchedule(this.step.parameters.schedule, input =>
        resolveActionValueOperand(input, parent.blackboard),
      ),
      entityBlackboard: blackboard.runtimeState.entity!,
      onlyHitTargets,
      syncTimeScale: this.step.parameters.syncTimeScale,

      recycleDelaySeconds: this.step.parameters.recycleDelaySeconds ?? 0,
      callbacks,
      skillCastInfo: parent.skillCastInfo,
      sourceId,
      producedBy: operationProducer(parent),
      hit: this.step.parameters.hit,
      hitTarget:
        this.step.parameters.hit?.target === 'currentTarget' ||
        (this.step.parameters.targets !== undefined &&
          this.step.parameters.schedule.callbacks.some(
            callback => callback.event === 'hit' && callback.hitKind === 'arrival',
          ))
          ? parent.currentTarget
          : undefined,
    });
    entity = launched.target;
    // 原生在发射初始化末尾施放，目标为投射物自身。必须等 launch 返回后再执行：
    // 此时实例、来源、回收绑定均已就绪；恢复切面不会重新执行发射动作。
    for (const callback of callbacks)
      if (callback.runtime.runtimeState.event === 'launch')
        callback.runtime.runtimeState.inputTarget = entity;
    launched.startSchedule();
  }
}

class SkillOperableBoundaryStep extends CombatStep {
  #activation: ActionRegistrationState = { registrationIds: [] };

  override get executionData(): GraphLeafStepData {
    return { kind: 'allowedNextSkills', activation: this.#activation };
  }

  override bindExecutionData(data: ActionGraphNodeData): void {
    if (data.kind !== 'allowedNextSkills')
      throw new Error('expected allowed-next-skill registration');
    this.#activation = data.activation;
  }
  constructor(
    readonly step: ResolvedCombatStepForKind<'reachSkillOperableBoundary'>,
    readonly runtime: CombatActionSequenceRuntime,
    readonly operationContext: CombatOperationContext,
  ) {
    super();
  }

  execute(): void {
    this.runtime.hooks.stepReached?.(this.step);
    this.end();
    const register = this.operationContext.registerAllowedNextSkills;
    if (register !== undefined)
      this.#activation.registrationIds.push(register(this.step.parameters.skillIds));
    this.operationContext.reachSkillOperableBoundary?.(this.step.parameters.skillIds);
  }

  override end(): void {
    for (const id of this.#activation.registrationIds)
      this.operationContext.finishAllowedNextSkills?.(id);
    this.#activation.registrationIds = [];
  }
}

class MarkCurrentSkillInputStep extends CombatStep {
  constructor(
    readonly step: ResolvedCombatStepForKind<
      'markCurrentSkillCanDash' | 'markCurrentSkillCanInterrupt'
    >,
    readonly runtime: CombatActionSequenceRuntime,
    readonly operationContext: CombatOperationContext,
  ) {
    super();
  }

  execute(): void {
    this.runtime.hooks.stepReached?.(this.step);
    const mark = this.operationContext[this.step.kind];
    if (mark === undefined) throw new Error(`${this.step.kind} requires a skill host`);
    mark();
  }
}

/** 绑定动作执行器与黑板，技能及 Buff 实例分别持有自己的调用状态。 */
export class CombatActionSequenceRuntime {
  readonly #host: SequenceGraphHost;

  constructor(
    readonly operations: CombatOperationExecutor,
    readonly context: CombatOperationContext,
    readonly hooks: CombatActionSequenceRuntimeHooks = {},
    readonly semanticEvents?: CombatSemanticEventRuntime,
    readonly ownerOperatorId?: string,
    readonly sequenceHostState = createActionSequenceHostState(),
  ) {
    this.#host = new SequenceGraphHost(this, context);
  }

  /** 图入口直接绑定现有操作执行器；不经过序列树或展开器。 */
  createGraphSequence(
    program: CompiledActionGraph,
    entry: string | null,
    invocation: string,
    operationContext: CombatOperationContext = this.context,
    state?: ActionGraphExecutionState,
  ): ActionGraphExecution {
    return new ActionGraphExecution(
      program,
      entry,
      invocation,
      this.#host.forContext(operationContext),
      state,
    );
  }

  createSequence(
    sequence: ResolvedActionSequence,
    operationContext: CombatOperationContext = this.context,
    state?: ActionSequenceState,
  ): ActionGraphExecution {
    const invocation =
      state?.invocation ?? `call:${this.sequenceHostState.nextGraphInvocationId++}`;
    return new ActionGraphExecution(
      sequence.graph,
      sequence.entry,
      invocation,
      this.#host.forContext(operationContext),
      state,
      sequence.callSite,
    );
  }

  /** 同一时间线共用宿主上下文，各区间单独保存动作状态。 */
  createTimeline(
    actions: readonly CompiledTimelineAction[],
    lifecycle: TimelineActionLifecycleSink = {},
    state?: TimelineRuntimeState,
  ): TimelineActionProcessor {
    return TimelineActionProcessor.bind(
      actions,
      (sequence, saved) => this.createSequence(sequence, this.context, saved),
      lifecycle,
      state,
    );
  }
}

/** 同一序列宿主按上下文绑定一次。执行器和程序共用，输入目标从当前事件读取。 */
class SequenceGraphHost implements ActionGraphExecutionHost {
  readonly trace?: ActionGraphExecutionHost['trace'];
  readonly observeCondition?: ActionGraphExecutionHost['observeCondition'];

  constructor(
    readonly runtime: CombatActionSequenceRuntime,
    readonly context: CombatOperationContext,
  ) {
    const trace = runtime.operations.executionTrace;
    if (trace) {
      this.trace = (program, nodeId, invocation, phase, execute) =>
        trace.recorder.run(
          context,
          trace.frame(),
          program,
          nodeId,
          invocation,
          phase,
          trace.receiptCount,
          execute,
          runtime,
        );
      this.observeCondition = (input, passed) =>
        trace.recorder.observe('condition', conditionInputExpression(input), passed);
    }
  }

  forContext(context: CombatOperationContext): SequenceGraphHost {
    return context === this.context ? this : new SequenceGraphHost(this.runtime, context);
  }

  get frame() {
    return this.runtime.operations.frame;
  }
  get channelingCountTarget() {
    return this.runtime.operations.channelingCountTarget;
  }
  get inputTarget() {
    return this.context.actionInputTargets?.[0];
  }
  get executionPolicy() {
    return this.runtime.sequenceHostState.executionPolicy;
  }
  get requestTimelineJump() {
    return this.context.requestTimelineJump;
  }

  canExecute(): boolean {
    return this.context.canExecuteAction?.() !== false;
  }

  withTarget(target: RuntimeTargetRef, asInput = false) {
    return this.forContext(
      inheritCombatOperationContext(this.context, {
        currentTarget: target,
        ...(asInput ? { actionInputTargets: singleTargetList(target) } : {}),
      }),
    );
  }

  withSavedInput(target: RuntimeTargetRef | null) {
    return this.forContext(
      inheritCombatOperationContext(this.context, {
        actionInputTargets: singleTargetList(target ?? undefined),
        currentTarget: target ?? undefined,
        event: undefined,
        eventSkillCastInfo: undefined,
      }),
    );
  }

  selectTargets(
    selection: CompiledTargetQuery,
    input: RuntimeTargetRef | null,
  ): RuntimeTargetGroup {
    if (selection.kind === 'context')
      return this.context.targetContext?.getOptional(selection.key) ?? [];
    if (selection.kind === 'inputTarget') return singleTargetList(input ?? undefined);
    if (selection.kind !== 'owner' && selection.kind !== 'source') {
      const { operations } = this.runtime;
      if (!operations.queryTargets) throw new Error('channeling requires a target query');
      return operations.queryTargets(selection, this.context);
    }
    const id =
      selection.kind === 'owner' ? this.context.actionOwnerId : this.context.actionSourceId;
    return id === undefined ? [] : [runtimeTargetFromEntityId(id)];
  }

  targets(
    parameters: ResolvedCombatStepForKind<'forEachContextTarget'>['parameters'],
  ): RuntimeTargetGroup {
    const { operations, ownerOperatorId } = this.runtime;
    const direct = resolveDirectActionTargets(parameters.targets, this.context, ownerOperatorId);
    if (direct !== undefined) return direct;
    if (!operations.queryTargets) throw new Error('forEach requires a target query');
    return operations.queryTargets(parameters.targets, this.context);
  }

  listener(...[responses, state, create]: Parameters<ActionGraphExecutionHost['listener']>) {
    const { operations, semanticEvents, ownerOperatorId } = this.runtime;
    return new CombatActionEventListener(
      responses,
      state,
      operations,
      this.context,
      semanticEvents,
      this.context.actionOwnerId ?? ownerOperatorId,
      (reference, context, index, saved) =>
        create(reference, index, this.forContext(context), saved),
    );
  }

  #ownerTags() {
    const { operations } = this.runtime;
    if (!operations.ownerTagQuery) throw new Error('owner tag query is not configured');
    return operations.ownerTagQuery(this.context);
  }

  observeOwnerTags(changed: () => void) {
    return this.#ownerTags().observe(changed);
  }
  ownerTagsMatch(parameters: CompiledGraphStepForKind<'listenForTagQuery'>['parameters']) {
    return this.#ownerTags().matches(parameters);
  }

  get comboQte(): NonNullable<ActionGraphExecutionHost['comboQte']> {
    const windows = this.runtime.operations.comboWindows;
    return {
      register: (early, active) => {
        const owner = this.context.actionSourceId ?? this.runtime.ownerOperatorId;
        if (!windows || owner === undefined)
          throw new Error('QTE requires a character source and combo runtime');
        return windows.registerRingQte(
          owner,
          Math.fround(early) * COMBAT_FRAMES_PER_SECOND,
          Math.fround(active) * COMBAT_FRAMES_PER_SECOND,
        );
      },
      bind: (registration, triggered) => {
        if (!windows) throw new Error('QTE runtime is not configured');
        windows.bindRingQte(registration, triggered);
      },
      end: registration => windows?.unregisterRingQte(registration),
    };
  }

  aura(parameters: ResolvedCombatStepParameters['aura']) {
    const operations = this.runtime.operations.aura;
    if (!operations) throw new Error('Aura Buff operations are not configured');
    return {
      activeChanged: (active: boolean) =>
        operations.activeChanged?.(parameters, this.context, active),
      targets: (opening: boolean) => operations.targets(parameters, this.context, opening),
      apply: (target: RuntimeTargetRef) => operations.apply(parameters, target, this.context),
      finish: (references: readonly BuffReference[]) => operations.finish(references),
    };
  }

  evaluate(input: CompiledCondition): boolean {
    const condition = conditionInputExpression(input);
    const passed = this.runtime.operations.evaluate(condition, this.context);
    this.runtime.hooks.conditionEvaluated?.(condition, passed);
    return passed;
  }

  value(operand: CompiledValueInput): number {
    const value = resolveActionValueOperand(operand, this.context.blackboard);
    this.runtime.operations.executionTrace?.recorder.observe('value', operand, value);
    return value;
  }

  bindOperation(step: CompiledGraphOperation): CombatStep {
    if (step.kind === 'setHealthFloor')
      return new HealthFloorStep(step, this.runtime, this.context);
    if (step.kind === 'findTargets' && step.parameters.continuousIntervalSeconds !== undefined)
      return new ContinuousTargetQueryStep(step, this.runtime, this.context);
    if (isCombatOperationStep(step)) return new OperationStep(step, this.runtime, this.context);
    if (step.kind === 'launchProjectile')
      return new ProjectileLaunchStep(step, this.runtime, this.context);
    if (step.kind === 'reachSkillOperableBoundary') {
      return new SkillOperableBoundaryStep(step, this.runtime, this.context);
    }
    if (step.kind === 'markCurrentSkillCanDash' || step.kind === 'markCurrentSkillCanInterrupt') {
      return new MarkCurrentSkillInputStep(step, this.runtime, this.context);
    }

    const unhandled: never = step;
    throw new Error(`unhandled leaf step: ${JSON.stringify(unhandled)}`);
  }
}
