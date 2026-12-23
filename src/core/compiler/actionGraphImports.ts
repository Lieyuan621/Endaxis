import { abilityEntityDefinitionPath } from '../combat/timeline/deriveHitId';
import type { OperatorAbilityEntityDefinitions } from '../game-data/operatorDefinition';
import type { ActionGraphDefinitionRepository } from './actionGraphDefinitionRepository';
import type { ResolvedAbilityEntityDefinition } from './combatProgram';
import { createAbilityEntityCompiler } from './compileAbilityEntity';

/** 每个目录只编译自己声明的实体。公共实体的子技能始终在公共目录中解析。 */
export interface ActionGraphImports {
  hasEntity(id: string): boolean;
  getEntity(id: string): ResolvedAbilityEntityDefinition | undefined;
}

export const EMPTY_GRAPH_IMPORTS: ActionGraphImports = Object.freeze({
  hasEntity: () => false,
  getEntity: () => undefined,
});

export function createEntityImports(
  definitions: OperatorAbilityEntityDefinitions,
  level: number,
  programs: ActionGraphDefinitionRepository,
  external: ActionGraphImports,
): ActionGraphImports {
  const ids = Object.keys(definitions);
  if (!ids.length) return external;
  for (const id of ids) {
    if (!id || external.hasEntity(id))
      throw new Error(`duplicate imported AbilityEntity definition '${id}'`);
  }

  const linked = new Map<string, ResolvedAbilityEntityDefinition>();
  const imports: ActionGraphImports = {
    hasEntity: id => Object.hasOwn(definitions, id) || external.hasEntity(id),
    getEntity(id) {
      if (!Object.hasOwn(definitions, id)) return external.getEntity(id);
      const bound = linked.get(id);
      if (bound) return bound;

      // 先登记身份，允许子技能创建自己或相互引用。未用到的模板不按当前技能等级求值。
      const entity = {} as ResolvedAbilityEntityDefinition;
      linked.set(id, entity);
      try {
        Object.assign(entity, compiler.entity(definitions[id]!, abilityEntityDefinitionPath(id)));
        return Object.freeze(entity);
      } catch (error) {
        linked.delete(id);
        throw error;
      }
    },
  };
  const compiler = createAbilityEntityCompiler(
    level,
    (graph, scope) => programs.compile(graph, level, imports, scope).compileEntry,
  );
  return Object.freeze(imports);
}
