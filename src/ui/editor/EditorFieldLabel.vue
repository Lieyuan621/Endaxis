<script setup lang="ts">
import EditorHelp from './EditorHelp.vue';
defineProps<{ label: string; help?: string }>();
</script>
<template>
  <span>{{ label }}<EditorHelp v-if="help" :text="help" /></span>
</template>
