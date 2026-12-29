<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaButton, EaCheckbox } from '@/design-system';
import type { ReviewCatalog } from './reviewCatalog';
import type { GearDefinition } from '../../../core/game-data/equipmentDefinition';
import type { TrackDocument } from '../../../core/project/schema';
import {
  getOperatorGameName,
  getOperatorUiLabel,
  getWeaponGameName,
  getWeaponSkillName,
  getWeaponUiLabel,
  getGearPieceGameName,
  getGearSetGameName,
} from '../../gameText';
import { gearAffixRows } from '../library/gearAffixPresentation';
import { slots, type Slot, type Ring } from './cardPixels';
import { levels, unequipped, setGear, traitRange, type MemberChoice } from './teamBuild';
import ReviewSelect from './ReviewSelect.vue';
import type { CardReading } from './recognizeTeam';

const props = defineProps<{
  reading: CardReading;
  member: MemberChoice;
  track: TrackDocument | null;
  data: ReviewCatalog;
}>();
const { t, locale } = useI18n();
const op = computed(() => props.data.getOperator(props.member.operator ?? ''));
const weapon = computed(() => props.data.getWeapon(props.member.weapon ?? ''));
const opOptions = computed(() =>
  ordered(props.data.getOperators(), props.reading.operator.candidates).map(o => ({
    value: o.slug,
    label: o.displayName ?? getOperatorGameName(o.assetSlug ?? o.slug, locale.value),
  })),
);
const weaponOptions = computed(() => [
  { value: unequipped, label: t('actionLibrary.fallback.noWeapon') },
  ...ordered(
    props.data.getWeapons().filter(w => !op.value || w.weaponType === op.value.weaponType),
    props.reading.weapon.candidates,
  ).map(w => ({
    value: w.slug,
    label: w.displayName ?? getWeaponGameName(w.assetSlug ?? w.slug, locale.value),
  })),
]);
function ordered<T extends { slug: string }>(items: readonly T[], candidates: readonly string[]) {
  const order = (s: string) => {
    const i = candidates.indexOf(s);
    return i < 0 ? Infinity : i;
  };
  return [...items].sort((a, b) => order(a.slug) - order(b.slug));
}
function changeOp(slug: string) {
  props.member.operator = slug;
  props.member.promoted =
    props.track?.operator?.operatorSlug === props.member.operator
      ? props.track.operator.promoted
      : true;
  changeWeapon(
    weapon.value && weapon.value.weaponType !== op.value?.weaponType ? null : props.member.weapon,
  );
}
function changeWeapon(slug: string | null) {
  props.member.weapon = slug;
  const track = props.track;
  props.member.tuned =
    track?.operator?.operatorSlug === props.member.operator &&
    track?.weapon?.weaponSlug === props.member.weapon
      ? track.weapon.tuned
      : true;
}
const gearOptions = computed(
  () =>
    Object.fromEntries(
      slots.map(s => [
        s,
        ordered(
          props.data
            .getGears()
            .filter(g => g.slotType === (s.startsWith('accessory') ? 'accessory' : s)),
          props.reading.gears[s].art.candidates,
        ),
      ]),
    ) as Record<Slot, GearDefinition[]>,
);
function gear(s: Slot) {
  return props.data.getGear(props.member.gears[s].slug ?? '');
}
function pick(s: Slot, slug: string) {
  setGear(props.member.gears[s], slug, props.data.getGear(slug));
  expanded.value[s] = false;
}
function changeRing(s: Slot, ring: Ring) {
  const g = props.member.gears[s];
  g.ring = ring;
  setGear(g, g.slug, gear(s));
}
function gearName(g: GearDefinition) {
  return g.displayName ?? getGearPieceGameName(g.slug, locale.value);
}
const previewLimit = 2;
const expanded = ref<Partial<Record<Slot, boolean>>>({});
const optionsBySlot = computed(() =>
  Object.fromEntries(
    slots.map(s => [
      s,
      [
        { value: unequipped, label: t('actionLibrary.fallback.noEquip') },
        ...gearOptions.value[s].map(g => ({ value: g.slug, label: gearName(g) })),
      ],
    ]),
  ),
);
function candidates(s: Slot) {
  const count = props.reading.gears[s].art.candidates.length;
  return gearOptions.value[s].slice(0, expanded.value[s] ? count : Math.min(count, previewLimit));
}
function facts(g: GearDefinition) {
  return [
    `Lv${g.levelRequirement}`,
    g.gearSetSlug
      ? getGearSetGameName(g.gearSetSlug, locale.value)
      : t('timeline.gearDialog.noSet'),
    ...gearAffixRows(g, t).map(r => r.title),
  ].join(' · ');
}
function numberOptions(min: number, max: number) {
  return Array.from({ length: Math.max(0, max - min + 1) }, (_, i) => ({
    value: min + i,
    label: String(min + i),
  }));
}
const levelOptions = levels.map(value => ({ value, label: String(value) }));
const potentialOptions = numberOptions(0, 5);
const traitFields = computed(() => {
  const w = weapon.value;
  if (!w) return [];
  return w.traits.map(({ key }, i) => {
    const { min, max } = traitRange(w, i, props.member);
    const fallback = t('objectOrigins.traitNumber', { number: i + 1 });
    const label =
      key === 'skill1' || key === 'skill2' || key === 'skill3'
        ? getWeaponSkillName(w.assetSlug ?? w.slug, key, locale.value, fallback)
        : fallback;
    return { label, options: numberOptions(min, max) };
  });
});
const ringOptions = computed<{ value: Ring; label: string; disabled?: boolean }[]>(() => [
  { value: 'base', label: t('timelineGrid.equipmentDialog.refineBase') },
  { value: 'full', label: t('teamScan.full') },
  { value: 'partial', label: t('teamScan.partial') },
  { value: 'unknown', label: t('teamScan.unknown'), disabled: true },
]);
</script>
<template>
  <div class="member-review">
    <section class="identity">
      <img :src="reading.portrait" :alt="t('timeline.operatorTab')" />
      <div class="fields">
        <ReviewSelect
          :label="t('timeline.operatorTab')"
          :model-value="member.operator"
          :options="opOptions"
          @update:model-value="changeOp"
        />
        <ReviewSelect
          :label="t('armory.common.level')"
          v-model="member.level"
          :options="levelOptions"
          :hint="
            reading.operatorLevel === null
              ? undefined
              : t('teamScan.read', { value: reading.operatorLevel })
          "
        />
        <ReviewSelect
          :label="t('armory.common.potential')"
          v-model="member.potential"
          :options="potentialOptions"
        />
        <EaCheckbox
          v-if="member.level && member.level !== 1 && member.level !== 90"
          v-model="member.promoted"
          >{{ getOperatorUiLabel('promoted', locale) }}</EaCheckbox
        >
      </div>
    </section>
    <section class="weapon">
      <img :src="reading.weaponCrop" :alt="t('timeline.weaponTab')" />
      <div class="fields">
        <ReviewSelect
          :label="t('timeline.weaponTab')"
          :model-value="member.weapon"
          :options="weaponOptions"
          @update:model-value="changeWeapon"
        />
        <template v-if="member.weapon !== unequipped">
          <ReviewSelect
            :label="t('armory.common.level')"
            v-model="member.weaponLevel"
            :options="levelOptions"
            :hint="
              reading.weaponLevel === null
                ? undefined
                : t('teamScan.read', { value: reading.weaponLevel })
            "
          />
          <ReviewSelect
            :label="t('armory.common.potential')"
            v-model="member.weaponPotential"
            :options="potentialOptions"
          />
          <EaCheckbox
            v-if="member.weaponLevel && member.weaponLevel !== 1 && member.weaponLevel !== 90"
            v-model="member.tuned"
            >{{ getWeaponUiLabel('tuned', locale) }}</EaCheckbox
          >
          <ReviewSelect
            v-for="(field, i) in traitFields"
            :key="i"
            :label="field.label"
            v-model="member.traits[i]"
            :options="field.options"
          />
        </template>
      </div>
    </section>
    <section v-for="s in slots" :key="s" class="gear">
      <div class="gear-head">
        <img :src="reading.gears[s].crop" :alt="t('timelineGrid.equipmentSlot.' + s)" />
        <ReviewSelect
          :label="t('timelineGrid.equipmentSlot.' + s)"
          :model-value="member.gears[s].slug"
          :options="optionsBySlot[s]!"
          @update:model-value="pick(s, $event)"
        />
      </div>
      <small v-if="reading.gears[s].incompleteCatalog && !member.gears[s].slug">{{
        t('teamScan.incompleteCatalog')
      }}</small>
      <div
        v-if="!member.gears[s].slug && reading.gears[s].art.candidates.length"
        class="candidates"
      >
        <strong>{{ t('teamScan.compare') }}</strong>
        <div v-for="g in candidates(s)" :key="g.slug">
          <EaButton size="sm" @click="pick(s, g.slug)">{{ gearName(g) }}</EaButton
          ><small>{{ facts(g) }}</small>
        </div>
        <EaButton
          v-if="reading.gears[s].art.candidates.length > previewLimit"
          class="show-all"
          size="sm"
          :aria-expanded="!!expanded[s]"
          @click="expanded[s] = !expanded[s]"
          >{{
            expanded[s]
              ? t('teamScan.collapse')
              : t('teamScan.more', { n: reading.gears[s].art.candidates.length })
          }}</EaButton
        >
      </div>
      <template v-if="gear(s)">
        <small>{{ facts(gear(s)!) }}</small>
        <div class="fields">
          <ReviewSelect
            :label="t('timelineGrid.equipmentDialog.refine')"
            :model-value="member.gears[s].ring"
            :options="ringOptions"
            @update:model-value="changeRing(s, $event)"
          />
          <div v-if="['base', 'full'].includes(member.gears[s].ring)" class="fixed-levels">
            <span v-for="(row, i) in gearAffixRows(gear(s)!, t)" :key="row.key">
              {{ row.label }} <b>{{ member.gears[s].levels[i] }}</b>
            </span>
          </div>
          <template v-else>
            <ReviewSelect
              v-for="(row, i) in gearAffixRows(gear(s)!, t)"
              :key="row.key"
              :label="row.label"
              v-model="member.gears[s].levels[i]"
              :options="numberOptions(0, gear(s)!.traits[i]!.levelCount - 1)"
            />
          </template>
        </div>
      </template>
    </section>
  </div>
