/**
 * 复现原生 GameplayTag 的稳定身份与层级查询语义。
 * 标签路径必须由数据导出层提供；未知数值 ID 可以保留，但无法凭哈希反推出父标签。
 */

import { crc32 } from 'node:zlib';
import type { GameplayTagQueryType } from '../../../../packages/game-data-contract/src/gameplayTags.ts';
export { GAMEPLAY_TAG_QUERY_TYPES } from '../../../../packages/game-data-contract/src/gameplayTags.ts';
export type { GameplayTagQueryType } from '../../../../packages/game-data-contract/src/gameplayTags.ts';

/** 原生 GameplayTag 使用的有符号 32 位 CRC32 身份。 */
export type GameplayTagId = number & { readonly __gameplayTagId: unique symbol };

/** 将解包出的有符号 int32 转为标签身份，同时拒绝被截断或错误解析的数值。 */
export function gameplayTagId(value: number): GameplayTagId {
  if (!Number.isInteger(value) || value < -0x80000000 || value > 0x7fffffff) {
    throw new RangeError('gameplay tag id must be a signed 32-bit integer');
  }
  return value as GameplayTagId;
}

/** 按原生规则计算完整斜杠路径的 CRC32，并转为有符号 int32。 */
export function gameplayTagIdFromPath(path: string): GameplayTagId {
  if (path.length === 0) throw new Error('gameplay tag path must not be empty');
  return gameplayTagId(crc32(path) | 0);
}

// 1.6.4 的标签表记录了这两个路径。1.7.2 的提弗洛斯浮空攻击和终结技 Buff
// 仍按原 CRC 写入和查询伤害标签，但新版 GameplayTagConfigSet 已移除这两项。
const REFERENCED_DAMAGE_TAG_PATHS = [
  'Damage/TyphoeaSkill/FloatingHit_Weak',
  'Damage/TyphoeaSkill/FloatingHit_Heavy',
] as const;

/** 标签路径层级。非精确查询依赖它展开父路径；只持有裸 ID 时只能精确匹配。 */
export class GameplayTagRegistry {
  readonly #paths = new Map<GameplayTagId, string>();

  /** 仅供来源投影判定一个原生身份是否属于已核验目录；不把数字身份带入运行时。 */
  find(id: number): string | undefined {
    return this.#paths.get(gameplayTagId(id));
  }

  /** 只在来源侧解析原生身份；未知标签必须阻断输出。 */
  resolve(id: number, sourcePath = 'GameplayTag'): string {
    const path = this.find(id);
    if (path === undefined)
      throw new Error(`${sourcePath}: 无法解析 GameplayTag ID ${id}，请补齐同版本标签目录`);
    return path;
  }

  readonly #ancestors = new Map<GameplayTagId, ReadonlySet<GameplayTagId>>();

  constructor(paths: readonly string[]) {
    for (const path of paths) this.#register(path);
    for (const path of REFERENCED_DAMAGE_TAG_PATHS) this.#register(path);
  }

  matches(owned: GameplayTagId, required: GameplayTagId, exact = false): boolean {
    if (owned === required) return true;
    return !exact && (this.#ancestors.get(owned)?.has(required) ?? false);
  }

  query(
    ownedTags: Iterable<GameplayTagId>,
    requiredTags: readonly GameplayTagId[],
    type: GameplayTagQueryType,
    exact = false,
  ): boolean {
    const owned = [...ownedTags];
    const matches = (required: GameplayTagId) =>
      owned.some(candidate => this.matches(candidate, required, exact));
    switch (type) {
      case 'hasAny':
        return requiredTags.some(matches);
      case 'hasAll':
        return requiredTags.every(matches);
      case 'exceptAny':
        return !requiredTags.some(matches);
      case 'exceptAll':
        return !requiredTags.every(matches);
    }
  }

  #register(path: string): void {
    if (path.length === 0) throw new Error('gameplay tag path must not be empty');
    const ancestors = new Set<GameplayTagId>();
    // 每个前缀只计算一次身份。没有显式声明的父路径仍可用来解析原生 ID。
    let name = '';
    for (const segment of path.split('/')) {
      if (!segment) throw new Error(`invalid gameplay tag path '${path}'`);
      name = name ? name + '/' + segment : segment;
      const id = gameplayTagIdFromPath(name);
      const previous = this.#paths.get(id);
      if (previous !== undefined && previous !== name)
        throw new Error(`GameplayTag CRC32 collision: ${previous} / ${name}`);
      this.#paths.set(id, name);
      if (name === path) this.#ancestors.set(id, ancestors);
      else ancestors.add(id);
    }
  }
}
