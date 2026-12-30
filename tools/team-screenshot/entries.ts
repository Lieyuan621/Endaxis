import type { OperatorDefinition } from '../../src/core/game-data/operatorDefinition';
import type { WeaponDefinition } from '../../src/core/game-data/equipmentDefinition';
import { operatorDefinitions } from '../../src/data/operators';
import { weaponDefinitions } from '../../src/data/equipment/weaponDefinitions';
import { generatedGearDefinitions } from '../../src/data/equipment/generated/index.generated';
import { imageRefFromPath } from '../../src/core/game-data/imageCatalog';
import { imagePaths } from '../../src/imageCatalog.generated';
import {
  artworkReferences,
  type CatalogEntries,
} from '../../src/ui/timeline/screenshot/reviewCatalog';

// 在构建时提取核对所需的字段，避免选择器加载全部战斗模拟模块。
export const entries: CatalogEntries = {
  operators: operatorDefinitions.map(
    ({ slug, displayName, assetSlug, weaponType }: OperatorDefinition) => ({
      slug,
      displayName,
      assetSlug,
      weaponType,
    }),
  ),
  weapons: weaponDefinitions.map(
    ({ slug, displayName, assetSlug, weaponType, icon, traits }: WeaponDefinition) => ({
      slug,
      displayName,
      assetSlug,
      weaponType,
      icon,
      traits: traits.map(({ key, levelCount }) => ({ key, levelCount })),
    }),
  ),
  gears: generatedGearDefinitions,
};

// 只打包正式定义引用的图片。新干员、武器和装备随游戏数据和资源清单一起更新。
const used = new Set(artworkReferences(entries).map(r => r.key));
export const images = imagePaths
  .map(path => ({ path, ref: imageRefFromPath(path) }))
  .filter(({ ref }) => used.has(ref));
