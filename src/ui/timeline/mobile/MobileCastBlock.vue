<script setup lang="ts">
import { computed } from 'vue';
import { lightTrackColors } from '../../gameColors';
import { skillCooldownColor } from '../results/timelineBlockDisplay';
import {
  type MobileCast,
  type MobileDurationBar,
  formatMobileSeconds,
  mobileSkillLabel,
  PX_PER_FRAME,
} from './mobileCastPresentation';

const props = defineProps<{
  cast: MobileCast;
  appearance: 'light' | 'dark';
  frameY: (frame: number) => number;
  selected: boolean;
  drag?: { previewFrame: number };
  showAnomalies: boolean;
  showDurationBars: boolean;
  freezeBands?: readonly { startFrame: number; endFrame: number }[];
}>();
const emit = defineEmits<{ start: [event: PointerEvent]; select: []; open: [] }>();

const isAttack = computed(() => props.cast.operationType === 'basicAttack');
const castColors = computed(() => {
  const { cast, appearance } = props;
  if (appearance !== 'light') return { '--mobile-cast-color': cast.color };
  const { edge, fill, attackFill } = lightTrackColors(cast.color);
  return {
    '--mobile-cast-color': edge,
    borderColor: edge,
    background: isAttack.value ? attackFill : fill,
  };
});

function durationColor(bar: MobileDurationBar) {
  if (bar.kind === 'cooldown')
    return skillCooldownColor(props.cast.operationType, props.appearance);
  return props.appearance === 'light' ? lightTrackColors(bar.color).ink : bar.color;
}

// 预览位置只由正在拖动的技能块读取，避免每次移动都刷新整条轨道。
const top = computed(() => {
  const { cast, drag } = props;
  const offset = drag ? drag.previewFrame - cast.startFrame : 0;
  return props.frameY(cast.visualStartFrame + offset);
});
const bands = computed(() => {
  const { cast, freezeBands } = props;
  if (!freezeBands) return [];
  const castEndFrame = cast.visualStartFrame + cast.durationFrames;
  return freezeBands.flatMap(band => {
    const startFrame = Math.max(cast.visualStartFrame, band.startFrame);
    const endFrame = Math.min(castEndFrame, band.endFrame);
    return endFrame <= startFrame
      ? []
      : [
          {
            top: (startFrame - cast.visualStartFrame) * PX_PER_FRAME,
            height: Math.max(2, (endFrame - startFrame) * PX_PER_FRAME),
          },
        ];
  });
});
</script>

<template>
  <div
    v-for="bar in cast.durationBars"
    v-show="showDurationBars"
    :key="`${cast.id}-${bar.id}`"
    class="mobile-duration-bar"
    :class="{ 'is-cooldown': bar.kind === 'cooldown' }"
    :style="{
      top: `${frameY(bar.startFrame)}px`,
      height: `${Math.max(10, frameY(bar.endFrame) - frameY(bar.startFrame))}px`,
      right: `${2 + bar.lane * 10}px`,
      color: durationColor(bar),
    }"
  >
    <span class="mobile-duration-bar__start" />
    <span class="mobile-duration-bar__line" />
    <span class="mobile-duration-bar__end" />
    <span class="mobile-duration-bar__text">{{
      formatMobileSeconds(bar.endFrame - bar.startFrame)
    }}</span>
  </div>
  <div
    class="mobile-action-block"
    :class="{
      'is-selected': selected,
      'is-dragging': drag,
      'is-disabled': cast.disabled,
      'is-attack': isAttack,
      'has-multiple-badges': showAnomalies && cast.combatBadges.length > 1,
    }"
    :style="{
      top: `${top}px`,
      height: `${Math.max(16, cast.durationFrames * PX_PER_FRAME)}px`,
      ...castColors,
    }"
    role="button"
    tabindex="0"
    :aria-label="mobileSkillLabel(cast)"
    @pointerdown="emit('start', $event)"
    @contextmenu.prevent
    @click.stop="emit('select')"
    @keydown.enter.prevent="emit('open')"
    @keydown.space.prevent="emit('open')"
  >
    <span
      v-for="(band, index) in bands"
      :key="`${cast.id}-freeze-${index}`"
      class="time-dilation-segment"
      :style="{ top: `${band.top}px`, height: `${band.height}px` }"
      aria-hidden="true"
    />
    <span v-if="cast.shortLabel" class="mobile-action-text is-segment">
      <span class="segment-short">{{ cast.shortLabel }}</span>
      <span class="segment-full">{{ cast.label }}</span>
    </span>
    <span v-else class="mobile-action-text">{{ cast.label }}</span>
    <small v-if="drag" class="mobile-action-drag-time">{{
      formatMobileSeconds(drag.previewFrame)
    }}</small>
    <div
      v-if="showAnomalies && cast.combatBadges.length"
      class="mobile-action-icons"
      :class="{ 'is-multiple': cast.combatBadges.length > 1 }"
    >
      <span
        v-for="badge in cast.combatBadges.slice(0, cast.combatBadges.length > 4 ? 3 : 4)"
        :key="badge.id"
        class="mobile-action-icon-box"
        :title="badge.title"
        ><img class="mobile-action-icon" :src="badge.icon" :alt="badge.title" /><small
          v-if="badge.layers > 1"
          class="mobile-action-stacks"
          >{{ badge.layers }}</small
        ></span
      >
      <span
        v-if="cast.combatBadges.length > 4"
        class="mobile-action-icon-more"
        :title="
          cast.combatBadges
            .slice(3)
            .map(badge => badge.title)
            .join('、')
        "
        >+{{ cast.combatBadges.length - 3 }}</span
      >
    </div>
  </div>
