/**
 * 时间轴程序及调度算法。程序只包含固定区间，进度由调用方传入，动作通过本次执行端口调用。
 * 同帧顺序、同步 End 和 JumpTo 的区别沿用原调度器，不改变游戏规则。
 */
import type { TimelineActionState } from '../state/actionState';

/** 已排序的动作区间；sourceIndex 对应原始配置中的步骤绑定。 */
export interface TimelineActionInterval {
  readonly startFrame: number;
  readonly endFrame?: number;
  readonly sourceIndex: number;
}

/** 用开始帧定位到期动作，按配置顺序调用。两个索引都只在绑定时建立。 */
export interface TimelineActionProgram {
  readonly schedule: readonly TimelineActionInterval[];
  readonly sourceOrder: readonly number[];
}

/** 当前调用期间可用的动作端口；index 是排序后的程序下标。 */
export interface TimelineActionExecutionHost {
  readonly program: TimelineActionProgram;
  starting: number | null;
  startingJumpDestination: number | null;
  reset(index: number): void;
  execute(index: number): void;
  tick(index: number, deltaTime: number): void;
  end(index: number): void;
  started(index: number, frame: number): void;
  ended(index: number, frame: number): void;
}

export function compileTimelineActionIntervals(
  actions: readonly { readonly startFrame: number; readonly endFrame?: number }[],
): TimelineActionProgram {
  actions.forEach((action, index) => {
    if (!Number.isInteger(action.startFrame)) {
      throw new TypeError(`timeline action ${index} must use an integer frame`);
    }
    if (
      action.endFrame !== undefined &&
      (!Number.isInteger(action.endFrame) || action.endFrame < action.startFrame)
    ) {
      throw new TypeError(`timeline action ${index} must use endFrame >= startFrame`);
    }
  });
  // 起点排序仅供到期游标检索；执行时按 sourceIndex 恢复原生配置顺序。
  const schedule = actions
    .map((action, sourceIndex) => ({
      startFrame: action.startFrame,
      endFrame: action.endFrame,
      sourceIndex,
    }))
    .sort((a, b) => a.startFrame - b.startFrame || a.sourceIndex - b.sourceIndex);
  const sourceOrder: number[] = [];
  schedule.forEach((interval, index) => {
    sourceOrder[interval.sourceIndex] = index;
  });
  return { schedule, sourceOrder };
}

export function resetTimelineActions(
  state: TimelineActionState,
  host: TimelineActionExecutionHost,
): void {
  const { schedule } = host.program;
  state.ended = false;
  state.nextPendingIndex = 0;
  state.active.length = 0;
  host.starting = null;
  host.startingJumpDestination = null;
  for (let index = 0; index < schedule.length; index += 1) host.reset(index);
}

export function tickTimelineActions(
  state: TimelineActionState,
  currentFrame: number,
  deltaTime: number,
  host: TimelineActionExecutionHost,
): void {
  const { schedule, sourceOrder } = host.program;
  if (state.ended) return;
  const pendingStart = state.nextPendingIndex;
  const active = state.active;
  if (active.length === 0 && (schedule[pendingStart]?.startFrame ?? Infinity) > currentFrame)
    return;

  // 按原生配置顺序穿插活动项和新项，回调中的跳转可能随时改变活动项和游标。
  let dueEnd = pendingStart;
  while (dueEnd < schedule.length && schedule[dueEnd]!.startFrame <= currentFrame) dueEnd++;
  for (const index of sourceOrder) {
    if (state.ended) break;
    if (index >= dueEnd) continue;
    const interval = schedule[index]!;
    if (index < pendingStart) {
      if (!active.includes(index)) continue;
      host.tick(index, deltaTime);
      if ((interval.endFrame ?? interval.startFrame) > currentFrame) continue;
      const position = active.indexOf(index);
      if (position < 0) continue;
      active.splice(position, 1);
      endInterval(index, currentFrame, host);
      continue;
    }
    if (index < state.nextPendingIndex) continue;
    // 同一帧中，配置顺序不晚于当前项的到期节点都已经处理完毕。
    while (
      state.nextPendingIndex < dueEnd &&
      schedule[state.nextPendingIndex]!.sourceIndex <= interval.sourceIndex
    )
      state.nextPendingIndex++;

    host.starting = index;
    host.started(index, currentFrame);
    if (!state.ended) host.execute(index);
    const endFrame = host.startingJumpDestination;
    host.starting = null;
    host.startingJumpDestination = null;
    if (endFrame !== null) {
      // CastEnd 已同步结束了当前动作，JumpTo 和 Finish 则要等 Execute 返回。
      if (!state.ended) host.end(index);
      host.ended(index, endFrame);
    } else {
      // 瞬时动作也要保留到下次访问才 Tick / End。
      active.push(index);
    }
  }
}
/**
 * 原生 JumpTo：跳过起始帧严格早于目标的待执行项，正常结束到期活动项。
 * 跨越目标的活动项继续存活，目标帧上的待执行项留给下次 Tick。反向跳转没有证据支持。
 */
