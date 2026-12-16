<script setup lang="ts" generic="T extends RosterItem">
import { computed, ref, watch } from 'vue';
import type { TrackGearSlot } from '../../../core/project/trackEquipment';
import { rankedGroups, byName, getRarityColor, type RosterItem } from '../../appearance/loadout';
import { getEquipmentLevelColor } from '../../progression';
import { matchesLocalizedNameSearch } from './localizedNameSearch';
import { Search } from '@element-plus/icons-vue';
import { EaArrowOutIcon, EaButton, EaDialog, EaInput } from '../../../design-system/index';
import './selectionDialog.css';

const props = defineProps<{
  items: readonly T[];
  emptyLabel: string;
  selection:
    | { kind: 'operator'; team: readonly string[] }
    | { kind: 'weapon' }
    | { kind: 'gear'; slot: TrackGearSlot };
  title: string;
  searchPlaceholder: string;
  selectedSlug: string | null;
  clearTitle?: string;
}>();
const emit = defineEmits<{ close: []; clear: []; select: [slug: string] }>();
const search = ref('');
const activeSlotKey = computed(() =>
  props.selection.kind === 'gear' ? props.selection.slot : undefined,
);
const operatorList = computed(() => props.selection.kind === 'operator');
watch(activeSlotKey, () => {
  search.value = '';
});
const groups = computed(() => {
  const filtered = props.items.filter(item => matchesLocalizedNameSearch(item.name, search.value));
  return rankedGroups(
    filtered,
    item => ('level' in item ? item.level : item.rarity || 0),
    activeSlotKey.value ? byName : undefined,
  );
});
function selected(slug: string) {
  const selection = props.selection;
  return selection.kind === 'operator'
    ? selection.team.includes(slug)
    : props.selectedSlug === slug;
}
</script>

<template>
  <EaDialog
    model-value
    :title="title"
    width="600px"
    align-center
    class="char-selector-dialog"
    scroll-mode="body"
    append-to-body
    @closed="emit('close')"
  >
    <div class="selector-header">
      <slot name="tabs" />
      <div class="header-left-group">
        <EaInput
          v-model="search"
          :placeholder="searchPlaceholder"
          :prefix-icon="Search"
          clearable
          style="width: 180px"
        />
        <EaButton
          class="selector-unequip-button"
          type="button"
          :disabled="selectedSlug === null"
          :title="clearTitle ?? $t('common.unequip')"
          @click="emit('clear')"
        >
          <EaArrowOutIcon />
          {{ $t('common.unequip') }}
        </EaButton>
        <slot name="actions" />
      </div>
      <slot name="filters" />
    </div>
    <div
      class="roster-scroll-container"
      :key="activeSlotKey"
      :id="activeSlotKey ? 'gear-selector-list' : undefined"
      :role="activeSlotKey ? 'tabpanel' : undefined"
      :aria-labelledby="activeSlotKey ? `gear-selector-tab-${activeSlotKey}` : undefined"
    >
      <template v-for="[rank, list] in groups" :key="rank">
        <div
          class="rarity-header"
          :class="activeSlotKey ? undefined : `header-rarity-${rank}`"
          :style="{ color: activeSlotKey ? getEquipmentLevelColor(rank) : getRarityColor(rank) }"
        >
          <span class="rarity-label">{{ activeSlotKey ? `Lv${rank}` : `${rank} ★` }}</span>
          <div class="rarity-line"></div>
        </div>
        <div class="roster-grid">
          <EaButton
            v-for="item in list"
            :key="item.slug"
            class="roster-card"
            :class="[
              activeSlotKey ? 'equipment-roster-card' : `rarity-${rank}-style`,
              { 'operator-roster-card': operatorList },
            ]"
            variant="ghost"
            :pressed="selected(item.slug)"
            @click="emit('select', item.slug)"
          >
            <slot :item="item" />
            <div
              v-if="selected(item.slug)"
              class="in-team-tag"
              :class="{ 'weapon-equipped': !operatorList }"
            >
              {{
                $t(
                  operatorList
                    ? 'timelineGrid.operatorDialog.inTeam'
                    : 'timelineGrid.weaponDialog.equipped',
                )
              }}
            </div>
          </EaButton>
        </div>
      </template>
      <div v-if="groups.length === 0" class="empty-roster">{{ emptyLabel }}</div>
    </div>
  </EaDialog>
</template>
