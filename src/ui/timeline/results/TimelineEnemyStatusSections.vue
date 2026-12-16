<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { useDisplayPreference } from '../../useDisplayPreference';
import { preferenceFields } from '../../../data/browserPreferences';
import { EaButton, EaChevronIcon } from '../../../design-system/index';
import { usePointerDrag } from '../../interaction/usePointerDrag';
import { useInteractionSession } from '../../interaction/interactionSessionContext';
import {
  type MonitorSectionKey as SectionKey,
  DEFAULT_MONITOR_SECTION_WEIGHTS,
  MONITOR_RESIZE_HANDLE_REACH,
  monitorSectionBodyMinimums,
  resolveMonitorSectionLayout,
  resizeMonitorSectionBodies,
} from './monitorSectionMinimums';

const interactionSession = useInteractionSession();
const resizeHandleTop = `${-MONITOR_RESIZE_HANDLE_REACH}px`;
const resizeHandleHeight = `${MONITOR_RESIZE_HANDLE_REACH * 2}px`;

const sectionKeys = computed<readonly SectionKey[]>(() =>
  props.overview ? ['affliction', 'sp'] : ['affliction', 'poise', 'sp'],
);
const compactBodyThresholds: Record<SectionKey, number> = {
  affliction: 72,
  poise: 46,
  sp: 108,
};

const props = defineProps<{
  overview?: boolean;
  expandAllToken?: number;
}>();

const { t } = useI18n();
const labels = computed<Record<SectionKey, string>>(() => ({
  affliction: t(props.overview ? 'timeline.enemies.title' : 'resourceMonitor.modules.enemyStatus'),
  poise: t('resourceMonitor.modules.stagger'),
  sp: t('resourceMonitor.modules.sp'),
}));
function toggleLabel(key: SectionKey) {
  return t(collapsed[key] ? 'timelineGrid.prep.expand' : 'common.close');
}

const minimumBodyHeight = monitorSectionBodyMinimums();

const emit = defineEmits<{
  collapsePanel: [];
  collapsedCountChange: [count: number];
}>();

// 总览和单敌人的面板分别挂载，折叠状态与高度权重也分别保存。
const collapsed = useDisplayPreference(
  props.overview
    ? 'endaxis:enemy-overview-collapse:v1'
    : 'endaxis:resource-monitor-section-collapse:v1',
  value => {
    const saved = preferenceFields(value);
    const state = { affliction: false, poise: false, sp: false };
    if (!sectionKeys.value.every(key => saved[key] === true)) {
      for (const key of sectionKeys.value) state[key] = saved[key] === true;
    }
    return state;
  },
).value;

watch(
  () => sectionKeys.value.filter(key => collapsed[key]).length,
  count => emit('collapsedCountChange', count),
  { immediate: true },
);
const sectionWeights = useDisplayPreference(
  props.overview ? 'endaxis:enemy-overview-layout:v1' : 'endaxis:v3-resource-monitor-sections:v1',
  value => {
    const saved = preferenceFields(value);
    const weights = { ...DEFAULT_MONITOR_SECTION_WEIGHTS };
    for (const key of sectionKeys.value) {
      const weight = saved[key];
      if (typeof weight === 'number' && weight >= 0.1 && weight <= Number.MAX_SAFE_INTEGER)
        weights[key] = weight;
    }
    return weights;
  },
).value;
const root = ref<HTMLElement | null>(null);
const rootHeight = ref(0);
const activeResizeLowerKey = ref<SectionKey | null>(null);
const sectionResize = usePointerDrag('monitor-section-resize', interactionSession);
let resizeObserver: ResizeObserver | null = null;

const sectionLayout = computed(() =>
  resolveMonitorSectionLayout(rootHeight.value, collapsed, sectionWeights, sectionKeys.value),
);
function isSectionCompact(key: SectionKey): boolean {
  return sectionLayout.value.rects[key].bodyHeight < compactBodyThresholds[key];
}

const resizePairs = computed(() => {
  const expanded = sectionKeys.value.filter(key => !collapsed[key]);
  return expanded.slice(1).map((lowerKey, index) => ({
    upperKey: expanded[index]!,
    lowerKey,
  }));
});

function resizePairForLower(lowerKey: SectionKey) {
  return resizePairs.value.find(pair => pair.lowerKey === lowerKey) ?? null;
}

function toggle(key: SectionKey): void {
  const next = {
    affliction: collapsed.affliction,
    poise: collapsed.poise,
    sp: collapsed.sp,
    [key]: !collapsed[key],
  };
  if (sectionKeys.value.every(sectionKey => next[sectionKey])) {
    for (const sectionKey of sectionKeys.value) collapsed[sectionKey] = false;
    emit('collapsePanel');
    return;
  }
  collapsed[key] = next[key];
}

// 侧栏重新打开监控区时恢复三段展开，但不重置拖动过的比例。
watch(
  () => props.expandAllToken,
  () => {
    for (const key of sectionKeys.value) collapsed[key] = false;
  },
);