</template>

<style scoped>
.mobile-action-block {
  position: absolute;
  left: 4px;
  right: 4px;
  z-index: 4;
  min-height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--mobile-cast-color) 90%, transparent);
  border-radius: 0;
  background: color-mix(in srgb, var(--mobile-cast-color) 18%, transparent);
  box-shadow: 0 0 8px color-mix(in srgb, var(--mobile-cast-color) 16%, transparent);
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  cursor: pointer;
}
.mobile-action-block.is-selected,
.mobile-action-block.is-dragging {
  outline: 1px solid color-mix(in srgb, var(--ea-gold) 90%, transparent);
  box-shadow: 0 0 12px color-mix(in srgb, var(--ea-gold) 24%, transparent);
}
.mobile-action-block.is-attack {
  border-color: color-mix(in srgb, var(--mobile-cast-color) 45%, transparent);
  background: color-mix(in srgb, var(--mobile-cast-color) 6%, transparent);
  box-shadow: none;
}
.mobile-action-block.is-disabled {
  opacity: 0.45;
}
:global(html[data-theme='light'] .mobile-action-block) {
  box-shadow: var(--ea-action-highlight);
}
:global(html[data-theme='light'] .mobile-action-block:is(.is-selected, .is-dragging)) {
  outline-color: var(--ea-selection);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--ea-selection) 35%, transparent);
}
:global(html[data-theme='light'] .mobile-action-block.is-disabled) {
  opacity: 0.65;
}
.time-dilation-segment {
  left: 0;
  right: 0;
  max-height: calc(100% - 1px);
  border-bottom: 1px solid var(--ea-freeze-edge, color-mix(in srgb, var(--ea-fg) 30%, transparent));
  background: var(--ea-freeze-fill, color-mix(in srgb, var(--ea-fg) 6%, transparent));
}
.time-dilation-segment::after {
  background: linear-gradient(90deg, transparent, rgb(255 255 255 / 15%), transparent);
}
.mobile-action-icons {
  position: absolute;
  right: 2px;
  top: 50%;
  z-index: 5;
  display: grid;
  grid-template-columns: 14px;
  grid-auto-rows: 14px;
  gap: 2px;
  transform: translateY(-50%);
  pointer-events: none;
}
.mobile-action-icons.is-multiple {
  grid-template-columns: repeat(2, 14px);
}
.mobile-action-icon-box {
  position: relative;
  width: 14px;
  height: 14px;
}
.mobile-action-icon {
  display: block;
  width: 14px;
  height: 14px;
  object-fit: contain;
  filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.8));
}
.mobile-action-icon-more {
  display: grid;
  place-items: center;
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border: 1px solid color-mix(in srgb, var(--ea-fg) 28%, transparent);
  background: color-mix(in srgb, var(--ea-panel) 88%, transparent);
  color: var(--ea-fg-muted);
  font-size: 8px;
  font-weight: 800;
}
.mobile-action-stacks {
  position: absolute;
  right: -3px;
  bottom: -3px;
  min-width: 10px;
  padding: 0 2px;
  background: var(--ea-stack-bg);
  color: var(--ea-gold-fill, var(--ea-gold));
  font-size: 8px;
  font-weight: 800;
  text-align: center;
}
.mobile-action-text {
  position: relative;
  z-index: 2;
  max-width: 100%;
  padding: 0 18px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ea-action-fg);
  font-size: 12px;
  font-weight: 800;
  letter-spacing: 1px;
  text-align: center;
  text-shadow: var(--ea-action-fg-shadow);
}
.segment-short {
  letter-spacing: 0;
}
.segment-full {
  display: none;
}
@container (min-width: 120px) {
  .segment-short {
    display: none;
  }
  .segment-full {
    display: inline;
  }
}
.mobile-action-block.has-multiple-badges .mobile-action-text {
  padding-right: 34px;
  padding-left: 4px;
}
.mobile-action-block.has-multiple-badges .mobile-action-text.is-segment {
  padding-left: 1px;
}
.mobile-action-drag-time {
  position: absolute;
  top: -17px;
  right: 0;
  z-index: 9;
  padding: 2px 4px;
  border: 1px solid color-mix(in srgb, var(--ea-gold) 48%, transparent);
  background: var(--ea-panel-elevated);
  color: var(--ea-gold);
  font-size: 9px;
  font-weight: 800;
  line-height: 1;
}
.mobile-duration-bar {
  position: absolute;
  z-index: 2;
  display: flex;
  flex-direction: column;
  align-items: center;
  width: 2px;
  pointer-events: none;
}
.mobile-duration-bar.is-cooldown {
  opacity: var(--ea-cooldown-opacity);
}
.mobile-duration-bar__line {
  flex: 1 1 auto;
  width: 2px;
  background: currentColor;
}
.mobile-duration-bar:not(.is-cooldown) .mobile-duration-bar__line {
  opacity: 0.9;
}
.mobile-duration-bar__start,
.mobile-duration-bar__end {
  flex: 0 0 auto;
  width: 8px;
  height: 1px;
  background: currentColor;
}
.mobile-duration-bar__text {
  position: absolute;
  left: 6px;
  top: 0;
  color: currentColor;
  font-size: 9px;
  font-weight: 800;
  line-height: 1;
  white-space: nowrap;
  text-shadow: var(--ea-action-fg-shadow);
}
</style>
