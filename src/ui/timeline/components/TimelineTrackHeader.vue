<script setup lang="ts">
import { TRACK_GEAR_SLOTS, type TrackGearSlot } from '../../../core/project/trackEquipment';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
/**
 * 时间轴单轨固定头部，只展示定义身份和稳定配装槽位。
 * 选择、排序和编辑动作由父层 command 处理，本组件不修改项目对象。
 */
import { primaryModifier } from '../../keyboard/primaryModifier';
import { useI18n } from 'vue-i18n';
import { computed, nextTick, ref, watch } from 'vue';
import type { TimelineTrackViewModel } from '../timelineEditorViewModel';
import OperatorSupportNotice from '../library/OperatorSupportNotice.vue';
import { getOperatorAvatarPath } from '../../gameAssetPaths';
import { publicAssetUrl } from '../../../utils/publicAssetUrl';
import OperatorAvatar from '../../components/OperatorAvatar.vue';
import { useInteractionSession } from '../../interaction/interactionSessionContext';
import { usePopoverInteractionBoundary } from '../../interaction/usePopoverInteractionBoundary';
import { EaButton, EaChevronIcon, EaNumberInput, EaPopover } from '@/design-system';

const { scenarioReadOnly } = useTimelineEditorAccess();

const { t } = useI18n({ useScope: 'global' });
const operatorTooltip = computed(() =>
  t('timelineGrid.track.changeOperatorTooltip', { key: primaryModifier().label }),
);
const props = defineProps<{
  track: TimelineTrackViewModel;
  name: string;
  formName?: string | null;
  selected: boolean;
  reorderSource: boolean;
  reorderTarget: boolean;
  weaponIcon: string | null;
  gearIcons: Readonly<Record<TrackGearSlot, string | null>>;
  activeGearSetLabel: string;
  canMoveUp: boolean;
  canMoveDown: boolean;
  statDetailsAvailable?: boolean;
  statDetailsError?: string | null;
}>();

const emit = defineEmits<{
  select: [];
  operator: [event?: MouseEvent];
  moveUp: [];
  moveDown: [];
  reorderDragStart: [event: DragEvent];
  reorderDragEnd: [];
  reorderDragEnter: [];
  reorderDragLeave: [];
  reorderDrop: [event: DragEvent];
  stats: [];
  presets: [];
  adjust: [];
  weapon: [];
  gear: [slot: TrackGearSlot];
  updateInitialUltimateEnergy: [value: number];
}>();

const initialGaugeEditorOpen = ref(false);
const initialGaugeInput = ref<{ focus: () => void; select: () => void } | null>(null);
const trackHeader = ref<HTMLElement | null>(null);
const initialGaugeEditor = ref<HTMLElement | null>(null);
usePopoverInteractionBoundary(
  useInteractionSession(),
  () => initialGaugeEditorOpen.value,
  () => {
    initialGaugeEditorOpen.value = false;
  },
);

watch(initialGaugeEditorOpen, (open, _previous, onCleanup) => {
  if (!open) return;
  const closeOutside = (event: PointerEvent) => {
    const target = event.target;
    if (!(target instanceof Node)) return;
    if (initialGaugeEditor.value?.contains(target)) return;
    if (trackHeader.value?.querySelector('.initial-gauge-button')?.contains(target)) return;
    initialGaugeEditorOpen.value = false;
  };
  document.addEventListener('pointerdown', closeOutside, true);
  onCleanup(() => document.removeEventListener('pointerdown', closeOutside, true));
  void nextTick(() => {
    initialGaugeInput.value?.focus();
    initialGaugeInput.value?.select();
  });
});

function selectHeader(): void {
  emit('select');
}

function selectName(): void {
  emit('select');
  if (!scenarioReadOnly.value && props.track.operatorSlug === null) emit('operator');
}

function updateInitialUltimateEnergy(value: unknown): void {
  const maximum = props.track.maxUltimateEnergy;
  if (maximum === null) return;
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) return;
  emit('updateInitialUltimateEnergy', Math.min(maximum, Math.max(0, numericValue)));
}

function leaveReorderTarget(event: DragEvent): void {
  const current = event.currentTarget as HTMLElement;
  if (event.relatedTarget instanceof Node && current.contains(event.relatedTarget)) return;
  emit('reorderDragLeave');
}

