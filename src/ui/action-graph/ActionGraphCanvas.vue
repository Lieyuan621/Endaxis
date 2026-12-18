<script setup lang="ts">
import type { GraphInteractionSnapshot } from './graphInteractionSnapshot';
/** 独立动作图画布。节点位置和视口只用于显示，所有程序修改都交给父级校验与提交。 */
import {
  shallowRef,
  toRaw,
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from 'vue';
import * as dagre from '@dagrejs/dagre';
import { EaButton, EaChevronIcon, EaInput } from '@/design-system';
import type { ActionGraphDefinition } from '../../../packages/game-data-contract/src/actionGraph';
import type { GraphEntryGroup } from '../../application/editor/actionGraphEditing';
import {
  actionNodeTitle,
  dataNodeTitle,
  dataNodeSourceLabel,
  compactDataSymbol,
} from './nodePresentation';
import {
  listDataActionPorts,
  listGraphPorts,
  type GraphPort,
} from '../../application/editor/actionGraphPorts';
import type { GraphPresentation } from '../../core/project/graphPresentation';
import { type DataInput, effectfulDataNodes } from '../../core/action-graph/actionGraphDataNodes';
import { actionTypedInputs, dataTypedInputs } from './typedGraphInputs';
import TypedDataInput from './TypedDataInput.vue';
import { fieldName } from './editorNodeText';
import GraphNodeHeader from './GraphNodeHeader.vue';
import { createGraphCanvasView, type GraphCanvasView } from './graphCanvasView';
import { useI18n } from 'vue-i18n';
const { t } = useI18n();

const props = defineProps<{
  graph: ActionGraphDefinition;
  graphScope?: string;
  view?: GraphCanvasView;
  readonly?: boolean;
  creationItems: readonly { key: string; label: string; group: string }[];
  selectedDataId?: string | null;
  presentation?: GraphPresentation;
  selectedId: string | null;
  executionNodeId?: string | null;
  entryGroups: readonly GraphEntryGroup[];
  selectedEntryId: string | null;
  beforeInteraction: () => boolean;
}>();
const emit = defineEmits<{
  createNode: [key: string, point: { x: number; y: number }];
  dropVariable: [
    identity: string,
    write: boolean,
    point: { x: number; y: number },
    target?: {
      owner: 'action' | 'data';
      id: string;
      path: readonly string[];
      graph?: GraphInteractionSnapshot;
    },
  ];
  selectData: [id: string];
  removeData: [id: string];
  connectData: [
    owner: 'action' | 'data',
    id: string,
    path: readonly string[],
    source: string | null,
    graph: GraphInteractionSnapshot,
  ];
  constantData: [
    owner: 'action' | 'data',
    id: string,
    path: readonly string[],
    value: number | boolean | string,
    graph: GraphInteractionSnapshot,
  ];
  changePresentation: [value: GraphPresentation, userEdit: boolean];
  select: [id: string];
  connect: [
    nodeId: string,
    path: readonly string[],
    targetId: string | null,
    graph: GraphInteractionSnapshot,
    owner?: 'action' | 'data',
  ];
  selectEntry: [id: string];
  connectEntry: [
    entryIds: readonly string[],
    targetId: string | null,
    graph: GraphInteractionSnapshot,
  ];
  editTimeline: [];
  clearSelection: [];
  removeNode: [id: string];
  disconnectInput: [id: string, graph: GraphInteractionSnapshot];
  openNode: [id: string];
  selectConnection: [nodeId: string | null, entryId: string | null, targetId: string];
}>();

const NODE_WIDTH = 320;
// 非 DOM 渲染器使用下方的估算宽度；文字测量不是构造技能图的前提。
const variableTextMeasure =
  typeof document !== 'undefined' && typeof document.createElement === 'function'
    ? document.createElement('canvas').getContext('2d')
    : null;
function blackboardNodeWidth(key: string): number {
  if (variableTextMeasure) variableTextMeasure.font = '12px monospace';
  const textWidth = variableTextMeasure?.measureText(key).width ?? key.length * 8;
  return Math.max(100, Math.min(420, Math.ceil(textWidth) + 40));
}
const ENTRY_WIDTH = 390;
const HEADER_HEIGHT = 58;
const VARIABLE_HEIGHT = 36;
const PORT_HEIGHT = 28;
const ENTRY_ROW_HEIGHT = 48;
const MIN_ZOOM = 0.12;
const MAX_ZOOM = 2;
const viewport = ref<HTMLDivElement>();
const viewportSize = reactive({ width: 0, height: 0 });
const view = reactive(props.view ?? createGraphCanvasView());
const camera = view.camera;
const positions = reactive(new Map<string, { x: number; y: number }>());
// 名字空间和转义隔开重名节点，也避开 Dagre 的内部控制字符及对象原型键。
function layoutId(owner: 'action' | 'entry' | 'data', id: string) {
  return JSON.stringify([owner, id]);
}
const layoutError = ref('');
type NodeKind = 'action' | 'data';
type PinAddress =
  | { kind: 'action'; owner: NodeKind; nodeId: string; path: readonly string[] }
  | { kind: 'entry'; groupId: string; entryIds: readonly string[] }
  | { kind: 'input'; nodeId: string }
  | {
      kind: 'data-input';
      owner: NodeKind;
      nodeId: string;
      path: readonly string[];
      type: DataInput['type'];
    }
  | { kind: 'data-output'; nodeId: string; type: DataInput['type'] };

type PendingConnection = PinAddress & {
  graph: GraphInteractionSnapshot;
  label: string;
  key: string;
  layoutId: string;
  x: number;
  y: number;
};
type OutputPin = Extract<PendingConnection, { kind: 'action' | 'entry' }>;
type DataPin = Extract<PendingConnection, { kind: 'data-input' | 'data-output' }>;
const pendingConnection = shallowRef<PendingConnection | null>(null);
const hoveredPin = ref<string | null>(null);
const hoveredWire = ref<string | null>(null);
const selectedWire = shallowRef<{ id: string; sourcePin: OutputPin } | null>(null);
const contextMenu = ref<{
  x: number;
  y: number;
  items: { label: string; group?: string; run: () => void }[];
  searchable?: boolean;
} | null>(null);
const menuQuery = ref('');
const menuGroup = ref('');
const menuGroups = computed(() => [
  ...new Set(contextMenu.value?.items.flatMap(item => (item.group ? [item.group] : [])) ?? []),
]);
const menuItems = computed(
  () =>
    contextMenu.value?.items.filter(
      item =>
        !contextMenu.value?.searchable ||
        (menuQuery.value.trim()
          ? `${item.group ?? ''} ${item.label}`
              .toLowerCase()
              .includes(menuQuery.value.trim().toLowerCase())
          : !item.group || item.group === menuGroup.value),
    ) ?? [],
);
type GestureTarget =
  | { kind: 'pan'; x: number; y: number }
  | { kind: 'node'; layoutId: string; x: number; y: number }
  | { kind: 'pin'; previous: PendingConnection | null };

let gesture:
  | {
      target: GestureTarget;
      capture: HTMLElement;
      pointerId: number;
      startX: number;
      startY: number;
      moved: boolean;
    }
  | undefined;
let suppressContextMenu = false;
const pointer = reactive({ x: 0, y: 0 });
let resizeObserver: ResizeObserver | undefined;

const graphSnapshot = computed(() => ({ value: toRaw(props.graph), scope: props.graphScope }));
function pinKey(pin: PinAddress) {
  switch (pin.kind) {
    case 'data-input':
    case 'action':
      return JSON.stringify([pin.kind, pin.owner, pin.nodeId, pin.path]);
    case 'entry':
      return JSON.stringify([pin.kind, pin.groupId, pin.entryIds]);
    default:
      return JSON.stringify([pin.kind, pin.nodeId]);
  }
}

/** 绘制、拖线和点击共用端口地址。端口只记录节点内偏移，拖动不会重新解析图。 */
function pin<const T extends PinAddress>(
  address: T,
  layoutId: string,
  x: number,
  y: number,
  label: string,
) {
  return { ...address, graph: graphSnapshot.value, key: pinKey(address), layoutId, x, y, label };
}

function inputPins(
  owner: NodeKind,
  nodeId: string,
  layoutId: string,
  inputs: readonly DataInput[],
  top: number,
) {
  const action = owner === 'action' ? props.graph.nodes[nodeId]?.action : undefined;
  return inputs.map((input, i) => {
    const { path, type } = input;
    const label =
      action?.kind === 'modifyActionValue' && path.join('.') === 'parameters.value'
        ? action.parameters.key
        : fieldName(path);
    return {
      ...input,
      pin: pin(
        { kind: 'data-input', owner, nodeId, path, type },
        layoutId,
        0,
        top + (i + 0.5) * PORT_HEIGHT,
        label,
      ),
    };
  });
}

function outputPins(
  owner: NodeKind,
  nodeId: string,
  layoutId: string,
  ports: readonly GraphPort[],
  width: number,
  top: number,
) {
  return ports.map(({ path, target }, index) => {
    let label = '执行';
    if (owner === 'action') {
      if (path[0] === 'next') label = t('actionGraphEditor.next');
      else {
        const fieldPath = path.slice(1, -1);
        const part = fieldPath.find(part => /^\d+$/.test(part));
        label = `${fieldName(fieldPath)}${part === undefined ? '' : ` ${Number(part) + 1}`}`;
      }
    }
    return {
      target,
      pin: pin(
        { kind: 'action', owner, nodeId, path },
        layoutId,
        width,
        top + (index + 0.5) * PORT_HEIGHT,
        label,
      ),
    };
  });
}
// 动作内容与位置分开计算，拖动节点不会重新扫描整张图的参数或控制出口。
const nodeMetadata = computed(() =>
  Object.entries(props.graph.nodes).map(([id, node]) => {
    const layout = layoutId('action', id);
    const ports = outputPins('action', id, layout, listGraphPorts(node), NODE_WIDTH, HEADER_HEIGHT);
    const inputs = inputPins(
      'action',
      id,
      layout,
      actionTypedInputs(node.action),
      HEADER_HEIGHT + PORT_HEIGHT,
    );
    return {
      id,
      layoutId: layout,
      width: NODE_WIDTH,
      kind: node.action.kind,
      title: actionNodeTitle(node.action.kind),
      inputs,
      ports,
      mainPin: pin(
        { kind: 'input', nodeId: id },
        layout,
        0,
        HEADER_HEIGHT + PORT_HEIGHT / 2,
        '执行入口',
      ),
      height: HEADER_HEIGHT + Math.max(ports.length, inputs.length + 1) * PORT_HEIGHT + 12,
      isBranch: ports.length > 1,
      isCall: node.action.kind === 'callMacro' || node.action.kind === 'callResource',
    };
  }),
);
const nodeMetadataById = computed(() => new Map(nodeMetadata.value.map(node => [node.id, node])));
const effects = computed(() => effectfulDataNodes(props.graph));
const dataMetadata = computed(() =>
  Object.entries(props.graph.dataNodes ?? {}).map(([id, node]) => {
    const layout = layoutId('data', id);
    const expression = node.expression;
    const key =
      node.type === 'string' && typeof expression === 'object' && 'blackboardKey' in expression
        ? expression.blackboardKey
        : node.type === 'number' && node.expression.kind === 'blackboard'
          ? node.expression.key
          : undefined;
    const parameter =
      node.type === 'number' && node.expression.kind === 'parameter'
        ? node.expression.parameter
        : undefined;
    const variable = key !== undefined || parameter !== undefined;
    const width = key === undefined ? NODE_WIDTH : blackboardNodeWidth(key);
    const outputTop = HEADER_HEIGHT + PORT_HEIGHT;
    const ports = outputPins('data', id, layout, listDataActionPorts(node), width, outputTop);
    const title = dataNodeTitle(node);
    const symbol = compactDataSymbol(node);
    const inputTop = symbol ? 8 : HEADER_HEIGHT;
    const inputs = inputPins('data', id, layout, dataTypedInputs(node), inputTop);
    const height = variable
      ? VARIABLE_HEIGHT
      : inputTop + Math.max(1 + ports.length, inputs.length) * PORT_HEIGHT + 12;
    return {
      id,
      layoutId: layout,
      width,
      height,
      symbol,
      variableName: key ?? parameter ?? '',
      variable,
      parameter: parameter !== undefined,
      inputs,
      ports,
      outputTop,
      mainPin: pin(
        { kind: 'data-output', nodeId: id, type: node.type },
        layout,
        width,
        variable || symbol ? height / 2 : HEADER_HEIGHT + PORT_HEIGHT / 2,
        '结果',
      ),
      type: node.type,
      title,
      effects: effects.value.has(id),
    };
  }),
);
const dataMetadataById = computed(() => new Map(dataMetadata.value.map(node => [node.id, node])));
const connectedNodes = computed(() => [...nodeMetadata.value, ...dataMetadata.value]);
const dataConnections = computed(() =>
  connectedNodes.value.flatMap(node =>
    node.inputs.flatMap(({ source, pin: input }) => {
      if (source === null) return [];
      const output = dataMetadataById.value.get(source)?.mainPin;
      if (!output) return [];
      return [{ id: input.key, from: output.layoutId, to: input.layoutId, input, output, source }];
    }),
  ),
);
function pinPoint(pin: PendingConnection) {
  const position = positions.get(pin.layoutId);
  return { x: (position?.x ?? 0) + pin.x, y: (position?.y ?? 0) + pin.y };
}
function pathBetween(from: { x: number; y: number }, to: { x: number; y: number }) {
  return curve(from.x, from.y, to.x, to.y);
}
const dataCurves = computed(() =>
  dataConnections.value.map(edge => ({
    ...edge,
    path: pathBetween(pinPoint(edge.output), pinPoint(edge.input)),
  })),
);

const entryMetadata = computed(() =>
  props.entryGroups.map(group => {
    const layout = layoutId('entry', group.id);
    const isTimeline = group.id === 'timeline';
    // 每个正式调度完整显示为一行和一个输出，保持原配置顺序与独立调用身份。
    const rows = group.entries.map((entry, index) => {
      const targetTitle =
        entry.targetId === null
          ? '尚未连接动作'
          : (nodeMetadataById.value.get(entry.targetId)?.title ?? entry.targetId);
      return {
        id: entry.id,
        index,
        targetId: entry.targetId,
        targetTitle,
        pin: pin(
          { kind: 'entry', groupId: group.id, entryIds: [entry.id] },
          layout,
          ENTRY_WIDTH,
          HEADER_HEIGHT + (index + 0.5) * ENTRY_ROW_HEIGHT,
          '调度出口',
        ),
        timeLabel:
          entry.startFrame === undefined
            ? entry.label
            : entry.endFrame === undefined
              ? `${entry.startFrame}f`
              : `${entry.startFrame}–${entry.endFrame}f`,
        tooltip:
          entry.startFrame === undefined
            ? `${entry.label} · ${targetTitle}`
            : `第 ${entry.startFrame} 帧启动，${entry.endFrame === undefined ? '未单独设置结束帧' : `第 ${entry.endFrame} 帧结束`}（相对此入口的触发时刻） · ${targetTitle}`,
        height: ENTRY_ROW_HEIGHT,
        top: HEADER_HEIGHT + index * ENTRY_ROW_HEIGHT,
      };
    });
    return {
      id: group.id,
      label: group.label,
      count: group.entries.length,
      isTimeline,
      layoutId: layout,
      width: ENTRY_WIDTH,
      height: HEADER_HEIGHT + rows.length * ENTRY_ROW_HEIGHT + 12,
      rows,
    };
  }),
);
function positioned<T extends { layoutId: string }>(nodes: readonly T[]) {
  return nodes.map(node => ({ ...node, ...(positions.get(node.layoutId) ?? { x: 0, y: 0 }) }));
}
const nodeModels = computed(() => positioned(nodeMetadata.value));
const dataModels = computed(() => positioned(dataMetadata.value));
const entryModels = computed(() => positioned(entryMetadata.value));
const pins = computed(() => {
  const result = new Map<string, PendingConnection>();
  for (const node of connectedNodes.value) {
    result.set(node.mainPin.key, node.mainPin);
    for (const { pin } of node.inputs) result.set(pin.key, pin);
    for (const { pin } of node.ports) result.set(pin.key, pin);
  }
  for (const group of entryMetadata.value)
    for (const { pin } of group.rows) result.set(pin.key, pin);
  return result;
});
const selectedEntryTarget = computed(() => {
  if (props.selectedEntryId === null) return null;
  for (const group of entryMetadata.value) {
    const row = group.rows.find(row => row.id === props.selectedEntryId);
    if (row !== undefined) return row.targetId;
  }
  return null;
});
const layoutMetadata = computed(() => [
  ...nodeMetadata.value,
  ...entryMetadata.value,
  ...dataMetadata.value,
]);
const layoutModels = computed(() => [
  ...nodeModels.value,
  ...entryModels.value,
  ...dataModels.value,
]);
const visibleWorldBounds = computed(() => {
  const margin = 180 / camera.zoom;
  return {
    left: -camera.x / camera.zoom - margin,
    top: -camera.y / camera.zoom - margin,
    right: (viewportSize.width - camera.x) / camera.zoom + margin,
    bottom: (viewportSize.height - camera.y) / camera.zoom + margin,
  };
});
function intersectsViewport(node: {
  x: number;
  y: number;
  width: number;
  height: number;
}): boolean {
  const view = visibleWorldBounds.value;
  // 使用完整矩形；标题在视口上方时，超高时间线的下半部仍然可能覆盖整个视口。
  return (
    node.x + node.width >= view.left &&
    node.x <= view.right &&
    node.y + node.height >= view.top &&
    node.y <= view.bottom
  );
}
const visibleNodes = computed(() => nodeModels.value.filter(intersectsViewport));
const visibleDataNodes = computed(() => dataModels.value.filter(intersectsViewport));
const visibleEntries = computed(() => entryModels.value.filter(intersectsViewport));
const bounds = computed(() => {
  if (layoutModels.value.length === 0) return { x: 0, y: 0, width: NODE_WIDTH, height: 140 };
  const left = Math.min(...layoutModels.value.map(node => node.x));
  const top = Math.min(...layoutModels.value.map(node => node.y));
  return {
    x: left,
    y: top,
    width: Math.max(...layoutModels.value.map(node => node.x + node.width)) - left,
    height: Math.max(...layoutModels.value.map(node => node.y + node.height)) - top,
  };
});

function curve(fromX: number, fromY: number, toX: number, toY: number): string {
  const bend = Math.max(70, Math.abs(toX - fromX) * 0.46);
  return `M ${fromX} ${fromY} C ${fromX + bend} ${fromY}, ${toX - bend} ${toY}, ${toX} ${toY}`;
}
function outputEdge(sourcePin: OutputPin, target: string | null) {
  if (target === null) return [];
  const input = nodeMetadataById.value.get(target)?.mainPin;
  if (!input) return [];
  return [
    {
      id: sourcePin.key,
      from: sourcePin.layoutId,
      to: input.layoutId,
      fromAction:
        sourcePin.kind === 'action' && sourcePin.owner === 'action' ? sourcePin.nodeId : null,
      toAction: target,
      entryIds: sourcePin.kind === 'entry' ? sourcePin.entryIds : [],
      sourcePin,
      input,
    },
  ];
}
const edgeTopology = computed(() => [
  ...connectedNodes.value.flatMap(node =>
    node.ports.flatMap(port => outputEdge(port.pin, port.target)),
  ),
  ...entryMetadata.value.flatMap(group =>
    group.rows.flatMap(row => outputEdge(row.pin, row.targetId)),
  ),
]);
const edges = computed(() =>
  edgeTopology.value.map(edge => {
    const selected =
      selectedWire.value !== null
        ? edge.id === selectedWire.value.id
        : props.selectedEntryId !== null
          ? edge.entryIds.includes(props.selectedEntryId)
          : props.selectedId !== null &&
            (edge.fromAction === props.selectedId || edge.toAction === props.selectedId);
    return {
      ...edge,
      selected,
      hovered:
        hoveredWire.value === edge.id ||
        hoveredPin.value === edge.sourcePin.key ||
        hoveredPin.value === edge.input.key,
      faded:
        (selectedWire.value !== null ||
          props.selectedEntryId !== null ||
          props.selectedId !== null) &&
        !selected,
      path: pathBetween(pinPoint(edge.sourcePin), pinPoint(edge.input)),
    };
  }),
);
const pendingCurve = computed(() => {
  const pending = pendingConnection.value;
  const current = pending && pins.value.get(pending.key);
  if (!current) return null;
  const mouse = {
    x: (pointer.x - camera.x) / camera.zoom,
    y: (pointer.y - camera.y) / camera.zoom,
  };
  const point = pinPoint(current);
  return current.kind === 'data-input' || current.kind === 'input'
    ? pathBetween(mouse, point)
    : pathBetween(point, mouse);
});
const worldStyle = computed(() => ({
  transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
  width: `${Math.max(1, bounds.value.x + bounds.value.width)}px`,
  height: `${Math.max(1, bounds.value.y + bounds.value.height)}px`,
}));
const gridStyle = computed(() => ({
  backgroundSize: `${32 * camera.zoom}px ${32 * camera.zoom}px`,
  backgroundPosition: `${camera.x}px ${camera.y}px`,
}));

function fitToBounds(): void {
  if (!viewportSize.width || !viewportSize.height) return;
  const area = bounds.value;
  camera.zoom = Math.max(
    MIN_ZOOM,
    Math.min(1, (viewportSize.width - 100) / area.width, (viewportSize.height - 150) / area.height),
  );
  camera.x = (viewportSize.width - area.width * camera.zoom) / 2 - area.x * camera.zoom;
  camera.y = (viewportSize.height - area.height * camera.zoom) / 2 - area.y * camera.zoom;
}

function fit(): void {
  view.positioned = true;
  fitToBounds();
}

function focusRect(x: number, y: number, width: number, height: number) {
  view.positioned = true;
  camera.zoom = Math.max(0.75, camera.zoom);
  camera.x = viewportSize.width / 2 - (x + width / 2) * camera.zoom;
  camera.y = viewportSize.height / 2 - (y + height / 2) * camera.zoom;
}
function focusNode(id: string, data = false) {
  const node = (data ? dataMetadataById : nodeMetadataById).value.get(id);
  if (!node) return;
  const point = positions.get(node.layoutId);
  if (point) focusRect(point.x, point.y, node.width, node.height);
}
function focusData(id: string) {
  focusNode(id, true);
}
function focusEntry(id: string): void {
  for (const group of entryModels.value) {
    const row = group.rows.find(row => row.id === id);
    if (row) return focusRect(group.x, group.y + row.top, group.width, row.height);
  }
}

function revealEntryIfOutside(id: string): void {
  if (!viewportSize.width || !viewportSize.height) return;
  for (const group of entryModels.value) {
    const row = group.rows.find(row => row.id === id);
    if (row === undefined) continue;
    const left = camera.x + group.x * camera.zoom;
    const right = left + group.width * camera.zoom;
    const top = camera.y + (group.y + row.top) * camera.zoom;
    const bottom = top + row.height * camera.zoom;
    if (bottom < 50 || top > viewportSize.height - 12 || right < 0 || left > viewportSize.width)
      focusEntry(id);
    return;
  }
}

watch(
  () => props.selectedEntryId,
  id => {
    if (id !== null) revealEntryIfOutside(id);
  },
  { flush: 'post' },
);

function focusTimeline(): void {
  const timeline = entryModels.value.find(group => group.isTimeline);
  if (timeline === undefined) return;
  if (focusEntryGroup(timeline)) view.positioned = true;
}

function openTimelineEditor(): void {
  pendingConnection.value = null;
  emit('editTimeline');
}

function cancelConnection(): void {
  cancelGesture();
  selectedWire.value = null;
}

watch([() => props.selectedId, () => props.selectedEntryId], ([nodeId, entryId]) => {
  if (nodeId !== null || entryId !== null) selectedWire.value = null;
});

function focusFirstEntryGroup(): void {
  const first = entryModels.value[0];
  if (first === undefined) {
    fitToBounds();
    return;
  }
  focusEntryGroup(first);
}

function focusEntryGroup(group: { x: number; y: number; width: number; height: number }): boolean {
  if (viewport.value) {
    viewportSize.width = viewport.value.clientWidth;
    viewportSize.height = viewport.value.clientHeight;
  }
  // 弹窗尚未展开时不拿零宽高计算缩放；可用尺寸到达后由 ResizeObserver 再定位。
  if (viewportSize.width < 200 || viewportSize.height < 200) return false;
  const top = 60;
  camera.zoom = 0.75;
  camera.x = 36 - group.x * camera.zoom;
  camera.y = top - group.y * camera.zoom;
  return true;
}

function arrange(): void {
  layoutError.value = '';
  // 布局只需要节点之间的依赖。不同引脚之间的连线仍由画布逐条绘制，
  // 不让同一对节点的重复调度在 Dagre 中生成重叠的平行边辅助节点。
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: 'LR', ranksep: 110, nodesep: 48, marginx: 40, marginy: 40 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const node of layoutMetadata.value)
    graph.setNode(node.layoutId, { width: node.width, height: node.height });
  for (const edge of edgeTopology.value) graph.setEdge(edge.from, edge.to);
  for (const edge of dataConnections.value) graph.setEdge(edge.from, edge.to);
  // 入口节点可能有数千像素高，不能与无执行输入的数据源共享一列。
  // 这只是 Dagre 的列约束，不绘制成线，也不进入技能图的执行关系。
  for (const entry of entryMetadata.value)
    for (const node of dataMetadata.value)
      graph.setEdge(entry.layoutId, node.layoutId, { weight: 1, minlen: 1 });
  try {
    dagre.layout(graph);
    // Dagre 3.1.1 的平局排序倾向会反转按引脚顺序加入的简单分支。
    // 仅镜像布局坐标以补偿这一倾向，不干预排序，也不翻转节点内部引脚。
    // 这不是坐标系转换，复杂共享图仍允许局部交叉。
    const graphHeight = graph.graph().height!;
    for (const node of layoutMetadata.value) {
      const placed = graph.node(node.layoutId);
      positions.set(node.layoutId, {
        x: placed.x - node.width / 2,
        y: graphHeight - placed.y - node.height / 2,
      });
    }
  } catch (cause) {
    console.error('Action graph layout failed', cause);
    // 布局失败只影响显示，不改动程序，也不让整个编辑器无法打开。
    layoutError.value = '自动布局未完成，可拖动节点调整位置';
    let rowTop = 40;
    let rowHeight = 0;
    layoutMetadata.value.forEach((node, index) => {
      if (index > 0 && index % 4 === 0) {
        rowTop += rowHeight + 50;
        rowHeight = 0;
      }
      positions.set(node.layoutId, { x: 40 + (index % 4) * (ENTRY_WIDTH + 90), y: rowTop });
      rowHeight = Math.max(rowHeight, node.height);
    });
  }
}

