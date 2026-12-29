<script setup lang="ts">
import { formatFrameSeconds } from '../timeFormatting';
import type { TimelineAxis } from '../timelineGeometry';
import type { TimelineViewport } from '../useTimelineViewport';
import { visibleComboBands } from './timelineBlockDisplay';
/** 复刻旧版轨道底边的连携窗口线；几何只读取运行时生命周期投影。 */
import { computed } from 'vue';
import { PROJECT_FPS } from '../../../core/project/schema';
import type { ComboWindowTimelineSegment } from '../../../core/projection/comboWindowTimelineViz';

const props = defineProps<{
  segments: readonly ComboWindowTimelineSegment[];
  axis: TimelineAxis;
  viewport: TimelineViewport;
  actionTop: number;
  label: string;
  lockedLabel: string;
  perfectLabel: string;
}>();

/** 旧版连携窗口固定使用连携技主题金色，不跟随干员属性色。 */
const COMBO_WINDOW_COLOR = 'var(--ea-gold-line, #fdd900)';
const ACTION_HEIGHT = 50;

const items = computed(() =>
  visibleComboBands(props.viewport.tracks, props.segments, props.axis.x).map(segment => {
    const durationFrames = Math.max(0, segment.endFrame - segment.startFrame);
    const left = props.axis.x(segment.startFrame);
    return {
      key: `${segment.operatorId}:${segment.sequence}:${segment.startFrame}`,
      locked: segment.locked,
      perfectTiming: segment.perfectTiming && !segment.locked,
      left,
      width: props.axis.x(segment.endFrame) - left,
      duration:
        durationFrames < PROJECT_FPS
          ? `${durationFrames}f`
          : formatFrameSeconds(durationFrames, 'compact'),
    };
  }),
);
</script>

<template>
  <div
    v-if="items.length > 0"
    class="combo-window-bar-layer"
    :style="{ top: `${actionTop + ACTION_HEIGHT}px` }"
  >
    <div
      v-for="item in items"
      :key="item.key"
      class="combo-window-bar"
      :class="{ 'perfect-timing-bar': item.perfectTiming }"
      :title="item.locked ? lockedLabel : item.perfectTiming ? perfectLabel : label"
      :style="{
        left: `${item.left}px`,
        width: `${item.width}px`,
        '--cw-color': item.locked
          ? `color-mix(in srgb, ${COMBO_WINDOW_COLOR} 55%, black)`
          : COMBO_WINDOW_COLOR,
      }"
    >
      <div class="cw-start-mark"></div>
      <div class="cw-line"></div>
      <div class="cw-end-mark"></div>
      <span class="cw-duration-text">{{ item.duration }}</span>
    </div>
  </div>
</template>

<style scoped>
.combo-window-bar-layer {
  position: absolute;
  right: 0;
  left: 0;
  height: 0;
  pointer-events: none;
  z-index: 10;
}

.combo-window-bar {
  position: absolute;
  bottom: 0;
  height: 2px;
  display: flex;
  align-items: center;
  transform: translateY(7px);
  pointer-events: auto;
}

.cw-start-mark,
.cw-end-mark {
  position: absolute;
  top: 50%;
  width: 1px;
  height: 8px;
  transform: translateY(-50%);
  background-color: var(--cw-color);
}

.cw-start-mark {
  left: 0;
}

.cw-end-mark {
  right: 0;
}

.cw-line {
  flex-grow: 1;
  height: 0;
  border-bottom: 2px dashed var(--cw-color);
}

.cw-duration-text {
  position: absolute;
  left: 0;
  top: 4px;
  color: var(--cw-color);
  font-size: 10px;
  font-weight: 700;
  line-height: 1;
  text-shadow: 0 1px 2px rgb(0 0 0 / 80%);
  white-space: nowrap;
}

.perfect-timing-bar .cw-line {
  height: 2px;
  border-bottom: none;
  background: var(--cw-color);
}

html[data-theme='light'] .cw-duration-text {
  color: var(--ea-gold-ink);
  text-shadow: 0 1px 2px var(--ea-workbench-main);
}
</style>
