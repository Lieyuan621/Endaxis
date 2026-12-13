import type { HealthDamageReceiptDetail } from './healthDamage';
import { DAMAGE_SCALE_ZONES, type DamageScaleAccumulator } from './damageScale';
import type { OperatorAttribute } from '../../game-data/operatorDefinition';
import type { ResolvedOperatorPanel } from '../../compiler/resolveOperatorPanel';
import type { CombatAttributeSet } from '../attributes/combatAttributes';
import {
  ATTRIBUTE_MODIFIER_SLOTS,
  ATTRIBUTE_MODIFIER_IDENTITY,
} from '../attributes/combatAttributes';
import {
  ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE,
  type resolveOperatorAttack,
} from '../attributes/operatorAttackAttributes';
import type { AttackReceiptSnapshot } from '../state/foundationState';
export type { AttackReceiptSnapshot } from '../state/foundationState';

/** 攻击公式真正读取的属性，用于实时与快照伤害的直接来源采集。 */
export function attackReceiptAttributes(
  detail: AttackReceiptSnapshot | undefined,
): readonly string[] {
  const result = ['Atk'];
  if (detail === undefined) return result;
  for (const attribute of Object.keys(
    ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE,
  ) as OperatorAttribute[]) {
    if (detail.coefficients[attribute] !== 0) result.push(attribute);
    if (Math.floor(detail.attributes[attribute]) !== 0)
      result.push(ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE[attribute]);
  }
  return result;
}

export function captureAttackReceiptSnapshot(
  panel: ResolvedOperatorPanel,
  attributes: CombatAttributeSet<string>,
  attack: ReturnType<typeof resolveOperatorAttack>,
): AttackReceiptSnapshot | undefined {
  if (panel.attackDetail === undefined) return undefined;
  const totals = { ...ATTRIBUTE_MODIFIER_IDENTITY };
  for (const modifier of attributes.runtimeState.modifiersByAttribute.get('Atk') ?? []) {
    for (const slot of ATTRIBUTE_MODIFIER_SLOTS) {
      if (ATTRIBUTE_MODIFIER_IDENTITY[slot] === 1) totals[slot] *= modifier.values[slot];
      else totals[slot] += modifier.values[slot];
    }
  }
  const definition = attributes.runtimeState.definitions.get('Atk');
  totals.baseAddition += definition?.otherAttributeBaseAddition ?? 0;
  totals.baseFinalMultiplier *= definition?.otherAttributeBaseFinalMultiplier ?? 1;
  totals.finalMultiplier *= definition?.otherAttributeFinalMultiplier ?? 1;
  return {
    ...panel.attackDetail,
    panelAttack: attack.value,
    mainAttribute: panel.mainAttribute,
    secondaryAttribute: panel.secondaryAttribute,
    attributes: attack.attributes,
    coefficients: attack.coefficients,
    attackPercent: totals.baseMultiplier,
    flatAttack: totals.baseFinalAddition,
    runtimeBase: {
      raw: attributes.runtimeState.rawValues.get('Atk') ?? panel.attackBeforeAttributeScalar,
      armed: attributes.getArmed('Atk'),
      value: attributes.has('Atk') ? attack.baseValue : 0,
      minimum: definition?.minimum,
      maximum: definition?.maximum,
      modifiers: totals,
    },
  };
}

const attackSlots = ATTRIBUTE_MODIFIER_SLOTS.map(slot => ({
  slot,
  key: `attackDetailSlot:${slot}` as const,
}));
const scaleKeys = DAMAGE_SCALE_ZONES.map(zone => ({
  zone,
  total: `damageScale:${zone}` as const,
  attacker: `damageScale:${zone}:attacker` as const,
  defender: `damageScale:${zone}:defender` as const,
}));

/** 固定伤害不经过乘区。先记录各区合计，再按相同顺序记录双方明细。 */
export function damageScaleReceiptDetail(
  scales?: DamageScaleAccumulator,
): HealthDamageReceiptDetail {
  const result: Record<string, number> = {};
  for (const field of scaleKeys) result[field.total] = scales?.getZoneValue(field.zone) ?? 1;
  for (const field of scaleKeys) {
    result[field.attacker] = scales?.getSideValue('attacker', field.zone) ?? 1;
    result[field.defender] = scales?.getSideValue('defender', field.zone) ?? 1;
  }
  return result;
}

/** 仅当明细与本次实际攻击完全对应时冻结，不能拿静态构筑冒充动态属性。 */
export function freezeAttackReceiptDetail(
  attack: number,
  detail: AttackReceiptSnapshot | undefined,
): HealthDamageReceiptDetail {
  if (detail === undefined || Math.abs(detail.panelAttack - attack) > Number.EPSILON) return {};
  const base = detail.runtimeBase;
  const fields: Record<string, number> = {};
  if (base) {
    fields.attackDetailRawBase = base.raw;
    fields.attackDetailArmedBase = base.armed;
    fields.attackDetailActualBase = base.value;
    if (base.minimum !== undefined) fields.attackDetailMinimum = base.minimum;
    if (base.maximum !== undefined) fields.attackDetailMaximum = base.maximum;
    for (const { key, slot } of attackSlots) fields[key] = base.modifiers[slot];
  }
  return {
    ...fields,
    attackDetailOperatorBase: detail.operatorBaseAttack,
    attackDetailWeaponBase: detail.weaponBaseAttack,
    attackDetailAttackPercent: detail.attackPercent,
    attackDetailFlatAttack: detail.flatAttack,
    attackDetailMainAttribute: detail.mainAttribute,
    attackDetailSecondaryAttribute: detail.secondaryAttribute,
    attackDetailStrength: detail.attributes.strength,
    attackDetailAgility: detail.attributes.agility,
    attackDetailIntellect: detail.attributes.intellect,
    attackDetailWill: detail.attributes.will,
    attackDetailStrengthCoefficient: detail.coefficients.strength,
    attackDetailAgilityCoefficient: detail.coefficients.agility,
    attackDetailIntellectCoefficient: detail.coefficients.intellect,
    attackDetailWillCoefficient: detail.coefficients.will,
  };
}
