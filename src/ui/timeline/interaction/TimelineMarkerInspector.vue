<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import TimelinePanelHeader from '../components/TimelinePanelHeader.vue';
import type { TimelineItem, TimelineMarker } from './timelineItems';
import TimelineInspectorFrame from './TimelineInspectorFrame.vue';
import type { ConsumableDefinition } from '../../../core/game-data/consumableDefinition';
import { getConsumableGameDescription, getConsumableGameName } from '../../gameText';
import { useI18n } from 'vue-i18n';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import type { TrackIndex } from '../../../core/project/schema';
import {
  EaButton,
  EaNumberInput,
  EaSelect,
  type EaSelectValue,
} from '../../../design-system/index';
import type { CombatObjectView } from '../results/combatObjectView';
import CombatObjectOriginGraph from '../results/CombatObjectOriginGraph.vue';

const props = defineProps<{
  item: TimelineItem;
  marker: TimelineMarker;
  consumables: readonly ConsumableDefinition[];
  interaction?: { title: string; event: string; target: string };
  /** 已发布模拟中与当前闪避标记对应的实际执行事实；纯文本可直接选择复制。 */
  dodgeDiagnostics?: readonly string[];
  dodgeEffects?: readonly CombatReceiptEntry[];
  objects: CombatObjectView;
  buffLabel?: (buffId: string) => string;
  skillCastLabel?: (castId: string) => string | undefined;
  trackOptions: readonly { trackIndex: TrackIndex; label: string }[];
}>();

const emit = defineEmits<{
  setFrame: [frame: number];
  setConsumable: [id: string];
  setTrackIndex: [trackIndex: TrackIndex];
  setDirection: [direction: 'forward' | 'backward'];
  setDodgeMode: [mode: 'dodge' | 'perfectDodge'];
  setSuccessDelayFrames: [frames: number];
  remove: [];
}>();

const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n({ useScope: 'global' });

function commitTrackIndex(value: EaSelectValue | EaSelectValue[]): void {
  const selected = props.trackOptions.find(option => option.trackIndex === value);
  if (selected) emit('setTrackIndex', selected.trackIndex);
}

function commitConsumable(value: EaSelectValue | EaSelectValue[]) {
  if (typeof value === 'string') emit('setConsumable', value);
}

function commitDirection(value: EaSelectValue | EaSelectValue[]): void {
  if (value === 'forward' || value === 'backward') emit('setDirection', value);
}

function commitDodgeMode(value: EaSelectValue | EaSelectValue[]): void {
  if (value === 'dodge' || value === 'perfectDodge') emit('setDodgeMode', value);
}

function commitSuccessDelay(value: number | undefined): void {
  const frames = Number(value);
  if (Number.isInteger(frames) && frames >= 0) emit('setSuccessDelayFrames', frames);
}

function effectDetail(entry: CombatReceiptEntry): string {
  const data = entry.data;
  if (entry.event === 'BuffApplied' || entry.event === 'BuffStackChanged') {
    return typeof data?.buffId === 'string' ? (props.buffLabel?.(data.buffId) ?? data.buffId) : '';
  }
  if (entry.event === 'SpChanged' || entry.event === 'UltimateEnergyChanged') {
    return typeof data?.actualValue === 'number'
      ? `${data.actualValue >= 0 ? '+' : ''}${data.actualValue}`
      : '';
  }
  if (entry.event === 'TimeDilationStarted') {
    return typeof data?.durationSeconds === 'number' ? `${data.durationSeconds}s` : '';
  }
  if (entry.event === 'SkillStarted') {
    return typeof data?.castId === 'string' ? (props.skillCastLabel?.(data.castId) ?? '') : '';
  }
  return '';
}
</script>

