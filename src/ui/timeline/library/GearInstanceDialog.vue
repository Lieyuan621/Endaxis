<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { resolveImage } from '../../imageResources';
import { EaButton, EaDialog, EaDialogActions } from '../../../design-system/index';
import { computed } from 'vue';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import { useI18n } from 'vue-i18n';
import './armoryDialog.css';
import type { GearArtificingChanges } from '../../../application/editor/trackCommands';
import type { GearCard } from './gearAffixPresentation';
import { getEquipmentQualityTier } from '../../progression';
import { DEFAULT_GAME_ICON_PATH } from '../../gameAssetPaths';
import { getGameQualityName } from '../../gameText';
import { qualityColors } from '../../gameColors';
import ArmoryLevelSlots from './ArmoryLevelSlots.vue';

const { scenarioReadOnly } = useTimelineEditorAccess();

const props = defineProps<{ gear: GearCard | null }>();
const emit = defineEmits<{ close: []; update: [changes: GearArtificingChanges] }>();
const { t, locale } = useI18n({ useScope: 'global' });
const quality = computed(() => getEquipmentQualityTier(props.gear?.definition.levelRequirement));
const qualityName = computed(() => getGameQualityName(quality.value, locale.value));
const qualityColor = computed(() => qualityColors[quality.value] ?? props.gear?.levelColor);

function setLevel(index: number, level: number) {
  const gear = props.gear;
  if (!gear?.isArtificable) return;
  const levels = [...gear.levels];
  levels[index] = level;
  emit('update', { [gear.slot]: levels });
}
</script>

<template>
  <InputRegionBoundary label="gear-instance" :active="gear !== null" modal>
    <EaDialog
      :model-value="gear !== null"
      width="560px"
      append-to-body
      align-center
      class="armory-dialog next-armory-dialog"
      @update:model-value="!$event && emit('close')"
    >
      <template v-if="gear">
        <div class="layout armory-build-layout">
          <div class="header">
            <div class="portrait-frame" :style="{ borderColor: qualityColor }">
              <img
                :src="resolveImage(gear.definition.icon) || DEFAULT_GAME_ICON_PATH"
                :alt="gear.name"
                class="portrait"
              />
            </div>
            <div class="header-info">
              <div class="name">{{ gear.name }}</div>
              <div class="tags">
                <span class="tag" :style="{ color: qualityColor, borderColor: qualityColor }">
                  {{ qualityName }}
                </span>
                <span class="tag">{{ gear.slotTypeName }}</span>
                <span v-if="gear.setName" class="tag">{{ gear.setName }}</span>
              </div>
              <div v-if="gear.definition.baseDefense" class="row">
                <span class="section-label">{{ t('armory.common.defense') }}</span>
                <span class="value">{{ gear.definition.baseDefense }}</span>
              </div>
            </div>
          </div>

          <div class="section">
            <div class="section-title">{{ t('armory.common.artificing') }}</div>
            <div v-for="row in gear.affixRows" :key="row.key" class="stat-row">
              <div class="stat-info">
                <span class="stat-name"
                  >{{ row.label }} <span class="stat-value-inline">{{ row.valueText }}</span></span
                >
              </div>
              <ArmoryLevelSlots
                v-if="gear.isArtificable"
                :level="gear.levels[row.traitIndex]!"
                :max="gear.maxLevels[row.traitIndex]!"
                :label="row.label"
                @change="setLevel(row.traitIndex, $event)"
              />
              <div v-else class="stat-locked">{{ t('armory.common.requireLevel70') }}</div>
            </div>
          </div>
        </div>
      </template>

      <template v-if="gear?.isArtificable" #footer>
        <EaDialogActions>
          <EaButton
            variant="primary"
            size="sm"
            type="button"
            :disabled="scenarioReadOnly"
            @click="emit('update', { [gear.slot]: gear.maxLevels })"
          >
            {{ t('common.max') }}
          </EaButton>
        </EaDialogActions>
      </template>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.layout {
  --portrait-size: 100px;
}
.portrait-frame {
  display: flex;
  align-items: center;
  justify-content: center;
}
.portrait {
  width: 80%;
  height: 80%;
  object-fit: contain;
}
.name {
  font-size: 20px;
}
.row {
  gap: 8px;
}
.stat-row {
  display: flex;
  align-items: center;
  padding: 8px 0;
  border-bottom: 1px solid var(--ea-border-soft, rgba(255, 255, 255, 0.04));
}
.stat-row:last-child {
  border-bottom: 0;
}
.stat-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.stat-name {
  color: var(--ea-fg, #e0e0e0);
  font-size: 13px;
  font-weight: 600;
}
.stat-value-inline {
  margin-left: 6px;
  color: var(--ea-fg-muted, #aaa);
  font-weight: 400;
}
.stat-locked {
  color: var(--ea-fg-muted);
  font-size: 12px;
}
</style>
