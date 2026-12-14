/**
 * 编译后数据连线直接引用共享节点定义。绑定只解析身份，不读取战斗状态；
 * 每次消费输入都重新求值，节点和引用不进入可恢复的执行状态。
 */
import type {
  ActionTargetQuery,
  ActionValueExpression,
  CombatConditionExpression,
} from '../../../packages/game-data-contract/src/conditions';
import type { ActionStringExpression } from '../../../packages/game-data-contract/src/primitives';
import type {
  ActionGraphDefinition,
  ActionGraphResourceDefinition,
  ActionGraphReference,
  ActionGraphStepForKind,
} from '../../../packages/game-data-contract/src/actionGraph';
import type {
  CombatStepKind,
  CombatStepParameters,
} from '../../../packages/game-data-contract/src/actions';

import {
  validateActionGraph,
  validateActionGraphResource,
} from '../action-graph/actionGraphValidation';
import { graphDataReferenceType, isGraphDataReference } from '../action-graph/actionGraphData';

export type CompiledValueInput =
  | { readonly kind: 'constant'; readonly value: number }
  | { readonly kind: 'valueNode'; readonly nodeId: string; readonly node: CompiledNumberNode };
export type CompiledConditionInput =
  | { readonly kind: 'constant'; readonly value: boolean }
  | { readonly kind: 'conditionNode'; readonly nodeId: string; readonly node: CompiledBooleanNode };
export type CompiledStringInput =
  | string
  | { readonly kind: 'stringNode'; readonly nodeId: string; readonly node: CompiledStringNode };

export interface CompiledNumberNode {
  readonly type: 'number';
  /** 宏实参绑定后可以转向调用方节点，仍不提前读取变量。 */
  readonly expression: Exclude<ActionValueExpression, { kind: 'valueNode' }> | CompiledValueInput;
}
export interface CompiledBooleanNode {
  readonly type: 'boolean';
  readonly expression: CompiledInputs<CombatConditionExpression>;
}
export interface CompiledStringNode {
  readonly type: 'string';
  readonly expression:
    Exclude<ActionStringExpression, { kind: 'stringNode' }> | CompiledStringInput;
}
export type CompiledDataNode = CompiledNumberNode | CompiledBooleanNode | CompiledStringNode;
/** 求值器同时接收条件输入和解引用后的一项条件操作。 */
export type CompiledCondition = CompiledConditionInput | CompiledBooleanNode['expression'];

/** 仅将输入的节点 ID 绑定为节点引用；独立资源保留自己的编译入口。 */
export type CompiledInputs<T> = T extends { readonly kind: 'valueNode' }
  ? Extract<CompiledValueInput, { kind: 'valueNode' }>
  : T extends { readonly kind: 'conditionNode' }
    ? Extract<CompiledConditionInput, { kind: 'conditionNode' }>
    : T extends { readonly kind: 'stringNode' }
      ? Exclude<CompiledStringInput, string>
      : T extends { readonly actionGraph: unknown }
        ? T
        : T extends object
          ? { [K in keyof T]: CompiledInputs<T[K]> }
          : T;
export type CompiledStepParameters = CompiledInputs<CombatStepParameters>;
export type CompiledGraphStepForKind<K extends CombatStepKind> = CompiledInputs<
  ActionGraphStepForKind<K>
>;

type GraphNode = CompiledInputs<ActionGraphDefinition['nodes'][string]>;

/** 主图使用 null，字符串一律属于宏，宏名可以合法地叫 main。 */
function qualified(scope: string | null, id: string) {
  return JSON.stringify([scope, id]);
}

