<script setup lang="ts">
import { computed, ref } from 'vue';
import { EaDialog, EaTabs } from '../../../design-system/index';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import { useI18n } from 'vue-i18n';

import type { LoadoutSection } from './useTimelineLoadoutEditor';

const props = defineProps<{
  section?: LoadoutSection;
  operatorName: string;
  hasWeapon: boolean;
  hasGear: boolean;
}>();

const emit = defineEmits<{
  close: [];
}>();

const { t } = useI18n({ useScope: 'global' });
const tabs = [
  { key: 'operator', labelKey: 'timeline.operatorTab' },
  { key: 'weapon', labelKey: 'timeline.weaponTab' },
  { key: 'gear', labelKey: 'timeline.gearTab' },
] as const;

const tabItems = computed(() =>
  tabs.map(tab => ({
    value: tab.key,
    label: t(tab.labelKey),
    disabled: tabDisabled(tab.key),
    id: `loadout-build-tab-${tab.key}`,
    panelId: `loadout-build-panel-${tab.key}`,
  })),
);

function tabDisabled(tab: LoadoutSection): boolean {
  return (tab === 'weapon' && !props.hasWeapon) || (tab === 'gear' && !props.hasGear);
}

const activeTab = ref<LoadoutSection>('operator');
const currentTab = computed(() => (tabDisabled(activeTab.value) ? 'operator' : activeTab.value));

function selectTab(tab: string, event: MouseEvent | KeyboardEvent): void {
  if (tab !== 'operator' && tab !== 'weapon' && tab !== 'gear') return;
  if (tabDisabled(tab) || tab === currentTab.value) return;
  (event.currentTarget as HTMLElement).closest('.el-dialog__body')?.scrollTo(0, 0);
  activeTab.value = tab;
}
</script>

<template>
  <slot v-if="section" :name="section" />
  <InputRegionBoundary v-else label="loadout-build" active modal>
    <EaDialog
      model-value
      :title="`${t('actionLibrary.section.operatorStatusAdjust')} · ${operatorName}`"
      width="920px"
      class="loadout-build-dialog"
      scroll-mode="body"
      append-to-body
      align-center
      @update:model-value="!$event && emit('close')"
    >
      <div class="loadout-build-tabbar">
        <EaTabs
          :tabs="tabItems"
          :model-value="currentTab"
          :label="t('actionLibrary.section.operatorStatusAdjust')"
          @update:model-value="selectTab"
        />
      </div>
      <section
        :id="`loadout-build-panel-${currentTab}`"
        :key="currentTab"
        class="loadout-build-content"
        :class="`loadout-build-content--${currentTab}`"
        role="tabpanel"
        :aria-labelledby="`loadout-build-tab-${currentTab}`"
      >
        <slot :name="currentTab" />
      </section>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style>
.loadout-build-dialog {
  max-width: calc(100vw - 24px);
  min-height: min(720px, calc(100dvh - 32px));
}

