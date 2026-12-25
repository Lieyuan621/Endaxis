<script setup lang="ts">
/**
 * 把已保存的连线画到时间轴上。
 *
 * 只负责技能块连线的投影和交互事件，文档修改由编辑器统一提交。
 * 位置直接复用技能块的显示布局，包含截断、最小宽度和拖动预览。
 */
import { TRACK_INDICES } from '../../../core/project/schema';
import { useTimelineEditorAccess } from '@/ui/timeline/timelineEditorAccess';
import type { ConnectionPreview } from './useTimelineConnectionDrag';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type {
  ConnectionDocument,
  ConnectionEndpoint,
  ScenarioDocument,
} from '../../../core/project/schema';
import {
  connectionDirections,
  connectionPort,
  type TimelineConnectionPort,
} from './timelineConnections';
import type { TimelineSkillBlockLayout } from '../timelineEditorViewModel';
import type { TimelineTrackEffectLayout } from '../results/timelineTrackEffectLayout';
import TimelineConnectorStroke from '../components/TimelineConnectorStroke.vue';
import { useAppearance } from '../../appearance/useAppearance';
import { adaptColorForLightSurface } from '../../gameColors';
import { useTimelineShortcutLabel } from './timelineShortcutContext';

interface Point {
  readonly x: number;
  readonly y: number;
}

interface ResolvedEndpoint {
  readonly point: Point;
  readonly color: string;
  readonly port: TimelineConnectionPort;
}

const props = withDefaults(
  defineProps<{
    scenario: ScenarioDocument;
    trackHeaderWidth: number;
    castLayouts: ReadonlyMap<string, TimelineSkillBlockLayout>;
    selectedConnectionId?: string | null;
    toolEnabled: boolean;
    skillHover: { readonly castId: string | null };
    /** 隐藏某干员效果时，其连接线也不参与投影。 */
    visibleTrackIndices?: readonly number[];
    rulerHeight: number;
    trackLayouts: readonly TimelineTrackEffectLayout[];
    actionHeight?: number;
    preview?: ConnectionPreview | null;
    prepExpanded: boolean;
  }>(),
  {
    actionHeight: 50,
    preview: null,
    visibleTrackIndices: () => TRACK_INDICES,
  },
);

const emit = defineEmits<{
  select: [connectionId: string];
  contextmenu: [event: MouseEvent, connectionId: string];
  retarget: [event: PointerEvent, connectionId: string];
}>();
const { scenarioReadOnly } = useTimelineEditorAccess();
const { t } = useI18n({ useScope: 'global' });
const { appearance } = useAppearance();
const shortcutLabel = useTimelineShortcutLabel();
const deleteShortcut = computed(() => shortcutLabel('delete'));
const hoveredSkillCastId = computed(() => props.skillHover.castId);

const trackTops = computed(() => {
  let top = props.rulerHeight;
  return props.trackLayouts.map(layout => {
    const actionTop = top + layout.actionTop;
    top += layout.height;
    return actionTop;
  });
});

function resolveEndpoint(
  endpoint: ConnectionEndpoint,
  fallbackPort: TimelineConnectionPort,
): ResolvedEndpoint | null {
  const layout = props.castLayouts.get(endpoint.skillCastId);
  if (layout === undefined || !props.visibleTrackIndices.includes(layout.trackIndex)) return null;
  const top = trackTops.value[layout.trackIndex];
  if (top === undefined) return null;
  const port = connectionPort(endpoint.port, fallbackPort);
  const { x, y } = connectionDirections[port];
  return {
    point: {
      x: props.trackHeaderWidth + layout.left + layout.width * ((x + 1) / 2),
      y: top + props.actionHeight * ((y + 1) / 2),
    },
    port,
    color: appearance.value === 'light' ? adaptColorForLightSurface(layout.color) : layout.color,
  };
}

function pathData(
  start: Point,
  startPort: TimelineConnectionPort,
  end: Point,
  endPort: TimelineConnectionPort,
) {
  const distance = Math.hypot(end.x - start.x, end.y - start.y);
  const tension = Math.min(150, Math.max(40, distance * 0.4));
  const startDirection = connectionDirections[startPort];
  const endDirection = connectionDirections[endPort];
  const c1 = {
    x: start.x + startDirection.x * tension,
    y: start.y + startDirection.y * tension,
  };
  const c2 = {
    x: end.x + endDirection.x * tension,
    y: end.y + endDirection.y * tension,
  };
  return `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`;
}

