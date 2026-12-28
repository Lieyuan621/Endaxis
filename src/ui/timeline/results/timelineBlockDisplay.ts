import type { OperationType } from '../../../core/game-data/operatorDefinition';
import type { Appearance } from '../../appearance/appearance';
import { lightTrackColors } from '../../gameColors';
import type { TimelineSkillBlockLayout } from '../timelineEditorViewModel';
import type { TimelineViewport } from '../useTimelineViewport';
import {
  projectTimelineHitMarkerLeftPx,
  type TimelineHitMarkerView,
} from './timelineHitProjection';

export interface TimelineBlockDisplay {
  label: string;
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

export function hitInBlockRange(hit: TimelineHitMarkerView, start: number, end: number) {
  const offset = projectTimelineHitMarkerLeftPx(hit.leftPx);
  return offset >= start && offset <= end;
}

/** 命中点、冷却条和强化条可以越过块边缘，命中点之间的空白不占显示范围。 */
export function skillBlockInView(
  range: NonNullable<TimelineViewport['tracks']>,
  layout: Pick<TimelineSkillBlockLayout, 'left' | 'width'>,
  hits: readonly TimelineHitMarkerView[],
  bars: readonly TimelineDurationBar[] | undefined,
  pxPerFrame: number,
): boolean {
  const start = range.left - layout.left;
  const end = range.right - layout.left;
  if (start <= layout.width && end >= 0) return true;
  if (end >= 0 && hits.some(hit => hitInBlockRange(hit, start, end))) return true;
  for (const bar of bars ?? noDurationBars) {
    const { left, width } = durationBarLayout(bar, pxPerFrame);
    if (left <= end && left + width >= start) return true;
  }
  return false;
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