</template>
<style scoped>
.member-review {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ea-space-3);
}
section {
  min-width: 0;
  border: 1px solid var(--el-border-color);
  border-radius: 6px;
  padding: var(--ea-space-3);
  display: flex;
  gap: var(--ea-space-2);
  align-items: flex-start;
}
.fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--ea-space-2);
  min-width: 0;
  align-items: flex-start;
}
.fields > *,
.gear-head > .ea-form-field {
  min-width: 0;
  flex: 1 1 7rem;
}
.identity .fields > :first-child,
.weapon .fields > :first-child,
.fields > .ea-checkbox {
  flex-basis: 100%;
}
.identity .fields {
  display: grid;
  flex: 1;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
/* Adding the promotion checkbox must not resize an open level selector. */
.identity .fields > :first-child,
.identity .fields > .ea-checkbox {
  grid-column: 1 / -1;
}
.identity img {
  width: 68px;
  border-radius: 4px;
}
.weapon {
  flex-direction: column;
}
.weapon img {
  width: 148px;
}
.gear {
  flex-direction: column;
}
.weapon .fields,
.gear .fields {
  width: 100%;
}
.fields > .fixed-levels {
  display: flex;
  gap: var(--ea-space-1) var(--ea-space-3);
  flex: 2 1 10rem;
  align-self: center;
  flex-wrap: wrap;
  font-size: var(--el-font-size-small);
  color: var(--el-text-color-regular);
}
.fixed-levels b {
  color: var(--el-text-color-primary);
}
.gear-head {
  display: flex;
  align-items: center;
  gap: var(--ea-space-2);
  width: 100%;
}
.gear-head img {
  width: 72px;
}
.gear small,
.candidates small {
  display: block;
}
small {
  color: var(--el-text-color-secondary);
  font-weight: 400;
}
.candidates {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr));
  gap: var(--ea-space-2);
}
.candidates strong,
.show-all {
  grid-column: 1/-1;
}
.candidates > div {
  min-width: 0;
  overflow-wrap: anywhere;
}
.candidates .ea-button {
  max-width: 100%;
  white-space: normal;
  height: auto;
  min-height: 28px;
}
@media (max-width: 680px) {
  .member-review {
    grid-template-columns: 1fr;
  }
}
</style>
