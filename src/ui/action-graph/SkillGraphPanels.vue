<script setup lang="ts">
import type { ReferenceChoices } from '../definition-editor/fieldInputConfig';
import type { UnwrapNestedRefs } from 'vue';
import { EaButton, EaInput } from '@/design-system';
import ResourceGraphPanels from './ResourceGraphPanels.vue';
import BlackboardPanel from './BlackboardPanel.vue';
import SkillTimelinePanel from './SkillTimelinePanel.vue';
import type { useSkillGraphEditor } from './useSkillGraphEditor';
import type { GraphCanvasView } from './graphCanvasView';
defineProps<{
  referenceChoices?: ReferenceChoices;
  area: 'tools' | 'canvas' | 'inspector' | 'timeline';
  toolTab?: string;
  canvasView?: GraphCanvasView;
  executionNodeId?: string | null;
  resourceKey?: string;
  editor: UnwrapNestedRefs<ReturnType<typeof useSkillGraphEditor>>;
}>();
</script>
<template>
  <aside v-if="area === 'tools'" class="resource-panel">
    <template v-if="!toolTab || toolTab === 'content'">
      <h3>当前技能</h3>
      <EaButton
        class="resource-panel__link"
        :pressed="editor.address.kind === 'main'"
        @click="editor.changeGraph({ kind: 'main' })"
      >
        主图 <small>{{ Object.keys(editor.draft.actionGraph.main.nodes).length }}</small>
      </EaButton>
      <h3 v-if="Object.keys(editor.draft.actionGraph.macros).length > 0">宏</h3>
      <EaButton
        v-for="(macro, id) in editor.draft.actionGraph.macros"
        :key="id"
        class="resource-panel__link"
        :pressed="editor.address.kind === 'macro' && editor.address.macroId === id"
        @click="editor.changeGraph({ kind: 'macro', macroId: id })"
      >
        {{ id }} <small>{{ Object.keys(macro.graph.nodes).length }}</small>
      </EaButton>
      <h3>触发来源</h3>
      <EaButton
        v-for="group in editor.entryGroups"
        :key="group.id"
        class="resource-panel__link"
        :disabled="group.id !== 'timeline' && group.entries.length === 0"
        @click="
          group.id === 'timeline' ? editor.openTimeline() : editor.focusEntry(group.entries[0]!.id)
        "
      >
        {{ group.label }}<small>{{ group.entries.length }} 次调度</small>
      </EaButton>
    </template>
    <BlackboardPanel
      v-if="!toolTab || toolTab === 'variables'"
      :analysis="editor.blackboard"
      :readonly="!editor.editable"
      @drop="(identity, event, readonly) => editor.canvas?.dropVariable(identity, event, readonly)"
      @locate="editor.locateVariable"
    />
    <template v-if="!toolTab || toolTab === 'find'">
      <h3>查找节点</h3>
      <EaInput v-model="editor.query" placeholder="名称、类型或节点 ID" aria-label="查找节点" />
      <p v-if="editor.query" class="muted">{{ editor.searchResults.length }} 个结果</p>
      <EaButton
        class="resource-panel__link"
        v-for="[id, node] in editor.searchResults"
        :key="id"
        @click="editor.focusNode(id)"
      >
        {{ node.action.kind }}<small>{{ id }}</small>
      </EaButton>
    </template>
  </aside>
  <ResourceGraphPanels
    v-else-if="area === 'canvas'"
    area="canvas"
    :editor="editor"
    :readonly="!editor.editable"
    :resource-key="resourceKey ?? ''"
    :canvas-view="canvasView"
    :execution-node-id="executionNodeId"
    @edit-timeline="editor.openTimeline"
  />
  <aside v-else-if="area === 'inspector'" class="inspector-panel">
    <ResourceGraphPanels
      area="inspector"
      :editor="editor"
      :readonly="!editor.editable"
      :resource-key="resourceKey ?? ''"
      :reference-choices="referenceChoices"
    >
      <section v-if="editor.selectedEntry" class="entry-inspector">
        <h3>{{ editor.selectedEntry.label }}</h3>
        <p class="muted">
          每条调度独立调用目标动作。时间和处理顺序在底部编辑，执行目标通过画布接线修改。
        </p>
        <template v-if="editor.selectedEntry.startFrame !== undefined">
          <span>开始：{{ editor.selectedEntry.startFrame }} 帧</span>
          <span
            >结束：{{
              editor.selectedEntry.endFrame === undefined
                ? '未设置'
                : `${editor.selectedEntry.endFrame} 帧`
            }}</span
          >
          <EaButton
            v-if="editor.selectedEntry.id.startsWith('timeline:')"
            size="sm"
            @click="editor.openTimeline"
            >{{ editor.editable ? '编辑时间' : '查看时间' }}</EaButton
          >
        </template>
        <label
          >执行目标<code>{{ editor.selectedEntry.targetId ?? '未连接' }}</code></label
        >
        <EaButton
          size="sm"
          :disabled="editor.selectedEntry.targetId === null || editor.pending"
          @click="editor.focusNode(editor.selectedEntry.targetId)"
          >定位动作</EaButton
        >
      </section>
      <div v-else class="inspector-empty">
        <strong>节点详情</strong>
        <p>选择节点查看参数和执行出口。</p>
        <p>点击输出端口，再点击另一个节点的输入端口，即可连接。</p>
      </div>
    </ResourceGraphPanels>
  </aside>
  <template
    v-else-if="area === 'timeline' && editor.timelineOpen && editor.address.kind === 'main'"
  >
    <div
      class="timeline-resizer ea-resize-handle ea-resize-handle--horizontal"
      role="separator"
      tabindex="0"
      aria-label="调整时间线编辑区高度"
      aria-orientation="horizontal"
      :aria-valuenow="Math.round(editor.visibleTimelineHeight)"
      :aria-valuemin="140"
      :aria-valuemax="Math.max(140, editor.workspaceHeight - 280)"
      :class="{ 'is-active': editor.resizeGesture }"
      @pointerdown="editor.startTimelineResize"
      @pointermove="editor.moveTimelineResize"
      @pointerup="editor.endTimelineResize"
      @pointercancel="editor.cancelTimelineResize"
      @lostpointercapture="editor.cancelTimelineResize"
      @keydown="editor.resizeTimelineByKey"
      @dblclick="editor.timelineHeight = 240"
    />
    <div class="timeline-panel-shell" :style="{ flexBasis: `${editor.visibleTimelineHeight}px` }">
      <SkillTimelinePanel
        :entries="editor.timelineEntries"
        :graph="editor.graph"
        :selected-entry-id="editor.selectedEntryId"
        :readonly="!editor.editable"
        :disabled="editor.nodePending || Boolean(editor.resizeGesture) || editor.saving"
        :select-entry="editor.selectEntry"
        :apply-time="editor.applyTimelineTime"
        @add="editor.addTimelineSchedule"
        @duplicate="editor.duplicateTimelineSchedule"
        @remove="editor.removeTimelineSchedule"
        @reorder="editor.reorderTimelineSchedule"
        @focus-entry="editor.focusEntry"
        @close="editor.closeTimeline"
        @pending="editor.timelinePending = $event"
        @gesture="editor.timelineGesture = $event"
      />
    </div>
  </template>
