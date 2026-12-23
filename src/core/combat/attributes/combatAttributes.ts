import type { AttributeModifierValues } from '../../../../packages/game-data-contract/src/modifiers.ts';
export {
  ATTRIBUTE_MODIFIER_SLOTS,
  type AttributeModifierSlot,
  type AttributeModifierValues,
} from '../../../../packages/game-data-contract/src/modifiers.ts';

/** 八个槽位的单位值，聚合和来源明细共用。 */
export const ATTRIBUTE_MODIFIER_IDENTITY: AttributeModifierValues = Object.freeze({
  addition: 0,
  multiplier: 0,
  finalAddition: 0,
  finalMultiplier: 1,
  baseAddition: 0,
  baseMultiplier: 0,
  baseFinalAddition: 0,
  baseFinalMultiplier: 1,
});
