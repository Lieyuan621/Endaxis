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

const visibleBands = computed(() => {
  const counts = new Map<string, number>();
  const visible = [];
  for (const { sourceCastId, startFrame, endFrame } of props.bands) {
    if (sourceCastId === undefined || !props.isSourceHighlighted(sourceCastId)) continue;
    // 拖过其他命中时，模拟会重新分配实例编号。按同次施放内的区间顺序复用遮罩，避免重播淡入。
    const index = counts.get(sourceCastId) ?? 0;
    counts.set(sourceCastId, index + 1);
    const start = props.axis.x(startFrame);
    visible.push({
      key: `${sourceCastId}:${index}`,
      left: props.horizontalOffset + start,
      width: Math.max(1, props.axis.x(endFrame) - start),
      duration: formatFrameSeconds(endFrame - startFrame, 'compact'),
    });
  }
  return visible;
});
</script>

<template>
  <div class="time-dilation-bands" aria-hidden="true">
    <span
      v-for="band in visibleBands"
      :key="band.key"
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
  inset: 60px 0 0;
  overflow: hidden;
  pointer-events: none;
}

.time-dilation-band {
  position: absolute;
  top: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.time-dilation-band::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 5;
  border-inline: 1px dashed rgba(255, 255, 255, 0.2);
  background: rgba(0, 0, 0, 0.3);
  box-shadow: inset 0 0 20px rgba(0, 0, 0, 0.5);
}

.time-dilation-duration {
  /* 只把读数放到轨道分隔线之上，色带仍在时间标记下方。 */
  z-index: 41;
  color: var(--ea-freeze-fg);
  text-shadow: 0 0 2px var(--ea-bg);
  font:
    700 11px/1 'Roboto Mono',
    monospace;
  white-space: nowrap;
  user-select: none;
}

html[data-theme='light'] .time-dilation-band::before {
  border-inline-color: var(--ea-freeze-edge);
  background: var(--ea-freeze-band);
  box-shadow: none;
}

@media (prefers-reduced-motion: no-preference) {
  .time-dilation-band::before,
  .time-dilation-duration {
    animation: time-dilation-fade-in 0.2s ease-out;
  }
}

@keyframes time-dilation-fade-in {
  from {
    opacity: 0;
  }
}
</style>