function startReorder(event: DragEvent): void {
  if (scenarioReadOnly.value) {
    event.preventDefault();
    return;
  }
  const header = (event.currentTarget as HTMLElement).closest('.track-header');
  if (header instanceof HTMLElement && event.dataTransfer !== null) {
    const bounds = header.getBoundingClientRect();
    // 拖动预览沿用整个轨道身份区，抓取位置不因从把手启动而跳动。
    event.dataTransfer.setDragImage(
      header,
      event.clientX - bounds.left,
      event.clientY - bounds.top,
    );
  }
  emit('reorderDragStart', event);
}
</script>

<template>
  <div
    ref="trackHeader"
    class="track-header"
    :class="{
      'is-selected': selected,
      'is-reorder-source': reorderSource,
      'is-reorder-target': reorderTarget,
    }"
    @click.stop="selectHeader"
    @dragover.prevent
    @dragenter.prevent="$emit('reorderDragEnter')"
    @dragleave="leaveReorderTarget"
    @drop.prevent.stop="$emit('reorderDrop', $event)"
  >
    <span class="reorder-column">
      <EaButton
        variant="ghost"
        size="sm"
        icon-only
        type="button"
        class="reorder-button"
        :disabled="scenarioReadOnly || !canMoveUp"
        :title="$t('common.moveUp')"
        :aria-label="$t('common.moveUp')"
        @click.stop="$emit('moveUp')"
      >
        <EaChevronIcon direction="up" :size="10" :stroke-width="3" />
      </EaButton>
      <span
        class="drag-handle"
        :draggable="!scenarioReadOnly"
        aria-hidden="true"
        @dragstart.stop="startReorder"
        @dragend.stop="$emit('reorderDragEnd')"
      >
        <svg viewBox="0 0 24 24">
          <circle cx="8" cy="4" r="2" />
          <circle cx="8" cy="12" r="2" />
          <circle cx="8" cy="20" r="2" />
          <circle cx="16" cy="4" r="2" />
          <circle cx="16" cy="12" r="2" />
          <circle cx="16" cy="20" r="2" />
        </svg>
      </span>
      <EaButton
        variant="ghost"
        size="sm"
        icon-only
        type="button"
        class="reorder-button"
        :disabled="scenarioReadOnly || !canMoveDown"
        :title="$t('common.moveDown')"
        :aria-label="$t('common.moveDown')"
        @click.stop="$emit('moveDown')"
      >
        <EaChevronIcon direction="down" :size="10" :stroke-width="3" />
      </EaButton>
    </span>
    <span class="identity-body">
      <EaPopover
        v-if="track.operatorSlug"
        :visible="initialGaugeEditorOpen"
        placement="bottom-start"
        trigger="click"
        :disabled="scenarioReadOnly"
        :show-arrow="false"
        :popper-style="{ padding: '6px 8px' }"
        popper-class="ea-compact-number-popover ea-compact-number-popover--energy"
      >
        <template #reference>
          <EaButton
            variant="ghost"
            size="sm"
            type="button"
            class="initial-gauge-button"
            :disabled="scenarioReadOnly"
            :title="`${$t('timelineGrid.track.initialGaugeShort')}: ${track.initialUltimateEnergy}/${track.maxUltimateEnergy ?? '?'}`"
            :aria-label="`${$t('timelineGrid.track.initialGaugeShort')}: ${track.initialUltimateEnergy}/${track.maxUltimateEnergy ?? '?'}`"
            :aria-expanded="initialGaugeEditorOpen"
            :data-keyboard-shortcut-scope="initialGaugeEditorOpen ? 'overlay' : undefined"
            @click.stop="initialGaugeEditorOpen = !initialGaugeEditorOpen"
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M13 2 4 14h7l-1 8L20 9h-7V2Z"
                :fill="
                  track.initialUltimateEnergy >= (track.maxUltimateEnergy ?? Infinity)
                    ? 'currentColor'
                    : 'none'
                "
              />
            </svg>
            <span class="initial-gauge-value">{{ track.initialUltimateEnergy }}</span>
            <span class="initial-gauge-max">/{{ track.maxUltimateEnergy ?? '?' }}</span>
          </EaButton>
        </template>
        <div
          ref="initialGaugeEditor"
          class="ea-compact-number-popover__content"
          data-keyboard-shortcut-scope="overlay"
        >
          <EaNumberInput
            ref="initialGaugeInput"
            :model-value="track.initialUltimateEnergy"
            :min="0"
            :max="track.maxUltimateEnergy ?? 0"
            :step="1"
            compact
            :aria-label="$t('timelineGrid.track.initialGaugeShort')"
            @update:model-value="updateInitialUltimateEnergy"
          />
          <span class="ea-compact-number-popover__unit">/{{ track.maxUltimateEnergy ?? '?' }}</span>
        </div>
      </EaPopover>
      <span class="operator-row">
        <button
          v-if="track.operatorSlug"
          type="button"
          class="avatar-shell avatar-trigger"
          :disabled="scenarioReadOnly"
          :title="operatorTooltip"
          :aria-label="operatorTooltip"
          @click.stop="$emit('operator', $event)"
        >
          <OperatorAvatar
            class="avatar"
            :src="getOperatorAvatarPath(track.operatorAssetSlug ?? track.operatorSlug)"
            framed
          />
          <span class="avatar-change-hint" aria-hidden="true">
            <svg viewBox="0 0 24 24">
              <path d="M21.5 2v6h-6" />
              <path d="M21.5 8A10 10 0 0 0 3 8" />
              <path d="M2.5 22v-6h6" />
              <path d="M2.5 16A10 10 0 0 0 21 16" />
            </svg>
          </span>
        </button>
        <button
          v-else
          type="button"
          class="avatar-shell avatar-trigger"
          :disabled="scenarioReadOnly"
          :title="operatorTooltip"
          :aria-label="operatorTooltip"
          @click.stop="$emit('operator', $event)"
        >
          <span class="empty-avatar" aria-hidden="true"></span>
        </button>
        <span
          class="operator-name-row"
          :class="{ 'has-support-notice': track.operatorSupport?.completeness === 'partial' }"
          @click.stop="selectName"
        >
          <span class="operator-name">{{ name }}</span>
          <span v-if="formName" class="operator-form-badge" :title="formName">{{ formName }}</span>
          <OperatorSupportNotice
            v-if="track.operatorSlug"
            :support="track.operatorSupport"
            compact
          />
        </span>
        <EaButton
          v-if="track.operatorSlug"
          variant="ghost"
          size="sm"
          icon-only
          type="button"
          class="loadout-adjust-button"
          :title="$t('actionLibrary.section.operatorStatusAdjust')"
          :aria-label="$t('actionLibrary.section.operatorStatusAdjust')"
          @click.stop="$emit('adjust')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 6h5m4 0h9M3 12h11m4 0h3M3 18h2m4 0h12" />
            <circle cx="10" cy="6" r="2" />
            <circle cx="16" cy="12" r="2" />
            <circle cx="7" cy="18" r="2" />
          </svg>
        </EaButton>
      </span>
      <span v-if="track.operatorSlug" class="track-header-actions">
        <EaButton
          variant="ghost"
          size="sm"
          icon-only
          type="button"
          class="operator-presets-button"
          :disabled="scenarioReadOnly"
          :title="$t('operatorPresets.title')"
          :aria-label="$t('operatorPresets.title')"
          @click.stop="$emit('presets')"
        >
          <img :src="publicAssetUrl('/icons/icon_equipmake.webp')" alt="" />
        </EaButton>
        <EaButton
          variant="ghost"
          size="sm"
          icon-only
          type="button"
          class="stat-detail-button"
          :disabled="!statDetailsAvailable"
          :aria-label="$t('statDetail.button')"
          :title="
            statDetailsError
              ? $t('timeline.panel.unavailable', { reason: statDetailsError })
              : $t('statDetail.button')
          "
          @click.stop="$emit('stats')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3" y="13" width="4" height="7" />
            <rect x="10" y="8" width="4" height="12" />
            <rect x="17" y="4" width="4" height="16" />
          </svg>
        </EaButton>
      </span>
      <span v-if="track.operatorSlug" class="loadout-row">
        <button
          type="button"
          class="weapon-slot"
          :disabled="scenarioReadOnly"
          :class="{ empty: weaponIcon === null }"
          :title="t('timelineGrid.track.selectWeaponTooltip')"
          :aria-label="t('timelineGrid.track.selectWeaponTooltip')"
          @click.stop="$emit('weapon')"
        >
          <img v-if="weaponIcon" :src="weaponIcon" alt="" />
          <span v-else class="weapon-placeholder" aria-hidden="true"></span>
        </button>
        <button
          v-for="slot in TRACK_GEAR_SLOTS"
          :key="slot"
          type="button"
          class="gear-slot"
          :disabled="scenarioReadOnly"
          :class="{ empty: gearIcons[slot] === null }"
          :title="t(`timelineGrid.equipmentSlot.${slot}`)"
          :aria-label="t(`timelineGrid.equipmentSlot.${slot}`)"
          @click.stop="$emit('gear', slot)"
        >
          <img v-if="gearIcons[slot]" :src="gearIcons[slot]!" alt="" />
          <span v-else class="gear-placeholder" aria-hidden="true"></span>
        </button>
      </span>
      <span class="gear-hint-row">
        <span class="set-bonus-hint" :class="{ 'is-hidden': activeGearSetLabel === '' }">
          {{ activeGearSetLabel }}
        </span>
      </span>
    </span>
  </div>