<template>
  <section v-if="marker.kind === 'consumableUse'" class="consumable-inspector">
    <TimelinePanelHeader>{{ getConsumableGameName(marker.consumableId) }}</TimelinePanelHeader>
    <label>
      <span>{{ t('consumable.item') }}</span>
      <EaSelect
        size="sm"
        :disabled="scenarioReadOnly"
        :model-value="marker.consumableId"
        :options="
          consumables.map(item => ({ label: getConsumableGameName(item.id), value: item.id }))
        "
        @change="commitConsumable"
      />
    </label>
    <label>
      <span>{{ t('consumable.frame') }}</span>
      <TimelineInspectorFrame :item="item" @change="$emit('setFrame', $event)" />
    </label>
    <p>
      {{ getConsumableGameDescription(marker.consumableId) }}
    </p>
    <EaButton v-if="!scenarioReadOnly" size="sm" type="button" @click="$emit('remove')">
      {{ t('common.delete') }}
    </EaButton>
  </section>
  <section v-else class="marker-inspector">
    <TimelinePanelHeader class="marker-header">{{
      interaction?.title ??
      t(
        `timeline.markerLabels.${marker.kind === 'dodge' && marker.mode.kind === 'perfectDodge' ? 'perfectDodge' : marker.kind}`,
      )
    }}</TimelinePanelHeader>

    <div class="scrollable-content">
      <section class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.inspector.sections.basic') }}</div>
        <div class="attribute-grid">
          <div class="form-group attribute-grid__wide">
            <span>{{
              t(
                interaction
                  ? 'timeline.markerInspector.event'
                  : 'timeline.documentMarkerInspector.kind',
              )
            }}</span>
            <div class="ea-readonly-value">
              {{ interaction?.event ?? t(`timeline.markerLabels.${marker.kind}`) }}
            </div>
          </div>
          <div v-if="interaction" class="form-group attribute-grid__wide">
            <span>{{ t('timeline.markerInspector.target') }}</span>
            <div class="ea-readonly-value">{{ interaction.target }}</div>
          </div>
          <label class="form-group">
            <span>{{ t('timeline.inspector.labels.startFrame') }}</span>
            <TimelineInspectorFrame :item="item" @change="$emit('setFrame', $event)" />
          </label>
          <div
            v-if="marker.kind !== 'simulationStart' && marker.kind !== 'simulationEnd'"
            class="form-group"
          >
            <span>{{
              t(
                interaction
                  ? 'timeline.inspector.labels.actionId'
                  : 'timeline.documentMarkerInspector.markerId',
              )
            }}</span>
            <div class="ea-readonly-value">{{ marker.id }}</div>
          </div>
          <label
            v-if="marker.kind === 'controlSwitch' || marker.kind === 'dodge'"
            class="form-group attribute-grid__wide"
          >
            <span>{{ t('timeline.documentMarkerInspector.targetTrack') }}</span>
            <EaSelect
              :disabled="scenarioReadOnly"
              size="sm"
              :model-value="item.trackIndex"
              :options="
                trackOptions.map(option => ({ label: option.label, value: option.trackIndex }))
              "
              @change="commitTrackIndex"
            />
          </label>
          <label v-if="marker.kind === 'dodge'" class="form-group">
            <span>{{ t('timeline.documentMarkerInspector.direction') }}</span>
            <EaSelect
              :disabled="scenarioReadOnly"
              size="sm"
              :model-value="marker.direction"
              :options="[
                { label: t('timeline.documentMarkerInspector.forward'), value: 'forward' },
                { label: t('timeline.documentMarkerInspector.backward'), value: 'backward' },
              ]"
              @change="commitDirection"
            />
          </label>
          <label v-if="marker.kind === 'dodge'" class="form-group">
            <span>{{ t('timeline.documentMarkerInspector.dodgeResult') }}</span>
            <EaSelect
              :disabled="scenarioReadOnly"
              size="sm"
              :model-value="marker.mode.kind"
              :options="[
                { label: t('timeline.markerLabels.dodge'), value: 'dodge' },
                { label: t('timeline.markerLabels.perfectDodge'), value: 'perfectDodge' },
              ]"
              @change="commitDodgeMode"
            />
          </label>
          <label
            v-if="marker.kind === 'dodge' && marker.mode.kind === 'perfectDodge'"
            class="form-group attribute-grid__wide"
          >
            <span>{{ t('timeline.documentMarkerInspector.successDelayFrames') }}</span>
            <EaNumberInput
              :disabled="scenarioReadOnly"
              size="sm"
              controls-position="right"
              :min="0"
              :step="1"
              :model-value="marker.mode.successDelayFrames"
              @change="commitSuccessDelay"
            />
          </label>
        </div>
        <small v-if="marker.kind === 'comboCooldownControl'" class="field-help">{{
          t('timeline.markerInspector.comboCooldownHint')
        }}</small>
        <small v-else-if="!interaction" class="field-help">
          {{ t(`timeline.documentMarkerInspector.hints.${marker.kind}`) }}
        </small>
      </section>

      <section v-if="marker.kind === 'dodge'" class="section-container">
        <div class="panel-tag-mini">
          {{ t('timeline.documentMarkerInspector.simulationResult') }}
        </div>
        <div v-if="dodgeDiagnostics?.length" class="dodge-diagnostics">
          <div
            v-for="(diagnostic, index) in dodgeDiagnostics"
            :key="index"
            class="ea-readonly-value"
          >
            {{ diagnostic }}
          </div>
        </div>
        <div v-else class="ea-readonly-value">
          {{ t('timeline.documentMarkerInspector.results.noPublishedResult') }}
        </div>
      </section>

      <section v-if="marker.kind === 'dodge' && dodgeEffects?.length" class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.documentMarkerInspector.effects') }}</div>
        <div class="dodge-effects">
          <div v-for="effect in dodgeEffects" :key="effect.sequence" class="dodge-effect">
            <div class="dodge-effect__fact">
              {{ t('timeline.documentMarkerInspector.effectFrame', { frame: effect.frame }) }} ·
              {{ t(`timeline.documentMarkerInspector.effectEvents.${effect.event}`) }}
              <span v-if="effectDetail(effect)">{{ effectDetail(effect) }}</span>
            </div>
            <CombatObjectOriginGraph
              v-bind="objects"
              v-if="objects.origins.receipt(effect.sequence)"
              :sequence="effect.sequence"
            />
          </div>
        </div>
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

