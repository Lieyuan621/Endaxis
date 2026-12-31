import { nextTick, onScopeDispose, shallowRef, type Ref } from 'vue';
import type { ScenarioDocument } from '../../../core/project/schema';
import type { InteractionSession } from '../../interaction/interactionSession';
import type { TimelineActionSelection } from './timelineActionSelection';
import {
  moveTimelineItems,
  planTimelineItemMove,
  type TimelineItem,
  type TimelineMovePlan,
} from './timelineItems';
import { passedTimelineDragThreshold } from './timelineDragThreshold';
import {
  useTimelineViewportDrag,
  type TimelineViewportDragOptions,
} from './useTimelineViewportDrag';
import { snapTimelineFrame } from './timelineSnap';

interface MoveGesture {
  readonly pointerKey: string;
  readonly baseScenario: ScenarioDocument;
  readonly plan: TimelineMovePlan;
  readonly resolveDelta?: (delta: number) => number | null;
  readonly grabOffset: number;
  readonly anchorFrame: number;
  readonly initialX: number;
  readonly initialY: number;
  readonly delta: number;
  readonly dragStarted: boolean;
  readonly committed: boolean;
}
interface Options extends TimelineViewportDragOptions {
  readonly readOnly: Readonly<Ref<boolean>>;
  readonly scenario: Ref<ScenarioDocument>;
  readonly items: Readonly<Ref<ReadonlyMap<string, TimelineItem>>>;
  readonly selection: Readonly<Ref<TimelineActionSelection>>;
  readonly applySelection: (selection: TimelineActionSelection) => void;
  readonly pointerFrame: (laneX: number) => number;
  readonly snapFrames: Readonly<Ref<number>>;
  readonly commit: (name: string, command: (s: ScenarioDocument) => ScenarioDocument) => boolean;
  readonly simulate: () => Promise<boolean>;
  readonly blocked: () => void;
  readonly prepareDelta?: (plan: TimelineMovePlan) => (delta: number) => number | null;
  readonly dropped?: (event: PointerEvent, items: readonly TimelineItem[]) => void;
}

const MOVE_OWNER = 'timeline-item-move';

export function activeTimelineItemMove(session: InteractionSession) {
  const current = session.current;
  return current?.owner === MOVE_OWNER ? current : null;
}

/** 所有可编辑对象共用一次指针会话、整体预览和一次历史提交。 */
export function useTimelineItemMove(options: Options) {
  const gesture = shallowRef<MoveGesture | null>(null);
  const drag = useTimelineViewportDrag(MOVE_OWNER, options);
  let suppressedClick: string | null = null;

  function pointerFrame(x: number) {
    return options.pointerFrame(x - drag.area.left + drag.area.scrollLeft);
  }

  function cancel() {
    const current = gesture.value;
    gesture.value = null;
    drag.cancel();
    if (current && !current.committed) options.scenario.value = current.baseScenario;
  }
  function discard() {
    gesture.value = null;
    drag.cancel();
    suppressedClick = null;
  }
  function update({ clientX: x, clientY: y }: PointerEvent): boolean {
    const current = gesture.value;
    if (!current || current.committed) return false;
    if (
      !current.dragStarted &&
      !passedTimelineDragThreshold(current.initialX, current.initialY, x, y)
    )
      return false;
    const frame = snapTimelineFrame(
      pointerFrame(x) - current.grabOffset,
      options.snapFrames.value,
      current.anchorFrame + current.plan.maximumDelta,
      current.anchorFrame + current.plan.minimumDelta,
    );
    const requested = frame - current.anchorFrame;
    const delta = current.resolveDelta ? current.resolveDelta(requested) : requested;
    if (delta === null || (current.dragStarted && delta === current.delta))
      return current.dragStarted;
    const result = moveTimelineItems(current.baseScenario, current.plan, delta);
    gesture.value = { ...current, delta: result.delta, dragStarted: true };
    if (result.delta !== current.delta) options.scenario.value = result.scenario;
    return true;
  }
  async function finish(event: PointerEvent) {
    update(event);
    const current = gesture.value;
    if (!current) return;
    const final = options.scenario.value;
    if (!current.dragStarted) {
      gesture.value = null;
      return;
    }
    suppressedClick = current.pointerKey;
    setTimeout(() => {
      if (suppressedClick === current.pointerKey) suppressedClick = null;
    }, 0);
    const settling = { ...current, committed: true };
    gesture.value = settling;
    try {
      // 编辑会话持有原文档，提交最终预览无需先广播原位置；失败才回滚。
      let committed: boolean;
      try {
        committed = options.commit('moveTimelineItems', () => final);
      } catch (error) {
        options.scenario.value = current.baseScenario;
        throw error;
      }
      if (committed) options.dropped?.(event, current.plan.items);
      else options.scenario.value = current.baseScenario;
      await nextTick();
      await options.simulate();
    } finally {
      if (gesture.value === settling) gesture.value = null;
    }
  }
  function begin(event: PointerEvent, key: string) {
    if (options.readOnly.value || event.button !== 0 || options.interactionSession.current !== null)
      return;
    const item = options.items.value.get(key);
    if (!item) return;
    event.preventDefault();
    event.stopPropagation();
    // 修饰键点击只切换选择，不在按下时抢先改变选区。
    if (event.ctrlKey || event.metaKey) return;
    const selected = options.selection.value.selectedIds;
    const keys = selected.has(key) ? selected : new Set([key]);
    options.applySelection({ selectedIds: keys, primaryId: key });
    const plan = planTimelineItemMove(options.items.value, keys);
    if (!plan) {
      options.blocked();
      return;
    }
    const anchor = options.items.value.get(item.moveAnchor)!;
    const end = (release?: PointerEvent) => {
      if (!release) return cancel();
      const ending = gesture.value;
      void finish(release).catch(error => {
        if (gesture.value === ending) cancel();
        console.error(error);
      });
    };
    if (!drag.begin(event, update, end)) return;
    gesture.value = {
      pointerKey: key,
      baseScenario: options.scenario.value,
      plan,
      // 整次拖动使用按下时的演出区间，避免中途发布的模拟反过来改变吸附位置。
      resolveDelta: options.prepareDelta?.(plan),
      anchorFrame: anchor.frame!,
      grabOffset: pointerFrame(event.clientX) - anchor.frame!,
      initialX: event.clientX,
      initialY: event.clientY,
      delta: 0,
      dragStarted: false,
      committed: false,
    };
  }
  function consumeClick(key: string) {
    if (suppressedClick !== key) return false;
    suppressedClick = null;
    return true;
  }
  onScopeDispose(cancel);
  return { gesture, begin, cancel, discard, consumeClick, refreshViewport: drag.refreshViewport };
}
