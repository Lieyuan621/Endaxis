import { computed, nextTick, ref, toRaw, type Ref } from 'vue';
import { useI18n } from 'vue-i18n';
import type {
  ActionGraphDefinition,
  ActionGraphStep,
} from '../../../packages/game-data-contract/src/actionGraph';
import { nextGraphNodeId } from '../../application/editor/graphDataInputEditing';
import { listDataInputs, dataNodeInputs } from '../../core/action-graph/actionGraphDataNodes';
import type { EditorSelectionState } from '../editor/editorSelection';
import type ActionGraphCanvas from './ActionGraphCanvas.vue';
import { nodeName } from './editorNodeText';
import type { GraphInteractionSnapshot } from './graphInteractionSnapshot';
import { listNodeCreations, nodeCreationGroup } from './nodeCreation';
import { actionNodeTitle } from './nodePresentation';
import type { useGraphVariables } from './useGraphVariables';

type Point = { x: number; y: number };
interface GraphNodeEditor {
  graph: Readonly<Ref<ActionGraphDefinition>>;
  interactionScope: Readonly<Ref<string>>;
  selection: EditorSelectionState;
  variables: ReturnType<typeof useGraphVariables>;
  error: Ref<string>;
  canLeaveFields(): boolean;
  editGraph(update: (graph: ActionGraphDefinition) => ActionGraphDefinition): boolean;
  addAction(id: string, action: ActionGraphStep): boolean;
}

