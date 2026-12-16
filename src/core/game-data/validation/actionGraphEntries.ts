import {
  isActionGraphReference,
  validateActionGraphOwner,
} from '../../action-graph/actionGraphValidation';
import { isGraphDataReference } from '../../action-graph/actionGraphData';
import {
  asRecord,
  recordOf,
  push,
  requireNonNegativeInteger,
  type FieldValidator,
  type ValidationIssue,
} from '../../validationFields';

export function validateActionGraphReference(
  value: unknown,
  path: string,
  out: ValidationIssue[],
  message = 'expected an action graph entry reference',
): void {
  const record = asRecord(value, path, out);
  if (record && !isActionGraphReference(record)) push(out, path, message);
}

/** 校验跨字段的入口归属和图依赖。载入项目及编辑定义都将错误记在所属定义下。 */
export function validateOwnedGraphs(
  record: Record<string, unknown>,
  path: string,
  issues: ValidationIssue[],
): void {
  try {
    validateActionGraphOwner(record, path);
  } catch (error) {
    push(issues, path, error instanceof Error ? error.message : String(error));
  }
}

interface WalkContext {
  readonly currentTarget: boolean;
  readonly missingEndFramePath?: string;
}

interface GraphEntry {
  readonly context: WalkContext;
  readonly reference: unknown;
}

/** 校验字段时同时记录动作入口。实体子技能和被动以宿主为当前目标，其他入口从空目标开始。 */
export class ActionGraphEntries {
  readonly #entries: GraphEntry[] = [];
  readonly #currentTarget: boolean;

  constructor(target: 'none' | 'abilityEntity' = 'none') {
    this.#currentTarget = target === 'abilityEntity';
  }

  readonly action: FieldValidator = (reference, path, out) => {
    validateActionGraphReference(reference, path, out);
    this.#entries.push({ reference, context: { currentTarget: this.#currentTarget } });
  };

  readonly scheduled: FieldValidator = (value, path, out) => {
    const record = asRecord(value, path, out);
    if (!record) return;
    const start = requireNonNegativeInteger(record, 'startFrame', path, out);
    const endPath = `${path}.endFrame`;
    if (record.endFrame !== undefined) {
      const end = requireNonNegativeInteger(record, 'endFrame', path, out);
      if (end !== null && start !== null && end < start)
        push(out, endPath, 'must not be less than startFrame');
    }
    validateActionGraphReference(record.sequence, `${path}.sequence`, out);
    this.#entries.push({
      reference: record.sequence,
      context: {
        currentTarget: this.#currentTarget,
        missingEndFramePath: record.endFrame === undefined ? endPath : undefined,
      },
    });
  };

  validateContexts(graph: unknown, path: string, out: ValidationIssue[]): void {
    if (this.#entries.length) validateActionGraphContexts(graph, path, this.#entries, out);
  }
}

interface Scope {
  path: string;
  nodes: Record<string, unknown>;
  data: Record<string, unknown>;
}

function graphScope(input: unknown, path: string): Scope | null {
  const graph = recordOf(input);
  const nodes = recordOf(graph?.nodes);
  return nodes && { path, nodes, data: recordOf(graph?.dataNodes) ?? {} };
}

/**
 * 宏和同步资源继承调用点的上下文。投射物回调按实体子技能单独检查。
 * 每条排程分别报告缺失的结束帧，同一排程共享的节点只检查一次。
 */
function validateActionGraphContexts(
  value: unknown,
  path: string,
  entries: readonly GraphEntry[],
  out: ValidationIssue[],
): void {
  const resource = recordOf(value);
  const main = graphScope(resource?.main, `${path}.main`);
  if (!main) return;
  const macros = recordOf(resource?.macros);
  const visited = new Set<string>();
  const activeMacros = new Set<string>();
  type Task = { graph: Scope; id: string; context: WalkContext } | { leaveMacro: string };
  const pending: Task[] = [];
  function enqueue(graph: Scope, reference: unknown, context: WalkContext) {
    const id = recordOf(reference)?.$sequence;
    if (typeof id === 'string') pending.push({ graph, id, context });
  }
  for (const { reference, context } of entries) enqueue(main, reference, context);

  while (pending.length) {
    const task = pending.pop()!;
    if ('leaveMacro' in task) {
      activeMacros.delete(task.leaveMacro);
      continue;
    }
    const { graph, id, context } = task;
    const key = JSON.stringify([
      graph.path,
      id,
      context.currentTarget,
      context.missingEndFramePath,
    ]);
    if (visited.has(key)) continue;
    visited.add(key);
    const node = recordOf(graph.nodes[id]);
    if (!node) continue;
    if (typeof node.next === 'string') pending.push({ graph, id: node.next, context });
    const action = recordOf(node.action);
    if (!action) continue;
    const nodePath = `${graph.path}.nodes.${JSON.stringify(id)}.action`;
    const kind = action.kind;
    if (
      !context.currentTarget &&
      (kind === 'startCurrentAbilityEntityChildSkillById' ||
        (kind === 'spawnAbilityEntity' &&
          recordOf(action.parameters)?.target === 'currentAbilityEntity'))
    )
      push(out, nodePath, 'requires a forEachContextTarget body');
    if (context.missingEndFramePath !== undefined) {
      if (kind === 'listenForTagQuery')
        push(out, context.missingEndFramePath, 'tag query listeners require an end frame');
      if (kind === 'listenForCombatEvents')
        push(out, context.missingEndFramePath, 'combat event listeners require an end frame');
    }
    if (kind === 'callMacro' && typeof action.macroId === 'string') {
      const name = action.macroId;
      const macro = recordOf(macros?.[name]);
      const scope = graphScope(macro?.graph, `${path}.macros.${JSON.stringify(name)}.graph`);
      if (activeMacros.has(name)) push(out, nodePath, `recursive macro call: ${name}`);
      else if (scope) {
        activeMacros.add(name);
        pending.push({ leaveMacro: name });
        enqueue(scope, macro?.entry, context);
      }
    }
    if (kind === 'callResource') {
      const child = recordOf(action.resource);
      if (child)
        validateActionGraphContexts(
          child.actionGraph,
          `${nodePath}.resource.actionGraph`,
          [{ reference: child.entry, context }],
          out,
        );
    }

    // 跟随本图内的所有入口，包括数据节点里的条件动作。只有迭代体和光环回调换目标。
    const inputs = Object.values(action);
    const inspected = new Set<object>();
    while (inputs.length) {
      const input = inputs.pop();
      if (!input || typeof input !== 'object' || 'actionGraph' in input || inspected.has(input))
        continue;
      inspected.add(input);
      if (isGraphDataReference(input)) {
        inputs.push(recordOf(graph.data[input.nodeId])?.expression);
      } else if (Object.hasOwn(input, '$sequence')) {
        const targetsEntity =
          (kind === 'forEachContextTarget' && input === action.body) ||
          (kind === 'aura' && (input === action.onEnter || input === action.onExit));
        enqueue(graph, input, targetsEntity ? { ...context, currentTarget: true } : context);
      } else {
        for (const item of Object.values(input)) inputs.push(item);
      }
    }
  }
}
