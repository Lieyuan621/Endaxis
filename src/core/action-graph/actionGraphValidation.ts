import type {
  ActionGraphDefinition,
  ActionGraphReference,
  ActionGraphResourceDefinition,
} from '../../../packages/game-data-contract/src/actionGraph.ts';
import {
  COMBAT_STEP_KINDS,
  type CombatStepKind,
} from '../../../packages/game-data-contract/src/actions.ts';
import {
  graphDataNode,
  graphDataReferenceType,
  graphDataExpression,
  isGraphDataReference,
} from './actionGraphData.ts';

const stepKinds = new Set<string>(COMBAT_STEP_KINDS);

export function isCombatStepKind(kind: string): kind is CombatStepKind {
  return stepKinds.has(kind);
}

/** 按依赖在前的顺序返回节点。长转接链、宏调用链与动作序列都不占用调用栈。 */
function dependencyOrder(edges: ReadonlyMap<string, readonly string[]>, cycle: string) {
  const done = new Set<string>();
  const visiting = new Set<string>();
  const pending: string[] = [];
  for (const root of edges.keys()) {
    if (done.has(root)) continue;
    pending.push(root);
    while (pending.length) {
      const id = pending.at(-1)!;
      if (done.has(id)) {
        pending.pop();
        continue;
      }
      if (visiting.delete(id)) {
        done.add(id);
        pending.pop();
        continue;
      }
      visiting.add(id);
      for (const target of edges.get(id)!) {
        if (visiting.has(target)) throw new Error(`${cycle}: ${target}`);
        if (!done.has(target)) pending.push(target);
      }
    }
  }
  return done;
}

export function isActionGraphReference(value: object): value is ActionGraphReference {
  return (
    '$sequence' in value &&
    Object.hasOwn(value, '$sequence') &&
    Object.keys(value).length === 1 &&
    (value.$sequence === null ||
      (typeof value.$sequence === 'string' && value.$sequence.length > 0))
  );
}

type GraphOwner = { readonly actionGraph?: ActionGraphDefinition | ActionGraphResourceDefinition };
type GraphScope = { readonly path: string; readonly parameters?: ReadonlySet<string> };
// 只在一次校验内复用结果。共享同一张图的不同宿主各自声明入口，不能按图跳过宿主。
type OwnerStates = WeakMap<object, 'visiting' | 'complete'>;

/** 每条数据线只解析一次。条件可以引用动作，其间接依赖也要参与动作环检查。 */
export function validateActionGraph(
  graph: ActionGraphDefinition,
  entries: readonly ActionGraphReference[] = [],
  scope?: GraphScope,
) {
  return validateGraph(graph, entries, new WeakMap(), scope);
}

