import type {
  ActionGraphDefinition,
  ActionGraphNode,
  ActionGraphReference,
  ActionGraphResourceDefinition,
  ActionGraphStep,
} from '../../../packages/game-data-contract/src/actionGraph';
import { validateActionGraphOwner } from '../../core/action-graph/actionGraphValidation';
import { validateActionGraphStepDefinition } from '../../core/game-data/validation/actionPrograms';
import { listGraphPorts, listDataActionPorts, type GraphPort } from './actionGraphPorts';

export type ActionGraphAddress =
  { readonly kind: 'main' } | { readonly kind: 'macro'; readonly macroId: string };
export type ActionGraphResourceOwner = {
  readonly actionGraph: ActionGraphResourceDefinition;
  readonly blackboard?: Readonly<Record<string, unknown>>;
};

export function resourceGraph(
  owner: ActionGraphResourceOwner,
  address: ActionGraphAddress,
): ActionGraphDefinition {
  if (address.kind === 'main') return owner.actionGraph.main;
  const macro = Object.hasOwn(owner.actionGraph.macros, address.macroId)
    ? owner.actionGraph.macros[address.macroId]
    : undefined;
  if (!macro) throw new Error(`resource has no macro '${address.macroId}'`);
  return macro.graph;
}

export function updateResourceGraph<T extends ActionGraphResourceOwner>(
  owner: T,
  address: ActionGraphAddress,
  update: (graph: ActionGraphDefinition) => ActionGraphDefinition,
): T {
  const previous = resourceGraph(owner, address);
  const next = update(previous);
  if (next === previous) return owner;
  const resource = owner.actionGraph;
  const changed = {
    ...owner,
    actionGraph:
      address.kind === 'main'
        ? { ...resource, main: next }
        : {
            ...resource,
            macros: {
              ...resource.macros,
              [address.macroId]: { ...resource.macros[address.macroId]!, graph: next },
            },
          },
  } as T;
  validateActionGraphOwner(changed, 'resource');
  return changed;
}

export function requireGraphNode(graph: ActionGraphDefinition, id: string): ActionGraphNode {
  const value = Object.hasOwn(graph.nodes, id) ? graph.nodes[id] : undefined;
  if (!value) throw new Error(`missing action graph node: ${id}`);
  return value;
}

function replaceGraphField(
  value: unknown,
  path: readonly (string | number)[],
  replacement: unknown,
): unknown {
  if (!path.length) return replacement;
  const [key, ...rest] = path;
  const record = (value === undefined ? {} : value) as Record<string | number, unknown>;
  const child = replaceGraphField(record[key!], rest, replacement);
  if (Array.isArray(value)) {
    const result = [...value];
    result[Number(key)] = child;
    return result;
  }
  return { ...record, [key!]: child };
}

function requireUnboundMacroStructure(
  owner: ActionGraphResourceOwner,
  address: ActionGraphAddress,
): void {
  if (address.kind !== 'macro') return;
  const graphs = [
    owner.actionGraph.main,
    ...Object.values(owner.actionGraph.macros).map(macro => macro.graph),
  ];
  for (const graph of graphs)
    for (const entry of Object.values(graph.nodes))
      if (
        entry.action.kind === 'callMacro' &&
        entry.action.macroId === address.macroId &&
        entry.action.nodeBindings !== undefined
      )
        throw new Error(
          `macro '${address.macroId}' has nodeBindings; changing its nodes requires an identity mapping`,
        );
}

export function connectResourceNode<T extends ActionGraphResourceOwner>(
  owner: T,
  address: ActionGraphAddress,
  nodeId: string,
  path: readonly string[],
  targetId: string | null,
  sourceOwner: 'action' | 'data' = 'action',
): T {
  const graph = resourceGraph(owner, address);
  const data = graph.dataNodes?.[nodeId];
  const ports =
    sourceOwner === 'action'
      ? listGraphPorts(requireGraphNode(graph, nodeId))
      : data && Object.hasOwn(graph.dataNodes!, nodeId)
        ? listDataActionPorts(data)
        : [];
  const port = ports.find(
    item =>
      item.path.length === path.length && item.path.every((part, index) => part === path[index]),
  );
  if (!port)
    throw new Error(
      `${sourceOwner === 'data' ? 'data ' : ''}node '${nodeId}' has no control port '${path.join('.')}'`,
    );
  if (targetId !== null) requireGraphNode(graph, targetId);
  if (port.target === targetId) return owner;
  const table = sourceOwner === 'data' ? 'dataNodes' : 'nodes';
  return updateResourceGraph(
    owner,
    address,
    previous =>
      replaceGraphField(previous, [table, nodeId, ...path], targetId) as ActionGraphDefinition,
  );
}

function checkedAction(action: unknown): ActionGraphStep {
  const issues = validateActionGraphStepDefinition(action, 'action');
  if (issues.length)
    throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
  return action as ActionGraphStep;
}

export function replaceResourceNodeAction<T extends ActionGraphResourceOwner>(
  owner: T,
  address: ActionGraphAddress,
  nodeId: string,
  action: unknown,
): T {
  const graph = resourceGraph(owner, address);
  const source = requireGraphNode(graph, nodeId);
  if (source.action === action) return owner;
  return updateResourceGraph(owner, address, previous => ({
    ...previous,
    nodes: { ...previous.nodes, [nodeId]: { ...source, action: checkedAction(action) } },
  }));
}

