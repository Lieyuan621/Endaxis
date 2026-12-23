import { type ResistibleDamageType } from './damageResistance';

/** 目标在一次命中开始时冻结的各类伤害抗性。 */
export interface DamageResistanceSnapshot {
  readonly percent: number;
  readonly damageTakenMultiplier: number;
}

/** 目标方对标准主动伤害公式有影响的属性与状态快照。 */
export interface PlayerDamageDefenderSnapshot {
  /** MultiplyAttributeCalculation 在 beforeCalculation 后冻结的目标属性。 */
  readonly calculationAttributeValue?: number;
  readonly defense: number;
  readonly shelterDamageMultiplier: number;
  /** 敌人固定属性 `BreakingAttackDamageTakenScalar`，只参与处决基础值计算。 */
  readonly breakingAttackDamageTakenMultiplier: number;
  readonly resistances: Readonly<Record<ResistibleDamageType, DamageResistanceSnapshot>>;
}
