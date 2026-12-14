import type { KnownNativeActionLeafSource } from '../../source/actionLeaf.ts';
import type { NativeSequenceSource } from '../../source/controlFlow.ts';
import type { SkillTimelineActionSource } from '../../source/skillActionGraph.ts';
import type { TargetGroupActionSource } from '../../source/targetGroup.ts';
import { hasNoTargetSelection } from '../combatProjectionCommon.ts';

export function compareKnownNumbers(
  left: number,
  comparison: string,
  right: number,
): boolean | undefined {
  switch (comparison) {
    case 'EQ':
    case 'Equals':
      return left === right;
    case 'NE':
    case 'NotEquals':
      return left !== right;
    case 'GT':
    case 'GreaterThan':
      return left > right;
    case 'GE':
    case 'GreaterThanOrEqual':
      return left >= right;
    case 'LT':
    case 'LessThan':
      return left < right;
    case 'LE':
    case 'LessThanOrEqual':
      return left <= right;
    default:
      return undefined;
  }
}

/** 固定木桩模型中不依赖运行时几何、成功时产生一个零空间点的写入；不保证中心存在或调用成功。 */
export function isStaticZeroSpacePointWrite(write: TargetGroupActionSource): boolean {
  return (
    (write.producerType === 'FindTargetAction' ||
      write.producerType === 'ConvertToTargetContext') &&
    write.finderType === 'FixedPointFinder' &&
    write.validatorTypes.length === 0 &&
    write.postProcessorTypes.length === 0
  );
}

/** 当前主控干员在战斗中严格唯一；这里仅验收完整的原生主控查询形状。 */
export function isStaticControlledOperatorWrite(write: TargetGroupActionSource): boolean {
  return (
    write.producerType === 'FindTargetAction' &&
    write.finderType === 'CharacterTeamFinder' &&
    write.validatorTypes.length === 1 &&
    write.validatorTypes[0] === 'MainCharacterValidator' &&
    write.postProcessorTypes.length === 0 &&
    write.priorityFilters.length === 0 &&
    write.shuffleTargets.length === 0 &&
    write.distanceValidators.length === 0
  );
}

interface SingletonAnalysisOptions {
  readonly atMostOneZeroSpaceKeys: ReadonlySet<string>;
  readonly isSingleEnemyWrite: (write: TargetGroupActionSource) => boolean;
}

/** 按施放时序推导每段开始前可保证非空的单目标组，按原数组下标返回。 */
export function singletonTargetsBeforeTimeline(
  timelines: readonly Pick<
    SkillTimelineActionSource<KnownNativeActionLeafSource>,
    'startFrame' | 'sequence'
  >[],
  initial: Iterable<string>,
  options: SingletonAnalysisOptions,
): readonly ReadonlySet<string>[] {
  const before: ReadonlySet<string>[] = [];
  let state = new Set(initial);
  const ordered = timelines
    .map(({ startFrame, sequence }, index) => ({ startFrame, sequence, index }))
    .sort((a, b) => a.startFrame - b.startFrame || a.index - b.index);
  for (const { sequence, index } of ordered) {
    before[index] = state;
    if (!sequence.onlyExecuteWhenSourceIsGuard) {
      state = propagateGuaranteedSingletonZeroSpaceFacts(sequence, state, options);
    }
  }
  return before;
}

function picksOnlyMember(write: TargetGroupActionSource, state: ReadonlySet<string>): boolean {
  const input = write.inputTargets[0];
  return (
    write.producerType === 'PickTargetAction' &&
    write.inputTargets.length === 1 &&
    input?.targetSource === 'Context' &&
    state.has(input.targetGroupKey) &&
    hasNoTargetSelection(input) &&
    write.pickIndexBlackboardKey === null &&
    write.pickIndexValue === 0
  );
}

function intersectFacts(states: readonly ReadonlySet<string>[]): Set<string> {
  const [first, ...rest] = states;
  if (first === undefined) return new Set();
  return new Set([...first].filter(key => rest.every(state => state.has(key))));
}

/** 条件为真时，证明“至多一个成员”的 Context 此刻恰有一个成员。 */
function guaranteedSingletonKey(
  sequence: NativeSequenceSource<KnownNativeActionLeafSource>,
  options: SingletonAnalysisOptions,
): string | null {
  const nodes = sequence.actions.filter(node => node.metadata.enabled);
  const node = nodes[0];
  if (nodes.length !== 1 || node?.body.kind !== 'leaf' || node.body.value.family !== 'condition') {
    return null;
  }
  const condition = node.body.value.action;
  if (
    condition.kind !== 'entityCount' ||
    condition.targetSource !== 'Context' ||
    !options.atMostOneZeroSpaceKeys.has(condition.targetGroupKey) ||
    condition.containsHittableTarget ||
    condition.excludeDeadEntity ||
    condition.storeKey !== '' ||
    compareKnownNumbers(1, condition.comparison, condition.minimumCount) !== true ||
    compareKnownNumbers(0, condition.comparison, condition.minimumCount) !== false
  ) {
    return null;
  }
  return condition.targetGroupKey;
}

