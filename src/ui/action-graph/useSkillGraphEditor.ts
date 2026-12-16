import { computed, nextTick, onBeforeUnmount, watch, ref, shallowRef } from 'vue';
import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills';
import { useGraphEditor, type GraphDocument } from './useResourceGraphEditor';
import { nodeName, nodeHelp } from './editorNodeText';
import { useI18n } from 'vue-i18n';
import {
  assertSkillFields,
  addSkillTimelineSchedule,
  duplicateSkillTimelineSchedule,
  editGraphEntries,
  listGraphEntryGroups,
  removeSkillTimelineSchedule,
  moveSkillTimelineSchedule,
} from '../../application/editor/actionGraphEditing';

interface SkillGraphDocument extends GraphDocument<SkillDefinition> {
  readonly busy: () => boolean;
  readonly undo: () => void;
  readonly redo: () => void;
}
export function useSkillGraphEditor(document: SkillGraphDocument) {
  const { t } = useI18n();
  const timelinePending = ref(false);
  const timelineGesture = ref(false);
  const timelineOpen = ref(true);
  const editorRoot = ref<HTMLElement>();
  const workspaceHeight = ref(900);
  const timelineHeight = ref(240);
  const visibleTimelineHeight = computed(() =>
    Math.min(timelineHeight.value, Math.max(140, workspaceHeight.value - 280)),
  );
  const resizeGesture = shallowRef<{
    pointerId: number;
    startY: number;
    height: number;
    capture: HTMLElement;
  } | null>(null);
  let workspaceObserver: ResizeObserver | undefined;
  const saving = computed(document.busy);
  const busy = () => timelineGesture.value || resizeGesture.value !== null || saving.value;
  const { edit, controls: editor } = useGraphEditor(
    {
      ...document,
      editable: () => document.editable() && !saving.value,
      label: () => t('actionGraphEditor.skillScope', { name: document.label() }),
    },
    {
      groups: listGraphEntryGroups,
      connectEntries: (owner, address, ids, targetId) =>
        editGraphEntries(owner, address, ids, { targetId }),
      assertNodeChanges: assertSkillFields,
      busy,
      hasPendingEntry: () => timelinePending.value,
    },
  );
  const {
    draft,
    address,
    graph,
    entryGroups,
    selectedEntryId,
    selectedId,
    nodePending,
    canvas,
    canLeaveFields,
    clearSelection,
  } = editor;
  const timelineEntries = computed(
    () => entryGroups.value.find(group => group.id === 'timeline')?.entries ?? [],
  );
  const pending = computed(() => nodePending.value || timelinePending.value);
  const blocked = computed(() => pending.value || busy());
  const searchResults = computed(() => {
    const text = editor.query.value.trim().toLowerCase();
    if (!text) return [];
    return Object.entries(graph.value.nodes).filter(([id, node]) =>
      `${id} ${nodeName(node.action.kind)} ${nodeHelp(node.action.kind)}`
        .toLowerCase()
        .includes(text),
    );
  });
  function applyTimelineTime(id: string, startFrame: number, endFrame: number | null): boolean {
    if (address.value.kind !== 'main' || nodePending.value || saving.value) return false;
    return edit(skill => editGraphEntries(skill, { kind: 'main' }, [id], { startFrame, endFrame }));
  }
  function openTimeline() {
    if (!canLeaveFields() || address.value.kind !== 'main') return;
    timelineOpen.value = true;
    void nextTick(() => canvas.value?.focusTimeline());
  }
  function closeTimeline() {
    if (canLeaveFields()) timelineOpen.value = false;
  }
  function timelineIndex(id: string): number {
    const match = /^timeline:(\d+)$/.exec(id);
    if (!match) throw new Error('请选择施放时间线中的调度项。');
    return Number(match[1]);
  }
  function editTimelineStructure(
    update: (skill: SkillDefinition) => SkillDefinition,
    selectedIndex: number,
  ) {
    if (address.value.kind !== 'main' || !canLeaveFields()) return;
    if (!edit(update)) return;
    // 调度项以数组下标定位，增删换序后不能沿用旧下标上的待完成连线。
    canvas.value?.cancelConnection();
    selectedId.value = null;
    selectedEntryId.value =
      draft.value.scheduledSequences.length === 0
        ? null
        : `timeline:${Math.min(selectedIndex, draft.value.scheduledSequences.length - 1)}`;
  }
  function addTimelineSchedule(frame: number) {
    editTimelineStructure(
      skill => addSkillTimelineSchedule(skill, frame),
      draft.value.scheduledSequences.length,
    );
  }
  function duplicateTimelineSchedule(id: string) {
    const index = timelineIndex(id);
    editTimelineStructure(skill => duplicateSkillTimelineSchedule(skill, index), index + 1);
  }
  function removeTimelineSchedule(id: string) {
    const index = timelineIndex(id);
    editTimelineStructure(skill => removeSkillTimelineSchedule(skill, index), index);
  }
  function reorderTimelineSchedule(id: string, toIndex: number) {
    editTimelineStructure(
      skill => moveSkillTimelineSchedule(skill, timelineIndex(id), toIndex),
      toIndex,
    );
  }
  function undo() {
    if (!canLeaveFields()) return;
    canvas.value?.cancelConnection();
    document.undo();
    clearSelection();
  }
  function redo() {
    if (!canLeaveFields()) return;
    canvas.value?.cancelConnection();
    document.redo();
    clearSelection();
  }
  function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && resizeGesture.value) {
      event.preventDefault();
      event.stopPropagation();
      cancelTimelineResize();
      return;
    }
    if ((event.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
    if (!(event.ctrlKey || event.metaKey)) return;
    if (event.key.toLowerCase() === 'z') {
      event.preventDefault();
      event.stopPropagation();
      event.shiftKey ? redo() : undo();
    } else if (event.key.toLowerCase() === 'y') {
      event.preventDefault();
      event.stopPropagation();
      redo();
    }
  }
  function startTimelineResize(event: PointerEvent) {
    if (event.button !== 0 || timelineGesture.value || resizeGesture.value !== null || saving.value)
      return;
    const capture = event.currentTarget as HTMLElement;
    event.preventDefault();
    capture.focus({ preventScroll: true });
    capture.setPointerCapture(event.pointerId);
    resizeGesture.value = {
      pointerId: event.pointerId,
      startY: event.clientY,
      height: visibleTimelineHeight.value,
      capture,
    };
  }
  function moveTimelineResize(event: PointerEvent) {
    const drag = resizeGesture.value;
    if (!drag || drag.pointerId !== event.pointerId) return;
    timelineHeight.value = Math.max(
      140,
      Math.min(workspaceHeight.value - 280, drag.height + drag.startY - event.clientY),
    );
  }
  function endTimelineResize(event?: PointerEvent) {
    const drag = resizeGesture.value;
    if (event && drag?.pointerId !== event.pointerId) return;
    resizeGesture.value = null;
    if (drag?.capture.hasPointerCapture(drag.pointerId))
      drag.capture.releasePointerCapture(drag.pointerId);
  }
  function cancelTimelineResize(event?: Event) {
    if (event instanceof PointerEvent && resizeGesture.value?.pointerId !== event.pointerId) return;
    if (resizeGesture.value) timelineHeight.value = resizeGesture.value.height;
    endTimelineResize();
  }
  function resizeTimelineByKey(event: KeyboardEvent) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
    event.preventDefault();
    timelineHeight.value = Math.max(
      140,
      Math.min(
        workspaceHeight.value - 280,
        visibleTimelineHeight.value + (event.key === 'ArrowUp' ? 24 : -24),
      ),
    );
  }
  watch(
    editorRoot,
    root => {
      workspaceObserver?.disconnect();
      if (root) {
        workspaceHeight.value = root.clientHeight;
        workspaceObserver = new ResizeObserver(entries => {
          const height = entries[0]?.contentRect.height;
          if (height !== undefined) workspaceHeight.value = height;
        });
        workspaceObserver.observe(root);
      }
    },
    { flush: 'post' },
  );
  window.addEventListener('blur', cancelTimelineResize);
  onBeforeUnmount(() => {
    cancelTimelineResize();
    workspaceObserver?.disconnect();
    window.removeEventListener('blur', cancelTimelineResize);
  });
  watch(document.identity, () => {
    cancelTimelineResize();
    timelinePending.value = timelineGesture.value = false;
  });
  return {
    ...editor,
    timelinePending,
    timelineGesture,
    timelineOpen,
    editorRoot,
    workspaceHeight,
    timelineHeight,
    visibleTimelineHeight,
    resizeGesture,
    timelineEntries,
    pending,
    blocked,
    saving,
    searchResults,
    applyTimelineTime,
    openTimeline,
    closeTimeline,
    addTimelineSchedule,
    duplicateTimelineSchedule,
    removeTimelineSchedule,
    reorderTimelineSchedule,
    undo,
    redo,
    onKeydown,
    startTimelineResize,
    moveTimelineResize,
    endTimelineResize,
    cancelTimelineResize,
    resizeTimelineByKey,
  };
}
