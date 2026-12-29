import type { GameDataBrowser } from '../../../core/game-data/gameDataRepository';
import type { OperatorDefinition } from '../../../core/game-data/operatorDefinition';
import type { GearDefinition, WeaponDefinition } from '../../../core/game-data/equipmentDefinition';
import type { Reference } from './readCards';

// The picker needs names, compatibility and trait limits, but no skill graphs.
type ReviewOperator = Pick<OperatorDefinition, 'slug' | 'assetSlug' | 'displayName' | 'weaponType'>;
export type ReviewWeapon = Pick<WeaponDefinition, keyof ReviewOperator | 'icon'> & {
  traits: readonly Pick<WeaponDefinition['traits'][number], 'key' | 'levelCount'>[];
};
export interface CatalogEntries {
  operators: readonly ReviewOperator[];
  weapons: readonly ReviewWeapon[];
  gears: readonly GearDefinition[];
}

/** 构建图集与识别时共用资源身份。项目干员可以共用头像，但仍保留各自的候选身份。 */
export function artworkReferences({ operators, weapons, gears }: CatalogEntries): Reference[] {
  const refs: Reference[] = [];
  for (const op of operators)
    refs.push({
      slug: op.slug,
      group: 'operator',
      weaponType: op.weaponType,
      key: 'endaxis:operators/' + (op.assetSlug ?? op.slug) + '/avatar',
    });
  for (const w of weapons)
    refs.push({ slug: w.slug, group: 'weapon/' + w.weaponType, key: w.icon });
  for (const g of gears) refs.push({ slug: g.slug, group: g.slotType, key: g.icon });
  return refs;
}

export function createReviewCatalog(entries: CatalogEntries, data: GameDataBrowser) {
  // Built-in entries have a stable order even if a saved project loaded a subset first.
  function merge<T extends { slug: string }>(builtin: readonly T[], loaded: readonly T[]) {
    const index = new Map(builtin.map(item => [item.slug, item]));
    for (const item of loaded) index.set(item.slug, item);
    return index;
  }
  const operators = merge(entries.operators, data.getOperators());
  const weapons = merge(entries.weapons, data.getWeapons());
  const gears = merge(entries.gears, data.getGears());
  const catalog: CatalogEntries = {
    operators: [...operators.values()],
    weapons: [...weapons.values()],
    gears: [...gears.values()],
  };
  return {
    getOperators: () => catalog.operators,
    getWeapons: () => catalog.weapons,
    getGears: () => catalog.gears,
    getArtworkReferences: () => artworkReferences(catalog),
    getOperator: (slug: string) => operators.get(slug) ?? null,
    getWeapon: (slug: string) => weapons.get(slug) ?? null,
    getGear: (slug: string) => gears.get(slug) ?? null,
  };
}
export type ReviewCatalog = ReturnType<typeof createReviewCatalog>;
