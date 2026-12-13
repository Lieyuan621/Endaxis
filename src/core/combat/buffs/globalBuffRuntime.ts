import type { OperationStepData } from '../state/actionState';
import { requireOperationState } from '../actions/operationStepData';
import type { ConditionFor } from '../actions/combatOperationDispatch';
import type {
  OperationFor,
  ResolvedSkillBuffDefinition,
  CompiledGlobalBuffDefinition,
} from '../../compiler/combatProgram';
import { compareCombatNumbers } from '../../math/combatNumbers';
import {
  logicalAbilityEntityRuntimeId,
  runtimeTargetEntityId,
} from '../../game-data/logicalAbilityEntity';
import type { BuffApplicationSource } from '../../game-data/operatorDefinition';
import { ActionBlackboard, resolveActionValueOperand } from '../actions/actionBlackboard';
import { abilityEventSourceId } from '../events/combatAbilityEvent';
import { operationProducer } from '../receipt/combatObjectIdentity';
import type { CombatObjectRef } from '../receipt/combatReceipt';
import {
  createSharedSpGainModifier,
  createSharedSpRecoveryModifier,
  type SharedSpGainModifierSet,
  type SharedSpRecoveryModifierSet,
} from '../resources/sharedSpGainModifiers';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import type {
  BuffReference,
  GlobalBuffInstanceState,
  SharedSpGainModifier,
  SharedSpRecoveryModifier,
} from '../state/foundationState';
import { createGlobalBuffState, type GlobalBuffState } from '../state/instanceState';
import { COMBAT_FRAME_INTERVAL } from '../time/combatClock';
import type { BuffApplicationHandle, BuffOperationTarget } from './buffOperationExecutor';
import { BuffChildren } from './buffChildren';

/**
 * 单场战斗唯一的 GlobalBuff 实例目录。父实例保留精确身份，子 Buff 只负责把行为
 * 投影到队员 AbilitySystem；任何一个子节点消费父层时都清理同一父实例的全部镜像。
 */
export class GlobalBuffRuntime {
  readonly runtimeState: GlobalBuffState;
  readonly #children = new Map<number, BuffChildren>();

  /** 先移出活动目录。子 Buff 的结束动作可能再次请求结束同一个父实例。 */
  finishInstance(instanceId: number, _reason: 'early' | 'other'): boolean {
    const state = this.runtimeState.instances.get(instanceId);
    if (!state) return false;
    const children = this.#children.get(instanceId);
    if (!children) throw new Error(`global Buff ${instanceId} child bindings are missing`);
    this.runtimeState.instances.delete(instanceId);
    this.#children.delete(instanceId);
    for (const modifier of state.sharedSpGainModifiers)
      this.sharedSpGainModifierSet!.remove(modifier);
    for (const modifier of state.sharedSpRecoveryModifiers)
      this.sharedSpRecoveryModifierSet!.remove(modifier);
    children.finish();
    return true;
  }

  constructor(
    readonly resolvePartyTargets: () => readonly Pick<
      BuffOperationTarget,
      'ownerId' | 'applyScoped'
    >[],
    readonly resolveBuffDefinition: (
      sourceOperatorId: string,
      buffId: string,
    ) => ResolvedSkillBuffDefinition | undefined,
    readonly sharedSpGainModifierSet: SharedSpGainModifierSet | null = null,
    readonly sharedSpRecoveryModifierSet: SharedSpRecoveryModifierSet | null = null,
    restoredState?: GlobalBuffState,
    readonly onCreated?: (state: GlobalBuffInstanceState, producedBy?: CombatObjectRef) => void,
  ) {
    this.runtimeState = restoredState ?? createGlobalBuffState();
  }