</template>

<style scoped>
.track-header {
  width: 180px;
  height: 100%;
  min-height: 0;
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  align-items: center;
  box-sizing: border-box;
  padding: 0 0 0 4px;
  border: 1px solid transparent;
  border-bottom: 1px solid var(--ea-border-soft);
  border-right: 3px solid transparent;
  border-radius: 0;
  background: var(--ea-workbench-header);
  color: var(--ea-fg);
  text-align: left;
  cursor: pointer;
  transition: background 0.2s;
}

.track-header.is-selected {
  border-right-color: var(--ea-gold);
  background: var(--ea-track-row-active);
}

.track-header.is-reorder-source {
  opacity: 0.5;
}

.track-header.is-reorder-target {
  background-color: rgba(255, 255, 255, 0.08);
  border-color: rgba(255, 255, 255, 0.3);
}

.reorder-column {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  color: var(--ea-icon-muted);
  font-size: 11px;
}

.reorder-button,
.drag-handle {
  width: 24px;
  height: 24px;
  display: grid;
  place-items: center;
  padding: 0;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: inherit;
}

.drag-handle[draggable='true']:active {
  cursor: grabbing;
}

.drag-handle {
  -webkit-user-select: none;
  user-select: none;
}
.drag-handle[draggable='true'] {
  cursor: grab;
  -webkit-user-drag: element;
}
.drag-handle svg {
  pointer-events: none;
  -webkit-user-drag: none;
}

