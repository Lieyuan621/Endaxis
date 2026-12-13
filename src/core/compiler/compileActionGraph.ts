/** 每个节点只编译一次；控制出口与嵌套宿主保留程序引用，不构造序列树。 */
import type {
  ActionGraphDefinition,
  ActionGraphReference,
  ActionGraphResourceDefinition,
} from '../../../packages/game-data-contract/src/actionGraph';
import type { AbilityEntityDefinition } from '../game-data/operatorDefinition';
import { EMPTY_GRAPH_IMPORTS, type ActionGraphImports } from './actionGraphImports';
import type {
  CompiledGraphEntry,
  ResolvedAbilityEntityDefinition,
  CompiledAbilityEntityChildSkillProgram,
} from './combatProgram';
import {
  compileGraphData,
  type CompiledDataNode,
  type CompiledInputs,
  type CompiledValueInput,
} from './compiledGraphData';
import { createActionCompiler, type CompiledGraphAction } from './compileAction';
import { createProgramDefinitionCompiler } from './compileProgramDefinitions';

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
  /** 由定义仓库提供的修订身份；修改程序后必须更换，不能只用技能名称。 */
  readonly revision: string;
  readonly nodes: ReadonlyMap<string, CompiledActionGraphNode>;
  readonly dataNodes: Readonly<Record<string, CompiledDataNode>>;
  readonly abilityEntityDefinitions: Readonly<Record<string, ResolvedAbilityEntityDefinition>>;
}

// 切面只恢复到原编译程序；身份必须与程序绑定，不能把整个定义序列化进每个调用状态。
let nextCompiledProgramIdentity = 1;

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
  compileInputs<T>(value: T): CompiledInputs<T>;
  compileEntry(entry: ActionGraphReference, callSite: string): CompiledGraphEntry;
  bindEntityDefinition(
    id: string,
    definition: AbilityEntityDefinition,
    target?: ResolvedAbilityEntityDefinition,
  ): ResolvedAbilityEntityDefinition;
  compileEntityDefinition(
    id: string,
    definition: AbilityEntityDefinition,
  ): ResolvedAbilityEntityDefinition;
  finish(): void;
  compileAll(): CompiledActionGraph;
}

function graphRequiresResourceImports(
  definition: ActionGraphDefinition | ActionGraphResourceDefinition,
): boolean {
  const pending: object[] = [definition];
  const visited = new WeakSet<object>();
  while (pending.length) {
    const value = pending.pop()!;
    if (visited.has(value)) continue;
    visited.add(value);
    if (
      'kind' in value &&
      (value.kind === 'spawnAbilityEntity' || value.kind === 'launchProjectile')
    )
      return true;
    // 外部回调、实体子技能和 Buff 自有图也可能生成实体。
    for (const child of Object.values(value))
      if (child !== null && typeof child === 'object') pending.push(child);
  }
  return false;
}

/** 图结构准备与等级、实体导入无关；调用方只可对已冻结的定义复用结果。 */
export function prepareActionGraphDefinition(
  definition: ActionGraphDefinition | ActionGraphResourceDefinition,
) {
  return {
    requiresResourceImports: graphRequiresResourceImports(definition),
    graph: compileGraphData(definition),
  };
}

