/**
 * 按结算、恢复和上限变化投影失衡曲线与状态区间。
 */
import { requireNumber } from './receiptFields';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { projectPoiseChangePoints, type PoiseChangePoint } from './poiseChangePoints';
import type { ResourceCurvePoint } from './resourceCurves';

/** 单场战斗中敌人的失衡曲线。 */
export interface PoiseCurve {
  readonly resource: 'poise';
  readonly maximumPoints?: readonly ResourceCurvePoint[];
  readonly maxValue: number;
  readonly points: readonly ResourceCurvePoint[];
}

export interface PoiseSegment {
  readonly startFrame: number;
  readonly endFrame: number;
}

/** 曲线初始失衡；调用方必须传和这次模拟完全一致的敌人数值。 */
export interface PoiseCurveInitial {
  readonly poise: number;
  readonly maxPoise: number;
}

type PoiseChange =
  | PoiseChangePoint
  | (Pick<CombatReceiptEntry, 'frame' | 'time' | 'sequence'> &
      ({ poise: number } | { previousPoise: number; currentPoise: number; maxPoise: number }));

/** 曲线与失衡节点共用回执顺序。同帧修改上限时，后面的判定才能使用新值。 */
export function readPoiseChanges(
  entries: readonly CombatReceiptEntry[],
  targetId: string,
): readonly PoiseChange[] {
  const receipts = entries.filter(entry => entry.targetId === targetId);
  const changes: PoiseChange[] = [...projectPoiseChangePoints(receipts)];
  for (const entry of receipts) {
    const { event, frame, time, sequence } = entry;
    if (event === 'PoiseRecovered') {
      changes.push({ frame, time, sequence, poise: requireNumber(entry, 'poise') });
    } else if (event === 'MaxPoiseChanged') {
      changes.push({
        frame,
        time,
        sequence,
        previousPoise: requireNumber(entry, 'previousPoise'),
        currentPoise: requireNumber(entry, 'currentPoise'),
        maxPoise: requireNumber(entry, 'maxPoise'),
      });
    }
  }
  return changes.sort((a, b) => a.sequence - b.sequence);
}

export function poiseMaximumAt(curve: PoiseCurve, frame: number, sequence = Infinity): number {
  return (
    curve.maximumPoints?.findLast(
      point => point.frame < frame || (point.frame === frame && (point.sequence ?? -1) <= sequence),
    )?.value ??
    curve.maximumPoints?.[0]?.value ??
    curve.maxValue
  );
}

/** 被取消或免疫拦截的结算仍保留其事实点，回执前后的失衡必须连续。 */
export function projectPoiseCurve(
  initial: PoiseCurveInitial,
  changes: readonly PoiseChange[],
  initialFrame = 0,
): PoiseCurve {
  const start = { frame: initialFrame, time: initialFrame / 30, sequence: null };
  let current = initial.poise;
  let maximum = initial.maxPoise;
  let maxValue = maximum;
  const points: ResourceCurvePoint[] = [{ ...start, value: current }];
  const maximumPoints: ResourceCurvePoint[] = [{ ...start, value: maximum }];
  for (const change of changes) {
    const { frame, time, sequence } = change;
    if ('poise' in change) {
      if (change.poise !== maximum)
        throw new Error(
          `poise recovery at receipt ${sequence} restored to ${change.poise}, expected ${maximum}`,
        );
      current = change.poise;
    } else {
      if (change.previousPoise !== current)
        throw new Error(
          `poise curve is discontinuous at receipt ${sequence}: expected previousPoise ${current}, received ${change.previousPoise}`,
        );
      if ('maxPoise' in change) {
        maximum = change.maxPoise;
        maxValue = Math.max(maxValue, maximum);
        maximumPoints.push({ frame, time, sequence, value: maximum });
      } else if (change.currentPoise !== current + change.actualDelta) {
        throw new Error(
          `poise curve is discontinuous at receipt ${sequence}: expected ${current + change.actualDelta}, received ${change.currentPoise}`,
        );
      }
      current = change.currentPoise;
    }
    points.push({ frame, time, sequence, value: current });
  }
  return {
    resource: 'poise',
    maxValue,
    ...(maximumPoints.length > 1 ? { maximumPoints } : {}),
    points,
  };
}

/** 节点阈值以已损失失衡值的比例计。一次结算即使跨过多个节点也只画一条。 */
export function projectPoiseKnotSegments(
  changes: readonly PoiseChange[],
  maxPoise: number,
  knotThresholds: readonly number[],
  durationFrames: number,
  endFrame: number,
): readonly PoiseSegment[] {
  if (maxPoise <= 0 || durationFrames <= 0 || knotThresholds.length === 0) return [];
  let maximum = maxPoise;
  const segments: PoiseSegment[] = [];
  for (const change of changes) {
    if ('maxPoise' in change) maximum = change.maxPoise;
    if (
      !('actualDelta' in change) ||
      change.frame > endFrame ||
      change.actualDelta >= 0 ||
      change.brokePoise
    )
      continue;
    if (
      knotThresholds.some(threshold => {
        const remaining = maximum * (1 - threshold);
        return change.previousPoise > remaining && change.currentPoise <= remaining;
      })
    )
      segments.push({
        startFrame: change.frame,
        endFrame: Math.min(endFrame, change.frame + durationFrames),
      });
  }
  return segments;
}

/**
 * 旧版的失衡条纹从破韧持续到失衡标签结束。新版不从曲线形状反推状态，
 * 只消费运行时已经记录的 `brokePoise` / `hasPoiseBrokenTag` 事实。
 */
export function projectPoiseBrokenSegments(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  targetId: string,
): readonly PoiseSegment[] {
  if (!Number.isInteger(endFrame) || endFrame < 0) {
    throw new RangeError('poise broken segment endFrame must be a non-negative integer');
  }
  const segments: PoiseSegment[] = [];
  let startFrame: number | null = null;

  for (const entry of entries) {
    if (entry.targetId !== targetId) continue;
    if (entry.frame > endFrame) break;
    if (entry.event === 'PoiseApplied') {
      if (
        startFrame === null &&
        entry.data?.brokePoise === true &&
        entry.data?.hasPoiseBrokenTag === true
      ) {
        startFrame = entry.frame;
      }
      continue;
    }
    const endsBrokenTag =
      (entry.event === 'PoiseRecovered' || entry.event === 'PoiseBrokenTagEnded') &&
      entry.data?.hasPoiseBrokenTag === false;
    if (!endsBrokenTag || startFrame === null) continue;
    segments.push({ startFrame, endFrame: entry.frame });
    startFrame = null;
  }

  if (startFrame !== null) segments.push({ startFrame, endFrame });
  return segments;
}
