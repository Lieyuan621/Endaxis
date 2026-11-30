<script setup lang="ts">
import type { PassiveUiWidgetState } from './state';
import background from './kay/overlay_bg.webp';
import energy1 from './kay/energy_1.webp';
import energy2 from './kay/energy_2.webp';
import energy3 from './kay/energy_3.webp';
import weapon1 from './kay/weapon_1.webp';
import weapon2 from './kay/weapon_2.webp';
import weapon3 from './kay/weapon_3.webp';

defineProps<PassiveUiWidgetState>();

// OverlayInfoNodeSweetPie 的中心锚点，Unity 的 Y 轴向上。
const energy = [
  { src: energy1, x: 4, y: 10 },
  { src: energy2, x: 4, y: -4 },
  { src: energy3, x: -9, y: 5 },
];
const weapons = [
  { src: weapon1, x: -14, y: 15 },
  { src: weapon2, x: 14, y: 7 },
  { src: weapon3, x: -7, y: -12 },
];
</script>
<template>
  <span class="kay-hud" aria-hidden="true">
    <img :src="background" alt="" style="left: 32.25px; top: 34.75px" />
    <img
      v-for="part in [...energy.slice(0, value), ...weapons.slice(0, points)]"
      :key="part.src"
      :src="part.src"
      :style="{ left: 32 + part.x + 'px', top: 32 - part.y + 'px' }"
      alt=""
    />
  </span>
</template>
<style scoped>
.kay-hud {
  position: relative;
  display: block;
  width: 64px;
  height: 64px;
}
.kay-hud img {
  position: absolute;
  transform: translate(-50%, -50%);
  max-width: none;
}
</style>
