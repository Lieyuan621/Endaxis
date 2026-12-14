<script setup lang="ts">
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { ElIcon } from 'element-plus';
import type { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import {
  EaButton,
  EaCheckbox,
  EaThreeStateCheckbox,
  EaChevronIcon,
  EaDialog,
  EaDialogActions,
  EaTooltip,
} from '../../../design-system/index';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import type { CombatObjectIconResolver } from './combatObjectIcons';
import type { CombatObjectOwnName } from './combatObjectNames';
import CombatObjectOriginGraph from './CombatObjectOriginGraph.vue';
import InterruptStaggerInput from './InterruptStaggerInput.vue';
import { ArrowRight, Warning } from '@element-plus/icons-vue';
import { hitDetailLabels, type BuffStackLabel } from './hitDetailLabels';
import {
  componentNumber,
  hitNumber,
  signedNumber,
  pct,
  signedPercent,
  attackSlotValue,
  projectHitDamageDetail,
  type HitDamageSources,
} from './hitDamageDetail';
import {
  useHitDetailSelection,
  type HitDetailEvents,
  type HitSelectionProps,
} from './useHitDetailSelection';

const { scenarioReadOnly } = useTimelineEditorAccess();
const props = defineProps<
  HitSelectionProps &
    HitDamageSources & {
      buffStackSourceLabel?: BuffStackLabel;
      origins: CombatObjectOrigins;
      objectName?: CombatObjectOwnName;
      objectIcon?: CombatObjectIconResolver;
    }
>();
const emit = defineEmits<HitDetailEvents>();
const { t, te } = useI18n({ useScope: 'global' });
const labels = computed(() => hitDetailLabels(t, te, props.buffStackSourceLabel));
const {
  damageEntries,
  damageIndex,
  selectedEntry,
  criticalKey,
  weaknessKey,
  weaknessMark,
  weaknessStagger,
  enemySkillOptions,
  criticalSelection,
  setCriticalSelection,
  setWeaknessSelection,
  setWeaknessStagger,
  expanded,
  toggle,
  onClose,
} = useHitDetailSelection(props, emit);
const detail = computed(
  () => selectedEntry.value && projectHitDamageDetail(selectedEntry.value, props, labels.value),
);
const criticalLabel = computed(() => {
  if (criticalSelection.value === null) return labels.value.defaultCritical;
  return criticalSelection.value ? labels.value.forceCritical : labels.value.forceNonCritical;
});
</script>

<template>
  <InputRegionBoundary label="TimelineHitDetailDialog" :active="visible" modal>
    <EaDialog
      scroll-mode="body"
      :model-value="visible"
      :title="labels.dialogTitle"
      width="420px"
      class="hit-damage-detail-dialog"
      :close-on-click-modal="true"
      append-to-body
      @close="onClose"
    >
      <slot name="status" />
      <div v-if="damageEntries.length > 1" class="hit-detail-pager">
        <EaButton
          size="sm"
          icon-only
          :aria-label="labels.previousHit"
          :disabled="damageIndex === 0"
          @click="damageIndex--"
          ><EaChevronIcon direction="left" :size="14"
        /></EaButton>
        <span>{{ damageIndex + 1 }} / {{ damageEntries.length }}</span>
        <EaButton
          size="sm"
          icon-only
          :aria-label="labels.nextHit"
          :disabled="damageIndex >= damageEntries.length - 1"
          @click="damageIndex++"
          ><EaChevronIcon :size="14"
        /></EaButton>
      </div>
      <div v-if="detail" :key="detail.key" class="ea-detail-breakdown">
        <template v-if="detail.contextRows.length > 0">
          <div class="section-label">{{ labels.context }}</div>
          <table class="stat-table">
            <tbody>
              <tr v-for="row in detail.contextRows" :key="row.label">
                <td class="label-cell">{{ row.label }}</td>
                <td class="value-cell">{{ row.value }}</td>
              </tr>
            </tbody>
          </table>
        </template>

        <div class="section-label">{{ labels.result }}</div>
        <div class="damage-result">
          <div class="expected-damage">
            <span class="damage-label"
              >{{ detail.headlineLabel }}
              <EaTooltip
                v-if="detail.formulaTooltip"
                :content="detail.formulaTooltip"
                placement="top"
                :show-after="80"
                popper-class="hit-detail-source-tooltip"
              >
                <el-icon class="hint-icon" tabindex="0" :aria-label="labels.multipliers"
                  ><Warning
                /></el-icon>
              </EaTooltip>
            </span>
            <span class="damage-result-value">
              <span class="damage-value" :class="{ forced: detail.isForced }">{{
                hitNumber(detail.headline)
              }}</span>
            </span>
          </div>
          <table class="stat-table">
            <tbody>
              <tr v-if="detail.canCritical" class="dim">
                <td class="label-cell">{{ labels.criticalDamage }}</td>
                <td class="value-cell">{{ hitNumber(detail.criticalDamage) }}</td>
              </tr>
              <tr v-if="randomMode === 'sampled'" class="dim">
                <td class="label-cell">{{ labels.expectedDamage }}</td>
                <td class="value-cell">{{ hitNumber(detail.expectedDamage) }}</td>
              </tr>
              <tr class="dim">
                <td class="label-cell">{{ labels.nonCriticalDamage }}</td>
                <td class="value-cell">{{ hitNumber(detail.nonCriticalDamage) }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="section-label">{{ labels.base }}</div>
        <table class="stat-table">
          <tbody>
            <tr
              class="expandable-row"
              :class="{
                'is-disabled': detail.attackDetail === null && !detail.hasAttackModifiers,
              }"
              @click="
                detail.attackDetail !== null || detail.hasAttackModifiers
                  ? toggle('attack', detail.key)
                  : undefined
              "
            >
              <td class="label-cell">
                <el-icon
                  v-if="detail.attackDetail !== null || detail.hasAttackModifiers"
                  class="expand-icon"
                  :class="{ 'is-open': expanded.attack.has(detail.key) }"
                >
                  <ArrowRight />
                </el-icon>
                {{ labels.attack }}
                <EaTooltip
                  v-if="detail.attackFormulaTooltip"
                  :content="detail.attackFormulaTooltip"
                  placement="top"
                  :show-after="80"
                  popper-class="hit-detail-source-tooltip"
                >
                  <el-icon class="hint-icon" tabindex="0" :aria-label="labels.attack" @click.stop
                    ><Warning
                  /></el-icon>
                </EaTooltip>
              </td>
              <td class="value-cell">{{ detail.attackValue }}</td>
            </tr>
            <template v-if="expanded.attack.has(detail.key)">
              <template v-if="detail.attackDetail !== null">
                <tr class="sub-row">
                  <td class="label-cell indent-1">{{ labels.basicTotal }}</td>
                  <td class="value-cell">
                    {{ componentNumber(detail.attackDetail.basicTotal) }}
                  </td>
                </tr>
                <tr class="sub-row">
                  <td class="label-cell indent-2">{{ labels.baseAttack }}</td>
                  <td class="value-cell">
                    {{ componentNumber(detail.attackDetail.baseAttackTotal) }}
                  </td>
                </tr>
                <tr class="sub-row dim">
                  <td class="label-cell indent-3">{{ labels.operatorAttack }}</td>
                  <td class="value-cell">
                    {{ componentNumber(detail.attackDetail.operatorBaseAttack) }}
                  </td>
                </tr>
                <tr class="sub-row dim">
                  <td class="label-cell indent-3">{{ labels.weaponAttack }}</td>
                  <td class="value-cell">
                    {{ componentNumber(detail.attackDetail.weaponBaseAttack) }}
                  </td>
                </tr>
                <tr class="sub-row">
                  <td class="label-cell indent-2">{{ labels.attackBonus }}</td>
                  <td class="value-cell">{{ signedNumber(detail.attackDetail.attackBonus) }}</td>
                </tr>
                <tr class="sub-row dim">
                  <td class="label-cell indent-3">{{ labels.flatAttack }}</td>
                  <td class="value-cell">{{ signedNumber(detail.attackDetail.flatAttack) }}</td>
                </tr>
                <tr
                  v-for="(source, index) in detail.attackSlotSources.baseFinalAddition"
                  :key="`flat-${index}`"
                  class="sub-row dim"
                >
                  <td class="label-cell indent-4">{{ labels.fromSource(source.label) }}</td>
                  <td class="value-cell">{{ source.value }}</td>
                </tr>
                <tr class="sub-row dim">
                  <td class="label-cell indent-3">{{ labels.percentageAttack }}</td>
                  <td class="value-cell">{{ pct(detail.attackDetail.attackPercent) }}</td>
                </tr>
                <tr
                  v-for="(source, index) in detail.attackSlotSources.baseMultiplier"
                  :key="`percent-${index}`"
                  class="sub-row dim"
                >
                  <td class="label-cell indent-4">{{ labels.fromSource(source.label) }}</td>
                  <td class="value-cell">{{ source.value }}</td>
                </tr>
                <tr class="sub-row">
                  <td class="label-cell indent-1">{{ labels.attributeBonus }}</td>
                  <td class="value-cell">
                    {{ signedPercent(detail.attackDetail.attributeBonus) }}
                  </td>
                </tr>
                <template
                  v-for="attribute in detail.attackDetail.attributeContributions"
                  :key="attribute.key"
                >
                  <tr
                    class="sub-row dim"
                    :class="{ 'is-main': attribute.isMain, 'is-sub': attribute.isSecondary }"
                  >
                    <td class="label-cell indent-2">
                      {{ labels.fromSource(labels.attributeLabel(attribute.key)) }}
                    </td>
                    <td class="value-cell">{{ signedPercent(attribute.contribution) }}</td>
                  </tr>
                  <tr
                    v-for="(source, index) in detail.attributeSources[attribute.key]"
                    :key="index"
                    class="sub-row dim"
                  >
                    <td class="label-cell indent-3">{{ labels.fromSource(source.label) }}</td>
                    <td class="value-cell">{{ source.value }}</td>
                  </tr>
                </template>
              </template>
              <template v-for="slot in detail.otherAttackSlots" :key="slot">
                <tr class="sub-row dim">
                  <td class="label-cell indent-1">{{ labels.attackSlot(slot) }}</td>
                  <td class="value-cell">
                    {{ attackSlotValue(slot, detail.attackSlotValues[slot]) }}
                  </td>
                </tr>
                <tr
                  v-for="(source, index) in detail.attackSlotSources[slot]"
                  :key="index"
                  class="sub-row dim"
                >
                  <td class="label-cell indent-2">{{ labels.fromSource(source.label) }}</td>
                  <td class="value-cell">{{ source.value }}</td>
                </tr>
              </template>
            </template>
            <template v-for="row in detail.baseRows" :key="row.label">
              <tr
                :class="{
                  bold: row.kind === 'baseDamage',
                  'expandable-row':
                    row.kind === 'skillMultiplier' && detail.skillMultiplierSources.length > 0,
                }"
                @click="
                  row.kind === 'skillMultiplier' && detail.skillMultiplierSources.length > 0
                    ? toggle('multiplier', detail.key)
                    : undefined
                "
              >
                <td class="label-cell">
                  <el-icon
                    v-if="
                      row.kind === 'skillMultiplier' && detail.skillMultiplierSources.length > 0
                    "
                    class="expand-icon"
                    :class="{ 'is-open': expanded.multiplier.has(detail.key) }"
                    ><ArrowRight
                  /></el-icon>
                  {{ row.label }}
                </td>
                <td class="value-cell">{{ row.value }}</td>
              </tr>
              <template
                v-if="row.kind === 'skillMultiplier' && expanded.multiplier.has(detail.key)"
              >
                <tr
                  v-for="(source, index) in detail.skillMultiplierSources"
                  :key="index"
                  class="sub-row dim"
                >
                  <td class="label-cell indent-2 skill-source-label">
                    {{ source.label }}
                    <span v-if="source.detail" class="mult-detail">{{ source.detail }}</span>
                  </td>
                  <td class="value-cell">{{ source.value }}</td>
                </tr>
              </template>
            </template>
          </tbody>
        </table>

        <div class="section-label">{{ labels.multipliers }}</div>
        <table class="stat-table">
          <tbody>
            <template v-for="row in detail.multiplierRows" :key="row.label">
              <tr
                :class="{ 'expandable-row': row.expandsCriticalDetails }"
                @click="row.expandsCriticalDetails && toggle('critical', detail.key)"
              >
                <td class="label-cell">
                  <el-icon
                    v-if="row.expandsCriticalDetails"
                    class="expand-icon"
                    :class="{ 'is-open': expanded.critical.has(detail.key) }"
                  >
                    <ArrowRight />
                  </el-icon>
                  {{ row.label }}
                  <EaTooltip
                    v-if="row.tooltip"
                    :content="row.tooltip"
                    placement="top"
                    :show-after="80"
                    popper-class="hit-detail-source-tooltip"
                  >
                    <span class="hint-icon" aria-hidden="true">ⓘ</span>
                  </EaTooltip>
                  <span v-if="row.detail" class="mult-detail">{{ row.detail }}</span>
                </td>
                <td class="value-cell mult-value">{{ row.value }}</td>
              </tr>
              <template v-if="row.expandsCriticalDetails && expanded.critical.has(detail.key)">
                <tr class="sub-row">
                  <td class="label-cell indent-1">{{ labels.criticalRateStat }}</td>
                  <td class="value-cell">{{ pct(detail.criticalRateEffective) }}</td>
                </tr>
                <tr v-if="detail.canCritical && detail.criticalRateRaw > 1" class="sub-row dim">
                  <td class="label-cell indent-2">{{ labels.rawCriticalRate }}</td>
                  <td class="value-cell">{{ pct(detail.criticalRateRaw) }}</td>
                </tr>
                <tr
                  v-for="(source, index) in detail.criticalRateSources"
                  :key="`critical-rate-${index}`"
                  class="sub-row dim"
                >
                  <td
                    class="label-cell"
                    :class="
                      detail.canCritical && detail.criticalRateRaw > 1 ? 'indent-3' : 'indent-2'
                    "
                  >
                    {{ source.label }}
                  </td>
                  <td class="value-cell">{{ source.value }}</td>
                </tr>
                <tr v-if="detail.canCritical && detail.criticalRateRaw > 1" class="sub-row dim">
                  <td class="label-cell indent-2">{{ labels.criticalRateCap }}</td>
                  <td class="value-cell">{{ pct(detail.criticalRateEffective) }}</td>
                </tr>
                <tr class="sub-row">
                  <td class="label-cell indent-1">{{ labels.criticalDamageStat }}</td>
                  <td class="value-cell">{{ pct(detail.criticalDamageIncrease) }}</td>
                </tr>
                <tr
                  v-for="(source, index) in detail.criticalDamageSources"
                  :key="`critical-damage-${index}`"
                  class="sub-row dim"
                >
                  <td class="label-cell indent-2">{{ source.label }}</td>
                  <td class="value-cell">{{ source.value }}</td>
                </tr>
              </template>
            </template>
          </tbody>
        </table>
        <CombatObjectOriginGraph
          :object-name="objectName"
          kind="damage"
          :action-presentation="actionPresentation"
          :object-icon="objectIcon"
          :origins="origins"
          :sequence="detail.key"
          :operator-label="operatorLabel"
        />
      </div>
      <div v-else class="hit-detail-empty">—</div>

      <template v-if="criticalKey !== undefined || weaknessKey !== undefined" #footer>
        <EaDialogActions class="hit-detail-marks" align="start">
          <EaThreeStateCheckbox
            v-if="criticalKey !== undefined"
            :model-value="criticalSelection"
            :disabled="scenarioReadOnly"
            :aria-description="criticalLabel"
            @update:model-value="setCriticalSelection"
          >
            {{ labels.criticalHit }}
          </EaThreeStateCheckbox>
          <EaCheckbox
            v-if="weaknessKey !== undefined"
            :model-value="!!weaknessMark"
            :disabled="scenarioReadOnly"
            @change="setWeaknessSelection"
          >
            {{ labels.breakWeakness }}
          </EaCheckbox>
          <InterruptStaggerInput
            v-if="weaknessMark"
            :key="weaknessKey"
            :model-value="weaknessStagger"
            :label="labels.interruptStagger"
            :options="enemySkillOptions"
            @change="setWeaknessStagger"
          />
        </EaDialogActions>
      </template>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.hit-detail-marks {
  gap: var(--ea-space-2);
}
.hit-detail-marks > * {
  min-width: 0;
  min-height: var(--ea-control-height-sm);
}
.hint-icon {
  margin-left: 4px;
  color: inherit;
  opacity: 0.55;
  font-size: 12px;
  line-height: 1;
  cursor: help;
  vertical-align: baseline;
}
.hit-detail-pager {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 7px;
  margin-bottom: 18px;
  color: var(--ea-fg-muted);
  font-size: 12px;
}
.skill-source-label {
  overflow-wrap: anywhere;
}
tr.is-main {
  background: color-mix(in srgb, var(--ea-gold, #ffc107) 10%, transparent);
}
tr.is-sub {
  background: var(--ea-fill-soft, rgb(158 158 158 / 8%));
}
.damage-result {
  margin-bottom: 4px;
}
.expected-damage {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  padding: 6px 4px;
  border-bottom: 1px solid var(--ea-border-soft, rgb(255 255 255 / 6%));
}
.damage-label {
  color: var(--ea-fg-secondary, #ddd);
  font-weight: 600;
}
.damage-value {
  color: #e25555;
  font-family: monospace;
  font-size: 20px;
  font-weight: 700;
}
.damage-result-value {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
}
.damage-value.forced {
  color: var(--ea-gold);
  text-shadow: none;
}
.mult-detail {
  margin-left: 6px;
  color: var(--ea-fg-muted, #888);
  font-size: 11px;
}
.mult-value {
  color: #3b82c4;
}
.hit-detail-empty {
  padding: 24px 0 18px;
  color: var(--ea-fg-muted);
  text-align: center;
}
</style>

<style>
.hit-detail-source-tooltip {
  max-width: min(320px, calc(100vw - 48px));
  white-space: pre-line;
  line-height: 1.45;
}
html[data-theme='dark'] .hit-damage-detail-dialog .damage-value {
  color: #ff6b6b;
}
html[data-theme='dark'] .hit-damage-detail-dialog .damage-value.forced {
  color: #ffd166;
  text-shadow: 0 0 8px rgb(255 209 102 / 35%);
}
html[data-theme='dark'] .hit-damage-detail-dialog .mult-value {
  color: #b8d4ff;
}
</style>
