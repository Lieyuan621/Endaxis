import { attributeModifierValues, CombatAttributeSet } from '../attributes/combatAttributes';
import { cloneCombatAttributes } from '../attributes/combatAttributeExecution';
import type { DamageTag } from '../../game-data/operatorDefinition';
import type { ModifierConditionRuntime } from '../actions/modifierConditionRuntime';
import type {
  AttributeModifierSlot,
  AttributeModifierValues,
  PoiseModifierDefinition,
  PoiseModifierSide,
  PoiseProcessTiming,
} from '../../../../packages/game-data-contract/src/modifiers';
import type { BoundModifier } from '../buffs/buffModifierBinding';
import { resolveBuffModifierNumber } from '../buffs/buffModifierNumberSource';

/** 同一次失衡计算持有的可变倍率快照。 */
export class PoiseCalculationContext {
  readonly #outputAttributes = new CombatAttributeSet<string>();
  readonly #takenAttributes = new CombatAttributeSet<string>();
  readonly #outputModifiers: AttributeModifierValues[] = [];
  readonly #takenModifiers: AttributeModifierValues[] = [];
  constructor(
    readonly attackerId: string,
    readonly defenderId: string,
    readonly tags: readonly DamageTag[],
    outputMultiplier: number,
    takenMultiplier: number,
    attributes?: {
      readonly output: CombatAttributeSet<string>;
      readonly taken: CombatAttributeSet<string>;
    },
  ) {
    if (attributes) {
      cloneCombatAttributes(attributes.output.runtimeState, this.#outputAttributes.runtimeState);
      cloneCombatAttributes(attributes.taken.runtimeState, this.#takenAttributes.runtimeState);
    }
    // 兼容没有实体属性容器的独立伤害输入；已有属性保留原始值和全部公式槽。
    if (!this.#outputAttributes.has('PoiseDamageOutputScalar'))
      this.#outputAttributes.define('PoiseDamageOutputScalar', outputMultiplier, {});
    if (!this.#takenAttributes.has('PoiseDamageTakenScalar'))
      this.#takenAttributes.define('PoiseDamageTakenScalar', takenMultiplier, {});
  }

  get outputMultiplier(): number {
    return this.#outputAttributes.getWithAdditionalModifiers(
      'PoiseDamageOutputScalar',
      this.#outputModifiers,
    );
  }

  get takenMultiplier(): number {
    return this.#takenAttributes.getWithAdditionalModifiers(
      'PoiseDamageTakenScalar',
      this.#takenModifiers,
    );
  }

  modifyScalar(side: PoiseModifierSide, slot: AttributeModifierSlot, value: number): void {
    (side === 'attacker' ? this.#outputModifiers : this.#takenModifiers).push(
      attributeModifierValues(slot, value),
    );
  }

  getEntityId(side: PoiseModifierSide): string {
    return side === 'attacker' ? this.attackerId : this.defenderId;
  }
}

/** 本次失衡计算的只读条件输入；不保存可变结算包。 */
export interface PoiseModifierConditionInput {
  readonly side: PoiseModifierSide;
  readonly attackerId: string;
  readonly defenderId: string;
  readonly tags: readonly DamageTag[];
}

export type PoiseModifier = BoundModifier<
  PoiseModifierDefinition,
  ModifierConditionRuntime<PoiseModifierConditionInput>
>;
export function applyPoiseModifier(
  { runtimeState: { ownerId, definition, numberSource }, condition }: PoiseModifier,
  timing: PoiseProcessTiming,
  side: PoiseModifierSide,
  context: PoiseCalculationContext,
): void {
  if (side !== definition.enabledSide || context.getEntityId(side) !== ownerId) return;
  if (
    condition &&
    !condition.execute({
      side,
      attackerId: context.attackerId,
      defenderId: context.defenderId,
      tags: context.tags ?? [],
    })
  )
    return;
  for (const processor of definition.processors) {
    if (processor.timing !== timing) continue;
    context.modifyScalar(
      processor.side,
      processor.values.slot,
      resolveBuffModifierNumber(numberSource, processor.values.value, 'poise'),
    );
  }
}