  /** 恢复时只接回现有子 Buff 和共享修正，不能重新施加一次。 */
  bindRestoredInstances(
    resolveChild: (reference: BuffReference) => BuffApplicationHandle | undefined,
  ): void {
    for (const state of this.runtimeState.instances.values()) {
      if (this.#children.has(state.instanceId))
        throw new Error(`global Buff ${state.instanceId} is bound twice`);
      for (const modifier of state.sharedSpGainModifiers) {
        if (!this.sharedSpGainModifierSet?.runtimeState.modifiers.includes(modifier)) {
          throw new Error(`global Buff ${state.instanceId} shared SP gain modifier is missing`);
        }
      }
      for (const modifier of state.sharedSpRecoveryModifiers) {
        if (!this.sharedSpRecoveryModifierSet?.runtimeState.modifiers.includes(modifier)) {
          throw new Error(`global Buff ${state.instanceId} shared SP recovery modifier is missing`);
        }
      }
      this.#children.set(state.instanceId, BuffChildren.restore(state.children, resolveChild));
    }
  }

  add(input: {
    readonly producedBy?: CombatObjectRef;
    readonly id: string;
    readonly definition: CompiledGlobalBuffDefinition;
    readonly sourceId: string;
    /** 执行 CreateGlobalBuff 的 AbilitySystem；battle 归因本身不是动作/定义所有者。 */
    readonly sourceActionOwnerId?: string;
    readonly sourceActionId?: string;
    readonly blackboardValues: Readonly<Record<string, number>>;
  }): number {
    const { id, definition, sourceId, sourceActionId, sourceActionOwnerId, blackboardValues } =
      input;
    if (definition.children.length === 0) {
      throw new Error(`global buff '${id}' requires at least one child Buff`);
    }
    if (definition.stackingType === 'stack') {
      const maximum = definition.maxStackCount;
      if (maximum === undefined || !Number.isInteger(maximum) || maximum <= 0) {
        throw new Error(`global buff '${id}' stack requires a positive integer maximum`);
      }
      let oldest: number | undefined;
      let count = 0;
      for (const instance of this.runtimeState.instances.values()) {
        if (instance.id !== id) continue;
        oldest ??= instance.instanceId;
        if (++count >= maximum) {
          this.finishInstance(oldest, 'other');
          break;
        }
      }
    } else if (definition.stackingType !== 'unlimited') {
      throw new Error(`global buff '${id}' stacking '${definition.stackingType}' is unsupported`);
    }
    const blackboard = new ActionBlackboard(definition.blackboard);
    blackboard.assign(blackboardValues);
    const duration = resolveGlobalDuration(id, definition, blackboard);
    const gainModifiers: SharedSpGainModifier[] = [];
    const recoveryModifiers: SharedSpRecoveryModifier[] = [];
    for (const modifier of definition.sharedSpModifiers ?? []) {
      const value = resolveActionValueOperand(modifier.value, blackboard);
      if (modifier.attribute === 'spRecovery') {
        if (this.sharedSpRecoveryModifierSet === null) {
          throw new Error(`global buff '${id}' requires the shared SP recovery modifier system`);
        }
        recoveryModifiers.push(createSharedSpRecoveryModifier(modifier.operation, value));
      } else {
        if (this.sharedSpGainModifierSet === null) {
          throw new Error(`global buff '${id}' requires the shared SP gain modifier system`);
        }
        gainModifiers.push(
          createSharedSpGainModifier(
            modifier.attribute,
            modifier.operation,
            value,
            modifier.applyToReturnSpGain,
          ),
        );
      }
    }
    gainModifiers.forEach(modifier => this.sharedSpGainModifierSet!.add(modifier));
    recoveryModifiers.forEach(modifier => this.sharedSpRecoveryModifierSet!.add(modifier));
    const state: GlobalBuffInstanceState = {
      id,
      instanceId: this.runtimeState.nextInstanceId++,
      sourceId,
      sourceActionId,
      children: [],
      sharedSpGainModifiers: gainModifiers,
      sharedSpRecoveryModifiers: recoveryModifiers,
      remainingDuration: duration,
    };
    const { instanceId } = state;
    const children = new BuffChildren(state.children);
    this.#children.set(instanceId, children);
    this.runtimeState.instances.set(instanceId, state);
    try {
      this.onCreated?.(state, input.producedBy);
      if (!this.runtimeState.instances.has(instanceId)) return instanceId;
      for (const target of this.resolvePartyTargets()) {
        if (target.applyScoped === undefined) {
          throw new Error(`global buff child target '${target.ownerId}' is not scoped`);
        }
        for (const child of definition.children) {
          const childDefinition = this.resolveBuffDefinition(
            sourceActionOwnerId ?? sourceId,
            child.buffId,
          );
          if (childDefinition === undefined) {
            throw new Error(`global buff '${id}' child definition '${child.buffId}' is missing`);
          }
          const handle = target.applyScoped({
            producedBy: { kind: 'globalBuff', instanceId: state.instanceId },
            buffId: child.buffId,
            definition: childDefinition,
            sourceId,
            ...(sourceActionOwnerId === undefined
              ? {}
              : { definitionOwnerId: sourceActionOwnerId }),
            ...(sourceActionId === undefined ? {} : { sourceActionId }),
            blackboardValues: Object.fromEntries(
              Object.entries(child.blackboardAssignments).map(([key, value]) => [
                key,
                resolveActionValueOperand(value, blackboard),
              ]),
            ),
            finishParentGlobalBuff: reason => this.finishInstance(instanceId, reason),
          });
          // 子 Buff 启用时可能同步消费父层，此时新句柄还没有挂接。
          if (!this.runtimeState.instances.has(instanceId)) {
            handle?.finish('other', null);
            return instanceId;
          }
          if (handle) children.attach(handle);
        }
      }
    } catch (error) {
      this.finishInstance(instanceId, 'other');
      throw error;
    }
    return instanceId;
  }

  advanceFrame(): void {
    this.advance(COMBAT_FRAME_INTERVAL);
  }

  /** 全局 Buff 由 BattleManager 按全局缩放时间推进，不能借用施法者时钟。 */
  advance(deltaSeconds: number): void {
    // 结束回调创建的下一批从下一帧开始计时。
    const limit = this.runtimeState.nextInstanceId;
    for (const instance of this.runtimeState.instances.values()) {
      if (instance.instanceId >= limit) break;
      if (instance.remainingDuration === null) continue;
      instance.remainingDuration -= deltaSeconds;
      if (instance.remainingDuration <= 1e-8) this.finishInstance(instance.instanceId, 'other');
    }
  }

  /** 当前模型的父实例同步启用；统计父实例，不把各队员的镜像重复计数。 */
  getCount(id: string): number {
    let count = 0;
    for (const instance of this.runtimeState.instances.values()) if (instance.id === id) count++;
    return count;
  }

  /** 原生 FinishGlobalBuff(finishAll=true) 按稳定 ID 清理全部同名父实例。 */
  finishAllByIds(ids: readonly string[], reason: 'early' | 'other'): boolean {
    const limit = this.runtimeState.nextInstanceId;
    let finished = false;
    for (const id of ids) {
      for (const instance of this.runtimeState.instances.values()) {
        if (instance.instanceId >= limit) break;
        if (instance.id === id)
          finished = this.finishInstance(instance.instanceId, reason) || finished;
      }
    }
    return finished;
  }
}

function resolveGlobalDuration(
  id: string,
  definition: CompiledGlobalBuffDefinition,
  blackboard: ActionBlackboard,
): number | null {
  const duration = definition.durationSeconds;
  if (duration === undefined) return null;
  const value =
    typeof duration === 'number' ? duration : blackboard.getNumber(duration.blackboardKey);
  if (value === undefined || !Number.isFinite(value) || value < 0) {
    throw new Error(`global buff '${id}' duration is missing or invalid`);
  }
  return value;
}

export interface GlobalBuffOperationDependencies {
  readonly queryTargets?: CombatOperationExecutor['queryTargets'];
  readonly sourceId: string;
  readonly sourceActionId?: string;
  readonly runtime: GlobalBuffRuntime;
}

export class GlobalBuffOperationExecutor {
  constructor(readonly dependencies: GlobalBuffOperationDependencies) {}

