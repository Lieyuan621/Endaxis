/**
 * 将构筑期四维和运行时攻击派生系数接入同一属性集。
 * Buff 必须修改这里的原生系数属性；伤害快照再从同一实例读取动态攻击。
 */
import { type OperatorAttribute } from '../../game-data/operatorDefinition';
import {
  MAIN_ATTRIBUTE_ATTACK_FACTOR,
  SECONDARY_ATTRIBUTE_ATTACK_FACTOR,
} from '../../game-data/battleConstants';
import { type DamageScaleAttributeKey } from '../damage/damageScaleAttributes';

export const ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE = {
  strength: 'AtkIncreaseFactorFromStr',
  agility: 'AtkIncreaseFactorFromAgi',
  intellect: 'AtkIncreaseFactorFromWisd',
  will: 'AtkIncreaseFactorFromWill',
} as const satisfies Readonly<Record<OperatorAttribute, string>>;

export function baseAttackFactor(
  attribute: OperatorAttribute,
  input: {
    mainAttribute: OperatorAttribute;
    secondaryAttribute: OperatorAttribute;
  },
) {
  return (
    (input.mainAttribute === attribute ? MAIN_ATTRIBUTE_ATTACK_FACTOR : 0) +
    (input.secondaryAttribute === attribute ? SECONDARY_ATTRIBUTE_ATTACK_FACTOR : 0)
  );
}

export const EQUIPMENT_DAMAGE_SCALE_ATTRIBUTES: Readonly<Record<string, DamageScaleAttributeKey>> =
  {
    normalAttack: 'normalAttackDamageIncrease',
    battleSkill: 'normalSkillDamageIncrease',
    comboSkill: 'comboSkillDamageIncrease',
    ultimate: 'ultimateSkillDamageIncrease',
    physical: 'physicalDamageIncrease',
    heat: 'heatDamageIncrease',
    electric: 'electricDamageIncrease',
    cryo: 'cryoDamageIncrease',
    nature: 'natureDamageIncrease',
    ether: 'etherDamageIncrease',
    staggeredEnemy: 'damageToStaggeredEnemyIncrease',
  };
