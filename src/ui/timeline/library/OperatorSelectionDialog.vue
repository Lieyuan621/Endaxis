<script setup lang="ts">
import SelectionIconFrame from './SelectionIconFrame.vue';
import { useTimelineEditorAccess } from '../timelineEditorAccess';
import { EaButton, EaFilterChip } from '../../../design-system/index';
import { computed, ref } from 'vue';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import LoadoutSelectionDialog from './LoadoutSelectionDialog.vue';
import { useI18n } from 'vue-i18n';
import { getGameClassName, getGameElementName, getOperatorGameName } from '../../../data/gameText';
import type {
  DamageElement,
  OperatorDefinition,
  OperatorRole,
} from '../../../core/game-data/operatorDefinition';
import { projectOperatorSupport } from './operatorSupportViewModel';
import OperatorSupportNotice from './OperatorSupportNotice.vue';
import OperatorAvatar from '../../components/OperatorAvatar.vue';
import { getElementIconPath, getOperatorAvatarPath } from '../../gameAssetPaths';

const props = defineProps<{
  operators: readonly OperatorDefinition[];
  selectedSlug: string | null;
  selectedSlugs: readonly string[];
}>();

const emit = defineEmits<{
  close: [];
  select: [slug: string];
  clear: [];
  importTeam: [];
}>();

const { scenarioReadOnly } = useTimelineEditorAccess();
const { t, locale } = useI18n({ useScope: 'global' });
const elementFilter = ref<DamageElement | 'ALL'>('ALL');
const classFilter = ref<OperatorRole | 'ALL'>('ALL');

const elementColors: Readonly<Record<DamageElement, string>> = {
  physical: '#8c8c8c',
  heat: '#ff4d4f',
  cryo: '#00e5ff',
  electric: '#f0b23c',
  nature: '#52c41a',
};

const elementFilters = computed(() => [
  { label: t('timelineGrid.elementFilter.all'), value: 'ALL' as const, color: '#888' },
  ...(['physical', 'heat', 'cryo', 'electric', 'nature'] as const).map(element => ({
    label: getGameElementName(element, locale.value),
    value: element,
    color: elementColors[element],
  })),
]);

const classFilters = computed(() => [
  { label: t('timelineGrid.classFilter.all'), value: 'ALL' as const },
  ...(['guard', 'caster', 'defender', 'vanguard', 'striker', 'supporter'] as const).map(
    operatorClass => ({
      label: getGameClassName(operatorClass, locale.value),
      value: operatorClass,
    }),
  ),
]);

const operatorItems = computed(() =>
  props.operators.map(operator => {
    const assetSlug = operator.assetSlug ?? operator.slug;
    const name = operator.displayName ?? getOperatorGameName(assetSlug, locale.value);
    const elementName = getGameElementName(operator.element, locale.value);
    return {
      slug: operator.slug,
      name,
      avatar: getOperatorAvatarPath(assetSlug),
      rarity: Number(operator.rarity) || 0,
      element: operator.element,
      elementName,
      role: operator.role,
      support: projectOperatorSupport(operator),
    };
  }),
);

const items = computed(() =>
  operatorItems.value.filter(
    operator =>
      (elementFilter.value === 'ALL' || operator.element === elementFilter.value) &&
      (classFilter.value === 'ALL' || operator.role === classFilter.value),
  ),
);
</script>

<template>
  <InputRegionBoundary label="operator-selection" active modal>
    <LoadoutSelectionDialog
      :items="items"
      :empty-label="t('timelineGrid.operatorDialog.empty')"
      :selection="{ kind: 'operator', team: selectedSlugs }"
      @select="emit('select', $event)"
      :title="t('timelineGrid.operatorDialog.title')"
      :clear-title="t('timelineGrid.operatorDialog.clearTrack')"
      :search-placeholder="t('timelineGrid.operatorDialog.searchPlaceholder')"
      :selected-slug="selectedSlug"
      @clear="emit('clear')"
      @close="emit('close')"
    >
      <template #actions>
        <EaButton :disabled="scenarioReadOnly" @click="emit('importTeam')">{{
          t('teamScan.title')
        }}</EaButton>
      </template>
      <template #filters
        ><div class="element-filters">
          <EaFilterChip
            v-for="element in elementFilters"
            :key="element.value"
            :selected="elementFilter === element.value"
            :accent="element.color"
            @click="elementFilter = element.value"
          >
            {{ element.label }}
          </EaFilterChip>
        </div>
        <div class="class-filters">
          <EaFilterChip
            v-for="operatorClass in classFilters"
            :key="operatorClass.value"
            :selected="classFilter === operatorClass.value"
            @click="classFilter = operatorClass.value"
          >
            {{ operatorClass.label }}
          </EaFilterChip>
        </div>
      </template>
      <template #default="{ item: operator }"
        ><SelectionIconFrame :rarity="operator.rarity">
          <OperatorSupportNotice :support="operator.support" compact />
          <OperatorAvatar :src="operator.avatar" loading="lazy" />
          <div
            class="element-badge"
            :class="{ 'is-physical': operator.element === 'physical' }"
            :style="{ backgroundColor: elementColors[operator.element] }"
            :title="operator.elementName"
          >
            <img :src="getElementIconPath(operator.element)" alt="" loading="lazy" />
          </div>
        </SelectionIconFrame>
        <div class="card-name">{{ operator.name }}</div></template
      >
    </LoadoutSelectionDialog>
  </InputRegionBoundary>
</template>