function autoLayout(): void {
  if (props.readonly) return;
  if (!props.beforeInteraction()) return;
  arrange();
  publishPositions(true);
  fit();
}

type LayoutNode = { id: string; layoutId: string };
function publishPositions(userEdit: boolean): void {
  const save = (nodes: readonly LayoutNode[]) =>
    Object.fromEntries(nodes.map(node => [node.id, { ...positions.get(node.layoutId)! }]));
  emit(
    'changePresentation',
    {
      nodePositions: save(nodeMetadata.value),
      dataPositions: save(dataMetadata.value),
      entryPositions: save(entryMetadata.value),
    },
    userEdit,
  );
}
watch(
  [() => props.graph, () => props.entryGroups, () => props.presentation],
  () => {
    positions.clear();
    const restore = (nodes: readonly LayoutNode[], points: GraphPresentation['dataPositions']) => {
      if (!points) return;
      for (const { layoutId, id } of nodes)
        if (Object.hasOwn(points, id)) positions.set(layoutId, { ...points[id]! });
    };
    restore(nodeMetadata.value, props.presentation?.nodePositions);
    restore(entryMetadata.value, props.presentation?.entryPositions);
    restore(dataMetadata.value, props.presentation?.dataPositions);
    const currentIds = layoutMetadata.value.map(item => item.layoutId);
    if (positions.size === 0) {
      arrange();
    } else if (positions.size < currentIds.length) {
      const saved = new Map(positions);
      // 新节点同样由完整 DAG 计算位置。以最近的已有消费者为参照平移新增
      // 分支，只采用新节点的坐标，避免重新打开时覆盖用户已调整的布局。
      arrange();
      const arranged = new Map(positions);
      const outgoing = new Map<string, string[]>();
      for (const edge of [...edgeTopology.value, ...dataConnections.value]) {
        const targets = outgoing.get(edge.from) ?? [];
        targets.push(edge.to);
        outgoing.set(edge.from, targets);
      }
      for (const id of currentIds) {
        if (saved.has(id)) continue;
        const queue = [...(outgoing.get(id) ?? [])];
        const seen = new Set([id]);
        let anchor: string | undefined;
        for (let i = 0; i < queue.length; i++) {
          const target = queue[i]!;
          if (seen.has(target)) continue;
          seen.add(target);
          if (saved.has(target)) {
            anchor = target;
            break;
          }
          queue.push(...(outgoing.get(target) ?? []));
        }
        if (anchor) {
          const point = arranged.get(id)!;
          const before = saved.get(anchor)!;
          const after = arranged.get(anchor)!;
          positions.set(id, { x: point.x + before.x - after.x, y: point.y + before.y - after.y });
        }
      }
      for (const [id, point] of saved) positions.set(id, point);
    }
    publishPositions(false);
    const pending = pendingConnection.value;
    if (pending && !pins.value.has(pending.key)) pendingConnection.value = null;
  },
  { immediate: true },
);

