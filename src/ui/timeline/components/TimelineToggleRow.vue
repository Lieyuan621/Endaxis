<script setup lang="ts">
import { EaButton } from '@/design-system';

defineProps<{
  label: string;
  checked: boolean;
  color?: string;
  tickWidth?: number;
}>();
</script>

<template>
  <EaButton
    class="header-more-check-row"
    :class="$slots.default ? 'header-more-tool-row' : 'header-more-check-row--compact'"
    :pressed="checked"
  >
    <slot />
    <span v-if="$slots.default" class="header-more-tool-row__label">{{ label }}</span>
    <svg
      :class="{ 'header-more-tool-row__check': $slots.default }"
      viewBox="0 0 16 16"
      :width="$slots.default ? 13 : 12"
      :height="$slots.default ? 13 : 12"
      fill="none"
      :stroke="
        color ??
        ($slots.default ? 'currentColor' : 'color-mix(in srgb, var(--ea-gold) 85%, transparent)')
      "
      stroke-width="1.5"
      aria-hidden="true"
    >
      <rect x="1" y="1" width="14" height="14" rx="2" />
      <polyline v-if="checked" points="3,8 6.5,11.5 13,4.5" :stroke-width="tickWidth" />
    </svg>
    <span v-if="!$slots.default">{{ label }}</span>
  </EaButton>
</template>