<style scoped>
.consumable-inspector {
  display: grid;
  gap: 12px;
  padding: var(--ea-space-4);
}

.consumable-inspector label {
  display: grid;
  gap: 5px;
}

.marker-header {
  margin: var(--ea-space-4) var(--ea-space-4) 0;
}

.marker-inspector {
  height: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  background: var(--ea-workbench-panel);
  color: var(--ea-fg);
}

.scrollable-content {
  min-height: 0;
  overflow: auto;
  padding-bottom: 12px;
}

.section-container {
  position: relative;
  margin-top: var(--ea-space-3);
  min-width: 0;
  padding: 12px;
  border-bottom: 1px solid var(--ea-border, #353a40);
}

.attribute-grid {
  min-width: 0;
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
  color: var(--ea-fg-secondary);
  font-size: 12px;
}

.field-help {
  display: block;
  margin-top: 9px;
  color: var(--ea-fg-muted);
  line-height: 1.45;
}

.danger-section {
  border-bottom: 0;
}

.delete-button {
  width: 100%;
}

.dodge-diagnostics {
  display: grid;
  gap: 6px;
  user-select: text;
}

.dodge-effects {
  display: grid;
  gap: 6px;
}

.dodge-effect {
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  background: rgb(255 255 255 / 4%);
}

.dodge-effect__fact {
  min-width: 0;
  overflow-wrap: anywhere;
  font-size: 12px;
  user-select: text;
}
</style>
