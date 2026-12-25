<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import TimelineMenuButton from './TimelineMenuButton.vue';
import type { SelectionCommand } from './timelineKeyboardShortcuts';
import { useTimelineShortcutLabel } from './timelineShortcutContext';
import { EaCopyIcon, EaDeleteIcon } from '@/design-system';

const props = defineProps<{ action: SelectionCommand; hideShortcut?: boolean }>();
const shortcutLabel = useTimelineShortcutLabel();
const shortcut = computed(() => (props.hideShortcut ? '' : shortcutLabel(props.action)));
const { t } = useI18n({ useScope: 'global' });
</script>

<template>
  <TimelineMenuButton :class="{ 'delete-item': action === 'delete' }">
    <span class="menu-icon" aria-hidden="true">
      <EaCopyIcon v-if="action === 'copy'" />
      <EaDeleteIcon v-else-if="action === 'delete'" size="16" />
      <svg v-else viewBox="0 0 24 24">
        <template v-if="action === 'cut'">
          <circle cx="6" cy="6" r="3" />
          <circle cx="6" cy="18" r="3" />
          <path d="m8 8 12 12M8 16 20 4" />
        </template>
        <template v-else-if="action === 'paste'">
          <rect x="8" y="2" width="8" height="4" rx="1" />
          <path d="M8 4H5v17h14V4h-3" />
        </template>
      </svg>
    </span>
    <span>{{ t(`common.${action}`) }}</span>
    <kbd v-if="shortcut" :title="shortcut">{{ shortcut }}</kbd>
  </TimelineMenuButton>
</template>

<style scoped>
kbd {
  max-width: min(48vw, 210px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.menu-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  flex: 0 0 20px;
}
svg {
  width: 16px;
  height: 16px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
</style>
