<script setup lang="ts">
import type { TimelineAxis } from '../timelineGeometry';
import type { TimelineViewport } from '../useTimelineViewport';
import {
  attachmentBuffIds,
  createBuffSegmentKey,
  type BuffTimelinePresentation,
} from './useBuffPresentation';
import { ENEMY_STATUS_CONTENT_TOP } from './monitorSectionMinimums';
/** 已定位的 Buff 展示段；不决定面板的状态筛选和行分配。 */
import { computed } from 'vue';
import { useDurationBarColor } from './durationBarColorContext';
import type { AttachmentConversion } from '../../../core/projection/enemyEffectViz';
import { createBuffColorResolver } from './buffTimelineColors';
import { useI18n } from 'vue-i18n';
import type { PositionedDisplayBuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import { corrosionTooltipAtOffset, showBuffLayerBadge } from './buffDisplayName';
import type { BuffDetailTarget } from './buffDetail';
import TimelineStatusSegment from './TimelineStatusSegment.vue';
import { timelineLowerBuffTop, timelineUpperBuffTop } from './timelineTrackEffectLayout';

const props = defineProps<{
  presentation: BuffTimelinePresentation;
  rowSize?: number;
  attachmentConversions?: readonly AttachmentConversion[];
  segments: readonly PositionedDisplayBuffTimelineSegment[];
  viewport?: TimelineViewport;
  hiddenIcons?: ReadonlySet<PositionedDisplayBuffTimelineSegment>;
  axis: TimelineAxis;
  placement: 'upper' | 'lower' | 'overview' | 'monitor';
  actionTop?: number;
}>();
const { t, te } = useI18n({ useScope: 'global' });
const emit = defineEmits<{
  'open-detail': [target: BuffDetailTarget];
}>();

const iconSize = computed(() => props.rowSize ?? 18);
const durationBarColor = useDurationBarColor();
const colors = computed(() =>
  createBuffColorResolver(
    props.segments,
    props.attachmentConversions ?? [],
    durationBarColor.value,
    props.placement === 'monitor' || props.placement === 'overview' ? 'enemy' : 'track',
  ),
);
const ACTION_TOP_FALLBACK = 55;
const operatorAttachments = new Set([
  ...attachmentBuffIds,
  'buff_common_enemy_spell_fire_attached',
  'buff_common_enemy_spell_pulse_attached',
  'buff_common_enemy_spell_cryst_attached',
  'buff_common_enemy_spell_natural_attached',
]);

function top(segment: PositionedDisplayBuffTimelineSegment) {
  if (props.placement === 'upper') return timelineUpperBuffTop(segment.lane);
  if (props.placement === 'lower')
    return timelineLowerBuffTop(props.actionTop ?? ACTION_TOP_FALLBACK, segment.lane);
  return ENEMY_STATUS_CONTENT_TOP + segment.lane * (iconSize.value + 4);
}

const items = computed(() => {
  const monitor = props.placement === 'monitor';
  const range = monitor ? props.viewport?.enemy : props.viewport?.tracks;
  const x = monitor ? props.axis.monitorX : props.axis.x;
  const result = [];
  const segmentKey = createBuffSegmentKey();
  const size = iconSize.value;
  const resolveColors = colors.value;
  const { hiddenIcons, presentation: presenter } = props;
  for (const segment of props.segments) {
    // 按完整顺序编号，滚动时移出视口的同一实例前段也参与计数。
    const key = segmentKey(segment);
    const start = x(segment.startFrame);
    const right = x(segment.durationEndFrame ?? segment.endFrame);
    if (range && (Math.max(start + size, right) < range.left || start > range.right)) continue;
    const presentation = presenter.presentationFor(segment);
    const hideIcon = hiddenIcons?.has(segment) ?? false;
    const left = start + (hideIcon ? size : 0);
    result.push({
      segment,
      ...presentation,
      textAtOffset: corrosionTooltipAtOffset(segment, presentation.title, left, x, {
        t,
        te,
      }),
      ...resolveColors(segment),
      key,
      left,
      hideIcon,
      top: top(segment),
      attachment: (monitor ? attachmentBuffIds : operatorAttachments).has(segment.buffId),
      width: Math.max(0, right - start - size - (monitor ? 2 : 4)),
    });
  }
  return result;
});
</script>

<template>
  <div
    v-if="items.length > 0"
    class="timeline-buff-bands"
    :class="`is-${placement}`"
    :style="{ '--buff-action-top': `${actionTop ?? ACTION_TOP_FALLBACK}px` }"
    aria-label="Buff timeline"
  >
    <TimelineStatusSegment
      :icon-width="iconSize"
      :icon-height="iconSize"
      v-for="item in items"
      :key="item.key"
      :left="item.left"
      :top="item.top"
      :width="item.width"
      :title="item.tooltip"
      :text-at-offset="item.textAtOffset"
      :icon="item.icon"
      fallback="+"
      :hide-icon="item.hideIcon"
      :duration-color="item.color"
      :end-color="item.endColor"
      :attachment="item.attachment"
      :count="showBuffLayerBadge(item.segment) ? item.segment.layers : undefined"
      interactive
      @activate="emit('open-detail', presentation.detailFor(item.segment))"
    />
  </div>
</template>

<style scoped>
.timeline-buff-bands.is-monitor {
  display: contents;
}

.timeline-buff-bands:not(.is-monitor) {
  position: absolute;
  inset: 0;
  z-index: 8;
  overflow: hidden;
  pointer-events: none;
}

.timeline-buff-bands.is-upper {
  clip-path: inset(2px 0 calc(100% - var(--buff-action-top)) 0);
}

.timeline-buff-bands.is-lower {
  clip-path: inset(calc(var(--buff-action-top) + 50px) 0 2px 0);
}
</style>