function updatePointer(event: PointerEvent): void {
  const rect = viewport.value?.getBoundingClientRect();
  if (rect === undefined) return;
  pointer.x = event.clientX - rect.left;
  pointer.y = event.clientY - rect.top;
}

function captureGesture(event: PointerEvent, target: GestureTarget) {
  // 拖节点让标题保留双击，接线由画布捕获以便跨节点移动。
  const capture = target.kind === 'pin' ? viewport.value : (event.currentTarget as HTMLElement);
  if (!capture) return;
  const { pointerId, clientX: startX, clientY: startY } = event;
  gesture = { pointerId, startX, startY, target, capture, moved: false };
  capture.setPointerCapture(pointerId);
}

function startDrag(event: PointerEvent, id?: string, actionId?: string): void {
  if (gesture || event.button < 0 || event.button > 2) return;
  const layoutId = event.button === 0 ? id : undefined;
  if (event.button === 0) {
    if ((props.readonly && layoutId !== undefined) || !props.beforeInteraction()) return;
    selectedWire.value = null;
    if (layoutId === undefined) {
      cancelConnection();
      emit('clearSelection');
    }
  }
  contextMenu.value = null;
  view.positioned = true;
  event.preventDefault();
  viewport.value?.focus({ preventScroll: true });
  if (layoutId === undefined) {
    updatePointer(event);
    captureGesture(event, { kind: 'pan', x: camera.x, y: camera.y });
  } else {
    if (actionId !== undefined) emit('select', actionId);
    const position = positions.get(layoutId);
    if (position) captureGesture(event, { kind: 'node', layoutId, ...position });
  }
}

