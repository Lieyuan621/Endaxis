<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { useI18n } from 'vue-i18n';
import { computed, nextTick, ref, watchSyncEffect } from 'vue';
import { useTimelineShortcutLabel } from '../interaction/timelineShortcutContext';
import { EaButton, EaNumberInput } from '@/design-system';
import { useInteractionSession } from '../../interaction/interactionSessionContext';
import { usePopoverInteractionBoundary } from '../../interaction/usePopoverInteractionBoundary';
import {
  stepTimelineZoomPercent,
  timelineZoomPercentToSliderPosition,
  timelineZoomSliderPositionToPercent,
  TIMELINE_ZOOM_SLIDER_MAX,
} from '../interaction/timelineViewport';

const { scenarioReadOnly } = useTimelineEditorAccess();

/** 时间轴轨道头部上方的编辑工具区，结构与尺寸以旧版 TimelineGrid 为准。 */
const { t } = useI18n({ useScope: 'global' });
const shortcutLabel = useTimelineShortcutLabel();
const snapTitle = computed(() => {
  const shortcut = shortcutLabel('toggleSnapPrecision');
  const label = t('timelineGrid.toolbar.snapPrecision');
  return shortcut ? `${label} (${shortcut})` : label;
});
const props = defineProps<{
  prepFrames: number;
  snapLabel: string;
  zoomPercent: number;
  initialGaugeMode: 'empty' | 'full' | 'custom';
  initialGaugeDisplayValue: string;
}>();

const emit = defineEmits<{
  toggleSnapPrecision: [];
  cycleInitialGauge: [];
  setUnifiedInitialGauge: [value: number];
  updateZoomPercent: [percent: number];
  setZoomPercent: [percent: number];
  setPrepFrames: [frames: number];
}>();

const gaugeEditorOpen = ref(false);
const prepEditorOpen = ref(false);
const prepDraft = ref(0);
const prepInput = ref<{ focus: () => void; select: () => void } | null>(null);
const gaugeDraft = ref(100);
const gaugeInput = ref<{ select: () => void } | null>(null);
const zoomSlider = ref<HTMLInputElement | null>(null);
const interactionSession = useInteractionSession();
usePopoverInteractionBoundary(
  interactionSession,
  () => gaugeEditorOpen.value,
  () => {
    gaugeEditorOpen.value = false;
  },
);
usePopoverInteractionBoundary(interactionSession, () => prepEditorOpen.value, closePrepEditor);

// 键盘调节时保留焦点。开始拖动技能等手势会阻止浏览器默认转焦，此时主动交还快捷键。
watchSyncEffect(() => {
  if (interactionSession.current) zoomSlider.value?.blur();
});

function closePrepEditor(): void {
  prepEditorOpen.value = false;
}

function togglePrepEditor(): void {
  prepEditorOpen.value = !prepEditorOpen.value;
  gaugeEditorOpen.value = false;
  if (prepEditorOpen.value) {
    prepDraft.value = props.prepFrames;
    void nextTick(() => {
      prepInput.value?.focus();
      prepInput.value?.select();
    });
  }
}

function applyPrepDraft(): void {
  if (!prepEditorOpen.value) return;
  const frames = Number(prepDraft.value);
  closePrepEditor();
  if (Number.isSafeInteger(frames) && frames >= 0 && !scenarioReadOnly.value) {
    emit('setPrepFrames', frames);
  }
}

function toggleGaugeEditor(event: Event): void {
  if (scenarioReadOnly.value) return;
  event.preventDefault();
  gaugeEditorOpen.value = !gaugeEditorOpen.value;
  prepEditorOpen.value = false;
  if (gaugeEditorOpen.value) void nextTick(() => gaugeInput.value?.select());
}

function applyGaugeDraft(): void {
  if (!gaugeEditorOpen.value) return;
  const value = Number(gaugeDraft.value);
  if (Number.isInteger(value) && value >= 0) emit('setUnifiedInitialGauge', value);
  gaugeEditorOpen.value = false;
}
</script>

