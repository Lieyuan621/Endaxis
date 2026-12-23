/** 每个节点只编译一次；控制出口与嵌套宿主保留程序引用，不构造序列树。 */
import type {
  ActionGraphDefinition,
  ActionGraphReference,
  ActionGraphResourceDefinition,
} from '../../../packages/game-data-contract/src/actionGraph';
import type { CombatCondition } from '../../../packages/game-data-contract/src/conditions';
import { EMPTY_GRAPH_IMPORTS, type ActionGraphImports } from './actionGraphImports';
import type { CompiledGraphEntry, CompiledAbilityEntityChildSkillProgram } from './combatProgram';
import {
  compileGraphData,
  type CompiledDataNode,
  type CompiledConditionInput,
  type CompiledValueInput,
} from './compiledGraphData';
import { createActionCompiler, type CompiledGraphAction } from './compileAction';
import { createAbilityEntityCompiler } from './compileAbilityEntity';

export type { CompiledGraphOperation } from './compileAction';

export interface CompiledGraphMacroCall {
  readonly kind: 'callMacro';
  readonly entry: string | null;
  /** 调用点实参随编译节点照传；代入在使用点求值，不进入运行状态。 */
  readonly arguments?: Readonly<Record<string, CompiledValueInput>>;
  /** 宏图限定节点 ID → 调用方图限定原节点 ID；保留提取前的动作身份。 */
  readonly nodeBindings?: Readonly<Record<string, string>>;
  readonly key?: never;
  readonly parameters?: never;
}

export interface CompiledActionGraphNode {
  readonly action:
    | { readonly kind: 'callResource'; readonly entry: CompiledGraphEntry; readonly key?: never }
    | CompiledGraphMacroCall
    | CompiledGraphAction;
  readonly next: string | null;
}

export interface CompiledActionGraph {
  readonly skillLevel: number;
  readonly nodes: ReadonlyMap<string, CompiledActionGraphNode>;
  readonly dataNodes: Readonly<Record<string, CompiledDataNode>>;
}

/** 诊断定位共享编译来源；不复制到执行状态或序列化的结果中。 */
const compiledGraphDefinitions = new WeakMap<
  CompiledActionGraph,
  ActionGraphDefinition | ActionGraphResourceDefinition
>();
export function getCompiledGraphLocation(program: CompiledActionGraph, nodeId: string) {
  const definition = compiledGraphDefinitions.get(program);
  if (!definition) return undefined;
  if (!('main' in definition)) return { graph: definition, nodeId, scope: '' };
  // 与 compileGraphData 的内部身份编码一致，显示仍保留原始小图和数据节点。
  const [macro, id] = JSON.parse(nodeId) as [string | null, string];
  const graph = macro === null ? definition.main : definition.macros[macro]?.graph;
  return graph === undefined
    ? undefined
    : { graph, nodeId: id, scope: macro ?? '', resource: definition, macroId: macro };
}

export interface ActionGraphCompilation {
  readonly program: CompiledActionGraph;
  compileCondition(value: CombatCondition): CompiledConditionInput;
  compileEntry(entry: ActionGraphReference, callSite: string): CompiledGraphEntry;
  compileAll(): CompiledActionGraph;
}

/** 嵌套资源可能间接引用外部实体或外层技能，按资源结构识别一次。 */
export function prepareActionGraphDefinition(
  definition: ActionGraphDefinition | ActionGraphResourceDefinition,
) {
  const pending: object[] = [definition];
  const visited = new WeakSet<object>();
  let requiresEntities = false;
  let requiresCallbacks = false;
  while (pending.length && !(requiresEntities && requiresCallbacks)) {
    const value = pending.pop()!;
    if (visited.has(value)) continue;
    visited.add(value);
    if ('kind' in value && value.kind === 'spawnAbilityEntity') requiresEntities = true;
    if ('$skill' in value) requiresCallbacks = true;
    for (const child of Object.values(value))
      if (child !== null && typeof child === 'object') pending.push(child);
  }
  return { requiresEntities, requiresCallbacks, graph: compileGraphData(definition) };
}

type CallbackScope = ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram>;

