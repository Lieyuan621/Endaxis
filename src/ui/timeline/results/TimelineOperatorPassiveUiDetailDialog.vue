<script setup lang="ts">
import { resolveImage } from '../../imageResources';
import type { CombatObjectIconResolver } from './combatObjectIcons';
import type { CombatObjectView } from './combatObjectView';
/** 展示时间轴上某一段干员专属战斗界面状态；数据直接来自已经完成的模拟投影。 */
import { EaDialog } from '@/design-system';
import { computed } from 'vue';
import { formatFrameSeconds } from '../timeFormatting';
import { useI18n } from 'vue-i18n';
import type { PositionedOperatorPassiveUiTimelineSegment } from '../../../core/projection/operatorPassiveUiTimelineViz';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import CombatObjectOriginGraph from './CombatObjectOriginGraph.vue';
import OperatorPassiveUiWidget from './OperatorPassiveUiWidget.vue';
import { numericPassiveUiText } from '../../operators/passive-ui/state';

const props = defineProps<{
  segment: PositionedOperatorPassiveUiTimelineSegment;
  title: string;
  objects: CombatObjectView;
}>();

const emit = defineEmits<{
  close: [];
}>();

const { t, te } = useI18n({ useScope: 'global' });
const durationFrames = computed(() =>
  Math.max(0, props.segment.endFrame - props.segment.startFrame),
);

const numericValueLabel = computed(() => {
  if (props.segment.kind !== 'numeric') return '';
  return t(`timeline.passiveUi.values.${props.segment.appearance}`);
});

const description = computed(() => {
  if (props.segment.kind === 'abilityEntityCount') return '';
  const key = `timeline.passiveUi.descriptions.${props.segment.appearance}`;
  return te(key) ? t(key) : '';
});
const sourceSequence = computed(() => {
  let sequence = 0;
  for (const entry of props.objects.origins.receipts()) {
    if (entry.frame > props.segment.startFrame) break;
    sequence = entry.sequence;
  }
  return sequence;
});
const entityIcon: CombatObjectIconResolver = (node, sequence) => {
  const segment = props.segment;
  const ref = node.ref;
  if (
    segment.kind === 'abilityEntityCount' &&
    ref.kind === 'abilityEntity' &&
    segment.entities.some(entity => entity.instanceId === ref.instanceId)
  )
    return segment.icon;
  return props.objects.objectIcon?.(node, sequence);
};
</script>

<template>
  <InputRegionBoundary label="TimelineOperatorPassiveUiDetailDialog" active modal>
    <EaDialog
      scroll-mode="body"
      model-value
      :title="t('timeline.passiveUi.detailTitle')"
      width="440px"
      class="timeline-passive-ui-detail-dialog"
      :close-on-click-modal="true"
      @update:model-value="!$event && emit('close')"
    >
      <header class="passive-detail__header">
        <span class="passive-detail__preview">
          <img
            v-if="segment.kind === 'abilityEntityCount'"
            :src="resolveImage(segment.icon)"
            alt=""
            width="44"
            height="44"
          />
          <OperatorPassiveUiWidget
            v-else
            :appearance="segment.appearance"
            :active="segment.kind === 'numeric' && segment.active"
            :mode="segment.kind === 'buffProgress' ? segment.mode : undefined"
            :value="
              segment.kind === 'buffCounters'
                ? segment.battleArrows
                : segment.kind === 'numeric'
                  ? segment.value
                  : undefined
            "
            :maximum="
              segment.kind === 'buffCounters'
                ? segment.maximumArrows
                : segment.kind === 'numeric'
                  ? segment.maximum
                  : undefined
            "
            :points="
              segment.kind === 'buffCounters' || segment.kind === 'numeric'
                ? segment.points
                : undefined
            "
            :height="44"
            :max-width="96"
          />
        </span>
        <strong>{{ title }}</strong>
      </header>

      <p v-if="description" class="passive-detail__description">{{ description }}</p>

      <dl class="passive-detail__facts">
        <template v-if="segment.kind === 'abilityEntityCount'">
          <dt>{{ t(segment.nameKey) }}</dt>
          <dd>× {{ segment.entities.length }}</dd>
        </template>
        <template v-else-if="segment.kind === 'numeric' && segment.appearance === 'kayWeapons'">
          <dt>{{ numericValueLabel }}</dt>
          <dd>{{ segment.value }} / {{ segment.maximum }}</dd>
          <dt>{{ t('timeline.passiveUi.kayTalent') }}</dt>
          <dd>{{ segment.points ?? 0 }} / 3</dd>
        </template>
        <template v-else-if="segment.kind === 'numeric'">
          <dt>{{ numericValueLabel }}</dt>
          <dd>{{ numericPassiveUiText(segment, t) }}</dd>
        </template>
        <template v-else-if="segment.kind === 'buffProgress'">
          <dt>{{ t('timeline.passiveUi.mode') }}</dt>
          <dd>{{ t(`timeline.passiveUi.modes.${segment.mode}`) }}</dd>
        </template>
        <template v-else>
          <dt>{{ t('timeline.passiveUi.battleArrows') }}</dt>
          <dd>{{ segment.battleArrows }} / {{ segment.maximumArrows }}</dd>
          <dt>{{ t('timeline.passiveUi.points') }}</dt>
          <dd>{{ segment.points }} / {{ segment.maximumPoints }}</dd>
        </template>
        <dt>{{ t('timeline.buffDetail.start') }}</dt>
        <dd>
          {{ formatFrameSeconds(segment.startFrame) }} ·
          {{ t('timeline.buffDetail.frames', { value: segment.startFrame }) }}
        </dd>
        <dt>{{ t('timeline.buffDetail.end') }}</dt>
        <dd>
          {{ formatFrameSeconds(segment.endFrame) }} ·
          {{ t('timeline.buffDetail.frames', { value: segment.endFrame }) }}
        </dd>
        <dt>{{ t('timeline.buffDetail.duration') }}</dt>
        <dd>
          {{ formatFrameSeconds(durationFrames) }} ·
          {{ t('timeline.buffDetail.frames', { value: durationFrames }) }}
        </dd>
      </dl>
      <template v-if="segment.kind === 'abilityEntityCount'">
        <div v-for="entity in segment.entities" :key="entity.instanceId">
          <span>{{ t(segment.nameKey) }} #{{ entity.instanceId }}</span>
          <CombatObjectOriginGraph
            v-bind="objects"
            :root="entity"
            :sequence="sourceSequence"
            :object-icon="entityIcon"
          />
        </div>
      </template>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.passive-detail__header {
  display: flex;
  min-height: 58px;
  align-items: center;
  gap: 14px;
  padding-bottom: 14px;
  border-bottom: 1px solid var(--ea-border-soft);
}

.passive-detail__preview {
  width: 100px;
  min-height: 48px;
  display: grid;
  place-items: center;
}

.passive-detail__header strong {
  color: var(--ea-fg);
  font-size: 15px;
}

.passive-detail__description {
  margin: 14px 0 0;
  color: var(--ea-fg-secondary);
  font-size: 13px;
  line-height: 1.6;
}

.passive-detail__facts {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr);
  gap: 10px 16px;
  margin: 16px 0 0;
  font-size: 13px;
}

.passive-detail__facts dt {
  color: var(--ea-fg-muted);
}

.passive-detail__facts dd {
  min-width: 0;
  margin: 0;
  color: var(--ea-fg);
  overflow-wrap: anywhere;
}
</style>