/** 同一来源图与等级的一份编译目录；入口按需加入，共享节点只解析一次。 */
export function createActionGraphCompilation(
  definition: ActionGraphDefinition | ActionGraphResourceDefinition,
  skillLevel: number,
  revision: string = `compiled-program:${nextCompiledProgramIdentity++}`,
  abilityEntityDefinitions: Readonly<Record<string, AbilityEntityDefinition>> = {},
  resourceImports: ActionGraphImports = EMPTY_GRAPH_IMPORTS,
  childResources = new WeakMap<ActionGraphResourceDefinition, ActionGraphCompilation>(),
  prepare: typeof prepareActionGraphDefinition = prepareActionGraphDefinition,
  callbackSkills: ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram> = new Map(),
): ActionGraphCompilation {
  if (!revision) throw new Error('action graph requires a revision');
  if (!Number.isInteger(skillLevel) || skillLevel < 0)
    throw new Error('action graph requires a non-negative integer skill level');
  const { graph } = prepare(definition);
  const pending = new Set<string>();
  const nodes = new Map<string, CompiledActionGraphNode>();
  const entities: Record<string, ResolvedAbilityEntityDefinition> = Object.create(null);
  const program: CompiledActionGraph = {
    skillLevel,
    revision: JSON.stringify([revision, skillLevel]),
    nodes,
    dataNodes: graph.dataNodes,
    abilityEntityDefinitions: entities,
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
    _path: string,
    scope: ReadonlyMap<string, CompiledAbilityEntityChildSkillProgram> = callbackSkills,
  ) => {
    // 引用外层回调的资源依赖词法作用域；普通独立资源继续使用原有缓存。
    const scoped = containsCallbackSkillReference(graph);
    let child = scoped ? undefined : childResources.get(graph);
    if (!child) {
      child = createActionGraphCompilation(
        graph,
        skillLevel,
        undefined,
        abilityEntityDefinitions,
        resourceImports,
        childResources,
        prepare,
        scope,
      );
      if (!scoped) childResources.set(graph, child);
    }
    return child.compileEntry;
  };
  const definitions = createProgramDefinitionCompiler(
    skillLevel,
    bindInternalEntry,
    bindResource,
    callbackSkills,
  );
  const rootDefinitions = createProgramDefinitionCompiler(
    skillLevel,
    bindEntry,
    bindResource,
    callbackSkills,
  );
  const resolveEntity = (id: string, path: string) => {
    if (Object.hasOwn(entities, id)) return;
    const source = Object.hasOwn(abilityEntityDefinitions, id)
      ? abilityEntityDefinitions[id]
      : undefined;
    if (Object.hasOwn(resourceImports.abilityEntities, id)) {
      if (source) throw new Error(`${path}: duplicate imported AbilityEntity definition '${id}'`);
      // Imported templates retain entries bound to their owning compiled program.
      entities[id] = resourceImports.abilityEntities[id]!;
      return;
    }
    if (!source) throw new Error(`${path}: AbilityEntity definition '${id}' does not exist`);
    // 这里只绑定入口。生成实体可以再次引用同一实体模板，不是程序递归调用。
    entities[id] = definitions.entity(source, `abilityEntityDefinitions.${JSON.stringify(id)}`);
  };
  const compileAction = createActionCompiler(
    skillLevel,
    definitions,
    bindInternalEntry,
    resolveEntity,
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
          entry: bindResource(target.actionGraph, target.id)(target.entry, target.id),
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
  const bindEntityDefinition: ActionGraphCompilation['bindEntityDefinition'] = (
    id,
    definition,
    target,
  ) => {
    if (!id) throw new Error('AbilityEntity definition ID must not be empty');
    if (!Object.hasOwn(entities, id)) {
      const compiled = rootDefinitions.entity(
        definition,
        `abilityEntityDefinitions.${JSON.stringify(id)}`,
      );
      if (target !== undefined) {
        Object.assign(target, compiled);
        entities[id] = target;
      } else {
        entities[id] = compiled;
      }
    }
    return entities[id]!;
  };
  return {
    program,
    compileInputs: graph.bind,
    compileEntry(entry, callSite) {
      const bound = bindEntry(entry, callSite);
      flush();
      return bound;
    },
    bindEntityDefinition,
    compileEntityDefinition(id, definition) {
      const entity = bindEntityDefinition(id, definition);
      flush();
      return entity;
    },
    finish() {
      flush();
    },
    compileAll() {
      for (const id of Object.keys(graph.nodes)) pending.add(id);
      flush();
      return program;
    },
  };
}

const callbackReferencePresence = new WeakMap<object, boolean>();
function containsCallbackSkillReference(value: object): boolean {
  const cached = callbackReferencePresence.get(value);
  if (cached !== undefined) return cached;
  const result =
    '$skill' in value ||
    Object.values(value).some(
      child => child !== null && typeof child === 'object' && containsCallbackSkillReference(child),
    );
  callbackReferencePresence.set(value, result);
  return result;
}
