<script setup lang="ts">
import type { TimelineViewport } from '../useTimelineViewport';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { formatTimelineFrame } from '../timeFormatting';

const { scenarioReadOnly } = useTimelineEditorAccess();

defineProps<{
  kind: 'simulationStart' | 'simulationEnd' | 'cycleBoundary';
  label: string;
  frame: number;
  leftPx: number;
  viewport: TimelineViewport;
  selected?: boolean;
}>();
</script>

<template>
  <div
    class="timeline-marker boundary-line"
    :class="{ selected, 'is-read-only': scenarioReadOnly }"
    :data-boundary-kind="kind"
    :style="{
      left: `min(${leftPx}px, 100% - 1px)`,
      '--boundary-space': Math.max(0, viewport.endPx - leftPx) + 'px',
    }"
  >
    <div class="boundary-label">
      <span>{{ formatTimelineFrame(frame) }}</span>
      <b>{{ label }}</b>
    </div>
  </div>
</template>

<style scoped>
.boundary-line {
  --line-color: var(--boundary-color);
  --badge-text: #222;
  z-index: 12;
  box-sizing: border-box;
  user-select: none;
  position: absolute;
  top: var(--timeline-ruler-height);
  bottom: 0;
  width: 1px;
  background: var(--line-color);
  box-shadow: 0 0 6px var(--line-color);
  pointer-events: auto;
  cursor: ew-resize;
  touch-action: none;
  transition:
    background-color 0.1s,
    box-shadow 0.1s;
}
.boundary-line[data-boundary-kind='simulationStart'] {
  --boundary-color: #22cc44;
}
.boundary-line[data-boundary-kind='simulationEnd'] {
  --boundary-color: #cc2222;
  --badge-text: white;
}
.boundary-line[data-boundary-kind='cycleBoundary'] {
  --boundary-color: #d3adff;
}
.boundary-line.is-read-only {
  cursor: default;
}
.boundary-line::after {
  content: '';
  position: absolute;
  inset: 0 -5px;
}
.boundary-line:hover {
  width: 2px;
  background: color-mix(in srgb, var(--line-color) 72%, white);
  box-shadow: 0 0 8px var(--line-color);
}
.boundary-line.selected,
.boundary-line:focus-visible {
  --line-color: white;
  --badge-text: #222;
  z-index: 30;
  width: 2px;
  background: white;
  box-shadow:
    0 0 8px white,
    0 0 12px rgb(255 255 255 / 50%);
  outline: none;
}
.boundary-label {
  position: absolute;
  top: 0;
  left: 0;
  display: grid;
  width: max-content;
  transform: translateX(clamp(-100%, calc(var(--boundary-space) - 100%), 0px));
  justify-items: start;
  gap: 2px;
  font: 700 10px/1 monospace;
  pointer-events: none;
  white-space: nowrap;
}
.boundary-label > span,
.boundary-label > b {
  padding: 2px 4px;
}
.boundary-label > span {
  border-radius: 0 4px 4px 0;
  color: var(--badge-text);
  background: var(--line-color);
  box-shadow: 0 1px 3px rgb(0 0 0 / 30%);
}
.boundary-label > b {
  color: var(--line-color);
  text-shadow: 0 0 2px color-mix(in srgb, var(--line-color) 50%, transparent);
}

html[data-theme='light'] .boundary-line {
  --badge-text: var(--ea-on-accent);
  background: var(--line-color);
  box-shadow: none;
}
html[data-theme='light'] .boundary-line[data-boundary-kind='simulationStart'] {
  --boundary-color: var(--ea-success);
}
html[data-theme='light'] .boundary-line[data-boundary-kind='simulationEnd'] {
  --boundary-color: var(--ea-danger);
}
html[data-theme='light'] .boundary-line[data-boundary-kind='cycleBoundary'] {
  --boundary-color: var(--ea-purple);
}
html[data-theme='light'] .boundary-line.selected,
html[data-theme='light'] .boundary-line:focus-visible {
  --line-color: var(--ea-selection);
  box-shadow: var(--ea-focus-ring);
}
html[data-theme='light'] .boundary-label > span {
  box-shadow: none;
}
html[data-theme='light'] .boundary-label > b {
  text-shadow: none;
}
</style>
