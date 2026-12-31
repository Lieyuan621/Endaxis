<script setup lang="ts">
import { formatFrameSeconds } from '../timeFormatting';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import TimelineInspectorFrame from './TimelineInspectorFrame.vue';
import type { TimelineItem } from './timelineItems';
import TimelinePanelHeader from '../components/TimelinePanelHeader.vue';
import TimelineSkillIcon from '../components/TimelineSkillIcon.vue';
import type { TimelineSkillSegmentDisplay } from '../timelineSkillLabels';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  EaButton,
  EaCheckbox,
  EaChevronIcon,
  EaCloseIcon,
  EaColorPicker,
  EaDiceIcon,
  EaDeleteIcon,
  EaNumberInput,
  EaPlusIcon,
  EaSelect,
} from '../../../design-system/index';
import type { SkillDefinition } from '../../../core/game-data/operatorDefinition';
import type { SkillCastDocument } from '../../../core/project/schema';
import {
  connectionPorts,
  connectionPortI18nKey,
  isTimelineConnectionPort,
  type TimelineConnectionPort,
  type UpdateTimelineConnectionInput,
} from './timelineConnections';
import type { SkillCastPresentationChange } from './timelineDocumentCommands';

const isDev = import.meta.env.DEV;

interface InspectorConnection {
  readonly id: string;
  readonly outgoing: boolean;
  readonly otherLabel: string;
  readonly fromPort: TimelineConnectionPort;
  readonly toPort: TimelineConnectionPort;
}

const props = defineProps<{
  cast: SkillCastDocument | null;
  label: string;
  segment?: TimelineSkillSegmentDisplay;
  currentDefinition: SkillDefinition | null;
  skillLevel: number;
  item: TimelineItem | null;
  connections: readonly InspectorConnection[];
  connectionDragging: boolean;
  /** 后续成员仅展示已发布的实际输入帧，不允许写入独立开始帧。 */
  actualStartFrame?: number;
  /** 已发布模拟结果中的块宽，包含起跳等复合输入阶段及时间膨胀。 */
  actualDurationFrames?: number;
  grouped?: boolean;
}>();

const emit = defineEmits<{
  setInitialBlackboard: [value: Readonly<Record<string, number>>];
  setRandomSeed: [seed: number | null];
  rollRandomSeed: [];
  setFrame: [frame: number];
  setPresentation: [change: SkillCastPresentationChange];
  beginConnection: [];
  removeConnection: [connectionId: string];
  updateConnection: [connectionId: string, patch: UpdateTimelineConnectionInput];
  dissolveGroup: [];
  editGraph: [];
  executionTrace: [];
}>();

const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n({ useScope: 'global' });
const endpoints = [
  { field: 'fromPort', label: 'propertiesPanel.connections.outPort' },
  { field: 'toPort', label: 'propertiesPanel.connections.inPort' },
] as const;
const portOptions = computed(() =>
  connectionPorts.map(value => ({ value, label: t(connectionPortI18nKey(value)) })),
);

function setPort(id: string, field: 'fromPort' | 'toPort', value: unknown): void {
  if (isTimelineConnectionPort(value)) emit('updateConnection', id, { [field]: value });
}

function atSkillLevel(value: number | readonly number[] | undefined) {
  return typeof value === 'number' ? value : value?.[props.skillLevel - 1];
}
const skillDetails = computed(() => {
  const skill = props.currentDefinition;
  if (!skill) return [];
  const rows: { label: string; value: number | string }[] = [
    {
      label: t('timeline.inspector.labels.duration'),
      value: formatFrameSeconds(props.actualDurationFrames ?? skill.timelineBlockFrames, 'compact'),
    },
  ];
  const cooldown = atSkillLevel(skill.cooldownFrames);
  if (cooldown !== undefined)
    rows.push({
      label: t('timeline.inspector.labels.cooldown'),
      value: formatFrameSeconds(cooldown, 'compact'),
    });
  for (const cost of skill.costs ?? []) {
    const value = atSkillLevel(cost.value);
    if (value !== undefined)
      rows.push({
        label: t(
          cost.resource === 'sp'
            ? 'propertiesPanel.labels.spCost'
            : 'propertiesPanel.labels.gaugeCost',
        ),
        value,
      });
  }
  return rows;
});

