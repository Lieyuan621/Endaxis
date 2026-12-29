<script setup lang="ts">
import type { TimelineAxis } from '../timelineGeometry';
import type { TimelineViewport } from '../useTimelineViewport';
import TimelineDamageHit from './TimelineDamageHit.vue';
import TimelineBuffBands from './TimelineBuffBands.vue';
import TimelineStatusSegment from './TimelineStatusSegment.vue';
import TimelineStatusIcon from './TimelineStatusIcon.vue';
import TimelineEnemyEffectMarkers from './TimelineEnemyEffectMarkers.vue';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { resolveImage } from '../../imageResources';
import type { BuffTimelinePresentation } from './useBuffPresentation';
import {
  type OperatorPassiveUiTimelineSegment,
  type PositionedOperatorPassiveUiTimelineSegment,
} from '../../../core/projection/operatorPassiveUiTimelineViz';
import type { EntityStatusHit } from './timelineHitLayout';
/**
 * 敌人效果面板：
 * 可见 Buff = 原生图标框 + 层数角标 + 45 度条纹时长条；爆发/反应消费 = 图标标记。
 * 坐标与资源曲线同一体系（准备区偏移 + 每帧像素 + 轨道头宽度，跟随时间轴滚动）。
 */
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { useDurationBarColor } from './durationBarColorContext';
import { resolveDurationBarColor } from './durationBarColor';
import { useI18n } from 'vue-i18n';
import type { EnemyEffectViz } from '../../../core/projection/enemyEffectViz';
import {
  indexBuffSegments,
  type DisplayBuffTimelineSegment,
} from '../../../core/projection/buffTimelineViz';
import type { CombatHudGaugeSnapshot } from '../../../core/projection/combatHudSnapshot';
import EnemyCombatHudSnapshot from './EnemyCombatHudSnapshot.vue';
import { showBuffLayerBadge } from './buffDisplayName';
import { useBuffMotion } from './useBuffMotion';
import type { BuffDetailTarget } from './buffDetail';
import { DEFAULT_GAME_ICON_PATH } from '../../gameAssetPaths';
import TimelineMonitorGrid from './TimelineMonitorGrid.vue';
import { formatTimelineFrame } from '../timeFormatting';
import {
  summarizeActiveEnemyBuffs,
  summarizeLastHitBuffs,
  type EnemyBuffSample,
} from './enemyBuffSummary';
import { hasHitOverride } from '../../../core/projection/hitEffectProjection';
import type { layoutEnemyEffects } from './enemyDamageHitLayout';
import { findBuffDamageSegment } from './enemyBuffDamageHits';
import { enemyDamageHitInView } from './enemyEffectViewport';
import { ENEMY_STATUS_CONTENT_TOP, enemyStatusRowSize } from './monitorSectionMinimums';
import { ArrowLeft } from '@element-plus/icons-vue';

import { useMonitorScroll } from './monitorScroll';
const vMonitorScroll = useMonitorScroll();

const { t } = useI18n();

const props = defineProps<{
  presentation: BuffTimelinePresentation;
  viz: EnemyEffectViz;
  statusRows: ReturnType<
    typeof layoutEnemyEffects<DisplayBuffTimelineSegment, OperatorPassiveUiTimelineSegment>
  >;
  entityHits?: readonly EntityStatusHit[];
  timelineWidth: number;
  durationFrames: number;
  axis: TimelineAxis;
  trackHeaderWidth: number;
  /** 分桶后的可见世界坐标；导出时留空以绘制全部效果。 */
  viewport?: TimelineViewport;

  buffSample: EnemyBuffSample;
  health: CombatHudGaugeSnapshot;
  enemyName: string;
  damageTitle: (group: readonly CombatReceiptEntry[], showSource: boolean) => string;
  damageIcon: (entry: CombatReceiptEntry) => string | undefined;
  enemyLevel: number;
  compact?: boolean;
  showOverviewReturn?: boolean;
}>();
const emit = defineEmits<{
  'return-overview': [];
  'open-damage-detail': [sequence: number];
  'open-entity-detail': [segment: PositionedOperatorPassiveUiTimelineSegment, title: string];
  'open-entity-hit': [hit: EntityStatusHit];
  'open-buff-detail': [target: BuffDetailTarget];
}>();

const root = ref<HTMLElement | null>(null);
const height = ref(0);
let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  if (root.value === null) return;
  height.value = root.value.clientHeight;
  resizeObserver = new ResizeObserver(() => {
    height.value = root.value?.clientHeight ?? 0;
  });
  resizeObserver.observe(root.value);
});
onBeforeUnmount(() => resizeObserver?.disconnect());
const iconSize = computed(() =>
  enemyStatusRowSize(
    height.value - ICON_TOP,
    Math.max(
      props.statusRows.rowCount,
      ...props.statusRows.damageHits.map(position => position.row + 1),
    ),
  ),
);
const rowPitch = computed(() => iconSize.value + 4);
const durationBarColor = useDurationBarColor();
const ICON_TOP = ENEMY_STATUS_CONTENT_TOP;

const width = computed(() => Math.max(1, props.trackHeaderWidth + props.timelineWidth));

