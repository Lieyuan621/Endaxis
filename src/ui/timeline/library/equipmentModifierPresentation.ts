import type {
  EquipmentModifierDefinition,
  EquipmentTraitDisplayDefinition,
} from '../../../core/game-data/equipmentDefinition';
import { publicAssetUrl } from '../../../utils/publicAssetUrl';

export const EQUIPMENT_MODIFIER_ICON_PATHS: Readonly<Record<string, string>> = Object.freeze({
  primary_ability: publicAssetUrl('/icons/icon_battle_primary_attribute_all_up.webp'),
  secondary_ability: publicAssetUrl('/icons/icon_battle_primary_attribute_all_up.webp'),
  strength: publicAssetUrl('/icons/icon_attribute_str.webp'),
  agility: publicAssetUrl('/icons/icon_attribute_agi.webp'),
  intellect: publicAssetUrl('/icons/icon_attribute_wisd.webp'),
  will: publicAssetUrl('/icons/icon_attribute_will.webp'),
  attack: publicAssetUrl('/icons/icon_battle_buff_atk_up.webp'),
  hp: publicAssetUrl('/icons/icon_attribute_maxHp.webp'),
  crit_rate: publicAssetUrl('/icons/icon_attribute_criticalRate.webp'),
  crit_dmg: publicAssetUrl('/icons/icon_attribute_criticalDamageIncrease.webp'),
  blaze_dmg: publicAssetUrl('/icons/icon_battle_fire_dmg_up.webp'),
  emag_dmg: publicAssetUrl('/icons/icon_battle_pulse_dmg_up.webp'),
  cold_dmg: publicAssetUrl('/icons/icon_battle_cryst_dmg_up.webp'),
  nature_dmg: publicAssetUrl('/icons/icon_battle_natural_dmg_up.webp'),
  physical_dmg: publicAssetUrl('/icons/icon_physical_damage_increase.webp'),
  arts_dmg: publicAssetUrl('/icons/icon_battle_spell_up.webp'),
  attack_dmg_bonus: publicAssetUrl('/icons/icon_normal_atk_efficiency.webp'),
  skill_dmg_bonus: publicAssetUrl('/icons/icon_normal_skill_efficiency.webp'),
  link_dmg_bonus: publicAssetUrl('/icons/icon_comboskill_cooldown_scalar.webp'),
  ultimate_dmg_bonus: publicAssetUrl('/icons/icon_ultimate_skill_efficiency.webp'),
  all_skill_dmg_bonus: publicAssetUrl('/icons/icon_battle_affix_enhance.webp'),
  broken_dmg_bonus: publicAssetUrl('/icons/icon_attr_damage_to_broken_unit_increase.webp'),
  healing_effect: publicAssetUrl('/icons/icon_heal_output_increase.webp'),
  final_dmg_reduction: publicAssetUrl('/icons/icon_battle_affix_shelter.webp'),
  originium_arts_power: publicAssetUrl('/icons/icon_originium_arts.webp'),
  ult_charge_eff: publicAssetUrl('/icons/icon_ultimate_sp_gain_scalar.webp'),
  link_cd_reduction: publicAssetUrl('/icons/icon_comboskill_cooldown_scalar.webp'),
  susceptibility: publicAssetUrl('/icons/icon_battle_affix_vulnerable.webp'),
  susceptibility_physical: publicAssetUrl('/icons/icon_battle_affix_physical_vulnerable.webp'),
  susceptibility_heat: publicAssetUrl('/icons/icon_battle_affix_fire_vulnerable.webp'),
  susceptibility_cryo: publicAssetUrl('/icons/icon_battle_affix_cryst_vulnerable.webp'),
  susceptibility_electric: publicAssetUrl('/icons/icon_battle_affix_pulse_vulnerable.webp'),
  susceptibility_nature: publicAssetUrl('/icons/icon_battle_affix_natural_vulnerable.webp'),
});

export function getEquipmentModifierIconPath(modifierId: string): string | null {
  return Object.hasOwn(EQUIPMENT_MODIFIER_ICON_PATHS, modifierId)
    ? EQUIPMENT_MODIFIER_ICON_PATHS[modifierId]!
    : null;
}

export function getEquipmentModifierLabel(modifierId: string, t: (key: string) => string): string {
  const filterKey = `timelineGrid.equipmentDialog.affixFilters.${modifierId}`;
  const filterLabel = t(filterKey);
  if (filterLabel !== filterKey) return filterLabel;
  const statKey = `stats.${modifierId}`;
  const statLabel = t(statKey);
  return statLabel === statKey ? modifierId : statLabel;
}

export interface EquipmentModifierProjection {
  readonly modifierId: string;
  readonly values: readonly number[];
  readonly percent: boolean;
}

const DAMAGE_SCALE_MODIFIER_IDS = {
  normalAttack: 'attack_dmg_bonus',
  battleSkill: 'skill_dmg_bonus',
  comboSkill: 'link_dmg_bonus',
  ultimate: 'ultimate_dmg_bonus',
  physical: 'physical_dmg',
  heat: 'blaze_dmg',
  electric: 'emag_dmg',
  cryo: 'cold_dmg',
  nature: 'nature_dmg',
  ether: 'arts_dmg',
  staggeredEnemy: 'broken_dmg_bonus',
} as const;