function beginSectionResize(lowerKey: SectionKey, event: PointerEvent): void {
  if (event.button !== 0) return;
  const pair = resizePairForLower(lowerKey);
  if (pair === null || root.value === null) return;

  event.preventDefault();
  const startY = event.clientY;
  const previousCursor = document.body.style.cursor;
  const previousUserSelect = document.body.style.userSelect;
  const bodies: Partial<Record<SectionKey, number>> = {};
  for (const key of sectionKeys.value) {
    if (collapsed[key]) continue;
    bodies[key] = sectionLayout.value.rects[key].bodyHeight;
  }

  const onMove = (moveEvent: PointerEvent) => {
    const nextBodies = resizeMonitorSectionBodies(
      bodies,
      pair.upperKey,
      pair.lowerKey,
      moveEvent.clientY - startY,
      minimumBodyHeight,
    );
    for (const key of sectionKeys.value) {
      if (nextBodies[key] !== undefined) sectionWeights[key] = Math.max(0.1, nextBodies[key]);
    }
  };
  if (
    !sectionResize.begin(event, onMove, () => {
      activeResizeLowerKey.value = null;
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousUserSelect;
    })
  )
    return;
  activeResizeLowerKey.value = lowerKey;
  document.body.style.cursor = 'ns-resize';
  document.body.style.userSelect = 'none';
}

onMounted(() => {
  const updateRootHeight = () => {
    rootHeight.value = root.value?.clientHeight ?? 0;
  };
  updateRootHeight();
  if (typeof ResizeObserver !== 'undefined' && root.value !== null) {
    resizeObserver = new ResizeObserver(updateRootHeight);
    resizeObserver.observe(root.value);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
});
</script>

<template>
  <div ref="root" class="enemy-status-sections">
    <template v-for="(key, index) in sectionKeys" :key="key">
      <div
        v-if="resizePairForLower(key) !== null"
        class="section-resize-handle"
        :class="{ 'is-active': activeResizeLowerKey === key }"
        @pointerdown="beginSectionResize(key, $event)"
      ></div>
      <section
        class="enemy-status-section"
        :class="[
          `enemy-status-section--${key}`,
          {
            'is-collapsed': collapsed[key],
            'follows-collapsed': index > 0 && collapsed[sectionKeys[index - 1]!],
          },
        ]"
        :data-section-key="key"
        :style="{
          height: `${sectionLayout.rects[key].shellHeight}px`,
        }"
      >
        <span v-if="collapsed[key]" class="section-summary">{{ labels[key] }}</span>
        <EaButton
          variant="ghost"
          size="sm"
          type="button"
          class="section-toggle"
          :title="toggleLabel(key)"
          :aria-label="`${toggleLabel(key)}：${labels[key]}`"
          :aria-expanded="!collapsed[key]"
          @click="toggle(key)"
        >
          <EaChevronIcon
            class="section-toggle__chevron"
            :direction="collapsed[key] ? 'up' : 'down'"
            :size="16"
            :stroke-width="2.5"
          />
          <strong>{{ labels[key] }}</strong>
        </EaButton>
        <div v-if="!collapsed[key]" class="section-content">
          <slot :name="key" :compact="isSectionCompact(key)" />
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.enemy-status-sections {
  display: flex;
  flex-direction: column;
  min-width: 1px;
  height: 100%;
  overflow: hidden;
  background: var(--ea-workbench-main, #18181c);
}

.enemy-status-section {
  position: relative;
  flex: 0 0 auto;
  box-sizing: border-box;
  min-height: 0;
  min-width: 1px;
  border-bottom: 1px solid var(--ea-border, rgb(255 255 255 / 10%));
}

.enemy-status-section:first-child::before {
  content: '';
  position: absolute;
  z-index: 3;
  top: 0;
  right: 0;
  left: 180px;
  height: 1px;
  background: var(--ea-divider, rgb(255 255 255 / 16%));
  pointer-events: none;
}

.section-toggle {
  --ea-control-bg-hover: transparent;
  --ea-control-border-hover: transparent;
  --ea-control-fg-hover: var(--ea-fg, #fff);
  position: absolute;
  z-index: 42;
  top: 0;
  left: calc(180px + (100% - 180px) / 2);
  transform: translate(-50%, -50%);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 20px;
  padding: 0;
  border: 0;
  color: var(--ea-fg-secondary);
  background: transparent;
  cursor: pointer;
}

/* The first arrow stays inside the clipped monitor edge; collapsed strips keep a centered control. */
.enemy-status-section:first-child .section-toggle,
.enemy-status-section.is-collapsed .section-toggle {
  top: 10px;
}

.enemy-status-section.follows-collapsed:not(.is-collapsed) .section-toggle {
  top: 10px;
}

.section-toggle strong {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
}

.section-toggle__chevron {
  opacity: 0.88;
}

.enemy-status-section.is-collapsed {
  background: var(--ea-workbench-panel, #252526);
}

.section-summary {
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  height: 100%;
  width: 180px;
  color: var(--ea-fg-secondary);
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.4px;
  line-height: 20px;
  white-space: nowrap;
}

.section-content {
  box-sizing: border-box;
  height: 100%;
  min-width: 1px;
  overflow: hidden;
}

.section-content > :deep(*) {
  height: 100%;
}

.section-resize-handle {
  position: relative;
  z-index: 41;
  height: 0;
  flex: 0 0 0;
}

.section-resize-handle::before {
  content: '';
  position: absolute;
  z-index: 1;
  top: v-bind(resizeHandleTop);
  right: 0;
  left: 180px;
  height: v-bind(resizeHandleHeight);
  cursor: ns-resize;
}

.section-resize-handle::after {
  content: '';
  position: absolute;
  top: 0;
  right: 0;
  left: 180px;
  height: 1px;
  background: transparent;
  transform: translateY(-50%);
  pointer-events: none;
  transition:
    background-color 0.12s ease,
    box-shadow 0.12s ease,
    height 0.12s ease;
}

.section-resize-handle:hover::after,
.section-resize-handle.is-active::after {
  height: 2px;
  background: color-mix(in srgb, var(--ea-gold) 55%, transparent);
  box-shadow: 0 0 10px color-mix(in srgb, var(--ea-gold) 22%, transparent);
}
</style>
