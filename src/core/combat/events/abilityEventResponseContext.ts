import type { AbilityEvent } from '../../../../packages/game-data-contract/src/abilityEvents';
import { RuntimeTargetContext } from '../abilities/runtimeTargetContext';
import type { CombatOperationContext } from '../skills/skillRuntime';
import type { AbilityEventRegistration } from './abilityEventDispatcher';
import type { AbilityEventSubscriptionReference } from '../state/foundationState';
import type { AbilityEventRuntimeActionContext } from './abilityEventActionContext';
import type { CombatAbilityEvent } from './combatAbilityEvent';
import type { CombatSemanticEventContext } from './combatSemanticEventRuntime';

/** Buff 和被动在已确定宿主的环境中注册。同一订阅恢复时带回原来的引用。 */
export type RegisterAbilityResponse<Name extends AbilityEvent = AbilityEvent> = (
  event: Name,
  priority: number,
  handle: (event: CombatAbilityEvent<Name>, context?: AbilityEventRuntimeActionContext) => void,
  subscriptions?: readonly AbilityEventSubscriptionReference[],
) => AbilityEventRegistration;

/** 战斗环境按实体查找事件分发器。 */
export type RegisterAbilityEventAction = <Name extends AbilityEvent>(
  ownerId: string,
  ...args: Parameters<RegisterAbilityResponse<Name>>
) => AbilityEventRegistration;

/**
 * 同步事件响应唯一的临时上下文边界；宿主仍拥有黑板、序列和注册生命周期。
 * 嵌套通知和异常均恢复外层事件与 Trigger，不清空宿主保存的其他目标组。
 * 此处接收内部生产的强类型事件，不是 JSON 输入校验器，也不重新识别事件类别。
 */
export function withAbilityEventResponseContext<T>(
  context: { -readonly [Key in keyof CombatOperationContext]: CombatOperationContext[Key] },
  event: CombatAbilityEvent,
  targets: AbilityEventRuntimeActionContext | undefined,
  execute: () => T,
): T {
  const previous = {
    event: context.event,
    buffFinishContext: context.buffFinishContext,
    targetContext: context.targetContext,
    actionInputTargets: context.actionInputTargets,
  };
  const targetContext = context.targetContext ?? new RuntimeTargetContext();
  try {
    context.event = event;
    context.buffFinishContext = undefined;
    context.actionInputTargets = targets?.inputTarget == null ? [] : [targets?.inputTarget];
    context.targetContext = targetContext;
    return targetContext.withTrigger(targets?.triggerTarget, execute);
  } finally {
    Object.assign(context, previous);
  }
}

/** 触发器筛选后的原生响应使用同一上下文边界。 */
export function withCombatEventResponseContext<T>(
  context: { -readonly [Key in keyof CombatOperationContext]: CombatOperationContext[Key] },
  response: CombatSemanticEventContext,
  execute: () => T,
): T {
  return withAbilityEventResponseContext(context, response.event, response.actionContext, execute);
}
