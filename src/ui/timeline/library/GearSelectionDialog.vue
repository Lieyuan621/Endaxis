<script setup lang="ts">
import { TRACK_GEAR_SLOTS, type TrackGearSlot } from '../../../core/project/trackEquipment';
import SelectionCardTooltip from './SelectionCardTooltip.vue';
import SelectionIconFrame from './SelectionIconFrame.vue';
import { resolveImage } from '../../imageResources';
import { EaButton, EaChevronIcon, EaCollapse, EaFilterChip, EaTabs } from '@/design-system';
import { rankedGroups, byName } from '../../appearance/loadout';
import { computed, ref, watch } from 'vue';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import LoadoutSelectionDialog from './LoadoutSelectionDialog.vue';
import { useI18n } from 'vue-i18n';
import { gearPieceName, type LoadoutText } from './loadoutText';
import { getEquipmentLevelColor } from '../../progression';
import type { GearDefinition } from '../../../core/game-data/equipmentDefinition';
import type { OperatorDefinition } from '../../../core/game-data/operatorDefinition';
import EquipmentSelectionTooltip from './EquipmentSelectionTooltip.vue';
import { gearAffixRows } from './gearAffixPresentation';
import {
  GEAR_AFFIX_FILTER_GROUPS,
  GEAR_ATTRIBUTE_FILTER_OPTIONS,
  gearMatchesAffixFilter,
  gearMatchesAttributeFilter,
  gearMatchesOperatorAttributes,
} from './gearSelectionFilters';
import { getEquipmentModifierLabel } from './equipmentModifierPresentation';
import { DEFAULT_GAME_ICON_PATH } from '../../gameAssetPaths';

const props = defineProps<{
  gears: readonly GearDefinition[];
  selectedSlug: string | null;
  selectedArtificingLevels: readonly number[];
  activeSlotKey: TrackGearSlot;
  operatorDefinition: OperatorDefinition | null;
  gearSet: LoadoutText['gearSet'];
}>();

const emit = defineEmits<{
  close: [];
  select: [slug: string, artificingTier: number];
  clear: [];
  'change-slot': [slot: TrackGearSlot];
  'change-refine-tier': [tier: number];
}>();

const { locale, t } = useI18n({ useScope: 'global' });
// undefined 选择全部套装，null 只匹配无套装加成的装备。
const gearSetFilter = ref<string | null>();
const filtersExpanded = ref(false);
const attributeFilters = ref<string[]>([]);
const affixFilter = ref('ALL');
const levelFilter = ref<number | 'ALL'>('ALL');
const refineTier = ref(3);
const refineTiers = [0, 1, 2, 3] as const;
const slotTabs = computed(() =>
  TRACK_GEAR_SLOTS.map(slot => ({
    value: slot,
    label: t(`timelineGrid.equipmentSlot.${slot}`),
    id: `gear-selector-tab-${slot}`,
    panelId: 'gear-selector-list',
  })),
);

const currentArtificingTier = computed(() => {
  if (props.selectedArtificingLevels.length === 0) return 0;
  return Math.max(0, Math.min(3, Math.max(...props.selectedArtificingLevels)));
});

watch(
  () => props.activeSlotKey,
  () => {
    if (
      gearSetFilter.value != null &&
      !gearSets.value.some(set => set.slug === gearSetFilter.value)
    )
      gearSetFilter.value = undefined;
    if (levelFilter.value !== 'ALL' && !levels.value.includes(levelFilter.value)) {
      levelFilter.value = 'ALL';
    }
  },
);

watch(
  () => [props.activeSlotKey, props.selectedSlug, currentArtificingTier.value] as const,
  () => {
    refineTier.value = props.selectedSlug === null ? 3 : currentArtificingTier.value;
  },
  { immediate: true },
);

const gearItems = computed(() =>
  props.gears.map(definition => {
    const set = definition.gearSetSlug ? props.gearSet(definition.gearSetSlug) : null;
    return {
      definition,
      slug: definition.slug,
      level: definition.levelRequirement,
      name: gearPieceName(definition, locale.value),
      set,
      matchesOperatorAttributes: gearMatchesOperatorAttributes(
        definition,
        props.operatorDefinition,
      ),
      previewRows: gearAffixRows(definition, t),
    };
  }),
);