function validateGraph(
  graph: ActionGraphDefinition,
  entries: readonly ActionGraphReference[],
  owners: OwnerStates,
  scope?: GraphScope,
) {
  const dataEdges = new Map<string, string[]>();
  const dataCalls = new Map<string, string[]>();
  function reference(value: unknown, path: string): string | null {
    if (value !== null && (typeof value !== 'string' || !value))
      throw new Error(`${path}: invalid action graph reference`);
    if (value !== null && !Object.hasOwn(graph.nodes, value))
      throw new Error(`${path}: missing action graph node: ${value}`);
    return value;
  }
  function collect(value: unknown, path: string, data: string[], calls: string[]): void {
    if (!value || typeof value !== 'object') return;
    if ('actionGraph' in value) {
      validateOwner(value as GraphOwner, path, owners);
      return;
    }
    if (isGraphDataReference(value)) {
      graphDataNode(graph, value.nodeId, graphDataReferenceType(value));
      data.push(value.nodeId);
      return;
    }
    if (Object.hasOwn(value, '$sequence')) {
      const record = value as Record<string, unknown>;
      if (Object.keys(record).length !== 1)
        throw new Error(`${path}: action graph reference contains unexpected fields`);
      const target = reference(record.$sequence, path);
      if (target !== null) calls.push(target);
      return;
    }
    if (scope && 'kind' in value && value.kind === 'parameter') {
      const name =
        'parameter' in value && typeof value.parameter === 'string' ? value.parameter : '';
      if (!scope.parameters)
        throw new Error(
          `${path}: parameter operand is only allowed inside a macro that declares it`,
        );
      if (!scope.parameters.has(name))
        throw new Error(`${path}: undeclared macro parameter '${name}'`);
      return;
    }
    for (const key of Object.keys(value)) {
      const item = (value as Record<string, unknown>)[key];
      if (item && typeof item === 'object') collect(item, `${path}.${key}`, data, calls);
    }
  }
  const name = scope?.path ?? 'graph';
  for (const [id, node] of Object.entries(graph.dataNodes ?? {})) {
    const data: string[] = [],
      calls: string[] = [];
    collect(node.expression, `${name}.dataNodes.${id}`, data, calls);
    dataEdges.set(id, data);
    if (calls.length) dataCalls.set(id, calls);
  }
  const dataOrder = dependencyOrder(dataEdges, 'recursive data graph');
  // 常规数据只提供数值。仅对调用行为的条件，沿拓扑顺序传播实际入口。
  function includeCalls(data: string[], calls: string[]) {
    if (!dataCalls.size || !data.length) return calls;
    const result = new Set(calls);
    for (const input of data) for (const id of dataCalls.get(input) ?? []) result.add(id);
    return [...result];
  }
  if (dataCalls.size)
    for (const id of dataOrder) {
      const calls = includeCalls(dataEdges.get(id)!, dataCalls.get(id) ?? []);
      if (calls.length) dataCalls.set(id, calls);
    }
  const dependencies = new Map<string, string[]>();
  for (const [id, node] of Object.entries(graph.nodes)) {
    if (!id) throw new Error('action graph node identity must not be empty');
    if (node.action.kind === 'applyBuff' && 'definition' in node.action.parameters)
      throw new Error(`${name}.${id}: applyBuff must reference an owner Buff definition`);
    const next = reference(node.next, `${name}.${id}.next`);
    const calls = next === null ? [] : [next],
      data: string[] = [];
    // 宏的身份映射是字典。只从实参的值读取本图依赖。
    if (node.action.kind === 'callMacro') {
      for (const [key, argument] of Object.entries(node.action.arguments ?? {}))
        collect(argument, `${name}.${id}.arguments.${key}`, data, calls);
    } else collect(node.action, `${name}.${id}.action`, data, calls);
    dependencies.set(id, includeCalls(data, calls));
  }
  entries.forEach((entry, index) =>
    reference(entry.$sequence, scope?.parameters ? `${name}.entry` : `entries[${index}]`),
  );
  dependencyOrder(dependencies, 'recursive action graph');
  return { dataOrder, dependencies, dataCalls };
}

/** 主图与宏图各自检查，宏调用图另行检查递归。返回的顺序供编译直接使用。 */
export function validateActionGraphResource(
  resource: ActionGraphResourceDefinition,
  entries: readonly ActionGraphReference[] = [],
) {
  return validateResource(resource, entries, new WeakMap());
}

