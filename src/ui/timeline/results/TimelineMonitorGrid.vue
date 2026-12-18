<script setup lang="ts">
import type { TimelineAxis } from '../timelineGeometry';
/** 监控区各行共用的时间背景。 */
import { computed } from 'vue';

import { useMonitorScroll } from './monitorScroll';
const vMonitorScroll = useMonitorScroll();

const props = defineProps<{
  width: number;
  durationFrames: number;
  axis: TimelineAxis;

  trackHeaderWidth: number;
}>();

const GRID_LINE_FRAME_STEP = 150;

function pointX(frame: number): number {
  return props.trackHeaderWidth + props.axis.monitorX(frame);
}

const gridLines = computed(() => {
  const lines: { frame: number; x: number }[] = [];
  for (let frame = 0; frame <= Math.max(0, props.durationFrames); frame += GRID_LINE_FRAME_STEP) {
    lines.push({ frame, x: pointX(frame) });
  }
  return lines;
});

const prepStartX = computed(() => pointX(-props.axis.prepFrames));
const zeroX = computed(() => pointX(0));
</script>

<template>
  <svg
    class="monitor-grid"
    :width="width"
    height="100%"
    :viewBox="`0 0 ${Math.max(1, width)} 100`"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <g v-monitor-scroll>
      <rect
        v-if="axis.prepFrames > 0"
        :x="prepStartX"
        y="0"
        :width="Math.max(0, zeroX - prepStartX)"
        height="100"
        class="monitor-grid__prep"
      />
      <line
        v-for="line in gridLines"
        :key="line.frame"
        :x1="line.x"
        y1="0"
        :x2="line.x"
        y2="100"
        class="monitor-grid__line"
      />
      <line
        v-if="axis.prepFrames > 0"
        :x1="zeroX"
        y1="0"
        :x2="zeroX"
        y2="100"
        class="monitor-grid__zero"
      />
    </g>
  </svg>
</template>

<style scoped>
.monitor-grid {
  position: absolute;
  z-index: 0;
  inset: 0;
  display: block;
  overflow: hidden;
  pointer-events: none;
}

.monitor-grid__prep {
  fill: var(--ea-prep-fill);
}

.monitor-grid__line {
  stroke: #333;
  stroke-width: 1;
  stroke-dasharray: 2;
  vector-effect: non-scaling-stroke;
}

.monitor-grid__zero {
  stroke: rgb(255 255 255 / 38%);
  stroke-width: 2;
  vector-effect: non-scaling-stroke;
}

html[data-theme='light'] .monitor-grid__line {
  stroke: var(--ea-grid-line);
}

html[data-theme='light'] .monitor-grid__zero {
  stroke: var(--ea-mark-strong);
}
</style>