const projectedConnections = computed(() =>
  props.scenario.connections.flatMap((connection: ConnectionDocument) => {
    const start = resolveEndpoint(connection.from, 'right');
    const end = resolveEndpoint(connection.to, 'left');
    if (start === null || end === null) return [];
    return [
      {
        ...connection,
        path: pathData(start.point, start.port, end.point, end.port),
        start,
        end,
      },
    ];
  }),
);

const previewPath = computed(() => {
  if (props.preview === null) return null;
  const start = resolveEndpoint(
    { kind: 'skillCast', skillCastId: props.preview.skillCastId, port: props.preview.port },
    'right',
  );
  return start === null ? null : pathData(start.point, start.port, props.preview.pointer, 'left');
});
</script>

<template>
  <svg
    class="timeline-connections"
    :class="{ 'ports-visible': preview || (toolEnabled && hoveredSkillCastId !== null) }"
    aria-hidden="true"
    :style="{ clipPath: prepExpanded ? undefined : `inset(0 0 0 ${trackHeaderWidth + 18}px)` }"
  >
    <g
      v-for="connection in projectedConnections"
      :key="connection.id"
      class="connector-group"
      :class="{
        'is-dimmed':
          hoveredSkillCastId &&
          hoveredSkillCastId !== connection.from.skillCastId &&
          hoveredSkillCastId !== connection.to.skillCastId &&
          selectedConnectionId !== connection.id &&
          !preview,
      }"
      @click.stop="emit('select', connection.id)"
      @contextmenu.prevent.stop="!scenarioReadOnly && emit('contextmenu', $event, connection.id)"
    >
      <defs>
        <linearGradient
          :id="`connection-gradient-${connection.id}`"
          gradientUnits="userSpaceOnUse"
          :x1="connection.start.point.x"
          :y1="connection.start.point.y"
          :x2="connection.end.point.x"
          :y2="connection.end.point.y"
        >
          <stop offset="0%" :stop-color="connection.start.color" stop-opacity="0.8" />
          <stop offset="100%" :stop-color="connection.end.color" />
        </linearGradient>
      </defs>
      <path class="connection-hit-area" :d="connection.path" :stroke="connection.end.color">
        <title v-if="!scenarioReadOnly && deleteShortcut">
          {{ t('connection.deleteHint', { key: deleteShortcut }) }}
        </title>
      </path>
      <TimelineConnectorStroke
        :path="connection.path"
        :stroke="
          selectedConnectionId === connection.id
            ? 'var(--ea-fg)'
            : `url(#connection-gradient-${connection.id})`
        "
        :emphasis="
          selectedConnectionId === connection.id
            ? 'selected'
            : hoveredSkillCastId === connection.from.skillCastId ||
                hoveredSkillCastId === connection.to.skillCastId
              ? 'highlighted'
              : 'normal'
        "
        :start-color="connection.start.color"
        :end-color="connection.end.color"
        particle
      />
      <circle
        v-if="!scenarioReadOnly && selectedConnectionId === connection.id && !preview"
        class="target-handle"
        :cx="connection.end.point.x"
        :cy="connection.end.point.y"
        r="5"
        @pointerdown.stop.prevent="emit('retarget', $event, connection.id)"
      />
    </g>
    <TimelineConnectorStroke
      v-if="previewPath"
      :path="previewPath"
      stroke="var(--ea-gold)"
      :shadow="false"
      preview
    />
  </svg>
</template>

<style scoped>
.timeline-connections {
  position: absolute;
  inset: 0;
  z-index: 5;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}

.connector-group {
  cursor: pointer;
  transition:
    opacity 0.2s,
    filter 0.2s;
}

.connector-group.is-dimmed {
  opacity: 0.1;
  filter: grayscale(0.8);
}

/* 端口可见时，透明的连线点击区不能挡住同端口的下一次拖动。 */
.ports-visible .connection-hit-area {
  pointer-events: none;
}

.connection-hit-area {
  fill: none;
  stroke-linecap: round;
  stroke-width: 12;
  stroke-opacity: 0;
  pointer-events: stroke;
  transition: stroke-opacity 0.2s;
}

@media (hover: hover) and (pointer: fine) {
  .connector-group:hover .connection-hit-area {
    stroke-opacity: 0.4;
  }
}

.target-handle {
  fill: #fff;
  stroke: #333;
  stroke-width: 1;
  cursor: grab;
  pointer-events: auto;
}

@media (hover: hover) and (pointer: fine) {
  .target-handle:hover {
    r: 7;
    fill: var(--ea-gold);
  }
}
</style>
