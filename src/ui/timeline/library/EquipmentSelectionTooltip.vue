<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import GameRichTextRenderer from '../../components/GameRichTextRenderer.vue';
import type { GearAffixPresentationRow } from './gearAffixPresentation';

defineProps<{
  name: string;
  affixRows: readonly GearAffixPresentationRow[];
  gearSetName?: string;
  gearSetDescription?: string;
}>();
const { t, locale } = useI18n();
</script>

<template>
  <div class="equipment-selection-preview">
    <div class="equipment-selection-preview__name">{{ name }}</div>
    <div v-if="affixRows.length" class="equipment-selection-preview__affixes">
      <div
        v-for="row in affixRows"
        :key="`eq_tip_${row.key}`"
        class="equipment-selection-preview__affix-row"
      >
        <svg
          v-if="row.marker === 'hollow-dot'"
          class="equipment-selection-preview__marker"
          viewBox="0 0 12 12"
          aria-hidden="true"
        >
          <circle cx="6" cy="6" r="3.25" fill="none" stroke="currentColor" stroke-width="1.5" />
        </svg>
        <img v-else class="equipment-selection-preview__icon" :src="row.src" loading="lazy" />
        <span class="equipment-selection-preview__label">{{ row.label }}</span>
        <strong class="equipment-selection-preview__value">{{ row.valueText }}</strong>
      </div>
    </div>
    <div v-if="gearSetName" class="equipment-selection-preview__set-bonus">
      <div class="equipment-selection-preview__set-heading">
        <span>{{ t('timelineGrid.equipmentDialog.setBonusTitle') }}</span>
        <strong>{{ gearSetName }}</strong>
      </div>
      <GameRichTextRenderer v-if="gearSetDescription" :text="gearSetDescription" :locale="locale" />
    </div>
  </div>
</template>

<style scoped>
:global(.equipment-selection-preview-popper) {
  max-width: min(440px, calc(100vw - 32px));
}

:global(html[data-theme='light'] .equipment-selection-preview__name) {
  border-bottom-color: var(--ea-border);
  color: var(--ea-fg);
}

:global(html[data-theme='light'] .equipment-selection-preview__label),
:global(html[data-theme='light'] .equipment-selection-preview__set-bonus) {
  color: var(--ea-fg-secondary);
}

:global(html[data-theme='light'] .equipment-selection-preview__marker) {
  color: var(--ea-fg-muted);
  filter: none;
}

:global(html[data-theme='light'] .equipment-selection-preview__set-heading span) {
  color: var(--ea-fg-muted);
}

:global(.equipment-selection-preview) {
  width: min(400px, calc(100vw - 64px));
  display: flex;
  flex-direction: column;
  gap: 10px;
  line-height: 1.5;
}

:global(.equipment-selection-preview__name) {
  padding: 2px 0 6px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.16);
  color: rgba(255, 255, 255, 0.96);
  font-size: 14px;
  font-weight: 700;
}

:global(.equipment-selection-preview__affixes) {
  min-width: 220px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

:global(.equipment-selection-preview__affix-row) {
  display: grid;
  grid-template-columns: 18px minmax(0, 1fr) auto;
  align-items: center;
  gap: 8px;
  min-height: 22px;
}

:global(.equipment-selection-preview__icon) {
  width: 18px;
  height: 18px;
  object-fit: contain;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45));
}

:global(.equipment-selection-preview__marker) {
  width: 12px;
  height: 12px;
  justify-self: center;
  color: rgba(255, 255, 255, 0.9);
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.45));
}

:global(.equipment-selection-preview__label) {
  overflow: hidden;
  color: rgba(255, 255, 255, 0.9);
  text-overflow: ellipsis;
  white-space: nowrap;
}

:global(.equipment-selection-preview__value) {
  color: #facc15;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

:global(.equipment-selection-preview__set-bonus) {
  padding-top: 9px;
  border-top: 1px solid rgba(45, 212, 191, 0.3);
  color: rgba(255, 255, 255, 0.88);
}

:global(.equipment-selection-preview__set-heading) {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 5px;
}

:global(.equipment-selection-preview__set-heading span) {
  color: rgba(255, 255, 255, 0.62);
  font-size: 12px;
}

:global(.equipment-selection-preview__set-heading strong) {
  color: #2dd4bf;
}

:global(html[data-theme='light'] .equipment-selection-preview__value) {
  color: var(--ea-gold-ink);
}

:global(html[data-theme='light'] .equipment-selection-preview__set-heading strong) {
  color: var(--ea-gear-accent-fg);
}

:global(html[data-theme='light'] .equipment-selection-preview__icon) {
  filter: brightness(0) opacity(0.72);
}
</style>
