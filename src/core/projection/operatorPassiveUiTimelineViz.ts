import { reserveTimelineLane } from './timelineLanes';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import {
  projectOperatorPassiveUi,
  type OperatorPassiveUiDisplay,
  type OperatorPassiveUiSource,
} from './operatorPassiveUi';

export type OperatorPassiveUiTimelineSegment = OperatorPassiveUiDisplay & {
  readonly operatorId: string;
  readonly startFrame: number;
  readonly endFrame: number;
};
export type PositionedOperatorPassiveUiTimelineSegment = OperatorPassiveUiTimelineSegment & {
  readonly lane: number;
};

/** 同帧替换只保留最后一个有效状态，不创建零长度的段。 */
export function projectOperatorPassiveUiTimelineViz(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  sources: readonly OperatorPassiveUiSource[],
): readonly OperatorPassiveUiTimelineSegment[] {
  if (!Number.isInteger(endFrame) || endFrame < 0)
    throw new RangeError('endFrame must be a non-negative integer');
  const segments: OperatorPassiveUiTimelineSegment[] = [];
  for (const source of sources) {
    let startFrame = 0;
    let visible: OperatorPassiveUiDisplay | null = null;
    const change = (frame: number, state: OperatorPassiveUiDisplay | null) => {
      if (visible && frame > startFrame)
        segments.push({ ...visible, operatorId: source.operatorId, startFrame, endFrame: frame });
      startFrame = frame;
      visible = state;
    };
    projectOperatorPassiveUi(entries, endFrame, source, change);
    change(endFrame, null);
  }
  return segments;
}

/** 与 Buff 轨道相同的最早可复用 lane 排布；laneOffset 用于接在已有上方 Buff 后。 */
export function layoutOperatorPassiveUiTimelineSegments(
  segments: readonly OperatorPassiveUiTimelineSegment[],
  laneOffset = 0,
): readonly PositionedOperatorPassiveUiTimelineSegment[] {
  const laneEnds: number[] = [];
  return segments.map(segment => {
    const lane = reserveTimelineLane(laneEnds, segment.startFrame, segment.endFrame);
    return { ...segment, lane: lane + laneOffset };
  });
}
