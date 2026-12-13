<script setup lang="ts">
import {
  createBuffSegmentKey,
  useBuffPresentation,
  type BuffPresentationProps,
} from './useBuffPresentation';
/** 已定位的 Buff 展示段；不决定面板的状态筛选和行分配。 */
import { computed } from 'vue';
import { useDurationBarColor } from './durationBarColorContext';
import type { DurationColorSurface } from './durationBarColor';
import type { AttachmentConversion } from '../../../core/projection/enemyEffectViz';
import { projectBuffTimelineColors } from './buffTimelineColors';
import { useI18n } from 'vue-i18n';
import type { PositionedDisplayBuffTimelineSegment } from '../../../core/projection/buffTimelineViz';
import { corrosionTooltipAtOffset, showBuffLayerBadge } from './buffDisplayName';
import type { BuffDetailTarget } from './buffDetail';
import TimelineStatusSegment from './TimelineStatusSegment.vue';
import { frameToTimelinePx } from '../timelineGeometry';
import { timelineLowerBuffTop, timelineUpperBuffTop } from './timelineTrackEffectLayout';
import { elementalAttachments } from '../../../data/buffs/elementalAttachments';

const props = defineProps<
  BuffPresentationProps & {
    rowSize?: number;
    colorSurface?: DurationColorSurface;
    attachmentConversions?: readonly AttachmentConversion[];
    segments: readonly PositionedDisplayBuffTimelineSegment[];
    visibleLeftPx?: number;
    visibleRightPx?: number;
    hiddenIcons?: ReadonlySet<PositionedDisplayBuffTimelineSegment>;
    prepFrames: number;
    pxPerFrame: number;
    prepEndFrame?: number;

    prepExpanded: boolean;
    placement?: 'upper' | 'lower';
    actionTop?: number;
  }
>();
const { t, te } = useI18n({ useScope: 'global' });
const emit = defineEmits<{
  'open-detail': [target: BuffDetailTarget];
}>();

const iconSize = computed(() => props.rowSize ?? 18);
const durationBarColor = useDurationBarColor();
const colors = computed(() =>
  projectBuffTimelineColors(
    props.segments,
    props.attachmentConversions ?? [],
    durationBarColor.value,
    props.colorSurface ?? 'track',
  ),
);
const BAR_GAP = 2;
const ACTION_TOP_FALLBACK = 55;
const attachmentBuffIds = new Set([
  ...elementalAttachments.buffs
    .filter(buff => buff.role?.kind === 'elementalAttachment')
    .map(buff => buff.id),
  'buff_common_enemy_spell_fire_attached',
  'buff_common_enemy_spell_pulse_attached',
  'buff_common_enemy_spell_cryst_attached',
  'buff_common_enemy_spell_natural_attached',
]);

const { presentationFor, detailFor } = useBuffPresentation(props, { t, te }, 'track');

function pointX(frame: number) {
  return frameToTimelinePx(
    frame,
    props.prepFrames,
    props.pxPerFrame,
    props.prepExpanded,
    props.prepEndFrame,
  );
}

const items = computed(() => {
  const { visibleLeftPx, visibleRightPx } = props;
  const result = [];
  const segmentKey = createBuffSegmentKey();
  for (const segment of props.segments) {
    const start = pointX(segment.startFrame);
    const right = pointX(segment.durationEndFrame ?? segment.endFrame);
    if (
      visibleLeftPx !== undefined &&
      visibleRightPx !== undefined &&
      (right < visibleLeftPx || start > visibleRightPx)
    )
      continue;
    const presentation = presentationFor(segment);
    const hideIcon = props.hiddenIcons?.has(segment) ?? false;
    const left = start + (hideIcon ? iconSize.value : 0);
    result.push({
      segment,
      ...presentation,
      textAtOffset: corrosionTooltipAtOffset(segment, presentation.title, left, pointX, { t, te }),
      ...colors.value.get(segment)!,
      key: segmentKey(segment),
      left,
      hideIcon,
      top:
        props.rowSize !== undefined
          ? 2 + segment.lane * (props.rowSize + 4)
          : props.placement === 'upper'
            ? timelineUpperBuffTop(segment.lane)
            : timelineLowerBuffTop(props.actionTop ?? ACTION_TOP_FALLBACK, segment.lane),
      width: Math.max(0, right - start - iconSize.value - BAR_GAP * 2),
    });
  }
  return result;
});
</script>

<template>
  <div
    v-if="items.length > 0"
    class="timeline-buff-bands"
    :class="`is-${placement ?? 'lower'}`"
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
      :attachment="attachmentBuffIds.has(item.segment.buffId)"
      :count="showBuffLayerBadge(item.segment) ? item.segment.layers : undefined"
      interactive
      @activate="emit('open-detail', detailFor(item.segment))"
    >
    </TimelineStatusSegment>
  </div>
</template>

<style scoped>
.timeline-buff-bands {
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