.loadout-build-dialog .el-dialog__body {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.loadout-build-content,
.loadout-build-dialog .build-dialog-surface {
  display: flex;
  flex: 1 0 auto;
  flex-direction: column;
}

.loadout-build-content {
  width: 100%;
  box-sizing: border-box;
}

.loadout-build-dialog .build-dialog-surface {
  gap: 12px;
}

.loadout-build-dialog .build-dialog-surface .build-dialog-surface__footer {
  margin-top: auto;
}

.loadout-build-tabbar {
  position: sticky;
  z-index: 2;
  top: calc(-1 * var(--ea-dialog-padding-y));
  margin: calc(-1 * var(--ea-dialog-padding-y)) 0 12px;
  padding: var(--ea-dialog-padding-y) 0 4px;
  background: var(--ea-dialog-bg);
}

.loadout-build-content--operator,
.loadout-build-content--weapon {
  max-width: 760px;
  margin-inline: auto;
}

.loadout-build-content {
  animation: loadout-build-page-enter 170ms ease-out;
}

@keyframes loadout-build-page-enter {
  from {
    opacity: 0;
    transform: translateY(4px);
  }

  to {
    opacity: 1;
    transform: translateY(0);
  }
}

/* Compact embedded controls; the shared window supplies the surrounding space. */
.loadout-build-dialog .operator-build-dialog .layout {
  gap: 12px;
  --portrait-size: 140px;
}

.loadout-build-dialog .operator-build-dialog .header {
  gap: 14px;
}

.loadout-build-dialog .operator-build-dialog .header-info {
  gap: 6px;
}

.loadout-build-dialog .operator-build-dialog .section {
  padding: 12px;
}

.loadout-build-dialog .operator-build-dialog .section-title {
  margin-bottom: 8px;
}

.loadout-build-dialog .operator-build-dialog .talent-row {
  padding-block: 5px;
}

.loadout-build-dialog .operator-build-dialog .skill-icon-frame {
  width: 58px;
  height: 58px;
}

.loadout-build-dialog .gear-loadout-dialog .loadout-layout {
  gap: 12px;
}

.loadout-build-dialog .gear-loadout-dialog .gear-slot-card {
  min-height: 0;
  gap: 6px;
  padding: 12px;
}

.loadout-build-dialog .gear-loadout-dialog .gear-slot-card.is-empty {
  min-height: 190px;
}

.loadout-build-dialog .gear-loadout-dialog .stat-list {
  margin-top: 4px;
  gap: 3px;
}

.loadout-build-dialog .gear-loadout-dialog .refine-row {
  min-height: 24px;
}

.loadout-build-dialog .gear-loadout-dialog .gear-set-bonus-panel {
  gap: 6px;
  padding: 10px 12px;
}

@media (min-width: 769px) {
  .loadout-build-content--operator,
  .loadout-build-content--weapon {
    max-width: none;
  }

  .loadout-build-dialog .armory-build-layout {
    gap: 12px;
  }
  .loadout-build-dialog .armory-build-layout .header {
    display: grid;
    grid-template-columns: var(--portrait-size) minmax(0, 1fr);
    align-items: center;
    gap: 14px;
    padding: 10px;
    border: 1px solid var(--ea-border-soft);
    background: var(--armory-header-bg, var(--ea-fill-soft));
  }
  .loadout-build-dialog .armory-build-layout .header-info {
    min-width: 0;
    min-height: var(--portrait-size);
    gap: 8px;
  }
  .loadout-build-dialog .armory-build-layout .potential-row {
    margin-top: auto;
    margin-bottom: 4px;
  }
  .loadout-build-dialog .armory-build-layout .name-row {
    flex-wrap: wrap;
  }
  .loadout-build-dialog .operator-build-dialog .layout {
    --portrait-size: 150px;
    display: grid;
    grid-template-columns: 380px minmax(0, 1fr);
    grid-template-rows: minmax(220px, auto) auto minmax(180px, auto);
    margin-block: auto;
  }
  .loadout-build-dialog .operator-build-dialog .header {
    grid-column: 1;
    grid-row: 1;
    gap: 10px;
    padding: 12px;
  }
  .loadout-build-dialog .operator-build-dialog .header-info {
    justify-content: flex-start;
  }
  .loadout-build-dialog .operator-build-dialog .name-row {
    gap: 2px 6px;
  }

  .loadout-build-dialog .operator-build-dialog .name {
    font-size: 20px;
  }

  .loadout-build-dialog .operator-build-dialog .stars {
    white-space: nowrap;
  }

  .loadout-build-dialog .operator-build-dialog .tags {
    gap: 4px;
  }

  .loadout-build-dialog .operator-build-dialog .tag {
    padding-inline: 6px;
  }

  .loadout-build-dialog .operator-build-dialog .operator-skills-section {
    grid-column: 1 / -1;
    grid-row: 3;
    display: grid;
    grid-template-rows: auto 1fr;
  }

  .loadout-build-dialog .operator-build-dialog .skills-row {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    width: 100%;
    align-self: center;
    gap: 12px;
  }

  .loadout-build-dialog .operator-build-dialog .operator-skill-card {
    min-width: 0;
  }

  .loadout-build-dialog .operator-build-dialog .build-progression-bar {
    grid-column: 1 / -1;
    grid-row: 2;
  }

  .loadout-build-dialog .operator-build-dialog .operator-talents-section {
    grid-column: 2;
    grid-row: 1;
    display: flex;
    flex-direction: column;
  }

  .loadout-build-dialog .operator-build-dialog .operator-talents-section .section-title {
    margin-bottom: 6px;
  }

  .loadout-build-dialog .operator-build-dialog .talent-row {
    min-width: 0;
    min-height: 52px;
    flex: 1 0 auto;
    justify-content: space-between;
    gap: 12px;
    padding: 6px 0;
  }

  .loadout-build-dialog .operator-build-dialog .talent-nodes {
    max-width: 100%;
  }

  .loadout-build-dialog .operator-build-dialog .talent-info {
    flex-direction: row;
    align-items: baseline;
    gap: 8px;
  }

  .loadout-build-dialog .operator-build-dialog .talent-chain {
    width: 12px;
  }

  .loadout-build-dialog .weapon-build-dialog .section {
    padding: 12px;
  }

  .loadout-build-dialog .weapon-build-dialog .section-title {
    margin-bottom: 8px;
  }

  .loadout-build-dialog .weapon-build-dialog .skill-row {
    gap: 6px;
    padding-block: 7px;
  }
}

@media (min-width: 769px) and (max-width: 980px) {
  .loadout-build-dialog .operator-build-dialog .layout {
    --portrait-size: 112px;
    grid-template-columns: 280px minmax(0, 1fr);
  }

  .loadout-build-dialog .operator-build-dialog .potential-row {
    gap: 4px;
  }

  .loadout-build-dialog .operator-build-dialog .potential-row .section-label {
    white-space: nowrap;
  }

  .loadout-build-dialog .operator-build-dialog .diamonds {
    gap: 6px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .loadout-build-content {
    animation: none;
  }
}
</style>
