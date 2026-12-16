<script setup lang="ts">
import type { TimelineAxis } from '../timelineGeometry';
/**
 * 干员轨道上的终结技能量曲线（对齐旧版 GaugeOverlay 的最终视觉）。
 * 曲线只在 50px 技能带内绘制：普通低透明折线 + 满能量双层高亮线，不画面积填充。
 */
import { computed } from 'vue';
import type { OperatorUltimateEnergyCurve } from '../../../core/projection/resourceCurves';

const props = defineProps<{
  curve: OperatorUltimateEnergyCurve | null;
  color: string;
  axis: TimelineAxis;
  durationFrames: number;
}>();

/** 旧版 GaugeOverlay 的 50px 曲线带。根容器外框 54px 并垂直居中，SVG 自身保持 50px。 */
const CHART_HEIGHT = 50;
const chart = computed(() => {
  const { curve, axis, durationFrames } = props;
  const fullSegments: { x1: number; x2: number }[] = [];
  const endX = axis.x(durationFrames);
  let path = '';
  if (curve && curve.maxValue > 0) {
    const points = curve.points;
    for (const [index, point] of points.entries()) {
      // 首次输入往往晚于准备期起点。首个状态向左延展，后续状态在变更帧垂直跳变。
      const frame = index === 0 ? Math.min(point.frame, -axis.prepFrames) : point.frame;
      const x = axis.x(frame);
      const ratio = Math.min(point.value / curve.maxValue, 1);
      const y = CHART_HEIGHT - ratio * CHART_HEIGHT;
      path += index === 0 ? `M ${x} ${y}` : ` H ${x} V ${y}`;
      if (ratio === 1) {
        const next = points[index + 1];
        const right = next ? axis.x(next.frame) : endX;
        if (right > x) fullSegments.push({ x1: x, x2: right });
      }
    }
    if (path) path += ` H ${endX}`;
  }
  return { path, fullSegments, endX };
});

/** 曲线身份为空时仍给 SVG filter 一个稳定 id；有曲线时按 operatorId 保持唯一。 */
const glowFilterId = computed(() => `glow-${props.curve?.operatorId ?? 'none'}`);
</script>

<template>
  <div class="track-gauge">
    <svg class="track-gauge-svg" :height="CHART_HEIGHT" :width="chart.endX">
      <defs v-if="curve !== null">
        <filter :id="glowFilterId" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.5" result="coloredBlur" />
          <feMerge>
            <feMergeNode in="coloredBlur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <path
        v-if="chart.path"
        :d="chart.path"
        fill="none"
        :stroke="color"
        stroke-width="1"
        stroke-opacity="0.4"
        stroke-linejoin="round"
        stroke-linecap="round"
        class="no-events"
      />

      <line
        v-for="(seg, index) in chart.fullSegments"
        :key="`full-${index}`"
        :x1="seg.x1"
        :y1="1"
        :x2="seg.x2"
        :y2="1"
        :stroke="color"
        class="full-gauge-line no-events"
      />

      <line
        v-for="(seg, index) in chart.fullSegments"
        :key="`glow-${index}`"
        :x1="seg.x1"
        :y1="1"
        :x2="seg.x2"
        :y2="1"
        :stroke="color"
        class="full-gauge-glow no-events"
        :filter="`url(#${glowFilterId})`"
      />
    </svg>
  </div>
</template>

<style scoped>
.track-gauge {
  position: absolute;
  top: 50%;
  left: 0;
  right: 0;
  height: 54px;
  transform: translateY(-50%);
  pointer-events: none;
  z-index: 1;
  overflow: visible;
}

.track-gauge-svg {
  display: block;
  overflow: visible;
}

.no-events {
  pointer-events: none !important;
}

.full-gauge-line {
  stroke-width: 2;
  stroke-linecap: round;
  transform: translateY(1px);
  will-change: opacity;
  animation: stroke-opacity 2s ease-in-out infinite alternate;
}

.full-gauge-glow {
  stroke-width: 2;
  filter: drop-shadow(0 0 6px currentColor);
  transform: translateY(1px);
  will-change: opacity, transform;
  animation: glow 2s ease-in-out infinite alternate;
}

@keyframes glow {
  0% {
    opacity: 0;
    transform: scaleY(1);
  }
  100% {
    opacity: 1;
    transform: scaleY(1.2);
  }
}

@keyframes stroke-opacity {
  0% {
    opacity: 0.85;
  }
  100% {
    opacity: 1;
  }
}
</style>
