<script setup lang="ts">
import StatDetailRows from '../StatDetailRows.vue';
import { attackDetailRows } from '../statDetailRows';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import { computed } from 'vue';
import { useTimelineQuery } from './useTimelineQuery';
import { useI18n } from 'vue-i18n';
import { ElIcon } from 'element-plus';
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
import type { CombatObjectView } from './combatObjectView';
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
    Omit<HitDamageSources, 'objects'> & {
      objects: CombatObjectView;
      buffStackSourceLabel?: BuffStackLabel;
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
const { result: fullEntry, pending } = useTimelineQuery(() => {
  const hit = selectedEntry.value;
  return hit && props.objects.details ? props.objects.details.damage(hit.sequence) : hit;
});
const detail = computed<ReturnType<typeof projectHitDamageDetail> | undefined>(previous => {
  // 同一命中重算时保留已展示的明细，避免用旧回执和新来源重新拼装。
  if (pending.value) {
    const identity = selectedEntry.value?.data?.hitIdentity;
    return typeof identity === 'string' && previous?.key === identity ? previous : undefined;
  }
  return fullEntry.value && projectHitDamageDetail(fullEntry.value, props, labels.value);
});
const attackRows = computed(() => {
  const hit = detail.value;
  if (!hit?.attackDetail) return null;
  return attackDetailRows(
    hit.attackDetail,
    labels.value,
    { number: componentNumber, percent: pct, signedNumber, signedPercent },
    {
      flat: hit.attackSlotSources.baseFinalAddition,
      percent: hit.attackSlotSources.baseMultiplier,
      attributes: hit.attributeSources,
    },
  );
});

const criticalLabel = computed(() => {
  if (criticalSelection.value === null) return labels.value.defaultCritical;
  return criticalSelection.value ? labels.value.forceCritical : labels.value.forceNonCritical;
});
</script>

<template>
  <InputRegionBoundary label="TimelineHitDetailDialog" active modal>
    <EaDialog
      scroll-mode="body"
      model-value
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
      <div v-if="detail && selectedEntry" :key="detail.key" class="ea-detail-breakdown">
        <template v-if="detail.contextRows.length > 0">
          <div class="section-label">{{ labels.context }}</div>
          <table class="stat-table hit-context">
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
                  v-if="detail.attackDetail"
                  :content="detail.attackDetail.formula"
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
              <StatDetailRows v-if="attackRows" :rows="attackRows" />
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
                  <td class="label-cell indent-2">{{ labels.criticalRate }}</td>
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
          v-bind="objects"
          kind="damage"
          :sequence="selectedEntry.sequence"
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
.hit-context .label-cell {
  white-space: nowrap;
  padding-right: var(--ea-space-2);
}
.hit-context .value-cell {
  white-space: normal;
  overflow-wrap: anywhere;
}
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
html[data-theme='light'] .hint-icon {
  color: var(--ea-fg-muted);
  opacity: 1;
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
  color: var(--ea-danger);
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
  color: var(--ea-gold-ink, var(--ea-gold));
  text-shadow: none;
}
.mult-detail {
  margin-left: 6px;
  color: var(--ea-fg-muted, #888);
  font-size: 11px;
}
.mult-value {
  color: var(--ea-primary-fg);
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
