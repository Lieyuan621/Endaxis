<script setup lang="ts">
import SelectionCardTooltip from './SelectionCardTooltip.vue';
import SelectionIconFrame from './SelectionIconFrame.vue';
import { resolveImage } from '../../imageResources';
import { computed, ref } from 'vue';
import { primaryModifier } from '../../keyboard/primaryModifier';
import {
  useKeyboardInputRegion,
  useKeyboardShortcutScope,
} from '../../keyboard/keyboardShortcutRouter';
import LoadoutSelectionDialog from './LoadoutSelectionDialog.vue';
import { useI18n } from 'vue-i18n';
import { getWeaponGameName } from '../../gameText';
import '../../presentation';
import type { WeaponDefinition } from '../../../core/game-data/equipmentDefinition';
import WeaponSelectionTooltip from './WeaponSelectionTooltip.vue';
import { DEFAULT_WEAPON_ICON_PATH } from '../../gameAssetPaths';

const props = defineProps<{
  weapons: readonly WeaponDefinition[];
  selectedSlug: string | null;
}>();

const emit = defineEmits<{
  close: [];
  select: [slug: string];
  clear: [];
}>();

const { t, locale } = useI18n({ useScope: 'global' });
const fullPotential = ref(false);
const modifier = primaryModifier();
const region = useKeyboardInputRegion({
  label: 'weapon-selection',
  modal: true,
  active: () => true,
});
useKeyboardShortcutScope({
  id: 'weapon-selection',
  region,
  priority: 0,
  active: () => true,
  blockLowerScopes: true,
  handle: () => false,
  observeKeyboardState: event => {
    fullPotential.value = event?.[modifier.key] ?? false;
  },
});

const items = computed(() =>
  props.weapons.map(definition => {
    const presentationSlug = definition.assetSlug ?? definition.slug;
    return {
      definition,
      slug: definition.slug,
      rarity: definition.rarity,
      name: definition.displayName ?? getWeaponGameName(presentationSlug, locale.value),
    };
  }),
);
</script>

<template>
  <LoadoutSelectionDialog
    :items="items"
    :selection="{ kind: 'weapon' }"
    :empty-label="t('timeline.weaponDialog.empty')"
    @select="emit('select', $event)"
    :title="t('timeline.weaponDialog.title')"
    :search-placeholder="t('timelineGrid.weaponDialog.searchPlaceholder')"
    :selected-slug="selectedSlug"
    @clear="emit('clear')"
    @close="emit('close')"
  >
    <template #default="{ item: weapon }"
      ><SelectionCardTooltip popper-class="weapon-selection-preview-popper">
        <template #content>
          <WeaponSelectionTooltip
            :weapon="weapon.definition"
            :name="weapon.name"
            :full-potential="fullPotential"
          />
        </template>

        <SelectionIconFrame :rarity="weapon.definition.rarity">
          <img
            :src="resolveImage(weapon.definition.icon) || DEFAULT_WEAPON_ICON_PATH"
            alt=""
            loading="lazy"
          />
        </SelectionIconFrame>
        <div class="card-name">{{ weapon.name }}</div>
      </SelectionCardTooltip></template
    >
  </LoadoutSelectionDialog>
</template>