function pointerMove(event: PointerEvent): void {
  updatePointer(event);
  if (gesture?.pointerId !== event.pointerId) return;
  const { target, startX, startY } = gesture;
  const dx = event.clientX - startX,
    dy = event.clientY - startY;
  if (!gesture.moved && Math.hypot(dx, dy) > 3) gesture.moved = true;
  if (target.kind === 'pin') {
    hoveredPin.value = pinAtPoint(event)?.key ?? null;
  } else if (gesture.moved) {
    if (target.kind === 'pan') {
      camera.x = target.x + dx;
      camera.y = target.y + dy;
    } else {
      positions.set(target.layoutId, {
        x: target.x + dx / camera.zoom,
        y: target.y + dy / camera.zoom,
      });
    }
  }
}

function releaseGesture(): void {
  if (!gesture) return;
  const { capture, pointerId } = gesture;
  // 先清空手势，释放引起的 lostpointercapture 不应撤销已提交的操作。
  gesture = undefined;
  if (capture.hasPointerCapture(pointerId)) capture.releasePointerCapture(pointerId);
}

function pointerUp(event: PointerEvent): void {
  if (gesture?.pointerId !== event.pointerId) return;
  const { target, moved } = gesture;
  releaseGesture();
  if (target.kind === 'pin') {
    const origin = pendingConnection.value;
    if (moved) {
      const dest = pinAtPoint(event)?.pin;
      if (origin && dest) connectPins(origin, dest);
      pendingConnection.value = null;
    } else if (target.previous && origin) {
      if (target.previous.key === origin.key) pendingConnection.value = null;
      else connectPins(target.previous, origin);
    }
    return;
  }
  suppressContextMenu = event.button === 2 && moved;
  if (target.kind === 'pan' && !moved) pendingConnection.value = null;
  if (target.kind === 'node' && moved) publishPositions(true);
}

function cancelPointer(event: PointerEvent) {
  if (gesture?.pointerId === event.pointerId) cancelGesture();
}

function cancelGesture(): void {
  const target = gesture?.target;
  if (target?.kind === 'node') positions.set(target.layoutId, { x: target.x, y: target.y });
  else if (target?.kind === 'pan') {
    camera.x = target.x;
    camera.y = target.y;
  }
  releaseGesture();
  pendingConnection.value = null;
  contextMenu.value = null;
  hoveredPin.value = null;
}

function pinAtPoint(event: PointerEvent) {
  const element = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest<HTMLElement>('[data-graph-pin]');
  if (!element || !viewport.value?.contains(element)) return;
  const key = element.dataset.graphPin!;
  const pin = pins.value.get(key);
  return pin ? { key, pin } : undefined;
}
function connectPins(first: PendingConnection, second: PendingConnection): void {
  if (props.readonly) return;
  if (
    toRaw(first.graph.value) !== toRaw(second.graph.value) ||
    first.graph.scope !== second.graph.scope
  ) {
    layoutError.value = t('graphDataInput.ownerChanged');
    cancelConnection();
    return;
  }
  if (
    first.kind === 'data-input' ||
    first.kind === 'data-output' ||
    second.kind === 'data-input' ||
    second.kind === 'data-output'
  ) {
    const input =
      first.kind === 'data-input' ? first : second.kind === 'data-input' ? second : null;
    const output =
      first.kind === 'data-output' ? first : second.kind === 'data-output' ? second : null;
    if (input && output && props.beforeInteraction()) {
      if (input.type !== output.type) {
        layoutError.value = '数值和布尔引脚不能相连';
        return;
      }
      emit('connectData', input.owner, input.nodeId, input.path, output.nodeId, input.graph);
      pendingConnection.value = null;
    }
    return;
  }
  const input = first.kind === 'input' ? first : second.kind === 'input' ? second : null;
  const output = first.kind !== 'input' ? first : second.kind !== 'input' ? second : null;
  if (!input || !output || !props.beforeInteraction()) return;
  if (output.kind === 'action')
    emit('connect', output.nodeId, output.path, input.nodeId, output.graph, output.owner);
  else emit('connectEntry', output.entryIds, input.nodeId, output.graph);
  pendingConnection.value = null;
}
function pinBindings(pin: PendingConnection) {
  return {
    'data-graph-pin': pin.key,
    onPointerenter: () => {
      hoveredPin.value = pin.key;
    },
    onPointerleave: () => {
      hoveredPin.value = null;
    },
    onPointerdown: (event: PointerEvent) => {
      event.stopPropagation();
      startPin(event, pin);
    },
    onClick: (event: MouseEvent) => {
      event.stopPropagation();
      activatePin(event, pin);
    },
    onContextmenu: (event: MouseEvent) => {
      event.stopPropagation();
      event.preventDefault();
      pinMenu(event, pin);
    },
  };
}

