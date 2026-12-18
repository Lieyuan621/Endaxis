<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatFrameSeconds } from '../timeFormatting';
import { useI18n } from 'vue-i18n';
import { EaButton, EaChevronIcon, EaDialog } from '../../../design-system/index';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import {
  initialBuffDetailInstanceIndex,
  type BuffDetailInstance,
  type BuffDetailTarget,
} from './buffDetail';
import type { CombatObjectView } from './combatObjectView';
import CombatObjectOriginGraph from './CombatObjectOriginGraph.vue';

const { t } = useI18n({ useScope: 'global' });

const props = defineProps<{
  target: BuffDetailTarget;
  objects: CombatObjectView;
}>();

const emit = defineEmits<{
  close: [];
}>();

const instanceIndex = ref(0);
watch(
  () => props.target,
  target => {
    instanceIndex.value = initialBuffDetailInstanceIndex(target);
  },
  { immediate: true },
);
const activeInstance = computed<BuffDetailInstance>(
  () => props.target.instances?.[instanceIndex.value] ?? props.target,
);
const durationFrames = computed(() =>
  Math.max(0, activeInstance.value.endFrame - activeInstance.value.startFrame),
);
const originRoot = computed(() =>
  activeInstance.value.instanceId === undefined
    ? undefined
    : {
        kind: 'buff' as const,
        ownerId: props.target.targetId,
        instanceId: activeInstance.value.instanceId,
      },
);
// 精确截到所选窗口形成时；缺少序号不能退回整次模拟结束，以免泄漏未来状态。
const originSequence = computed(() => activeInstance.value.startSequence);

function startReasonText(instance: BuffDetailInstance): string {
  if (
    instance.startReason === 'modifierChanged' ||
    instance.startReason === 'enabledChanged' ||
    instance.startReason === 'stackChanged'
  ) {
    return t(`timeline.buffDetail.startReasons.${instance.startReason}`);
  }
  if (instance.startReason === 'presentationStarted') {
    return instance.parentBuffId === undefined
      ? t('timeline.buffDetail.startReasons.presentationStarted')
      : t('timeline.buffDetail.startReasons.presentationStartedWithParent', {
          parentBuffId: instance.parentBuffId,
        });
  }
  if (instance.startReason !== 'reapplied') {
    return t('timeline.buffDetail.startReasons.applied');
  }
  switch (instance.stackingType) {
    case 'enhance':
    case 'enhanceAndRefresh':
    case 'enhanceAndOverwriteDuration':
    case 'timedGrowingEnhance':
      return t('timeline.buffDetail.startReasons.enhanced');
    case 'refresh':
      return t('timeline.buffDetail.startReasons.refreshed');
    case 'extend':
      return t('timeline.buffDetail.startReasons.extended');
    case 'overwriteDuration':
      return t('timeline.buffDetail.startReasons.durationOverwritten');
    case 'modify':
      return t('timeline.buffDetail.startReasons.modified');
    default:
      return t('timeline.buffDetail.startReasons.reapplied');
  }
}

function endReasonText(instance: BuffDetailInstance): string {
  return t(`timeline.buffDetail.endReasons.${instance.endReason ?? 'unknown'}`);
}
</script>

