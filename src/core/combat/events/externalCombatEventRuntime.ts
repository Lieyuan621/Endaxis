import type { ExternalCombatEventInput } from '../state/environmentState';
import type { CombatClock } from '../time/combatClock';

export interface ExternalCombatEventRuntimeOptions {
  readonly receiveHit?: (operatorId: string) => void;
  readonly controlComboCooldown?: (operatorId: string, mode: 'cooldown' | 'ready') => void;
  readonly clock: CombatClock;
}

export class ExternalCombatEventRuntime {
  constructor(private readonly options: ExternalCombatEventRuntimeOptions) {}
  #pickupFrame: number | undefined;
  readonly #pickups: { operatorId: string; group: string }[] = [];

  /** 拾取区可在外部事件阶段前后触发。每个标记只供同帧的一个匹配对象使用。 */
  consumePickup(
    operatorId: string,
    group: string,
    inputs?: readonly ExternalCombatEventInput[],
  ): boolean {
    const frame = this.options.clock.frame;
    if (this.#pickupFrame !== frame) {
      this.#pickupFrame = frame;
      this.#pickups.length = 0;
      for (const input of inputs ?? []) {
        if (input.kind === 'pickup')
          this.#pickups.push({ operatorId: input.operatorId, group: input.group });
      }
    }
    const index = this.#pickups.findIndex(
      input => input.operatorId === operatorId && input.group === group,
    );
    if (index === -1) return false;
    this.#pickups.splice(index, 1);
    return true;
  }

  applyInputs(inputs?: readonly ExternalCombatEventInput[]): void {
    if (!inputs) return;
    for (const input of inputs) {
      validateExternalEvent(input);
      this.#processInput(input);
    }
  }

  #processInput(input: ExternalCombatEventInput): void {
    if (input.kind === 'pickup') return; // 由拾取区在查询目标时消费。
    if (input.kind === 'operatorHit') {
      this.options.receiveHit?.(input.operatorId);
      return;
    }
    if (this.options.controlComboCooldown === undefined)
      throw new Error('combo cooldown control handler is missing');
    for (const operatorId of input.operatorIds) {
      this.options.controlComboCooldown(operatorId, input.mode);
    }
  }
}

export function validateExternalEvent(input: ExternalCombatEventInput): void {
  if (input.kind === 'comboCooldownControl') {
    if (!input.operatorIds.length || input.operatorIds.some(id => !id.length))
      throw new TypeError('combo cooldown control requires operator IDs');
  } else if (!input.operatorId.length) {
    throw new TypeError(`${input.kind} requires an operator ID`);
  }
}
