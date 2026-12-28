<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import type { TimelineAxis } from '../timelineGeometry';
import type { TimelineViewport } from '../useTimelineViewport';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
/** 每个资源监控区只渲染自己的曲线。干员终结技能量由各自的轨道展示。 */
import { computed, ref, watch } from 'vue';
import { PROJECT_FPS, type BattleDocument } from '../../../core/project/schema';
import { EaNumberInput } from '@/design-system';
import {
  poiseProgressPoints,
  resourceDisplayPoints,
  type ResourceDisplayPoint,
} from './resourceCurveDisplay';
import type { SharedSpCurve } from '../../../core/projection/resourceCurves';
import type { EnemyHealthCurve } from '../../../core/projection/enemyHealthCurves';
import type { PoiseCurve } from '../../../core/projection/poiseCurves';
import type { PoiseSegment } from '../../../core/projection/poiseCurves';
import TimelineMonitorGrid from './TimelineMonitorGrid.vue';

import { useMonitorScroll } from './monitorScroll';
const vMonitorScroll = useMonitorScroll();

const { scenarioReadOnly } = useTimelineEditorAccess();

const props = defineProps<{
  curve: SharedSpCurve | PoiseCurve | EnemyHealthCurve | null;
  timelineWidth: number;
  durationFrames: number;
  cursorFrame: number;
  axis: TimelineAxis;
  viewport?: TimelineViewport;
  /** 时间轴内容区左侧轨道头宽度；曲线从这里开始画，和标尺对齐。 */
  trackHeaderWidth: number;
  poiseBrokenSegments?: readonly PoiseSegment[];
  poiseKnotSegments?: readonly PoiseSegment[];
  poiseKnotThresholds?: readonly number[];
  compact?: boolean;
  resourceRules?: BattleDocument['resourceRules'];
}>();

type ResourceRule = keyof BattleDocument['resourceRules'];
const emit = defineEmits<{
  updateResourceRule: [field: ResourceRule, value: number];
}>();
function updateResourceRule(field: ResourceRule, value: number | undefined): void {
  if (value !== undefined && Number.isFinite(value)) emit('updateResourceRule', field, value);
}
const { t } = useI18n();
const poiseBrokenLabel = computed(() => t('resourceMonitor.stagger.weak'));
const controls = computed<
  readonly { field: ResourceRule; label: string; max?: number; step?: number }[]
>(() => [
  { field: 'maxSp', label: t('resourceMonitor.labels.maxSp') },
  {
    field: 'initialSp',
    label: t('resourceMonitor.labels.initialSp'),
    max: props.resourceRules?.maxSp,
  },
  { field: 'spRecoveryPerSecond', label: t('resourceMonitor.labels.spPerSecond'), step: 0.5 },
]);

const POINT_RADIUS = 2;
const SP_NEGATIVE_BUFFER = 40;
const chart = ref<SVGSVGElement | null>(null);
const height = ref(56);
// 观察实际图层，包括从无数据切换到有数据时新挂载的 SVG。
watch(
  chart,
  (element, _, onCleanup) => {
    if (!element) return;
    const update = () => {
      height.value = Math.max(1, element.getBoundingClientRect().height);
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    onCleanup(() => observer.disconnect());
    update();
  },
  { flush: 'post' },
);

const width = computed(() => Math.max(1, props.trackHeaderWidth + props.timelineWidth));
const points = computed<readonly ResourceDisplayPoint[]>(() =>
  props.curve?.resource === 'poise'
    ? poiseProgressPoints(props.curve)
    : (props.curve?.points ?? []),
);
const labels = computed(() => ({
  sp: t('resourceMonitor.modules.sp'),
  enemyHealth: 'HP',
  poise: t(
    props.compact ? 'resourceMonitor.modules.staggerCompact' : 'resourceMonitor.modules.stagger',
  ),
}));

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

// 每次缩放或尺寸变化只读取一遍绘图参数，整条曲线共用同一组换算。
const pointX = computed(() => {
  const { trackHeaderWidth, axis } = props;
  return (frame: number) => trackHeaderWidth + axis.monitorX(frame);
});
const pointY = computed(() => {
  const max = props.curve?.maxValue ?? 0;
  const sp = props.curve?.resource === 'sp';
  const min = sp ? -SP_NEGATIVE_BUFFER : 0;
  const span = (max > 0 ? max : 1) - min;
  const h = height.value;
  return (value: number) => {
    const ratio = (value - min) / span;
    // 技力可以低于显示下界，由 SVG 裁切，以保留曲线斜率。
    return (1 - (sp ? ratio : clamp(ratio, 0, 1))) * h;
  };
});

const baseline = computed(() => pointY.value(0));
// 瞬时跳变、保持段与终点只补在绘图路径中。线条和填充复用同一组坐标。
const paths = computed(() => {
  const duration = Math.max(0, props.durationFrames);
  const values =
    props.curve?.resource === 'enemyHealth'
      ? points.value
      : resourceDisplayPoints(
          points.value,
          props.curve?.resource === 'sp' ? -props.axis.prepFrames : undefined,
          duration,
        );
  const first = values[0];
  if (!first) return { line: '', fill: '' };
  const x = pointX.value;
  const y = pointY.value;
  const coordinates = values.map(point => `${x(point.frame)} ${y(point.value)}`).join(' L ');
  const startX = props.curve?.resource === 'sp' ? x(first.frame) : 0;
  const endX = x(values.at(-1)!.frame);
  return {
    line: `M ${coordinates}`,
    fill: `M ${startX} ${baseline.value} L ${coordinates} L ${endX} ${baseline.value} Z`,
  };
});

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  const rounded = Math.round(value * 100) / 100;
  return String(Object.is(rounded, -0) ? 0 : rounded);
}