/** 同一来源图与等级的一份编译目录；入口按需加入，共享节点只解析一次。 */
export function createActionGraphCompilation(
  definition: ActionGraphDefinition | ActionGraphResourceDefinition,
  skillLevel: number,
  {
    resourceImports = EMPTY_GRAPH_IMPORTS,
    prepared = prepareActionGraphDefinition(definition),
    bindChild,
    callbackSkills = new Map(),
  }: {
    resourceImports?: ActionGraphImports;
    prepared?: ReturnType<typeof prepareActionGraphDefinition>;
    bindChild?: (
      graph: ActionGraphResourceDefinition,
      scope: CallbackScope,
    ) => ActionGraphCompilation['compileEntry'];
    callbackSkills?: CallbackScope;
  } = {},
): ActionGraphCompilation {
  if (!Number.isInteger(skillLevel) || skillLevel < 0)
    throw new Error('action graph requires a non-negative integer skill level');
  const { graph } = prepared;
  const pending = new Set<string>();
  const nodes = new Map<string, CompiledActionGraphNode>();
  const program: CompiledActionGraph = {
    skillLevel,
    nodes,
    dataNodes: graph.dataNodes,
  };
  compiledGraphDefinitions.set(program, definition);
  const bindNode = (nodeId: string | null, path: string): CompiledGraphEntry => {
    if (nodeId !== null && !Object.hasOwn(graph.nodes, nodeId))
      throw new Error(`${path}: missing action graph node: ${nodeId}`);
    if (nodeId !== null && !nodes.has(nodeId)) pending.add(nodeId);
    return { graph: program, entry: nodeId, callSite: path };
  };
  const bindEntry = (entry: ActionGraphReference, path: string): CompiledGraphEntry =>
    bindNode(graph.entry(entry.$sequence), path);
  const bindInternalEntry = (entry: ActionGraphReference, path: string): CompiledGraphEntry =>
    bindNode(entry.$sequence, path);
  const bindResource = (
    graph: ActionGraphResourceDefinition,
    scope: CallbackScope = callbackSkills,
  ) =>
    bindChild
      ? bindChild(graph, scope)
      : createActionGraphCompilation(graph, skillLevel, { resourceImports, callbackSkills: scope })
          .compileEntry;
  const definitions = createAbilityEntityCompiler(skillLevel, bindResource, callbackSkills);
  const compileAction = createActionCompiler(
    skillLevel,
    definitions,
    bindInternalEntry,
    resourceImports,
  );
  function compilePending(): void {
    while (pending.size > 0) {
      const id = pending.values().next().value!;
      pending.delete(id);
      if (nodes.has(id)) continue;
      const node = graph.nodes[id]!;
      let action: CompiledActionGraphNode['action'];
      if (node.action.kind === 'callResource') {
        const target = node.action.resource;
        action = {
          kind: 'callResource',
          entry: bindResource(target.actionGraph)(target.entry, target.id),
        };
      } else if (node.action.kind === 'callMacro') {
        if (!graph.macroEntry)
          throw new Error(`graph.${id}: macro call requires a resource definition`);
        const entry = graph.macroEntry(node.action.macroId);
        action = {
          kind: 'callMacro',
          entry,
          ...(node.action.arguments ? { arguments: node.action.arguments } : {}),
          ...(node.action.nodeBindings ? { nodeBindings: node.action.nodeBindings } : {}),
        };
        if (entry !== null && !nodes.has(entry)) pending.add(entry);
      } else {
        action = compileAction(node.action, `graph.${id}`);
      }
      nodes.set(id, { action, next: node.next });
      for (const target of graph.dependencies.get(id)!) if (!nodes.has(target)) pending.add(target);
    }
  }
  let failure: unknown;
  const flush = () => {
    if (failure !== undefined) throw failure;
    try {
      compilePending();
    } catch (error) {
      failure = error;
      throw error;
    }
  };
  return {
    program,
    compileCondition(value) {
      const result = graph.bind(value);
      // 技能旁路和装备响应的条件由宿主直接读取，没有图内消费节点代为引入动作依赖。
      if (value.kind === 'conditionNode') {
        const calls = graph.dataCalls.get(value.nodeId);
        if (calls) {
          for (const id of calls) bindNode(graph.entry(id), value.nodeId);
          flush();
        }
      }
      return result;
    },
    compileEntry(entry, callSite) {
      const bound = bindEntry(entry, callSite);
      flush();
      return bound;
    },
    compileAll() {
      for (const id of Object.keys(graph.nodes)) pending.add(id);
      flush();
      return program;
    },
  };
}
