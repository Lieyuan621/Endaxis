<script setup lang="ts">
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import { EaDialog } from '../../../design-system/index';

defineProps<{
  embedded?: boolean;
  width: string;
  panelClass: string;
}>();

const emit = defineEmits<{ close: [] }>();
</script>

<template>
  <div v-if="embedded" class="build-dialog-surface" :class="panelClass">
    <slot />
    <div class="build-dialog-surface__footer"><slot name="footer" /></div>
  </div>
  <InputRegionBoundary v-else label="build-dialog" active modal>
    <EaDialog
      model-value
      :width="width"
      append-to-body
      align-center
      :class="panelClass"
      @update:model-value="!$event && emit('close')"
    >
      <slot />
      <template #footer><slot name="footer" /></template>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.build-dialog-surface__footer {
  margin-top: 20px;
  border-top: 1px solid var(--ea-dialog-divider);
}
</style>
