import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { SkillDefinition } from '../../../core/game-data/operatorDefinition';

export interface HideUiPlacementInterval {
  readonly startFrame: number;
  /** 第一帧可以再次提交输入的位置。输入阶段先于 HideUI 的结束更新。 */
  readonly endFrame: number;
}

export function filterHideUiPlacementReceipts(
  entries: readonly CombatReceiptEntry[],
  compatibleCastIds: ReadonlySet<string>,
): readonly CombatReceiptEntry[] {
  return entries.filter(
    entry =>
      entry.event === 'UltimatePresentationChanged' &&
      (typeof entry.data?.sourceCastId !== 'string' ||
        compatibleCastIds.has(entry.data.sourceCastId)),
  );
}

export function projectHideUiPlacementIntervals(
  entries: readonly CombatReceiptEntry[],
  excludedCastIds: ReadonlySet<string> = new Set(),
): readonly HideUiPlacementInterval[] {
  let startFrame: number | undefined;
  const result: HideUiPlacementInterval[] = [];
  for (const entry of entries) {
    if (entry.event !== 'UltimatePresentationChanged') continue;
    const source = entry.data?.sourceCastId;
    if (typeof source === 'string' && excludedCastIds.has(source)) continue;
    if (entry.data?.active === true) startFrame ??= entry.frame;
    else if (entry.data?.active === false && startFrame !== undefined) {
      result.push({ startFrame, endFrame: entry.frame + 1 });
      startFrame = undefined;
    }
  }
  // 尚未观测到结束时禁止吸附穿过，不把模拟终止线误当作隐藏结束。
  if (startFrame !== undefined) result.push({ startFrame, endFrame: Infinity });
  return result;
}

/** 只采信未被另一段演出打断的完整区间。局部跳帧等机制可能让实际演出短于定义。 */
export function hideUiDurations(entries: readonly CombatReceiptEntry[]) {
  const durations = new Map<string, number>();
  let start: CombatReceiptEntry | undefined;
  for (const entry of entries) {
    if (entry.data?.active === true) {
      start = entry;
    } else if (entry.data?.active === false) {
      const id = entry.data.sourceCastId;
      if (start && typeof id === 'string' && start.data?.sourceCastId === id)
        durations.set(id, entry.frame + 1 - start.frame);
      start = undefined;
    }
  }
  return durations;
}

/** 新放置的技能还没有回执，只取起手时直接开启的演出，不用整个技能块的长度。 */
export function initialHideUiFrames(skill: SkillDefinition): number | undefined {
  for (const { startFrame, endFrame, sequence } of skill.scheduledSequences) {
    const key = sequence.$sequence;
    if (startFrame !== 0 || endFrame === undefined || key === null) continue;
    const action = skill.actionGraph.main.nodes[key]?.action;
    if (action?.kind === 'hideUi' && !action.parameters.onlyBlockInput) return endFrame + 1;
  }
}

/** 普通输入只检查起点；演出还要给下一个固定演出留出完整区间。 */
export function placementInput(startFrame: number, duration?: number) {
  return duration === undefined ? startFrame : { startFrame, endFrame: startFrame + duration };
}

export function snapSkillPlacementDelta(
  inputs: readonly (number | HideUiPlacementInterval)[],
  requestedDelta: number,
  intervals: readonly HideUiPlacementInterval[],
  maximumDelta = Infinity,
  minimumDelta = -Infinity,
): number | null {
  let delta = requestedDelta;
  // 起点仍在左侧时先贴住前沿。起点跨过去后，沿用向右跳过演出的吸附规则。
  for (const input of inputs) {
    if (typeof input === 'number') continue;
    for (const interval of intervals) {
      if (input.startFrame + requestedDelta < interval.startFrame)
        delta = Math.min(delta, interval.startFrame - input.endFrame);
    }
  }
  if (delta < minimumDelta) delta = requestedDelta;
  // 左边没有足够空间或组内其他技能落入演出时，整体向右找到首个可放置的位置。
  for (;;) {
    let next = delta;
    for (const input of inputs) {
      const start = typeof input === 'number' ? input : input.startFrame;
      const end = typeof input === 'number' ? input + 1 : input.endFrame;
      for (const interval of intervals)
        if (end + delta > interval.startFrame && start + delta < interval.endFrame)
          next = Math.max(next, interval.endFrame - start);
    }
    if (!Number.isFinite(next) || next > maximumDelta) return null;
    if (next === delta) return delta;
    delta = next;
  }
}
