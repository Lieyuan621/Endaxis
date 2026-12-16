<script setup lang="ts">
/** 预览和导出的 PNG 共用同一张分享卡片。 */
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { snapdom } from '@zumer/snapdom';
import {
  EaButton,
  EaDialog,
  EaDialogActions,
  EaFormField,
  EaInput,
  EaNumberInput,
  EaSwitch,
} from '@/design-system';
import TimelineShareCard, { type TimelineShareTrack } from './TimelineShareCard.vue';
import type { OperationKeycapMode } from '../timelineOperationMarkers';
const props = defineProps<{
  initialFilename: string;
  initialDuration: number;
  maxDuration: number;
  scenarioName: string;
  tracks: readonly TimelineShareTrack[];
  prepFrames: number;
  editorAppearance: 'light' | 'dark';
  keycapMode: OperationKeycapMode;
}>();
const { t } = useI18n();
const emit = defineEmits<{
  close: [];
  save: [options: { filename: string; duration: number }, capture: () => Promise<Blob>];
}>();
const shareCard = ref<{ rootEl: HTMLElement | null } | null>(null);
const ranges = [
  {
    key: 'cardWidth',
    id: 'small-export-card-width',
    label: 'cardWidthLabel',
    min: 320,
    max: 540,
    step: 10,
  },
  {
    key: 'blockHeight',
    id: 'small-export-block-height',
    label: 'blockHeightLabel',
    min: 14,
    max: 40,
    step: 1,
  },
  {
    key: 'pxPerSecond',
    id: 'small-export-time-scale',
    label: 'timeScaleLabel',
    min: 6,
    max: 40,
    step: 1,
  },
] as const;
const switches = [
  'showCombatIcons',
  'showDurationBars',
  'showKeycaps',
  'showPrep',
  'showTimeTicks',
] as const;
const form = ref({
  filename:
    props.initialFilename.trim().replace(/^Endaxis_Timeline_/i, 'Endaxis_Card_') ||
    `Endaxis_Card_${new Date().toISOString().slice(0, 10)}`,
  duration: Math.min(
    Math.max(10, Math.round(props.initialDuration || 60)),
    Math.max(10, Math.round(props.maxDuration || 120)),
  ),
  cardWidth: 420,
  blockHeight: 22,
  pxPerSecond: 24,
  showCombatIcons: true,
  showDurationBars: true,
  showKeycaps: true,
  showPrep: true,
  showTimeTicks: true,
  appearance: props.editorAppearance,
});
const durationHint = computed(
  () =>
    `${t('timeline.export.durationHintMax', { max: props.maxDuration })} · ${t('timeline.export.smallDurationHint')}`,
);
const watermark = computed(
  () => form.value.filename.replace(/\.(?:png|webp)$/i, '').trim() || 'Endaxis',
);

async function captureCard(): Promise<Blob> {
  const root = shareCard.value?.rootEl;
  if (root === null || root === undefined) throw new Error('preview missing');
  const capture = await snapdom(root, {
    scale: 2,
    width: root.scrollWidth,
    height: root.scrollHeight,
    backgroundColor: form.value.appearance === 'light' ? '#f4f5f7' : '#191a1d',
  });
  return capture.toBlob({ type: 'png', dpr: 1 });
}
</script>

