import type { AbilityEventRegistration } from '../events/abilityEventDispatcher';
import type { AbilityEventSubscriptionReference } from '../state/foundationState';
import type { BuffApplicationHandle } from '../buffs/combatBuffs';
import { BuffChildren } from '../buffs/buffChildren';
import { createAbilityEventHostState, type AbilityEventHostState } from '../state/abilityState';

/** Adapter failure handling, not native gameplay behavior: finish cleanup, then report all errors. */
export function runAbilityHostCleanup(actions: Iterable<() => void>): void {
  const errors: unknown[] = [];
  for (const action of actions) {
    try {
      action();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, 'Ability host cleanup failed');
}

export function failAfterAbilityHostCleanup(error: unknown, actions: Iterable<() => void>): never {
  try {
    runAbilityHostCleanup(actions);
  } catch (cleanupError) {
    throw new AggregateError([error, cleanupError], 'Ability initialization and cleanup failed');
  }
  throw error;
}

/** Ownership shared by projected passive Abilities, not a new battle-event dispatcher. */
export class AbilityEventHostLifecycle {
  readonly #state: AbilityEventHostState;
  readonly #registrations: AbilityEventRegistration[] = [];
  #children?: BuffChildren;
  readonly #cleanup: (() => void)[] = [];
  #disposing = false;

  constructor(state: AbilityEventHostState = createAbilityEventHostState()) {
    this.#state = state;
  }

  get runtimeState(): AbilityEventHostState {
    return this.#state;
  }

  get canExecuteAction(): boolean {
    return this.#state.enabled;
  }

  get acceptsEvents(): boolean {
    return this.#state.enabled && !this.#disposing && !this.#state.disposed;
  }

  enable(): void {
    if (this.#disposing || this.#state.disposed)
      throw new Error('cannot enable a disposed Ability host');
    this.#state.enabled = true;
  }

  register(registration: AbilityEventRegistration): void {
    if (this.#disposing || this.#state.disposed) {
      registration.dispose();
      throw new Error('cannot register with a disposed Ability host');
    }
    this.#registrations.push(registration);
    this.#state.registrations.push([...(registration.subscriptions ?? [])]);
  }

  /**
   * 把恢复后重新建立的处理函数连接到保存订阅；不增加订阅数据，也不改变原注册顺序。
   * 调用方必须按来源程序原顺序绑定，并通过事件目录的 bind 接口取得 registration。
   */
  bindRestoredRegistration(registration: AbilityEventRegistration): void {
    if (this.#disposing || this.#state.disposed) {
      registration.dispose();
      throw new Error('cannot bind a registration to a disposed Ability host');
    }
    if (registration.subscriptions === undefined) {
      registration.dispose();
      throw new Error('restored Ability event registration has no subscription references');
    }
    const saved = this.#state.registrations[this.#registrations.length];
    if (saved === undefined) {
      registration.dispose();
      throw new Error('restored Ability host has more registrations than saved data');
    }
    if (!sameSubscriptions(saved, registration.subscriptions)) {
      registration.dispose();
      throw new Error('restored Ability host registration does not match saved subscriptions');
    }
    this.#registrations.push(registration);
  }

  addChildBuff(child: BuffApplicationHandle): void {
    if (this.#state.disposed) throw new Error('cannot attach a child to a disposed Ability host');
    (this.#children ??= new BuffChildren(this.#state.childBuffs)).attach(child);
  }

  /** 所有 Buff 容器恢复后，按保存身份接回当前分支对象；不再次附着或启动 Buff。 */
  bindRestoredChildren(
    resolve: (reference: BuffApplicationHandle['reference']) => BuffApplicationHandle | undefined,
  ): void {
    if (this.#state.disposed) {
      if (this.#state.childBuffs.length !== 0)
        throw new Error('disposed Ability host still owns child Buffs');
      return;
    }
    if (this.#children) throw new Error('restored Ability host child Buffs are already bound');
    if (this.#state.childBuffs.length)
      this.#children = BuffChildren.restore(this.#state.childBuffs, resolve);
  }

  onDisable(cleanup: () => void): void {
    if (this.#disposing || this.#state.disposed)
      throw new Error('cannot extend a disposed Ability host');
    this.#cleanup.push(cleanup);
  }

  dispose(): void {
    if (this.#disposing || this.#state.disposed) return;
    this.#disposing = true;
    try {
      runAbilityHostCleanup(this.#cleanupActions());
    } finally {
      this.#children?.release();
      this.#state.enabled = false;
      this.#disposing = false;
      this.#state.disposed = true;
    }
  }

  *#cleanupActions(): Generator<() => void> {
    const registrations = this.#registrations.splice(0);
    this.#state.registrations.length = 0;
    for (const registration of registrations) yield () => registration.dispose();
    yield* this.#cleanup.splice(0);
    if (this.#children)
      for (const { child } of this.#children.values()) yield () => child.finish('other', null);
  }
}

function sameSubscriptions(
  saved: readonly AbilityEventSubscriptionReference[],
  current: readonly AbilityEventSubscriptionReference[],
): boolean {
  return (
    saved.length === current.length &&
    saved.every(
      (reference, index) =>
        reference.state === current[index]!.state &&
        reference.event === current[index]!.event &&
        reference.phase === current[index]!.phase &&
        reference.id === current[index]!.id,
    )
  );
}
