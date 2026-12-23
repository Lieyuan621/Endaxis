import { EMPTY_GRAPH_IMPORTS, type ActionGraphImports } from '../core/compiler/actionGraphImports';
import type {
  ActionGraphDefinition,
  ActionGraphNode,
  ActionGraphResourceDefinition,
  ActionGraphStep,
} from '../../packages/game-data-contract/src/actionGraph';
import type { ResolvedActionSequence } from '../core/compiler/combatProgram';
import {
  createActionGraphCompilation,
  type CompiledActionGraph,
} from '../core/compiler/compileActionGraph';

/** 从生成动作取出编译器已绑定的模板，不重新解析目录。 */
export function boundEntity(graph: CompiledActionGraph, id: string) {
  for (const { action } of graph.nodes.values()) {
    if (action.kind === 'spawnAbilityEntity' && action.parameters.abilityEntityId === id)
      return action.parameters.definition;
  }
  throw new Error(`missing spawn action for '${id}'`);
}

/** 无动作入口的定义使用的最小空图；每次调用返回新对象，避免跨资源共享图身份。 */
export const emptyActionGraph = (): ActionGraphResourceDefinition => ({
  main: { nodes: {} },
  macros: {},
});

/** 编译独立图并绑定调用入口。 */
export const compileGraphEntry = (
  callSite: string,
  entry: string | null,
  nodes: ActionGraphDefinition['nodes'],
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
  resourceImports: ActionGraphImports = EMPTY_GRAPH_IMPORTS,
): ResolvedActionSequence => ({
  graph: createActionGraphCompilation({ nodes, dataNodes }, 1, { resourceImports }).compileAll(),
  entry,
  callSite,
});

/** 把线性动作列表编译成链式图入口；空列表得到显式空序列（entry 为 null）。 */
export const chainEntry = (
  callSite: string,
  actions: readonly ActionGraphStep[],
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
): ResolvedActionSequence => {
  const nodes: Record<string, ActionGraphNode> = {};
  actions.forEach((action, index) => {
    nodes[`step-${index}`] = {
      action,
      next: index + 1 < actions.length ? `step-${index + 1}` : null,
    };
  });
  return compileGraphEntry(callSite, actions.length === 0 ? null : 'step-0', nodes, dataNodes);
};