<template>
  <div class="corner-controls">
    <div class="corner-button-row">
      <div class="initial-gauge-tool">
        <EaButton
          variant="ghost"
          size="sm"
          type="button"
          class="mini-tool-button"
          :class="{
            'is-gauge-custom': initialGaugeMode === 'custom',
          }"
          :title="t('timelineGrid.toolbar.initialGauge')"
          :aria-label="t('timelineGrid.toolbar.initialGauge')"
          :aria-expanded="gaugeEditorOpen"
          :disabled="scenarioReadOnly"
          aria-controls="timeline-initial-gauge-editor"
          @click="
            gaugeEditorOpen = false;
            prepEditorOpen = false;
            emit('cycleInitialGauge');
          "
          @contextmenu="toggleGaugeEditor"
          @keydown.shift.enter.prevent.stop="toggleGaugeEditor"
          :pressed="initialGaugeMode !== 'empty'"
        >
          <svg v-if="initialGaugeMode !== 'custom'" viewBox="0 0 24 24" aria-hidden="true">
            <path
              d="M13 2 4 14h7l-1 8L20 9h-7V2Z"
              :fill="initialGaugeMode === 'full' ? 'currentColor' : 'none'"
            />
          </svg>
          <svg v-else viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="7" width="16" height="10" rx="2" />
            <path d="M19 10h2v4h-2" />
            <path d="M7 10v4M11 10v4M15 10v4" stroke-width="1.75" />
          </svg>
          <span class="gauge-tool-value">{{ initialGaugeDisplayValue }}</span>
        </EaButton>
        <form
          v-if="gaugeEditorOpen"
          id="timeline-initial-gauge-editor"
          class="gauge-popover ea-floating-surface ea-compact-number-popover ea-compact-number-popover--energy"
          @submit.prevent="applyGaugeDraft"
        >
          <EaNumberInput
            ref="gaugeInput"
            v-model="gaugeDraft"
            compact
            :min="0"
            :step="1"
            :aria-label="t('timelineGrid.toolbar.initialGauge')"
            @blur="applyGaugeDraft"
          />
        </form>
      </div>
      <EaButton
        variant="ghost"
        size="sm"
        type="button"
        class="mini-tool-button mini-tool-button--text"
        :title="snapTitle"
        :aria-label="`${snapTitle}: ${snapLabel}`"
        @click="$emit('toggleSnapPrecision')"
      >
        <span class="snap-tool-value">{{ snapLabel }}</span>
      </EaButton>
      <div class="prep-tool">
        <EaButton
          variant="ghost"
          size="sm"
          type="button"
          class="mini-tool-button prep-tool-button"
          :title="`${t('timelineGrid.prep.title')}: ${prepFrames}f`"
          :aria-label="`${t('timelineGrid.prep.title')}: ${prepFrames}f`"
          :aria-expanded="prepEditorOpen"
          aria-controls="timeline-prep-editor"
          :disabled="scenarioReadOnly"
          @click.stop="togglePrepEditor"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v6l4 2" />
          </svg>
          <span>{{ prepFrames }}f</span>
        </EaButton>
        <form
          v-if="prepEditorOpen"
          id="timeline-prep-editor"
          class="prep-popover ea-floating-surface ea-compact-number-popover"
          @submit.prevent="applyPrepDraft"
          @pointerdown.stop
          @click.stop
        >
          <EaNumberInput
            ref="prepInput"
            v-model="prepDraft"
            compact
            :min="0"
            :step="1"
            :aria-label="t('timelineGrid.prep.setDurationTitle')"
            @blur="applyPrepDraft"
          />
          <span class="ea-compact-number-popover__unit">f</span>
        </form>
      </div>
    </div>

    <div class="zoom-row">
      <div class="zoom-info">
        <span>SCALE</span>
        <strong class="zoom-value">{{ zoomPercent }}%</strong>
      </div>
      <div class="zoom-slider-row">
        <EaButton
          variant="ghost"
          size="sm"
          icon-only
          type="button"
          class="zoom-step"
          aria-label="SCALE -"
          @click="emit('updateZoomPercent', stepTimelineZoomPercent(zoomPercent, -1))"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M19 13H5v-2h14v2z" />
          </svg>
        </EaButton>
        <input
          ref="zoomSlider"
          :value="timelineZoomPercentToSliderPosition(zoomPercent)"
          type="range"
          min="0"
          :max="TIMELINE_ZOOM_SLIDER_MAX"
          step="1"
          aria-label="SCALE"
          :aria-valuetext="`${zoomPercent}%`"
          @pointerup="zoomSlider?.blur()"
          @pointercancel="zoomSlider?.blur()"
          @dblclick.prevent.stop="emit('setZoomPercent', 100)"
          @input="
            emit(
              'setZoomPercent',
              timelineZoomSliderPositionToPercent(
                Number(($event.target as HTMLInputElement).value),
              ),
            )
          "
        />
        <EaButton
          variant="ghost"
          size="sm"
          icon-only
          type="button"
          class="zoom-step"
          aria-label="SCALE +"
          @click="emit('updateZoomPercent', stepTimelineZoomPercent(zoomPercent, 1))"
        >
          <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z" />
          </svg>
        </EaButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.corner-controls {
  display: flex;
  flex-direction: column;
  flex: none;
  width: 100%;
  gap: 4px;
  min-width: 0;
}