const readout = computed(() => {
  const samples = points.value;
  // 一个帧内可能有多次变更。取不晚于光标的最后一条，光标早于首次记录时保留初值。
  let lo = 0;
  let hi = samples.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid]!.frame <= props.cursorFrame) lo = mid + 1;
    else hi = mid;
  }
  const value = samples[Math.max(0, lo - 1)]?.value ?? 0;
  return props.curve?.resource === 'poise' ? Math.round(value) : value;
});

function pointTitle(point: ResourceDisplayPoint): string {
  return `${formatNumber(point.frame)}f / ${formatNumber(point.frame / PROJECT_FPS)}s · ${formatNumber(point.value)}`;
}

// 曲线和读数仍使用全部节点，只有可交互的圆点和标题按监控区视口挂载。
const visiblePoints = computed(() => {
  const range = props.viewport?.enemy;
  const header = props.trackHeaderWidth;
  const left = range ? header + range.left - POINT_RADIUS - 1 : -Infinity;
  const right = range ? header + range.right + POINT_RADIUS + 1 : Infinity;
  const x = pointX.value;
  const y = pointY.value;
  const markers = [];
  for (const [index, point] of points.value.entries()) {
    if (point.source === 'autoRecovery') continue;
    const cx = x(point.frame);
    if (cx > right) break;
    if (cx >= left) markers.push({ index, point, cx, cy: y(point.value) });
  }
  return markers;
});

const spWarnings = computed(() => {
  if (props.curve?.resource !== 'sp') return [];
  const { points } = props.curve;
  const h = height.value;
  const gap = clamp(Math.round(h * 0.08), 4, 10);
  const topPadding = clamp(Math.round(h * 0.07), 4, 10);
  const bottomPadding = clamp(Math.round(h * 0.09), 6, 12);
  const y = pointY.value;
  const warnings = [];
  for (let index = 1; index < points.length; index++) {
    const point = points[index]!;
    if (point.source === 'autoRecovery' || point.value >= 0) continue;
    const previous = points[index - 1]!;
    if (point.value >= previous.value) continue;
    const curveY = clamp(y(previous.value), 0, h);
    const top = clamp(curveY - 18 - gap, topPadding, Math.max(topPadding, h - 18 - bottomPadding));
    warnings.push({ frame: point.frame, top });
  }
  return warnings;
});
</script>

