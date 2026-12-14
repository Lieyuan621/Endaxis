<script setup lang="ts">
import type { Ref } from 'vue';

// 在浮层里读取坐标、滚动量和插槽内容，避免移动鼠标时重新渲染整条时间轴。
defineProps<{
  position:
    | { top: Readonly<Ref<number | null>> }
    | {
        left: Readonly<Ref<number | null>>;
        scrollTop: Readonly<Ref<number>>;
      };
}>();
</script>

<template>
  <template v-if="'top' in position">
    <div
      v-if="position.top.value !== null"
      class="mobile-guide"
      :style="{ top: `${position.top.value}px` }"
    >
      <div class="mobile-guide__panel" :class="{ 'is-below': position.top.value < 112 }">
        <slot />
      </div>
    </div>
  </template>
  <div
    v-else-if="position.left.value !== null"
    class="cursor-guide"
    :style="{ left: `${position.left.value}px` }"
  >
    <div
      class="cursor-guide__info"
      :style="{ transform: `translate3d(0, ${position.scrollTop.value + 4}px, 0)` }"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
.cursor-guide {
  position: absolute;
  top: 60px;
  bottom: 0;
  width: 1px;
  background: color-mix(in srgb, var(--ea-gold) 80%, transparent);
  box-shadow: 0 0 6px var(--ea-gold);
  z-index: 3000;
  pointer-events: none;
}

.cursor-guide__info {
  width: max-content;
  will-change: transform;
}
.mobile-guide {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 20;
  height: 1px;
  border-top: 1px solid color-mix(in srgb, var(--ea-gold) 82%, transparent);
  box-shadow: 0 0 6px color-mix(in srgb, var(--ea-gold) 55%, transparent);
  pointer-events: none;
}
.mobile-guide__panel {
  position: absolute;
  right: 6px;
  bottom: 5px;
  width: min(286px, calc(100vw - 66px));
}
.mobile-guide__panel.is-below {
  top: 5px;
  bottom: auto;
}
.mobile-guide__panel :deep(.timeline-cursor-guide-panel) {
  width: 100%;
  max-width: 100%;
}
.mobile-guide__panel :deep(.ea-close-button) {
  position: absolute;
  top: 4px;
  right: 4px;
  pointer-events: auto;
}
</style>
