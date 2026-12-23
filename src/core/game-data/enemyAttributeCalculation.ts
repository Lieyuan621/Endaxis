import type { AttributeModifier } from '../../../packages/game-data-contract/src/modifiers.ts';
import { ATTRIBUTE_MODIFIER_IDENTITY } from '../combat/attributes/combatAttributes';

/** 只计算敌人选择器中的静态出生面板。战斗属性及条件修正由内核处理。 */
export function applyEnemyBirthAttribute(
  attribute: string,
  value: number,
  modifiers: readonly AttributeModifier[],
): number {
  const slots = { ...ATTRIBUTE_MODIFIER_IDENTITY };
  let modified = false;
  for (const modifier of modifiers) {
    if (modifier.attribute !== attribute) continue;
    if (!Number.isFinite(modifier.value))
      throw new TypeError('attribute modifier value must be finite');
    const { slot } = modifier;
    if (slot === 'baseFinalMultiplier' || slot === 'finalMultiplier') slots[slot] *= modifier.value;
    else slots[slot] += modifier.value;
    modified = true;
  }
  if (!modified) return value;
  if (!Number.isFinite(value)) throw new TypeError('raw attribute value must be finite');
  const minimum = ['MaxHp', 'BreakingAttackDamageTakenScalar', 'PoiseRecTimeScalar'].includes(
    attribute,
  )
    ? 0
    : -Infinity;
  const base = Math.max(minimum, value + slots.baseAddition);
  const armed = Math.max(
    minimum,
    (base * Math.max(0, 1 + slots.baseMultiplier) + slots.baseFinalAddition) *
      slots.baseFinalMultiplier,
  );
  return Math.max(
    minimum,
    ((armed + slots.addition) * Math.max(0, 1 + slots.multiplier) + slots.finalAddition) *
      slots.finalMultiplier,
  );
}