</template>
<style scoped>
.timeline-panel-shell {
  flex: 0 0 240px;
  min-height: 0;
  border-top: 1px solid var(--ea-border);
}
.timeline-resizer {
  flex: 0 0 6px;
  box-sizing: border-box;
}
.resource-panel,
.inspector-panel {
  min-width: 0;
  overflow: auto;
  background: var(--ea-workbench-panel);
}
.resource-panel {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 12px;
  border-right: 1px solid var(--ea-border);
}
.inspector-panel {
  border-left: 1px solid var(--ea-border);
}
.entry-inspector,
.entry-inspector label {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.entry-inspector {
  padding: 16px;
  font-size: 12px;
}
.entry-inspector p {
  line-height: 1.7;
}
h3 {
  margin: 14px 0 3px;
  font-size: 12px;
  color: var(--ea-fg-muted);
}
.resource-panel__link {
  text-align: left;
  display: flex;
  flex-direction: column;
  gap: 4px;
  align-items: stretch;
  height: auto;
  overflow-wrap: anywhere;
}
.resource-panel small {
  opacity: 0.6;
  font-size: 10px;
}
.resource-panel > :deep(.ea-input) {
  min-width: 0;
  width: 100%;
}
.inspector-empty {
  padding: 20px;
  font-size: 12px;
  line-height: 1.7;
  color: var(--ea-fg-muted);
}
</style>
