<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { useI18n } from 'vue-i18n';
import TimelineSkillIcon from '../components/TimelineSkillIcon.vue';
import type { LibrarySegment, LibraryVariant } from '../timelineSkillLabels';
import SkillVariantRow from './SkillVariantRow.vue';

const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n();
defineProps<{
  name: string;
  typeLabel: string;
  duration: number;
  icon: string;
  accentColor: string;
  edgeColor: string;
  groupSelected: boolean;
  recommendedSkillKey?: string;
  variants?: readonly LibraryVariant[];
  segments: readonly LibrarySegment[];
}>();

defineEmits<{
  select: [skillKey?: string];
  'select-variant': [entryKey: string];
  dragstart: [event: DragEvent, skillKey?: string];
  'touch-skill': [event: TouchEvent, skillKey?: string];
}>();

// 在浏览器处理按下事件前选择拖动方式，支持触摸和鼠标交替使用。
function prepareDrag(event: PointerEvent) {
  if (event.currentTarget instanceof HTMLElement)
    event.currentTarget.draggable = !scenarioReadOnly.value && event.pointerType !== 'touch';
}
</script>

<template>
  <div
    class="skill-item skill-edge-group"
    :style="{ '--accent-color': accentColor, '--skill-edge': edgeColor }"
    @selectstart.prevent
  >
    <div
      class="skill-card skill-main-edge"
      :class="{ 'is-selected': groupSelected }"
      :title="name && typeLabel ? `${typeLabel} · ${name}` : typeLabel || name"
      role="button"
      tabindex="0"
      :aria-pressed="groupSelected"
      draggable="false"
      @pointerdown="prepareDrag"
      @touchstart.passive="!scenarioReadOnly && $emit('touch-skill', $event)"
      @dragstart="$emit('dragstart', $event)"
      @click="$emit('select')"
      @keydown.enter.prevent="$emit('select')"
      @keydown.space.stop.prevent="$emit('select')"
    >
      <div class="card-body">
        <div class="skill-meta">
          <span class="skill-secondary">{{ name }}</span>
          <span class="skill-time">{{ duration }}s</span>
        </div>
        <div class="skill-primary">{{ typeLabel || name }}</div>
      </div>

      <div v-if="icon" class="card-bg-deco">
        <img :src="icon" class="weapon-icon-inner" alt="" draggable="false" />
      </div>
      <div v-else class="card-bg-deco-empty"></div>
    </div>

    <SkillVariantRow
      v-if="variants?.length"
      :variants="variants"
      @select="$emit('select-variant', $event)"
    />
    <div v-if="segments.length > 1" class="attack-segment-row" @click.stop>
      <div
        v-for="segment in segments"
        :key="segment.id"
        class="attack-segment-chip skill-segment-edge"
        :title="segment.segmentName"
        :aria-label="segment.segmentName && `${segment.label} · ${segment.segmentName}`"
        :aria-description="
          recommendedSkillKey === segment.id
            ? t('actionLibrary.hints.recommendedSegment')
            : undefined
        "
        :class="{
          'is-selected': segment.selected,
          'is-recommended': recommendedSkillKey === segment.id,
        }"
        draggable="false"
        @pointerdown="prepareDrag"
        role="button"
        tabindex="0"
        :aria-pressed="segment.selected"
        @dragstart="$emit('dragstart', $event, segment.id)"
        @touchstart.passive="!scenarioReadOnly && $emit('touch-skill', $event, segment.id)"
        @click.stop="$emit('select', segment.id)"
        @keydown.enter.stop.prevent="$emit('select', segment.id)"
        @keydown.space.stop.prevent="$emit('select', segment.id)"
      >
        <TimelineSkillIcon v-if="segment.icon" :src="segment.icon" />
        {{ segment.label }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.skill-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

/* Safari 必须同时禁用文字选择，并将卡片而非其文字/图片作为拖动源。 */
.skill-item,
.skill-item * {
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  user-select: none;
}
.skill-card,
.attack-segment-chip {
  touch-action: pan-y pinch-zoom;
  -webkit-user-drag: none;
}
.skill-card[draggable='true'],
.attack-segment-chip[draggable='true'] {
  cursor: grab;
  -webkit-user-drag: element;
}
.skill-card * {
  -webkit-user-drag: none;
  pointer-events: none;
}

.skill-card {
  height: 60px;
  background: rgba(255, 255, 255, 0.05);
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 0;
  cursor: pointer;
  overflow: hidden;
  box-sizing: border-box;
  transition:
    background-color 0.2s cubic-bezier(0.4, 0, 0.2, 1),
    border-color 0.2s cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 0.2s cubic-bezier(0.4, 0, 0.2, 1),
    transform 0.2s cubic-bezier(0.4, 0, 0.2, 1);
}
.skill-card.is-selected {
  border-color: var(--ea-gold);
  box-shadow: inset 0 0 10px color-mix(in srgb, var(--ea-gold) 10%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 5%, transparent);
}

.attack-segment-row {
  display: flex;
  gap: 2px;
  width: 100%;
  min-height: 22px;
  align-items: center;
}
.attack-segment-chip {
  gap: 3px;
  flex: 1 1 0;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding-left: 6px;
  border: 1px solid var(--ea-border, rgba(255, 255, 255, 0.12));
  background: var(--ea-fill-soft, rgba(255, 255, 255, 0.05));
  color: var(--ea-fg-secondary, rgba(255, 255, 255, 0.75));
  font-family: 'Roboto Mono', 'Consolas', monospace;
  font-size: 11px;
  line-height: 1;
  cursor: pointer;
  box-sizing: border-box;
  min-width: 0;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    color 0.15s ease,
    box-shadow 0.15s ease;
}
.attack-segment-chip:last-child {
  min-width: min-content;
  word-break: keep-all;
}
.attack-segment-chip:not(:last-child)::after {
  content: '>';
  position: absolute;
  right: -6px;
  top: 50%;
  transform: translateY(-50%);
  color: rgba(255, 255, 255, 0.28);
  pointer-events: none;
}
.attack-segment-chip.is-selected {
  border-color: var(--ea-gold);
  color: var(--ea-gold);
  box-shadow: 0 0 10px color-mix(in srgb, var(--ea-gold) 12%, transparent);
}

.card-body {
  padding: 10px 12px 10px 16px;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  box-sizing: border-box;
  box-shadow: inset 0 0 15px rgba(0, 0, 0, 0.1);
}
.skill-meta {
  display: flex;
  align-items: center;
  margin-bottom: 2px;
}
.skill-secondary {
  max-width: calc(100% - 52px);
  overflow: hidden;
  font-size: 9px;
  color: var(--ea-fg-muted, rgba(255, 255, 255, 0.48));
  font-weight: 500;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.skill-time {
  position: absolute;
  top: 5px;
  right: 21px;
  width: 38px;
  display: flex;
  align-items: center;
  gap: 4px;
  font-family: 'Roboto Mono', 'Consolas', monospace;
  font-size: 10px;
  font-weight: 500;
  color: var(--ea-fg-muted, rgba(255, 255, 255, 0.45));
  z-index: 3;
}
.skill-time::before {
  content: '';
  width: 1px;
  height: 8px;
  background: var(--accent-color);
  opacity: 0.4;
}
.skill-primary {
  font-size: 15px;
  color: var(--ea-fg, rgba(255, 255, 255, 0.9));
  font-weight: 800;
  margin-top: 2px;
  padding-right: 65px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.card-bg-deco {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 50px;
  height: 50px;
  background: linear-gradient(135deg, transparent 20%, var(--accent-color) 100%);
  opacity: 0.6;
  clip-path: polygon(100% 0, 0 100%, 100% 100%);
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  z-index: 1;
  transition:
    opacity 0.3s cubic-bezier(0.4, 0, 0.2, 1),
    transform 0.3s cubic-bezier(0.4, 0, 0.2, 1);
}
.weapon-icon-inner {
  width: 28px;
  height: 28px;
  filter: brightness(1.2) drop-shadow(0 0 5px var(--accent-color));
  opacity: 0.9;
  margin: 0 2px 2px 0;
  transition:
    filter 0.2s ease,
    opacity 0.2s ease,
    transform 0.2s ease;
}
.card-bg-deco-empty {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 15px;
  height: 15px;
  background: var(--accent-color);
  opacity: 0.2;
  clip-path: polygon(100% 0, 0 100%, 100% 100%);
}

html[data-theme='light'] .skill-card {
  background: var(--ea-workbench-main);
  border-color: var(--ea-border);
}
html[data-theme='light'] .card-body {
  box-shadow: none;
}
html[data-theme='light'] .skill-secondary,
html[data-theme='light'] .skill-time {
  color: var(--ea-fg-secondary);
}
html[data-theme='light'] .card-bg-deco {
  background: linear-gradient(
    135deg,
    transparent 20%,
    color-mix(in srgb, var(--accent-color) 50%, var(--ea-bg))
  );
}
html[data-theme='light'] .weapon-icon-inner {
  filter: brightness(0) opacity(0.72);
  opacity: 1;
}
html[data-theme='light'] .attack-segment-chip:not(:last-child)::after {
  color: var(--ea-fg-muted);
}
html[data-theme='light'] .skill-card.is-selected,
html[data-theme='light'] .attack-segment-chip.is-selected {
  border-color: var(--ea-selection);
  background: var(--ea-track-row-active);
  color: var(--ea-primary-fg);
  box-shadow: none;
}
html[data-theme='light'] .skill-card.is-selected .skill-primary {
  color: var(--ea-primary-fg);
}
html[data-theme='light'] .skill-card:focus-visible,
html[data-theme='light'] .attack-segment-chip:focus-visible,
.skill-card:focus-visible,
.attack-segment-chip:focus-visible {
  outline: none;
  box-shadow: var(--ea-focus-ring);
}
@media (hover: hover) and (pointer: fine) {
  .skill-card:hover {
    background: rgba(255, 255, 255, 0.08);
    border-color: var(--accent-color);
    transform: translateY(-2px);
  }
  .attack-segment-chip:hover:not(.is-selected) {
    border-color: var(--accent-color);
    color: #fff;
    background: rgba(255, 255, 255, 0.06);
  }
  .skill-card:hover .card-bg-deco {
    opacity: 0.85;
    transform: scale(1.05);
  }
  .skill-card:hover .weapon-icon-inner {
    filter: brightness(1.5) drop-shadow(0 0 8px #fff);
    transform: scale(1.1);
    opacity: 1;
  }
  html[data-theme='light'] .skill-card:hover:not(.is-selected),
  html[data-theme='light'] .attack-segment-chip:hover:not(.is-selected) {
    background: var(--ea-select-hover-bg);
    border-color: var(--ea-accent);
    color: var(--ea-primary-fg);
  }
  html[data-theme='light'] .skill-card:hover .weapon-icon-inner {
    filter: brightness(0) opacity(0.92);
  }
}
</style>