function levelValues(value: number | readonly number[]): readonly number[] {
  return typeof value === 'number' ? [value] : value;
}

const PANEL_MODIFIERS = {
  attackFlat: ['attack', false],
  attackPercent: ['attack', true],
  healthFlat: ['hp', false],
  healthPercent: ['hp', true],
  defenseFlat: ['defense', false],
  defensePercent: ['defense', true],
  criticalRate: ['crit_rate', true],
  criticalDamage: ['crit_dmg', true],
  artsIntensity: ['originium_arts_power', false],
  ultimateEnergyGainEfficiency: ['ult_charge_eff', true],
  skillCooldownReduction: ['link_cd_reduction', true],
  staggerDamagePercent: ['stagger_damage', true],
} as const;

function damageBonusId(
  modifier: Extract<EquipmentModifierDefinition, { kind: 'damageBonus' }>,
): string {
  const { damageTypes, skillTypes } = modifier;
  const elements = new Set(typeof damageTypes === 'string' ? [damageTypes] : damageTypes);
  if (
    elements.size === 4 &&
    elements.has('heat') &&
    elements.has('cryo') &&
    elements.has('electric') &&
    elements.has('nature')
  )
    return 'arts_dmg';
  if (elements.size === 2) {
    if (elements.has('heat') && elements.has('nature')) return 'heat_nature_dmg_bonus';
    if (elements.has('cryo') && elements.has('electric')) return 'cryo_electric_dmg_bonus';
  }
  for (const element of elements) {
    if (
      element === 'physical' ||
      element === 'heat' ||
      element === 'electric' ||
      element === 'cryo' ||
      element === 'nature'
    )
      return DAMAGE_SCALE_MODIFIER_IDS[element];
  }
  if (elements.size === 0) {
    const skill =
      typeof skillTypes === 'string'
        ? skillTypes
        : skillTypes?.length === 1
          ? skillTypes[0]
          : undefined;
    if (skill === 'basicAttack') return DAMAGE_SCALE_MODIFIER_IDS.normalAttack;
    if (skill === 'battleSkill' || skill === 'comboSkill' || skill === 'ultimate')
      return DAMAGE_SCALE_MODIFIER_IDS[skill];
  }
  return 'all_skill_dmg_bonus';
}

/** 装备、武器面板和筛选项共用一份词条分类。 */
export function projectEquipmentModifier(
  modifier: EquipmentModifierDefinition,
): EquipmentModifierProjection {
  const values = levelValues(modifier.value);
  switch (modifier.kind) {
    case 'attribute': {
      const { attribute } = modifier;
      const modifierId =
        attribute === 'main'
          ? 'primary_ability'
          : attribute === 'secondary'
            ? 'secondary_ability'
            : attribute;
      return { modifierId, values, percent: modifier.operation === 'percent' };
    }
    case 'damageScale':
      return { modifierId: DAMAGE_SCALE_MODIFIER_IDS[modifier.target], values, percent: true };
    case 'damageBonus':
      return { modifierId: damageBonusId(modifier), values, percent: true };
    case 'staticHealingIncrease':
      return { modifierId: 'healing_effect', values, percent: true };
    case 'skillCooldownMultiplier':
      return {
        modifierId: 'link_cd_reduction',
        values: values.map(value => 1 - value),
        percent: true,
      };
    case 'panelStat': {
      const [modifierId, percent] = PANEL_MODIFIERS[modifier.stat];
      return { modifierId, values, percent };
    }
  }
}

/** 只读取装备定义中由 displayAttrModifiers 生成的展示事实。 */
export function projectEquipmentTraitDisplay(
  display: EquipmentTraitDisplayDefinition,
): EquipmentModifierProjection {
  if (display.kind === 'modifier') return projectEquipmentModifier(display.modifier);
  const values = levelValues(display.value);
  const modifierId = {
    cryoAndElectricDamageIncrease: 'cryo_electric_dmg_bonus',
    heatAndNatureDamageIncrease: 'heat_nature_dmg_bonus',
    allSkillDamageIncrease: 'all_skill_dmg_bonus',
    allDamageReduction: 'final_dmg_reduction',
    spellDamageIncrease: 'arts_dmg',
  }[display.composite];
  return {
    modifierId,
    values: display.composite === 'allDamageReduction' ? values.map(value => 1 - value) : values,
    percent: true,
  };
}

export function formatProjectedEquipmentModifierValue(
  projection: EquipmentModifierProjection,
  levelIndex: number,
): string {
  const index = Math.max(0, Math.min(projection.values.length - 1, Math.trunc(levelIndex)));
  const value = projection.values[index] ?? 0;
  const normalized = projection.percent ? value * 100 : value;
  const number = normalized.toFixed(1).replace(/\.0$/, '');
  return `${normalized < 0 ? '' : '+'}${number}${projection.percent ? '%' : ''}`;
}
