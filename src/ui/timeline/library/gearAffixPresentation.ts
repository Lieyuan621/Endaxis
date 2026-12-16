import { gearPieceName, type LoadoutText } from './loadoutText';
import { resolveGearArtificingLevels } from '../../../core/game-data/buildProgression';
import { getGameSlotTypeName } from '../../gameText';
import { getEquipmentLevelColor, isEquipmentArtificable } from '../../progression';
import type { GearInstanceViewModel } from './loadoutBuildViewModel';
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

export function gearAffixRows(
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

/** 四槽概览和单件编辑共用一份词条读数。每个词条只对应一行，数值和上限以同一编号取出。 */
export function gearCard(
  build: GearInstanceViewModel,
  gearSet: LoadoutText['gearSet'],
  locale: string,
  t: (key: string, named?: Record<string, unknown>) => string,
) {
  const { definition } = build;
  const { levelRequirement, gearSetSlug } = definition;
  const levels = resolveGearArtificingLevels(definition, build.artificingLevels);
  const maxLevels = resolveGearArtificingLevels(definition, 'max');
  const tiers = Array.from({ length: Math.max(0, ...maxLevels) + 1 }, (_, i) => i);
  return {
    slot: build.slot,
    definition,
    name: gearPieceName(definition, locale),
    setName: gearSetSlug ? (gearSet(gearSetSlug)?.name ?? '') : '',
    slotTypeName: getGameSlotTypeName(definition.slotType, locale),
    levelColor: getEquipmentLevelColor(levelRequirement),
    isArtificable: isEquipmentArtificable(levelRequirement),
    levels,
    maxLevels,
    tiers,
    uniform: levels.every(level => level === levels[0]) ? levels[0] : undefined,
    affixRows: gearAffixRows(definition, t, levels),
  };
}

export type GearCard = ReturnType<typeof gearCard>;