function commitRandomSeed(value: number | undefined): void {
  if (value === undefined) {
    emit('setRandomSeed', null);
    return;
  }
  if (Number.isInteger(value) && value >= 0 && value <= 0xffffffff) emit('setRandomSeed', value);
}
const initialFields = computed(() =>
  Object.entries(props.currentDefinition?.blackboard ?? {}).map(([key, value]) => ({
    key,
    value: atSkillLevel(value),
  })),
);
function setInitialValue(key: string, value: number | undefined) {
  if (props.cast === null) return;
  if (value !== undefined && !Number.isFinite(value)) return;
  const values = { ...props.cast.simulationInputs?.initialBlackboard };
  if (value === undefined) delete values[key];
  else values[key] = value;
  emit('setInitialBlackboard', values);
}
</script>

<template>
  <section class="properties-panel">
    <TimelinePanelHeader :title="segment?.segmentName">
      <template v-if="!cast">{{ t('propertiesPanel.noSelection') }}</template>
      <template v-else>
        <TimelineSkillIcon v-if="segment?.icon" :src="segment.icon" :size="26" />
        {{
          segment?.segmentName ? `${segment.shortLabel ?? label} · ${segment.segmentName}` : label
        }}
      </template>
    </TimelinePanelHeader>

    <div v-if="cast !== null" class="scrollable-content">
      <section class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.inspector.sections.basic') }}</div>
        <div class="attribute-grid">
          <div v-for="(row, index) in skillDetails" :key="index" class="form-group">
            <span>{{ row.label }}</span>
            <div class="ea-readonly-value ea-readonly-value--compact">{{ row.value }}</div>
          </div>
          <div v-if="cast.placement.afterCastId !== undefined" class="form-group">
            <span>{{ t('timeline.inspector.labels.startFrame') }}</span>
            <div class="ea-readonly-value ea-readonly-value--compact">
              {{ t('timeline.continuousGroup.followsPrevious') }}
            </div>
            <small class="field-help">{{
              actualStartFrame === undefined
                ? t('timeline.continuousGroup.actualStartUnavailable')
                : t('timeline.continuousGroup.actualStartFrame', { frame: actualStartFrame })
            }}</small>
          </div>
          <label v-else-if="item" class="form-group">
            <span>{{ t('timeline.inspector.labels.startFrame') }}</span>
            <TimelineInspectorFrame
              class="number-field"
              :item="item"
              @change="$emit('setFrame', $event)"
            />
          </label>
          <EaButton
            :disabled="scenarioReadOnly"
            v-if="grouped"
            variant="ghost"
            size="sm"
            @click="$emit('dissolveGroup')"
          >
            {{ t('timeline.continuousGroup.dissolve') }}
          </EaButton>
        </div>
      </section>

      <section class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.inspector.sections.simulation') }}</div>
        <div class="attribute-grid">
          <div class="form-group attribute-grid__wide">
            <span>{{ t('timeline.random.castSeed') }}</span>
            <div class="random-seed-row">
              <EaNumberInput
                :disabled="scenarioReadOnly"
                class="number-field"
                :min="0"
                :max="0xffffffff"
                :step="1"
                controls-position="right"
                size="sm"
                :model-value="cast.simulationInputs?.randomSeed"
                :placeholder="t('timeline.random.useGlobalSeed')"
                @change="commitRandomSeed"
              />
              <div class="inline-actions">
                <EaButton
                  :disabled="scenarioReadOnly"
                  size="sm"
                  icon-only
                  type="button"
                  :title="t('timeline.random.roll')"
                  :aria-label="t('timeline.random.roll')"
                  @click="$emit('rollRandomSeed')"
                >
                  <EaDiceIcon />
                </EaButton>
                <EaButton
                  :disabled="scenarioReadOnly"
                  v-if="cast.simulationInputs?.randomSeed !== undefined"
                  size="sm"
                  type="button"
                  @click="$emit('setRandomSeed', null)"
                >
                  {{ t('battleLog.ui.clear') }}
                </EaButton>
              </div>
            </div>
            <small class="field-help">{{ t('timeline.random.castSeedHelp') }}</small>
          </div>
          <EaButton
            v-if="isDev"
            class="attribute-grid__wide"
            size="sm"
            :disabled="scenarioReadOnly || currentDefinition === null"
            @click="$emit('editGraph')"
            >{{ t('actionGraphEditor.open') }}</EaButton
          >
          <EaButton
            class="attribute-grid__wide"
            size="sm"
            :disabled="currentDefinition === null"
            @click="$emit('executionTrace')"
            >{{ t('executionTrace.title') }}</EaButton
          >
        </div>
      </section>

      <section v-if="isDev && initialFields.length" class="section-container">
        <div class="panel-tag-mini">{{ t('actionGraphEditor.initialVariables') }}</div>
        <div class="attribute-grid">
          <div v-for="field in initialFields" :key="field.key" class="form-group">
            <span :title="field.key">{{ field.key }}</span>
            <EaNumberInput
              :disabled="scenarioReadOnly"
              size="sm"
              controls-position="right"
              :model-value="cast.simulationInputs?.initialBlackboard?.[field.key] ?? field.value"
              :step="0.01"
              @update:model-value="setInitialValue(field.key, $event)"
            />
            <EaButton
              :disabled="scenarioReadOnly"
              v-if="Object.hasOwn(cast.simulationInputs?.initialBlackboard ?? {}, field.key)"
              size="sm"
              @click="setInitialValue(field.key, undefined)"
            >
              {{ t('battleLog.ui.clear') }}
            </EaButton>
          </div>
        </div>
      </section>
      <section class="section-container">
        <div class="panel-tag-mini">{{ t('timeline.inspector.sections.presentation') }}</div>
        <div class="presentation-settings">
          <div class="presentation-toggle-row">
            <EaCheckbox
              :disabled="scenarioReadOnly"
              class="presentation-toggle"
              :model-value="cast.presentation?.locked ?? false"
              @change="$emit('setPresentation', { field: 'locked', value: $event })"
            >
              {{ t('timeline.inspector.labels.locked') }}
            </EaCheckbox>
            <EaCheckbox
              :disabled="scenarioReadOnly"
              class="presentation-toggle"
              :model-value="cast.presentation?.disabled ?? false"
              @change="$emit('setPresentation', { field: 'disabled', value: $event })"
            >
              {{ t('timeline.inspector.labels.disabled') }}
            </EaCheckbox>
          </div>
          <div class="presentation-color">
            <span>{{ t('timeline.inspector.labels.color') }}</span>
            <code>{{ cast.presentation?.color ?? t('common.default') }}</code>
            <EaColorPicker
              :disabled="scenarioReadOnly"
              :label="t('timeline.inspector.labels.color')"
              :model-value="cast.presentation?.color ?? '#8c8c8c'"
              @change="$emit('setPresentation', { field: 'color', value: $event })"
            />
            <EaButton
              variant="ghost"
              size="sm"
              icon-only
              type="button"
              class="presentation-color__clear"
              :title="t('battleLog.ui.clear')"
              :aria-label="t('battleLog.ui.clear')"
              :disabled="scenarioReadOnly || !cast.presentation?.color"
              @click="$emit('setPresentation', { field: 'color', value: null })"
            >
              <EaCloseIcon :size="12" />
            </EaButton>
          </div>
        </div>
      </section>

      <section class="section-container">
        <div class="panel-tag-mini">{{ t('propertiesPanel.connections.title') }}</div>
        <div class="connection-summary">
          <span>
            {{ t('propertiesPanel.connections.currentCount') }}: {{ connections.length }}
          </span>
          <EaButton
            :disabled="scenarioReadOnly"
            variant="primary"
            size="sm"
            type="button"
            class="connection-add"
            @click="$emit('beginConnection')"
          >
            <EaPlusIcon :size="10" :stroke-width="4" />
            {{
              connectionDragging
                ? t('propertiesPanel.connections.chooseTarget')
                : t('propertiesPanel.connections.new')
            }}
          </EaButton>
        </div>
        <div v-if="connections.length === 0" class="empty-hint">
          {{ t('propertiesPanel.connections.empty') }}
        </div>
        <div v-else class="connections-list">
          <article
            v-for="connection in connections"
            :key="connection.id"
            class="connection-card"
            :class="connection.outgoing ? 'is-outgoing' : 'is-incoming'"
          >
            <div class="connection-card__title">
              <span class="connection-node">{{
                connection.outgoing ? label : connection.otherLabel
              }}</span>
              <EaChevronIcon
                class="connection-direction"
                :size="14"
                :title="
                  t(connection.outgoing ? 'connection.direction.to' : 'connection.direction.from')
                "
              />
              <span class="connection-node is-target">{{
                connection.outgoing ? connection.otherLabel : label
              }}</span>
              <EaButton
                :disabled="scenarioReadOnly"
                variant="ghost"
                size="sm"
                icon-only
                type="button"
                class="connection-remove"
                :title="t('common.delete')"
                :aria-label="t('common.delete')"
                @click="$emit('removeConnection', connection.id)"
              >
                <EaDeleteIcon />
              </EaButton>
            </div>
            <div class="connection-ports">
              <label v-for="endpoint in endpoints" :key="endpoint.field">
                <span>{{ t(endpoint.label) }}</span>
                <EaSelect
                  :disabled="scenarioReadOnly"
                  size="sm"
                  variant="inline"
                  :model-value="connection[endpoint.field]"
                  :options="portOptions"
                  @change="setPort(connection.id, endpoint.field, $event)"
                />
              </label>
            </div>
          </article>
        </div>
      </section>
    </div>
  </section>
