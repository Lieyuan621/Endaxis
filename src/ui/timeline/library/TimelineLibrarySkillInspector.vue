<script setup lang="ts">
import TimelinePanelHeader from '../components/TimelinePanelHeader.vue';
import TimelineSkillIcon from '../components/TimelineSkillIcon.vue';
import type { LibrarySegment } from '../timelineSkillLabels';
import { useI18n } from 'vue-i18n';

defineProps<{
  name: string;
  icon: string;
  operatorName: string;
  typeLabel: string;
  skillGroupKey: string;
  durationFrames: number;
  segments: readonly LibrarySegment[];
}>();

const { t } = useI18n({ useScope: 'global' });
</script>

<template>
  <section class="properties-panel library-skill-inspector">
    <TimelinePanelHeader class="inset-header" :title="name">
      <TimelineSkillIcon v-if="icon" :src="icon" :size="26" />
      {{ name }}
    </TimelinePanelHeader>

    <div class="scrollable-content">
      <section class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.inspector.sections.basic') }}</div>
        <div class="attribute-grid">
          <div class="form-group attribute-grid__wide">
            <span>{{ t('timeline.libraryInspector.operator') }}</span>
            <div class="ea-readonly-value">{{ operatorName }}</div>
          </div>
          <div class="form-group">
            <span>{{ t('timeline.inspector.labels.sourceKind') }}</span>
            <div class="ea-readonly-value">
              {{ t('timeline.inspector.sourceKinds.operatorSkill') }}
            </div>
          </div>
          <div class="form-group">
            <span>{{ t('timeline.libraryInspector.operationType') }}</span>
            <div class="ea-readonly-value">{{ typeLabel }}</div>
          </div>
          <div class="form-group attribute-grid__wide">
            <span>{{ t('timeline.libraryInspector.skillGroupId') }}</span>
            <div class="ea-readonly-value ea-readonly-value--mono">{{ skillGroupKey }}</div>
          </div>
          <div class="form-group">
            <span>{{ t('timeline.libraryInspector.durationFrames') }}</span>
            <div class="ea-readonly-value">{{ durationFrames }}</div>
          </div>
        </div>
      </section>

      <section class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.libraryInspector.skillChain') }}</div>
        <div v-if="segments.length === 0" class="empty-hint">—</div>
        <ol v-else class="segment-list">
          <li
            v-for="(segment, index) in segments"
            :key="segment.id"
            :aria-current="segment.selected"
          >
            <span>{{ segment.segmentName ? segment.label : index + 1 }}</span>
            <strong :title="segment.segmentName">
              <TimelineSkillIcon v-if="segment.icon" :src="segment.icon" />
              {{ segment.segmentName ?? segment.label }}
            </strong>
          </li>
        </ol>
      </section>
    </div>
  </section>
</template>

<style scoped>
.properties-panel {
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--ea-workbench-panel);
  color: var(--ea-fg);
}

.inset-header {
  margin: var(--ea-space-4) var(--ea-space-4) 0;
}
.scrollable-content {
  min-height: 0;
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 12px;
  padding: 12px 14px 16px;
  overflow: auto;
  scrollbar-width: none;
}

.section-container {
  padding: 16px 10px 10px;
  border: 1px solid var(--ea-border-soft);
  background: var(--ea-fill-soft);
}

.panel-tag-mini {
  margin-bottom: 10px;
  color: var(--ea-fg-secondary);
  font-size: 11px;
  font-weight: 700;
}

.attribute-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.attribute-grid__wide {
  grid-column: 1 / -1;
}

.form-group {
  min-width: 0;
  display: grid;
  gap: 5px;
  color: var(--ea-fg-muted);
  font-size: 10px;
}

.segment-list {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.segment-list li {
  min-width: 0;
  display: grid;
  grid-template-columns: 22px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
}

.segment-list li > span {
  color: var(--ea-fg-muted);
  font:
    10px 'Roboto Mono',
    Consolas,
    monospace;
  text-align: right;
}

.segment-list strong {
  min-width: 0;
  overflow: hidden;
  color: var(--ea-fg-secondary);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.segment-list li[aria-current='true'] :is(strong, span) {
  color: var(--ea-primary-fg);
}

.empty-hint {
  color: var(--ea-fg-muted);
}
</style>