<template>
  <InputRegionBoundary label="TimelineBuffDetailDialog" active modal>
    <EaDialog
      scroll-mode="body"
      model-value
      :title="t('timeline.buffDetail.title')"
      width="440px"
      class="timeline-buff-detail-dialog"
      :close-on-click-modal="true"
      @update:model-value="!$event && emit('close')"
    >
      <header class="buff-detail__header">
        <span class="buff-detail__icon" :class="{ 'is-suppressed': !activeInstance.enabled }">
          <img v-if="activeInstance.icon" :src="activeInstance.icon" alt="" />
          <span v-else>+</span>
          <span class="buff-detail__count">{{ activeInstance.layers }}</span>
        </span>
        <strong>{{ activeInstance.title ?? target.title }}</strong>
        <span v-if="(target.instances?.length ?? 0) > 1" class="buff-detail__pager">
          <EaButton
            size="sm"
            icon-only
            :aria-label="t('timeline.buffDetail.previousWindow')"
            :disabled="instanceIndex === 0"
            @click="instanceIndex--"
          >
            <EaChevronIcon direction="left" :size="14" />
          </EaButton>
          <span>{{ instanceIndex + 1 }} / {{ target.instances!.length }}</span>
          <EaButton
            size="sm"
            icon-only
            :aria-label="t('timeline.buffDetail.nextWindow')"
            :disabled="instanceIndex >= target.instances!.length - 1"
            @click="instanceIndex++"
          >
            <EaChevronIcon :size="14" />
          </EaButton>
        </span>
      </header>

      <dl class="buff-detail__facts buff-detail__summary">
        <dt>{{ t('timeline.buffDetail.host') }}</dt>
        <dd>{{ objects.operatorLabel(target.targetId) }}</dd>
        <dt>{{ t('timeline.buffDetail.selectedPhase') }}</dt>
        <dd>
          {{ t('timeline.buffDetail.frames', { value: target.startFrame }) }} –
          {{ t('timeline.buffDetail.frames', { value: target.endFrame }) }}
        </dd>
        <dt>{{ t('timeline.buffDetail.effectiveCount') }}</dt>
        <dd>{{ target.enabled ? target.enhanceCount : 0 }}</dd>
        <template v-if="target.displayCount !== undefined">
          <dt>{{ t('timeline.buffDetail.effectiveDisplayCount') }}</dt>
          <dd>{{ target.enabled ? target.displayCount : 0 }}</dd>
        </template>
      </dl>
      <dl class="buff-detail__facts">
        <dt>{{ t('timeline.buffDetail.state') }}</dt>
        <dd>
          {{
            t(
              activeInstance.enabled
                ? 'timeline.buffDetail.states.effective'
                : 'timeline.buffDetail.states.suppressed',
            )
          }}
        </dd>
        <template v-if="activeInstance.sourceName">
          <dt>{{ t('timeline.buffDetail.source') }}</dt>
          <dd>{{ activeInstance.sourceName }}</dd>
        </template>
        <template v-if="activeInstance.enabled && activeInstance.modifierSummary">
          <dt>{{ t('timeline.buffDetail.effect') }}</dt>
          <dd style="white-space: pre-line">{{ activeInstance.modifierSummary }}</dd>
        </template>
        <dt>{{ t('timeline.buffDetail.enhanceCount') }}</dt>
        <dd>{{ activeInstance.enhanceCount }}</dd>
        <template v-if="activeInstance.displayCount !== undefined">
          <dt>{{ t('timeline.buffDetail.displayCount') }}</dt>
          <dd>{{ activeInstance.displayCount }}</dd>
        </template>
        <dt>{{ t('timeline.buffDetail.start') }}</dt>
        <dd>
          {{ formatFrameSeconds(activeInstance.startFrame) }} ·
          {{ t('timeline.buffDetail.frames', { value: activeInstance.startFrame }) }}
        </dd>
        <dt>{{ t('timeline.buffDetail.startReason') }}</dt>
        <dd>{{ startReasonText(activeInstance) }}</dd>
        <dt>{{ t('timeline.buffDetail.end') }}</dt>
        <dd>
          {{ formatFrameSeconds(activeInstance.endFrame) }} ·
          {{ t('timeline.buffDetail.frames', { value: activeInstance.endFrame }) }}
        </dd>
        <dt>{{ t('timeline.buffDetail.endReason') }}</dt>
        <dd>{{ endReasonText(activeInstance) }}</dd>
        <dt>{{ t('timeline.buffDetail.duration') }}</dt>
        <dd>
          {{ formatFrameSeconds(durationFrames) }} ·
          {{ t('timeline.buffDetail.frames', { value: durationFrames }) }}
        </dd>
        <dt>{{ t('timeline.buffDetail.buffId') }}</dt>
        <dd>
          <code>{{ activeInstance.buffId ?? target.buffId }}</code>
        </dd>
      </dl>
      <p v-if="!activeInstance.enabled" class="buff-detail__suppressed-hint">
        {{ t('timeline.buffDetail.suppressedHint') }}
      </p>
      <CombatObjectOriginGraph
        v-bind="objects"
        v-if="originRoot && originSequence !== undefined && objects.origins.receipt(originSequence)"
        :key="`${originRoot.ownerId}:${originRoot.instanceId}:${originSequence}`"
        :root="originRoot"
        :sequence="originSequence"
      />
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.buff-detail__header {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  margin-bottom: 18px;
  font-size: 16px;
}

.buff-detail__pager {
  margin-left: auto;
  display: flex;
  align-items: center;
  gap: 7px;
  color: var(--ea-fg-muted);
  font-size: 12px;
}

.buff-detail__icon {
  position: relative;
  display: grid;
  flex: 0 0 36px;
  width: 36px;
  height: 36px;
  place-items: center;
  box-sizing: border-box;
  border: 1px solid var(--ea-keycap-skill-border, #999);
  border-radius: 3px;
  background: var(--ea-keycap-skill-bg, #333);
  color: #eef6ff;
  font-weight: 700;
}

.buff-detail__icon.is-suppressed {
  opacity: 0.55;
}

html[data-theme='light'] .buff-detail__icon {
  color: var(--ea-fg);
}

.buff-detail__suppressed-hint {
  margin: var(--ea-space-3) 0 0;
  color: var(--ea-fg-muted);
  font-size: 12px;
}

.buff-detail__icon img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.buff-detail__count {
  position: absolute;
  right: -4px;
  bottom: -4px;
  min-width: 13px;
  padding: 0 3px;
  border-radius: 2px;
  background: rgb(19 20 22 / 94%);
  color: var(--ea-gold-fill, var(--ea-gold));
  font:
    700 10px/13px 'Roboto Mono',
    Consolas,
    monospace;
  text-align: center;
}

.buff-detail__facts {
  display: grid;
  grid-template-columns: 92px minmax(0, 1fr);
  gap: 10px 14px;
  margin: 0;
  padding: 14px;
  border: 1px solid var(--ea-border);
  background: var(--ea-fill-soft);
}

.buff-detail__summary {
  margin-bottom: var(--ea-space-3);
}

.buff-detail__facts dt {
  color: var(--ea-fg-muted);
}

.buff-detail__facts dd {
  min-width: 0;
  margin: 0;
  overflow-wrap: anywhere;
}

.buff-detail__facts code {
  color: var(--ea-fg);
  font-size: 12px;
}
</style>