/** 校验得到各图内部的顺序，绑定时直接限定身份，不再拼装一张临时大图。 */
export function compileGraphData(
  definition: ActionGraphDefinition | ActionGraphResourceDefinition,
) {
  const nodes: Record<string, GraphNode> = Object.create(null);
  const dataNodes: Record<string, CompiledDataNode> = Object.create(null);
  const dependencies = new Map<string, readonly string[]>();

  function add(
    graph: ActionGraphDefinition,
    order: ReturnType<typeof validateActionGraph>,
    scope?: string | null,
  ) {
    const key = (id: string) => (scope === undefined ? id : qualified(scope, id));
    const entry = (id: string | null) => (id === null ? null : key(id));
    function bind<T>(value: T): CompiledInputs<T> {
      if (!value || typeof value !== 'object' || 'actionGraph' in value)
        return value as CompiledInputs<T>;
      if (Array.isArray(value)) return value.map(bind) as CompiledInputs<T>;
      if (isGraphDataReference(value)) {
        const nodeId = key(value.nodeId);
        const node = dataNodes[nodeId];
        if (!node) throw new Error(`missing data node: ${nodeId}`);
        const type = graphDataReferenceType(value);
        if (node.type !== type)
          throw new Error(`data node ${nodeId}: expected ${type}, got ${node.type}`);
        return { ...value, nodeId, node } as CompiledInputs<T>;
      }
      if ('$sequence' in value) {
        const target = (value as ActionGraphReference).$sequence;
        return { $sequence: entry(target) } as CompiledInputs<T>;
      }
      return Object.fromEntries(
        Object.entries(value).map(([field, item]) => [field, bind(item)]),
      ) as CompiledInputs<T>;
    }
    // 数据线按拓扑顺序绑定，无需沿深层转接递归。
    for (const id of order.dataOrder) {
      const node = graph.dataNodes![id]!;
      dataNodes[key(id)] = {
        type: node.type,
        expression: bind(node.expression),
      } as CompiledDataNode;
    }
    for (const [id, targets] of order.dependencies) {
      const node = graph.nodes[id]!;
      const action = node.action;
      const qualifiedId = key(id);
      dependencies.set(qualifiedId, scope === undefined ? targets : targets.map(key));
      nodes[qualifiedId] = {
        next: entry(node.next),
        action:
          action.kind === 'callMacro'
            ? {
                kind: action.kind,
                macroId: action.macroId,
                ...(action.arguments && {
                  arguments: Object.fromEntries(
                    Object.entries(action.arguments).map(([name, operand]) => [
                      name,
                      bind(operand),
                    ]),
                  ),
                }),
                ...(action.nodeBindings && {
                  nodeBindings: Object.fromEntries(
                    Object.entries(action.nodeBindings).map(([name, identity]) => [
                      qualified(action.macroId, name),
                      key(identity),
                    ]),
                  ),
                }),
              }
            : bind(action),
      };
    }
    return { bind, entry };
  }
  if (!('main' in definition)) {
    const { bind, entry } = add(definition, validateActionGraph(definition));
    return { nodes, dataNodes, dependencies, bind, entry, macroEntry: undefined };
  }
  const order = validateActionGraphResource(definition);
  const { bind, entry } = add(definition.main, order.main, null);
  for (const [name, local] of order.macros) add(definition.macros[name]!.graph, local, name);
  const macroEntry = (id: string) => {
    const target = definition.macros[id]!.entry.$sequence;
    return target === null ? null : qualified(id, target);
  };
  return { nodes, dataNodes, dependencies, bind, entry, macroEntry };
}

/** 找到数值输入的读取操作；不会读取变量或缓存其值。 */
export function valueInputExpression(
  input: CompiledValueInput,
): Exclude<ActionValueExpression, { kind: 'valueNode' }> {
  let expression: CompiledNumberNode['expression'] = input;
  while (expression.kind === 'valueNode') expression = expression.node.expression;
  return expression;
}
export function valueInputBlackboardKey(input: CompiledValueInput | number): string | undefined {
  if (typeof input === 'number') return undefined;
  const expression = valueInputExpression(input);
  return expression.kind === 'blackboard' ? expression.key : undefined;
}
export function stringInputExpression(
  input: CompiledStringInput,
): Exclude<ActionStringExpression, { kind: 'stringNode' }> {
  let expression: CompiledStringNode['expression'] = input;
  while (typeof expression !== 'string' && 'kind' in expression)
    expression = expression.node.expression;
  return expression;
}
export function conditionInputExpression(
  input: CompiledCondition,
): Exclude<CompiledBooleanNode['expression'], { kind: 'conditionNode' }> {
  while (input.kind === 'conditionNode') input = input.node.expression;
  return input;
}

const actionResultDependencies = new WeakMap<object, boolean>();
/** 只检查编译定义的调用依赖，不求值；普通条件保留原宿主的求值和诊断路径。 */
export function conditionInvokesAction(input: CompiledCondition): boolean {
  const cached = actionResultDependencies.get(input);
  if (cached !== undefined) return cached;
  const expression = conditionInputExpression(input);
  const result =
    expression.kind === 'checkActionResult' ||
    (expression.kind === 'not' && conditionInvokesAction(expression.condition)) ||
    ((expression.kind === 'all' || expression.kind === 'any') &&
      expression.conditions.some(conditionInvokesAction));
  actionResultDependencies.set(input, result);
  return result;
}

export type CompiledTargetQuery = CompiledInputs<ActionTargetQuery>;
