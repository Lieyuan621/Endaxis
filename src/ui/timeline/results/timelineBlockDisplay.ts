import type { OperationType } from '../../../core/game-data/operatorDefinition';
import type { Appearance } from '../../appearance/appearance';
import { lightTrackColors } from '../../gameColors';
import type { TimelineSkillBlockLayout } from '../timelineEditorViewModel';
import type { TimelineSkillSegmentDisplay } from '../timelineSkillLabels';
import type { TimelineViewport } from '../useTimelineViewport';
import {
  projectTimelineHitMarkerLeftPx,
  type TimelineHitMarkerView,
} from './timelineHitProjection';

export interface TimelineBlockDisplay {
  label: string;
  segment?: TimelineSkillSegmentDisplay;
  warningText: string;
  showDecorations: boolean;
  durationBars?: readonly TimelineDurationBar[];
}

export interface TimelineDurationBar {
  kind: 'cooldown' | 'enhancement';
  row: number;
  offsetFrames: number;
  durationFrames: number;
  completed: boolean;
}

export interface SkillDurationSegment {
  readonly castId: string;
  readonly startFrame: number;
  readonly endFrame: number;
  readonly completed: boolean;
}

export function durationBarLayout(bar: TimelineDurationBar, pxPerFrame: number) {
  return {
    left: bar.offsetFrames * pxPerFrame,
    width: Math.max(1, bar.durationFrames * pxPerFrame),
  };
}

/** 连携窗口和手动冷却的时长从左端向右显示，短条的文字可能超出结束帧。 */
export function visibleComboBands<T extends { startFrame: number; endFrame: number }>(
  range: TimelineViewport['tracks'],
  bands: readonly T[],
  x: (frame: number) => number,
): readonly T[] {
  if (!range) return bands;
  const labelWidth = 64;
  return bands.filter(band => {
    const left = x(band.startFrame);
    return (
      left <= range.right && (left + labelWidth >= range.left || x(band.endFrame) >= range.left)
    );
  });
}

/** 块、命中、持续条都在视口外时省略整块。选中和拖动中的块仍需挂载。 */
export function visibleSkillBlockHits<T extends TimelineHitMarkerView>(
  range: TimelineViewport['tracks'],
  layout: Pick<TimelineSkillBlockLayout, 'left' | 'width'>,
  hits: readonly T[],
  bars: readonly TimelineDurationBar[] | undefined,
  pxPerFrame: number,
  keepMounted = false,
): readonly T[] | undefined {
  if (!range) return hits;
  const start = range.left - layout.left;
  const end = range.right - layout.left;
  const visible = hits.filter(hit => {
    const offset = projectTimelineHitMarkerLeftPx(hit.leftPx);
    return offset >= start && offset <= end;
  });
  if (keepMounted || visible.length || (start <= layout.width && end >= 0)) return visible;
  for (const bar of bars ?? noDurationBars) {
    const { left, width } = durationBarLayout(bar, pxPerFrame);
    if (left <= end && left + width >= start) return visible;
  }
}

const noDurationBars = [] as const;

export function projectDurationBars(
  ultimate: boolean,
  cooldowns: readonly SkillDurationSegment[] | undefined,
  start: number,
  enhancements?: readonly SkillDurationSegment[],
  enhancementStart = start,
): readonly TimelineDurationBar[] {
  if (!cooldowns && !enhancements) return noDurationBars;
  const bars: TimelineDurationBar[] = [];
  // 冷却清零后重新计时仍占同一行。强化效果可同时存在，逐条向下排。
  for (const segment of cooldowns ?? []) {
    bars.push({
      kind: 'cooldown',
      row: ultimate ? 1 : 0,
      offsetFrames: segment.startFrame - start,
      durationFrames: segment.endFrame - segment.startFrame,
      completed: segment.completed,
    });
  }
  let row = ultimate ? 2 : bars.length ? 1 : 0;
  for (const segment of enhancements ?? []) {
    bars.push({
      kind: 'enhancement',
      row: row++,
      offsetFrames: segment.startFrame - enhancementStart,
      durationFrames: segment.endFrame - segment.startFrame,
      completed: segment.completed,
    });
  }
  return bars;
}

// 模拟回执会重新投影整条轴。只把内容有变化的标记和持续条交给技能块刷新。
export function stableBlockItems<T extends object>(items: readonly T[], previous?: readonly T[]) {
  if (items === previous || items.length !== previous?.length) return items;
  for (const [i, item] of items.entries()) {
    const old = previous[i]!;
    if (Object.keys(item).length !== Object.keys(old).length) return items;
    for (const key in item) {
      if (!Object.hasOwn(old, key) || item[key] !== old[key]) return items;
    }
  }
  return previous;
}

export function skillTypeColor(operation: string | null) {
  switch (operation) {
    case 'basicAttack':
      return '#aaaaaa';
    case 'battleSkill':
      return '#ffffff';
    case 'comboSkill':
      return '#fdd900';
    case 'finisher':
      return '#a61d24';
    case 'plungingAttack':
    case 'dodge':
      return '#69c0ff';
    case 'ultimate':
      return '#00e5ff';
    default:
      return '#8c8c8c';
  }
}

/** 冷却按操作类型着色，不跟随干员属性或技能块的自定义颜色。 */
export function skillCooldownColor(operation: OperationType | null, appearance: Appearance) {
  if (operation === 'comboSkill') return 'var(--ea-gold-ink, var(--ea-gold))';
  const color = operation === 'ultimate' ? skillTypeColor(operation) : '#ff6fae';
  return appearance === 'light' ? lightTrackColors(color).ink : color;
}
