<script setup lang="ts">
import type { StatDetailRow } from './statDetailRows';

defineProps<{ rows: readonly StatDetailRow[] }>();
</script>

<template>
  <tr
    v-for="(row, index) in rows"
    :key="index"
    class="sub-row"
    :class="{ dim: row.dim, 'is-main': row.isMain, 'is-sub': row.isSecondary }"
  >
    <td class="label-cell" :class="`indent-${row.indent}`">{{ row.label }}</td>
    <td class="value-cell">{{ row.value }}</td>
  </tr>
</template>
<style scoped>
.label-cell {
  overflow-wrap: anywhere;
}
</style>