  execute(
    step: OperationFor<'globalBuffs'>,
    context?: CombatOperationContext,
    data?: OperationStepData,
  ): boolean {
    if (step.kind === 'finishParentGlobalBuff') {
      if (context?.finishParentGlobalBuff === undefined) {
        throw new Error('finishParentGlobalBuff requires a GlobalBuff child lifecycle context');
      }
      return context.finishParentGlobalBuff(step.parameters.reason);
    }
    if (step.kind === 'finishGlobalBuffsById') {
      return this.dependencies.runtime.finishAllByIds(
        step.parameters.globalBuffIds,
        step.parameters.reason,
      );
    }
    if (context === undefined) throw new Error('createGlobalBuff requires an action blackboard');
    const state = step.parameters.finishByAction
      ? requireOperationState(data, step.kind)
      : undefined;
    if (state?.active !== undefined) {
      throw new Error('action-duration createGlobalBuff step is already active');
    }
    const count =
      step.parameters.count === undefined
        ? 1
        : resolveActionValueOperand(step.parameters.count, context.blackboard);
    if (!Number.isFinite(count)) throw new RangeError('createGlobalBuff count must be finite');
    let sourceId: string;
    if (step.parameters.source === 'enemy') {
      const query = this.dependencies.queryTargets;
      if (!query) throw new Error('enemy GlobalBuff source requires an action target query');
      const target = query({ kind: 'fixed', target: 'enemy' }, context)[0];
      if (target === undefined) return false;
      const id = runtimeTargetEntityId(target);
      if (id === undefined) throw new Error('GlobalBuff source must be an entity');
      sourceId = id;
    } else
      sourceId =
        step.parameters.source === 'battle'
          ? 'battle'
          : step.parameters.source === undefined
            ? this.dependencies.sourceId
            : resolveGlobalBuffSource(step.parameters.source, this.dependencies.sourceId, context);
    const created: number[] | undefined = state ? [] : undefined;
    for (let index = 0; index < count; index += 1) {
      const instanceId = this.dependencies.runtime.add({
        producedBy: operationProducer(context, {
          ownerId: this.dependencies.sourceId,
          actionId: this.dependencies.sourceActionId,
        }),
        id: step.parameters.globalBuffId,
        definition: step.parameters.definition,
        sourceId,
        sourceActionOwnerId: this.dependencies.sourceId,
        sourceActionId: this.dependencies.sourceActionId,
        blackboardValues: Object.fromEntries(
          Object.entries(step.parameters.blackboardAssignments ?? {}).map(([key, value]) => [
            key,
            resolveActionValueOperand(value, context.blackboard),
          ]),
        ),
      });
      created?.push(instanceId);
    }
    if (state) state.active = created;
    return true;
  }

