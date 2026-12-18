<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { EaButton } from '@/design-system';
import type { Appearance } from '../../appearance/appearance';
import type { OperationKeycapMode } from '../timelineOperationMarkers';
import TimelineAppearanceIcon from './TimelineAppearanceIcon.vue';

defineProps<{
  keycapMode: OperationKeycapMode;
  locale: string;
  appearance: Appearance;
}>();
const emit = defineEmits<{
  setKeycapMode: [mode: OperationKeycapMode];
  setLocale: [locale: 'zh-CN' | 'en'];
  setAppearance: [appearance: Appearance];
}>();
const { t } = useI18n();
</script>

<template>
  <div class="header-more-mode-row">
    <span>{{ t('display.keycapMode') }}</span>
    <div class="header-more-segment" role="group" :aria-label="t('display.keycapMode')">
      <EaButton
        v-for="mode in ['keyboard', 'gamepad'] as const"
        :key="mode"
        :pressed="keycapMode === mode"
        @click="emit('setKeycapMode', mode)"
      >
        {{ mode === 'keyboard' ? t('display.keyboardKeycaps') : t('display.gamepadKeycaps') }}
      </EaButton>
    </div>
  </div>
  <div class="header-more-mode-row">
    <span>{{ t('common.language') }}</span>
    <div
      class="preference-choices"
      role="group"
      :aria-label="t('common.language')"
      :title="t('timeline.header.languageTooltip')"
    >
      <EaButton
        v-for="id in ['zh-CN', 'en'] as const"
        :key="id"
        size="sm"
        :title="id === 'zh-CN' ? t('locale.zhCN') : t('locale.en')"
        :pressed="locale === id"
        @click="emit('setLocale', id)"
      >
        {{ id === 'zh-CN' ? t('locale.zhCNShort') : t('locale.enShort') }}
      </EaButton>
    </div>
  </div>
  <div class="header-more-mode-row">
    <span>{{ t('common.appearance') }}</span>
    <div class="preference-choices" role="group" :aria-label="t('common.appearance')">
      <EaButton
        v-for="mode in ['light', 'dark'] as const"
        :key="mode"
        size="sm"
        icon-only
        :title="mode === 'light' ? t('common.appearanceLight') : t('common.appearanceDark')"
        :aria-label="mode === 'light' ? t('common.appearanceLight') : t('common.appearanceDark')"
        :pressed="appearance === mode"
        @click="emit('setAppearance', mode)"
      >
        <TimelineAppearanceIcon :mode="mode" />
      </EaButton>
    </div>
  </div>
</template>

<style scoped>
.header-more-mode-row {
  min-height: var(--preference-size, 28px);
}
.header-more-segment,
.preference-choices {
  width: var(--preference-width, auto);
}
.header-more-segment .ea-button {
  height: var(--preference-size, 24px);
}
.header-more-segment .ea-button[aria-pressed='true'] {
  background: var(--ea-selection-bg);
  color: var(--ea-selection-fg, var(--ea-selection-accent));
}
.preference-choices {
  display: inline-grid;
  grid-template-columns: repeat(2, minmax(28px, 1fr));
  gap: var(--ea-space-1);
}
.preference-choices .ea-button {
  width: 100%;
  min-width: 0;
  height: var(--preference-size, 28px);
  padding: 0;
  font-size: 11px;
  --ea-control-bg: var(--ea-fill-soft);
  --ea-control-border: var(--ea-border);
  --ea-control-fg: var(--ea-fg-secondary);
}
</style>
