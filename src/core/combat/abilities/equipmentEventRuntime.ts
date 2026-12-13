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
import type {
  AbilityEventRegistration,
  TrackedAbilityEventRegistration,
} from '../events/abilityEventDispatcher';
import { withAbilityEventResponseContext } from '../events/abilityEventResponseContext';
import type { AbilityResponseEvent, CombatAbilityEvent } from '../events/combatAbilityEvent';
import {
  CombatSemanticEventRuntime,
  type CombatSemanticEventContext,
} from '../events/combatSemanticEventRuntime';
import type { CombatOperationContext, CombatOperationExecutor } from '../skills/skillRuntime';
import {
  createEquipmentContributionEventState,
  createEquipmentEventState,
  type EquipmentEventState,
} from '../state/abilityState';
import type { ActionSequenceState } from '../state/actionState';
import type { AbilityEventSubscriptionReference } from '../state/foundationState';
import {
  AbilityEventHostLifecycle,
  failAfterAbilityHostCleanup,
  runAbilityHostCleanup,
} from './abilityEventHostLifecycle';

export type RegisterEquipmentAbilityEventAction = (
  operatorId: string,
  event: EquipmentAbilityEvent,
  priority: number,
  handle: (
    published: CombatAbilityEvent<EquipmentAbilityEvent>,
    actionContext?: AbilityEventRuntimeActionContext,
  ) => void,
  subscriptions?: readonly AbilityEventSubscriptionReference[],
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

/** 一名干员的全部配装事件监听生命周期；模拟结束后可统一释放。 */
export class EquipmentEventRuntime {
  readonly #operatorId: string;
  readonly #state: EquipmentEventState;
  readonly #blackboards = new Map<number, ActionBlackboard>();
  #disposed = false;
  // 固定配装的被动 Ability 存活到本运行实例释放；不能把子 Buff 挂到触发它的主动技能。
  readonly #hosts = new Map<number, AbilityEventHostLifecycle>();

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
        if (
          contribution.eventHandlers.length === 0 &&
          contribution.initializationSequence === undefined &&
          contribution.enableSequence === undefined
        )
          continue;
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
        if (restoring && contributionState.responses.length !== contribution.eventHandlers.length) {
          throw new Error(
            `equipment contribution '${contributionIndex}' response state does not match program length`,
          );
        }
        if (saved === undefined)
          this.#state.contributions.set(contributionIndex, contributionState);
        const host = new AbilityEventHostLifecycle(contributionState.host);
        this.#hosts.set(contributionIndex, host);
        this.#blackboards.set(contributionIndex, blackboard);
        for (const [handlerIndex, handler] of contribution.eventHandlers.entries()) {
          const savedResponse = contributionState.responses[handlerIndex];
          if (savedResponse !== undefined && savedResponse.key !== handler.key) {
            throw new Error(
              `equipment contribution '${contributionIndex}' response '${handlerIndex}' does not match '${handler.key}'`,
            );
          }
          const response = this.#createResponse(
            contributionIndex,
            handler,
            () =>
              createExecutor({ operatorId, source: contribution.source, handlerKey: handler.key }),
            savedResponse?.sequence,
          );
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
              response.execute,
              restoring ? contributionState.host.registrations[handlerIndex] : undefined,
            );
          } else {
            const eventRegistration = {
              ownerOperatorId: operatorId,
              trigger: handler.event,
              phase: 'dataAction' as const,
              priority: handler.priority ?? 0,
              handle: (context: CombatSemanticEventContext) =>
                response.execute(context.event, context.actionContext),
            };
            registration = restoring
              ? semanticEvents.bindRegistration(
                  eventRegistration,
                  contributionState.host.registrations[handlerIndex]!,
                )
              : semanticEvents.register(eventRegistration);
          }
          if (restoring) {
            if (!isTrackedRegistration(registration)) {
              registration.dispose();
              throw new Error(
                `restored equipment response '${contributionIndex}:${handler.key}' has no subscription references`,
              );
            }
            host.bindRestoredRegistration(registration);
          } else {
            host.register(registration);
            contributionState.responses.push({ key: handler.key, sequence: response.state });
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
      runAbilityHostCleanup([...this.#hosts.values()].map(host => () => host.dispose()));
    } finally {
      this.#hosts.clear();
      this.#blackboards.clear();
    }
  }

  /** 原生 Ability.Enable 成功后开放本能力，不提前开放整名干员或整队。 */
  enable(contributionIndex: number): void {
    this.blackboardFor(contributionIndex);
    this.#hosts.get(contributionIndex)!.enable();
  }

  assertAllEnabled(): void {
    for (const index of this.#blackboards.keys()) {
      if (!this.#hosts.get(index)!.acceptsEvents)
        throw new Error(`equipment Ability '${index}' has no completed initialization program`);
    }
  }

  blackboardFor(contributionIndex: number): ActionBlackboard {
    const blackboard = this.#blackboards.get(contributionIndex);
    if (blackboard === undefined)
      throw new Error(`equipment Ability '${contributionIndex}' is not active`);
    return blackboard;
  }

  /** 初始化和事件动作共享被动 Ability 的所有权，不随单次初始化序列结束。 */
  addChildBuff(contributionIndex: number, child: BuffApplicationHandle): void {
    const host = this.#hosts.get(contributionIndex);
    if (host === undefined)
      throw new Error(`equipment Ability '${contributionIndex}' is not active`);
    host.addChildBuff(child);
  }

  /** 所有目标 Buff 容器恢复后，按贡献分别接回其持有的子实例。 */
  bindRestoredChildren(
    resolve: (reference: BuffApplicationHandle['reference']) => BuffApplicationHandle | undefined,
  ): void {
    for (const host of this.#hosts.values()) host.bindRestoredChildren(resolve);
  }

  onDisable(contributionIndex: number, cleanup: () => void): void {
    this.blackboardFor(contributionIndex);
    this.#hosts.get(contributionIndex)!.onDisable(cleanup);
  }

  #createResponse(
    contributionIndex: number,
    handler: CompiledEquipmentEventHandler,
    createOperations: () => CombatOperationExecutor,
    state?: ActionSequenceState,
  ) {
    // 执行链和响应序列同寿命。事件载荷只在本次调用中可见，重入退出后恢复外层。
    let bound: CombatOperationExecutor | undefined;
    const operations = () => (bound ??= createOperations());
    const operationContext = {
      blackboard: this.blackboardFor(contributionIndex),
      canExecuteAction: () => this.#hosts.get(contributionIndex)?.canExecuteAction === true,
      actionOwnerId: this.#operatorId,
      actionSourceId: this.#operatorId,
      addAbilityChildBuff: (child: BuffApplicationHandle) => {
        this.addChildBuff(contributionIndex, child);
      },
    } satisfies CombatOperationContext;
    // 原生队列保存 SequenceAction 实例；不能在同步重入时重新创建 Pending 状态。
    const sequence = new CombatActionSequenceRuntime(
      {
        queryTargets: (query, context) => {
          const executor = operations();
          if (!executor.queryTargets) throw new Error('equipment response requires target queries');
          return executor.queryTargets(query, context);
        },
        prepare: (step, context, data) => operations().prepare?.(step, context, data),
        execute: (step, context, data) => operations().execute(step, context, data),
        end: (step, context, data) => operations().end?.(step, context, data),
        evaluate: (condition, context) => operations().evaluate(condition, context),
      },
      operationContext,
    ).createSequence(handler.sequence, operationContext, state);
    const execute = (
      event: AbilityResponseEvent,
      actionContext?: AbilityEventRuntimeActionContext,
    ): void => {
      if (!this.#hosts.get(contributionIndex)?.acceptsEvents) return;
      withAbilityEventResponseContext(operationContext, event, actionContext, () => {
        if (
          handler.condition !== undefined &&
          !operations().evaluate(handler.condition, operationContext)
        )
          return;
        sequence.executeInstant();
      });
    };
    return { execute, state: sequence.runtimeState };
  }
}

function isTrackedRegistration(
  registration: AbilityEventRegistration,
): registration is TrackedAbilityEventRegistration {
  return 'subscriptions' in registration;
}
