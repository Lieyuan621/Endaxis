import { isDeepStrictEqual } from 'node:util';
import { isCombatInvisiblePresentationLeaf } from './nativePresentationUsage.ts';
import type { KnownNativeActionLeafSource } from '../../source/actionLeaf.ts';
import type { NativeActionNodeSource, NativeSequenceSource } from '../../source/controlFlow.ts';
import { canOmitUnusedNativeCondition, isReadOnlyNativeTarget } from './nativeConditionUsage.ts';
import { summarizeNativeBlackboardUsage } from './nativeBlackboardUsage.ts';

type Sequence = NativeSequenceSource<KnownNativeActionLeafSource>;
type ActionNode = NativeActionNodeSource<KnownNativeActionLeafSource>;
type SpawnLeaf = Extract<KnownNativeActionLeafSource, { family: 'projectile' | 'abilityEntity' }>;
const emptySequence = <TLeaf = KnownNativeActionLeafSource>(): NativeSequenceSource<TLeaf> => ({
  actions: [],
  onlyExecuteWhenSourceIsMainCharacter: false,
  onlyExecuteWhenSourceIsGuard: false,
});

/** 仅在同一动作环境内裁剪已证明的分支；循环、回调等边界须由各自宿主重新提供事实。 */
export function pruneKnownNativeBranches<TLeaf>(
  source: NativeSequenceSource<TLeaf>,
  evaluate: (condition: NativeSequenceSource<TLeaf>) => boolean | undefined,
): NativeSequenceSource<TLeaf> {
  const actions = source.actions.map(node => {
    if (!node.metadata.enabled || node.body.kind !== 'ifElse') return node;
    const body = node.body;
    const result = evaluate(body.condition);
    const empty = emptySequence<TLeaf>();
    return {
      ...node,
      body: {
        ...body,
        // 保留原生调用边界及 alwaysNext，不能把分支直接展开到父序列。
        condition: result === undefined ? body.condition : empty,
        whenTrue: pruneKnownNativeBranches(
          result === false ? body.whenFalse : body.whenTrue,
          evaluate,
        ),
        whenFalse:
          result === undefined ? pruneKnownNativeBranches(body.whenFalse, evaluate) : empty,
      },
    };
  });
  // NotNext 会反转下一次返回值；未在此解释它时，不推断同层的短路位置。
  const inverted = actions.some(
    node => node.metadata.enabled && node.body.kind === 'negateNextResult',
  );
  const stop = inverted
    ? -1
    : actions.findIndex(
        node =>
          node.metadata.enabled &&
          node.body.kind === 'leaf' &&
          evaluate({ ...source, actions: [node] }) === false,
      );
  return { ...source, actions: stop < 0 ? actions : actions.slice(0, stop + 1) };
}

function isSequence(value: Record<string, unknown>): value is Record<string, unknown> & Sequence {
  return (
    Array.isArray(value.actions) &&
    typeof value.onlyExecuteWhenSourceIsMainCharacter === 'boolean' &&
    typeof value.onlyExecuteWhenSourceIsGuard === 'boolean'
  );
}

function isActionNode(
  value: Record<string, unknown>,
): value is Record<string, unknown> & ActionNode {
  return 'body' in value && 'metadata' in value && 'sourcePath' in value;
}

function isSpawn(value: Record<string, unknown>): value is Record<string, unknown> & SpawnLeaf {
  return value.family === 'projectile' || value.family === 'abilityEntity';
}

/** 来源路径和原生动作编号标识调用位置，不改变同一子序列的行为。其余元数据参与比较。 */
function comparable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(comparable);
  if (value === null || typeof value !== 'object') return value;
  const object = value as Record<string, unknown>;
  if (isActionNode(object)) {
    const { serverActionIndex: _index, ...metadata } = object.metadata;
    return { metadata, body: comparable(object.body) };
  }
  return Object.fromEntries(Object.entries(object).map(([key, child]) => [key, comparable(child)]));
}

function invisible(node: ActionNode): boolean {
  return !node.metadata.enabled || isCombatInvisiblePresentationLeaf(node);
}

function sameBranches(a: Sequence, b: Sequence): boolean {
  return (
    a.actions.length === b.actions.length &&
    a.onlyExecuteWhenSourceIsMainCharacter === b.onlyExecuteWhenSourceIsMainCharacter &&
    a.onlyExecuteWhenSourceIsGuard === b.onlyExecuteWhenSourceIsGuard &&
    isDeepStrictEqual(comparable(a), comparable(b))
  );
}

