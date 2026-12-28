import type { TimelineViewport } from '../useTimelineViewport';

type Range = TimelineViewport['enemy'];

/** 命中按钮宽 12px，左移 3px。独立图标从命中点向右延伸。 */
export function enemyDamageHitInView(range: Range, x: number, standaloneIconSize = 0) {
  return !range || (x - 3 <= range.right && x + Math.max(9, standaloneIconSize) >= range.left);
}

/** 同帧标记按槽位向右错开，右下角的层数角标还会伸出 3px。 */
export function enemyMarkerXInView(range: Range, frameX: number, slot: number, iconSize: number) {
  const x = frameX + slot * (iconSize + 2);
  if (range && (x > range.right || x + iconSize + 3 < range.left)) return undefined;
  return x;
}
