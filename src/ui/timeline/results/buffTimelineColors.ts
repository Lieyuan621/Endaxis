import type { BuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import type { AttachmentConversion } from '../../../core/projection/enemyEffectViz';
import { projectAttachmentConversionLinks } from '../../../core/projection/attachmentContinuations';
import {
  resolveDurationBarColor,
  type DurationBarColorPrefs,
  type DurationColorSurface,
} from './durationBarColor';

/** 转换关系基于全轴建立，颜色只为实际显示的段计算。 */
export function createBuffColorResolver<T extends BuffTimelineSegment>(
  segments: readonly T[],
  conversions: readonly AttachmentConversion[],
  preferences: DurationBarColorPrefs,
  surface: DurationColorSurface,
) {
  const links = projectAttachmentConversionLinks(segments, conversions);
  return (segment: T) => {
    const color = resolveDurationBarColor(preferences, surface, segment);
    const next = links.get(segment);
    return { color, endColor: next ? resolveDurationBarColor(preferences, surface, next) : color };
  };
}