const gearSets = computed(() => {
  const sets = new Map<string, { name: string; level: number }>();
  for (const item of gearItems.value) {
    if (!item.set) continue;
    const { slug, name } = item.set;
    const previous = sets.get(slug);
    sets.set(slug, {
      name,
      level: Math.max(previous?.level ?? 0, item.level),
    });
  }
  return [...sets.entries()].map(([slug, set]) => ({ slug, ...set }));
});

const gearSetGroups = computed(() => rankedGroups(gearSets.value, set => set.level, byName));
const levels = computed(() =>
  [...new Set(gearItems.value.map(item => item.level))].sort((left, right) => right - left),
);

function affixLabel(value: string) {
  return value === 'primary_ability' || value === 'secondary_ability'
    ? t(`timelineGrid.equipmentDialog.percentAffixFilters.${value}`)
    : getEquipmentModifierLabel(value, t);
}

const affixFilterGroups = GEAR_AFFIX_FILTER_GROUPS.map(({ items, key, rowSize }) => ({
  key,
  rows: Array.from({ length: Math.ceil(items.length / rowSize) }, (_, index) =>
    items.slice(index * rowSize, (index + 1) * rowSize),
  ),
}));

const activeFilters = computed(() => {
  const filters = attributeFilters.value.map(value => ({
    id: `attribute:${value}`,
    label: getEquipmentModifierLabel(value, t),
    clear: () => toggleAttributeFilter(value),
  }));
  const set = gearSetFilter.value;
  if (set !== undefined)
    filters.push({
      id: 'set',
      label:
        set === null
          ? t('timeline.gearDialog.noSet')
          : (gearSets.value.find(row => row.slug === set)?.name ?? set),
      clear: () => {
        gearSetFilter.value = undefined;
      },
    });
  if (affixFilter.value !== 'ALL')
    filters.push({
      id: 'affix',
      label: affixLabel(affixFilter.value),
      clear: () => {
        affixFilter.value = 'ALL';
      },
    });
  if (levelFilter.value !== 'ALL')
    filters.push({
      id: 'level',
      label: `Lv${levelFilter.value}`,
      clear: () => {
        levelFilter.value = 'ALL';
      },
    });
  return filters;
});

const items = computed(() =>
  gearItems.value.filter(
    item =>
      (gearSetFilter.value === undefined || (item.set?.slug ?? null) === gearSetFilter.value) &&
      (levelFilter.value === 'ALL' || item.level === levelFilter.value) &&
      gearMatchesAttributeFilter(item.previewRows, attributeFilters.value) &&
      gearMatchesAffixFilter(item.previewRows, affixFilter.value),
  ),
);
function setRefineTier(tier: number): void {
  refineTier.value = tier;
  if (props.selectedSlug !== null) emit('change-refine-tier', tier);
}

function selectSlot(value: string): void {
  const slot = TRACK_GEAR_SLOTS.find(item => item === value);
  if (slot) emit('change-slot', slot);
}

function clearAllFilters() {
  for (const filter of activeFilters.value) filter.clear();
}

function toggleAttributeFilter(value: string): void {
  if (attributeFilters.value.includes(value)) {
    attributeFilters.value = attributeFilters.value.filter(filter => filter !== value);
  } else if (attributeFilters.value.length < 2) {
    attributeFilters.value = [...attributeFilters.value, value];
  }
}
</script>

