import type { BuffFinishContext } from './combatBuffs';
import type { EnemyPartTransferInfo } from '../state/foundationState';
import type { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import { inheritCombatOperationContext } from '../actions/inheritCombatOperationContext';
import { createModifierConditionRuntime } from '../actions/modifierConditionRuntime';
import type { PoiseModifierConditionInput } from '../damage/poiseModifiers';
import { skillAbilityEvent } from '../events/combatAbilityEvent';
import type { HealModifierConditionInput } from '../heal/healModifiers';
import type { ActionSequenceState } from '../state/actionState';
import type {
  BuffActionHostState,
  BuffEventResponseState,
  BuffScheduledActionState,
  SkillAffixObjectReference,
  SkillAffixState,
} from '../state/instanceState';
import { createSkillAffixState } from '../state/instanceState';
import {
  prepareSkillAffixRequest,
  releaseSkillAffixReference,
  startSkillAffixCast,
} from './skillAffixExecution';
/**
 * 把编译后的有序步骤绑定到 Buff 的同步生命周期边界。
 * 每个 Buff 实例独占动作黑板和 once 状态；调用方仍需提供完整战斗操作链。
 */
import type {
  CompiledTimelineAction,
  ResolvedActionSequence,
  ResolvedSkillBuffAbilityEventResponse,
  ResolvedSkillBuffIgniteEventResponse,
  ResolvedSkillBuffLifecycleSequences,
} from '../../compiler/combatProgram';
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import { singleTargetList, runtimeTargetFromEntityId } from '../../game-data/logicalAbilityEntity';
import type { SkillBuffSlotReplacement } from '../../game-data/operatorDefinition';
import { RuntimeTargetContext } from '../abilities/runtimeTargetContext';
import type { CombatActionExecution as ActionSequence } from '../actions/actionGraphExecution';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import type { CombatExecutionContext } from '../actions/combatStep';
import {
  DamageCalculationSnapshotProgram,
  DamageCalculationSnapshots,
} from '../damage/damageCalculationSnapshots';
import { createDamageModifierCondition } from '../damage/damageModifierSequenceRuntime';
import type { AbilityEventRuntimeActionContext } from '../events/abilityEventActionContext';
import type { AbilityEventRegistration } from '../events/abilityEventDispatcher';
import { withAbilityEventResponseContext } from '../events/abilityEventResponseContext';
import type { CombatAbilityEvent } from '../events/combatAbilityEvent';
import type {
  CombatOperationContext,
  CombatOperationExecutor,
  ProjectileRuntimeDependencies,
} from '../skills/skillRuntime';
import {
  createCombatOperationHostState,
  type CombatOperationHostState,
} from '../state/actionState';
import type {
  AbilityEventSubscriptionReference,
  AbilityResponseEventName,
  CombatSkillCastInfo,
} from '../state/foundationState';
import { COMBAT_FRAMES_PER_SECOND } from '../time/combatClock';
import type { TimelineActionProcessor } from '../timeline/timelineActionProcessor';
import type {
  BuffDuringEnableAction,
  BuffLifecycleActions,
  CombatBuff,
  CombatBuffDefinition,
} from './combatBuffs';

export interface BuffAbilityEventRegistration extends AbilityEventRegistration {
  readonly subscriptions?: readonly AbilityEventSubscriptionReference[];
}

/** 同一生命周期事件中的原生序列各自执行，返回值不影响其他序列。 */
class BuffActionSequences {
  readonly #sequences: readonly ActionSequence[];
  readonly runtimeState: ActionSequenceState[];

  constructor(
    runtime: CombatActionSequenceRuntime,
    definitions: readonly ResolvedActionSequence[],
    context: CombatOperationContext = runtime.context,
    saved?: readonly ActionSequenceState[],
  ) {
    if (saved !== undefined && saved.length !== definitions.length)
      throw new Error('saved Buff lifecycle sequence count does not match');
    this.#sequences = definitions.map((definition, index) =>
      runtime.createSequence(definition, context, saved?.[index]),
    );
    this.runtimeState = this.#sequences.map(sequence => sequence.runtimeState);
  }

  executeInstant(context: CombatExecutionContext): void {
    for (const sequence of this.#sequences) sequence.executeInstant(context);
  }

  tryExecute(context: CombatExecutionContext): void {
    for (const sequence of this.#sequences) sequence.tryExecute(context);
  }

  tick(deltaTime: number, context: CombatExecutionContext): void {
    for (const sequence of this.#sequences) sequence.tick(deltaTime, context);
  }

  end(context: CombatExecutionContext): void {
    for (const sequence of this.#sequences) sequence.end(context);
  }

  reset(context: CombatExecutionContext): void {
    for (const sequence of this.#sequences) sequence.reset(context);
  }
}

/** 由 Buff 所有者环境提供的事件注册端口，避免生命周期层依赖具体伤害环境。 */
export type RegisterBuffAbilityEventAction = (
  event: AbilityResponseEventName,
  priority: number,
  handle: (
    published: CombatAbilityEvent<AbilityResponseEventName>,
    actionContext?: AbilityEventRuntimeActionContext,
  ) => void,
  subscriptions?: readonly AbilityEventSubscriptionReference[],
) => BuffAbilityEventRegistration;

/** 原生 RegisterEvent 回调阶段；不进入 SequenceAction 优先级队列。 */
export type RegisterBuffAbilityEventCallback = (
  event: AbilityResponseEventName,
  handle: (published: CombatAbilityEvent<AbilityResponseEventName>) => void,
  subscriptions?: readonly AbilityEventSubscriptionReference[],
) => BuffAbilityEventRegistration;

class BuffScheduledSequenceAction<Key extends string> implements BuffDuringEnableAction<Key> {
  readonly #context: CombatExecutionContext = {};
  readonly #actions: readonly CompiledTimelineAction[];
  readonly #runtimeFor: (buff: CombatBuff<Key>) => CombatActionSequenceRuntime;
  #timeline: TimelineActionProcessor | null = null;
  #state: BuffScheduledActionState = {
    passedFrames: 0,
    timeline: null,
  };

  constructor(
    actions: readonly CompiledTimelineAction[],
    runtimeFor: (buff: CombatBuff<Key>) => CombatActionSequenceRuntime,
  ) {
    // 保留配置顺序；公共 createTimeline 负责到期索引和切面数组之间的映射。
    this.#actions = actions;
    this.#runtimeFor = runtimeFor;
  }

  createRuntimeInstance(): BuffDuringEnableAction<Key> {
    return new BuffScheduledSequenceAction(this.#actions, this.#runtimeFor);
  }

  bindRestored(buff: CombatBuff<Key>): void {
    const saved = buff.runtimeState.actionHost?.scheduled;
    if (saved === null || saved === undefined) {
      if (!buff.isEnabled) return;
      throw new Error(`restored Buff '${buff.definition.id}' has no scheduled action state`);
    }
    this.#state = saved;
    if (saved.timeline === null) {
      if (buff.isEnabled) {
        throw new Error(`restored enabled Buff '${buff.definition.id}' has no scheduled timeline`);
      }
      this.#timeline = null;
      return;
    }
    if (saved.timeline.sequences.length !== this.#actions.length) {
      throw new Error(
        `restored Buff '${buff.definition.id}' scheduled action count does not match`,
      );
    }
    const runtime = this.#runtimeFor(buff);
    try {
      this.#timeline = runtime.createTimeline(this.#actions, {}, saved.timeline);
    } catch (cause) {
      throw new Error(
        `restored Buff '${buff.owner.ownerId}:${buff.definition.id}:${buff.instanceId}' scheduled actions cannot bind`,
        { cause },
      );
    }
  }

  tryExecute(buff: CombatBuff<Key>): boolean {
    if (this.#timeline !== null) throw new Error(`Buff '${buff.definition.id}' timeline is active`);
    const runtime = this.#runtimeFor(buff);
    this.#timeline = runtime.createTimeline(this.#actions);
    this.#state.passedFrames = 0;
    this.#state.timeline = this.#timeline.runtimeState;
    buff.runtimeState.actionHost!.scheduled = this.#state;
    this.#timeline.reset(this.#context);
    this.#timeline.tick(0, 0, this.#context);
    return true;
  }

  tick(deltaTime: number): void {
    if (this.#timeline === null || this.#timeline.isComplete) return;
    this.#state.passedFrames += deltaTime * COMBAT_FRAMES_PER_SECOND;
    this.#timeline.tick(this.#state.passedFrames, deltaTime, this.#context);
  }

  end(): void {
    this.#timeline?.end(this.#state.passedFrames, this.#context);
  }

  reset(): void {
    this.#timeline = null;
    this.#state.passedFrames = 0;
    this.#state.timeline = null;
  }
}

class BuffSkillSlotReplacementAction<Key extends string> implements BuffDuringEnableAction<Key> {
  #active = false;

  constructor(
    readonly replacements: readonly SkillBuffSlotReplacement[],
    readonly resolveOperations: (buff: CombatBuff<Key>) => CombatOperationExecutor,
    readonly ensureActionHost: (buff: CombatBuff<Key>) => void,
  ) {}

  createRuntimeInstance(): BuffDuringEnableAction<Key> {
    return new BuffSkillSlotReplacementAction(
      this.replacements,
      this.resolveOperations,
      this.ensureActionHost,
    );
  }

  bindRestored(buff: CombatBuff<Key>): void {
    const active = buff.runtimeState.actionHost?.skillSlotsReplaced;
    if (active === undefined) {
      throw new Error(`restored Buff '${buff.definition.id}' has no skill-slot state`);
    }
    if (active !== buff.isEnabled) {
      throw new Error(`restored Buff '${buff.definition.id}' skill-slot state is inconsistent`);
    }
    this.#active = active;
  }

  tryExecute(buff: CombatBuff<Key>): boolean {
    if (this.#active)
      throw new Error(`buff '${buff.definition.id}' skill slots are already replaced`);
    this.ensureActionHost(buff);
    const operations = this.resolveOperations(buff);
    let applied = 0;
    try {
      for (const replacement of this.replacements) {
        operations.execute({
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: replacement.skillSlotKey,
            targetSkillKey: replacement.targetSkillKey,
            inheritOriginSkillCooldownProgress: replacement.inheritOriginSkillCooldownProgress,
          },
        });
        applied += 1;
      }
      this.#active = true;
      buff.runtimeState.actionHost!.skillSlotsReplaced = true;
      return true;
    } catch (error) {
      for (const replacement of this.replacements.slice(0, applied).reverse()) {
        operations.execute({
          kind: 'changeSkillSlot',
          parameters: {
            skillSlotKey: replacement.skillSlotKey,
            targetSkillKey: replacement.revertedSkillKey,
            inheritOriginSkillCooldownProgress: replacement.inheritOriginSkillCooldownProgress,
          },
        });
      }
      throw error;
    }
  }

  tick(): void {}

  end(buff: CombatBuff<Key>): void {
    if (!this.#active) return;
    const operations = this.resolveOperations(buff);
    for (const replacement of [...this.replacements].reverse()) {
      operations.execute({
        kind: 'changeSkillSlot',
        parameters: {
          skillSlotKey: replacement.skillSlotKey,
          targetSkillKey: replacement.revertedSkillKey,
          inheritOriginSkillCooldownProgress: replacement.inheritOriginSkillCooldownProgress,
        },
      });
    }
    this.#active = false;
    buff.runtimeState.actionHost!.skillSlotsReplaced = false;
  }

  reset(buff: CombatBuff<Key>): void {
    this.#active = false;
    buff.runtimeState.actionHost!.skillSlotsReplaced = false;
  }
}

class CompositeBuffDuringEnableAction<Key extends string> implements BuffDuringEnableAction<Key> {
  constructor(readonly actions: readonly BuffDuringEnableAction<Key>[]) {}

  createRuntimeInstance(): BuffDuringEnableAction<Key> {
    return new CompositeBuffDuringEnableAction(
      this.actions.map(action => action.createRuntimeInstance()),
    );
  }

  bindRestored(buff: CombatBuff<Key>): void {
    for (const action of this.actions) {
      if (action.bindRestored === undefined) {
        throw new Error(`restored Buff '${buff.definition.id}' has an unbindable active action`);
      }
      action.bindRestored(buff);
    }
  }

  tryExecute(buff: CombatBuff<Key>): boolean {
    for (const action of this.actions) {
      if (!action.tryExecute(buff)) return false;
    }
    return true;
  }

  tick(deltaTime: number, buff: CombatBuff<Key>): void {
    for (const action of this.actions) action.tick(deltaTime, buff);
  }

  end(buff: CombatBuff<Key>): void {
    for (const action of [...this.actions].reverse()) action.end(buff);
  }

  reset(buff: CombatBuff<Key>): void {
    for (const action of this.actions) action.reset(buff);
  }
}

export type RegisterPostSkillCastRequest = (
  handle: (info: CombatSkillCastInfo | null) => void,
  restoredRegistrationId?: number,
) => { readonly registrationId?: number; dispose(): void };

/** 恢复 SkillAffix 持有的实体 reset 或 Buff recycle 登记。 */
export type BindRestoredSkillAffixObjectReference = (
  reference: SkillAffixObjectReference,
  release: () => void,
) => { dispose(): void };

export interface BuffModifierConditions {
  readonly damage?: readonly (ResolvedActionSequence | undefined)[];
  readonly heal?: readonly (ResolvedActionSequence | undefined)[];
  readonly poise?: readonly (ResolvedActionSequence | undefined)[];
}

/** 元素异常的内置生命周期仍由语义动作驱动；条件图使用同一 Buff 动作宿主与恢复机制。 */
export function attachBuffModifierSequences<Key extends string>(
  definition: CombatBuffDefinition<Key>,
  conditions: BuffModifierConditions,
  resolveOperations: Parameters<typeof attachBuffLifecycleSequences<Key>>[2],
): CombatBuffDefinition<Key> {
  const { actions, ...base } = definition;
  const bound = attachBuffLifecycleSequences(
    base,
    {},
    resolveOperations,
    undefined,
    [],
    undefined,
    [],
    [],
    [],
    conditions,
  );
  return { ...bound, actions };
}

/** 为一份已编译 Buff 定义安装同步生命周期序列。 */
export function attachBuffLifecycleSequences<Key extends string>(
  definition: CombatBuffDefinition<Key>,
  sequences: ResolvedSkillBuffLifecycleSequences,
  resolveOperations: (
    buff: CombatBuff<Key>,
    actionSourceId?: string,
    skillCastInfo?: CombatSkillCastInfo | null,
    operationState?: CombatOperationHostState,
  ) => CombatOperationExecutor,
  currentTarget?: RuntimeTargetRef,
  abilityEventResponses: readonly ResolvedSkillBuffAbilityEventResponse[] = [],
  registerAbilityEventAction?: RegisterBuffAbilityEventAction,
  scheduledSequences: readonly CompiledTimelineAction[] = [],
  igniteEventResponses: readonly ResolvedSkillBuffIgniteEventResponse[] = [],
  skillSlotReplacements: readonly SkillBuffSlotReplacement[] = [],
  modifierConditions: BuffModifierConditions = {},
  registerAbilityEventCallback?: RegisterBuffAbilityEventCallback,
  registerPostSkillCastRequest?: RegisterPostSkillCastRequest,
  resolveProjectileRuntimeDependencies?: (
    definitionOwnerId: string,
  ) => ProjectileRuntimeDependencies,
  bindRestoredSkillAffixObjectReference?: BindRestoredSkillAffixObjectReference,
  semanticEvents?: CombatSemanticEventRuntime,
): CombatBuffDefinition<Key> {
  if (definition.actions !== undefined) {
    throw new Error(
      `buff '${definition.id}' cannot mix legacy lifecycle actions with ordered lifecycle sequences`,
    );
  }

  const runtimes = new WeakMap<CombatBuff<Key>, CombatActionSequenceRuntime>();
  // OnIgnite 的同步临时环境，不写入可恢复的 Buff 状态。
  const ignitePartTransfers = new WeakMap<CombatBuff<Key>, EnemyPartTransferInfo>();
  const eventRegistrations = new WeakMap<CombatBuff<Key>, BuffAbilityEventRegistration[]>();
  const activeEnableSequences = new WeakMap<CombatBuff<Key>, BuffActionSequences>();
  const triggerSequences = new WeakMap<CombatBuff<Key>, BuffActionSequences>();
  interface SkillAffixBinding {
    dispose(): void;
    bindObjectReferences(): void;
  }
  const affixBindings = new WeakMap<CombatBuff<Key>, Map<number, SkillAffixBinding>>();
  const damageSnapshotProgram = new DamageCalculationSnapshotProgram();
  const bindSkillAffixState = (
    buff: CombatBuff<Key>,
    state: SkillAffixState,
    restoring: boolean,
  ): void => {
    if (registerAbilityEventCallback === undefined)
      throw new Error('SkillAffix requires Buff ability-event registration');
    if (state.disposed) throw new Error(`SkillAffix '${state.instanceId}' is already disposed`);
    const affixes = buff.runtimeState.actionHost!.affixes;
    const bindings = affixBindings.get(buff) ?? new Map<number, SkillAffixBinding>();
    if (bindings.has(state.instanceId)) {
      throw new Error(`SkillAffix '${state.instanceId}' is already bound`);
    }
    affixBindings.set(buff, bindings);
    const registrations: AbilityEventRegistration[] = [];
    const objectReferences = new Map<number, { dispose(): void }>();
    const registration: SkillAffixBinding = {
      dispose: () => {
        if (state.disposed) return;
        state.disposed = true;
        state.pendingRequest = false;
        for (const handle of registrations) handle.dispose();
        state.eventSubscriptions.clear();
        state.postSkillRequestRegistrationId = null;
        for (const handle of objectReferences.values()) handle.dispose();
        objectReferences.clear();
        state.objectReferences.clear();
        const index = affixes.indexOf(state);
        if (index !== -1) affixes.splice(index, 1);
        bindings.delete(state.instanceId);
      },
      bindObjectReferences: () => {
        if (objectReferences.size !== 0) {
          throw new Error(`SkillAffix '${state.instanceId}' object references are already bound`);
        }
        if (
          state.objectReferences.size !== 0 &&
          bindRestoredSkillAffixObjectReference === undefined
        ) {
          throw new Error(`SkillAffix '${state.instanceId}' has no object reference binding port`);
        }
        for (const [referenceId, saved] of state.objectReferences) {
          const reference = bindRestoredSkillAffixObjectReference!(saved, () => {
            objectReferences.delete(referenceId);
            state.objectReferences.delete(referenceId);
            decreaseReference();
          });
          objectReferences.set(referenceId, reference);
        }
      },
    };
    const decreaseReference = () => {
      if (!releaseSkillAffixReference(state)) return;
      // Native SkillAffix._DecreaseRefCount ends with Other and an empty cast context.
      if (buff.finish('other', null)) registration.dispose();
    };
    const handle = (published: CombatAbilityEvent<AbilityResponseEventName>) => {
      if (state.disposed) return;
      if (published.event === 'abilityEntitySpawned' || published.event === 'projectileLaunched') {
        if (
          published.payload.sourceId !== buff.owner.ownerId ||
          published.payload.skillCastInfo?.skillCastId !== state.skillCastId
        )
          return;
        const referenceId = state.nextObjectReferenceId++;
        const reference = published.payload.entity.onReset(() => {
          objectReferences.delete(referenceId);
          state.objectReferences.delete(referenceId);
          decreaseReference();
        });
        objectReferences.set(referenceId, reference);
        state.objectReferences.set(referenceId, {
          kind: 'entity',
          target: { kind: 'abilityEntity', instanceId: published.payload.entity.instanceId },
          resetRegistrationId: reference.registrationId,
        });
        state.references++;
        return;
      }
      if (published.event === 'outputBuff') {
        const output = published.payload.buff;
        if (
          published.payload.sourceId !== buff.owner.ownerId ||
          output.affixSkillCastId !== 0 ||
          output.skillCastInfo?.skillCastId !== state.skillCastId
        )
          return;
        const referenceId = state.nextObjectReferenceId++;
        const reference = output.onRecycled(() => {
          objectReferences.delete(referenceId);
          state.objectReferences.delete(referenceId);
          decreaseReference();
        });
        objectReferences.set(referenceId, reference);
        state.objectReferences.set(referenceId, {
          kind: 'buff',
          reference: { ownerId: published.payload.targetId, instanceId: output.instanceId },
          recycleRegistrationId: reference.registrationId,
        });
        state.references++;
        return;
      }
      const event = skillAbilityEvent(published);
      if (event === undefined || event.payload.sourceId !== buff.owner.ownerId) return;
      if (event.event === 'beforeCastSkill') {
        if (startSkillAffixCast(state, event.payload.skillCastId)) decreaseReference();
        return;
      }
      if (event.event === 'skillEnd' && event.payload.skillCastId === state.skillCastId)
        decreaseReference();
    };
    try {
      if (registerPostSkillCastRequest !== undefined) {
        if (restoring && state.postSkillRequestRegistrationId === null) {
          throw new Error(`SkillAffix '${state.instanceId}' has no saved request listener`);
        }
        const requestRegistration = registerPostSkillCastRequest(
          info => prepareSkillAffixRequest(state, info?.skillCastId),
          restoring ? (state.postSkillRequestRegistrationId ?? undefined) : undefined,
        );
        if (!restoring) {
          state.postSkillRequestRegistrationId = requestRegistration.registrationId ?? null;
        }
        registrations.push(requestRegistration);
      } else if (restoring && state.postSkillRequestRegistrationId !== null) {
        throw new Error(`SkillAffix '${state.instanceId}' request listener has no binding port`);
      }
      for (const event of [
        'beforeCastSkill',
        'skillEnd',
        'outputBuff',
        'abilityEntitySpawned',
        'projectileLaunched',
      ] as const) {
        const saved = restoring ? state.eventSubscriptions.get(event) : undefined;
        if (restoring && (saved === undefined || saved.length === 0)) {
          throw new Error(`SkillAffix '${state.instanceId}' has no saved '${event}' subscription`);
        }
        const eventRegistration = registerAbilityEventCallback(event, handle, saved);
        if (!restoring && eventRegistration.subscriptions !== undefined) {
          state.eventSubscriptions.set(event, [...eventRegistration.subscriptions]);
        }
        registrations.push(eventRegistration);
      }
    } catch (error) {
      registration.dispose();
      throw error;
    }
    bindings.set(state.instanceId, registration);
  };
  const runtimeFor = (
    buff: CombatBuff<Key>,
    restoredHost?: BuffActionHostState,
  ): CombatActionSequenceRuntime => {
    let runtime = runtimes.get(buff);
    if (runtime !== undefined) return runtime;
    // 伤害修正条件会在 Buff 外壳构造时先索取宿主，此时恢复动作尚未正式重绑。
    // 已有数据必须直接绑定，不能用空宿主覆盖其中的 Enable/SkillAffix 进度。
    restoredHost ??= buff.runtimeState.actionHost ?? undefined;
    const actionOwner = runtimeTargetFromEntityId(buff.owner.ownerId);
    const context: CombatOperationContext = {
      actionOwnerId: buff.owner.ownerId,
      actionSourceId: buff.sourceId,
      // 普通生命周期使用 owner.selfTargetHandle；事件与点燃入口临时覆盖输入。

      actionInputTargets: singleTargetList(actionOwner),
      ...(actionOwner.kind === 'abilityEntity' ? { actionOwnerAbilityEntity: actionOwner } : {}),
      blackboard: buff.blackboard,
      canExecuteAction: () => buff.isEnabled && !buff.isFinished,
      damageCalculationSnapshots: new DamageCalculationSnapshots(
        damageSnapshotProgram,
        restoredHost?.damageSnapshots,
      ),
      targetContext: new RuntimeTargetContext(
        restoredHost?.targets ?? buff.runtimeState.inheritedTargetGroups ?? undefined,
      ),
      ...(currentTarget === undefined ? {} : { currentTarget }),
      get skillCastInfo() {
        return buff.skillCastInfo ?? undefined;
      },
      overrideEnvironmentSkillCastInfo: info => buff.overrideSkillCastInfo(info),
      buffSourceId: buff.sourceId,
      buffOwnerId: buff.owner.ownerId,
      get partTransferInfo() {
        return ignitePartTransfers.get(buff) ?? buff.runtimeState.partTransferInfo ?? undefined;
      },
      executingBuff: {
        buffId: buff.definition.id,
        buffOwnerId: buff.owner.ownerId,
        buffInstanceId: buff.instanceId,
      },
      ...(resolveProjectileRuntimeDependencies === undefined
        ? {}
        : resolveProjectileRuntimeDependencies(buff.definitionOwnerId)),
      finishCurrentBuff: (reason, sourceId, skillCastInfo) =>
        buff.owner.finishInstance(buff, reason, sourceId, skillCastInfo),
      getCurrentBuffAffixSkillCastId: () => buff.affixSkillCastId,
      hasCurrentBuffDamageSkillCastId: id => buff.runtimeState.recordedDamageSkillCastIds.has(id),
      saveCurrentBuffDamageSkillCastId: id => {
        buff.runtimeState.recordedDamageSkillCastIds.add(id);
      },
      bindCurrentBuffSkillAffix: skillCastId => {
        buff.recordBuffAffixSkillCastId(skillCastId);
        const host = buff.runtimeState.actionHost!;
        const state = createSkillAffixState(host.nextAffixId++, skillCastId);
        host.affixes.push(state);
        bindSkillAffixState(buff, state, false);
        return state.instanceId;
      },
      finishCurrentBuffSkillAffix: affixId => {
        const binding = affixBindings.get(buff)?.get(affixId);
        if (binding === undefined) throw new Error(`SkillAffix '${affixId}' binding is missing`);
        binding.dispose();
      },
      ...(buff.finishParentGlobalBuff === null
        ? {}
        : { finishParentGlobalBuff: buff.finishParentGlobalBuff }),
      getCurrentBuffEnhanceCount: () => buff.enhanceCount,
      getCurrentBuffRemainingDuration: () => buff.remainingDuration,
      setCurrentBuffRemainingDuration: duration => buff.rawSetRemainingDuration(duration),
      refreshCurrentBuffAttributeModifiers: () => buff.refreshAttributeModifierValues(),
      addCurrentBuffChild: child => buff.attachChildBuff(child),
      setCurrentBuffTimePaused: paused => buff.setTimePaused(paused),
    };
    const operationState = restoredHost?.operations ?? createCombatOperationHostState();
    const defaultOperations = resolveOperations(buff, undefined, undefined, operationState);
    const callbackOperations = new WeakMap<CombatOperationContext, CombatOperationExecutor>();
    const operationsFor = (callback?: CombatOperationContext): CombatOperationExecutor => {
      if (callback?.actionSourceId === undefined) return defaultOperations;
      let operations = callbackOperations.get(callback);
      if (operations === undefined) {
        operations = resolveOperations(
          buff,
          callback.actionSourceId,
          callback.skillCastInfo ?? null,
          operationState,
        );
        callbackOperations.set(callback, operations);
      }
      return operations;
    };
    // 回调更换操作来源，但仍使用同一个实例运行时，不能重置 once 和动作黑板作用域。
    runtime = new CombatActionSequenceRuntime(
      {
        comboWindows: defaultOperations.comboWindows,
        frame: defaultOperations.frame,
        ownerTagQuery: callback => {
          const operations = operationsFor(callback);
          if (!operations.ownerTagQuery)
            throw new Error('Buff owner tag queries are not configured');
          return operations.ownerTagQuery(callback);
        },
        aura: {
          targets: (parameters, callback, opening) => {
            const aura = operationsFor(callback).aura;
            if (!aura) throw new Error('Buff Aura target operations are not configured');
            return aura.targets(parameters, callback, opening);
          },
          apply: (parameters, target, callback) => {
            const aura = operationsFor(callback).aura;
            if (!aura) throw new Error('Buff Aura application operations are not configured');
            return aura.apply(parameters, target, callback);
          },
          finish: references => {
            if (!defaultOperations.aura)
              throw new Error('Buff Aura cleanup operations are not configured');
            defaultOperations.aura.finish(references);
          },
        },
        queryTargets: (query, callback) => {
          const operations = operationsFor(callback);
          if (!operations.queryTargets) throw new Error('Buff target queries are not configured');
          return operations.queryTargets(query, callback);
        },
        execute: (step, callback) => operationsFor(callback).execute(step, callback),
        evaluate: (condition, callback) => operationsFor(callback).evaluate(condition, callback),
        prepare: (step, callback) => operationsFor(callback).prepare?.(step, callback),
        end: (step, callback) => operationsFor(callback).end?.(step, callback),
      },
      context,
      {},
      semanticEvents,
      buff.definitionOwnerId,
      restoredHost?.sequenceHost,
    );
    runtimes.set(buff, runtime);
    if (restoredHost !== undefined) return runtime;
    buff.runtimeState.actionHost = {
      operations: operationState,
      affixes: [],
      nextAffixId: 1,
      eventResponses: [],
      sequenceHost: runtime.sequenceHostState,
      targets: context.targetContext!.runtimeState,
      damageSnapshots: context.damageCalculationSnapshots!.runtimeState,
      enable: null,
      trigger: null,
      instantSequences: new Map(),
      scheduled: null,
      skillSlotsReplaced: false,
    };
    return runtime;
  };
  const bindRestoredActions = (buff: CombatBuff<Key>): void => {
    const host = buff.runtimeState.actionHost;
    if (host === null) throw new Error(`buff '${definition.id}' has no saved action host`);
    const runtime = runtimeFor(buff, host);
    for (const affix of host.affixes) bindSkillAffixState(buff, affix, true);
    if (
      scheduledSequences.length !== 0 ||
      skillSlotReplacements.length !== 0 ||
      sequences.enable !== undefined
    )
      buff.bindRestoredDuringEnableAction();
    else if (host.scheduled !== null)
      throw new Error(`buff '${definition.id}' saved an unexpected scheduled action`);
    if (host.trigger !== null) {
      if (sequences.trigger === undefined)
        throw new Error(`buff '${definition.id}' saved an unexpected trigger sequence`);
      triggerSequences.set(
        buff,
        new BuffActionSequences(runtime, sequences.trigger, runtime.context, host.trigger),
      );
    } else if (sequences.trigger !== undefined && buff.isStarted) {
      throw new Error(`buff '${definition.id}' is missing its saved trigger sequence`);
    }
    if (host.enable !== null) {
      if (sequences.enable === undefined)
        throw new Error(`buff '${definition.id}' saved an unexpected enable sequence`);
      activeEnableSequences.set(
        buff,
        new BuffActionSequences(runtime, sequences.enable, runtime.context, host.enable),
      );
    } else if (sequences.enable !== undefined && buff.isEnabled) {
      throw new Error(`buff '${definition.id}' is missing its saved enable sequence`);
    }
    if (buff.isEnabled) registerEventResponses(buff, host.eventResponses);
    else if (host.eventResponses.length !== 0)
      throw new Error(`buff '${definition.id}' has subscriptions while disabled`);
  };
  const bindRestoredRelations = (buff: CombatBuff<Key>): void => {
    const host = buff.runtimeState.actionHost;
    if (host === null) return;
    const bindings = affixBindings.get(buff);
    for (const affix of host.affixes) {
      const binding = bindings?.get(affix.instanceId);
      if (binding === undefined) {
        throw new Error(`SkillAffix '${affix.instanceId}' binding is missing`);
      }
      binding.bindObjectReferences();
    }
  };
  type InstantLifecycle =
    | 'start'
    | 'disable'
    | 'finish'
    | 'dispelled'
    | 'release'
    | 'beforeEnhance'
    | 'enhanceChanged'
    | 'afterEnhance';
  const execute = (
    key: InstantLifecycle,
    buff: CombatBuff<Key>,
    inputTargetId?: string,
    buffFinishContext?: BuffFinishContext,
  ): void => {
    const definition = sequences[key];
    if (definition === undefined) return;
    const runtime = runtimeFor(buff);
    const states = buff.runtimeState.actionHost!.instantSequences;
    // 叠层前后回调以本次施加者为输入目标，来源和实例状态仍属于原 Buff。
    const sequence = new BuffActionSequences(
      runtime,
      definition,
      inheritCombatOperationContext(runtime.context, {
        ...(buffFinishContext === undefined ? {} : { buffFinishContext }),
        ...(inputTargetId === undefined
          ? {}
          : {
              actionInputTargets: singleTargetList(runtimeTargetFromEntityId(inputTargetId)),
            }),
      }),
      states.get(key),
    );
    states.set(key, sequence.runtimeState);
    sequence.executeInstant({});
  };
  const startEnableSequence = (buff: CombatBuff<Key>): void => {
    if (sequences.enable === undefined) return;
    if (activeEnableSequences.has(buff)) {
      throw new Error(`buff '${definition.id}' enable sequence is already active`);
    }
    const sequence = new BuffActionSequences(runtimeFor(buff), sequences.enable);
    activeEnableSequences.set(buff, sequence);
    buff.runtimeState.actionHost!.enable = sequence.runtimeState;
    try {
      sequence.tryExecute({});
    } catch (error) {
      sequence.end({});
      sequence.reset({});
      activeEnableSequences.delete(buff);
      buff.runtimeState.actionHost!.enable = null;
      throw error;
    }
  };
  const endEnableSequence = (buff: CombatBuff<Key>): void => {
    const sequence = activeEnableSequences.get(buff);
    if (sequence === undefined) return;
    sequence.end({});
    sequence.reset({});
    activeEnableSequences.delete(buff);
    buff.runtimeState.actionHost!.enable = null;
  };
  const disposeEventResponses = (buff: CombatBuff<Key>): void => {
    for (const registration of eventRegistrations.get(buff) ?? []) registration.dispose();
    eventRegistrations.delete(buff);
    const host = buff.runtimeState.actionHost;
    if (host !== null) host.eventResponses.length = 0;
  };
  const registerEventResponses = (
    buff: CombatBuff<Key>,
    restoredResponses?: readonly BuffEventResponseState[],
  ): void => {
    if (abilityEventResponses.length === 0) return;
    if (registerAbilityEventAction === undefined) {
      throw new Error(`buff '${definition.id}' has ability event responses, but no event runtime`);
    }
    if (eventRegistrations.has(buff)) {
      throw new Error(`buff '${definition.id}' ability event responses are already active`);
    }
    const registrations: BuffAbilityEventRegistration[] = [];
    const responseStates: BuffEventResponseState[] = [];
    try {
      // Each native SequenceAction owns its registration; equal priority does not merge programs.
      for (const [index, response] of abilityEventResponses.entries()) {
        const restored = restoredResponses?.[index];
        if (restoredResponses !== undefined && restored === undefined) {
          throw new Error(`buff '${definition.id}' saved event responses do not match its program`);
        }
        const runtime = runtimeFor(buff);
        const context = inheritCombatOperationContext(runtime.context, {
          actionOwnerId: buff.owner.ownerId,
          actionSourceId: buff.sourceId,
        });
        const sequence = runtime.createSequence(response.sequence, context, restored?.sequence);
        if (restored === undefined) sequence.reset({});
        const registration = registerAbilityEventAction(
          response.event,
          response.priority,
          (published, actionContext) => {
            if (buff.isFinished) return;
            withAbilityEventResponseContext(context, published, actionContext, () =>
              sequence.executeInstant({}),
            );
          },
          restored?.subscriptions,
        );
        registrations.push(registration);
        responseStates.push({
          sequence: sequence.runtimeState,
          subscriptions: [...(registration.subscriptions ?? [])],
        });
      }
    } catch (error) {
      for (const registration of registrations) registration.dispose();
      throw error;
    }
    if (
      restoredResponses !== undefined &&
      restoredResponses.length !== abilityEventResponses.length
    ) {
      for (const registration of registrations) registration.dispose();
      throw new Error(`buff '${definition.id}' saved event response count does not match`);
    }
    eventRegistrations.set(buff, registrations);
    const savedResponses = buff.runtimeState.actionHost!.eventResponses;
    savedResponses.splice(0, savedResponses.length, ...responseStates);
  };
  // 启用序列的创建、结束和恢复仍由生命周期钩子管理；通过已有的
  // duringEnable 时钟推进其持续动作，使光环能跟随目标集合变化。
  const createEnableSequenceTicker = (): BuffDuringEnableAction<Key> => ({
    createRuntimeInstance: createEnableSequenceTicker,
    bindRestored() {},
    tryExecute: () => true,
    tick: (deltaTime, buff) => activeEnableSequences.get(buff)?.tick(deltaTime, {}),
    end() {},
    reset() {},
  });
  const actions: BuffLifecycleActions<Key> = {
    ...(scheduledSequences.length === 0 &&
    skillSlotReplacements.length === 0 &&
    sequences.enable === undefined
      ? {}
      : {
          duringEnable: new CompositeBuffDuringEnableAction([
            ...(sequences.enable === undefined ? [] : [createEnableSequenceTicker()]),
            ...(scheduledSequences.length === 0
              ? []
              : [new BuffScheduledSequenceAction(scheduledSequences, runtimeFor)]),
            ...(skillSlotReplacements.length === 0
              ? []
              : [
                  new BuffSkillSlotReplacementAction(
                    skillSlotReplacements,
                    resolveOperations,
                    buff => void runtimeFor(buff),
                  ),
                ]),
          ]),
        }),
    ...(sequences.start === undefined && sequences.trigger === undefined
      ? {}
      : {
          start: buff => {
            if (sequences.trigger !== undefined) {
              const sequence = new BuffActionSequences(runtimeFor(buff), sequences.trigger);
              sequence.reset({});
              triggerSequences.set(buff, sequence);
              buff.runtimeState.actionHost!.trigger = sequence.runtimeState;
            }
            execute('start', buff);
          },
        }),
    ...(sequences.enable === undefined && abilityEventResponses.length === 0
      ? {}
      : {
          enable: buff => {
            startEnableSequence(buff);
            try {
              registerEventResponses(buff);
            } catch (error) {
              endEnableSequence(buff);
              throw error;
            }
          },
        }),
    ...(sequences.enable === undefined &&
    sequences.disable === undefined &&
    abilityEventResponses.length === 0
      ? {}
      : {
          disable: buff => {
            disposeEventResponses(buff);
            endEnableSequence(buff);
            execute('disable', buff);
          },
        }),
    ...(sequences.dispelled === undefined
      ? {}
      : {
          dispelled: (buff, sourceId) => execute('dispelled', buff, sourceId),
        }),
    ...(sequences.release === undefined ? {} : { beforeRelease: buff => execute('release', buff) }),
    ...(sequences.beforeEnhance === undefined
      ? {}
      : {
          beforeEnhance: (buff, sourceId) => execute('beforeEnhance', buff, sourceId),
        }),
    ...(sequences.enhanceChanged === undefined
      ? {}
      : {
          enhanceChanged: buff => execute('enhanceChanged', buff),
        }),
    ...(sequences.afterEnhance === undefined
      ? {}
      : {
          afterEnhance: (buff, sourceId) => execute('afterEnhance', buff, sourceId),
        }),
    ...(sequences.trigger === undefined
      ? {}
      : {
          trigger: buff => {
            const sequence = triggerSequences.get(buff);
            if (sequence === undefined)
              throw new Error(`buff '${definition.id}' trigger sequence was not prepared`);
            sequence.executeInstant({});
          },
        }),
    ...(igniteEventResponses.length === 0
      ? {}
      : {
          ignite: (buff, igniteType, sourceId, skillCastInfo, partTransferInfo) => {
            const responses = igniteEventResponses
              .map((response, index) => ({ response, index }))
              .filter(({ response }) => response.igniteType === igniteType);
            if (responses.length === 0) return false;
            const runtime = runtimeFor(buff);
            let finishAfterIgnited = false;
            for (const { response, index } of responses) {
              if (buff.isFinished) break;
              const states = buff.runtimeState.actionHost!.instantSequences;
              const key = `ignite:${index}`;
              const sequence = new BuffActionSequences(
                runtime,
                response.sequences,
                inheritCombatOperationContext(runtime.context, {
                  // OnIgnite 保留 Buff 来源，只把点燃者作为输入目标。
                  actionSourceId: buff.sourceId,
                  ...(skillCastInfo === undefined ? {} : { skillCastInfo }),
                  actionInputTargets: singleTargetList(runtimeTargetFromEntityId(sourceId)),
                }),
                states.get(key),
              );
              states.set(key, sequence.runtimeState);
              if (partTransferInfo !== undefined) ignitePartTransfers.set(buff, partTransferInfo);
              try {
                sequence.executeInstant({});
              } finally {
                ignitePartTransfers.delete(buff);
              }
              finishAfterIgnited ||= response.finishAfterIgnited;
            }
            // 原生 OnIgnite 遍历映射后统一 ConsumeBuff；普通动作提前结束不会补造消费。
            if (finishAfterIgnited)
              buff.owner.finishInstance(buff, 'ignite', sourceId, skillCastInfo ?? null);
            return true;
          },
        }),
    ...(sequences.start === undefined &&
    sequences.enable === undefined &&
    sequences.finish === undefined &&
    abilityEventResponses.length === 0
      ? {}
      : {
          finish: (buff, context) => {
            execute('finish', buff, undefined, context);
            endEnableSequence(buff);
            disposeEventResponses(buff);
          },
          release: buff => {
            endEnableSequence(buff);
            disposeEventResponses(buff);
          },
        }),
  };
  const damageModifiers = definition.damageModifiers?.map((modifier, index) => {
    const sequence = modifierConditions.damage?.[index];
    return sequence === undefined
      ? modifier
      : {
          ...modifier,
          createCondition: (buff: CombatBuff<Key>, state?: ActionSequenceState) =>
            createDamageModifierCondition(
              sequence,
              runtimeFor(buff),
              {
                readBuffNumber: key => buff.blackboard.getNumber(key),
                getBuffAffixSkillCastId: () => buff.affixSkillCastId,
                resolveInputTarget: runtimeTargetFromEntityId,
              },
              state,
            ),
        };
  });
  const healModifiers = definition.healModifiers?.map((modifier, index) => {
    const sequence = modifierConditions.heal?.[index];
    return sequence === undefined
      ? modifier
      : {
          ...modifier,
          createCondition: (buff: CombatBuff<Key>, state?: ActionSequenceState) =>
            createModifierConditionRuntime<HealModifierConditionInput>(
              sequence,
              runtimeFor(buff),
              input => ({
                context: { kind: 'heal', input },
                target: runtimeTargetFromEntityId(
                  input.side === 'healer' ? input.receiverId : input.healerId,
                ),
              }),
              state,
            ),
        };
  });
  const poiseModifiers = definition.poiseModifiers?.map((modifier, index) => {
    const sequence = modifierConditions.poise?.[index];
    return sequence === undefined
      ? modifier
      : {
          ...modifier,
          createCondition: (buff: CombatBuff<Key>, state?: ActionSequenceState) =>
            createModifierConditionRuntime<PoiseModifierConditionInput>(
              sequence,
              runtimeFor(buff),
              input => ({
                context: { kind: 'poise', input },
                target: runtimeTargetFromEntityId(
                  input.side === 'attacker' ? input.defenderId : input.attackerId,
                ),
              }),
              state,
            ),
        };
  });
  return {
    ...definition,
    ...(damageModifiers === undefined ? {} : { damageModifiers }),
    ...(healModifiers === undefined ? {} : { healModifiers }),
    ...(poiseModifiers === undefined ? {} : { poiseModifiers }),
    actions,
    bindRestoredActions,
    bindRestoredRelations,
  };
}
