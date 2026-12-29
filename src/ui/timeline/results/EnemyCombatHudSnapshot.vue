<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type { CombatHudGaugeSnapshot } from '../../../core/projection/combatHudSnapshot';
import TimelinePointerTooltip from './TimelinePointerTooltip.vue';

defineOptions({ inheritAttrs: false });
const { t } = useI18n();
const props = defineProps<{
  health: CombatHudGaugeSnapshot;
  name: string;
  level: number;
  sampleLabel: string;
  compact?: boolean;
}>();

const enemyLabel = computed(() => `${props.name} · Lv.${props.level}`);
const buttonLabel = ref<string | null>(null);
// 整个状态栏只使用一个浮层。进入图标时以该按钮的说明替换敌人名。
function updateLabel(event: Event) {
  const button = event.target instanceof Element ? event.target.closest('button') : null;
  buttonLabel.value = button?.getAttribute('aria-label') ?? null;
}

function formatNumber(value: number | null): string {
  if (value === null) return '—';
  return Math.round(value).toLocaleString();
}
</script>

<template>
  <TimelinePointerTooltip
    :text="`${buttonLabel ?? enemyLabel}\n${sampleLabel}`"
    v-slot="{ events }"
  >
    <section
      v-bind="$attrs"
      class="enemy-hud-snapshot"
      :class="{ 'is-compact': compact }"
      :aria-label="`${enemyLabel}\n${sampleLabel}`"
      v-on="events"
      @pointerover="updateLabel"
      @focusin="updateLabel"
    >
      <header>
        <strong>{{
          t(
            compact
              ? 'resourceMonitor.modules.enemyStatusCompact'
              : 'resourceMonitor.modules.enemyStatus',
          )
        }}</strong>
        <slot name="header-action" />
      </header>
      <div class="gauge">
        <span class="gauge__value">
          {{ formatNumber(health.current)
          }}<span class="gauge__value-max">/{{ formatNumber(health.maximum) }}</span>
        </span>
        <span class="gauge__track">
          <span class="gauge__fill" :style="{ width: `${(health.ratio ?? 0) * 100}%` }"></span>
        </span>
      </div>
      <slot />
    </section>
  </TimelinePointerTooltip>
</template>

<style scoped>
.enemy-hud-snapshot {
  --health-fg: #ff7875;
  width: 180px;
  height: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  border-right: 1px solid var(--ea-divider, rgb(255 255 255 / 16%));
  border-left: 3px solid var(--health-fg);
  background: var(--ea-workbench-panel, #252526);
  color: var(--ea-fg);
  font-family:
    Inter,
    -apple-system,
    sans-serif;
  display: flex;
  flex-direction: column;
  gap: 6px;
  overflow: hidden;
}

html[data-theme='light'] .enemy-hud-snapshot {
  --health-fg: var(--ea-danger);
}

header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  min-width: 0;
}

header strong {
  min-width: 0;
  overflow: hidden;
  color: var(--health-fg);
  font-size: 11px;
  line-height: 1;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.gauge {
  position: relative;
  display: contents;
  color: var(--health-fg);
}

.gauge__value {
  font:
    700 12px/1.1 'Roboto Mono',
    monospace;
  white-space: nowrap;
}

.gauge__value-max {
  color: var(--ea-fg-faint, rgb(255 255 255 / 45%));
  font-weight: 600;
}

html[data-theme='light'] .gauge__value-max {
  color: var(--ea-fg-muted);
}

.gauge__track {
  position: relative;
  height: 5px;
  background: var(--ea-fill-soft, rgb(255 255 255 / 8%));
}

.gauge__fill {
  display: block;
  height: 100%;
  background: #d9363e;
  transition: width 0.16s ease;
}

.enemy-hud-snapshot.is-compact {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  grid-template-rows: 13px 5px auto;
  align-content: start;
  column-gap: 4px;
  row-gap: 4px;
  padding: 5px 8px;
}

.is-compact header {
  grid-column: 1;
  grid-row: 1;
}

.is-compact .gauge__value {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
  max-width: 100%;
  overflow: hidden;
  font-size: 11px;
  text-overflow: ellipsis;
}

.is-compact .gauge__track {
  grid-column: 1 / -1;
  grid-row: 2;
}

.is-compact :slotted(.enemy-snapshot-buffs) {
  grid-column: 1 / -1;
  grid-row: 3;
  margin-top: 0;
}
</style>
