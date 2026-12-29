<script setup lang="ts">
import type { TimelineAxis } from '../timelineGeometry';
import type { TimelineViewport } from '../useTimelineViewport';
import { resolveImage } from '../../imageResources';
/** 干员专属 UI 的时间轴生命周期：几何与 Buff 条一致，但保留独立语义。 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PositionedOperatorPassiveUiTimelineSegment } from '../../../core/projection/operatorPassiveUiTimelineViz';
import OperatorPassiveUiWidget from './OperatorPassiveUiWidget.vue';
import type { EntityStatusHit } from './timelineHitLayout';
import TimelineDamageHit from './TimelineDamageHit.vue';
import TimelineStatusSegment from './TimelineStatusSegment.vue';
import { passiveUiSkins } from '../../operators/passive-ui/registry';
import { numericPassiveUiText } from '../../operators/passive-ui/state';
import { timelineBuffLaneVisible, timelineUpperBuffTop } from './timelineTrackEffectLayout';
import { useDurationBarColor } from './durationBarColorContext';
import { resolveDurationBarColor } from './durationBarColor';

const props = defineProps<{
  segments: readonly PositionedOperatorPassiveUiTimelineSegment[];
  viewport?: TimelineViewport;
  axis: TimelineAxis;
  actionTop: number;

  operatorName: string;
  hits?: readonly EntityStatusHit[];
}>();
const { t } = useI18n({ useScope: 'global' });
const durationBarColor = useDurationBarColor();

const emit = defineEmits<{
  'open-detail': [segment: PositionedOperatorPassiveUiTimelineSegment, title: string];
  'hit-click': [hit: EntityStatusHit];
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

function visible(lane: number, left: number, right = left) {
  const range = props.viewport?.tracks;
  return (
    !range ||
    (right >= range.left &&
      left <= range.right &&
      timelineBuffLaneVisible('upper', lane, props.actionTop))
  );
}

const items = computed(() =>
  props.segments.flatMap(segment => {
    // 热更新期间忽略已移除的外观。
    if (segment.kind !== 'abilityEntityCount' && passiveUiSkins[segment.appearance] === undefined)
      return [];
    const left = props.axis.x(segment.startFrame);
    const right = props.axis.x(segment.endFrame);
    if (!visible(segment.lane, left, right)) return [];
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
const hitItems = computed(() =>
  (props.hits ?? []).flatMap(hit => {
    const left = props.axis.x(hit.frame);
    return visible(hit.lane, left)
      ? [{ ...hit, left, top: timelineUpperBuffTop(hit.lane) + 18 + hit.stackIndex * 7 }]
      : [];
  }),
);
</script>

<template>
  <div
    v-if="items.length > 0"
    class="timeline-operator-passive-ui-bands"
    :style="{ '--buff-action-top': `${actionTop}px` }"
    aria-label="Operator passive UI timeline"
  >
    <TimelineDamageHit
      v-for="hit in hitItems"
      :key="`${hit.castId}:${hit.hitId}:${hit.frame}`"
      class="entity-hit"
      :x="hit.left"
      :y="hit.top"
      :title="hit.title"
      :has-override="hit.hasOverride"
      @pointerdown.stop
      @mousedown.prevent
      @activate="emit('hit-click', hit)"
    />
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
  margin: 0;
  transform: translate(-50%, -50%);
  z-index: 20;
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
