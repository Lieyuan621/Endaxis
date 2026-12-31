<script lang="ts">
import { defineLazyDialog } from '../defineLazyDialog';

const OperatorSelectionDialog = defineLazyDialog(() => import('./OperatorSelectionDialog.vue'));
const WeaponSelectionDialog = defineLazyDialog(() => import('./WeaponSelectionDialog.vue'));
const GearSelectionDialog = defineLazyDialog(() => import('./GearSelectionDialog.vue'));
const LoadoutBuildDialog = defineLazyDialog(() => import('./LoadoutBuildDialog.vue'));
const OperatorBuildDialog = defineLazyDialog(() => import('./OperatorBuildDialog.vue'));
const WeaponBuildDialog = defineLazyDialog(() => import('./WeaponBuildDialog.vue'));
const GearLoadoutBuildDialog = defineLazyDialog(() => import('./GearLoadoutBuildDialog.vue'));
const OperatorPanelDialog = defineLazyDialog(() => import('./OperatorPanelDialog.vue'));
</script>

<script setup lang="ts">
import { computed } from 'vue';
import type { BuildAttributeModifier } from '../../../application/simulation/scenarioBuildAttributes';
import type { MechanicSelectionDocument } from '../../../core/project/schema';
import type { PublishedBuffSource } from '../results/publishedBuffSource';
import type { LoadoutText } from './loadoutText';
import type { useTimelineLoadoutEditor } from './useTimelineLoadoutEditor';

const emit = defineEmits<{ importTeam: [] }>();
const props = defineProps<{
  editor: ReturnType<typeof useTimelineLoadoutEditor>;
  names: LoadoutText;
  selections: readonly MechanicSelectionDocument[];
  weapons: ReadonlyMap<string, PublishedBuffSource>;
  modifierSourceName: (source: BuildAttributeModifier) => string | undefined;
}>();

const {
  loadoutDialog: dialog,
  selectedLoadoutModel: model,
  selectedPanel: panel,
  selectableOperators,
  selectableWeapons,
  selectableGears,
  selectedGearBuild,
  buildAttributes,
} = props.editor;
const team = computed(() =>
  props.editor.loadoutModels.value.flatMap(track =>
    track.operator ? [track.operator.operatorSlug] : [],
  ),
);
const hasGear = computed(() => Object.values(model.value.gears).some(Boolean));
const embedded = computed(
  () => dialog.value?.kind === 'build' && dialog.value.section === undefined,
);
const operatorName = computed(() =>
  model.value.operator ? props.names.operator(model.value.operator.operatorSlug) : '',
);
</script>

<template>
  <OperatorSelectionDialog
    v-if="dialog?.kind === 'operator'"
    :operators="selectableOperators"
    :selected-slug="model.operator?.operatorSlug ?? null"
    :selected-slugs="team"
    @import-team="emit('importTeam')"
    @close="dialog = null"
    @select="editor.selectOperator"
    @clear="editor.selectOperator(null)"
  />
  <WeaponSelectionDialog
    v-else-if="dialog?.kind === 'weapon'"
    :weapons="selectableWeapons"
    :selected-slug="model.weapon?.weaponSlug ?? null"
    @close="dialog = null"
    @select="editor.selectWeapon"
    @clear="editor.selectWeapon(null)"
  />
  <GearSelectionDialog
    v-else-if="dialog?.kind === 'gear'"
    :gears="selectableGears"
    :selected-slug="selectedGearBuild?.gearSlug ?? null"
    :selected-artificing-levels="selectedGearBuild?.artificingLevels ?? []"
    :active-slot-key="dialog.slot"
    :operator-definition="model.operator?.definition ?? null"
    :gear-set="names.gearSet"
    @close="dialog = null"
    @select="editor.selectGear"
    @clear="editor.selectGear(null)"
    @change-slot="editor.switchGearDialogSlot"
    @change-refine-tier="editor.changeGearRefineTier"
  />

  <LoadoutBuildDialog
    v-else-if="dialog?.kind === 'build' && model.operator"
    :section="dialog.section"
    :operator-name="operatorName"
    :has-weapon="model.weapon !== null"
    :has-gear="hasGear"
    @close="dialog = null"
  >
    <template #operator>
      <OperatorBuildDialog
        :embedded="embedded"
        @close="dialog = null"
        v-if="model.operator"
        :operator="model.operator"
        :build-attributes="panel?.attributes ?? null"
        @change="editor.updateOperatorBuild"
      />
    </template>
    <template #weapon>
      <WeaponBuildDialog
        v-if="model.weapon !== null"
        :embedded="embedded"
        @close="dialog = null"
        :weapon="model.weapon"
        @change="editor.updateWeaponBuild"
      />
    </template>
    <template #gear>
      <GearLoadoutBuildDialog
        v-if="hasGear"
        :embedded="embedded"
        @close="dialog = null"
        :gears="model.gears"
        :gear-set="names.gearSet"
        @update="editor.updateGearBuild"
      />
    </template>
  </LoadoutBuildDialog>

  <OperatorPanelDialog
    v-else-if="dialog?.kind === 'panel'"
    :panel="panel"
    :build-modifiers="panel ? buildAttributes?.operatorModifiers.get(panel.operatorId) : undefined"
    :build-modifier-source-name="modifierSourceName"
    :mechanic-selections="selections"
    :build-attributes="panel ? buildAttributes?.operators.get(panel.operatorId) : undefined"
    :operator="model.operator?.definition ?? null"
    :operator-name="operatorName"
    :weapons="weapons"
    @close="dialog = null"
  />
</template>
