import { snapTimelineFrame } from './timelineSnap';

export type TimelineCastAlignmentMode = 'snapBefore' | 'snapAfter' | 'alignStart' | 'alignEnd';

type GroupMembers = readonly string[];
interface CastSpan {
  readonly ids: readonly string[];
  readonly anchorId: string;
  readonly startFrame: number;
  readonly durationFrames: number;
  readonly locked: boolean;
}

/** 组标记绘制和吸附到前后边缘使用同一范围。任一成员被锁定时，整组不得移动。 */
export function projectTimelineCastSpans(
  blocks: ReadonlyMap<string, { startFrame: number; endFrame: number; locked: boolean }>,
  groups: readonly (readonly GroupMembers[])[],
) {
  const byCast = new Map<string, CastSpan>();
  const byTrack = groups.map(row =>
    row.map(ids => {
      const anchorId = ids[0]!;
      const startFrame = blocks.get(anchorId)!.startFrame;
      let end = startFrame;
      let locked = false;
      for (const id of ids) {
        const block = blocks.get(id)!;
        end = Math.max(end, block.endFrame);
        locked ||= block.locked;
      }
      const group = { ids, anchorId, startFrame, durationFrames: end - startFrame, locked };
      for (const id of ids) byCast.set(id, group);
      return group;
    }),
  );
  function span(id: string) {
    const group = byCast.get(id);
    if (group) return group;
    const block = blocks.get(id);
    if (!block) return;
    return {
      anchorId: id,
      startFrame: block.startFrame,
      durationFrames: block.endFrame - block.startFrame,
      locked: block.locked,
    };
  }
  return { byTrack, byCast, span };
}

/**
 * 以玩家看到的实际时间边缘计算技能块的新落点。项目中的 placement 本来就是实际帧，
 * 因此时间膨胀只影响传入的块宽，不参与反向换算。
 */
export function resolveTimelineCastAlignmentFrame(input: {
  readonly mode: TimelineCastAlignmentMode;
  readonly targetStartFrame: number;
  readonly targetDurationFrames: number;
  readonly sourceDurationFrames: number;
  readonly snapFrames: number;
  readonly minimumFrame?: number;
  readonly maximumFrame: number;
}): number {
  const targetEndFrame = input.targetStartFrame + input.targetDurationFrames;
  const rawFrame =
    input.mode === 'snapBefore'
      ? input.targetStartFrame - input.sourceDurationFrames
      : input.mode === 'snapAfter'
        ? targetEndFrame
        : input.mode === 'alignStart'
          ? input.targetStartFrame
          : targetEndFrame - input.sourceDurationFrames;
  return snapTimelineFrame(rawFrame, input.snapFrames, input.maximumFrame, input.minimumFrame ?? 0);
}