// 能力实体借用敌人状态区的布局，点击仍按实体身份查询。
const entitySegments = computed(() => {
  const range = props.viewport?.enemy;
  const x = props.axis.monitorX;
  const result = [];
  for (const [segment, lane] of props.statusRows.entityLanes) {
    if (segment.kind !== 'abilityEntityCount') continue;
    const left = x(segment.startFrame);
    const right = x(segment.endFrame);
    if (range && (left > range.right || Math.max(left + iconSize.value + 3, right) < range.left))
      continue;
    result.push({
      segment: { ...segment, lane },
      left,
      width: Math.max(0, right - left - iconSize.value - 2),
    });
  }
  return result;
});
function entityTop(lane: number) {
  return ICON_TOP + lane * rowPitch.value;
}
function hitTop(row: number, stackIndex = 0) {
  return entityTop(row) + iconSize.value - 3 + stackIndex * 7;
}
const entityDamageHits = computed(() => {
  const range = props.viewport?.enemy;
  const result = [];
  for (const hit of props.entityHits ?? []) {
    const x = props.axis.monitorX(hit.frame);
    if (enemyDamageHitInView(range, x)) result.push({ hit, x });
  }
  return result;
});
const damageBuffs = computed(() => indexBuffSegments(props.viz.damageBuffs ?? []));
const damageHits = computed(() => {
  const range = props.viewport?.enemy;
  const result = [];
  for (const { group, row, standalone } of props.statusRows.damageHits) {
    const entry = group[0]!;
    // 与附着行共用布局，伤害不参与图标横向错位。独立图标使用默认的 20px。
    const x = props.axis.monitorX(entry.frame);
    if (!enemyDamageHitInView(range, x, standalone ? 20 : 0)) continue;
    const buff = standalone
      ? findBuffDamageSegment(entry, damageBuffs.value.forDamage(entry))
      : undefined;
    result.push({
      sequence: entry.sequence,
      hasOverride: group.some(hasHitOverride),
      standaloneIcon: standalone
        ? ((buff && props.presentation.icon(buff)) ??
          props.damageIcon(entry) ??
          DEFAULT_GAME_ICON_PATH)
        : undefined,
      x,
      top: hitTop(row),
      title: props.damageTitle(group, standalone),
    });
  }
  return result;
});

const sampleLabel = computed(() => {
  const sample = props.buffSample;
  if (!sample) return t('timeline.enemies.noHit');
  const time = formatTimelineFrame(sample.frame);
  if (sample.kind === 'outside') return t('timeline.enemies.outsideSimulation', { time });
  return sample.kind === 'seek'
    ? t('timeline.enemies.buffsAtSelection', { time })
    : t('timeline.enemies.buffsAtLastHit', { time });
});
const buffSummary = computed(() => {
  const sample = props.buffSample;
  if (!sample || sample.kind === 'outside') return { buffs: [], overflow: 0 };
  return sample.kind === 'seek'
    ? summarizeActiveEnemyBuffs(props.statusRows.segments, sample.frame)
    : summarizeLastHitBuffs(props.statusRows.segments, sample.frame);
});
const visibleBuffs = computed(() =>
  buffSummary.value.buffs.map(segment => ({
    segment,
    count: showBuffLayerBadge(segment) ? Math.max(1, segment.layers) : undefined,
    ...props.presentation.presentationFor(segment),
  })),
);
const snapshotBuffs = ref<HTMLElement | null>(null);
useBuffMotion(snapshotBuffs, visibleBuffs, 'summary');
// 横向滚动只改变挂载的命中点，纵向滚动范围始终由全轴决定。
const contentHeight = computed(() => {
  let bottom = ICON_TOP + props.statusRows.rowCount * rowPitch.value;
  for (const { row } of props.statusRows.damageHits) bottom = Math.max(bottom, hitTop(row) + 12);
  for (const hit of props.entityHits ?? [])
    bottom = Math.max(bottom, hitTop(hit.lane, hit.stackIndex) + 12);
  return bottom;
});
function scrollEffects(event: WheelEvent) {
  const viewport = event.currentTarget;
  if (!(viewport instanceof HTMLElement)) return;
  if (
    !event.ctrlKey &&
    !event.metaKey &&
    Math.abs(event.deltaY) > Math.abs(event.deltaX) &&
    viewport.scrollHeight > viewport.clientHeight
  )
    event.stopPropagation();
}
</script>

