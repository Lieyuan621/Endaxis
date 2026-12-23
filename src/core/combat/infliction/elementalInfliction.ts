/** 元素附着的资源标签和数值编号，供生成器与战斗程序编译共用。 */
import type { InflictionElement } from '../../game-data/operatorDefinition';

/** 各元素附着的原生标签，供附着查询与移除共用。 */
export const ELEMENTAL_ATTACHMENT_TAGS = {
  heat: 'Skill/Character/Common/SpellInflict/FireInflict',
  electric: 'Skill/Character/Common/SpellInflict/PulseInflict',
  cryo: 'Skill/Character/Common/SpellInflict/CrystInflict',
  nature: 'Skill/Character/Common/SpellInflict/NaturalInflict',
} as const satisfies Record<InflictionElement, string>;

/** 原生 EnergyShardType；条件 savedKey 与复合状态载荷共用同一编号。 */
export const NATIVE_ELEMENT_VALUES: Readonly<Record<InflictionElement, number>> = {
  heat: 0,
  electric: 1,
  cryo: 2,
  nature: 3,
};
