<script setup lang="ts">
import { ElCollapse, ElCollapseItem } from 'element-plus';
/** 旧版伤害分析面板的展示结构；所有数值只读取新版同一次正式模拟发布的回执汇总。 */
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { EaDialog } from '../../../design-system/index';
import DamageAnalysisChart from './DamageAnalysisChart.vue';
import InputRegionBoundary from '../../keyboard/InputRegionBoundary.vue';
import type { TimelineDamageAnalysis } from './timelineDamageAnalysis';
import { createTimelineDamageAnalysisNumberFormat } from './timelineDamageAnalysisNumberFormat';

const props = defineProps<{
  analysis: TimelineDamageAnalysis;
  randomMode: 'expected' | 'sampled';
  globalRandomSeed: number;
}>();

defineEmits<{ close: [] }>();

const { t, locale } = useI18n();
const hasData = computed(() => props.analysis.totalDamage > 0);
const numberFormatter = computed(() => createTimelineDamageAnalysisNumberFormat(locale.value));

function formatNumber(value: number): string {
  return numberFormatter.value.damage(value);
}
</script>

<template>
  <InputRegionBoundary label="DamageAnalysisDialog" active modal>
    <EaDialog
      model-value
      width="90vw"
      scroll-mode="body"
      append-to-body
      class="damage-analysis-dialog custom-dialog"
      @update:model-value="!$event && $emit('close')"
    >
      <template #header>
        <span class="analysis-title">{{ t('timeline.analysis.dialogTitle') }}</span>
      </template>

      <div class="analysis-content">
        <slot name="status" />
        <div class="warning-banner">
          <span class="warning-text">{{ t('timeline.analysis.warning') }}</span>
        </div>

        <div v-if="randomMode === 'sampled'" class="analysis-mode">
          {{ t('timeline.analysis.sampledModeDescription', { seed: String(globalRandomSeed) }) }}
        </div>

        <div v-if="!hasData" class="empty-state">
          <p>{{ t('timeline.analysis.noData') }}</p>
        </div>

        <template v-else>
          <div class="charts-row">
            <section class="chart-card">
              <h3 class="chart-title">{{ t('timeline.analysis.damageByOperator') }}</h3>
              <DamageAnalysisChart :analysis="analysis" series="byOperator" />
              <p v-if="analysis.unattributedDamage > 0" class="analysis-note">
                {{
                  t('timeline.analysis.unattributedDamage', {
                    value: formatNumber(analysis.unattributedDamage),
                  })
                }}
              </p>
            </section>
            <section class="chart-card">
              <h3 class="chart-title">{{ t('timeline.analysis.contributionByOperator') }}</h3>
              <DamageAnalysisChart :analysis="analysis" series="byContribution" />
            </section>
            <section class="chart-card">
              <h3 class="chart-title">{{ t('timeline.analysis.damageByElement') }}</h3>
              <DamageAnalysisChart :analysis="analysis" series="byDamageType" />
            </section>
          </div>

          <div class="summary-row">
            <div class="summary-item">
              <span class="summary-label">{{
                randomMode === 'expected'
                  ? t('timeline.analysis.expectedTotalDamage')
                  : t('timeline.analysis.sampledTotalDamage')
              }}</span>
              <span class="summary-value">{{ formatNumber(analysis.totalDamage) }}</span>
            </div>
            <div class="summary-item">
              <span class="summary-label">{{ t('timeline.analysis.rotationTime') }}</span>
              <span class="summary-value">{{ analysis.rotationSeconds.toFixed(2) }}s</span>
            </div>
            <div class="summary-item">
              <span class="summary-label">{{ t('timeline.analysis.dps') }}</span>
              <span class="summary-value">{{ formatNumber(analysis.dps) }}</span>
            </div>
          </div>
        </template>

        <section class="faq-section">
          <h3 class="faq-title">{{ t('timeline.analysis.faqTitle') }}</h3>
          <el-collapse class="faq-collapse">
            <el-collapse-item
              v-for="(id, index) in [1, 2, 3, 4, 6]"
              :key="id"
              :title="t(`timeline.analysis.faq${id}Q`)"
              :name="String(index + 1)"
            >
              <p class="faq-answer">{{ t(`timeline.analysis.faq${id}A`) }}</p>
            </el-collapse-item>
          </el-collapse>
        </section>
      </div>
    </EaDialog>
  </InputRegionBoundary>
