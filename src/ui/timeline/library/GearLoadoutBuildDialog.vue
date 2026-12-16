<script setup lang="ts">
import {
  GEAR_SET_REQUIRED_PIECES,
  TRACK_GEAR_SLOTS,
  type TrackGearSlot,
} from '../../../core/project/trackEquipment';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { resolveImage } from '../../imageResources';
import { EaButton, EaDialogActions, EaFilterChip } from '../../../design-system/index';
import { computed, ref } from 'vue';
import BuildDialogSurface from './BuildDialogSurface.vue';
import { useI18n } from 'vue-i18n';
import './armoryDialog.css';
import { activeGearSets, type LoadoutText } from './loadoutText';
import { GameRichTextRenderer } from '../../presentation';
import { resolveGearArtificingLevels } from '../../../core/game-data/buildProgression';
import type { GearArtificingChanges } from '../../../application/editor/trackCommands';
import type { GearSlotsViewModel } from './loadoutBuildViewModel';
import { DEFAULT_GAME_ICON_PATH } from '../../gameAssetPaths';
import { gearCard } from './gearAffixPresentation';
import GearInstanceDialog from './GearInstanceDialog.vue';

const { scenarioReadOnly } = useTimelineEditorAccess();

const props = defineProps<{
  embedded?: boolean;
  gears: GearSlotsViewModel;
  gearSet: LoadoutText['gearSet'];
}>();

const emit = defineEmits<{
  close: [];
  update: [changes: GearArtificingChanges];
}>();

const { t, locale } = useI18n({ useScope: 'global' });
const editingSlot = ref<TrackGearSlot | null>(null);

const slots = computed(() =>
  TRACK_GEAR_SLOTS.map(slot => {
    const build = props.gears[slot];
    return {
      slot,
      gear:
        build &&
        gearCard(build, props.gearSet, locale.value, (key, named) => String(t(key, named ?? {}))),
    };
  }),
);
const editingGear = computed(
  () => slots.value.find(row => row.slot === editingSlot.value)?.gear ?? null,
);

function maxOut(): void {
  const changes: GearArtificingChanges = {};
  for (const { slot, gear } of slots.value) {
    if (gear?.isArtificable) changes[slot] = gear.maxLevels;
  }
  if (Object.keys(changes).length) emit('update', changes);
}

const activeSetBonuses = computed(() =>
  activeGearSets(Object.values(props.gears), props.gearSet).filter(set => set.description !== null),
);
</script>

<template>
  <BuildDialogSurface
    :embedded="embedded"
    width="980px"
    panel-class="gear-loadout-dialog next-armory-dialog"
    @close="emit('close')"
  >
    <div class="loadout-layout">
      <div
        v-for="{ slot, gear } in slots"
        :key="slot"
        class="gear-slot-card"
        :class="{ 'is-empty': !gear }"
      >
        <div class="slot-head">
          <div class="slot-title">{{ t(`timelineGrid.equipmentSlot.${slot}`) }}</div>
          <div v-if="gear" class="slot-tags">
            <span
              class="slot-tag"
              :style="{ color: gear.levelColor, borderColor: gear.levelColor }"
            >
              Lv{{ gear.definition.levelRequirement }}
            </span>
            <span class="slot-tag">{{ gear.slotTypeName }}</span>
          </div>
        </div>

        <template v-if="gear">
          <div class="gear-main">
            <div class="gear-icon-frame" :style="{ borderColor: gear.levelColor }">
              <img
                :src="resolveImage(gear.definition.icon) || DEFAULT_GAME_ICON_PATH"
                :alt="gear.name"
                class="gear-icon"
              />
            </div>
            <div class="gear-info">
              <div class="gear-name">{{ gear.name }}</div>
              <div class="gear-subline">
                Lv{{ gear.definition.levelRequirement
                }}<span v-if="gear.setName"> / {{ gear.setName }}</span>
              </div>
              <div v-if="gear.affixRows.length > 0" class="stat-list">
                <div v-for="row in gear.affixRows" :key="row.key" class="stat-row">
                  <span>{{ row.label }}</span>
                  <strong>{{ row.valueText }}</strong>
                </div>
              </div>
            </div>
          </div>

          <div class="gear-card-controls">
            <div class="refine-row">
              <span class="refine-label">
                {{ t('timelineGrid.equipmentDialog.refine') }}
              </span>
              <span v-if="gear.levels.length > 0" class="refine-mixed">
                {{ gear.levels.join('/') }}
              </span>
              <div v-if="gear.isArtificable" class="refine-buttons">
                <EaFilterChip
                  size="sm"
                  v-for="level in gear.tiers"
                  :key="`${slot}-${level}`"
                  class="refine-btn"
                  :disabled="scenarioReadOnly"
                  @click="
                    emit('update', { [slot]: resolveGearArtificingLevels(gear.definition, level) })
                  "
                  :selected="gear.uniform === level"
                >
                  {{ level === 0 ? t('timelineGrid.equipmentDialog.refineBase') : level }}
                </EaFilterChip>
              </div>
              <span v-else class="refine-locked">
                {{ t('actionLibrary.hints.noRefineNonGold') }}
              </span>
            </div>
            <div class="slot-actions">
              <EaButton size="sm" type="button" @click="editingSlot = slot">
                {{ t('actionLibrary.buttons.editItem') }}
              </EaButton>
            </div>
          </div>
        </template>

        <div v-else class="empty-slot">
          {{ t('actionLibrary.fallback.noEquip') }}
        </div>
      </div>

      <div v-if="activeSetBonuses.length > 0" class="gear-set-bonus-panel">
        <div class="gear-set-bonus-title">
          {{ t('timelineGrid.equipmentDialog.setBonusTitle') }}
        </div>
        <div v-for="bonus in activeSetBonuses" :key="bonus.slug" class="gear-set-bonus-entry">
          <div class="gear-set-bonus-head">
            <span class="gear-set-bonus-name">{{ bonus.name }}</span>
            <span class="gear-set-bonus-count">
              {{
                t('timelineGrid.equipmentDialog.setBonusEquipped', {
                  count: bonus.equippedCount,
                  required: GEAR_SET_REQUIRED_PIECES,
                })
              }}
            </span>
          </div>
          <GameRichTextRenderer
            class="gear-set-bonus-desc"
            :text="bonus.description ?? ''"
            :locale="locale"
          />
        </div>
      </div>
    </div>

    <GearInstanceDialog
      :gear="editingGear"
      @close="editingSlot = null"
      @update="emit('update', $event)"
    />
    <template #footer>
      <EaDialogActions>
        <EaButton variant="primary" size="sm" :disabled="scenarioReadOnly" @click="maxOut">
          {{ t('common.max') }}
        </EaButton>
      </EaDialogActions>
    </template>
  </BuildDialogSurface>
