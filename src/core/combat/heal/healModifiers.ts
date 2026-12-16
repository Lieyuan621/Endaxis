/** 单次治疗的计算包与治疗修正。 */
import type { GameplayTag } from '../../../../packages/game-data-contract/src/gameplayTags';
import type { CombatVitals } from '../resources/combatVitals';
import type { ModifierConditionRuntime } from '../actions/modifierConditionRuntime';
import type {
  HealModifierDefinition,
  HealModifierSide,
  HealProcessTiming,
} from '../../../../packages/game-data-contract/src/modifiers';
import type { BoundModifier } from '../buffs/buffModifierBinding';
import { resolveBuffModifierNumber } from '../buffs/buffModifierNumberSource';

export class HealCalculationContext {
  constructor(
    readonly healerId: string,
    readonly receiverId: string,
    readonly receiverVitals: CombatVitals,
    public value: number,
    readonly tags: readonly GameplayTag[] = [],
    public healerOutputIncrease = 0,
    public receiverTakenIncrease = 0,
  ) {}

  getEntityId(side: HealModifierSide): string {
    return side === 'healer' ? this.healerId : this.receiverId;
  }
}

/** 本次治疗计算的只读条件输入；不保存可变结算包。 */
export interface HealModifierConditionInput {
  readonly side: HealModifierSide;
  readonly healerId: string;
  readonly receiverId: string;
  readonly tags: readonly GameplayTag[];
}

export type HealModifier = BoundModifier<
  HealModifierDefinition,
  ModifierConditionRuntime<HealModifierConditionInput>
>;
export function applyHealModifier(
  { runtimeState: { ownerId, definition, numberSource }, condition }: HealModifier,
  timing: HealProcessTiming,
  side: HealModifierSide,
  context: HealCalculationContext,
): void {
  if (side !== definition.enabledSide || context.getEntityId(side) !== ownerId) return;
  if (
    condition &&
    !condition.execute({
      side,
      healerId: context.healerId,
      receiverId: context.receiverId,
      tags: context.tags,
    })
  )
    return;
  for (const processor of definition.processors) {
    if (processor.timing !== timing) continue;
    if (processor.kind === 'modifyCalculationResult') {
      context.value *=
        1 +
        resolveBuffModifierNumber(numberSource, processor.baseMultiplier, 'heal') *
          resolveBuffModifierNumber(numberSource, processor.multiplierCount, 'heal');
    } else if (processor.side === 'healer') {
      context.healerOutputIncrease += resolveBuffModifierNumber(
        numberSource,
        processor.addition,
        'heal',
      );
    } else {
      context.receiverTakenIncrease += resolveBuffModifierNumber(
        numberSource,
        processor.addition,
        'heal',
      );
    }
  }
}
