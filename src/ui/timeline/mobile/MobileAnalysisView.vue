<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import DamageAnalysisChart from '../results/DamageAnalysisChart.vue';
import type { TimelineDamageAnalysis } from '../results/timelineDamageAnalysis';
import { createTimelineDamageAnalysisNumberFormat } from '../results/timelineDamageAnalysisNumberFormat';

const props = defineProps<{ analysis: TimelineDamageAnalysis }>();
const { t, locale } = useI18n();
const analysisRoot = ref<HTMLElement | null>(null);
const chartsReady = ref(false);
let sizeObserver: ResizeObserver | null = null;

function revealChartsWhenSized(): void {
  if (!analysisRoot.value?.clientWidth || !analysisRoot.value.clientHeight) return;
  chartsReady.value = true;
  sizeObserver?.disconnect();
  sizeObserver = null;
}

onMounted(async () => {
  await nextTick();
  revealChartsWhenSized();
  if (!chartsReady.value && typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(revealChartsWhenSized);
    if (analysisRoot.value) sizeObserver.observe(analysisRoot.value);
  }
});
onUnmounted(() => sizeObserver?.disconnect());

const formatter = computed(() => createTimelineDamageAnalysisNumberFormat(locale.value));
</script>

<template>
  <section ref="analysisRoot" class="analysis-view">
    <header class="analysis-header">
      <h1>{{ t('timeline.analysis.dialogTitle') }}</h1>
    </header>
    <div v-if="analysis.totalDamage > 0" class="analysis-content">
      <div class="metrics">
        <div>
          <span>{{ t('timeline.analysis.totalDamage') }}</span
          ><strong>{{ formatter.damage(analysis.totalDamage) }}</strong>
        </div>
        <div>
          <span>{{ t('timeline.analysis.dps') }}</span
          ><strong>{{ formatter.damage(analysis.dps) }}</strong>
        </div>
        <div>
          <span>{{ t('timeline.analysis.rotationTime') }}</span
          ><strong>{{ analysis.rotationSeconds.toFixed(1) }}s</strong>
        </div>
      </div>
      <section class="analysis-section">
        <h2>{{ t('timeline.analysis.damageByOperator') }}</h2>
        <DamageAnalysisChart v-if="chartsReady" :analysis="analysis" series="byOperator" compact />
      </section>
      <section class="analysis-section">
        <h2>{{ t('timeline.analysis.contributionByOperator') }}</h2>
        <DamageAnalysisChart
          v-if="chartsReady"
          :analysis="analysis"
          series="byContribution"
          compact
        />
      </section>
      <section class="analysis-section">
        <h2>{{ t('timeline.analysis.damageByElement') }}</h2>
        <DamageAnalysisChart
          v-if="chartsReady"
          :analysis="analysis"
          series="byDamageType"
          compact
        />
      </section>
    </div>
    <div v-else class="empty">{{ t('timeline.analysis.noData') }}</div>
  </section>
</template>

<style scoped>
.analysis-view {
  width: 100%;
  flex: 1;
  min-width: 0;
  min-height: 0;
  overflow: auto;
  background: var(--ea-bg);
  color: var(--ea-fg);
}
.analysis-header {
  padding: calc(18px + env(safe-area-inset-top)) 18px 14px;
  border-bottom: 1px solid var(--ea-border-soft);
  background: var(--ea-chrome);
}
h1 {
  margin: 0;
  font-size: 25px;
}
.analysis-content {
  padding-bottom: 24px;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  border-bottom: 1px solid var(--ea-border-soft);
}
.metrics div {
  min-width: 0;
  padding: 14px 10px;
  border-right: 1px solid var(--ea-border-soft);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.metrics div:last-child {
  border-right: 0;
}
.metrics span {
  color: var(--ea-fg-muted);
  font-size: 10px;
}
.metrics strong {
  overflow: hidden;
  text-overflow: ellipsis;
  font-size: 16px;
}
.analysis-section {
  padding: 18px;
  border-bottom: 1px solid var(--ea-border-soft);
}
h2 {
  margin: 0 0 8px;
  font-size: 14px;
}
.empty {
  padding: 48px 20px;
  color: var(--ea-fg-muted);
  text-align: center;
}
</style>