</template>

<style scoped>
.loadout-layout {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}

.gear-slot-card {
  min-height: 230px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  border: 1px solid var(--ea-border-soft, rgba(255, 255, 255, 0.08));
  background: var(--ea-fill-soft, rgba(255, 255, 255, 0.03));
}

.gear-slot-card.is-empty {
  justify-content: space-between;
  opacity: 0.65;
}

.slot-head,
.gear-set-bonus-head,
.refine-row {
  display: flex;
  align-items: center;
}

.slot-actions {
  display: flex;
  gap: 8px;
}

.gear-card-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: auto;
}

.gear-card-controls .slot-actions {
  margin-left: auto;
}

.slot-head {
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.slot-title,
.gear-name {
  color: var(--ea-fg, #f0f0f0);
  font-weight: 700;
}

.slot-title {
  font-size: 14px;
  letter-spacing: 1px;
}

.slot-tags,
.refine-buttons {
  display: flex;
  gap: 6px;
}

.slot-tag {
  padding: 2px 8px;
  color: var(--ea-fg-muted, #bbb);
  font-size: 10px;
  border: 1px solid var(--ea-border-strong, #555);
  background: var(--ea-fill-soft, rgba(255, 255, 255, 0.04));
}

.gear-main {
  display: flex;
  gap: 14px;
  min-width: 0;
}

.gear-icon-frame {
  width: 76px;
  height: 76px;
  flex: 0 0 76px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 2px solid var(--ea-border-strong);
}

.gear-icon {
  width: 72%;
  height: 72%;
  object-fit: contain;
}

.gear-info {
  min-width: 0;
  flex: 1;
}

.gear-name {
  font-size: 16px;
  line-height: 1.3;
}

.gear-subline {
  margin-top: 4px;
  color: var(--ea-dialog-hint, #999);
  font-size: 12px;
}

.stat-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 10px;
}

.stat-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  color: var(--ea-dialog-body, #bdbdbd);
  font-size: 12px;
}

.stat-row strong {
  color: var(--ea-gold);
  font-family: 'Roboto Mono', monospace;
}

.refine-row {
  min-height: 28px;
  gap: 10px;
}

.refine-label {
  color: var(--ea-dialog-hint, #888);
  font-size: 11px;
  letter-spacing: 1px;
  text-transform: uppercase;
}

.refine-mixed {
  color: var(--ea-gold);
  font-family: 'Roboto Mono', monospace;
  font-size: 12px;
}

.refine-btn {
  min-width: 34px;
  height: 24px;
  padding: 0 8px;
}

.refine-locked,
.empty-slot {
  color: var(--ea-dialog-hint, #777);
  font-size: 12px;
}

.gear-set-bonus-panel {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 13px 14px;
  border: 1px solid var(--ea-border-soft, rgba(255, 255, 255, 0.08));
  background: var(--ea-fill-soft, rgba(255, 255, 255, 0.03));
}

.gear-set-bonus-title {
  color: var(--ea-fg-secondary, #d6d6d6);
  font-size: 13px;
  font-weight: 800;
  letter-spacing: 1px;
}

.gear-set-bonus-entry {
  display: flex;
  flex-direction: column;
  gap: 6px;
  color: var(--ea-fg-secondary, #d6d6d6);
  font-size: 12px;
  line-height: 1.55;
}

.gear-set-bonus-head {
  gap: 8px;
  min-width: 0;
}

.gear-set-bonus-name {
  min-width: 0;
  color: var(--ea-gear-accent-fg, #2dd4bf);
  font-size: 14px;
  font-weight: 800;
}

.gear-set-bonus-count {
  margin-left: auto;
  color: var(--ea-gear-accent-fg, #2dd4bf);
  font-family: 'Roboto Mono', monospace;
  white-space: nowrap;
  opacity: 0.85;
}

.gear-set-bonus-desc {
  color: var(--ea-fg-secondary, #d0d0d0);
}

.footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  width: 100%;
}

@media (max-width: 760px) {
  .loadout-layout {
    grid-template-columns: minmax(0, 1fr);
  }

  .gear-set-bonus-panel {
    grid-column: 1;
  }
}
</style>