export function addResourceNode<T extends ActionGraphResourceOwner>(
  owner: T,
  address: ActionGraphAddress,
  nodeId: string,
  action: unknown,
): T {
  const graph = resourceGraph(owner, address);
  if (!nodeId) throw new Error('action graph node identity must not be empty');
  if (Object.hasOwn(graph.nodes, nodeId))
    throw new Error(`action graph node already exists: ${nodeId}`);
  requireUnboundMacroStructure(owner, address);
  return updateResourceGraph(owner, address, previous => ({
    ...previous,
    nodes: { ...previous.nodes, [nodeId]: { action: checkedAction(action), next: null } },
  }));
}

// 多个端口可以同时指向同一节点，整批断线只需复制一次节点表。
function clearIncomingLinks<T>(
  nodes: Readonly<Record<string, T>>,
  ports: (node: T) => readonly GraphPort[],
  targetId: string,
  removeTarget = false,
): Readonly<Record<string, T>> {
  let copy: Record<string, T> | undefined;
  for (const [id, source] of Object.entries(nodes)) {
    if (removeTarget && id === targetId) {
      copy ??= { ...nodes };
      delete copy[id];
      continue;
    }
    let changed = source;
    for (const port of ports(source))
      if (port.target === targetId) changed = replaceGraphField(changed, port.path, null) as T;
    if (changed !== source) {
      copy ??= { ...nodes };
      copy[id] = changed;
    }
  }
  return copy ?? nodes;
}

/** 只断开当前图的入口与端口。独立资源、其他宏中的同名节点均不受影响。 */
export function disconnectResourceInput<T extends ActionGraphResourceOwner>(
  owner: T,
  address: ActionGraphAddress,
  nodeId: string,
  mode: 'keepNode' | 'removeNode' = 'keepNode',
): T {
  const graph = resourceGraph(owner, address);
  requireGraphNode(graph, nodeId);
  if (mode === 'removeNode') requireUnboundMacroStructure(owner, address);
  const nodes = clearIncomingLinks(graph.nodes, listGraphPorts, nodeId, mode === 'removeNode');
  const dataNodes =
    graph.dataNodes && clearIncomingLinks(graph.dataNodes, listDataActionPorts, nodeId);
  const entries = listResourceGraphEntries(owner, address).filter(
    entry => entry.targetId === nodeId,
  );
  const next = withEntryTargets(owner, entries, null);
  if (nodes === graph.nodes && dataNodes === graph.dataNodes) {
    if (next !== owner) validateActionGraphOwner(next, 'resource');
    return next;
  }
  return updateResourceGraph(next, address, () => ({
    ...graph,
    nodes,
    ...(dataNodes === undefined ? {} : { dataNodes }),
  }));
}

export interface ResourceGraphEntry {
  readonly id: string;
  readonly label: string;
  readonly path: readonly (string | number)[];
  readonly targetId: string | null;
}

/** 主图入口来自当前完整资源的引用，不从整个干员或装备中搜寻。 */
export function listResourceGraphEntries(
  owner: ActionGraphResourceOwner,
  address: ActionGraphAddress,
): readonly ResourceGraphEntry[] {
  if (address.kind === 'macro') {
    const macro = Object.hasOwn(owner.actionGraph.macros, address.macroId)
      ? owner.actionGraph.macros[address.macroId]
      : undefined;
    if (!macro) return [];
    return [
      {
        id: 'macro',
        label: address.macroId,
        path: ['actionGraph', 'macros', address.macroId, 'entry'],
        targetId: macro.entry.$sequence,
      },
    ];
  }
  const result: ResourceGraphEntry[] = [];
  const visit = (value: unknown, path: readonly (string | number)[]): void => {
    if (!value || typeof value !== 'object' || Object.hasOwn(value, 'actionGraph')) return;
    if (Object.hasOwn(value, '$sequence')) {
      const reference = value as ActionGraphReference;
      result.push({
        id: JSON.stringify(path),
        label: path.join(' · '),
        path,
        targetId: reference.$sequence,
      });
      return;
    }
    for (const [key, child] of Object.entries(value))
      visit(child, [...path, Array.isArray(value) ? Number(key) : key]);
  };
  for (const [key, value] of Object.entries(owner)) if (key !== 'actionGraph') visit(value, [key]);
  return result;
}

function withEntryTargets<T extends ActionGraphResourceOwner>(
  owner: T,
  entries: readonly ResourceGraphEntry[],
  targetId: string | null,
): T {
  let result = owner;
  for (const entry of entries)
    if (entry.targetId !== targetId)
      result = replaceGraphField(result, entry.path, { $sequence: targetId }) as T;
  return result;
}

export function connectResourceEntries<T extends ActionGraphResourceOwner>(
  owner: T,
  address: ActionGraphAddress,
  entryIds: readonly string[],
  targetId: string | null,
): T {
  const entries = new Map(listResourceGraphEntries(owner, address).map(entry => [entry.id, entry]));
  const selected = entryIds.map(id => {
    const entry = entries.get(id);
    if (!entry) throw new Error(`missing graph entry '${id}'`);
    return entry;
  });
  if (targetId !== null) requireGraphNode(resourceGraph(owner, address), targetId);
  const changed = withEntryTargets(owner, selected, targetId);
  if (changed !== owner) validateActionGraphOwner(changed, 'resource');
  return changed;
}