.reorder-button {
  cursor: pointer;
}

.reorder-button:hover:not(:disabled) {
  background: var(--ea-fill-soft);
  color: var(--ea-fg-secondary);
}

.reorder-button:disabled {
  opacity: 0.2;
}

.reorder-button svg,
.drag-handle svg {
  width: 12px;
  height: 12px;
  fill: currentColor;
}

.reorder-button svg {
  width: 10px;
  height: 10px;
  fill: none;
  stroke: currentColor;
  stroke-width: 3;
}

.identity-body {
  position: relative;
  min-width: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  padding: 0 6px;
  box-sizing: border-box;
}

.initial-gauge-button.ea-button {
  position: absolute;
  z-index: 3;
  top: max(2px, calc(50% - 54px));
  left: 6px;
  min-width: 0;
  height: 18px;
  gap: 2px;
  padding: 0 2px;
  border: 1px solid var(--ea-keycap-border, var(--ea-border-strong));
  border-radius: 0;
  color: #7dd3fc;
  font-size: 10px;
  font-weight: 700;
}

.initial-gauge-button svg {
  width: 12px;
  height: 12px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.75;
  stroke-linejoin: round;
}

.initial-gauge-button:hover:not(:disabled),
.initial-gauge-button[aria-expanded='true'] {
  border-color: #7dd3fc;
  background: rgb(125 211 252 / 10%);
}

