<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import VChart from 'vue-echarts';
import type { ComposeOption } from 'echarts/core';
import type { PieSeriesOption } from 'echarts/charts';
import type { LegendComponentOption, TooltipComponentOption } from 'echarts/components';
import { useAppearance } from '../../appearance/useAppearance';
import { lightenColor } from '../../gameColors';
import '../../../utils/echartsSetup';
import type { TimelineDamageAnalysis } from './timelineDamageAnalysis';
import { createTimelineDamageAnalysisNumberFormat } from './timelineDamageAnalysisNumberFormat';

type ChartOption = ComposeOption<PieSeriesOption | TooltipComponentOption | LegendComponentOption>;
const props = defineProps<{
  analysis: TimelineDamageAnalysis;
  series: 'byOperator' | 'byDamageType' | 'byContribution';
  compact?: boolean;
}>();
const { t, locale } = useI18n();
const { appearance } = useAppearance();
const numberFormatter = computed(() =>
  createTimelineDamageAnalysisNumberFormat(locale.value, props.compact),
);

function chartTooltip(params: unknown): HTMLElement {
  const first = Array.isArray(params) ? params[0] : params;
  const item = first as { name?: unknown; value?: unknown; percent?: unknown } | undefined;
  const label = typeof item?.name === 'string' ? item.name : '';
  const value = typeof item?.value === 'number' ? item.value : 0;
  const percent = typeof item?.percent === 'number' ? item.percent : 0;
  const content = document.createElement('span');
  content.textContent = numberFormatter.value.tooltip(label, value, percent);
  return content;
}

const contribution = computed(() => props.series === 'byContribution');
// 外圈的两项紧跟对应的内圈扇区。出现负贡献时饼图无法表示，改用明细表。
const parts = computed(() =>
  contribution.value
    ? props.analysis.byContribution.flatMap(entry => {
        const color = entry.color ?? '#888888';
        return (['self', 'external'] as const)
          .filter(kind => entry[kind] !== 0)
          .map(kind => ({
            id: `${entry.key}:${kind}`,
            name: `${entry.label} · ${t(`objectOrigins.contributionParts.${kind}`)}`,
            value: entry[kind],
            itemStyle: { color: kind === 'self' ? color : lightenColor(color, 0.45) },
          }));
      })
    : [],
);
const hasNegativePart = computed(() => parts.value.some(item => item.value < 0));
const option = computed<ChartOption>(() => {
  const { compact, analysis, series } = props;
  const light = appearance.value === 'light';
  const color = light ? '#3a3d44' : '#cccccc';
  const text = light ? '#1a1b1e' : '#f0f0f0';
  const borderColor = light ? '#ffffff' : '#252528';
  const center = compact ? ['50%', '48%'] : [contribution.value ? '50%' : '40%', '50%'];
  const data = analysis[series].map(item => ({
    name: item.label,
    value: item.value,
    itemStyle: { color: item.color ?? '#888888' },
  }));
  const outside = { color, formatter: '{b}\n{d}%', fontSize: compact ? 11 : 12 };
  return {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      formatter: chartTooltip,
      ...(!compact && { borderRadius: 0 }),
      backgroundColor: light ? '#ffffff' : '#2a2a2a',
      borderColor: light ? '#d8dbe0' : '#444444',
      textStyle: { color: text, fontSize: compact ? 12 : 13 },
    },
    legend: compact
      ? {
          type: 'scroll',
          orient: 'horizontal',
          left: 8,
          right: 8,
          bottom: 0,
          textStyle: { color, fontSize: 11 },
        }
      : contribution.value
        ? undefined
        : {
            orient: 'vertical',
            right: 10,
            top: 'center',
            inactiveColor: light ? '#9aa3b0' : '#565d66',
            textStyle: { color, fontSize: 12 },
          },
    series: contribution.value
      ? [
          {
            type: 'pie',
            center,
            radius: ['0%', compact ? '34%' : '38%'],
            itemStyle: { borderColor, borderWidth: 2 },
            label: {
              color: compact ? (light ? '#1a1b1e' : '#ffffff') : color,
              formatter: '{d}%',
              fontSize: compact ? 10 : 11,
              position: 'inner',
            },
            data,
          },
          {
            type: 'pie',
            center,
            radius: compact ? ['44%', '66%'] : ['48%', '68%'],
            itemStyle: { borderColor, borderWidth: 1 },
            label: { ...outside, fontSize: compact ? 10 : 11 },
            ...(compact && { labelLine: { length: 9, length2: 5 } }),
            data: parts.value,
          },
        ]
      : [
          {
            type: 'pie',
            center,
            radius: compact ? ['34%', '62%'] : ['35%', '65%'],
            itemStyle: { borderColor, borderWidth: 2 },
            label: outside,
            ...(compact
              ? { labelLine: { length: 10, length2: 6 } }
              : {
                  emphasis: {
                    itemStyle: { shadowBlur: 10, shadowOffsetX: 0, shadowColor: 'rgba(0,0,0,0.5)' },
                  },
                }),
            data,
          },
        ],
  };
});
</script>

<template>
  <table v-if="hasNegativePart" class="contribution-values">
    <tbody>
      <tr v-for="entry in parts" :key="entry.id">
        <th>{{ entry.name }}</th>
        <td>{{ numberFormatter.damage(entry.value) }}</td>
      </tr>
    </tbody>
  </table>
  <VChart v-else :option="option" autoresize class="chart" :class="{ compact, contribution }" />
</template>

<style scoped>
.chart {
  width: 100%;
  height: 260px;
}

.compact {
  height: 300px;
}
.compact.contribution {
  height: 320px;
}

.contribution-values {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.contribution-values th,
.contribution-values td {
  padding: 8px;
  border-bottom: 1px solid var(--ea-border);
  text-align: left;
}

.contribution-values td {
  text-align: right;
}
</style>