/**
 * 在用途分析前裁剪无人消费的实体赋值和等价分支的纯条件。外部读取必须由完整闭包证明。
 * 保留 IfElse 调用及 alwaysNext，
 * 不能把多动作分支展开到父序列，否则 NotNext 和返回 false 的边界会改变。
 * 来源 IR 是纯数据；递归覆盖控制子序列及叶动作持有的事件、回调。
 * resource 仅供包含全部生命周期、调度及修正条件的完整来源使用，允许清理无读取的
 * 距离写入；sequence 无法排除其他入口的读取，只简化控制流与已有外部赋值证明。
 */
export function simplifyNativeSequences<T>(
  source: T,
  isEntityBlackboardKeyUnused?: (key: string) => boolean,
  scope: 'sequence' | 'resource' = 'sequence',
): T {
  // 只有完整资源能证明距离写入无人读取。先完成局部化简，有待定写入才收集读取集。
  const nodes: ActionNode[] | undefined =
    scope === 'resource' && isEntityBlackboardKeyUnused ? [] : undefined;
  let previousReads: ReadonlySet<string> | undefined;
  let hasDistanceWrite = false;

  const simplify = (node: ActionNode, canRemove: boolean): ActionNode | undefined => {
    const body = node.body;
    if (
      body.kind === 'ifElse' &&
      body.condition.actions.every(
        child => !child.metadata.enabled || canOmitUnusedNativeCondition(child),
      )
    ) {
      if (
        canRemove &&
        body.alwaysNext &&
        body.whenTrue.actions.every(invisible) &&
        body.whenFalse.actions.every(invisible)
      )
        return undefined;
      const condition = body.condition;
      if (
        (condition.actions.length ||
          condition.onlyExecuteWhenSourceIsMainCharacter ||
          condition.onlyExecuteWhenSourceIsGuard) &&
        sameBranches(body.whenTrue, body.whenFalse)
      )
        return { ...node, body: { ...body, condition: emptySequence() } };
    }
    if (!canRemove) return node;
    if (
      body.kind === 'switch' &&
      body.alwaysNext &&
      body.options.every(option => option.action.actions.every(invisible))
    )
      return undefined;
    if (nodes && body.kind === 'leaf' && body.value.family === 'spatialMeasurement') {
      const action = body.value.action;
      if (
        previousReads &&
        !previousReads.has(action.outputKey) &&
        isEntityBlackboardKeyUnused?.(action.outputKey) &&
        isReadOnlyNativeTarget(action.source) &&
        isReadOnlyNativeTarget(action.target)
      )
        return undefined;
      hasDistanceWrite = true;
    }
    return node;
  };

  const visit = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) {
      let next: unknown[] | undefined;
      for (let i = 0; i < value.length; i++) {
        const item = visit(value[i]);
        if (!Object.is(item, value[i])) (next ??= value.slice())[i] = item;
      }
      return next ?? value;
    }
    // 来源 IR 由多个投影共享，只复制包含改动的路径。
    const record = value as Record<string, unknown>;
    let object = record;
    for (const key in record) {
      if (!Object.hasOwn(record, key)) continue;
      const child = visit(record[key]);
      if (Object.is(child, record[key])) continue;
      if (object === record) object = { ...record };
      object[key] = child;
    }
    if (isActionNode(object)) nodes?.push(object);
    if (isSpawn(object) && object.action.assignEntityBlackboard && isEntityBlackboardKeyUnused) {
      const action = object.action;
      const assignments = action.assignments.filter(
        item => !isEntityBlackboardKeyUnused(item.targetKey),
      );
      if (assignments.length !== action.assignments.length)
        return { ...object, action: { ...action, assignments } };
    }
    if (!isSequence(object)) return object;
    // NotNext 反转下次调用的结果，删除调用会把反转传给别的动作。
    const canRemove = !object.actions.some(
      node => node.metadata.enabled && node.body.kind === 'negateNextResult',
    );
    let actions: ActionNode[] | undefined;
    for (const [index, node] of object.actions.entries()) {
      const replacement = simplify(node, canRemove);
      if (node !== replacement) actions ??= object.actions.slice(0, index);
      if (replacement) actions?.push(replacement);
    }
    return actions ? { ...object, actions } : object;
  };

  let current: unknown = source;
  for (;;) {
    hasDistanceWrite = false;
    const next = visit(current);
    if (!nodes || !hasDistanceWrite) return next as T;
    const reads = new Set<string>();
    for (const node of nodes)
      for (const key of summarizeNativeBlackboardUsage(node).reads) reads.add(key);
    if (current === next && isDeepStrictEqual(previousReads, reads)) return next as T;
    nodes.length = 0;
    previousReads = reads;
    current = next;
  }
}
