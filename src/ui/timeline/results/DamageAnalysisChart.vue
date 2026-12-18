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
// ECharts 的画布不能直接解析 CSS 变量。仅切换主题时读取界面色，扇区仍用战斗颜色。
const lightPalette = computed(() => {
  if (appearance.value !== 'light') return;
  const style = getComputedStyle(document.documentElement);
  const token = (name: string) => style.getPropertyValue(name).trim();
  return {
    label: token('--ea-fg-secondary'),
    text: token('--ea-fg'),
    muted: token('--ea-fg-muted'),
    background: token('--ea-dialog-bg'),
    border: token('--ea-border'),
    shadow: token('--ea-shadow-strong'),
  };
});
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
  const light = lightPalette.value;
  const color = light?.label ?? '#cccccc';
  const borderColor = light?.background ?? '#252528';
  const data = analysis[series].map(item => ({
    name: item.label,
    value: item.value,
    itemStyle: { color: item.color ?? '#888888' },
  }));
  const labelStyle = { color, fontSize: compact ? 11 : 12 };
  const outside = {
    ...labelStyle,
    formatter: '{b}\n{d}%',
    bleedMargin: 1,
    distanceToLabelLine: 2,
  };
  const pie: PieSeriesOption = { type: 'pie', center: ['50%', '54%'] };
  const mainRing = { ...pie, data, itemStyle: { borderColor, borderWidth: 2 } };
  const baseOption: ChartOption = {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      formatter: chartTooltip,
      confine: true,
      ...(!compact && { borderRadius: 0 }),
      backgroundColor: light?.background ?? '#2a2a2a',
      borderColor: light?.border ?? '#444444',
      textStyle: { color: light?.text ?? '#f0f0f0', fontSize: compact ? 12 : 13 },
    },
    legend:
      compact || !contribution.value
        ? {
            type: 'scroll',
            orient: 'vertical',
            top: 0,
            right: 0,
            padding: 0,
            itemGap: 4,
            itemWidth: 16,
            itemHeight: 11,
            // 右上角留四行，超出时由图例自己翻页，不遮住外侧引线。
            height: 68,
            pageIconSize: 12,
            pageButtonGap: 8,
            pageTextStyle: { color },
            textStyle: labelStyle,
            inactiveColor: light?.muted ?? '#686e78',
          }
        : undefined,
    series: contribution.value
      ? [
          {
            ...mainRing,
            radius: ['0%', compact ? '34%' : '38%'],
            label: {
              color: light?.text ?? (compact ? '#ffffff' : color),
              textBorderColor: borderColor,
              textBorderWidth: 2,
              formatter: '{d}%',
              fontSize: compact ? 10 : 11,
              position: 'inner',
            },
          },
          {
            ...pie,
            itemStyle: { borderColor, borderWidth: 1 },
            label: { ...outside, fontSize: compact ? 10 : 11 },
            data: parts.value,
          },
        ]
      : [
          {
            ...mainRing,
            label: outside,
            labelLine: compact ? { length: 11, length2: 4 } : { length: 10, length2: 3 },
            emphasis: {
              itemStyle: {
                shadowBlur: 10,
                shadowColor: light?.shadow ?? 'rgba(0,0,0,0.5)',
              },
            },
          },
        ],
  };
  const ringLayout = (narrow: boolean): ChartOption => {
    // 三张图按可用宽度一起缩放，保持外径相同。
    const outerRadius = narrow ? '52%' : '64%';
    if (!contribution.value) {
      return {
        series: [{ type: 'pie', radius: [narrow ? '29%' : '35%', outerRadius] }],
      };
    }
    // 窄图把干员和贡献类别分行，避免自动折行拆开百分比。
    return {
      series: [
        { type: 'pie' },
        {
          type: 'pie',
          radius: [narrow ? '42%' : '48%', outerRadius],
          labelLine: { length: narrow ? 16 : 12, length2: 4 },
          label: {
            formatter: narrow
              ? ({ name, percent }) => `${name.replace(' · ', '\n')}\n${percent}%`
              : outside.formatter,
          },
        },
      ],
    };
  };
  return {
    baseOption,
    media: [
      { query: { maxWidth: compact ? 349 : 329 }, option: ringLayout(true) },
      { option: ringLayout(false) },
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
  <VChart v-else :option="option" autoresize class="chart" :class="{ compact }" />
</template>

<style scoped>
.chart {
  width: 100%;
  height: 260px;
}

.compact {
  height: 300px;
}

.contribution-values {
  width: 100%;
  border-collapse: collapse;
  font-variant-numeric: tabular-nums;
}

.contribution-values th,
.contribution-values td {
  padding: 8px;
  overflow-wrap: anywhere;
  border-bottom: 1px solid var(--ea-border);
  text-align: left;
}

.contribution-values td {
  text-align: right;
}
</style>