function startPin(event: PointerEvent, pin: PendingConnection): void {
  if (props.readonly) return;
  if (event.button !== 0 || gesture || !props.beforeInteraction()) return;
  event.preventDefault();
  contextMenu.value = null;
  selectedWire.value = null;
  if (event.altKey) {
    disconnectPin(pin);
    return;
  }
  updatePointer(event);
  captureGesture(event, { kind: 'pin', previous: pendingConnection.value });
  pendingConnection.value = pin;
  viewport.value?.focus({ preventScroll: true });
}
function activatePin(event: MouseEvent, pin: PendingConnection): void {
  if (props.readonly) return;
  // 鼠标由 pointer 手势处理；键盘激活仍可逐个选择引脚接线。
  if (event.detail !== 0 || !props.beforeInteraction()) return;
  if (pendingConnection.value) connectPins(pendingConnection.value, pin);
  else pendingConnection.value = pin;
}
function disconnectPin(pin: PendingConnection): void {
  if (props.readonly) return;
  if (!props.beforeInteraction()) return;
  if (pin.kind === 'data-input') {
    layoutError.value = t('graphDataInput.disconnectHelp');
    locateDataInput(pin);
    cancelConnection();
    return;
  }
  if (pin.kind === 'data-output') {
    layoutError.value = t('graphDataInput.disconnectOutput');
    return;
  }
  if (pin.kind === 'input') emit('disconnectInput', pin.nodeId, pin.graph);
  else if (pin.kind === 'action') emit('connect', pin.nodeId, pin.path, null, pin.graph, pin.owner);
  else emit('connectEntry', pin.entryIds, null, pin.graph);
  cancelConnection();
}
function showMenu(
  event: MouseEvent,
  items: NonNullable<typeof contextMenu.value>['items'],
  searchable = false,
): void {
  if (suppressContextMenu) {
    suppressContextMenu = false;
    return;
  }
  if (!props.beforeInteraction()) return;
  const rect = viewport.value!.getBoundingClientRect();
  menuQuery.value = '';
  menuGroup.value = items.find(item => item.group)?.group ?? '';
  contextMenu.value = {
    x: Math.max(0, Math.min(event.clientX - rect.left, rect.width - (searchable ? 430 : 210))),
    y: Math.max(0, Math.min(event.clientY - rect.top, rect.height - items.length * 34 - 12)),
    items,
    searchable,
  };
  void nextTick(() =>
    viewport.value
      ?.querySelector<HTMLElement>(searchable ? '.graph-context-menu input' : '[role="menuitem"]')
      ?.focus({ preventScroll: true }),
  );
}
function menuKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') {
    event.preventDefault();
    contextMenu.value = null;
    viewport.value?.focus({ preventScroll: true });
    return;
  }
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  const items = Array.from(
    viewport.value?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [],
  );
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
}
function pinMenu(event: MouseEvent, pin: PendingConnection): void {
  if (pin.kind === 'data-output') {
    const connections = dataCurves.value.filter(edge => edge.source === pin.nodeId);
    showMenu(event, [
      { label: '查看数据节点', run: () => emit('selectData', pin.nodeId) },
      ...connections.map(edge => ({
        label: `定位使用者 · ${edge.input.nodeId}`,
        run: () => locateDataInput(edge.input),
      })),
      ...(props.readonly
        ? []
        : connections.map(edge => ({
            label: `断开连接 · ${edge.input.nodeId} · ${edge.input.label}`,
            run: () => disconnectPin(edge.input),
          }))),
    ]);
    return;
  }
  showMenu(event, [
    {
      label: '查看所属节点',
      run: () => {
        if (pin.kind === 'entry') focusEntry(pin.entryIds[0]!);
        else if ((pin.kind === 'data-input' || pin.kind === 'action') && pin.owner === 'data')
          emit('selectData', pin.nodeId);
        else emit('select', pin.nodeId);
      },
    },
    ...(props.readonly
      ? []
      : [
          {
            label:
              pin.kind === 'input'
                ? '断开全部输入连线'
                : pin.kind === 'data-input'
                  ? t('graphDataInput.disconnect')
                  : '断开连线',
            run: () => disconnectPin(pin),
          },
        ]),
  ]);
}
function locateDataInput(pin: DataPin) {
  if (pin.kind !== 'data-input') return;
  if (pin.owner === 'data') {
    emit('selectData', pin.nodeId);
    focusData(pin.nodeId);
  } else {
    emit('select', pin.nodeId);
    focusNode(pin.nodeId);
  }
}
function dataWireMenu(event: MouseEvent, edge: (typeof dataCurves.value)[number]) {
  showMenu(event, [
    {
      label: '定位来源节点',
      run: () => {
        emit('selectData', edge.source);
        focusData(edge.source);
      },
    },
    { label: '定位目标节点', run: () => locateDataInput(edge.input) },
    ...(props.readonly
      ? []
      : [{ label: t('graphDataInput.disconnect'), run: () => disconnectPin(edge.input) }]),
  ]);
}
function dataMenu(event: MouseEvent, id: string) {
  showMenu(event, [
    { label: '查看节点属性', run: () => emit('selectData', id) },
    {
      label: '定位节点',
      run: () => {
        emit('selectData', id);
        focusData(id);
      },
    },
    ...(props.readonly ? [] : [{ label: '删除节点', run: () => emit('removeData', id) }]),
  ]);
}
function canvasMenu(event: MouseEvent) {
  const rect = viewport.value!.getBoundingClientRect();
  const point = {
    x: (event.clientX - rect.left - camera.x) / camera.zoom,
    y: (event.clientY - rect.top - camera.y) / camera.zoom,
  };
  showMenu(event, [
    ...(props.readonly
      ? []
      : [
          {
            label: t('actionGraphEditor.addNode'),
            run: () =>
              showMenu(
                event,
                props.creationItems.map(item => ({
                  label: item.label,
                  group: item.group,
                  run: () => emit('createNode', item.key, point),
                })),
                true,
              ),
          },
        ]),
    { label: '适应视口', run: fit },
    ...(props.readonly ? [] : [{ label: '自动布局', run: autoLayout }]),
  ]);
}
function nodeMenu(event: MouseEvent, id: string): void {
  showMenu(event, [
    { label: '查看节点属性', run: () => emit('select', id) },
    ...(props.graph.nodes[id]?.action.kind === 'callMacro'
      ? [{ label: '打开宏', run: () => emit('openNode', id) }]
      : []),
    {
      label: '定位节点',
      run: () => {
        emit('select', id);
        focusNode(id);
      },
    },
    ...(props.readonly ? [] : [{ label: '删除节点', run: () => emit('removeNode', id) }]),
  ]);
}
function wireMenu(event: MouseEvent, edge: (typeof edges.value)[number]): void {
  showMenu(event, [
    {
      label: '定位来源节点',
      run: () => {
        if (edge.sourcePin.kind === 'action') {
          if (edge.sourcePin.owner === 'data') {
            emit('selectData', edge.sourcePin.nodeId);
            focusData(edge.sourcePin.nodeId);
          } else {
            emit('select', edge.sourcePin.nodeId);
            focusNode(edge.sourcePin.nodeId);
          }
        } else focusEntry(edge.sourcePin.entryIds[0]!);
      },
    },
    {
      label: '定位目标节点',
      run: () => {
        emit('select', edge.toAction);
        focusNode(edge.toAction);
      },
    },
    ...(props.readonly
      ? []
      : [{ label: '断开这条连线', run: () => disconnectPin(edge.sourcePin) }]),
  ]);
}
function clickWire(event: MouseEvent, edge: (typeof edges.value)[number]): void {
  if (!props.beforeInteraction()) return;
  if (event.altKey) {
    disconnectPin(edge.sourcePin);
    return;
  }
  selectedWire.value = { id: edge.id, sourcePin: edge.sourcePin };
  contextMenu.value = null;
  viewport.value?.focus({ preventScroll: true });
  emit('selectConnection', edge.fromAction, edge.entryIds[0] ?? null, edge.toAction);
}
function canvasKeydown(event: KeyboardEvent): void {
  if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
  if (event.key === 'Escape') {
    event.stopPropagation();
    cancelGesture();
  } else if (event.key === 'Delete' && !props.readonly) {
    const wire = selectedWire.value;
    if (!props.beforeInteraction()) return;
    event.preventDefault();
    if (props.selectedDataId) emit('removeData', props.selectedDataId);
    else if (wire) disconnectPin(wire.sourcePin);
    else if (props.selectedId !== null) emit('removeNode', props.selectedId);
  } else if (event.key.toLowerCase() === 'f' || event.key === 'Home') {
    event.preventDefault();
    if (props.selectedDataId) focusData(props.selectedDataId);
    else if (props.selectedId !== null) focusNode(props.selectedId);
    else if (props.selectedEntryId !== null) focusEntry(props.selectedEntryId);
    else fit();
  }
}

function zoomAt(factor: number, x: number, y: number): void {
  view.positioned = true;
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, camera.zoom * factor));
  const ratio = next / camera.zoom;
  camera.x = x - (x - camera.x) * ratio;
  camera.y = y - (y - camera.y) * ratio;
  camera.zoom = next;
}

function wheel(event: WheelEvent): void {
  const rect = viewport.value?.getBoundingClientRect();
  if (!rect) return;
  zoomAt(
    Math.exp(-Math.max(-150, Math.min(150, event.deltaY)) * 0.002),
    event.clientX - rect.left,
    event.clientY - rect.top,
  );
}