</template>

<style scoped>
.analysis-title {
  color: var(--ea-dialog-title);
  font-size: 16px;
  font-weight: 600;
  letter-spacing: 0.5px;
}

.analysis-content {
  container-type: inline-size;
  min-height: 400px;
}

.warning-banner {
  margin-bottom: 24px;
  padding: 10px 16px;
  border: 1px solid color-mix(in srgb, #ffab40 35%, transparent);
  border-radius: var(--ea-control-radius);
  background: color-mix(in srgb, #ffab40 10%, transparent);
}

.warning-text {
  color: #ffab40;
  font-size: 13px;
  line-height: 1.5;
}

.analysis-mode {
  margin: -12px 0 20px;
  color: var(--ea-dialog-body);
  font-size: 13px;
  line-height: 1.5;
}

html[data-theme='light'] .warning-text {
  color: var(--ea-orange);
}

.empty-state {
  min-height: 300px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--ea-dialog-hint);
  font-size: 14px;
}

.charts-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 24px;
  margin-bottom: 24px;
}

.chart-card,
.summary-item {
  border: 1px solid var(--ea-border);
  border-radius: var(--ea-control-radius);
  background: color-mix(in srgb, var(--ea-fg) 5%, var(--ea-dialog-bg));
}

html[data-theme='light'] .chart-card,
html[data-theme='light'] .summary-item {
  background: var(--ea-workbench-main);
}

.chart-card {
  min-width: 0;
  padding: 16px;
}

.chart-title,
.faq-title {
  margin: 0;
  color: var(--ea-dialog-body);
  font-size: 14px;
  font-weight: 500;
}

.analysis-note {
  margin: 0;
  color: var(--ea-fg-muted);
  font-size: 12px;
  line-height: 1.6;
}

.summary-row {
  display: flex;
  align-items: center;
  gap: 24px;
}

.summary-item {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 14px;
}

.summary-label {
  color: var(--ea-dialog-hint);
  font-size: 13px;
  letter-spacing: 0.5px;
  text-transform: uppercase;
}

.summary-value {
  max-width: 100%;
  overflow-wrap: anywhere;
  color: var(--ea-gold);
  font-size: 24px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}

.faq-section {
  width: 100%;
  margin-top: 24px;
}

.faq-title {
  margin-bottom: 12px;
}

.faq-collapse {
  --el-collapse-border-color: var(--ea-border);
  --el-collapse-header-bg-color: color-mix(in srgb, var(--ea-fg) 5%, var(--ea-dialog-bg));
  --el-collapse-content-bg-color: color-mix(in srgb, var(--ea-fg) 3%, var(--ea-dialog-bg));
  --el-collapse-header-text-color: var(--ea-dialog-body);
  --el-collapse-content-text-color: var(--ea-fg-muted);
  --el-collapse-header-font-size: 13px;
  --el-collapse-content-font-size: 13px;

  overflow: hidden;
  border-radius: var(--ea-control-radius);
}

.faq-collapse :deep(.el-collapse-item__header) {
  padding-right: 16px;
  padding-left: 16px;
}

.faq-collapse :deep(.el-collapse-item__content) {
  padding: 0;
}

.faq-answer {
  margin: 0;
  padding: 12px 16px;
  border-top: 1px solid var(--ea-border);
  background: var(--ea-fill-muted);
  color: var(--ea-fg-muted);
  line-height: 1.6;
  white-space: pre-line;
}

@container (max-width: 910px) {
  .charts-row {
    grid-template-columns: minmax(0, 1fr);
    gap: 12px;
  }
  .chart-card {
    padding: 12px;
  }
}

@container (max-width: 590px) {
  .summary-row {
    flex-direction: column;
    gap: 8px;
  }

  .summary-item {
    width: 100%;
    flex-direction: row;
    justify-content: space-between;
    flex-wrap: wrap;
    padding: 10px 12px;
  }
  .summary-value {
    font-size: 18px;
  }
}

@media (max-width: 380px) {
  :global(.el-dialog.damage-analysis-dialog) {
    --ea-dialog-padding-x: 8px;
  }

  .chart-card {
    padding-inline: 6px;
  }
}
</style>
