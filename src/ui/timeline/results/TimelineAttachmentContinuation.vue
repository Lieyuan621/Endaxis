<script setup lang="ts">
defineProps<{
  width: number;
  height: number;
  color?: string;
  endColor?: string;
}>();
</script>

<template>
  <span
    class="attachment-continuation"
    :style="{
      '--distance': `${width}px`,
      '--end-color': endColor ?? 'currentColor',
      height: `${height}px`,
      color: color ?? 'var(--ea-fg-muted)',
    }"
    aria-hidden="true"
  >
    <span class="attachment-line"><span class="attachment-dashes"></span></span>
    <span
      class="attachment-particle"
      :class="{ 'changes-color': endColor && endColor !== color }"
    ></span>
  </span>
</template>

<style scoped>
.attachment-continuation {
  position: relative;
  z-index: 1;
  width: var(--distance);
  pointer-events: none;
  flex-shrink: 0;
}

.attachment-continuation::before,
.attachment-line,
.attachment-particle {
  position: absolute;
  top: 50%;
}

.attachment-continuation::before {
  content: '';
  inset-inline: -1px;
  height: 3px;
  margin-top: -0.5px;
  background: var(--ea-shadow);
  filter: blur(2px);
}

.attachment-line {
  inset-inline: -1px;
  height: 2px;
  margin-top: -1px;
  overflow: hidden;
}

/* 水平附着条只在合成层平移，不逐帧修改 SVG 路径。保持 10px 线段、5px 间隔和圆形端点。 */
.attachment-dashes {
  position: absolute;
  inset: 0 -15px 0 0;
  mask:
    linear-gradient(90deg, transparent 1px, black 1px 11px, transparent 11px),
    radial-gradient(circle at 1px 50%, black 0.6px, transparent 1.4px),
    radial-gradient(circle at 11px 50%, black 0.6px, transparent 1.4px);
  mask-size: 15px 100%;
}

.attachment-dashes::before {
  content: '';
  position: absolute;
  inset: 0 0 0 15px;
  transform: translateX(-15px);
  background: linear-gradient(
    90deg,
    color-mix(in srgb, currentColor 80%, transparent),
    var(--end-color)
  );
}

.attachment-particle {
  left: -2px;
  margin-top: -2px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
}

@media (prefers-reduced-motion: no-preference) {
  .attachment-dashes,
  .attachment-dashes::before {
    animation: attachment-flow 0.5s linear infinite;
  }
  /* 反向平移内层渐变，使附着转换前后的颜色始终对齐各自的时刻。 */
  .attachment-dashes::before {
    animation-direction: reverse;
  }
  .attachment-particle {
    animation: attachment-move 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }
  .attachment-particle.changes-color::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: var(--end-color);
    animation: attachment-color 1.5s cubic-bezier(0.4, 0, 0.2, 1) infinite;
  }
}

@keyframes attachment-flow {
  from {
    transform: translateX(-15px);
  }
  to {
    transform: translateX(0);
  }
}
@keyframes attachment-move {
  from {
    transform: translateX(0);
  }
  to {
    transform: translateX(var(--distance));
  }
}
@keyframes attachment-color {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}
</style>