onMounted(async () => {
  window.addEventListener('blur', cancelGesture);
  await nextTick();
  if (!viewport.value) return;
  viewportSize.width = viewport.value.clientWidth;
  viewportSize.height = viewport.value.clientHeight;
  if (!view.positioned) focusFirstEntryGroup();
  if (props.selectedEntryId !== null) revealEntryIfOutside(props.selectedEntryId);
  resizeObserver = new ResizeObserver(entries => {
    const entry = entries[0];
    if (!entry) return;
    viewportSize.width = entry.contentRect.width;
    viewportSize.height = entry.contentRect.height;
    if (!view.positioned) focusFirstEntryGroup();
  });
  resizeObserver.observe(viewport.value);
});
onBeforeUnmount(() => {
  cancelGesture();
  resizeObserver?.disconnect();
  window.removeEventListener('blur', cancelGesture);
});
function placeNode(id: string, data: boolean, point: { x: number; y: number }) {
  const node = (data ? dataMetadataById : nodeMetadataById).value.get(id);
  if (node) {
    positions.set(node.layoutId, point);
    publishPositions(false);
  }
}
function dropVariable(identity: string, event: PointerEvent, readonly: boolean) {
  if (props.readonly) return;
  if (!identity || !props.beforeInteraction()) return;
  const rect = viewport.value!.getBoundingClientRect();
  if (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
    return;
  const point = {
    x: (event.clientX - rect.left - camera.x) / camera.zoom,
    y: (event.clientY - rect.top - camera.y) / camera.zoom,
  };
  const element = document
    .elementFromPoint(event.clientX, event.clientY)
    ?.closest('[data-graph-pin]');
  const pin = pins.value.get(element?.getAttribute('data-graph-pin') ?? '');
  if (pin) {
    if (pin.kind !== 'data-input' || (pin.type !== 'number' && pin.type !== 'string')) {
      layoutError.value = '变量只能拖到兼容的数值或字符串输入引脚。';
      return;
    }
    emit(
      'dropVariable',
      identity,
      false,
      { x: point.x - NODE_WIDTH - 80, y: point.y },
      { owner: pin.owner, id: pin.nodeId, path: pin.path, graph: pin.graph },
    );
    return;
  }
  if (event.ctrlKey || event.altKey) emit('dropVariable', identity, event.altKey, point);
  else
    showMenu(event, [
      { label: '读取变量', run: () => emit('dropVariable', identity, false, point) },
      ...(readonly
        ? []
        : [{ label: '设置变量', run: () => emit('dropVariable', identity, true, point) }]),
    ]);
}
defineExpose({
  focusNode,
  focusData,
  focusEntry,
  focusTimeline,
  cancelConnection,
  fit,
  placeNode,
  dropVariable,
});
</script>

<template>
  <div
    ref="viewport"
    class="action-graph-canvas"
    :class="{ 'is-connecting': pendingConnection !== null }"
    :style="[
      gridStyle,
      { '--node-header-height': `${HEADER_HEIGHT}px`, '--node-port-height': `${PORT_HEIGHT}px` },
    ]"
    tabindex="0"
    aria-label="动作图画布"
    @pointerdown="startDrag"
    @pointermove="pointerMove"
    @pointerup="pointerUp"
    @pointercancel="cancelPointer"
    @lostpointercapture="cancelPointer"
    @wheel.prevent.stop="wheel"
    @keydown="canvasKeydown"
    @contextmenu.prevent="canvasMenu($event)"
  >
    <div class="canvas-toolbar" @pointerdown.stop>
      <span class="node-count"
        >{{ nodeModels.length }} 个动作 · {{ entryModels.length }} 组入口</span
      >
      <EaButton
        size="sm"
        icon-only
        title="缩小"
        @click="zoomAt(1 / 1.2, viewportSize.width / 2, viewportSize.height / 2)"
      >
        −
      </EaButton>
      <span class="zoom-label">{{ Math.round(camera.zoom * 100) }}%</span>
      <EaButton
        size="sm"
        icon-only
        title="放大"
        @click="zoomAt(1.2, viewportSize.width / 2, viewportSize.height / 2)"
      >
        +
      </EaButton>
      <EaButton size="sm" @click="fit">适应视口</EaButton>
      <EaButton size="sm" :disabled="readonly" @click="autoLayout">自动布局</EaButton>
    </div>

    <div v-if="!nodeModels.length && !entryModels.length" class="empty-graph">
      这张图还没有节点，请从左侧添加动作。
    </div>

    <div class="graph-world" :style="worldStyle">
      <svg class="graph-wires" aria-hidden="true">
        <path
          v-for="edge in edges"
          :key="edge.id"
          :d="edge.path"
          class="execution-wire"
          :class="{
            selected: edge.selected,
            faded: edge.faded,
            hovered: edge.hovered,
            'entry-wire': edge.entryIds.length > 0,
          }"
        />
        <path
          v-for="edge in edges"
          :key="`hit:${edge.id}`"
          :d="edge.path"
          class="wire-hit"
          :style="{ strokeWidth: `${12 / camera.zoom}px` }"
          @pointerdown.stop
          @pointerenter="hoveredWire = edge.id"
          @pointerleave="hoveredWire = null"
          @click.stop="clickWire($event, edge)"
          @contextmenu.prevent.stop="wireMenu($event, edge)"
        />
        <path
          v-for="edge in dataCurves"
          :key="`data:${edge.id}`"
          :d="edge.path"
          class="data-wire"
          :class="[
            edge.input.type,
            {
              highlighted:
                selectedDataId === edge.source ||
                selectedDataId === edge.input.nodeId ||
                selectedId === edge.input.nodeId,
            },
          ]"
        />
        <path
          v-for="edge in dataCurves"
          :key="`data-hit:${edge.id}`"
          :d="edge.path"
          class="wire-hit"
          :style="{ strokeWidth: `${12 / camera.zoom}px` }"
          @pointerdown.stop
          @click.stop="emit('selectData', edge.source)"
          @contextmenu.prevent.stop="dataWireMenu($event, edge)"
        />
        <path v-if="pendingCurve" :d="pendingCurve" class="execution-wire pending" />
      </svg>
      <article
        v-for="node in visibleDataNodes"
        :key="node.layoutId"
        class="graph-node data-node"
        @contextmenu.prevent.stop="dataMenu($event, node.id)"
        :class="[
          node.type,
          {
            selected: selectedDataId === node.id,
            variable: node.variable,
            'compact-operation': !!node.symbol,
            effectful: node.effects,
          },
        ]"
        :style="{
          left: `${node.x}px`,
          top: `${node.y}px`,
          width: `${node.width}px`,
          height: `${node.height}px`,
        }"
        @pointerdown.stop="
          emit('selectData', node.id);
          startDrag($event, node.layoutId);
        "
      >
        <span v-if="node.variable" class="variable-name" :title="node.variableName">{{
          node.variableName
        }}</span>
        <span v-else-if="node.symbol" class="operation-symbol" :aria-label="node.title">{{
          node.symbol
        }}</span>
        <GraphNodeHeader v-else :title="node.title" :instance-id="node.id" />
        <div
          v-if="node.ports.length"
          class="output-ports"
          :style="{ position: 'absolute', right: '0', top: `${node.outputTop}px` }"
        >
          <button
            v-for="port in node.ports"
            :key="port.pin.key"
            type="button"
            class="output-port port-button"
            :class="{
              connected: port.target !== null,
              pending: pendingConnection?.key === port.pin.key,
            }"
            v-bind="pinBindings(port.pin)"
          >
            <span class="port-label">{{ port.pin.label }}</span
            ><span class="port-pin" />
          </button>
        </div>
        <span
          v-if="!node.variable && !node.symbol"
          class="data-output-label"
          :style="{ top: `${HEADER_HEIGHT}px` }"
          >{{ t('actionGraphEditor.result') }}</span
        >
        <button
          class="data-pin output"
          :class="node.type"
          :style="{ top: `${node.mainPin.y}px` }"
          v-bind="pinBindings(node.mainPin)"
          :aria-label="`${node.title} 结果`"
        />
        <div
          v-for="input in node.inputs"
          :key="input.pin.key"
          class="data-input-row"
          :style="{ top: `${input.pin.y - PORT_HEIGHT / 2}px` }"
        >
          <button
            class="data-pin input"
            :class="input.type"
            v-bind="pinBindings(input.pin)"
            :aria-label="`${node.title} ${input.pin.label} 输入`"
          />
          <span v-if="!node.symbol">{{ input.pin.label }}</span>
          <TypedDataInput
            class="data-input-row__control"
            :input="input"
            :reset-key="graph.dataNodes?.[node.id]?.expression"
            :source-label="
              input.source === null
                ? undefined
                : dataNodeSourceLabel(graph.dataNodes?.[input.source], input.source)
            "
            :label="`${node.title} ${input.path.join('.')}`"
            :readonly="readonly"
            @constant="emit('constantData', 'data', node.id, input.path, $event, input.pin.graph)"
            @locate="
              id => {
                emit('selectData', id);
                focusData(id);
              }
            "
          />
        </div>
      </article>
      <slot name="world-overlay" :nodes="layoutModels" />
      <article
        v-for="group in visibleEntries"
        :key="group.layoutId"
        class="graph-node entry-node"
        @contextmenu.prevent.stop="
          showMenu($event, [
            {
              label: '定位入口',
              run: () => {
                focusEntryGroup(group);
              },
            },
            ...(group.isTimeline
              ? [{ label: readonly ? '查看时间线' : '编辑时间线', run: openTimelineEditor }]
              : []),
          ])
        "
        :class="{
          selected: selectedEntryId !== null && group.rows.some(row => row.id === selectedEntryId),
        }"
        :style="{
          left: `${group.x}px`,
          top: `${group.y}px`,
          width: `${ENTRY_WIDTH}px`,
          height: `${group.height}px`,
        }"
        @pointerdown.stop="($event.button === 1 || $event.button === 2) && startDrag($event)"
        @click.stop
      >
        <GraphNodeHeader
          class="node-header entry-header"
          :title="group.label"
          :instance-id="group.id"
          :class="{ 'timeline-header': group.isTimeline }"
          @pointerdown.stop="startDrag($event, group.layoutId)"
          @dblclick.stop="group.isTimeline && openTimelineEditor()"
        >
          <button
            v-if="group.isTimeline"
            type="button"
            class="edit-timeline-button"
            @pointerdown.stop
            @click.stop="openTimelineEditor"
          >
            {{ readonly ? '查看时间线' : '编辑时间线' }}
          </button>
        </GraphNodeHeader>
        <div
          v-for="row in group.rows"
          :key="row.id"
          class="entry-row"
          :class="{ 'selected-entry-row': row.id === selectedEntryId }"
          :style="{ top: `${row.top - 1}px`, height: `${row.height}px` }"
          @pointerdown.stop
        >
          <button
            type="button"
            class="entry-item"
            :title="`${row.tooltip}\n${row.targetId ?? '点击右侧输出，再点击动作的执行入口'}`"
            @click.stop="emit('selectEntry', row.id)"
          >
            <span class="entry-number">{{ row.index + 1 }}</span>
            <span class="entry-summary"
              ><strong>{{ row.timeLabel }}</strong
              ><span>{{ row.targetTitle }}</span></span
            >
          </button>
          <button
            type="button"
            class="entry-output port-button"
            :class="{
              connected: row.targetId !== null,
              pending: pendingConnection?.key === row.pin.key,
            }"
            v-bind="pinBindings(row.pin)"
          >
            <span class="port-pin" />
          </button>
        </div>
      </article>
      <article
        v-for="node in visibleNodes"
        :key="node.id"
        class="graph-node"
        :class="{
          selected: node.id === selectedId,
          'execution-current': node.id === executionNodeId,
          'entry-target': node.id === selectedEntryTarget,
          branch: node.isBranch,
          call: node.isCall,
          'variable-write':
            node.kind === 'modifyActionValue' || node.kind === 'calculateActionValue',
        }"
        :style="{
          left: `${node.x}px`,
          top: `${node.y}px`,
          width: `${NODE_WIDTH}px`,
          height: `${node.height}px`,
        }"
        @pointerdown.stop="startDrag($event, node.layoutId, node.id)"
        @click.stop="emit('select', node.id)"
        @contextmenu.prevent.stop="nodeMenu($event, node.id)"
        @dblclick.stop="emit('openNode', node.id)"
      >
        <GraphNodeHeader
          :title="node.title"
          :instance-id="node.id"
          @pointerdown.stop="startDrag($event, node.layoutId, node.id)"
        />
        <div class="node-ports">
          <button
            type="button"
            class="input-port port-button"
            :class="{ available: pendingConnection !== null && pendingConnection.kind !== 'input' }"
            v-bind="pinBindings(node.mainPin)"
          >
            <span class="port-pin" /><span class="input-label">{{
              t('actionGraphEditor.input')
            }}</span>
          </button>
          <div class="output-ports">
            <button
              v-for="port in node.ports"
              :key="port.pin.key"
              type="button"
              class="output-port port-button"
              :class="{
                connected: port.target !== null,
                pending: pendingConnection?.key === port.pin.key,
              }"
              v-bind="pinBindings(port.pin)"
            >
              <span class="port-label">{{ port.pin.label }}</span
              ><span class="port-pin" />
            </button>
          </div>
        </div>
        <div
          v-for="input in node.inputs"
          :key="input.pin.key"
          class="data-input-row action-data-input"
          :style="{ top: `${input.pin.y - PORT_HEIGHT / 2}px` }"
        >
          <button
            class="data-pin input"
            :class="input.type"
            v-bind="pinBindings(input.pin)"
            :aria-label="`${node.title} ${input.pin.label} 输入`"
          />
          <span>{{ input.pin.label }}</span>
          <TypedDataInput
            class="data-input-row__control"
            :input="input"
            :reset-key="graph.nodes[node.id]?.action"
            :source-label="
              input.source === null
                ? undefined
                : dataNodeSourceLabel(graph.dataNodes?.[input.source], input.source)
            "
            :label="`${node.title} ${input.path.join('.')}`"
            :readonly="readonly"
            @constant="emit('constantData', 'action', node.id, input.path, $event, input.pin.graph)"
            @locate="
              id => {
                emit('selectData', id);
                focusData(id);
              }
            "
          />
        </div>
      </article>
    </div>

    <div v-if="pendingConnection" class="connection-status" @pointerdown.stop>
      <span>{{ pendingConnection.label }} · 拖到另一端引脚接线，Esc 取消</span>
      <EaButton size="sm" @click="cancelGesture">取消</EaButton>
    </div>
    <div
      v-else
      class="canvas-help"
      title="左键拖动空白或右键、中键拖动画布 · 滚轮缩放 · 左键拖动节点 · 拖拽引脚接线 · Alt 单击断线 · 右键菜单 · F 定位 · Delete 删除"
      @pointerdown.stop
    >
      操作说明
    </div>
    <div v-if="layoutError" class="layout-error">{{ layoutError }}</div>
    <div
      v-if="contextMenu"
      role="menu"
      class="graph-context-menu ea-floating-surface"
      :class="{ 'node-creation-menu': contextMenu.searchable }"
      :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
      @pointerdown.stop
      @contextmenu.prevent.stop
      @keydown.stop="menuKeydown"
      @wheel.stop
    >
      <EaInput
        class="node-creation-menu__search"
        v-if="contextMenu.searchable"
        v-model="menuQuery"
        :placeholder="t('actionGraphEditor.searchNodes')"
        :aria-label="t('actionGraphEditor.searchNodes')"
      />
      <div class="menu-panels">
        <div v-if="contextMenu.searchable && !menuQuery.trim()" class="menu-groups">
          <button
            v-for="group in menuGroups"
            :key="group"
            role="menuitem"
            :aria-expanded="menuGroup === group"
            :class="{ active: menuGroup === group }"
            @click.stop="menuGroup = group"
          >
            {{ group }} <EaChevronIcon :size="12" />
          </button>
        </div>
        <div class="menu-results">
          <button
            v-for="item in menuItems"
            :key="item.label"
            type="button"
            role="menuitem"
            @click.stop="
              contextMenu = null;
              item.run();
            "
          >
            {{ item.label }}
          </button>
          <span v-if="contextMenu.searchable && !menuItems.length" class="menu-empty">{{
            t('actionGraphEditor.noMatchingNodes')
          }}</span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.data-output-label {
  position: absolute;
  right: 12px;
  line-height: var(--node-port-height);
  font-size: 11px;
  pointer-events: none;
}
.data-node {
  border-color: #548f86;
}
.compact-operation {
  background: var(--graph-operation-bg);
}
.operation-symbol {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  color: var(--graph-text);
  font: 600 24px/1 sans-serif;
  pointer-events: none;
}
.compact-operation .data-input-row {
  right: calc(50% + 24px);
}
.data-node.variable {
  border-radius: 18px;
  background: var(--graph-variable-bg);
}
.variable-name {
  font-family: monospace;
  display: block;
  padding: 0 22px 0 14px;
  line-height: 34px;
  font-size: 12px;
  color: var(--graph-variable-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.data-node.effectful {
  border-color: #e39b4a;
}
.data-node.boolean:not(.effectful) .node-header {
  background: var(--graph-boolean-header);
}
.data-node.effectful .node-header {
  background: var(--graph-effect-header);
}
.graph-node.variable-write .node-header {
  background: var(--graph-write-header);
}
.graph-node.branch .node-header {
  background: var(--graph-branch-header);
}
.graph-node.call .node-header {
  background: var(--graph-call-header);
}
.data-node.boolean {
  border-color: #ad5961;
}
.data-wire {
  fill: none;
  stroke-width: 2;
  stroke: var(--graph-data-wire);
  pointer-events: none;
}
.data-wire.boolean {
  stroke: var(--graph-boolean-wire);
}
.data-node.string {
  border-color: var(--graph-string-wire);
}
.data-wire.string {
  stroke: var(--graph-string-wire);
}
.data-pin.string {
  background: var(--graph-string-wire);
}
.data-wire.highlighted {
  stroke-width: 4;
}
.data-pin {
  position: absolute;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 3px solid var(--graph-data-pin-border);
  border-radius: 50%;
  background: var(--graph-data-wire);
  z-index: 4;
  transform: translateY(-50%);
  cursor: crosshair;
}
.data-pin.boolean {
  background: var(--graph-boolean-wire);
}
.data-pin:focus-visible {
  outline: 2px solid var(--graph-text);
}
.data-pin.input {
  left: -8px;
  top: 14px;
}
.data-pin.output {
  right: -8px;
}
.data-input-row {
  position: absolute;
  left: 0;
  right: 65px;
  height: var(--node-port-height);
  display: flex;
  align-items: center;
  gap: 6px;
  padding-left: 12px;
  font-size: 11px;
}
.action-data-input {
  right: 115px;
}
.data-input-row > span:not(.data-input-row__control) {
  max-width: 64px;
  flex-shrink: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  pointer-events: none;
}
.data-input-row__control {
  flex: 0 1 auto;
  min-width: 0;
}
.data-input-row__control :deep(.ea-button) {
  padding: 2px 4px;
  font-size: 10px;
  min-width: 0;
}
.data-input-row__control :deep(.typed-data-input__source-button) {
  flex: 0 1 auto;
  min-width: 0;
}
.action-graph-canvas {
  /* 图形语义色独立于主题，表面与文字随工作台主题切换。 */
  --graph-canvas-bg: #151920;
  --graph-grid-dot: #323944;
  --graph-text: #dce2eb;
  --graph-muted: #8798ad;
  --graph-toolbar-bg: #202630ed;
  --graph-toolbar-border: #3c4551;
  --graph-toolbar-text: #aeb9c9;
  --graph-node-bg: #252c37;
  --graph-node-border: #506076;
  --graph-node-header: #30455b;
  --graph-node-header-border: #526075;
  --graph-header-title: #eef4ff;
  --graph-header-id: #8fa5bc;
  --graph-entry-header: #663743;
  --graph-entry-header-border: #955563;
  --graph-row-bg: #282e38;
  --graph-row-alt-bg: #252b35;
  --graph-row-border: #3b4554;
  --graph-row-selected-bg: #393d36;
  --graph-row-hover: #43596e44;
  --graph-entry-text: #d7e7fa;
  --graph-entry-number: #9bafc8;
  --graph-entry-title: #c3e2ff;
  --graph-entry-subtitle: #b8c7d8;
  --graph-operation-bg: linear-gradient(#30343d, #20242c);
  --graph-variable-bg: linear-gradient(#2d3937, #192220);
  --graph-variable-text: #d7e8e1;
  --graph-boolean-header: #434047;
  --graph-effect-header: #614728;
  --graph-write-header: #315346;
  --graph-branch-header: #4d5058;
  --graph-call-header: #344b6b;
  --graph-data-pin-border: #193039;
  --graph-wire: #94a6ba;
  --graph-entry-wire: #91badb;
  --graph-data-wire: #62c5a7;
  --graph-boolean-wire: #e07987;
  --graph-string-wire: #c69aed;
  --graph-highlight: #ffd26d;
  --graph-pending-wire: #79ceff;
  --graph-hover-wire: #ffe5a0;
  --graph-port: #ccd9e9;
  --graph-port-connected: #d7e7f9;
  --graph-menu-hover: #414d5e;
  --graph-help-bg: #151920d9;
  --graph-status-bg: #243e51;
  --graph-status-text: #bbdfff;
  position: relative;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 240px;
  /* 画布由 camera 平移；聚焦菜单或节点不能触发浏览器自身滚动。 */
  overflow: clip;
  outline: none;
  background-color: var(--graph-canvas-bg);
  background-image: radial-gradient(circle, var(--graph-grid-dot) 1px, transparent 1px);
  color: var(--graph-text);
  font-family: inherit;
  user-select: none;
  touch-action: none;
  cursor: grab;
}
.action-graph-canvas:active {
  cursor: grabbing;
}
:global(html[data-theme='light'] .action-graph-canvas) {
  --graph-canvas-bg: var(--ea-bg);
  --graph-grid-dot: #ccd7e5;
  --graph-text: var(--ea-fg);
  --graph-muted: var(--ea-fg-muted);
  --graph-toolbar-bg: var(--ea-dialog-bg);
  --graph-toolbar-border: var(--ea-border-strong);
  --graph-toolbar-text: var(--ea-fg-secondary);
  --graph-node-bg: var(--ea-workbench-panel);
  --graph-node-border: #9fb2ca;
  --graph-node-header: #deeaf7;
  --graph-node-header-border: #afc3d7;
  --graph-header-title: var(--ea-fg);
  --graph-header-id: #425b76;
  --graph-entry-header: #f1dfe3;
  --graph-entry-header-border: #cca4af;
  --graph-row-bg: var(--ea-workbench-main);
  --graph-row-alt-bg: var(--ea-surface-row);
  --graph-row-border: var(--ea-border);
  --graph-row-selected-bg: var(--ea-track-row-active);
  --graph-row-hover: var(--ea-hover-fill);
  --graph-entry-text: var(--ea-fg-secondary);
  --graph-entry-number: var(--ea-fg-muted);
  --graph-entry-title: var(--ea-primary-fg);
  --graph-entry-subtitle: var(--ea-fg-muted);
  --graph-operation-bg: linear-gradient(var(--graph-node-bg), var(--ea-fill-muted));
  --graph-variable-bg: linear-gradient(#f2faf6, #e0eee7);
  --graph-variable-text: #245846;
  --graph-boolean-header: #ede2e5;
  --graph-effect-header: #f8e7ce;
  --graph-write-header: #d8eee2;
  --graph-branch-header: #e1e5ea;
  --graph-call-header: #dce8f7;
  --graph-data-pin-border: #ffffff;
  --graph-wire: #65778a;
  --graph-entry-wire: #447aa5;
  --graph-data-wire: #24866b;
  --graph-boolean-wire: #bd4f60;
  --graph-string-wire: #8751ad;
  --graph-highlight: var(--ea-selection);
  --graph-pending-wire: #267da8;
  --graph-hover-wire: var(--ea-selection);
  --graph-port: #61778d;
  --graph-port-connected: #527da5;
  --graph-menu-hover: var(--ea-menu-hover-bg);
  --graph-help-bg: var(--ea-tooltip-bg);
  --graph-status-bg: var(--ea-btn-primary-bg);
  --graph-status-text: var(--ea-primary-fg);
  --graph-available-port: var(--ea-info);
  --graph-error: var(--ea-danger);
}
.canvas-toolbar {
  position: absolute;
  z-index: 5;
  top: 14px;
  right: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 7px;
  border: 1px solid var(--graph-toolbar-border);
  border-radius: 6px;
  background: var(--graph-toolbar-bg);
  font-size: 12px;
  cursor: default;
  box-shadow: 0 3px 14px var(--ea-shadow);
}
.port-button:focus-visible {
  outline: 2px solid var(--ea-gold);
  outline-offset: -2px;
}
.node-count {
  padding: 0 9px 0 4px;
  border-right: 1px solid var(--graph-toolbar-border);
  color: var(--graph-toolbar-text);
}
.zoom-label {
  min-width: 35px;
  text-align: center;
  color: var(--graph-toolbar-text);
  font-variant-numeric: tabular-nums;
}
.graph-world {
  position: absolute;
  left: 0;
  top: 0;
  transform-origin: 0 0;
  overflow: visible;
}
.graph-wires {
  position: absolute;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
.execution-wire {
  fill: none;
  stroke: var(--graph-wire);
  stroke-width: 2;
  opacity: 0.72;
}
.execution-wire.selected {
  stroke: var(--graph-highlight);
  stroke-width: 2.5;
  opacity: 1;
}
.execution-wire.entry-wire:not(.selected) {
  stroke: var(--graph-entry-wire);
  opacity: 0.88;
}
.execution-wire.faded {
  opacity: 0.12;
}
.execution-wire.entry-wire.faded {
  opacity: 0.12;
}
.execution-wire.pending {
  stroke: var(--graph-pending-wire);
  stroke-width: 2.5;
  stroke-dasharray: 7 5;
  opacity: 1;
}
.execution-wire.hovered {
  stroke: var(--graph-hover-wire);
  opacity: 1;
  stroke-width: 3;
}
.wire-hit {
  fill: none;
  stroke: transparent;
  pointer-events: stroke;
  cursor: pointer;
}
.graph-context-menu {
  max-height: calc(100% - 12px);
  overflow-y: auto;
  position: absolute;
  z-index: 10;
  min-width: 190px;
  padding: 5px;
}
.graph-context-menu button {
  display: block;
  width: 100%;
  height: 34px;
  text-align: left;
  padding: 0 10px;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.node-creation-menu {
  width: min(420px, calc(100% - 12px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
}
.node-creation-menu__search {
  box-sizing: border-box;
  width: 100%;
  margin-bottom: 6px;
}
.menu-panels {
  display: flex;
  min-height: 0;
}
.menu-groups {
  flex: 0 0 135px;
  overflow-y: auto;
  border-right: 1px solid var(--ea-border);
}
.menu-groups button {
  display: flex;
  justify-content: space-between;
}
.menu-groups .active {
  background: var(--graph-menu-hover);
}
.menu-results {
  flex: 1;
  min-width: 0;
  overflow-y: auto;
}
.menu-empty {
  display: block;
  padding: 10px;
  color: var(--graph-muted);
}
.graph-context-menu button:focus-visible {
  background: var(--graph-menu-hover);
}
.graph-node {
  position: absolute;
  box-sizing: border-box;
  border: 1px solid var(--graph-node-border);
  border-radius: 7px;
  background: var(--graph-node-bg);
  box-shadow: 0 4px 12px var(--ea-shadow);
  cursor: default;
}
.graph-node.execution-current {
  outline: 3px solid var(--ea-gold-line, #f4d74c);
  outline-offset: 3px;
}
.graph-node.selected {
  border-color: var(--graph-highlight);
  box-shadow:
    0 0 0 2px var(--graph-highlight),
    0 5px 16px var(--ea-shadow);
  z-index: 1;
}
.graph-node.entry-target {
  border-color: var(--graph-highlight);
  box-shadow:
    0 0 0 2px color-mix(in srgb, var(--graph-highlight) 53%, transparent),
    0 5px 16px var(--ea-shadow);
}
.node-header {
  position: relative;
  display: grid;
  grid-template-rows: 20px 16px;
  row-gap: 4px;
  box-sizing: border-box;
  height: var(--node-header-height);
  padding: 9px 12px 8px;
  border-radius: 6px 6px 0 0;
  border-bottom: 1px solid var(--graph-node-header-border);
  background: var(--graph-node-header);
  cursor: move;
}
.entry-header {
  position: relative;
  background: var(--graph-entry-header);
  border-bottom-color: var(--graph-entry-header-border);
}
.timeline-header {
  padding-right: 112px;
}
.edit-timeline-button {
  position: absolute;
  top: 15px;
  right: 10px;
  padding: 7px 9px;
  border: 1px solid #ba8794;
  border-radius: 4px;
  background: #83505f;
  color: #fff0f4;
  font-family: inherit;
  font-size: 12px;
  line-height: 18px;
  cursor: pointer;
}
.entry-row {
  position: absolute;
  left: 0;
  right: 0;
  box-sizing: border-box;
  padding: 0;
  box-shadow: inset 0 -1px var(--graph-row-border);
  background: var(--graph-row-bg);
}
.entry-row:nth-of-type(even) {
  background: var(--graph-row-alt-bg);
}
.entry-row.selected-entry-row {
  background: var(--graph-row-selected-bg);
  box-shadow:
    inset 3px 0 var(--graph-highlight),
    inset 0 -1px var(--graph-row-border);
}
.entry-item {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  height: 100%;
  min-width: 0;
  box-sizing: border-box;
  padding: 6px 22px 6px 12px;
  border: none;
  background: transparent;
  color: var(--graph-entry-text);
  text-align: left;
  cursor: pointer;
}
.entry-number {
  flex: 0 0 24px;
  color: var(--graph-entry-number);
  font:
    11px/18px ui-monospace,
    monospace;
  text-align: right;
}
.entry-summary {
  display: flex;
  flex-direction: column;
  min-width: 0;
}
.entry-summary > strong,
.entry-summary > span {
  overflow: hidden;
  line-height: 18px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.entry-summary > strong {
  color: var(--graph-entry-title);
  font:
    12px/18px ui-monospace,
    monospace;
}
.entry-summary > span {
  color: var(--graph-entry-subtitle);
  font-size: 11px;
}
.entry-item:focus-visible,
.edit-timeline-button:focus-visible {
  outline: 2px solid var(--ea-gold);
  outline-offset: -2px;
}
.entry-output {
  position: absolute;
  top: 50%;
  right: -9px;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  padding: 0;
  transform: translateY(-50%);
}
.node-ports {
  position: relative;
}
.port-button {
  width: 16px;
  height: 16px;
  flex: 0 0 16px;
  box-sizing: border-box;
  border: none;
  background: transparent;
  color: var(--graph-text);
  font: inherit;
  font-size: 11px;
  cursor: crosshair;
}
.input-port {
  position: absolute;
  left: -9px;
  top: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
}
.output-ports {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 12px;
  padding-top: 6px;
  margin-left: 64px;
}
.output-port {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  margin-right: -9px;
}
.port-label {
  position: absolute;
  right: 22px;
  pointer-events: none;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  max-width: 181px;
}
.input-label {
  position: absolute;
  left: 22px;
  pointer-events: none;
  white-space: nowrap;
}
.port-pin {
  pointer-events: none;
  flex: 0 0 auto;
  width: 10px;
  height: 10px;
  box-sizing: border-box;
  border: 2px solid var(--graph-port);
  border-radius: 2px;
  background: var(--graph-node-bg);
  transform: rotate(45deg);
}
.connected .port-pin {
  background: var(--graph-port-connected);
}
.port-button.pending .port-pin,
.input-port.available .port-pin {
  border-color: #7ed1ff;
  background: #347698;
  box-shadow: 0 0 7px #60c7ff99;
}
.input-port.available {
  color: var(--graph-available-port, #8bd7ff);
}
.canvas-help,
.layout-error,
.empty-graph {
  position: absolute;
  pointer-events: none;
  font-size: 12px;
  color: var(--graph-muted);
}
.canvas-help {
  right: 10px;
  bottom: 8px;
  padding: 4px 7px;
  border-radius: 3px;
  background: var(--graph-help-bg);
  pointer-events: auto;
  cursor: help;
}
.layout-error {
  left: 16px;
  top: 16px;
  max-width: 40%;
  color: var(--graph-error, #efbf77);
}
.empty-graph {
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  white-space: nowrap;
}
.connection-status {
  position: absolute;
  z-index: 5;
  left: 50%;
  bottom: 14px;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 16px;
  padding: 6px 10px 6px 15px;
  border: 1px solid #527e9e;
  border-radius: 5px;
  background: var(--graph-status-bg);
  color: var(--graph-status-text);
  font-size: 12px;
  white-space: nowrap;
  cursor: default;
}
@media (hover: hover) and (pointer: fine) {
  .data-pin:hover {
    outline: 2px solid var(--graph-text);
  }
  .graph-context-menu button:hover {
    background: var(--graph-menu-hover);
  }
  .edit-timeline-button:hover {
    background: #996474;
  }
  .entry-item:hover {
    background: var(--graph-row-hover);
  }
  .port-button:hover {
    color: var(--graph-text);
  }
  .port-button:hover .port-pin {
    border-color: #7ed1ff;
    background: #347698;
    box-shadow: 0 0 7px #60c7ff99;
  }
}
@media (max-width: 700px) {
  .node-count {
    display: none;
  }
  .canvas-help {
    max-width: calc(100% - 32px);
    font-size: 10px;
  }
}
</style>
