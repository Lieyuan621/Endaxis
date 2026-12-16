import { validateActionGraphOwner } from '../../../../../src/core/action-graph/actionGraphValidation.ts';
import type { ActionGraphResourceDefinition } from '../../../../../packages/game-data-contract/src/actionGraph.ts';

type RecordValue = Readonly<Record<string, unknown>>;

/** 只允许渲染器自己构造的资源引用进入 TS 表达式位置。 */
class Reference {
  readonly expression: string;
  constructor(expression: string) {
    this.expression = expression;
  }
}

export function raw(expression: string) {
  return new Reference(expression);
}

/** 只负责 TS 输出。动作树必须在编译阶段完成构图。 */
function render(value: unknown, graph: boolean, path: string, property?: string): string {
  if (value instanceof Reference) return value.expression;
  if (typeof value === 'number') {
    if (value === Infinity) return 'Number.POSITIVE_INFINITY';
    if (value === -Infinity) return 'Number.NEGATIVE_INFINITY';
    if (Number.isNaN(value)) throw new Error(`cannot render NaN at ${path}`);
    // 图内 attackScale 先还原为百分数，沿用技能倍率的有效数字。
    const scale = graph && property === 'attackScale' ? 100 : 1;
    return String(Number((value * scale).toPrecision(15)) / scale);
  }
  if (value === undefined && graph) return 'undefined';
  if (value === null || typeof value === 'boolean' || typeof value === 'string')
    return JSON.stringify(value);
  if (Array.isArray(value))
    return `[${value.map((item, i) => render(item, graph, `${path}[${i}]`, property)).join(',')}]`;
  if (typeof value !== 'object') throw new Error(`cannot render ${String(value)} at ${path}`);
  const record = value as RecordValue;
  const entries = Object.entries(record);
  if (!graph && entries.length === 1 && Array.isArray(record.steps)) {
    throw new Error(
      'renderer received an action tree; compile the resource graph before rendering',
    );
  }
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${render(item, graph, `${path}.${key}`, key)}`).join(',')}}`;
}

export function renderValue(value: unknown) {
  return render(value, false, '$');
}

export function renderGraphValue(value: unknown) {
  return render(value, true, '$');
}

export type GraphResource = {
  name: string;
  type: string;
  value: RecordValue;
  graphName: string;
  exported?: boolean;
};

/** 仅在同一宿主内共享完整的回调定义，不跨过子图边界。 */
function prepareResource({ value, graphName, ...resource }: GraphResource) {
  if (
    !value.actionGraph ||
    typeof value.actionGraph !== 'object' ||
    !('main' in value.actionGraph) ||
    !('macros' in value.actionGraph)
  )
    throw new Error('independent resource must have a completed actionGraph before rendering');
  const actionGraph = value.actionGraph as ActionGraphResourceDefinition;
  validateActionGraphOwner({ ...value, actionGraph }, 'independent graph definition');
  const callbacks = new Map<string, { name: string; value: RecordValue; count: number }>();
  function collect(item: unknown): void {
    if (!item || typeof item !== 'object') return;
    if (!('actionGraph' in item)) return Object.values(item).forEach(collect);
    if (typeof (item as RecordValue).skillId !== 'string') return;
    const signature = renderGraphValue(item);
    const callback = callbacks.get(signature);
    if (callback) callback.count++;
    else
      callbacks.set(signature, {
        name: `${graphName}Callback${callbacks.size + 1}`,
        value: item as RecordValue,
        count: 1,
      });
  }
  collect(actionGraph);
  const shared = [...callbacks.values()].filter(callback => callback.count > 1);
  function reference(item: unknown): unknown {
    if (!item || typeof item !== 'object') return item;
    if ('actionGraph' in item) {
      const callback = callbacks.get(renderGraphValue(item));
      return callback && callback.count > 1 ? raw(callback.name) : item;
    }
    if (Array.isArray(item)) return item.map(reference);
    return Object.fromEntries(Object.entries(item).map(([key, value]) => [key, reference(value)]));
  }
  return {
    ...resource,
    graphName,
    graph: shared.length ? reference(actionGraph) : actionGraph,
    definition: renderValue({ ...value, actionGraph: raw(graphName) }),
    shared,
  };
}

export function renderGraphDeclarations(resources: readonly GraphResource[]) {
  const declarations: string[] = [];
  for (const resource of resources) {
    const { name, graphName, graph, shared, type, definition, exported } =
      prepareResource(resource);
    const prefix = exported ? 'export ' : '';
    for (const callback of shared)
      declarations.push(`const ${callback.name}=${renderGraphValue(callback.value)} as const;`);
    declarations.push(
      `${prefix}const ${graphName}=${renderGraphValue(graph)} as const satisfies ActionGraphResourceDefinition;`,
      `${prefix}const ${name}: ${type} = ${definition};`,
    );
  }
  return declarations.join('\n\n');
}
