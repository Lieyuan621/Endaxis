<script setup lang="ts">
import { panelAttackBreakdown } from '../../../core/projection/attackBreakdown';
import {
  OPERATOR_ATTRIBUTES,
  type OperatorDefinition,
  type OperatorAttribute,
} from '../../../core/game-data/operatorDefinition';
import StatDetailRows from '../StatDetailRows.vue';
import { attackDetailLabels, attackDetailRows, type StatDetailRow } from '../statDetailRows';
import type { BuildAttributeModifier } from '../../../application/simulation/scenarioBuildAttributes';
import type { MechanicSelectionDocument } from '../../../core/project/schema';
import {
  resolveContingencyContractBuffPresentation,
  localizedContingencyContractTagName,
} from '../contingencyContractBuffPresentation';
import { ElIcon } from 'element-plus';
import { EaDialog } from '../../../design-system/index';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import { computed, reactive } from 'vue';
import { ArrowRight } from '@element-plus/icons-vue';
import { useI18n } from 'vue-i18n';
import type {
  OperatorPanelContributionReceipt,
  OperatorPanelStat,
  ResolvedOperatorPanel,
} from '../../../core/compiler/resolveOperatorPanel';
import { resolveOperatorPanelContributionSourceLabel } from './operatorPanelContributionPresentation';
import type { PublishedBuffSource } from '../results/publishedBuffSource';

const props = defineProps<{
  panel: ResolvedOperatorPanel | null;
  buildModifiers?: readonly BuildAttributeModifier[];
  buildModifierSourceName?: (source: BuildAttributeModifier) => string | undefined;
  mechanicSelections?: readonly MechanicSelectionDocument[];
  buildAttributes?: Readonly<Record<string, number>>;
  operator: OperatorDefinition | null;
  operatorName: string;
  weapons?: ReadonlyMap<string, PublishedBuffSource>;
}>();

defineEmits<{ close: [] }>();
const { t, locale } = useI18n({ useScope: 'global' });
const expanded = reactive(new Set<OperatorPanelStat>());
const numbers = computed(() => new Intl.NumberFormat(locale.value, { maximumFractionDigits: 2 }));
const formatNumber = (n: number) => numbers.value.format(n);
const formatPercent = (n: number) => `${formatNumber(n * 100)}%`;
const signedNumber = (n: number) => `${n >= 0 ? '+' : ''}${formatNumber(n)}`;
const signedPercent = (n: number) => `${n >= 0 ? '+' : ''}${formatPercent(n)}`;
const attackFormats = { number: formatNumber, percent: formatPercent, signedNumber, signedPercent };

function sourceLabel(entry: OperatorPanelContributionReceipt): string {
  return resolveOperatorPanelContributionSourceLabel(entry, {
    operator: props.operator,
    weapons: props.weapons,
    locale: locale.value,
    translate: t,
  });
}

function buildSourceLabel(source: BuildAttributeModifier): string {
  const contract = resolveContingencyContractBuffPresentation(
    source.sourceActionId,
    props.mechanicSelections ?? [],
  );
  if (contract) return localizedContingencyContractTagName(contract.tag, locale.value);
  return props.buildModifierSourceName?.(source) ?? source.buffId;
}
function buildSourceValue(source: BuildAttributeModifier, percent: boolean): string {
  const value =
    source.slot === 'finalMultiplier' || source.slot === 'baseFinalMultiplier'
      ? source.value - 1
      : source.value;
  return percent || source.slot.toLowerCase().includes('multiplier')
    ? signedPercent(value)
    : signedNumber(value);
}

function isAttribute(key: OperatorPanelStat): key is OperatorAttribute {
  return OPERATOR_ATTRIBUTES.some(attribute => attribute === key);
}

type Format = 'attribute' | 'integer' | 'number' | 'percent';

function breakdown(
  panel: ResolvedOperatorPanel,
  key: OperatorPanelStat,
  format: Format,
  sources: readonly OperatorPanelContributionReceipt[],
): StatDetailRow[] {
  const percent = format === 'percent';
  function contribution(entry: OperatorPanelContributionReceipt) {
    const value =
      entry.operation === 'percent'
        ? signedPercent(entry.value)
        : percent
          ? formatPercent(entry.value)
          : entry.operation === 'flat'
            ? signedNumber(entry.value)
            : formatNumber(entry.value);
    return { label: sourceLabel(entry), value };
  }
  function sourceRows(entries: readonly OperatorPanelContributionReceipt[], indent: number) {
    return entries.map(entry => {
      const { label, value } = contribution(entry);
      const base = entry.operation === 'base' && format === 'attribute';
      return {
        indent,
        dim: true,
        label: base ? label : t('statDetail.fromSource', { name: label }),
        value,
      };
    });
  }
  const detail = key === 'attack' ? panelAttackBreakdown(panel, props.buildAttributes) : null;
  if (detail) {
    return attackDetailRows(detail, attackDetailLabels(t), attackFormats, {
      flat: sources.filter(entry => entry.operation === 'flat').map(contribution),
      percent: sources.filter(entry => entry.operation === 'percent').map(contribution),
    });
  }
  if (key === 'health' && panel.healthDetail) {
    const { baseHealthTotal, operatorBaseHealth, strengthHealth } = panel.healthDetail;
    // 升级和装备分阶段修正生命，其他生命只展示最终差值。
    const other = panel.health - baseHealthTotal;
    const lines = sourceRows(
      sources.filter(source => source.operation !== 'base'),
      2,
    );
    if (other !== 0 || lines.length)
      lines.unshift({
        indent: 1,
        dim: false,
        label: t('statDetail.otherHp'),
        value: signedNumber(other),
      });
    return [
      { indent: 1, label: t('statDetail.baseHp'), value: formatNumber(baseHealthTotal) },
      {
        indent: 2,
        dim: true,
        label: t('statDetail.operatorHp'),
        value: formatNumber(operatorBaseHealth),
      },
      {
        indent: 2,
        dim: true,
        label: t('statDetail.hpFromStrength'),
        value: formatNumber(strengthHealth),
      },
      ...lines,
    ];
  }
  return sourceRows(sources, 1);
}

