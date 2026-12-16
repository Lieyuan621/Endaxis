import type { AbilityEventState } from '../state/foundationState';
import { createKillEvent } from './killEventTestFixture';
import type { CombatAbilityEvent, AbilityEventPayloadMap } from './combatAbilityEvent';
import { AbilityEventDispatcher } from './abilityEventDispatcher';
import {
  CombatSemanticEventRuntime,
  type RegisterCombatAbilityEvent,
} from './combatSemanticEventRuntime';

export function createDamageActionEvent(
  skillCastInfo: AbilityEventPayloadMap['beforeDamageAction']['skillCastInfo'],
): CombatAbilityEvent<'beforeDamageAction'> {
  return {
    event: 'beforeDamageAction',
    payload: { sourceId: 'operator', tags: [], gameplayTags: [], skillCastInfo },
  };
}

/** 测试也使用真实公共分发器，不能通过旧语义 emit 绕过原生发布阶段。 */
export function createNativeEventFixture(state?: AbilityEventState<keyof AbilityEventPayloadMap>) {
  const dispatcher = new AbilityEventDispatcher<
    keyof AbilityEventPayloadMap,
    AbilityEventPayloadMap
  >(state);
  const register: RegisterCombatAbilityEvent = (request, handle) =>
    dispatcher.subscribe(request, handle, request.subscriptions?.[0]);
  const semanticEvents = new CombatSemanticEventRuntime(register);
  const emitAddedBuff = (payload: AbilityEventPayloadMap['addedBuff']) =>
    dispatcher.dispatch({ event: 'addedBuff', payload }, []);
  const emitConsumedBuff = (payload: AbilityEventPayloadMap['buffConsumed']) =>
    dispatcher.dispatch({ event: 'buffConsumed', payload }, []);
  const emitOutputDamage = (payload: Partial<AbilityEventPayloadMap['outputDamage']>) =>
    dispatcher.dispatch(
      { event: 'outputDamage', payload: { ...createKillEvent().payload, ...payload } },
      [],
    );
  return {
    dispatcher,
    register,
    semanticEvents,
    emitAddedBuff,
    emitConsumedBuff,
    emitOutputDamage,
  };
}