<template>
  <div
    class="resource-curves"
    :class="{ 'resource-curves--empty': !curve || !points.length, 'is-compact': compact }"
    :style="{ width: `${width}px` }"
  >
    <div v-if="!curve || !points.length" class="empty-state">—</div>
    <div v-else class="curve-row" :class="`curve-row--${curve.resource}`">
      <div
        v-if="curve.resource === 'poise'"
        class="poise-maximum-line"
        :style="{ left: `${trackHeaderWidth}px` }"
        aria-hidden="true"
      ></div>
      <TimelineMonitorGrid
        :width="width"
        :duration-frames="durationFrames"
        :axis="axis"
        :track-header-width="trackHeaderWidth"
      />
      <span class="curve-label" :style="{ width: `${trackHeaderWidth}px` }">
        <template v-if="curve.resource === 'sp' && resourceRules">
          <strong v-if="!compact">{{ labels.sp }}</strong>
          <label v-for="control in controls" :key="control.field" class="resource-control-row">
            <span>{{ control.label }}</span>
            <EaNumberInput
              :disabled="scenarioReadOnly"
              :controls="!scenarioReadOnly"
              :model-value="resourceRules[control.field]"
              :min="0"
              :max="control.max"
              :step="control.step"
              compact
              class="standard-input"
              @update:model-value="updateResourceRule(control.field, $event)"
            />
          </label>
        </template>
        <template v-else>
          <strong>{{ labels[curve.resource] }}</strong>
          <small
            ><span>{{ formatNumber(readout) }}</span
            ><span class="label-value-max">/{{ formatNumber(curve.maxValue) }}</span></small
          >
          <span v-if="curve.resource === 'poise'" class="label-readout-bar">
            <i
              class="label-readout-fill"
              :style="{
                width: `${Math.max(0, Math.min(1, readout / Math.max(1, curve.maxValue))) * 100}%`,
              }"
            ></i>
            <i
              v-for="threshold in poiseKnotThresholds ?? []"
              :key="threshold"
              class="label-readout-knot"
              :style="{ left: `${threshold * 100}%` }"
            ></i>
          </span>
        </template>
      </span>
      <svg
        ref="chart"
        class="curve-chart"
        :width="width"
        height="100%"
        :viewBox="`0 0 ${width} ${height}`"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient :id="`curve-fill-${curve.resource}`" x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0%"
              stop-color="currentColor"
              :stop-opacity="curve.resource === 'poise' ? 0.5 : 0.3"
            />
            <stop
              offset="100%"
              stop-color="currentColor"
              :stop-opacity="curve.resource === 'poise' ? 0.1 : 0.05"
            />
          </linearGradient>
          <pattern
            v-if="curve.resource === 'poise'"
            id="poise-broken-pattern"
            width="10"
            height="10"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="10" height="10" fill="#ff9c6e" fill-opacity="0.1" />
            <rect width="2" height="10" fill="#ffd591" fill-opacity="0.6" />
          </pattern>
          <pattern
            v-if="curve.resource === 'poise'"
            id="poise-knot-pattern"
            width="8"
            height="8"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)"
          >
            <rect width="8" height="8" fill="#fa8c16" fill-opacity="0.05" />
            <rect width="2" height="8" fill="#fa8c16" fill-opacity="0.5" />
          </pattern>
        </defs>
        <template v-if="curve.resource === 'sp'">
          <line
            v-if="curve.maxValue > 0 && curve.maxValue % 100 !== 0"
            class="guide-line"
            x1="0"
            :y1="pointY(curve.maxValue)"
            :x2="width"
            :y2="pointY(curve.maxValue)"
          />
          <line
            v-for="index in Math.floor(curve.maxValue / 100)"
            :key="index"
            class="guide-line"
            x1="0"
            :y1="pointY(index * 100)"
            :x2="width"
            :y2="pointY(index * 100)"
          />
          <text
            v-monitor-scroll
            :x="trackHeaderWidth + 5"
            :y="pointY(curve.maxValue) + 12"
            class="guide-label"
          >
            MAX({{ formatNumber(curve.maxValue) }})
          </text>
          <text
            :x="trackHeaderWidth + 5"
            :y="baseline - 4"
            v-monitor-scroll
            class="guide-label guide-label--zero"
          >
            0
          </text>
        </template>
        <rect
          v-if="curve.resource === 'sp'"
          class="sp-negative-zone"
          x="0"
          :y="baseline"
          :width="width"
          :height="Math.max(0, height - baseline)"
        />
        <g v-monitor-scroll>
          <g
            v-if="curve.resource === 'poise'"
            v-memo="[
              poiseKnotSegments,
              poiseBrokenSegments,
              poiseBrokenLabel,
              height,
              axis,
              trackHeaderWidth,
            ]"
          >
            <rect
              v-for="segment in poiseKnotSegments ?? []"
              :key="`knot:${segment.startFrame}:${segment.endFrame}`"
              :x="pointX(segment.startFrame)"
              y="0"
              :width="Math.max(0, pointX(segment.endFrame) - pointX(segment.startFrame))"
              :height="height"
              fill="url(#poise-knot-pattern)"
              class="poise-knot-zone"
            />
            <g
              v-for="segment in poiseBrokenSegments ?? []"
              :key="`${segment.startFrame}:${segment.endFrame}`"
            >
              <rect
                :x="pointX(segment.startFrame)"
                y="0"
                :width="Math.max(0, pointX(segment.endFrame) - pointX(segment.startFrame))"
                :height="height"
                fill="url(#poise-broken-pattern)"
                class="poise-broken-zone"
              />
              <text
                :x="(pointX(segment.startFrame) + pointX(segment.endFrame)) / 2"
                :y="height / 2 + 4"
                class="poise-broken-label"
                text-anchor="middle"
              >
                {{ poiseBrokenLabel }}
              </text>
            </g>
          </g>
          <g v-memo="[paths]">
            <path
              class="curve-fill"
              :style="{ fill: `url(#curve-fill-${curve.resource})` }"
              :d="paths.fill"
            />
            <path class="curve-line" :d="paths.line" />
          </g>
          <g v-memo="[visiblePoints, curve.resource]">
            <circle
              v-for="{ point, index, cx, cy } in visiblePoints"
              :key="`${point.frame}:${index}`"
              class="curve-point"
              :cx="cx"
              :cy="cy"
              :r="POINT_RADIUS"
              :class="{ 'is-negative': curve.resource === 'sp' && point.value < 0 }"
            >
              <title>{{ pointTitle(point) }}</title>
            </circle>
          </g>
        </g>
      </svg>
      <span
        v-for="(warning, index) in spWarnings"
        :key="`sp-warning-${warning.frame}:${index}`"
        v-monitor-scroll
        class="sp-warning-tag"
        :style="{
          left: `${pointX(warning.frame)}px`,
          top: `${warning.top}px`,
        }"
      >
        <svg viewBox="0 0 24 24" width="10" height="10" aria-hidden="true">
          <path d="M12 3 2 21h20L12 3Zm0 5v7m0 3v.1" />
        </svg>
        {{ t('resourceMonitor.sp.insufficient') }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.resource-curves {
  min-width: 1px;
  height: 100%;
  color: var(--ea-fg-secondary);
  background: var(--ea-workbench-main, #18181c);
  font-family: inherit;
  letter-spacing: 0;
}

.resource-curves--empty {
  min-height: 56px;
  display: grid;
  place-items: center;
}

.empty-state {
  color: var(--ea-fg-faint);
  font-size: 11px;
}

.curve-row {
  position: relative;
  height: 100%;
  overflow: hidden;
  border-bottom: 1px solid var(--ea-border, rgb(255 255 255 / 10%));
  color: #e6c928;
  background: var(--ea-workbench-main, #18181c);
}

.curve-row--enemyHealth {
  color: #e0492f;
}

.curve-row--sp {
  color: var(--ea-gold-line, var(--ea-gold));
}

.curve-row--poise {
  color: #ff7875;
}

.poise-maximum-line {
  position: absolute;
  right: 0;
  top: 0;
  height: 1px;
  background: rgba(255, 156, 110, 0.32);
  z-index: 2;
  pointer-events: none;
}

.curve-label {
  position: absolute;
  inset: 0 auto 0 0;
  z-index: 2;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  justify-content: flex-start;
  gap: 6px;
  padding: 8px 10px;
  border-right: 1px solid var(--ea-divider, rgb(255 255 255 / 16%));
  background: var(--ea-workbench-panel, #252526);
  pointer-events: none;
}

.curve-label strong {
  color: currentColor;
  font:
    700 10px/13px Consolas,
    monospace;
}

.curve-row--poise .curve-label {
  color: #ff9c6e;
  border-left: 3px solid #ff9c6e;
}

.curve-row--poise .curve-label strong,
.curve-row--sp .curve-label strong {
  font:
    700 11px/1 Inter,
    -apple-system,
    sans-serif;
}

.curve-row--poise .curve-label small {
  line-height: 1.1;
}

.curve-row--sp .curve-label {
  border-left: 3px solid var(--ea-gold-line, currentColor);
  color: var(--ea-gold-ink, var(--ea-gold));
  justify-content: center;
  overflow-y: auto;
  scrollbar-width: none;
  pointer-events: auto;
  font-family:
    Inter,
    -apple-system,
    sans-serif;
}

.curve-label small {
  color: currentColor;
  font:
    700 12px/14px 'Roboto Mono',
    monospace;
}

.label-value-max {
  color: var(--ea-fg-faint, rgb(255 255 255 / 45%));
  font-weight: 600;
}

.label-readout-bar {
  position: relative;
  display: block;
  width: 100%;
  height: 5px;
  flex-shrink: 0;
  overflow: hidden;
  background: var(--ea-fill-soft, rgb(255 255 255 / 8%));
}

.label-readout-fill {
  display: block;
  height: 100%;
  background: #d46b08;
  transition: width 0.16s ease;
}

.label-readout-knot {
  position: absolute;
  top: 0;
  width: 2px;
  height: 100%;
  box-sizing: border-box;
  border: 1px solid #f5c89a;
  background: #4c362b;
  transform: translateX(-50%);
}

.resource-control-row {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  color: var(--ea-fg-faint, rgb(255 255 255 / 48%));
  font-size: 11px;
  white-space: nowrap;
  pointer-events: auto;
}

:deep(.standard-input) {
  width: 65px !important;
}

.resource-curves.is-compact .curve-row--poise .curve-label {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-rows: 13px 5px;
  align-content: start;
  gap: 3px 4px;
  padding: 5px 8px;
}

.is-compact .curve-row--poise .curve-label strong {
  grid-column: 1;
  grid-row: 1;
}

.is-compact .curve-row--poise .curve-label small {
  grid-column: 2;
  grid-row: 1;
  justify-self: end;
}

.is-compact .curve-row--poise .label-readout-bar {
  grid-column: 1 / -1;
  grid-row: 2;
}

.is-compact .curve-row--sp .curve-label {
  gap: 4px;
  padding: 5px 8px;
}

.curve-chart {
  position: absolute;
  z-index: 1;
  top: 0;
  right: 0;
  bottom: 0;
  left: 0;
  height: 100%;
  display: block;
  overflow: hidden;
}

.guide-line {
  stroke: #444;
  stroke-width: 1;
  stroke-dasharray: 2;
  vector-effect: non-scaling-stroke;
}

.guide-label {
  fill: #888;
  font-size: 9px;
}

.guide-label--zero {
  fill: #666;
}

.curve-fill {
  fill: currentColor;
}

.curve-line {
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linejoin: round;
  vector-effect: non-scaling-stroke;
}

.curve-point {
  fill: currentColor;
  stroke: var(--ea-workbench-main, #18181c);
  stroke-width: 1;
  vector-effect: non-scaling-stroke;
  pointer-events: all;
}

.curve-point.is-negative {
  fill: var(--ea-danger);
}

.curve-row--poise .curve-point,
.curve-row--sp .curve-point {
  stroke: none;
}

.sp-negative-zone {
  fill: var(--ea-danger);
  fill-opacity: 0.09;
}

.poise-broken-zone {
  animation: poise-broken-flash 2s infinite alternate;
}

.poise-knot-zone {
  animation: poise-knot-pulse 1.5s infinite alternate;
}

@keyframes poise-knot-pulse {
  0% {
    opacity: 0.4;
  }
  100% {
    opacity: 0.8;
  }
}

.poise-broken-label {
  fill: #fff;
  font-size: 10px;
  font-weight: 900;
  letter-spacing: 1px;
  text-shadow: 0 0 2px #ff7a45;
}

.sp-warning-tag {
  position: absolute;
  /* 与曲线同层，滚入左侧时由固定读数栏遮挡，不覆盖输入控件。 */
  z-index: 1;
  min-width: 58px;
  height: 18px;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 3px;
  padding: 2px 6px;
  border: 1px solid rgb(255 77 79 / 30%);
  border-radius: 4px;
  background: rgb(0 0 0 / 80%);
  box-shadow: 0 2px 8px rgb(0 0 0 / 50%);
  color: var(--ea-danger);
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
  transform: translateX(-50%);
  pointer-events: none;
}

.sp-warning-tag svg {
  fill: none;
  stroke: currentColor;
  stroke-width: 3;
  stroke-linecap: round;
  stroke-linejoin: round;
}

html[data-theme='light'] .curve-row--enemyHealth {
  color: var(--ea-danger);
}

html[data-theme='light'] .curve-row--poise {
  --poise-line: #c16417;
  color: var(--poise-line);
}

html[data-theme='light'] .curve-row--poise .curve-label {
  color: var(--ea-orange);
  border-left-color: var(--poise-line);
}

html[data-theme='light'] .poise-maximum-line {
  background: color-mix(in srgb, var(--ea-orange) 35%, transparent);
}

html[data-theme='light'] .label-value-max,
html[data-theme='light'] .resource-control-row {
  color: var(--ea-fg-muted);
}

html[data-theme='light'] .curve-fill {
  opacity: 0.55;
}

html[data-theme='light'] .guide-line {
  stroke: var(--ea-divider);
}

html[data-theme='light'] .guide-label {
  fill: var(--ea-fg-secondary);
}

html[data-theme='light'] .poise-broken-label {
  fill: var(--ea-orange);
  text-shadow: 0 0 2px var(--ea-workbench-panel);
}

html[data-theme='light'] .sp-warning-tag {
  border-color: color-mix(in srgb, var(--ea-danger) 35%, transparent);
  background: color-mix(in srgb, var(--ea-danger) 6%, var(--ea-workbench-panel));
  box-shadow: 0 2px 8px var(--ea-shadow);
}

@keyframes poise-broken-flash {
  from {
    fill-opacity: 0.1;
  }

  to {
    fill-opacity: 0.3;
  }
}
</style>
