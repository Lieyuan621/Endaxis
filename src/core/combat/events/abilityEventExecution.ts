/**
 * Ability 订阅与同步分发算法。状态由每次调用传入，宿主端口仅在这次调用中使用。
 * 各阶段分别取得遍历副本：本阶段新注册者等下次事件，尚未进入的阶段能看到新增注册。
 */
import type {
  AbilityEventPhase,
  AbilityEventState,
  AbilityEventSubscription,
} from '../state/foundationState';

export function registerAbilityEvent<Event extends PropertyKey>(
  state: AbilityEventState<Event>,
  event: Event,
  phase: AbilityEventPhase,
  handlerId: number,
  priority = 0,
): number {
  if (!Number.isInteger(priority))
    throw new TypeError('ability event action priority must be an integer');
  const id = state.nextRegistrationId++;
  const registry = state.phases[phase];
  const entries = registry.get(event);
  const entry = { id, handlerId, priority };
  if (!entries?.length) registry.set(event, [entry]);
  else if (phase === 'action' && entries[entries.length - 1]!.priority < priority) {
    // 插在第一个低优先级订阅之前，同级仍按注册顺序执行。
    entries.splice(
      entries.findIndex(item => item.priority < priority),
      0,
      entry,
    );
  } else entries.push(entry);
  return id;
}

/** 注销由当前状态决定是否已经完成，不在返回句柄的闭包里另存 disposed。 */
export function unregisterAbilityEvent<Event extends PropertyKey>(
  state: AbilityEventState<Event>,
  event: Event,
  phase: AbilityEventPhase,
  registrationId: number,
): void {
  const registry = state.phases[phase];
  const entries = registry.get(event);
  if (entries === undefined) return;
  const index = entries.findIndex(entry => entry.id === registrationId);
  if (index < 0) return;
  entries.splice(index, 1);
  if (entries.length === 0) registry.delete(event);
}

type ResolveHandler<T> = (id: number) => (context: T) => void;
type Listener<T> = { onAbilityEvent(context: T): void };

function dispatchPhase<T>(
  entries: readonly AbilityEventSubscription[] | undefined,
  resolve: ResolveHandler<T>,
  context: T,
): void {
  if (!entries?.length) return;
  if (entries.length === 1) return resolve(entries[0]!.handlerId)(context);
  // 当前阶段的所有函数须先解析完，避免回调注销同阶段的后续订阅。
  const handlers = entries.map(entry => resolve(entry.handlerId));
  for (const handle of handlers) handle(context);
}

export function dispatchAbilityEvent<
  Event extends PropertyKey,
  T extends { readonly event: Event },
>(
  state: AbilityEventState<Event>,
  context: T,
  resolve: ResolveHandler<T>,
  skillListeners?: readonly Listener<T>[],
  comboListener?: Listener<T>,
): void {
  const { event } = context;
  const { phases } = state;
  dispatchPhase(phases.callback.get(event), resolve, context);
  dispatchPhase(phases.action.get(event), resolve, context);
  dispatchPhase(phases.skill.get(event), resolve, context);
  if (skillListeners?.length) {
    for (const listener of skillListeners.slice()) listener.onAbilityEvent(context);
  }
  dispatchPhase(phases.combo.get(event), resolve, context);
  comboListener?.onAbilityEvent(context);
}
