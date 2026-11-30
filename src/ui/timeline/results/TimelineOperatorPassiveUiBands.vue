<script setup lang="ts">
import { resolveImage } from '../../imageResources';
/** 干员专属 UI 的时间轴生命周期：几何与 Buff 条一致，但保留独立语义。 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PositionedOperatorPassiveUiTimelineSegment } from '../../../core/projection/operatorPassiveUiTimelineViz';
import OperatorPassiveUiWidget from './OperatorPassiveUiWidget.vue';
import TimelineStatusSegment from './TimelineStatusSegment.vue';
import { passiveUiSkins } from '../../operators/passive-ui/registry';
import { numericPassiveUiText } from '../../operators/passive-ui/state';
import { frameToTimelinePx } from '../timelineGeometry';
import { timelineUpperBuffTop } from './timelineTrackEffectLayout';
import { useDurationBarColor } from './durationBarColorContext';
import { resolveDurationBarColor } from './durationBarColor';

const props = defineProps<{
  segments: readonly PositionedOperatorPassiveUiTimelineSegment[];
  visibleLeftPx?: number;
  visibleRightPx?: number;
  prepFrames: number;
  pxPerFrame: number;
  actionTop: number;
  prepEndFrame?: number;

  prepExpanded: boolean;
  operatorName: string;
  hits?: readonly {
    castId: string;
    hitId: string;
    frame: number;
    entityInstanceId: number;
    title: string;
    triggered: boolean;
    linkBuffed: boolean;
    hasOverride: boolean;
    stackIndex: number;
  }[];
}>();
const { t } = useI18n({ useScope: 'global' });
const durationBarColor = useDurationBarColor();

const emit = defineEmits<{
  'open-detail': [segment: PositionedOperatorPassiveUiTimelineSegment, title: string];
  'hit-click': [hit: NonNullable<typeof props.hits>[number]];
}>();

const ICON_HEIGHT = 16;
const BAR_GAP = 2;

function iconWidth(segment: PositionedOperatorPassiveUiTimelineSegment): number {
  if (segment.kind === 'abilityEntityCount') return 18;
  const skin = passiveUiSkins[segment.appearance];
  return Math.min(30, Math.max(18, (skin.width / skin.height) * ICON_HEIGHT + 2));
}

function segmentTitle(segment: PositionedOperatorPassiveUiTimelineSegment): string {
  if (segment.kind === 'abilityEntityCount')
    return `${props.operatorName} · ${t(segment.nameKey)} × ${segment.entities.length}`;
  const label = t(`timeline.passiveUi.appearances.${segment.appearance}`);
  const state =
    segment.kind === 'numeric'
      ? numericPassiveUiText(segment, t)
      : segment.kind === 'buffProgress'
        ? t(`timeline.passiveUi.modes.${segment.mode}`)
        : t('timeline.passiveUi.counterState', {
            battle: segment.battleArrows,
            maximumArrows: segment.maximumArrows,
            points: segment.points,
            maximumPoints: segment.maximumPoints,
          });
  const separator = state.includes('\n') ? '\n' : '：';
  return `${props.operatorName} · ${label}${separator}${state}`;
}

function segmentName(segment: PositionedOperatorPassiveUiTimelineSegment): string {
  if (segment.kind === 'abilityEntityCount') return `${props.operatorName} · ${t(segment.nameKey)}`;
  return `${props.operatorName} · ${t(`timeline.passiveUi.appearances.${segment.appearance}`)}`;
}

const items = computed(() =>
  // 热更新时旧模拟结果可能仍引用已经移除的外观，不让失效展示阻断整条轨道。
  props.segments
    .filter(segment => {
      if (segment.kind !== 'abilityEntityCount' && passiveUiSkins[segment.appearance] === undefined)
        return false;
      if (props.visibleLeftPx === undefined || props.visibleRightPx === undefined) return true;
      const left = frameToTimelinePx(
        segment.startFrame,
        props.prepFrames,
        props.pxPerFrame,
        props.prepExpanded,
        props.prepEndFrame,
      );
      const right = frameToTimelinePx(
        segment.endFrame,
        props.prepFrames,
        props.pxPerFrame,
        props.prepExpanded,
        props.prepEndFrame,
      );
      return right >= props.visibleLeftPx && left <= props.visibleRightPx;
    })
    .map(segment => {
      const left = frameToTimelinePx(
        segment.startFrame,
        props.prepFrames,
        props.pxPerFrame,
        props.prepExpanded,
        props.prepEndFrame,
      );
      const right = frameToTimelinePx(
        segment.endFrame,
        props.prepFrames,
        props.pxPerFrame,
        props.prepExpanded,
        props.prepEndFrame,
      );
      const title = segmentTitle(segment);
      const renderedIconWidth = iconWidth(segment);
      return {
        ...segment,
        key:
          segment.kind === 'numeric'
            ? `${segment.operatorId}:numeric:${segment.startFrame}:${segment.value}`
            : segment.kind === 'buffProgress'
              ? `${segment.operatorId}:${segment.buffId}:${segment.instanceId}:${segment.startFrame}`
              : `${segment.operatorId}:${segment.kind}:${segment.kind === 'abilityEntityCount' ? `${segment.abilityEntityId}:${segment.entities.map(entity => entity.instanceId).join(',')}` : ''}:${segment.startFrame}`,
        title,
        name: segmentName(segment),
        color: resolveDurationBarColor(durationBarColor.value, 'track', {
          buffId:
            segment.kind === 'abilityEntityCount'
              ? segment.abilityEntityId
              : segment.kind === 'buffProgress'
                ? segment.buffId
                : segment.appearance,
        }),
        left,
        top: timelineUpperBuffTop(segment.lane),
        iconWidth: renderedIconWidth,
        width: Math.max(0, right - left - renderedIconWidth - BAR_GAP * 2),
      };
    }),
);
const hitItems = computed(() => {
  const counts = new Map<string, number>();
  return (props.hits ?? []).flatMap(hit => {
    const left = frameToTimelinePx(
      hit.frame,
      props.prepFrames,
      props.pxPerFrame,
      props.prepExpanded,
      props.prepEndFrame,
    );
    if (
      props.visibleLeftPx !== undefined &&
      props.visibleRightPx !== undefined &&
      (left < props.visibleLeftPx || left > props.visibleRightPx)
    )
      return [];
    const segment = props.segments.find(
      segment =>
        segment.kind === 'abilityEntityCount' &&
        segment.startFrame <= hit.frame &&
        segment.endFrame >= hit.frame &&
        segment.entities.some(entity => entity.instanceId === hit.entityInstanceId),
    );
    const key = `${segment?.lane}:${hit.frame}`;
    const index = counts.get(key) ?? 0;
    if (segment) counts.set(key, index + 1);
    return segment
      ? [
          {
            ...hit,
            left,
            top: timelineUpperBuffTop(segment.lane) + 18 + index * 7,
          },
        ]
      : [];
  });
});
</script>

<template>
  <div
    v-if="items.length > 0"
    class="timeline-operator-passive-ui-bands"
    :style="{ '--buff-action-top': `${actionTop}px` }"
    aria-label="Operator passive UI timeline"
  >
    <span
      v-for="hit in hitItems"
      :key="`${hit.castId}:${hit.hitId}:${hit.frame}`"
      class="entity-hit"
      :style="{ left: `${hit.left}px`, top: `${hit.top}px` }"
      :title="hit.title"
      @pointerdown.stop
      @mousedown.stop.prevent="emit('hit-click', hit)"
      ><span class="entity-hit-diamond" :class="{ 'timeline-hit--marked': hit.hasOverride }"
    /></span>
    <TimelineStatusSegment
      v-for="item in items"
      :key="item.key"
      :left="item.left"
      :top="item.top"
      :width="item.width"
      :title="item.title"
      :duration-color="item.color"
      :count="
        item.kind === 'abilityEntityCount'
          ? item.entities.length
          : item.kind === 'numeric' && (item.appearance !== 'siInk' || item.value < item.maximum)
            ? item.value
            : null
      "
      :active="item.kind === 'numeric' && item.active"
      :icon-width="item.iconWidth"
      interactive
      @activate="emit('open-detail', item, item.name)"
    >
      <template #content>
        <img
          v-if="item.kind === 'abilityEntityCount'"
          :src="resolveImage(item.icon)"
          alt=""
          draggable="false"
          :style="{ width: `${ICON_HEIGHT}px`, height: `${ICON_HEIGHT}px`, objectFit: 'contain' }"
        />
        <OperatorPassiveUiWidget
          v-else
          :appearance="item.appearance"
          :active="item.kind === 'numeric' && item.active"
          :mode="item.kind === 'buffProgress' ? item.mode : undefined"
          :value="
            item.kind === 'buffCounters'
              ? item.battleArrows
              : item.kind === 'numeric'
                ? item.value
                : undefined
          "
          :maximum="
            item.kind === 'buffCounters'
              ? item.maximumArrows
              : item.kind === 'numeric'
                ? item.maximum
                : undefined
          "
          :points="
            item.kind === 'buffCounters' || item.kind === 'numeric' ? item.points : undefined
          "
          :height="ICON_HEIGHT"
          :max-width="item.iconWidth - 2"
        />
      </template>
    </TimelineStatusSegment>
  </div>
</template>

<style scoped>
.entity-hit {
  position: absolute;
  width: 12px;
  height: 12px;
  padding: 3px;
  box-sizing: border-box;
  transform: translate(-50%, -50%);
  cursor: pointer;
  pointer-events: auto;
  z-index: 20;
}
.entity-hit-diamond {
  display: block;
  width: 6px;
  height: 6px;
  background: #fff;
  border: 1px solid #666;
  box-sizing: border-box;
  transform: rotate(45deg);
  pointer-events: none;
}
@media (hover: hover) and (pointer: fine) {
  .entity-hit:hover .entity-hit-diamond {
    background: var(--ea-gold);
    border-color: #fff;
    box-shadow: 0 0 4px color-mix(in srgb, var(--ea-gold) 80%, transparent);
    transform: rotate(45deg) scale(1.3);
  }
}
.timeline-operator-passive-ui-bands {
  position: absolute;
  inset: 0;
  z-index: 8;
  overflow: hidden;
  pointer-events: none;
  clip-path: inset(2px 0 calc(100% - var(--buff-action-top)) 0);
}
</style>
