<script setup lang="ts">
import { getRarityColor } from '../../appearance/loadout';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { resolveImage } from '../../imageResources';
import BuildProgressionHeader from './BuildProgressionHeader.vue';
import { EaButton, EaDialogActions } from '../../../design-system/index';
import { computed } from 'vue';
import BuildDialogSurface from './BuildDialogSurface.vue';
import { useI18n } from 'vue-i18n';
import './armoryDialog.css';
import {
  getGameWeaponTypeName,
  getWeaponGameName,
  getWeaponSkillDescription,
  getWeaponSkillName,
  getWeaponUiLabel,
} from '../../gameText';
import {
  buildProgression,
  weaponTraitBounds,
  type BuildLevel,
} from '../../../core/game-data/buildProgression';
import { GameRichTextRenderer } from '../../presentation';
import type { WeaponInstanceChanges } from '../../../application/editor/trackCommands';
import type { WeaponInstanceViewModel } from './loadoutBuildViewModel';
import { DEFAULT_WEAPON_ICON_PATH } from '../../gameAssetPaths';
import {
  projectMaxWeaponChanges,
  projectWeaponPotentialChange,
  projectWeaponProgressionChange,
} from './loadoutBuildProgression';
import { getWeaponTraitValueText } from './weaponTraitPresentation';
import ArmoryLevelSlots from './ArmoryLevelSlots.vue';

const { scenarioReadOnly } = useTimelineEditorAccess();

const props = defineProps<{
  embedded?: boolean;
  weapon: WeaponInstanceViewModel;
}>();

const emit = defineEmits<{
  close: [];
  change: [changes: WeaponInstanceChanges];
}>();

const { t, locale } = useI18n({ useScope: 'global' });

const potentialColor = computed(() => getRarityColor(props.weapon.definition.rarity, 'potential'));

const progression = computed(() => buildProgression(props.weapon.level, props.weapon.tuned));
const baseAttack = computed(
  () => props.weapon.definition.baseAttackAtLevelNodes[progression.value.index] ?? null,
);

const weaponTextSlug = computed(() => props.weapon.definition.assetSlug ?? props.weapon.weaponSlug);
const weaponDisplayName = computed(
  () =>
    props.weapon.definition.displayName ?? getWeaponGameName(weaponTextSlug.value, locale.value),
);

const traits = computed(() => {
  const weapon = props.weapon;
  return weapon.definition.traits.map((trait, index) => {
    const { key, levelCount } = trait;
    const level = weapon.traitLevels[index] ?? 1;
    const known = key === 'skill1' || key === 'skill2' || key === 'skill3';
    const { min, max } = weaponTraitBounds(trait, progression.value.stage, weapon.potential);
    return {
      key,
      index,
      level,
      min,
      max,
      levelCount,
      name: known
        ? getWeaponSkillName(weaponTextSlug.value, key, locale.value, t(`armory.weapon.${key}`))
        : key,
      description: known
        ? getWeaponSkillDescription(weaponTextSlug.value, key, locale.value, level)
        : undefined,
      value: getWeaponTraitValueText(trait, level),
    };
  });
});

function changeProgression(level: BuildLevel, tuned: boolean) {
  emit('change', projectWeaponProgressionChange(props.weapon, level, tuned));
}

function setPotential(potential: number): void {
  const weapon = props.weapon;
  const next = weapon.potential === potential ? potential - 1 : potential;
  emit('change', projectWeaponPotentialChange(weapon, next));
}

function setTraitLevel(index: number, level: number): void {
  const traitLevels = [...props.weapon.traitLevels];
  traitLevels[index] = level;
  emit('change', { traitLevels });
}

function tuningLabel(): string {
  const weapon = props.weapon;
  if (progression.value.canAdvance) return getWeaponUiLabel('tuned', locale.value);
  return getWeaponUiLabel(weapon.level === 90 ? 'fullyTuned' : 'tuningUnavailable', locale.value);
}
</script>