<template>
  <div ref="root" class="enemy-effects" :style="{ '--aff-icon-size': `${iconSize}px` }">
    <TimelineMonitorGrid
      :width="width"
      :duration-frames="durationFrames"
      :axis="axis"
      :track-header-width="trackHeaderWidth"
    />
    <EnemyCombatHudSnapshot
      class="enemy-hud"
      :health="health"
      :name="enemyName"
      :level="enemyLevel"
      :sample-label="sampleLabel"
      :compact="compact"
    >
      <template v-if="showOverviewReturn" #header-action>
        <button
          type="button"
          class="enemy-overview-return"
          :aria-label="t('timeline.enemies.backToOverview')"
          @click="emit('return-overview')"
        >
          <ArrowLeft aria-hidden="true" />
          <span v-if="!compact">{{ t('timeline.enemies.title') }}</span>
        </button>
      </template>
      <span v-if="visibleBuffs.length > 0" ref="snapshotBuffs" class="enemy-snapshot-buffs">
        <TimelineStatusIcon
          as="button"
          :size="18"
          v-for="buff in visibleBuffs"
          :key="buff.segment.buffId"
          :src="buff.icon"
          fallback="+"
          :count="buff.count"
          type="button"
          class="enemy-snapshot-buff"
          :aria-label="buff.tooltip"
          @click.stop="emit('open-buff-detail', presentation.detailFor(buff.segment))"
        />
        <strong v-if="buffSummary.overflow > 0" class="enemy-snapshot-buff-more">
          +{{ buffSummary.overflow }}
        </strong>
      </span>
    </EnemyCombatHudSnapshot>
    <div
      class="enemy-effects-viewport"
      :style="{ left: trackHeaderWidth + 'px' }"
      @wheel="scrollEffects"
    >
      <div
        v-monitor-scroll
        class="enemy-timed-effects"
        :style="{
          height: contentHeight + 'px',
        }"
      >
        <TimelineDamageHit
          v-for="hit in damageHits"
          :key="`damage:${hit.sequence}`"
          :x="hit.x"
          :y="hit.top"
          :title="hit.title"
          :has-override="hit.hasOverride"
          :icon="hit.standaloneIcon"
          @activate="emit('open-damage-detail', hit.sequence)"
        />
        <TimelineEnemyEffectMarkers
          :markers="viz.markers"
          :positions="statusRows.markerPositions"
          :range="viewport?.enemy"
          :icon-size="iconSize"
          :top="ICON_TOP"
          :frame-px="axis.monitorX"
          @open-damage-detail="emit('open-damage-detail', $event)"
        />
        <TimelineStatusSegment
          v-for="{ segment, left, width } in entitySegments"
          :key="`${segment.operatorId}:${segment.abilityEntityId}:${segment.startFrame}:${segment.entities.map(entity => entity.instanceId).join(',')}`"
          :left="left"
          :top="entityTop(segment.lane)"
          :title="t(segment.nameKey)"
          :icon-width="iconSize"
          :icon-height="iconSize"
          :count="segment.entities.length > 1 ? segment.entities.length : undefined"
          :icon="resolveImage(segment.icon)"
          :width="width"
          :duration-color="
            resolveDurationBarColor(durationBarColor, 'enemy', { buffId: segment.abilityEntityId })
          "
          interactive
          @activate="emit('open-entity-detail', segment, t(segment.nameKey))"
        />
        <TimelineDamageHit
          v-for="{ hit, x } in entityDamageHits"
          :key="`${hit.castId}:${hit.hitId}:${hit.frame}`"
          :x="x"
          :y="hitTop(hit.lane, hit.stackIndex)"
          :title="hit.title"
          :has-override="hit.hasOverride"
          @activate="emit('open-entity-hit', hit)"
        />
        <TimelineBuffBands
          placement="monitor"
          :segments="statusRows.segments"
          :axis="axis"
          :viewport="viewport"
          :row-size="iconSize"
          :hidden-icons="statusRows.hiddenIcons"
          :attachment-conversions="viz.attachmentConversions"
          :presentation="presentation"
          @open-detail="emit('open-buff-detail', $event)"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.enemy-effects-viewport {
  position: absolute;
  inset: 0 0 0 auto;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior-y: contain;
}
.enemy-timed-effects {
  position: relative;
  min-height: 100%;
}

.enemy-effects {
  position: relative;
  width: 100%;
  min-width: 1px;
  height: 100%;
  overflow: clip;
  color: var(--ea-fg);
  background: var(--ea-workbench-main, #18181c);
}
.enemy-overview-return {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
  height: 16px;
  padding: 0 2px;
  border: 0;
  border-radius: 2px;
  background: transparent;
  color: var(--ea-fg-secondary);
  font: inherit;
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
}
.enemy-overview-return svg {
  width: 12px;
  height: 12px;
}
.enemy-overview-return:hover,
.enemy-overview-return:focus-visible {
  background: rgb(255 255 255 / 8%);
  color: var(--ea-fg);
}
.enemy-overview-return:focus-visible {
  outline: 1px solid var(--ea-gold);
}
html[data-theme='light'] .enemy-overview-return:hover,
html[data-theme='light'] .enemy-overview-return:focus-visible {
  background: var(--ea-hover-fill);
}

.enemy-hud {
  position: absolute;
  z-index: 30;
  inset: 0 auto auto 0;
}

.enemy-snapshot-buffs {
  margin-top: 2px;
  min-height: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}

.anomaly-icon-box.enemy-snapshot-buff {
  appearance: none;
  flex: 0 0 18px;
  padding: 0;
}

.enemy-snapshot-buff-more {
  color: var(--ea-fg-muted, rgb(255 255 255 / 55%));
  font:
    700 10px/1 'Roboto Mono',
    monospace;
}
</style>
