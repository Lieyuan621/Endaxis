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
import { computed, ref } from 'vue';
import { useDurationBarColor } from './durationBarColorContext';
import type { AttachmentConversion } from '../../../core/projection/enemyEffectViz';
import { createBuffColorResolver } from './buffTimelineColors';
import { useI18n } from 'vue-i18n';
import type { PositionedDisplayBuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import { corrosionTooltipAtOffset, showBuffLayerBadge } from './buffDisplayName';
import type { BuffDetailTarget } from './buffDetail';
import TimelineStatusSegment from './TimelineStatusSegment.vue';
import { useBuffMotion } from './useBuffMotion';
import {
  timelineBuffLaneVisible,
  timelineLowerBuffTop,
  timelineUpperBuffTop,
} from './timelineTrackEffectLayout';

const props = withDefaults(
  defineProps<{
    presentation: BuffTimelinePresentation;
    rowSize?: number;
    attachmentConversions?: readonly AttachmentConversion[];
    segments: readonly PositionedDisplayBuffTimelineSegment[];
    viewport?: TimelineViewport;
    hiddenIcons?: ReadonlySet<PositionedDisplayBuffTimelineSegment>;
    axis: TimelineAxis;
    placement: 'upper' | 'lower' | 'overview' | 'monitor';
    actionTop?: number;
  }>(),
  { rowSize: 18, actionTop: 55 },
);
const { t, te } = useI18n({ useScope: 'global' });
const emit = defineEmits<{
  'open-detail': [target: BuffDetailTarget];
}>();

const durationBarColor = useDurationBarColor();
const colors = computed(() =>
  createBuffColorResolver(
    props.segments,
    props.attachmentConversions ?? [],
    durationBarColor.value,
    props.placement === 'monitor' || props.placement === 'overview' ? 'enemy' : 'track',
  ),
);
const operatorAttachments = new Set([
  ...attachmentBuffIds,
  'buff_common_enemy_spell_fire_attached',
  'buff_common_enemy_spell_pulse_attached',
  'buff_common_enemy_spell_cryst_attached',
  'buff_common_enemy_spell_natural_attached',
]);

function top(lane: number) {
  if (props.placement === 'upper') return timelineUpperBuffTop(lane);
  if (props.placement === 'lower') return timelineLowerBuffTop(props.actionTop, lane);
  return ENEMY_STATUS_CONTENT_TOP + lane * (props.rowSize + 4);
}

const items = computed(() => {
  const { placement, actionTop, rowSize: size, hiddenIcons, presentation: presenter } = props;
  const monitor = placement === 'monitor';
  const range = monitor ? props.viewport?.enemy : props.viewport?.tracks;
  const clipLanes = range && (placement === 'upper' || placement === 'lower');
  const x = monitor ? props.axis.monitorX : props.axis.x;
  const result = [];
  const segmentKey = createBuffSegmentKey();
  const resolveColors = colors.value;
  for (const segment of props.segments) {
    // 按完整顺序编号，滚动时移出视口的同一实例前段也参与计数。
    const key = segmentKey(segment);
    if (clipLanes && !timelineBuffLaneVisible(placement, segment.lane, actionTop)) continue;
    const start = x(segment.startFrame);
    const right = x(segment.durationEndFrame ?? segment.endFrame);
    if (range && (Math.max(start + size, right) < range.left || start > range.right)) continue;
    const hideIcon = hiddenIcons?.has(segment) ?? false;
    const width = Math.max(0, right - start - size - (monitor ? 2 : 4));
    if (hideIcon && width === 0) continue;
    const presentation = presenter.presentationFor(segment);
    const left = start + (hideIcon ? size : 0);
    result.push({
      segment,
      icon: presentation.icon,
      tooltip: presentation.tooltip,
      textAtOffset: corrosionTooltipAtOffset(segment, presentation.title, left, x, {
        t,
        te,
      }),
      ...resolveColors(segment),
      key,
      left,
      hideIcon,
      count: !hideIcon && showBuffLayerBadge(segment) ? segment.layers : undefined,
      top: top(segment.lane),
      attachment: (monitor ? attachmentBuffIds : operatorAttachments).has(segment.buffId),
      width,
    });
  }
  return result;
});
const bands = ref<HTMLElement | null>(null);
useBuffMotion(bands, items);
</script>

<template>
  <div
    v-if="items.length > 0"
    ref="bands"
    class="timeline-buff-bands"
    :class="`is-${placement}`"
    :style="{ '--buff-action-top': `${actionTop}px` }"
    aria-label="Buff timeline"
  >
    <TimelineStatusSegment
      :icon-width="rowSize"
      :icon-height="rowSize"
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
      :count="item.count"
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
