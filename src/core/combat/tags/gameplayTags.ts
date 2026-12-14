import {
  type GameplayTag,
  type GameplayTagMatchType,
} from '../../../../packages/game-data-contract/src/gameplayTags.ts';
export { GAMEPLAY_TAG_QUERY_TYPES } from '../../../../packages/game-data-contract/src/gameplayTags.ts';
export { assertGameplayTag } from '../../game-data/definitionGuards.ts';
export type {
  GameplayTag,
  GameplayTagQueryType,
} from '../../../../packages/game-data-contract/src/gameplayTags.ts';

/** 非精确匹配允许子路径命中父标签。相同前缀必须以路径分隔符为界。 */
export function matchesGameplayTag(
  owned: GameplayTag,
  required: GameplayTag,
  exactPath = false,
): boolean {
  return (
    owned === required ||
    (!exactPath && owned[required.length] === '/' && owned.startsWith(required))
  );
}

/** exact 比较两个集合；exactPath 只决定逐项比较时是否允许子路径。 */
export function queryGameplayTags(
  ownedTags: Iterable<GameplayTag>,
  required: readonly GameplayTag[],
  type: GameplayTagMatchType,
  exactPath = false,
): boolean {
  if (type === 'exact') {
    const actual = new Set(ownedTags);
    return required.every(tag => actual.has(tag)) && actual.size === new Set(required).size;
  }
  // 实体标签来自 Map.keys()。需要多次遍历时才展开一次性迭代器。
  const owned = required.length > 1 && !Array.isArray(ownedTags) ? [...ownedTags] : ownedTags;
  const has = (tag: GameplayTag) => {
    for (const candidate of owned) if (matchesGameplayTag(candidate, tag, exactPath)) return true;
    return false;
  };
  switch (type) {
    case 'hasAny':
      return required.some(has);
    case 'hasAll':
      return required.every(has);
    case 'exceptAny':
      return !required.some(has);
    case 'exceptAll':
      return !required.every(has);
  }
}