.initial-gauge-value,
.initial-gauge-max {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.initial-gauge-max {
  color: var(--ea-fg-muted);
}

.operator-row {
  width: 100%;
  min-width: 0;
  display: flex;
  align-items: center;
  color: inherit;
  text-align: left;
}

.avatar-shell {
  position: relative;
  flex: 0 0 auto;
  margin-right: 8px;
}

.avatar-trigger {
  appearance: none;
  width: 44px;
  min-width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  cursor: pointer;
}

.avatar-trigger:disabled,
.weapon-slot:disabled,
.gear-slot:disabled {
  cursor: default;
}

.empty-avatar {
  display: block;
  width: 44px;
  height: 44px;
  border: 2px solid var(--ea-border-strong);
  border-radius: 50%;
}

.empty-avatar {
  position: relative;
  box-sizing: border-box;
  border-style: dashed;
  border-color: var(--ea-keycap-border);
  background: var(--ea-keycap-bg, var(--ea-fill-soft));
}

.empty-avatar::before,
.empty-avatar::after {
  content: '';
  position: absolute;
  left: 50%;
  top: 50%;
  width: 16px;
  height: 2px;
  border-radius: 1px;
  background: var(--ea-icon-muted);
  transform: translate(-50%, -50%);
}

.empty-avatar::after {
  transform: translate(-50%, -50%) rotate(90deg);
}

.avatar-change-hint {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.62);
  color: #fff;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.2s;
}

.avatar-change-hint svg {
  width: 20px;
  height: 20px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.avatar-trigger:hover:not(:disabled) .avatar-change-hint {
  opacity: 1;
}

.avatar-trigger:hover:not(:disabled) .avatar {
  border-color: var(--ea-gold);
}

.avatar-trigger:hover:not(:disabled) .empty-avatar {
  border-color: var(--ea-gold);
  background: var(--ea-keycap-skill-bg, var(--ea-fill-soft));
}

.avatar-trigger:hover:not(:disabled) .empty-avatar::before,
.avatar-trigger:hover:not(:disabled) .empty-avatar::after {
  background: var(--ea-gold);
}

.operator-name {
  display: block;
  min-width: 0;
  overflow: hidden;
  font-size: 14px;
  font-weight: 700;
  white-space: nowrap;
  text-overflow: ellipsis;
  line-height: 18px;
  user-select: none;
}

.operator-name-row {
  position: relative;
  display: flex;
  align-items: baseline;
  gap: 6px;
  flex: 1 1 auto;
  min-width: 0;
}

.operator-form-badge {
  flex: 0 0 auto;
  color: #00e5ff;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  line-height: 1;
  text-shadow: 0 0 8px rgba(0, 229, 255, 0.35);
  white-space: nowrap;
}

.operator-name-row.has-support-notice {
  padding-right: 20px;
}

.track-header-actions {
  position: absolute;
  z-index: 2;
  top: max(2px, calc(50% - 54px));
  right: 6px;
  display: flex;
  align-items: center;
  gap: 3px;
}

.track-header-actions .ea-button {
  flex: 0 0 20px;
  width: 20px;
  height: 18px;
  min-width: 20px;
  padding: 1px;
  border-radius: 0;
}

.stat-detail-button.ea-button {
  border: 1px solid color-mix(in srgb, var(--ea-gold) 40%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 12%, transparent);
  color: var(--ea-gold);
}

.stat-detail-button svg {
  width: 15px;
  height: 15px;
  fill: currentColor;
}

.stat-detail-button:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}

.stat-detail-button:hover:not(:disabled) {
  border-color: color-mix(in srgb, var(--ea-gold) 72%, transparent);
  background: color-mix(in srgb, var(--ea-gold) 20%, transparent);
  color: var(--ea-gold-hover);
}

.loadout-row {
  position: absolute;
  left: 0;
  top: calc(50% + 33px);
  display: flex;
  align-items: flex-end;
  gap: 4px;
  height: 22px;
}

.gear-hint-row {
  position: absolute;
  left: 0;
  top: calc(50% + 57px);
  width: calc(100% - 12px);
  height: 22px;
}

.set-bonus-hint {
  display: block;
  height: 22px;
  margin-left: 36px;
  overflow: hidden;
  color: #2dd4bf;
  font-size: 12px;
  font-weight: 800;
  line-height: 22px;
  letter-spacing: 0.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.6;
  user-select: none;
}

.operator-presets-button.ea-button {
  border: 1px solid var(--ea-keycap-border, var(--ea-border-strong));
  color: var(--ea-icon-muted);
}

.operator-presets-button img {
  display: block;
  width: 16px;
  height: 16px;
  object-fit: contain;
}

.operator-presets-button:hover:not(:disabled) {
  border-color: var(--ea-gold);
  color: var(--ea-gold);
}

.loadout-adjust-button.ea-button {
  flex: 0 0 22px;
  width: 22px;
  min-width: 22px;
  height: 22px;
  margin-left: 4px;
  padding: 2px;
  border: 1px solid color-mix(in srgb, var(--ea-icon-strong) 48%, transparent);
  border-radius: 0;
  background: color-mix(in srgb, var(--ea-icon-strong) 8%, transparent);
  color: var(--ea-icon-strong);
}