/**
 * 顺着原生控制流传播“当前必有一个零空间目标”的事实。分支从入口事实分别执行，
 * 汇合时只保留两侧共同成立的键；可能零次执行的容器也与入口取交集。
 */
function propagateGuaranteedSingletonZeroSpaceFacts(
  sequence: NativeSequenceSource<KnownNativeActionLeafSource>,
  initial: ReadonlySet<string>,
  options: SingletonAnalysisOptions,
): Set<string> {
  let state = new Set(initial);
  for (const node of sequence.actions.filter(node => node.metadata.enabled)) {
    const body = node.body;
    if (body.kind === 'leaf') {
      if (body.value.family !== 'targetGroup') continue;
      const write = body.value.action;
      if (isStaticZeroSpacePointWrite(write)) {
        // FindTargetAction 无法解析中心/宿主时保留旧组；成功则恰写入一个位置。
        // “最多一个位置”不能证明首次调用一定成功，也不能借用单敌人数量假设。
        const ownerExists =
          write.selectorOwner === 'ActionOwner' || write.selectorOwner === 'ActionSource';
        const centerExists =
          write.center === 'ActionOwner' ||
          write.center === 'ActionSource' ||
          (write.center === 'ContextTarget' && state.has(write.centerContextKey));
        if (
          state.has(write.targetGroupKey) ||
          (write.producerType === 'FindTargetAction' && ownerExists && centerExists)
        )
          state.add(write.targetGroupKey);
        continue;
      }
      if (
        options.isSingleEnemyWrite(write) ||
        isStaticControlledOperatorWrite(write) ||
        picksOnlyMember(write, state)
      ) {
        state.add(write.targetGroupKey);
      } else {
        state.delete(write.targetGroupKey);
      }
      continue;
    }
    if (body.kind === 'ifElse') {
      const conditionState = propagateGuaranteedSingletonZeroSpaceFacts(
        body.condition,
        state,
        options,
      );
      const trueEntry = new Set(conditionState);
      const guardedKey = guaranteedSingletonKey(body.condition, options);
      if (guardedKey !== null) trueEntry.add(guardedKey);
      const whenTrue = propagateGuaranteedSingletonZeroSpaceFacts(
        body.whenTrue,
        trueEntry,
        options,
      );
      const whenFalse = propagateGuaranteedSingletonZeroSpaceFacts(
        body.whenFalse,
        conditionState,
        options,
      );
      state = intersectFacts([whenTrue, whenFalse]);
      continue;
    }
    if (body.kind === 'physicsCast') {
      state = intersectFacts([
        propagateGuaranteedSingletonZeroSpaceFacts(body.whenHit, state, options),
        propagateGuaranteedSingletonZeroSpaceFacts(body.whenMiss, state, options),
      ]);
      continue;
    }
    const maybeExecuted: NativeSequenceSource<KnownNativeActionLeafSource>[] = [];
    if (body.kind === 'once' || body.kind === 'forEach') maybeExecuted.push(body.action);
    else if (body.kind === 'channeling') maybeExecuted.push(body.actionOnTick);
    else if (body.kind === 'tickInterval' || body.kind === 'tickIntervalV2')
      maybeExecuted.push(body.actionOnTick);
    else if (body.kind === 'togglable') maybeExecuted.push(body.condition, body.action);
    else if (body.kind === 'switch')
      maybeExecuted.push(...body.options.map(option => option.action));
    // callback 与 timelineJump 不会在当前顺序位置同步建立供后续兄弟读取的事实。
    if (maybeExecuted.length > 0) {
      state = intersectFacts([
        state,
        ...maybeExecuted.map(child =>
          propagateGuaranteedSingletonZeroSpaceFacts(child, state, options),
        ),
      ]);
    }
  }
  return state;
}

/** 技能与 Buff 共用空间点身份分析；点的数量仍在运行时求值。 */
export function collectRandomPointTargetGroupKeys(
  writesByKey: ReadonlyMap<string, readonly TargetGroupActionSource[]>,
): Set<string> {
  const result = new Set<string>();
  for (const [key, writes] of writesByKey) {
    const randomWrites = writes.filter(write => write.finderType === 'RandomPointFinder');
    if (randomWrites.length === 0) continue;
    if (
      randomWrites.length !== writes.length ||
      randomWrites.some(write => write.finderRandomPoint === undefined)
    )
      // 混合写入不满足纯随机点证明；各写入仍由原动作投影处理。
      continue;
    result.add(key);
  }
  return result;
}
