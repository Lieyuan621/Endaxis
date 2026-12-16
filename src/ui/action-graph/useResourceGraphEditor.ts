import type { GraphInteractionSnapshot } from './graphInteractionSnapshot';
import { computed, ref, shallowRef, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import {
  resourceEditorSelection,
  resourceGraphAddress,
  type ResourceEditorView,
} from '../editor/resourceEditorView';
import type { GraphEntryGroup } from '../../application/editor/actionGraphEditing';
import {
  addResourceNode,
  connectResourceEntries,
  connectResourceNode,
  listResourceGraphEntries,
  disconnectResourceInput,
  replaceResourceNodeAction,
  resourceGraph,
  updateResourceGraph,
  type ActionGraphAddress,
  type ActionGraphResourceOwner,
} from '../../application/editor/actionGraphResourceEditing';
import { sameDocumentValue } from '../../core/sameDocumentValue';
import { freezeGraphDocument } from '../../application/editor/immutableGraphDocument';
import { useGraphVariables } from './useGraphVariables';
import { blackboardScopeWarnings } from '../../application/editor/graphBlackboard';
import {
  type GraphPresentation,
  type SkillGraphPresentation,
} from '../../core/project/graphPresentation';
import { useGraphNodes } from './useGraphNodes';
import ActionNodeInspector from './ActionNodeInspector.vue';
import DataNodeInspector from './DataNodeInspector.vue';

/** 文档由宿主持有；控制器只管理图中的选择和手势，不复制资源、不建立保存或撤销历史。 */
export interface GraphDocument<T extends ActionGraphResourceOwner> {
  readonly view: () => ResourceEditorView;
  readonly owner: () => T;
  readonly editable: () => boolean;
  readonly presentation: () => SkillGraphPresentation | undefined;
  readonly identity: () => string;
  readonly label: () => string;
  readonly change: (change: (owner: T) => T, presentation?: SkillGraphPresentation) => void;
}

interface GraphHost<T extends ActionGraphResourceOwner> {
  groups: (owner: T, address: ActionGraphAddress) => readonly GraphEntryGroup[];
  connectEntries: (
    owner: T,
    address: ActionGraphAddress,
    ids: readonly string[],
    target: string | null,
  ) => T;
  assertNodeChanges?: (owner: T) => void;
  busy?: () => boolean;
  hasPendingEntry?: () => boolean;
}

export function useResourceGraphEditor(document: GraphDocument<ActionGraphResourceOwner>) {
  const { t } = useI18n({ useScope: 'global' });
  return useGraphEditor(document, {
    groups: (owner, address) => [
      {
        id: address.kind === 'main' ? 'resource' : 'macro',
        label: address.kind === 'main' ? t('definitionEditor.graphEntries') : address.macroId,
        entries: listResourceGraphEntries(owner, address),
      },
    ],
    connectEntries: connectResourceEntries,
  }).controls;
}

export function useGraphEditor<T extends ActionGraphResourceOwner>(
  document: GraphDocument<T>,
  host: GraphHost<T>,
) {
  const editable = computed(document.editable);
  const { t } = useI18n({ useScope: 'global' });
  const draft = computed(document.owner);
  const automaticPresentation = shallowRef<SkillGraphPresentation>({});
  const presentation = computed(() => ({
    ...automaticPresentation.value,
    ...document.presentation(),
    macros: { ...automaticPresentation.value.macros, ...document.presentation()?.macros },
  }));
  const address = resourceGraphAddress(document.view);
  const selection = resourceEditorSelection(document.view);
  const { selectedId, selectedDataId, selectedEntryId, selectedConnection } = selection;
  const nodePending = ref(false);
  const query = ref('');
  const error = ref('');
  const graph = computed(() => resourceGraph(draft.value, address.value));
  const graphKey = computed(() =>
    address.value.kind === 'main' ? 'main' : `macro:${address.value.macroId}`,
  );
  const graphPresentation = computed(() =>
    address.value.kind === 'main'
      ? presentation.value.main
      : presentation.value.macros?.[address.value.macroId],
  );
  const entryGroups = computed(() => host.groups(draft.value, address.value));
  const entries = computed(() => entryGroups.value.flatMap(group => group.entries));
  const selectedEntry = computed(() =>
    entries.value.find(entry => entry.id === selectedEntryId.value),
  );

  const variables = useGraphVariables({
    graph: () => graph.value,
    roots: () => entries.value.flatMap(entry => (entry.targetId === null ? [] : [entry.targetId])),
    parameters: () =>
      address.value.kind === 'macro'
        ? (draft.value.actionGraph.macros[address.value.macroId]?.parameters ?? [])
        : [],
    initial: () => (address.value.kind === 'main' ? (draft.value.blackboard ?? {}) : {}),
    label: () =>
      address.value.kind === 'main'
        ? document.label()
        : t('actionGraphEditor.macroScope', { name: address.value.macroId }),
    selection,
  });
  const { analysis: blackboard, selectedScopes, variableKeys, blackboardContext } = variables;
  const scopeWarnings = computed(() => blackboardScopeWarnings(blackboard.value));
  const interactionScope = computed(() => JSON.stringify([document.identity(), graphKey.value]));
  const { canUseGraphSnapshot, ...nodeEditor } = useGraphNodes({
    graph,
    interactionScope,
    selection,
    variables,
    error,
    canLeaveFields,
    editGraph: update =>
      editNodes(owner =>
        updateResourceGraph(owner, address.value, graph => update(freezeGraphDocument(graph))),
      ),
    addAction: (id, action) =>
      editNodes(owner => addResourceNode(owner, address.value, id, action)),
  });
  const { selectNode } = nodeEditor;
  const inspector = ref<InstanceType<typeof ActionNodeInspector>>();
  const dataInspector = ref<InstanceType<typeof DataNodeInspector>>();
  function canLeaveFields(): boolean {
    if (host.busy?.()) return false;
    const inspectorRef = selectedDataId.value ? dataInspector : inspector;
    if ((!nodePending.value || inspectorRef.value?.apply()) && !host.hasPendingEntry?.())
      return true;
    error.value = t('definitionEditor.applyFieldsFirst');
    return false;
  }

  function edit(change: (owner: T) => T): boolean {
    if (!editable.value) return false;
    try {
      const next = change(draft.value);
      if (next !== draft.value) {
        document.change(() => next);
        selectedConnection.value = null;
      }
      error.value = '';
      return true;
    } catch (cause) {
      error.value = cause instanceof Error ? cause.message : String(cause);
      return false;
    }
  }
  function editNodes(change: (owner: T) => T) {
    return edit(owner => {
      const next = change(owner);
      if (next !== owner) host.assertNodeChanges?.(next);
      return next;
    });
  }
  function changeGraph(next: ActionGraphAddress) {
    if (!canLeaveFields()) return false;
    error.value = '';
    query.value = '';
    address.value = next;
    selection.clear();
    return true;
  }
  function openNode(id: string): void {
    if (!Object.hasOwn(graph.value.nodes, id)) return;
    const node = graph.value.nodes[id];
    if (node?.action.kind === 'callMacro')
      changeGraph({ kind: 'macro', macroId: node.action.macroId });
    else selectNode(id);
  }
  function applyAction(action: unknown): boolean {
    const id = selectedId.value;
    return (
      id !== null && editNodes(owner => replaceResourceNodeAction(owner, address.value, id, action))
    );
  }
  function removeNode(id: string): void {
    if (
      canLeaveFields() &&
      editNodes(owner => disconnectResourceInput(owner, address.value, id, 'removeNode'))
    )
      selection.clear();
  }
  function connect(
    nodeId: string,
    path: readonly string[],
    target: string | null,
    expectedGraph?: GraphInteractionSnapshot,
    sourceOwner: 'action' | 'data' = 'action',
  ): boolean {
    if (!canUseGraphSnapshot(expectedGraph)) return false;
    return editNodes(owner =>
      connectResourceNode(owner, address.value, nodeId, path, target, sourceOwner),
    );
  }
  function connectEntry(
    ids: readonly string[],
    target: string | null,
    expectedGraph?: GraphInteractionSnapshot,
  ): boolean {
    if (!canUseGraphSnapshot(expectedGraph)) return false;
    return edit(owner => host.connectEntries(owner, address.value, ids, target));
  }
  function disconnectInput(id: string, expectedGraph?: GraphInteractionSnapshot): void {
    if (!canUseGraphSnapshot(expectedGraph)) return;
    editNodes(owner => disconnectResourceInput(owner, address.value, id));
  }
  function changePresentation(next: GraphPresentation, userEdit: boolean): void {
    if (userEdit && !editable.value) return;
    if (sameDocumentValue(graphPresentation.value, next)) return;
    const updated = freezeGraphDocument(
      address.value.kind === 'main'
        ? { ...presentation.value, main: next }
        : {
            ...presentation.value,
            macros: { ...presentation.value.macros, [address.value.macroId]: next },
          },
    );
    if (userEdit) document.change(owner => owner, updated);
    else automaticPresentation.value = updated;
  }

  watch(document.identity, () => {
    nodePending.value = false;
    query.value = error.value = '';
    automaticPresentation.value = {};
  });
  return {
    edit,
    controls: {
      ...nodeEditor,
      draft,
      editable,
      selectedEntry,
      address,
      graph,
      graphKey,
      interactionScope,
      graphPresentation,
      entries,
      entryGroups,
      selectedId,
      selectedDataId,
      selectedEntryId,
      selectedConnection,
      blackboard,
      selectedScopes,
      variableKeys,
      blackboardContext,
      scopeWarnings,
      inspector,
      dataInspector,
      query,
      nodePending,
      error,
      canLeaveFields,
      applyAction,
      changeGraph,
      openNode,
      removeNode,
      connect,
      connectEntry,
      disconnectInput,
      changePresentation,
    },
  };
}
