<script setup lang="ts">
import { EaDialog } from '../../../design-system/index';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import { computed } from 'vue';
import { SKILL_SHORTCUTS } from './timelineKeyboardShortcuts';
import { useI18n } from 'vue-i18n';

defineProps<{ visible: boolean }>();
defineEmits<{ 'update:visible': [visible: boolean] }>();
const { t } = useI18n({ useScope: 'global' });

const sections = computed(() => {
  const shortcut = (name: string) => [
    t(`timeline.shortcuts.keys.${name}`),
    t(`timeline.shortcuts.items.${name}`),
  ];
  return [
    {
      title: t('timeline.shortcuts.sections.tracksSkills'),
      hint: t('timeline.shortcuts.cycleHint'),
      items: [
        ['F1 – F4', t('timeline.shortcuts.items.selectTrack')],
        ['Tab / Shift + Tab', t('timeline.shortcuts.items.cycleOperatorTrack')],
        ...SKILL_SHORTCUTS.map((skill, index) => [
          String(index + 1),
          t('timeline.shortcuts.items.placeSkill', {
            skill: t(`hitEditor.skillTypes.${skill === 'plungingAttack' ? 'dive' : skill}`),
          }),
        ]),
        shortcut('cancelPlace'),
      ],
    },
    {
      title: t('timeline.shortcuts.sections.edit'),
      items: [
        'undo',
        'redo',
        'copy',
        'cut',
        'selectTrackContents',
        'paste',
        'delete',
        'nudgeLeft',
        'nudgeRight',
      ].map(shortcut),
    },
    {
      title: t('timeline.shortcuts.sections.tools'),
      items: [
        'cursorGuide',
        'boxSelect',
        'multiSelect',
        'panTimeline',
        'snapPrecision',
        'connectionTool',
        'snapToAction',
        'alignToAction',
      ].map(shortcut),
    },
  ];
});
</script>

<template>
  <InputRegionBoundary label="TimelineShortcutHelpDialog" :active="visible" modal>
    <EaDialog
      :model-value="visible"
      :title="t('timeline.shortcuts.dialogTitle')"
      width="min(720px, 90vw)"
      append-to-body
      class="timeline-shortcuts-dialog"
      @update:model-value="$emit('update:visible', $event)"
    >
      <div class="shortcut-sections">
        <section v-for="section in sections" :key="section.title">
          <h3>{{ section.title }}</h3>
          <div class="shortcut-items">
            <div v-for="item in section.items" :key="item[0]" class="shortcut-row">
              <kbd>{{ item[0] }}</kbd>
              <span>{{ item[1] }}</span>
            </div>
          </div>
          <p v-if="section.hint" class="shortcut-hint">{{ section.hint }}</p>
        </section>
      </div>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.shortcut-sections {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.shortcut-sections section {
  min-width: 0;
  padding: 12px;
  border: 1px solid var(--ea-border-soft);
  background: var(--ea-fill-soft);
}
.shortcut-sections section:last-child {
  grid-column: 1 / -1;
}
.shortcut-sections section:last-child .shortcut-items {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  column-gap: 14px;
}
.shortcut-sections h3 {
  margin: 0 0 12px;
  color: var(--ea-fg);
  font-size: 13px;
}
.shortcut-hint {
  margin: var(--ea-space-2) 0 0;
  color: var(--ea-fg-secondary);
  font-size: 12px;
  line-height: 1.5;
}
.shortcut-row {
  display: grid;
  grid-template-columns: 132px minmax(0, 1fr);
  align-items: start;
  gap: 8px;
  padding: 5px 0;
  color: var(--ea-fg-secondary);
  font-size: 12px;
}
kbd {
  box-sizing: border-box;
  justify-self: start;
  max-width: 100%;
  padding: 2px 5px;
  border: 1px solid var(--ea-border);
  border-bottom-width: 2px;
  background: var(--ea-fill-input, #111);
  color: var(--ea-gold);
  font-family: 'Roboto Mono', Consolas, monospace;
}
@media (max-width: 760px) {
  .shortcut-sections {
    grid-template-columns: 1fr;
  }
  .shortcut-sections section:last-child .shortcut-items {
    grid-template-columns: 1fr;
  }
}
</style>