.corner-button-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 28px 46px;
  width: 100%;
  gap: 4px;
}

.mini-tool-button {
  min-width: 0;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 1px solid var(--ea-border-strong);
  border-radius: 3px;
  background: var(--ea-fill-input);
  color: var(--ea-fg-muted);
  cursor: pointer;
  transition:
    border-color 0.2s,
    background-color 0.2s,
    color 0.2s;
}

.mini-tool-button[aria-pressed='true'] {
  border-color: var(--ea-gold);
  background: color-mix(in srgb, var(--ea-gold) 10%, transparent);
  color: var(--ea-gold);
  box-shadow: none;
}

.initial-gauge-tool {
  position: relative;
  min-width: 0;
}

.prep-tool {
  position: relative;
  min-width: 0;
}

.prep-tool-button {
  width: 100%;
  gap: 2px;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.prep-tool-button svg {
  flex: none;
  width: 11px;
  height: 11px;
}

.prep-popover {
  position: absolute;
  z-index: 25;
  top: 24px;
  left: 0;
}

.initial-gauge-tool .mini-tool-button {
  width: 100%;
  gap: 5px;
}

.mini-tool-button.is-gauge-custom {
  border-style: dashed;
}

.mini-tool-button.is-gauge-custom[aria-pressed='true'] {
  border-color: #38bdf8;
  background: rgb(56 189 248 / 12%);
  color: #7dd3fc;
}

.gauge-popover {
  position: absolute;
  z-index: 20;
  top: 24px;
  left: 0;
}

.gauge-tool-value {
  overflow: hidden;
  font-size: 9px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mini-tool-button svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.mini-tool-button--text {
  color: var(--ea-gold);
}

.snap-tool-value {
  font-size: 9px;
  font-weight: bold;
  transform: scale(0.9);
}

.zoom-row {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.zoom-info,
.zoom-slider-row {
  display: flex;
  align-items: center;
}

.zoom-step {
  width: 10px;
  height: 10px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ea-fg, #f0f0f0);
  font: inherit;
  cursor: pointer;
  transition: color 0.2s;
}

.zoom-step.ea-button.ea-button--icon-only {
  width: 10px;
  min-width: 10px;
  height: 10px;
}

.zoom-info {
  justify-content: space-between;
  padding: 0 2px;
  width: 100%;
}

.zoom-value {
  color: var(--ea-gold);
  font-family: 'Roboto Mono', Consolas, monospace;
  font-size: 9px;
  font-weight: 700;
  opacity: 0.9;
}

.zoom-info > span {
  color: var(--ea-fg-faint);
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.5px;
}
.zoom-slider-row {
  width: 100%;
  gap: 4px;
  color: var(--ea-fg-muted);
  font-size: 11px;
  line-height: 1;
}

.zoom-slider-row input {
  min-width: 0;
  height: 2px;
  flex: 1 1 auto;
  margin: 2px;
  appearance: none;
  background: var(--ea-border-strong);
  outline: none;
  border-radius: 1px;
}

.zoom-slider-row input::-webkit-slider-thumb {
  appearance: none;
  width: 8px;
  height: 8px;
  background: var(--ea-gold);
  border-radius: 50%;
  cursor: pointer;
  border: 1px solid var(--ea-border-strong);
  box-shadow: 0 0 2px var(--ea-shadow);
  transition: transform 0.1s;
}
.zoom-slider-row input::-moz-range-thumb {
  width: 8px;
  height: 8px;
  background: var(--ea-gold);
  border-radius: 50%;
  cursor: pointer;
  border: none;
}
@media (hover: hover) and (pointer: fine) {
  .mini-tool-button:hover {
    border-color: var(--ea-border-strong);
    background: var(--ea-hover-fill);
    color: var(--ea-fg-secondary);
  }
  .zoom-step:hover {
    color: var(--ea-gold);
  }
  .mini-tool-button[aria-pressed='true']:hover {
    border-color: var(--ea-gold);
    background: color-mix(in srgb, var(--ea-gold) 10%, transparent);
    color: var(--ea-gold);
    box-shadow: none;
  }
  .mini-tool-button.is-gauge-custom[aria-pressed='true']:hover {
    border-color: #38bdf8;
    background: rgb(56 189 248 / 12%);
    color: #7dd3fc;
  }
}

html[data-theme='light'] .corner-controls .mini-tool-button.is-gauge-custom[aria-pressed='true'] {
  border-color: var(--ea-info);
  background: color-mix(in srgb, var(--ea-info) 8%, var(--ea-workbench-panel));
  color: var(--ea-info);
}

html[data-theme='light'] .zoom-info .zoom-value {
  color: var(--ea-primary-fg);
  opacity: 1;
}
</style>
