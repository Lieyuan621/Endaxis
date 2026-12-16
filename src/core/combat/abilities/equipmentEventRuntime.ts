/**
 * 已编译配装事件处理器的战斗期运行实例。
 *
 * 每个处理器只注册一次；同一能力的初始化和事件响应共享黑板，序列保持各自状态。具体步骤
 * 仍交给装配层提供的操作执行器，本模块不把武器或装备伪装成技能来源。
 */
import type {
  CompiledEquipmentContribution,
  CompiledEquipmentEventHandler,
  EquipmentContributionSource,
} from '../../compiler/compileEquipment';
import type { EquipmentAbilityEvent } from '../../game-data/equipmentDefinition';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import type { BuffApplicationHandle } from '../buffs/combatBuffs';
import type { AbilityEventRuntimeActionContext } from '../events/abilityEventActionContext';
import type { AbilityEventRegistration } from '../events/abilityEventDispatcher';
import {
  withAbilityEventResponseContext,
  type RegisterAbilityResponse,
} from '../events/abilityEventResponseContext';
import type { CombatAbilityEvent } from '../events/combatAbilityEvent';
import {
  CombatSemanticEventRuntime,
  type CombatSemanticEventContext,
} from '../events/combatSemanticEventRuntime';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import {
  createEquipmentContributionEventState,
  createEquipmentEventState,
  type EquipmentEventState,
  type EquipmentEventHandlerState,
} from '../state/abilityState';
import {
  AbilityEventHostLifecycle,
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from './abilityEventHostLifecycle';

export type RegisterEquipmentAbilityEventAction = (
  operatorId: string,
  ...args: Parameters<RegisterAbilityResponse<EquipmentAbilityEvent>>
) => AbilityEventRegistration;

/** 配装操作执行器用于归因和选择实体状态的稳定上下文。 */
export interface EquipmentEventExecutionContext {
  readonly operatorId: string;
  readonly source: EquipmentContributionSource;
  readonly handlerKey: string;
}

export function equipmentEventActionId({
  source,
  handlerKey,
}: EquipmentEventExecutionContext): string {
  return `equipment:${source.kind}:${source.slug}:${handlerKey}`;
}

export type CreateEquipmentEventOperationExecutor = (
  context: EquipmentEventExecutionContext,
) => CombatOperationExecutor;

/** 纯数值贡献不需要创建装备事件宿主。 */
export function requiresEquipmentRuntime(contribution: CompiledEquipmentContribution): boolean {
  return (
    contribution.eventHandlers.length > 0 ||
    contribution.initializationSequence !== undefined ||
    contribution.enableSequence !== undefined
  );
}

interface EquipmentHost {
  readonly lifecycle: AbilityEventHostLifecycle;
  readonly blackboard: ActionBlackboard;
}

/** 一名干员的全部配装事件监听生命周期；模拟结束后可统一释放。 */
export class EquipmentEventRuntime {
  readonly #operatorId: string;
  readonly #state: EquipmentEventState;
  #disposed = false;
  // 固定配装的被动 Ability 存活到本运行实例释放；不能把子 Buff 挂到触发它的主动技能。
  readonly #hosts = new Map<number, EquipmentHost>();

  get runtimeState(): EquipmentEventState {
    return this.#state;
  }

  constructor(
    semanticEvents: CombatSemanticEventRuntime,
    operatorId: string,
    contributions: readonly CompiledEquipmentContribution[],
    createExecutor: CreateEquipmentEventOperationExecutor,
    registerAbilityEventAction?: RegisterEquipmentAbilityEventAction,
    state?: EquipmentEventState,
  ) {
    this.#operatorId = operatorId;
    this.#state = state ?? createEquipmentEventState();
    const restoring = state !== undefined;
    try {
      for (const [contributionIndex, contribution] of contributions.entries()) {
        if (!requiresEquipmentRuntime(contribution)) continue;
        const saved = this.#state.contributions.get(contributionIndex);
        if (restoring && saved === undefined) {
          throw new Error(`restored equipment contribution '${contributionIndex}' is missing`);
        }
        const blackboard =
          saved === undefined
            ? new ActionBlackboard(contribution.blackboard)
            : ActionBlackboard.bindRuntimeState(saved.blackboard);
        const contributionState =
          saved ?? createEquipmentContributionEventState(blackboard.runtimeState);
        if (contributionState.host.disposed)
          throw new Error(`cannot restore disposed equipment contribution '${contributionIndex}'`);
        if (
          restoring &&
          (contributionState.responses.length !== contribution.eventHandlers.length ||
            contributionState.host.registrations.length !== contribution.eventHandlers.length)
        ) {
          throw new Error(
            `equipment contribution '${contributionIndex}' response state does not match program length`,
          );
        }
        if (saved === undefined)
          this.#state.contributions.set(contributionIndex, contributionState);
        const host = new AbilityEventHostLifecycle(contributionState.host);
        const binding = { lifecycle: host, blackboard };
        this.#hosts.set(contributionIndex, binding);
        for (const [handlerIndex, handler] of contribution.eventHandlers.entries()) {
          const savedResponse = contributionState.responses[handlerIndex];
          if (restoring && savedResponse?.key !== handler.key) {
            throw new Error(
              `equipment contribution '${contributionIndex}' response '${handlerIndex}' does not match '${handler.key}'`,
            );
          }
          const response = savedResponse ?? { key: handler.key, sequence: null };
          const execute = this.#createResponse(
            binding,
            handler,
            () =>
              createExecutor({ operatorId, source: contribution.source, handlerKey: handler.key }),
            response,
          );
          const subscriptions = saved?.host.registrations[handlerIndex];
          if (restoring && !subscriptions)
            throw new Error(`equipment handler '${handler.key}' is missing saved subscriptions`);
          let registration: AbilityEventRegistration;
          if (handler.abilityEvent !== undefined) {
            if (registerAbilityEventAction === undefined) {
              throw new Error(
                `equipment handler '${handler.key}' requires an AbilityEvent registration port`,
              );
            }
            registration = registerAbilityEventAction(
              operatorId,
              handler.abilityEvent,
              handler.priority ?? 0,
              execute,
              subscriptions,
            );
          } else {
            const eventRegistration = {
              ownerOperatorId: operatorId,
              trigger: handler.event,
              phase: 'dataAction' as const,
              priority: handler.priority ?? 0,
              handle: (context: CombatSemanticEventContext) =>
                execute(context.event, context.actionContext),
            };
            registration = semanticEvents.register(eventRegistration, subscriptions);
          }
          if (restoring) {
            host.bindRestoredRegistration(registration);
          } else {
            host.register(registration);
            contributionState.responses.push(response);
          }
        }
      }
      if (restoring && [...this.#state.contributions.keys()].some(index => !this.#hosts.has(index)))
        throw new Error('restored equipment state contains an inactive contribution');
    } catch (error) {
      failAfterAbilityHostCleanup(error, [() => this.dispose()]);
    }
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    try {
      runAbilityHostCleanup(
        [...this.#hosts.values()].map(
          ({ lifecycle }) =>
            () =>
              lifecycle.dispose(),
        ),
      );
    } finally {
      this.#hosts.clear();
    }
  }

  #requireHost(index: number): EquipmentHost {
    const host = this.#hosts.get(index);
    if (!host) throw new Error(`equipment Ability '${index}' is not active`);
    return host;
  }

  /** 原生 Ability.Enable 成功后开放本能力，不提前开放整名干员或整队。 */
  enable(index: number): void {
    this.#requireHost(index).lifecycle.enable();
  }
  assertAllEnabled(): void {
    for (const [index, { lifecycle }] of this.#hosts) {
      if (!lifecycle.acceptsEvents)
        throw new Error(`equipment Ability '${index}' has no completed initialization program`);
    }
  }
  blackboardFor(index: number): ActionBlackboard {
    return this.#requireHost(index).blackboard;
  }
  addChildBuff(index: number, child: BuffApplicationHandle): void {
    this.#requireHost(index).lifecycle.addChildBuff(child);
  }
  bindRestoredChildren(
    resolve: (reference: BuffApplicationHandle['reference']) => BuffApplicationHandle | undefined,
  ): void {
    for (const { lifecycle } of this.#hosts.values()) lifecycle.bindRestoredChildren(resolve);
  }
  onDisable(index: number, cleanup: () => void): void {
    this.#requireHost(index).lifecycle.onDisable(cleanup);
  }
  #createResponse(
    { lifecycle, blackboard }: EquipmentHost,
    handler: CompiledEquipmentEventHandler,
    createOperations: () => CombatOperationExecutor,
    state: EquipmentEventHandlerState,
  ) {
    const context: CombatOperationContext = {
      blackboard,
      canExecuteAction: () => lifecycle.canExecuteAction,
      actionOwnerId: this.#operatorId,
      actionSourceId: this.#operatorId,
      addAbilityChildBuff: child => lifecycle.addChildBuff(child),
    };
    // 同步事件可能重入同一响应。先绑定完整执行器和序列，再判断条件或执行动作。
    const bind = () => {
      const operations = createOperations();
      const sequence = new CombatActionSequenceRuntime(operations, context).createSequence(
        handler.sequence,
        context,
        state.sequence ?? undefined,
      );
      state.sequence = sequence.runtimeState;
      return { operations, sequence };
    };
    let bound = state.sequence ? bind() : undefined;
    return (event: CombatAbilityEvent, actionContext?: AbilityEventRuntimeActionContext) => {
      if (!lifecycle.acceptsEvents) return;
      const { operations, sequence } = (bound ??= bind());
      withAbilityEventResponseContext(context, event, actionContext, () => {
        if (handler.condition !== undefined && !operations.evaluate(handler.condition, context))
          return;
        sequence.executeInstant();
      });
    };
  }
}
