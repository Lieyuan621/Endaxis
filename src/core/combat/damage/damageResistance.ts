import { DAMAGE_TYPES, type DamageType } from '../../game-data/operatorDefinition';

/** 新增伤害类型必须明确选择抗性属性或列为不经过抗性的类型。 */
export type ResistibleDamageType = Exclude<DamageType, 'true' | 'lifeDrain' | 'fixed'>;

export const DAMAGE_RESISTANCE_ATTRIBUTES = {
  physical: { resistance: 'PhysicalResistance', damageTaken: 'PhysicalDamageTakenScalar' },
  heat: { resistance: 'FireResistance', damageTaken: 'FireDamageTakenScalar' },
  electric: { resistance: 'PulseResistance', damageTaken: 'PulseDamageTakenScalar' },
  cryo: { resistance: 'CrystResistance', damageTaken: 'CrystDamageTakenScalar' },
  nature: { resistance: 'NaturalResistance', damageTaken: 'NaturalDamageTakenScalar' },
  ether: { resistance: 'EtherResistance', damageTaken: 'EtherDamageTakenScalar' },
} as const satisfies Record<ResistibleDamageType, { resistance: string; damageTaken: string }>;

export function usesDamageResistance(damageType: DamageType): damageType is ResistibleDamageType {
  return Object.hasOwn(DAMAGE_RESISTANCE_ATTRIBUTES, damageType);
}

export const DAMAGE_RESISTANCES = DAMAGE_TYPES.filter(usesDamageResistance).map(type => ({
  type,
  ...DAMAGE_RESISTANCE_ATTRIBUTES[type],
}));