function validateResource(
  resource: ActionGraphResourceDefinition,
  entries: readonly ActionGraphReference[],
  owners: OwnerStates,
) {
  const main = validateGraph(resource.main, entries, owners, { path: 'main' });
  const macros = new Map<string, ReturnType<typeof validateActionGraph>>();
  const dependencies = new Map<string, string[]>();
  const inspect = (graph: ActionGraphDefinition, owner: string): string[] => {
    const calls: string[] = [];
    for (const [id, node] of Object.entries(graph.nodes)) {
      if (node.action.kind !== 'callMacro') continue;
      const target = node.action.macroId;
      if (!Object.hasOwn(resource.macros, target))
        throw new Error(`${owner}.${id}: missing action graph macro: ${target}`);
      calls.push(target);
      const bindings = node.action.nodeBindings;
      if (bindings !== undefined) {
        if (bindings === null || typeof bindings !== 'object' || Array.isArray(bindings))
          throw new Error(`${owner}.${id}.nodeBindings: expected a node identity map`);
        const targetNodes = resource.macros[target]!.graph.nodes;
        for (const nodeId of Object.keys(targetNodes))
          if (!Object.hasOwn(bindings, nodeId))
            throw new Error(`${owner}.${id}.nodeBindings: missing macro node '${nodeId}'`);
        const identities = new Set<string>();
        for (const [nodeId, identity] of Object.entries(bindings)) {
          if (!Object.hasOwn(targetNodes, nodeId))
            throw new Error(`${owner}.${id}.nodeBindings: unknown macro node '${nodeId}'`);
          if (typeof identity !== 'string' || identity.length === 0)
            throw new Error(`${owner}.${id}.nodeBindings.${nodeId}: expected a non-empty identity`);
          if (identities.has(identity))
            throw new Error(`${owner}.${id}.nodeBindings: duplicate identity '${identity}'`);
          identities.add(identity);
        }
      }
      // 实参键集合必须与目标宏声明完全一致；参数不允许嵌套透传。
      const declared = resource.macros[target]!.parameters ?? [];
      const provided = node.action.arguments ?? {};
      for (const name of declared)
        if (!Object.hasOwn(provided, name))
          throw new Error(`${owner}.${id}: missing argument '${name}' for macro '${target}'`);
      for (const [name, operand] of Object.entries(provided)) {
        if (!declared.includes(name))
          throw new Error(`${owner}.${id}: unexpected argument '${name}' for macro '${target}'`);
        const expression =
          operand.kind === 'valueNode'
            ? graphDataExpression(graph, operand.nodeId, 'number')
            : operand;
        if (
          typeof expression === 'object' &&
          'kind' in expression &&
          expression.kind === 'parameter'
        )
          throw new Error(
            `${owner}.${id}.arguments.${name}: macro arguments must not pass through parameter operands`,
          );
      }
    }
    return calls;
  };
  inspect(resource.main, 'main');
  for (const [id, macro] of Object.entries(resource.macros)) {
    if (!id) throw new Error('action graph macro identity must not be empty');
    const declared = macro.parameters ?? [];
    const seen = new Set<string>();
    declared.forEach((name, index) => {
      if (!name)
        throw new Error(`macro.${id}.parameters[${index}]: parameter name must not be empty`);
      if (seen.has(name)) throw new Error(`macro.${id}.parameters: duplicate parameter '${name}'`);
      seen.add(name);
    });
    macros.set(
      id,
      validateGraph(macro.graph, [macro.entry], owners, { path: `macro.${id}`, parameters: seen }),
    );
    dependencies.set(id, inspect(macro.graph, `macro.${id}`));
  }
  dependencyOrder(dependencies, 'recursive action graph macro');
  return { main, macros };
}

/** 校验宿主的所有图入口均属于自己的图，包括嵌套 Buff、实体和养成效果。 */
export function validateActionGraphOwner<T extends GraphOwner>(owner: T, path: string): void {
  validateOwner(owner, path, new WeakMap());
}

function validateOwner(owner: GraphOwner, path: string, owners: OwnerStates): void {
  const state = owners.get(owner);
  if (state === 'complete') return;
  if (state === 'visiting') throw new Error(`${path}: recursive action graph owner`);
  owners.set(owner, 'visiting');
  const entries: ActionGraphReference[] = [];
  const entryPaths: string[] = [];
  const pending: { value: unknown; path: string }[] = [{ value: owner, path: '' }];
  const seen = new WeakSet<object>();
  while (pending.length > 0) {
    const current = pending.pop()!;
    const value = current.value;
    if (value === null || typeof value !== 'object') continue;
    // 嵌套资源独立校验自身图，不能拿外层过渡图解析它的入口。
    if (current.path !== '' && Object.hasOwn(value, 'actionGraph')) {
      validateOwner(value as GraphOwner, `${path}${current.path}`, owners);
      continue;
    }
    if (seen.has(value)) continue;
    seen.add(value);
    if (Object.hasOwn(value, '$sequence')) {
      if (!isActionGraphReference(value))
        throw new Error(`${path}${current.path}: invalid action graph reference`);
      entries.push(value);
      entryPaths.push(current.path);
      continue;
    }
    for (const [key, child] of Object.entries(value)) {
      if (value === owner && key === 'actionGraph') continue;
      pending.push({ value: child, path: `${current.path}.${key}` });
    }
  }
  if (owner.actionGraph === undefined) {
    if (entries.length > 0)
      throw new Error(`${path}${entryPaths[0]}: graph entry without an owning action graph`);
  } else {
    try {
      if ('main' in owner.actionGraph) validateResource(owner.actionGraph, entries, owners);
      else validateGraph(owner.actionGraph, entries, owners);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const entryMessage = message.replace(
        /^entries\[(\d+)\]/,
        (_, index: string) => entryPaths[Number(index)] ?? `entries[${index}]`,
      );
      throw new Error(entryMessage === message ? `${path}: ${message}` : `${path}${entryMessage}`);
    }
  }
  owners.set(owner, 'complete');
}