</template>

<style scoped>
.properties-panel {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--ea-space-3);
  padding: var(--ea-space-4);
  overflow-y: auto;
  scrollbar-width: none;
  background: var(--ea-workbench-panel);
  color: var(--ea-fg);
  font-size: 13px;
}

.scrollable-content {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: var(--ea-space-3);
}

.section-container {
  position: relative;
  flex-shrink: 0;
  margin-top: var(--ea-space-3);
  padding: var(--ea-space-3);
  border: 1px solid color-mix(in srgb, var(--ea-fg) 10%, transparent);
  border-left: 3px solid color-mix(in srgb, var(--ea-fg) 20%, transparent);
  background: var(--ea-fill-soft);
}

html[data-theme='light'] .section-container {
  border-color: var(--ea-border-soft);
  border-left-color: var(--ea-primary-border);
}

html[data-theme='light'] .panel-tag-mini {
  color: var(--ea-fg-secondary);
  background: var(--ea-workbench-panel);
}

.empty-hint {
  padding: 6px 0;
  color: var(--ea-fg-muted);
  text-align: center;
}

.connection-summary,
.connection-card__title {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}

.connection-summary {
  justify-content: space-between;
  color: var(--ea-fg-muted);
  font-size: 11px;
}

.connections-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 8px;
}

