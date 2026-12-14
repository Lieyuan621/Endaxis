<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import TimelinePanelHeader from '../components/TimelinePanelHeader.vue';
/** 连携冷却控制标记的实例级 Inspector。 */
import { interactionMarkerLabel } from './interactionMarkerLabel';
import { useI18n } from 'vue-i18n';
import { EaButton, EaNumberInput } from '../../../design-system/index';
import type { InteractionMarker } from '../../../core/project/scenarioMarkers';

const props = defineProps<{
  marker: InteractionMarker;
  maximumFrame: number;
  targetLabel: string;
  title: string;
}>();

const emit = defineEmits<{
  setFrame: [frame: number];
  remove: [];
}>();

const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n({ useScope: 'global' });

function commitFrame(value: number | undefined): void {
  const frame = Number(value);
  if (Number.isInteger(frame) && frame >= 0 && frame <= props.maximumFrame) {
    emit('setFrame', frame);
  }
}
</script>

<template>
  <section class="marker-inspector">
    <TimelinePanelHeader class="marker-header">{{ title }}</TimelinePanelHeader>

    <div class="scrollable-content">
      <section class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.inspector.sections.basic') }}</div>
        <div class="attribute-grid">
          <div class="form-group attribute-grid__wide">
            <span>{{ t('timeline.markerInspector.event') }}</span>
            <div class="ea-readonly-value">
              {{ t(`timeline.markerLabels.${interactionMarkerLabel(marker)}`) }}
            </div>
          </div>
          <div class="form-group attribute-grid__wide">
            <span>{{ t('timeline.markerInspector.target') }}</span>
            <div class="ea-readonly-value">{{ targetLabel }}</div>
          </div>
          <label class="form-group">
            <span>{{ t('timeline.inspector.labels.startFrame') }}</span>
            <EaNumberInput
              :disabled="scenarioReadOnly"
              size="sm"
              controls-position="right"
              :min="0"
              :max="maximumFrame"
              :step="1"
              :model-value="marker.frame"
              @change="commitFrame"
            />
          </label>
          <div class="form-group">
            <span>{{ t('timeline.inspector.labels.actionId') }}</span>
            <div class="ea-readonly-value">{{ marker.id }}</div>
          </div>
        </div>
        <small v-if="marker.kind === 'comboCooldownControl'" class="field-help">{{
          t('timeline.markerInspector.comboCooldownHint')
        }}</small>
      </section>

      <section class="section-container danger-section">
        <EaButton
          :disabled="scenarioReadOnly"
          variant="danger"
          size="sm"
          type="button"
          class="delete-button"
          @click="$emit('remove')"
        >
          {{ t('timeline.markerContext.deleteMarker') }}
        </EaButton>
      </section>
    </div>
  </section>
</template>

<style scoped src="./timelineMarkerInspector.css"></style>