  end(
    step: OperationFor<'globalBuffs'>,
    _context?: CombatOperationContext,
    data?: OperationStepData,
  ): void {
    if (step.kind !== 'createGlobalBuff' || !step.parameters.finishByAction) return;
    const state = requireOperationState(data, step.kind);
    if (!state.active) return;
    for (const instance of state.active)
      this.dependencies.runtime.finishInstance(instance, 'other');
    delete state.active;
  }

  evaluate(condition: ConditionFor<'globalBuffs'>, context?: CombatOperationContext): boolean {
    if (!context) throw new Error('globalBuffCountCompare requires an action context');
    return compareCombatNumbers(
      this.dependencies.runtime.getCount(condition.globalBuffId),
      resolveActionValueOperand(condition.value, context.blackboard),
      condition.operator,
    );
  }
}

function resolveGlobalBuffSource(
  source: BuffApplicationSource,
  operatorId: string,
  context?: CombatOperationContext,
): string {
  if (source === 'caster') return operatorId;
  if (source === 'buffOwner') {
    if (context?.buffOwnerId === undefined)
      throw new Error('buffOwner GlobalBuff source requires a Buff lifecycle context');
    return context.buffOwnerId;
  }
  if (source === 'buffSource') {
    if (context?.buffSourceId === undefined)
      throw new Error('buffSource GlobalBuff source requires a Buff lifecycle context');
    return context.buffSourceId;
  }
  if (source === 'eventSource') {
    if (context?.event === undefined)
      throw new Error('eventSource GlobalBuff source requires an event context');
    return abilityEventSourceId(context.event);
  }
  if (source === 'currentAbilityEntity') {
    const target = context?.currentTarget;
    if (target?.kind !== 'abilityEntity') {
      throw new Error('currentAbilityEntity GlobalBuff source requires an active entity target');
    }
    return logicalAbilityEntityRuntimeId(target.instanceId);
  }
  throw new Error(`unsupported GlobalBuff source '${source}'`);
}