.connection-card {
  --connection-accent: var(--ea-gold);
  min-width: 0;
  padding: 8px;
  border: 1px solid var(--ea-border-soft);
  border-left: 3px solid var(--connection-accent);
  background: var(--ea-workbench-panel);
}

.connection-card.is-incoming {
  --connection-accent: #00e5ff;
}

.connection-card__title {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 14px minmax(0, 1fr) 24px;
  gap: 5px;
}

.connection-node {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: var(--ea-fg);
}

.connection-node.is-target {
  text-align: right;
}

.connection-direction {
  color: var(--connection-accent);
  opacity: 0.8;
}

.connection-remove.ea-button {
  width: 24px;
  height: 24px;
  border-color: transparent;
  background: transparent;
  color: var(--ea-fg-muted);
}

.connection-ports {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  min-width: 0;
  margin-top: 7px;
  padding-top: 7px;
  border-top: 1px solid var(--ea-border-soft);
}

.connection-ports label {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  color: var(--ea-fg-muted);
  font-size: 10px;
}

.connection-ports :deep(.ea-select) {
  width: 100%;
  min-width: 0;
  font-size: 11px;
}

@media (hover: hover) and (pointer: fine) {
  .connection-remove.ea-button:hover:not(:disabled) {
    border-color: transparent;
    background: color-mix(in srgb, var(--ea-danger) 14%, transparent);
    color: var(--ea-danger);
  }
}

.field-help {
  color: var(--ea-fg-muted);
  font-size: 11px;
  line-height: 1.45;
}

.inline-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
}

.random-seed-row {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
}

.random-seed-row > .number-field {
  min-width: 0;
  flex: 1 1 auto;
}

.attribute-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ea-space-2) var(--ea-space-3);
  padding: var(--ea-space-2);
}

.attribute-grid__wide {
  grid-column: 1 / -1;
}

.form-group {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
  color: var(--ea-fg-muted);
  font-size: 10px;
}

.presentation-settings {
  display: flex;
  flex-direction: column;
  padding: 4px 6px;
}

.presentation-toggle-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  border-bottom: 1px solid var(--ea-border-soft);
}

.presentation-toggle.ea-checkbox {
  min-height: 34px;
  width: 100%;
  box-sizing: border-box;
  align-items: center;
  justify-content: space-between;
  padding: 0 6px;
  font-size: 11px;
}

.presentation-toggle :deep(.ea-checkbox__label) {
  order: 1;
}

.presentation-toggle :deep(.ea-checkbox__box) {
  order: 2;
}

.presentation-color {
  min-width: 0;
  min-height: 38px;
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) 24px 24px;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  color: var(--ea-fg-secondary);
  font-size: 11px;
}

.presentation-color code {
  min-width: 0;
  overflow: hidden;
  justify-self: end;
  color: var(--ea-fg-muted);
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.presentation-color__clear.ea-button {
  width: 24px;
  height: 24px;
  border-color: transparent;
  background: transparent;
  color: var(--ea-fg-muted);
}

.presentation-color__clear :deep(svg) {
  transform: translateX(4px);
}

@media (hover: hover) and (pointer: fine) {
  .presentation-color__clear.ea-button:hover:not(:disabled) {
    border-color: transparent;
    background: transparent;
    color: var(--ea-gold);
  }
}
</style>
