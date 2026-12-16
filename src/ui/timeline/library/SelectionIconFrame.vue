<script setup lang="ts">
import { getRarityColor } from '../../appearance/loadout';
import { computed } from 'vue';
import { getEquipmentLevelColor } from '../../progression';
import './selectionDialog.css';

const props = defineProps<{ rarity?: number; equipmentLevel?: number }>();
const borderColor = computed(() => {
  if (props.equipmentLevel !== undefined) return getEquipmentLevelColor(props.equipmentLevel);
  if (props.rarity === undefined || props.rarity === 6) return undefined;
  return getRarityColor(props.rarity);
});
</script>

<template>
  <div
    class="card-avatar-wrapper"
    :class="{ 'is-six-star': equipmentLevel === undefined && rarity === 6 }"
    :style="{ borderColor }"
  >
    <slot />
  </div>
</template>