/** 技能与资源共用节点交互。宿主负责把图写回所属文档，并完成校验和撤销记录。 */
export function useGraphNodes(editor: GraphNodeEditor) {
  const { graph, interactionScope, selection, variables, error, canLeaveFields } = editor;
  const { selectedId, selectedDataId, selectedEntryId, selectedConnection } = selection;
  const { t } = useI18n({ useScope: 'global' });
  const canvas = ref<InstanceType<typeof ActionGraphCanvas>>();
  const selectedNode = computed(() =>
    selectedId.value !== null && Object.hasOwn(graph.value.nodes, selectedId.value)
      ? graph.value.nodes[selectedId.value]
      : undefined,
  );
  const selectedData = computed(() =>
    selectedDataId.value !== null &&
    Object.hasOwn(graph.value.dataNodes ?? {}, selectedDataId.value)
      ? graph.value.dataNodes?.[selectedDataId.value]
      : undefined,
  );

  // 应用检查器里的草稿可能重排数组。旧路径只能用于同一文档、同一宏的原始图。
  function canUseGraphSnapshot(
    expected: GraphInteractionSnapshot = { value: graph.value, scope: interactionScope.value },
  ): boolean {
    if (!canLeaveFields()) return false;
    if (
      toRaw(expected.value) !== toRaw(graph.value) ||
      (expected.scope !== undefined && expected.scope !== interactionScope.value)
    ) {
      error.value = t('graphDataInput.ownerChanged');
      return false;
    }
    return true;
  }

  function selectNode(id: string) {
    if (!canLeaveFields()) return false;
    selectedId.value = id;
    error.value = '';
    return true;
  }
  function selectData(id: string) {
    if (!canLeaveFields()) return false;
    selectedDataId.value = id;
    error.value = '';
    return true;
  }
  function selectEntry(id: string) {
    if (selectedEntryId.value === id) return true;
    if (!canLeaveFields()) return false;
    selectedEntryId.value = id;
    error.value = '';
    return true;
  }
  function selectConnection(nodeId: string | null, entryId: string | null, targetId: string) {
    if (canLeaveFields()) selectedConnection.value = { nodeId, entryId, targetId };
  }
  function clearSelection() {
    if (canLeaveFields()) selection.clear();
  }
  function nodeLabel(id: string) {
    const node = Object.hasOwn(graph.value.nodes, id) ? graph.value.nodes[id] : undefined;
    return node ? actionNodeTitle(node.action.kind) : id;
  }
  async function focusEntry(id: string) {
    if (!selectEntry(id)) return;
    await nextTick();
    if (selectedEntryId.value === id) canvas.value?.focusEntry(id);
  }
  async function focusNode(id: string | null) {
    if (id === null || !selectNode(id)) return;
    await nextTick();
    if (selectedId.value === id) canvas.value?.focusNode(id);
  }
  async function locateVariable(id: string, data: boolean) {
    if (!data) return focusNode(id);
    if (!selectData(id)) return;
    await nextTick();
    if (selectedDataId.value === id) canvas.value?.focusData(id);
  }

  function applyData(expression: unknown): boolean {
    const id = selectedDataId.value;
    const node = selectedData.value;
    if (!id || !node) return false;
    return editor.editGraph(current => ({
      ...current,
      dataNodes: {
        ...current.dataNodes,
        [id]: { ...node, expression } as typeof node,
      },
    }));
  }
  function removeData(id: string) {
    if (!canLeaveFields() || !Object.hasOwn(graph.value.dataNodes ?? {}, id)) return;
    const changed = editor.editGraph(current => {
      const used =
        Object.values(current.nodes).some(node =>
          listDataInputs(node.action).some(input => input.source === id),
        ) ||
        Object.values(current.dataNodes ?? {}).some(node =>
          dataNodeInputs(node).some(input => input.source === id),
        );
      if (used) throw new Error(t('definitionEditor.dataNodeStillConnected'));
      const dataNodes = { ...current.dataNodes };
      delete dataNodes[id];
      return { ...current, dataNodes };
    });
    if (changed) selection.clear();
  }
  function connectData(
    owner: 'action' | 'data',
    id: string,
    path: readonly string[],
    source: string | null,
    constant?: number | boolean | string,
    expectedGraph?: GraphInteractionSnapshot,
  ): boolean {
    if (!canUseGraphSnapshot(expectedGraph)) return false;
    return editor.editGraph(current =>
      variables.connectData(current, owner, id, path, source, constant),
    );
  }

  const creations = computed(listNodeCreations);
  const creationItems = computed(() =>
    creations.value.map(item => ({
      key: item.key,
      label: nodeName(item.kind),
      group: t('actionGraphEditor.nodeGroups.' + nodeCreationGroup(item)),
    })),
  );
  function placeNode(id: string, data: boolean, point: Point) {
    const selected = data ? selectedDataId : selectedId;
    selected.value = id;
    const scope = interactionScope.value;
    void nextTick(() => {
      if (scope === interactionScope.value && selected.value === id)
        canvas.value?.placeNode(id, data, point);
    });
  }
  function createNode(key: string, point: Point) {
    if (!canLeaveFields()) return;
    const item = creations.value.find(item => item.key === key);
    if (!item) return;
    const data = item.category !== 'action';
    const id = nextGraphNodeId(graph.value, data ? 'data' : 'action');
    const changed =
      item.category === 'action'
        ? editor.addAction(id, structuredClone(item.action))
        : editor.editGraph(current => ({
            ...current,
            dataNodes: { ...current.dataNodes, [id]: structuredClone(item.data) },
          }));
    if (changed) placeNode(id, data, point);
  }
  function dropVariable(
    identity: string,
    write: boolean,
    point: Point,
    target?: {
      owner: 'action' | 'data';
      id: string;
      path: readonly string[];
      graph?: GraphInteractionSnapshot;
    },
  ) {
    if (!canUseGraphSnapshot(target?.graph)) return;
    const variable = variables.resolve(identity);
    if (!variable) return;
    let id = '';
    const changed = editor.editGraph(current => {
      const created = variables.createNode(current, variable, write, target);
      id = created.id;
      return created.graph;
    });
    if (changed) placeNode(id, !write, point);
  }

  return {
    canvas,
    selectedNode,
    selectedData,
    selectNode,
    selectData,
    selectEntry,
    selectConnection,
    clearSelection,
    nodeLabel,
    focusNode,
    focusEntry,
    locateVariable,
    applyData,
    removeData,
    connectData,
    creationItems,
    createNode,
    dropVariable,
    canUseGraphSnapshot,
  };
}
