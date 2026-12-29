import { skillPlacementDisplayFrames } from '../../application/editor/skillGroupPlacement';
import type { TimelineCastTiming } from '../../core/projection/timelineDisplayTime';
import type { TimelineSkillCastViewModel } from './timelineEditorViewModel';

interface WindowTrack {
  readonly operatorInstanceId: string | null;
  readonly skillCasts: readonly Pick<
    TimelineSkillCastViewModel,
    'id' | 'startFrame' | 'durationFrames' | 'locked'
  >[];
}

export interface TimelineSkillWindow {
  readonly id: string;
  readonly operatorId: string | null;
  readonly locked: boolean;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly durationPending: boolean;
}

export interface TimelineSkillWindowRows {
  readonly tracks: readonly WindowTrack[];
  readonly timing: TimelineCastTiming;
  readonly rows: readonly ReadonlyMap<string, TimelineSkillWindow>[];
}

/** 拖动通常只改排版帧；发布新模拟时还要核对其他轨道的起手、时长和打断。 */
export function projectTimelineSkillWindowRows(
  tracks: readonly WindowTrack[],
  timing: TimelineCastTiming,
  previous?: TimelineSkillWindowRows,
): TimelineSkillWindowRows {
  const rows = tracks.map((track, index) => {
    if (previous?.tracks[index] === track) {
      const prior = previous.timing;
      const unchanged = (field: keyof TimelineCastTiming) =>
        prior[field] === timing[field] ||
        track.skillCasts.every(({ id }) => prior[field].get(id) === timing[field].get(id));
      if (
        unchanged('placements') &&
        unchanged('starts') &&
        unchanged('durations') &&
        unchanged('interruptions')
      )
        return previous.rows[index]!;
    }
    return projectSkillWindowRow(track, timing);
  });
  return { tracks, timing, rows };
}

/** 连线和技能组仍按施放 ID 跨轨道查找，复用各轨的结果对象。 */
export function mergeSkillRows<T>(rows: readonly ReadonlyMap<string, T>[]): ReadonlyMap<string, T> {
  const merged = new Map<string, T>();
  for (const row of rows) row.forEach((value, id) => merged.set(id, value));
  return merged;
}

/** 块体按当前排版位置绘制，打断时长从实际起手算。裁剪只影响显示和对齐，不改变模拟区间。 */
function projectSkillWindowRow(
  track: WindowTrack,
  timing: TimelineCastTiming,
): ReadonlyMap<string, TimelineSkillWindow> {
  const windows = new Map<string, TimelineSkillWindow>();
  const row = track.skillCasts.map(cast => {
    const { id, locked } = cast;
    const startFrame = timing.placements.get(id) ?? cast.startFrame;
    const actual = timing.starts.get(id);
    const duration = timing.durations.get(id);
    const interruption = timing.interruptions.get(id);
    const untilInterrupted =
      interruption === undefined ? undefined : interruption - (actual ?? cast.startFrame);
    const length =
      untilInterrupted === undefined
        ? (duration ?? skillPlacementDisplayFrames(cast.durationFrames))
        : Math.min(duration ?? Infinity, untilInterrupted);
    return {
      id,
      operatorId: track.operatorInstanceId,
      locked,
      startFrame,
      endFrame: startFrame + Math.max(0, length),
      durationPending:
        cast.durationFrames > 0 &&
        actual !== undefined &&
        duration === undefined &&
        interruption === undefined,
    };
  });
  // 相同起点按轨道中的先后次序叠放。禁用块也需要占用显示位置。
  row.sort((a, b) => a.startFrame - b.startFrame);
  for (const [i, item] of row.entries()) {
    item.endFrame = Math.min(item.endFrame, row[i + 1]?.startFrame ?? Infinity);
    windows.set(item.id, item);
  }
  return windows;
}
