/**
 * 属性快照与七区间伤害倍率之间的原生映射层。
 * 只接受同一伤害包已经冻结的快照；调用过程中修改属性会破坏阶段语义。
 */
import type { DamageTag } from '../../game-data/operatorDefinition';

export const DAMAGE_SCALE_CLASSIFICATIONS = [
  'normalAttack',
  'normalSkill',
  'comboSkill',
  'ultimateSkill',
  'fireBurst',
  'electricBurst',
  'cryoBurst',
  'natureBurst',
  'fireAbnormal',
  'electricAbnormal',
  'cryoAbnormal',
  'natureAbnormal',
] as const;
/** 一次伤害用于选择属性倍率的语义分类。 */
export type DamageScaleClassification = (typeof DAMAGE_SCALE_CLASSIFICATIONS)[number];

export const DAMAGE_SCALE_ATTRIBUTE_KEYS = [
  'physicalDamageIncrease',
  'heatDamageIncrease',
  'electricDamageIncrease',
  'cryoDamageIncrease',
  'natureDamageIncrease',
  'etherDamageIncrease',
  'normalAttackDamageIncrease',
  'normalSkillDamageIncrease',
  'comboSkillDamageIncrease',
  'ultimateSkillDamageIncrease',
  'damageToStaggeredEnemyIncrease',
  'fireBurstDamageIncrease',
  'electricBurstDamageIncrease',
  'cryoBurstDamageIncrease',
  'natureBurstDamageIncrease',
  'fireAbnormalDamageIncrease',
  'electricAbnormalDamageIncrease',
  'cryoAbnormalDamageIncrease',
  'natureAbnormalDamageIncrease',
  'physicalEnhancedDamageIncrease',
  'heatEnhancedDamageIncrease',
  'electricEnhancedDamageIncrease',
  'cryoEnhancedDamageIncrease',
  'natureEnhancedDamageIncrease',
  'etherEnhancedDamageIncrease',
  'physicalVulnerabilityIncrease',
  'heatVulnerabilityIncrease',
  'electricVulnerabilityIncrease',
  'cryoVulnerabilityIncrease',
  'natureVulnerabilityIncrease',
  'etherVulnerabilityIncrease',
] as const;
/** 能够被映射进七区间累加器的属性键。 */
export type DamageScaleAttributeKey = (typeof DAMAGE_SCALE_ATTRIBUTE_KEYS)[number];

/** 转换新版干员 DSL 表达的主动技能分类。 */
export function classifyDamageTags(
  tags: readonly DamageTag[],
): readonly DamageScaleClassification[] {
  const classifications: DamageScaleClassification[] = [];
  if (
    tags.some(tag => ['normalAttack', 'powerAttack', 'plungingAttack', 'dashAttack'].includes(tag))
  ) {
    classifications.push('normalAttack');
  }
  if (tags.includes('normalSkill')) classifications.push('normalSkill');
  if (tags.includes('comboSkill')) classifications.push('comboSkill');
  if (tags.includes('ultimateSkill')) classifications.push('ultimateSkill');
  if (tags.includes('fireBurst')) classifications.push('fireBurst');
  if (tags.includes('electricBurst')) classifications.push('electricBurst');
  if (tags.includes('cryoBurst')) classifications.push('cryoBurst');
  if (tags.includes('natureBurst')) classifications.push('natureBurst');
  if (tags.includes('fireAbnormal') || tags.includes('fireAbnormalInitial'))
    classifications.push('fireAbnormal');
  if (tags.includes('electricAbnormal')) classifications.push('electricAbnormal');
  // 原生 CrystAbnormalInitial | Shatter 共用一次属性注入；不能因同时携带两个标记而翻倍。
  if (tags.includes('cryoAbnormal') || tags.includes('shatter'))
    classifications.push('cryoAbnormal');
  if (tags.includes('natureAbnormal')) classifications.push('natureAbnormal');
  return classifications;
}