.loadout-adjust-button svg {
  width: 17px;
  height: 17px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.loadout-adjust-button:hover:not(:disabled) {
  border-color: var(--ea-gold);
  background: color-mix(in srgb, var(--ea-gold) 14%, transparent);
  color: var(--ea-gold);
}

.set-bonus-hint.is-hidden {
  visibility: hidden;
}

.weapon-slot,
.gear-slot {
  appearance: none;
  display: grid;
  place-items: center;
  box-sizing: border-box;
  padding: 0;
  overflow: hidden;
  border: 2px solid var(--ea-keycap-border, var(--ea-border-strong));
  border-radius: 6px;
  background: var(--ea-keycap-bg, var(--ea-fill-soft));
  color: var(--ea-icon-muted);
  cursor: pointer;
}

.weapon-slot.empty,
.gear-slot.empty {
  border-style: dashed;
  border-color: var(--ea-keycap-skill-border);
}

.weapon-slot:hover:not(:disabled) {
  border-color: var(--ea-gold);
  background: var(--ea-keycap-skill-bg, var(--ea-fill-soft));
}

.gear-slot:hover:not(:disabled) {
  border-color: var(--ea-gear-accent);
  background: var(--ea-keycap-skill-bg, var(--ea-fill-soft));
}

.weapon-slot img,
.gear-slot img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.weapon-placeholder,
.gear-placeholder {
  position: relative;
  width: 100%;
  height: 100%;
}

.weapon-placeholder::before,
.weapon-placeholder::after,
.gear-placeholder::before,
.gear-placeholder::after {
  content: '';
  position: absolute;
  top: 50%;
  left: 50%;
  border-radius: 1px;
  background: var(--ea-fg-muted, #888);
  transform: translate(-50%, -50%);
  transition: background 0.2s;
}

.weapon-placeholder::before {
  width: 16px;
  height: 2px;
}

.weapon-placeholder::after {
  width: 2px;
  height: 16px;
}

.gear-placeholder::before {
  width: 12px;
  height: 2px;
}

.gear-placeholder::after {
  width: 2px;
  height: 12px;
}

.weapon-slot:hover:not(:disabled) .weapon-placeholder::before,
.weapon-slot:hover:not(:disabled) .weapon-placeholder::after {
  background: var(--ea-gold);
}

.gear-slot:hover:not(:disabled) .gear-placeholder::before,
.gear-slot:hover:not(:disabled) .gear-placeholder::after {
  background: var(--ea-gear-accent);
}

.weapon-slot {
  width: 32px;
  height: 32px;
}

.gear-slot {
  width: 22px;
  height: 22px;
}

html[data-theme='light'] .track-header.is-reorder-target {
  border-color: var(--ea-selection);
  background: var(--ea-track-row-active);
}

html[data-theme='light'] .initial-gauge-button,
html[data-theme='light'] .operator-form-badge {
  color: var(--ea-info);
  text-shadow: none;
}

html[data-theme='light'] .initial-gauge-button:hover:not(:disabled),
html[data-theme='light'] .initial-gauge-button[aria-expanded='true'] {
  border-color: var(--ea-info);
  background: var(--ea-select-hover-bg);
}

html[data-theme='light'] .set-bonus-hint {
  color: var(--ea-gear-accent-fg);
  opacity: 1;
}

html[data-theme='light'] .operator-presets-button img {
  filter: brightness(0) opacity(0.7);
}

html[data-theme='light'] .weapon-slot.empty:not(:hover),
html[data-theme='light'] .gear-slot.empty:not(:hover) {
  border-color: var(--ea-border);
  background: transparent;
}

html[data-theme='light'] .stat-detail-button,
html[data-theme='light'] .loadout-adjust-button {
  border-color: color-mix(in srgb, var(--ea-accent) 40%, var(--ea-border-soft));
  background: var(--ea-workbench-panel);
  color: var(--ea-primary-fg);
}

html[data-theme='light'] .stat-detail-button:hover:not(:disabled),
html[data-theme='light'] .loadout-adjust-button:hover:not(:disabled) {
  background: var(--ea-track-row-active);
  border-color: var(--ea-accent);
  color: var(--ea-selection);
}
</style>
