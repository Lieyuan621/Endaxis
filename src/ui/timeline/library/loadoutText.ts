import type { GearDefinition } from '../../../core/game-data/equipmentDefinition';
import type { GameDataRepository } from '../../../core/game-data/gameDataRepository';
import type { ProjectDefinitionLibraryDocument } from '../../../core/project/schema';
import {
  getGearSetGameName,
  getGearSetGameDescription,
  getGearPieceGameName,
  getOperatorGameName,
  getWeaponGameName,
} from '../../gameText';
import { activeGearSetCounts } from '../../../core/project/trackEquipment';

// 共用图标的不同型号也有各自的名称，按装备 ID 查词条。
export function gearPieceName(gear: Pick<GearDefinition, 'slug' | 'displayName'>, locale: string) {
  return gear.displayName ?? getGearPieceGameName(gear.slug, locale);
}

/** 配装与预设按当前定义显示名称。自定义套装的效果说明沿用来源模板。 */
export function loadoutText(
  data: Pick<GameDataRepository, 'getOperator' | 'getWeapon' | 'getGear' | 'getGearSet'>,
  locale: string,
  templates?: ProjectDefinitionLibraryDocument['gearSets'],
) {
  function name(
    definition: { assetSlug?: string; displayName?: string } | null,
    slug: string,
    lookup: typeof getOperatorGameName,
  ) {
    return definition?.displayName ?? lookup(definition?.assetSlug ?? slug, locale);
  }
  return {
    operator: (slug: string) => name(data.getOperator(slug), slug, getOperatorGameName),
    weapon: (slug: string) => name(data.getWeapon(slug), slug, getWeaponGameName),
    gear: (slug: string) => gearPieceName(data.getGear(slug) ?? { slug }, locale),
    gearSet(slug: string) {
      const set = data.getGearSet(slug);
      if (!set) return null;
      const source = templates?.[slug]?.origin?.templateId ?? slug;
      return {
        slug,
        name: set.displayName ?? getGearSetGameName(source, locale),
        description: getGearSetGameDescription(source, locale),
      };
    },
  };
}

export type LoadoutText = ReturnType<typeof loadoutText>;

export function activeGearSets(
  gears: readonly ({ definition: { gearSetSlug?: string } } | null)[],
  lookup: LoadoutText['gearSet'],
) {
  return activeGearSetCounts(gears).flatMap(([slug, equippedCount]) => {
    const set = lookup(slug);
    return set ? [{ ...set, equippedCount }] : [];
  });
}