<template>
  <BuildDialogSurface
    :embedded="embedded"
    width="700px"
    panel-class="armory-dialog next-armory-dialog weapon-build-dialog"
    @close="emit('close')"
  >
    <div class="layout armory-build-layout">
      <BuildProgressionHeader
        :name="weaponDisplayName"
        :rarity="weapon.definition.rarity"
        :level="weapon.level"
        :advanced="weapon.tuned"
        :advance-label="tuningLabel()"
        @change="changeProgression"
      >
        <template #portrait
          ><img
            :src="resolveImage(weapon.definition.icon) || DEFAULT_WEAPON_ICON_PATH"
            alt=""
            class="portrait"
        /></template>
        <template #tags
          ><span class="tag">{{
            getGameWeaponTypeName(weapon.definition.weaponType, locale)
          }}</span></template
        >
        <div v-if="baseAttack !== null" class="row">
          <span class="section-label">{{ t('armory.common.baseAtk') }}</span>
          <span class="value">{{ baseAttack }}</span>
        </div>
        <template #potential
          ><EaButton
            v-for="potential in 5"
            :key="potential"
            class="diamond"
            :style="weapon.potential >= potential ? { background: potentialColor } : {}"
            :disabled="scenarioReadOnly"
            @click="setPotential(potential)"
            :pressed="weapon.potential >= potential"
        /></template>
      </BuildProgressionHeader>

      <div class="section">
        <div class="section-title">{{ t('armory.common.skills') }}</div>
        <div v-for="trait in traits" :key="trait.key" class="skill-row">
          <div class="skill-row-main">
            <div class="skill-info">
              <span class="skill-name">{{ trait.name }}</span>
              <span v-if="trait.value" class="skill-value">{{ trait.value }}</span>
            </div>
            <ArmoryLevelSlots
              class="skill-bar-area"
              :min="trait.min"
              :max="trait.max"
              :level="trait.level"
              :count="trait.levelCount"
              :label="trait.name"
              @change="setTraitLevel(trait.index, $event)"
            />
          </div>
          <GameRichTextRenderer
            v-if="trait.description"
            class="skill-description"
            :text="trait.description"
            :locale="locale"
          />
        </div>
      </div>
    </div>
    <template #footer>
      <EaDialogActions>
        <EaButton
          variant="primary"
          size="sm"
          :disabled="scenarioReadOnly"
          @click="emit('change', projectMaxWeaponChanges(weapon))"
        >
          {{ t('common.max') }}
        </EaButton>
      </EaDialogActions>
    </template>
  </BuildDialogSurface>
</template>

<style scoped>
.layout {
  --portrait-size: 120px;
}
.portrait {
  object-fit: contain;
}
.skill-row {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 0;
  border-bottom: 1px solid var(--ea-border-soft, rgba(255, 255, 255, 0.04));
}
.skill-row:last-child {
  border-bottom: none;
}
.skill-row-main {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
}
.skill-info {
  flex: 1;
  min-width: 0;
}
.skill-name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ea-fg, #e0e0e0);
}
.skill-value {
  margin-left: 8px;
  color: var(--ea-fg-muted, #aaa);
  font-size: 12px;
}
.skill-bar-area {
  --level-counter-width: 28px;
  gap: 10px;
  margin-left: auto;
}
.skill-description {
  display: block;
  color: var(--ea-dialog-body, #c8c8c8);
  font-size: 12px;
  line-height: 1.55;
}
@media (max-width: 768px) {
  .layout {
    --portrait-size: 82px;
  }
  .layout :deep(.name) {
    overflow-wrap: anywhere;
  }
  .skill-row-main {
    align-items: flex-start;
    flex-direction: column;
    gap: 8px;
  }

  .skill-bar-area {
    overflow-x: auto;
    width: 100%;
    margin-left: 0;
  }
}
</style>
