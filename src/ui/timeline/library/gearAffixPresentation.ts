import type { GearDefinition } from '../../../core/game-data/equipmentDefinition';
import {
  getEquipmentModifierIconPath,
  getEquipmentModifierLabel,
  formatProjectedEquipmentModifierValue,
  projectEquipmentTraitDisplay,
} from './equipmentModifierPresentation';

export interface GearAffixPresentationRow {
  readonly key: string;
  readonly traitIndex: number;
  readonly modifierId: string;
  readonly attributeOperation?: 'flat' | 'percent';
  readonly label: string;
  readonly valueText: string;
  readonly src: string;
  readonly marker: 'hollow-dot' | 'image';
  readonly title: string;
}

function formatRows(
  definition: GearDefinition,
  t: (key: string, named?: Record<string, unknown>) => string,
  selectedLevels?: readonly number[],
): readonly GearAffixPresentationRow[] {
  return definition.traits.map((trait, traitIndex) => {
    const projection = projectEquipmentTraitDisplay(trait.display);
    const display = trait.display;
    const label = getEquipmentModifierLabel(projection.modifierId, t);
    const valueText =
      selectedLevels === undefined
        ? projection.values
            .map((_, index) => formatProjectedEquipmentModifierValue(projection, index))
            .join(' / ')
        : formatProjectedEquipmentModifierValue(projection, selectedLevels[traitIndex] ?? 0);
    const src = getEquipmentModifierIconPath(projection.modifierId) ?? '';
    return {
      key: `${definition.slug}-${traitIndex}-${projection.modifierId}`,
      traitIndex,
      modifierId: projection.modifierId,
      ...(display.kind === 'modifier' && display.modifier.kind === 'attribute'
        ? { attributeOperation: display.modifier.operation }
        : {}),
      label,
      valueText,
      src,
      marker: src === '' ? ('hollow-dot' as const) : ('image' as const),
      title: `${label} ${valueText}`,
    };
  });
}

/** 选择装备时列出每级精锻的值。 */
export function getGearDefinitionSelectionAffixRows(
  definition: GearDefinition,
  t: (key: string, named?: Record<string, unknown>) => string,
): readonly GearAffixPresentationRow[] {
  return formatRows(definition, t);
}

/** 编辑已穿戴的装备时按各词条的精锻等级取值。 */
export function getGearDefinitionInstanceAffixRows(
  definition: GearDefinition,
  artificingLevels: readonly number[],
  t: (key: string, named?: Record<string, unknown>) => string,
): readonly GearAffixPresentationRow[] {
  return formatRows(definition, t, artificingLevels);
}