<template>
  <EaDialog
    model-value
    :title="t('timeline.export.smallPreviewTitle')"
    width="880px"
    align-center
    class="small-image-export-dialog"
    :append-to-body="true"
    @update:model-value="!$event && emit('close')"
  >
    <div class="small-export">
      <div class="small-export__preview" :class="{ 'is-light-card': form.appearance === 'light' }">
        <div class="small-export__preview-scroll">
          <div class="small-export__preview-inner">
            <TimelineShareCard
              ref="shareCard"
              :scenario-name="scenarioName"
              :tracks="tracks"
              :prep-frames="prepFrames"
              :duration="form.duration"
              :card-width="form.cardWidth"
              :block-height="form.blockHeight"
              :px-per-second="form.pxPerSecond"
              :show-combat-icons="form.showCombatIcons"
              :show-duration-bars="form.showDurationBars"
              :show-keycaps="form.showKeycaps"
              :keycap-mode="keycapMode"
              :show-prep="form.showPrep"
              :show-time-ticks="form.showTimeTicks"
              :watermark="watermark"
              :appearance="form.appearance"
            />
          </div>
        </div>
      </div>
      <div class="small-export__controls">
        <div class="form-item form-item--row">
          <span>{{ t('timeline.export.cardAppearanceLabel') }}</span>
          <div
            class="card-appearance"
            role="group"
            :aria-label="t('timeline.export.cardAppearanceLabel')"
          >
            <EaButton
              size="sm"
              type="button"
              class="card-appearance__btn"
              :pressed="form.appearance === 'light'"
              :title="t('common.appearanceLight')"
              :aria-label="t('common.appearanceLight')"
              @click="form.appearance = 'light'"
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="4" />
                <path
                  d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"
                />
              </svg>
            </EaButton>
            <EaButton
              size="sm"
              type="button"
              class="card-appearance__btn"
              :pressed="form.appearance === 'dark'"
              :title="t('common.appearanceDark')"
              :aria-label="t('common.appearanceDark')"
              @click="form.appearance = 'dark'"
            >
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              </svg>
            </EaButton>
          </div>
        </div>

        <EaFormField control-id="small-export-filename" :label="t('timeline.export.filenameLabel')">
          <EaInput
            id="small-export-filename"
            v-model="form.filename"
            :placeholder="t('timeline.export.filenamePlaceholder')"
            size="md"
          />
        </EaFormField>

        <EaFormField
          control-id="small-export-duration"
          :label="t('timeline.export.durationLabel')"
          :hint="durationHint"
        >
          <EaNumberInput
            id="small-export-duration"
            v-model="form.duration"
            :min="10"
            :max="maxDuration"
            :step="10"
            :precision="0"
            size="md"
            style="width: 100%"
          />
        </EaFormField>

        <EaFormField
          v-for="range in ranges"
          :key="range.key"
          :control-id="range.id"
          :label="t(`timeline.export.${range.label}`)"
        >
          <div class="ea-range-row">
            <input
              :id="range.id"
              v-model.number="form[range.key]"
              class="ea-range"
              type="range"
              :min="range.min"
              :max="range.max"
              :step="range.step"
            />
            <span class="ea-range-value">{{ form[range.key] }}</span>
          </div>
        </EaFormField>
        <div v-for="key in switches" :key="key" class="form-item form-item--row">
          <span>{{ t(`timeline.export.${key}`) }}</span>
          <EaSwitch v-model="form[key]" :aria-label="t(`timeline.export.${key}`)" />
        </div>
      </div>
    </div>
    <template #footer>
      <EaDialogActions>
        <EaButton size="sm" type="button" @click="emit('close')">
          {{ t('common.cancel') }}
        </EaButton>
        <EaButton
          variant="primary"
          size="sm"
          type="button"
          @click="emit('save', { filename: form.filename, duration: form.duration }, captureCard)"
        >
          {{ t('timeline.export.saveSmallImage') }}
        </EaButton>
      </EaDialogActions>
    </template>
  </EaDialog>
</template>

<style scoped>
.small-export {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 280px;
  gap: 16px;
  align-items: stretch;
  flex: 1 1 auto;
  min-height: 0;
  height: 100%;
}
.small-export__preview {
  min-width: 0;
  min-height: 0;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: var(--ea-fill-muted);
  border: 1px solid var(--ea-border);
  padding: 12px;
  overflow: hidden;
}
.small-export__preview.is-light-card {
  background: var(--ea-workbench-main);
  border-color: rgba(26, 27, 30, 0.16);
}
.small-export__preview-scroll {
  flex: 1 1 auto;
  min-height: 0;
  width: 100%;
  height: 100%;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  -webkit-overflow-scrolling: touch;
}
.small-export__preview-inner {
  display: block;
  width: max-content;
  max-width: 100%;
  margin: 0 auto;
  padding-bottom: 12px;
}
.small-export__controls {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
  height: 100%;
  overflow-x: hidden;
  overflow-y: auto;
}
.form-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.form-item--row span {
  color: var(--ea-fg-secondary);
  font-size: 12px;
}
.form-item--row {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}
.card-appearance {
  display: inline-flex;
  gap: 4px;
}
.card-appearance__btn.ea-button {
  min-width: 30px;
  padding: 4px 8px;
}
.card-appearance__btn.ea-button[aria-pressed='true'] {
  color: var(--ea-gold);
  border-color: color-mix(in srgb, var(--ea-gold) 55%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 12%, transparent);
}
@media (max-width: 800px) {
  .small-export {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(240px, 55vh) auto;
    height: auto;
  }
  .small-export__preview,
  .small-export__controls {
    height: auto;
  }
  .small-export__controls {
    overflow: visible;
  }
}
</style>

<style>
.small-image-export-dialog.ea-dialog {
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.small-image-export-dialog .el-dialog__header,
.small-image-export-dialog .el-dialog__footer {
  flex: 0 0 auto;
}

.small-image-export-dialog .el-dialog__body {
  flex: 1 1 auto;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
@media (min-width: 769px) {
  .small-image-export-dialog.ea-dialog {
    max-height: 90vh;
  }
}
@media (min-width: 801px) {
  .small-image-export-dialog.ea-dialog {
    margin-top: 5vh !important;
    margin-bottom: 5vh !important;
  }
}
@media (max-width: 800px) {
  .small-image-export-dialog .el-dialog__body {
    overflow-y: auto;
  }
}
</style>
