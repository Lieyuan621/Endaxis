<script setup lang="ts">
import { EaButton, EaExportIcon, EaImportIcon } from '@/design-system';
import { useI18n } from 'vue-i18n';
import { useTimelineEditorAccess } from '../timelineEditorAccess';
import type { TimelineProjectMenu } from '../useTimelineProjectMenu';
const props = defineProps<{ menu: TimelineProjectMenu; mobile?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const { projectReadOnly, scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n();
const files = [
  { action: 'open', label: 'common.load', title: 'timeline.header.loadTooltip' },
  {
    action: 'receive',
    label: props.mobile ? 'timeline.mobile.import' : 'common.receive',
    title: 'timeline.header.receiveTooltip',
  },
  { action: 'teamScreenshot', label: 'teamScan.title', title: undefined },
  { action: 'export', label: 'common.export', title: undefined },
] as const;
function run(action: (typeof files)[number]['action']) {
  emit('close');
  props.menu[action]();
}
</script>
<template>
  <EaButton
    v-for="{ action, label, title } in files"
    :key="action"
    size="sm"
    :class="
      mobile
        ? ['mobile-project-action', { 'mobile-project-action--wide': action === 'teamScreenshot' }]
        : [
            'header-more-action',
            'header-project-action',
            { 'header-project-action--wide': action === 'export' || action === 'teamScreenshot' },
          ]
    "
    :disabled="
      action === 'teamScreenshot' ? scenarioReadOnly : action !== 'export' && projectReadOnly
    "
    :title="!mobile && title ? t(title) : undefined"
    @click="run(action)"
  >
    <EaImportIcon v-if="action === 'open' || action === 'teamScreenshot'" :size="14" />
    <EaExportIcon v-else-if="action === 'export'" :size="14" />
    <svg
      v-else
      viewBox="0 0 24 24"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <polyline points="9 11 12 14 22 4" />
      <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
    </svg>
    <span>{{ t(label) }}</span>
  </EaButton>
</template>