export function jumpToTimelineActions(
  state: TimelineActionState,
  destinationFrame: number,
  currentFrame: number,
  host: TimelineActionExecutionHost,
): void {
  const { schedule } = host.program;
  if (!Number.isInteger(destinationFrame)) {
    throw new TypeError('timeline jump destination must use an integer frame');
  }
  if (destinationFrame < currentFrame) {
    throw new RangeError('backward timeline jumps are not supported');
  }

  const startingEndFrame = host.starting === null ? undefined : schedule[host.starting]!.endFrame;
  if (
    host.starting !== null &&
    (startingEndFrame === undefined || startingEndFrame <= destinationFrame)
  ) {
    // 当前序列仍位于 execute 调用栈中；返回后再 End，避免重入其步骤生命周期。
    host.startingJumpDestination = destinationFrame;
  }

  for (let index = state.active.length - 1; index >= 0; index -= 1) {
    // End 可能同步结束其他区间，甚至关闭整个宿主。
    const indexedAction = state.active[index];
    if (indexedAction === undefined) continue;
    if (
      (schedule[indexedAction]!.endFrame ?? schedule[indexedAction]!.startFrame) > destinationFrame
    )
      continue;
    state.active.splice(index, 1);
    endInterval(indexedAction, destinationFrame, host);
  }

  while (
    state.nextPendingIndex < schedule.length &&
    schedule[state.nextPendingIndex]!.startFrame < destinationFrame
  ) {
    state.nextPendingIndex += 1;
  }
}

/** 原生 InterruptCurSkillAction：结束活动项并丢弃全部尚未开始项。 */
export function finishTimelineActions(
  state: TimelineActionState,
  currentFrame: number,
  host: TimelineActionExecutionHost,
): void {
  const { schedule } = host.program;
  if (host.starting !== null) {
    host.startingJumpDestination = currentFrame;
  }
  state.nextPendingIndex = schedule.length;
  while (state.active.length > 0) endInterval(state.active.pop()!, currentFrame, host);
}

export function endTimelineActions(
  state: TimelineActionState,
  currentFrame: number,
  host: TimelineActionExecutionHost,
): void {
  const { schedule } = host.program;
  if (state.ended) return;
  // 原生 CastEnd 清理后关闭 isCasting；下一条 timeline 每次检查该状态。
  // 先封闭调度入口，避免 End 的同步回调重入，Reset 才允许再次启动。
  state.ended = true;
  state.nextPendingIndex = schedule.length;
  if (host.starting !== null) {
    host.startingJumpDestination = currentFrame;
    // CastEnd 与 JumpTo 不同：原生同步 End 所有序列，包括当前进入中的序列。
    host.end(host.starting);
  }
  for (const indexedAction of state.active.splice(0)) {
    endInterval(indexedAction, currentFrame, host);
  }
}

function endInterval(index: number, frame: number, host: TimelineActionExecutionHost): void {
  host.end(index);
  host.ended(index, frame);
}
