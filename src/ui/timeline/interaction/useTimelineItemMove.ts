import { usePointerDrag } from '../../interaction/usePointerDrag';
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
import { projectTimelineEdgeAutoScrollDelta } from './timelineEdgeAutoScroll';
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
  latestX: number;
  latestY: number;
  readonly delta: number;
  readonly dragStarted: boolean;
  readonly committed: boolean;
}
interface Options {
  readonly readOnly: Readonly<Ref<boolean>>;
  readonly scenario: Ref<ScenarioDocument>;
  readonly items: Readonly<Ref<ReadonlyMap<string, TimelineItem>>>;
  readonly selection: Readonly<Ref<TimelineActionSelection>>;
  readonly applySelection: (selection: TimelineActionSelection) => void;
  readonly interactionSession: InteractionSession;
  readonly viewport: Ref<HTMLElement | null>;
  readonly pointerFrame: (laneX: number) => number;
  readonly snapFrames: Readonly<Ref<number>>;
  readonly headerWidth: number;
  readonly rulerHeight: number;
  readonly verticalAutoScroll: () => boolean;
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
  const drag = usePointerDrag(MOVE_OWNER, options.interactionSession);
  let animation: number | null = null;
  let suppressedClick: string | null = null;
  let bounds: DOMRect | undefined;
  let scrollLeft = 0;

  // 同一次拖动的指针移动只换算坐标，避免在更新预览后同步读取布局。
  function measureViewport() {
    const viewport = options.viewport.value;
    bounds = viewport?.getBoundingClientRect();
    scrollLeft = viewport?.scrollLeft ?? 0;
  }
  function refreshViewport() {
    if (gesture.value && !gesture.value.committed) measureViewport();
  }
  function pointerFrame(x: number) {
    return options.pointerFrame(x - (bounds?.left ?? 0) + scrollLeft - options.headerWidth);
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
  function update(x: number, y: number) {
    const current = gesture.value;
    if (!current || current.committed) return;
    current.latestX = x;
    current.latestY = y;
    if (
      !current.dragStarted &&
      !passedTimelineDragThreshold(current.initialX, current.initialY, x, y)
    )
      return;
    const frame = snapTimelineFrame(
      pointerFrame(x) - current.grabOffset,
      options.snapFrames.value,
      current.anchorFrame + current.plan.maximumDelta,
      current.anchorFrame + current.plan.minimumDelta,
    );
    const requested = frame - current.anchorFrame;
    const delta = current.resolveDelta ? current.resolveDelta(requested) : requested;
    if (delta === null || (current.dragStarted && delta === current.delta)) return;
    const result = moveTimelineItems(current.baseScenario, current.plan, delta);
    gesture.value = { ...current, delta: result.delta, dragStarted: true };
    if (result.delta !== current.delta) options.scenario.value = result.scenario;
  }
  function edgeDelta(current: MoveGesture) {
    if (!bounds) return null;
    const delta = projectTimelineEdgeAutoScrollDelta({
      pointerX: current.latestX,
      pointerY: current.latestY,
      left: bounds.left + options.headerWidth,
      right: bounds.right,
      top: bounds.top + options.rulerHeight,
      bottom: bounds.bottom,
    });
    const y = options.verticalAutoScroll() ? delta.y : 0;
    return delta.x || y ? { x: delta.x, y } : null;
  }
  function scroll() {
    animation = null;
    const current = gesture.value;
    const viewport = options.viewport.value;
    if (!current?.dragStarted || current.committed || !viewport) return;
    const delta = edgeDelta(current);
    if (!delta) return;
    const left = viewport.scrollLeft;
    const top = viewport.scrollTop;
    if (delta.x) viewport.scrollLeft = left + delta.x;
    if (delta.y) viewport.scrollTop = top + delta.y;
    scrollLeft = viewport.scrollLeft;
    if (left === scrollLeft && top === viewport.scrollTop) return;
    try {
      update(current.latestX, current.latestY);
    } catch (error) {
      cancel();
      throw error;
    }
    animation = requestAnimationFrame(scroll);
  }
  async function finish(event: PointerEvent) {
    if (!gesture.value) return;
    // 滚轮和松手可能发生在浏览器派发 scroll 或 resize 之前。
    measureViewport();
    update(event.clientX, event.clientY);
    const current = gesture.value!;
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
    const viewport = options.viewport.value;
    const onScroll = (e: Event) => {
      if (!viewport) return;
      const target = e.target;
      if (target === viewport) scrollLeft = viewport.scrollLeft;
      else if (target === document || (target instanceof Element && target.contains(viewport)))
        measureViewport();
    };
    const onCaptureLost = (lost: PointerEvent) => {
      // 忽略触屏从技能块转交给视口时，由技能块冒泡的捕获丢失。
      if (lost.target === viewport && lost.pointerId === event.pointerId) drag.cancel();
    };
    const move = (next: PointerEvent) => {
      update(next.clientX, next.clientY);
      if (!gesture.value?.dragStarted) return;
      if (!viewport?.hasPointerCapture(event.pointerId))
        viewport?.setPointerCapture(event.pointerId);
      if (animation === null && edgeDelta(gesture.value)) animation = requestAnimationFrame(scroll);
    };
    const end = (release?: PointerEvent) => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', measureViewport);
      viewport?.removeEventListener('lostpointercapture', onCaptureLost);
      if (viewport?.hasPointerCapture(event.pointerId))
        viewport.releasePointerCapture(event.pointerId);
      if (animation !== null) cancelAnimationFrame(animation);
      animation = null;
      if (!release) return cancel();
      const ending = gesture.value;
      void finish(release).catch(error => {
        if (gesture.value === ending) cancel();
        console.error(error);
      });
    };
    if (!drag.begin(event, move, end)) return;
    measureViewport();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', measureViewport);
    viewport?.addEventListener('lostpointercapture', onCaptureLost);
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
      latestX: event.clientX,
      latestY: event.clientY,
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
  return { gesture, begin, cancel, discard, consumeClick, refreshViewport };
}
