<script setup lang="ts">
defineProps<{ src: string; size?: number }>();
</script>

<template>
  <img
    :src="src"
    :width="size ?? 20"
    :height="size ?? 20"
    alt=""
    draggable="false"
    class="skill-icon"
  />
</template>

<style scoped>
.skill-icon {
  flex: none;
  object-fit: contain;
  vertical-align: middle;
  pointer-events: none;
  -webkit-user-drag: none;
}
html[data-theme='light'] .skill-icon {
  filter: brightness(0) opacity(0.76);
}
</style>
