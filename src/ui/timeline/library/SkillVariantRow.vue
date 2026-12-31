<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { EaButton } from '@/design-system';
import TimelineSkillIcon from '../components/TimelineSkillIcon.vue';
import { useTimelineEditorAccess } from '../timelineEditorAccess';
import type { LibraryVariant } from '../timelineSkillLabels';

defineProps<{ variants: readonly LibraryVariant[] }>();
defineEmits<{ select: [entryKey: string] }>();
const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n();
</script>

<template>
  <div class="skill-variant-row" @click.stop>
    <EaButton
      v-for="variant in variants"
      :key="variant.entryKey"
      size="sm"
      class="skill-variant-button"
      :class="{ 'is-recommended': variant.recommended }"
      :disabled="scenarioReadOnly"
      :pressed="variant.selected"
      :aria-description="
        variant.recommended ? t('actionLibrary.hints.recommendedVariant') : undefined
      "
      @click="$emit('select', variant.entryKey)"
    >
      <TimelineSkillIcon v-if="variant.icon" :src="variant.icon" />
      {{ variant.label }}
    </EaButton>
  </div>
</template>

<style scoped>
.skill-variant-row {
  display: flex;
  gap: 4px;
}
.skill-variant-button.ea-button {
  --ea-control-bg: var(--ea-fill-soft);
  flex: 1 1 0;
  height: auto;
  min-height: var(--ea-control-height-sm);
  gap: 3px;
  padding: 3px 2px 3px 6px;
  white-space: normal;
  overflow-wrap: anywhere;
  line-height: 1.2;
}
.skill-variant-button:not(.is-recommended) {
  --ea-control-fg: var(--ea-fg-secondary);
}
</style>
