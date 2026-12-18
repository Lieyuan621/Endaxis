<script setup lang="ts">
import { formatFrameSeconds } from '../timeFormatting';
import type { TimelineAxis } from '../timelineGeometry';
/** 悬停或选中来源技能时，在整个时间轴纵向显示其时间膨胀持续区间。 */
import { computed } from 'vue';
import type { TimelineTimeDilationBand } from '../../../core/projection/timelineDisplayTime';

const props = defineProps<{
  bands: readonly TimelineTimeDilationBand[];
  isSourceHighlighted: (castId: string) => boolean;
  axis: TimelineAxis;
  horizontalOffset: number;
}>();

const visibleBands = computed(() =>
  props.bands
    .filter(band => band.sourceCastId !== undefined && props.isSourceHighlighted(band.sourceCastId))
    .map(band => ({
      ...band,
      left: props.horizontalOffset + props.axis.x(band.startFrame),
      width: Math.max(1, props.axis.x(band.endFrame) - props.axis.x(band.startFrame)),
      duration: formatFrameSeconds(band.endFrame - band.startFrame, 'compact'),
    })),
);
</script>

<template>
  <div class="time-dilation-bands" aria-hidden="true">
    <span
      v-for="band in visibleBands"
      :key="`${band.kind}:${band.instanceId}`"
      class="time-dilation-band"
      :style="{ left: `${band.left}px`, width: `${band.width}px` }"
    >
      <span class="time-dilation-duration">{{ band.duration }}</span>
    </span>
  </div>
</template>

<style scoped>
.time-dilation-bands {
  position: absolute;
  z-index: 5;
  inset: 60px 0 0;
  overflow: hidden;
  pointer-events: none;
}

.time-dilation-band {
  position: absolute;
  top: 0;
  bottom: 0;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
  border-inline: 1px dashed rgba(255, 255, 255, 0.2);
  background: rgba(0, 0, 0, 0.3);
  box-shadow: inset 0 0 20px rgba(0, 0, 0, 0.5);
  animation: time-dilation-fade-in 0.2s ease-out;
}

.time-dilation-duration {
  color: rgba(255, 255, 255, 0.4);
  font:
    700 10px/1 'Roboto Mono',
    monospace;
  white-space: nowrap;
  text-shadow: 0 0 4px rgba(0, 0, 0, 0.8);
  user-select: none;
}

html[data-theme='light'] .time-dilation-band {
  border-inline-color: var(--ea-border-strong);
  background: color-mix(in srgb, var(--ea-accent) 10%, transparent);
  box-shadow: inset 0 0 20px var(--ea-shadow);
}

html[data-theme='light'] .time-dilation-duration {
  color: var(--ea-primary-fg);
  text-shadow: 0 0 4px var(--ea-workbench-panel);
}

@keyframes time-dilation-fade-in {
  from {
    opacity: 0;
  }
}
</style>