const sections = computed(() => {
  const { panel, buildAttributes: values, operator } = props;
  if (!panel) return [];
  const row = (key: OperatorPanelStat, label: string, format: Format, attribute: string = key) => {
    const value = isAttribute(key)
      ? (values?.[key] ?? panel.attributes[key])
      : key === 'attack'
        ? (values?.attack ?? panel.attack)
        : key === 'skillCooldownReduction' && values?.comboSkillCooldownMultiplier !== undefined
          ? 1 - values.comboSkillCooldownMultiplier
          : (values?.[attribute] ?? panel[key]);
    const isMain = operator?.mainAttribute === key;
    const isSecondary = operator?.secondaryAttribute === key;
    const sources = panel.receipt.filter(entry => entry.stat === key);
    const modifiers = props.buildModifiers?.filter(entry => entry.attribute === attribute) ?? [];
    const enabled = !!(
      sources.length ||
      modifiers.length ||
      (key === 'attack' && panel.attackDetail) ||
      (key === 'health' && panel.healthDetail)
    );
    const open = enabled && expanded.has(key);
    const details: StatDetailRow[] = [];
    if (open) {
      details.push(...breakdown(panel, key, format, sources));
      for (const source of modifiers) {
        details.push({
          indent: 1,
          dim: true,
          label: buildSourceLabel(source),
          value: buildSourceValue(source, format === 'percent'),
        });
      }
    }
    return {
      key,
      label: t(label),
      value:
        format === 'percent'
          ? formatPercent(value)
          : formatNumber(format === 'number' ? value : Math.floor(value)),
      bold: format === 'integer',
      isMain,
      isSecondary,
      enabled,
      open,
      details:
        isMain || isSecondary ? details.map(line => ({ ...line, isMain, isSecondary })) : details,
    };
  };
  return [
    {
      heading: t('statDetail.attributes'),
      rows: OPERATOR_ATTRIBUTES.map(key => row(key, `stats.${key}`, 'attribute')),
    },
    {
      heading: t('statDetail.stats'),
      rows: [
        row('attack', 'stats.attack', 'integer', 'Atk'),
        row('health', 'stats.hp', 'integer', 'MaxHp'),
        row('defense', 'statDetail.defense', 'integer', 'Def'),
        row('criticalRate', 'stats.crit_rate', 'percent'),
        row('criticalDamage', 'stats.crit_dmg', 'percent', 'criticalDamageIncrease'),
        row(
          'artsIntensity',
          'stats.originium_arts_power',
          'number',
          'PhysicalAndSpellInflictionEnhance',
        ),
        row(
          'ultimateEnergyGainEfficiency',
          'stats.ult_charge_eff',
          'percent',
          'UltimateSpGainScalar',
        ),
        row(
          'skillCooldownReduction',
          'stats.link_cd_reduction',
          'percent',
          'ComboSkillCooldownScalar',
        ),
      ],
    },
  ];
});
</script>

<template>
  <InputRegionBoundary label="OperatorPanelDialog" active modal>
    <EaDialog
      model-value
      :title="t('statDetail.title', { name: operatorName })"
      width="420px"
      append-to-body
      @update:model-value="!$event && $emit('close')"
    >
      <div v-if="panel" class="ea-detail-breakdown">
        <section v-for="section in sections" :key="section.heading">
          <div class="section-label">{{ section.heading }}</div>
          <table class="stat-table">
            <tbody>
              <template v-for="row in section.rows" :key="row.key">
                <tr
                  class="expandable-row"
                  :class="{
                    'is-disabled': !row.enabled,
                    'is-main': row.isMain,
                    'is-sub': row.isSecondary,
                  }"
                  @click="
                    row.enabled && (row.open ? expanded.delete(row.key) : expanded.add(row.key))
                  "
                >
                  <td class="label-cell" :class="{ bold: row.bold }">
                    <el-icon v-if="row.enabled" class="expand-icon" :class="{ 'is-open': row.open }"
                      ><ArrowRight
                    /></el-icon>
                    {{ row.label }}
                    <span v-if="row.isMain" class="attr-badge main-badge">{{
                      t('statDetail.main')
                    }}</span>
                    <span v-if="row.isSecondary" class="attr-badge sub-badge">{{
                      t('statDetail.sub')
                    }}</span>
                  </td>
                  <td class="value-cell" :class="{ bold: row.bold }">{{ row.value }}</td>
                </tr>
                <StatDetailRows v-if="row.open" :rows="row.details" />
              </template>
            </tbody>
          </table>
        </section>
      </div>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.ea-detail-breakdown section + section {
  margin-top: 12px;
}

.attr-badge {
  display: inline-block;
  margin-left: 6px;
  padding: 0 5px;
  border-radius: 3px;
  font-size: 10px;
  line-height: 16px;
  vertical-align: middle;
}

.main-badge {
  border: 1px solid color-mix(in srgb, var(--ea-gold) 50%, transparent);
  color: var(--ea-gold);
}

.sub-badge {
  border: 1px solid var(--ea-border-strong);
  color: var(--ea-fg-muted);
}
</style>
