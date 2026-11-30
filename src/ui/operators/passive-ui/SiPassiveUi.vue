<script setup lang="ts">
import type { PassiveUiWidgetState } from './state';
import background from './si/bg.webp';
import ring from './si/ring.webp';
import frame from './si/frame.webp';

defineProps<PassiveUiWidgetState>();
</script>

<template>
  <span v-if="value > 0" class="si-hud" aria-hidden="true">
    <img :src="background" alt="" width="44" height="44" />
    <img :src="ring" alt="" width="32" height="32" />
    <img :src="frame" alt="" width="36" height="36" />
  </span>
</template>

<style scoped>
.si-hud {
  display: grid;
  width: 44px;
  height: 44px;
  place-items: center;
}
.si-hud > * {
  grid-area: 1 / 1;
}
</style>
