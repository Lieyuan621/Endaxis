import {
  createEntityImports,
  EMPTY_GRAPH_IMPORTS,
  type ActionGraphImports,
} from './actionGraphImports';
export type { ActionGraphImports } from './actionGraphImports';
import type {
  ActionGraphDefinition,
  ActionGraphResourceDefinition,
} from '../../../packages/game-data-contract/src/actionGraph';
import type { OperatorAbilityEntityDefinitions } from '../game-data/operatorDefinition';
import type { CommonDefinitionSource } from '../game-data/gameDataRepository';
import { compileCommonDefinitionSources } from './compileCommonDefinitionSources';
import type { CompiledAbilityEntityChildSkillProgram } from './combatProgram';
import {
  createActionGraphCompilation,
  prepareActionGraphDefinition,
  type ActionGraphCompilation,
} from './compileActionGraph';

const EMPTY_ENTITIES: OperatorAbilityEntityDefinitions = Object.freeze({});

/**
 * 定义仓库拥有的图编译目录。已发布定义不可原地编辑：事务提交一个新的图／实体目录对象，
 * 就形成新的修订；不同等级和实体模板目录分别编译。缓存不保存战斗运行状态。
 */
export class ActionGraphDefinitionRepository {
  readonly #commonDefinitions = new WeakMap<
    readonly CommonDefinitionSource[],
    ReturnType<typeof compileCommonDefinitionSources>
  >();
  readonly #entityDefinitions = new WeakMap<
    OperatorAbilityEntityDefinitions,
    WeakMap<ActionGraphImports, Map<number, ActionGraphImports>>
  >();

  /** 公共资源集合随定义仓库发布，不随场景或技能落点重新建立。 */
  compileCommonDefinitions(sources: readonly CommonDefinitionSource[]) {
    const existing = this.#commonDefinitions.get(sources);
    if (existing) return existing;
    this.#publish(sources);
    const compiled = compileCommonDefinitionSources(sources, this);
    Object.freeze(compiled.buffDefinitions);
    Object.freeze(compiled);
    this.#commonDefinitions.set(sources, compiled);
    return compiled;
  }

  importsFor(
    definitions: OperatorAbilityEntityDefinitions | undefined,
    external?: (level: number) => ActionGraphImports,
  ): (level: number) => ActionGraphImports {
    return level => this.compileAbilityEntities(definitions, level, external?.(level));
  }

  /** 模板按所属定义、外部依赖和技能等级隔离，实体实例由战斗内核创建。 */
  compileAbilityEntities(
    definitions: OperatorAbilityEntityDefinitions = EMPTY_ENTITIES,
    level: number,
    external: ActionGraphImports = EMPTY_GRAPH_IMPORTS,
  ): ActionGraphImports {
    if (!Number.isSafeInteger(level) || level < 0) throw new Error('invalid entity skill level');
    if (definitions === EMPTY_ENTITIES) return external;
    this.#publish(definitions);
    Object.freeze(external);
    let contexts = this.#entityDefinitions.get(definitions);
    if (!contexts) this.#entityDefinitions.set(definitions, (contexts = new WeakMap()));
    let levels = contexts.get(external);
    if (!levels) contexts.set(external, (levels = new Map()));
    let compiled = levels.get(level);
    if (!compiled) {
      compiled = createEntityImports(definitions, level, this, external);
      levels.set(level, compiled);
    }
    return compiled;
  }

  readonly #graphs = new WeakMap<
    ActionGraphDefinition | ActionGraphResourceDefinition,
    WeakMap<ActionGraphImports, Map<number, ActionGraphCompilation>>
  >();
  readonly #published = new WeakSet<object>();
  readonly #prepared = new WeakMap<
    ActionGraphDefinition | ActionGraphResourceDefinition,
    ReturnType<typeof prepareActionGraphDefinition>
  >();

  readonly #prepare: typeof prepareActionGraphDefinition = definition => {
    const existing = this.#prepared.get(definition);
    if (existing) return existing;
    this.#publish(definition);
    const prepared = prepareActionGraphDefinition(definition);
    this.#prepared.set(definition, prepared);
    return prepared;
  };

  compile(
    graph: ActionGraphDefinition | ActionGraphResourceDefinition,
    level: number,
    imports: ActionGraphImports = EMPTY_GRAPH_IMPORTS,
    callbacks?: ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram>,
  ): ActionGraphCompilation {
    const prepared = this.#prepare(graph);
    const resources = prepared.requiresEntities ? imports : EMPTY_GRAPH_IMPORTS;
    const create = () =>
      createActionGraphCompilation(graph, level, {
        prepared,
        resourceImports: resources,
        callbackSkills: prepared.requiresCallbacks ? callbacks : undefined,
        bindChild: (child, scope) => this.compile(child, level, resources, scope).compileEntry,
      });
    // $skill 指向外层的回调实例，不能跨调用位置共享。
    if (prepared.requiresCallbacks && callbacks?.size) return create();
    let contexts = this.#graphs.get(graph);
    if (!contexts) {
      contexts = new WeakMap();
      this.#graphs.set(graph, contexts);
    }
    let levels = contexts.get(resources);
    if (!levels) contexts.set(resources, (levels = new Map()));
    let compilation = levels.get(level);
    if (!compilation) {
      compilation = create();
      levels.set(level, compilation);
    }
    return compilation;
  }

  #publish(root: object): void {
    const pending = [root];
    while (pending.length) {
      const value = pending.pop()!;
      if (this.#published.has(value)) continue;
      this.#published.add(value);
      for (const child of Object.values(value))
        if (child !== null && typeof child === 'object') pending.push(child);
      Object.freeze(value);
    }
  }
}