<template>
  <InputRegionBoundary label="gear-selection" active modal>
    <LoadoutSelectionDialog
      :items="items"
      :empty-label="t('timelineGrid.equipmentDialog.empty')"
      :selection="{ kind: 'gear', slot: activeSlotKey }"
      @select="emit('select', $event, refineTier)"
      :title="
        t('timelineGrid.equipmentDialog.title', {
          slot: t(`timelineGrid.equipmentSlot.${activeSlotKey}`),
        })
      "
      class="gear-selector-dialog"
      :search-placeholder="t('timelineGrid.equipmentDialog.searchPlaceholder')"
      :selected-slug="selectedSlug"
      @clear="emit('clear')"
      @close="emit('close')"
    >
      <template #tabs
        ><EaTabs
          :tabs="slotTabs"
          :model-value="activeSlotKey"
          :label="t('timelineGrid.equipmentSlot.equipment')"
          size="sm"
          @update:model-value="selectSlot"
        />
      </template>
      <template #actions
        ><div class="equipment-tier-picker">
          <span class="tier-label">{{ t('timelineGrid.equipmentDialog.refine') }}</span>
          <div class="equipment-refine-buttons">
            <EaFilterChip
              size="sm"
              v-for="tier in refineTiers"
              :key="tier"
              class="equipment-refine-btn"
              @click="setRefineTier(tier)"
              :selected="refineTier === tier"
            >
              {{ tier === 0 ? t('timelineGrid.equipmentDialog.refineBase') : tier }}
            </EaFilterChip>
          </div>
        </div>
      </template>
      <template #filters
        ><div class="equipment-filter-section">
          <div class="equipment-filter-heading">
            <button
              class="equipment-filter-toggle"
              type="button"
              :aria-expanded="filtersExpanded"
              :aria-controls="filtersExpanded ? 'gear-filter-options' : undefined"
              @click="filtersExpanded = !filtersExpanded"
            >
              <EaChevronIcon :direction="filtersExpanded ? 'up' : 'down'" :size="16" />
              {{ t('timelineGrid.equipmentDialog.filters') }}
            </button>
            <span v-if="activeFilters.length === 0" class="equipment-filter-empty">{{
              t('timelineGrid.equipmentDialog.allFilters')
            }}</span>
            <EaButton
              v-if="activeFilters.length > 0"
              class="equipment-filter-clear"
              variant="secondary"
              size="sm"
              :title="t('timelineGrid.equipmentDialog.clearAllFilters')"
              :aria-label="t('timelineGrid.equipmentDialog.clearAllFilters')"
              @click="clearAllFilters"
            >
              {{ t('timelineGrid.equipmentDialog.clearFilters') }}
            </EaButton>
          </div>
          <div v-if="activeFilters.length > 0" class="equipment-filter-active">
            <button
              v-for="filter in activeFilters"
              :key="filter.id"
              class="equipment-filter-tag"
              type="button"
              :aria-label="t('timelineGrid.equipmentDialog.removeFilter', { label: filter.label })"
              :title="t('timelineGrid.equipmentDialog.removeFilter', { label: filter.label })"
              @click="filter.clear()"
            >
              <span class="equipment-filter-tag-label">{{ filter.label }}</span>
            </button>
          </div>
          <EaCollapse :expanded="filtersExpanded">
            <div id="gear-filter-options" class="equipment-filter-panel">
              <div class="equipment-filter-group">
                <span class="equipment-filter-label">{{
                  t('timelineGrid.equipmentDialog.attributeFilter')
                }}</span>
                <div class="equipment-attribute-filter-options">
                  <EaFilterChip
                    type="button"
                    :selected="attributeFilters.length === 0"
                    accent="#2dd4bf"
                    @click="attributeFilters = []"
                  >
                    {{ t('timelineGrid.equipmentDialog.allAttributes') }}
                  </EaFilterChip>
                  <EaFilterChip
                    v-for="option in GEAR_ATTRIBUTE_FILTER_OPTIONS"
                    :key="option.value"
                    :selected="attributeFilters.includes(option.value)"
                    :disabled="
                      attributeFilters.length >= 2 && !attributeFilters.includes(option.value)
                    "
                    :accent="option.accent"
                    @click="toggleAttributeFilter(option.value)"
                  >
                    {{ getEquipmentModifierLabel(option.value, t) }}
                  </EaFilterChip>
                </div>
              </div>
              <div class="equipment-filter-group">
                <span class="equipment-filter-label">{{
                  t('timelineGrid.equipmentDialog.gearSetFilter')
                }}</span>
                <div class="equipment-filter-content">
                  <div class="equipment-filter-reset">
                    <EaFilterChip
                      type="button"
                      :selected="gearSetFilter === undefined"
                      accent="#2dd4bf"
                      @click="gearSetFilter = undefined"
                    >
                      {{ t('timelineGrid.equipmentDialog.allCategories') }}
                    </EaFilterChip>
                    <EaFilterChip
                      type="button"
                      :selected="gearSetFilter === null"
                      accent="#888"
                      @click="gearSetFilter = null"
                    >
                      {{ t('timeline.gearDialog.noSet') }}
                    </EaFilterChip>
                  </div>
                  <div class="equipment-set-filter-strip">
                    <div
                      v-for="[level, sets] in gearSetGroups"
                      :key="level"
                      class="equipment-set-filter-group"
                    >
                      <span class="equipment-set-filter-level">{{
                        t('timelineGrid.equipmentDialog.gearSetMaxLevel', { level: level })
                      }}</span>
                      <div class="equipment-set-filter-options">
                        <EaFilterChip
                          v-for="gearSet in sets"
                          :key="gearSet.slug"
                          :selected="gearSetFilter === gearSet.slug"
                          accent="#2dd4bf"
                          @click="gearSetFilter = gearSet.slug"
                        >
                          {{ gearSet.name }}
                        </EaFilterChip>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="equipment-filter-group">
                <span class="equipment-filter-label">{{
                  t('timelineGrid.equipmentDialog.affixGroup')
                }}</span>
                <div class="equipment-filter-content">
                  <div class="equipment-filter-reset">
                    <EaFilterChip
                      type="button"
                      :selected="affixFilter === 'ALL'"
                      accent="#2dd4bf"
                      @click="affixFilter = 'ALL'"
                    >
                      {{ t('timelineGrid.equipmentDialog.allAffixes') }}
                    </EaFilterChip>
                  </div>
                  <div class="equipment-affix-filter-strip">
                    <div
                      v-for="group in affixFilterGroups"
                      :key="group.key"
                      class="equipment-affix-filter-group"
                    >
                      <div
                        v-for="(row, rowIndex) in group.rows"
                        :key="`${group.key}_${rowIndex}`"
                        class="equipment-affix-filter-row"
                      >
                        <EaFilterChip
                          v-for="option in row"
                          :key="option.value"
                          :selected="affixFilter === option.value"
                          :accent="option.accent"
                          @click="affixFilter = option.value"
                        >
                          {{ affixLabel(option.value) }}
                        </EaFilterChip>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
              <div class="equipment-filter-group">
                <span class="equipment-filter-label">{{
                  t('timelineGrid.equipmentDialog.levelFilter')
                }}</span>
                <div class="element-filters">
                  <EaFilterChip
                    type="button"
                    :selected="levelFilter === 'ALL'"
                    accent="#2dd4bf"
                    @click="levelFilter = 'ALL'"
                  >
                    {{ t('timelineGrid.equipmentDialog.allLevels') }}
                  </EaFilterChip>
                  <EaFilterChip
                    v-for="level in levels"
                    :key="level"
                    :selected="levelFilter === level"
                    :accent="getEquipmentLevelColor(level)"
                    @click="levelFilter = level"
                  >
                    Lv{{ level }}
                  </EaFilterChip>
                </div>
              </div>
            </div>
          </EaCollapse>
        </div>
      </template>
      <template #default="{ item: gear }"
        ><SelectionCardTooltip popper-class="equipment-selection-preview-popper">
          <template #content>
            <EquipmentSelectionTooltip
              :name="gear.name"
              :affix-rows="gear.previewRows"
              :gear-set-name="gear.set?.name ?? ''"
              :gear-set-description="gear.set?.description ?? ''"
            />
          </template>

          <SelectionIconFrame
            :equipment-level="gear.definition.levelRequirement"
            :class="{ 'is-ability-match-both': gear.matchesOperatorAttributes }"
          >
            <div class="eq-affix-icon-stack">
              <div
                v-for="icon in gear.previewRows"
                :key="icon.key"
                class="eq-affix-icon-cell"
                :class="{
                  'has-img': Boolean(icon.src),
                  'has-hollow-marker': icon.marker === 'hollow-dot',
                }"
                :title="icon.title"
              >
                <span class="eq-affix-icon-dot" aria-hidden="true"></span>
                <svg
                  v-if="icon.marker === 'hollow-dot'"
                  class="eq-affix-icon-hollow"
                  viewBox="0 0 12 12"
                  aria-hidden="true"
                >
                  <circle
                    cx="6"
                    cy="6"
                    r="3.25"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                  />
                </svg>
                <img
                  v-else-if="icon.src"
                  class="eq-affix-icon-img"
                  :src="icon.src"
                  alt=""
                  @error="
                    ($event.currentTarget as HTMLImageElement)
                      .closest('.eq-affix-icon-cell')
                      ?.classList.add('img-failed')
                  "
                  @load="
                    ($event.currentTarget as HTMLImageElement)
                      .closest('.eq-affix-icon-cell')
                      ?.classList.remove('img-failed')
                  "
                />
              </div>
            </div>
            <img
              :src="resolveImage(gear.definition.icon) || DEFAULT_GAME_ICON_PATH"
              :alt="gear.name"
              loading="lazy"
            />
          </SelectionIconFrame>
          <div class="card-name">{{ gear.name }}</div>
        </SelectionCardTooltip></template
      >
    </LoadoutSelectionDialog>
  </InputRegionBoundary>
</template>
