import type {
  GameplayTagPredefineDefinition,
  GameplayTagQueryDefinition,
} from '../../../../packages/game-data-contract/src/gameplayTags';
import { assertGameplayTag, matchesGameplayTag, type GameplayTag } from './gameplayTags';

/** 编译技能可用性查询时检查并解析配置中的标签。 */
export class GameplayTagPredefine {
  readonly #tags: ReadonlyMap<string, GameplayTag>;
  readonly #queries: ReadonlyMap<string, GameplayTagQueryDefinition>;

  readonly #immunity = new Map<GameplayTag, GameplayTagQueryDefinition>();
  readonly #registered: readonly GameplayTag[];

  constructor(definition: GameplayTagPredefineDefinition) {
    Object.values(definition.tags).forEach(assertGameplayTag);
    this.#tags = new Map(Object.entries(definition.tags));
    Object.values(definition.queries).forEach(query => query.tags.forEach(assertGameplayTag));
    this.#queries = new Map(Object.entries(definition.queries));
    this.#registered = [
      ...new Set([
        ...this.#tags.values(),
        ...Object.values(definition.queries).flatMap(query => query.tags),
      ]),
    ];
    for (const entry of definition.immunityQueries) {
      const tag = entry.tag;
      assertGameplayTag(tag);
      entry.query.tags.forEach(assertGameplayTag);
      if (this.#immunity.has(tag)) throw new Error(`duplicate immunity tag ${tag}`);
      this.#immunity.set(tag, entry.query);
    }
  }

  getImmunity(tag: GameplayTag) {
    return this.#immunity.get(tag);
  }

  /** 诊断按注册顺序列出实际阻断技能的子标签，并保留它命中的所有查询根。 */
  inputGate(name: string, filter = this.getQuery(name)) {
    const candidates = this.#registered.flatMap(tag => {
      const roots = filter.tags.filter(root => matchesGameplayTag(tag, root));
      return roots.length ? [{ tag, roots }] : [];
    });
    return { name, filter, candidates };
  }

  getTag(name: string): GameplayTag {
    const tag = this.#tags.get(name);
    if (tag === undefined) throw new Error(`missing predefined gameplay tag '${name}'`);
    return tag;
  }

  getQuery(name: string): GameplayTagQueryDefinition {
    const query = this.#queries.get(name);
    if (query === undefined) throw new Error(`missing predefined gameplay tag query '${name}'`);
    return query;
  }
}
