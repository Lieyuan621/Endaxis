<script setup lang="ts">
import type { ReferenceChoices } from '../definition-editor/fieldInputConfig';
import type { GraphEntryGroup } from '../../application/editor/actionGraphEditing';
import { provide, type UnwrapNestedRefs } from 'vue';
import { blackboardNavigationKey } from '../field-editor/blackboardFieldContext';
import { useI18n } from 'vue-i18n';
import ActionGraphCanvas from './ActionGraphCanvas.vue';
import ActionNodeInspector from './ActionNodeInspector.vue';
import DataNodeInspector from './DataNodeInspector.vue';
import GraphConnectionInspector from './GraphConnectionInspector.vue';
import EditorInspector from '../editor/EditorInspector.vue';
import type { useResourceGraphEditor } from './useResourceGraphEditor';
import type { GraphCanvasView } from './graphCanvasView';
const props = defineProps<{
  referenceChoices?: ReferenceChoices;
  area: 'canvas' | 'inspector';
  editor: UnwrapNestedRefs<ReturnType<typeof useResourceGraphEditor>>;
  readonly: boolean;
  resourceKey: string;
  label?: string;
  identity?: string;
  canvasView?: GraphCanvasView;
  executionNodeId?: string | null;
  executionEntries?: readonly GraphEntryGroup[];
}>();
const emit = defineEmits<{ editTimeline: [] }>();
const { t } = useI18n();
provide(blackboardNavigationKey, target => {
  void props.editor.locateVariable(target.id, target.owner === 'data');
});
</script>
<template>
  <ActionGraphCanvas
    v-if="area === 'canvas'"
    :view="canvasView"
    :execution-node-id="executionNodeId"
    :ref="value => (editor.canvas = value as InstanceType<typeof ActionGraphCanvas>)"
    :key="`${resourceKey}:${editor.graphKey}`"
    :graph="editor.graph"
    :graph-scope="editor.interactionScope"
    :readonly="readonly"
    :creation-items="editor.creationItems"
    :selected-id="editor.selectedId"
    :selected-data-id="editor.selectedDataId"
    :selected-entry-id="editor.selectedEntryId"
    :entry-groups="executionEntries ?? editor.entryGroups"
    :presentation="editor.graphPresentation"
    :before-interaction="editor.canLeaveFields"
    @create-node="editor.createNode"
    @select="editor.selectNode"
    @select-data="editor.selectData"
    @select-entry="editor.selectEntry"
    @clear-selection="editor.clearSelection"
    @remove-node="editor.removeNode"
    @remove-data="editor.removeData"
    @disconnect-input="editor.disconnectInput"
    @connect-data="
      (owner, id, path, source, snapshot) =>
        editor.connectData(owner, id, path, source, undefined, snapshot)
    "
    @constant-data="
      (kind, id, path, value, snapshot) => editor.connectData(kind, id, path, null, value, snapshot)
    "
    @change-presentation="editor.changePresentation"
    @open-node="editor.openNode"
    @select-connection="editor.selectConnection"
    @drop-variable="editor.dropVariable"
    @connect="editor.connect"
    @connect-entry="editor.connectEntry"
    @edit-timeline="emit('editTimeline')"
  >
    <template #world-overlay="overlay"><slot name="world-overlay" v-bind="overlay" /></template>
  </ActionGraphCanvas>
  <fieldset v-else class="ap-graph-inspector">
    <DataNodeInspector
      :reference-choices="referenceChoices"
      :blackboard-context="editor.blackboardContext"
      :graph="editor.graph"
      :graph-scope="editor.interactionScope"
      :readonly="readonly"
      v-if="editor.selectedData && editor.selectedDataId"
      :key="`${resourceKey}:${editor.graphKey}:${editor.selectedDataId}`"
      :ref="value => (editor.dataInspector = value as InstanceType<typeof DataNodeInspector>)"
      :node="editor.selectedData"
      :node-id="editor.selectedDataId"
      :scopes="editor.selectedScopes"
      :scope-warnings="editor.scopeWarnings"
      :variable-keys="editor.variableKeys"
      :apply="editor.applyData"
      @change-data="
        (path, source, constant, snapshot, id) =>
          editor.connectData('data', id, path, source, constant, snapshot)
      "
      @locate-data="id => editor.locateVariable(id, true)"
      @pending="editor.nodePending = $event"
    />
    <ActionNodeInspector
      :reference-choices="referenceChoices"
      :blackboard-context="editor.blackboardContext"
      :graph="editor.graph"
      :graph-scope="editor.interactionScope"
      :readonly="readonly"
      v-else-if="editor.selectedNode && editor.selectedId"
      :key="`${resourceKey}:${editor.graphKey}:${editor.selectedId}`"
      :ref="value => (editor.inspector = value as InstanceType<typeof ActionNodeInspector>)"
      :node="editor.selectedNode"
      :node-id="editor.selectedId"
      :scopes="editor.selectedScopes"
      :scope-warnings="editor.scopeWarnings"
      :apply-action="editor.applyAction"
      @change-data="
        (path, source, constant, snapshot, id) =>
          editor.connectData('action', id, path, source, constant, snapshot)
      "
      @locate-data="id => editor.locateVariable(id, true)"
      @pending="editor.nodePending = $event"
      @open-macro="editor.changeGraph({ kind: 'macro', macroId: $event })"
    />
    <GraphConnectionInspector
      v-else-if="editor.selectedConnection"
      :source="
        editor.selectedConnection.nodeId === null
          ? (editor.entries.find(entry => entry.id === editor.selectedConnection!.entryId)?.label ??
            editor.selectedConnection.entryId ??
            '')
          : editor.nodeLabel(editor.selectedConnection.nodeId)
      "
      :target="editor.nodeLabel(editor.selectedConnection.targetId)"
      @locate-source="
        editor.selectedConnection!.nodeId !== null
          ? editor.focusNode(editor.selectedConnection!.nodeId)
          : editor.focusEntry(editor.selectedConnection!.entryId!)
      "
      @locate-target="editor.focusNode(editor.selectedConnection!.targetId)"
    />
    <slot v-else>
      <EditorInspector :title="label ?? ''" :identity="identity">
        <p>{{ editor.selectedEntry?.label ?? t('assetWorkspace.workspace.selectionHint') }}</p>
      </EditorInspector>
    </slot>
  </fieldset>
</template>
<style scoped>
.ap-graph-inspector {
  border: 0;
  padding: 0;
  margin: 0;
  min-width: 0;
}
</style>
