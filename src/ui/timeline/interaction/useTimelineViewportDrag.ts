import { shallowReactive, type Ref } from 'vue';
import type { InteractionSession } from '../../interaction/interactionSession';
import { usePointerDrag } from '../../interaction/usePointerDrag';
import { projectTimelineEdgeAutoScrollDelta } from './timelineEdgeAutoScroll';

export interface TimelineViewportDragOptions {
  readonly interactionSession: InteractionSession;
  readonly viewport: Ref<HTMLElement | null>;
  readonly headerWidth: number;
  readonly rulerHeight: number;
  readonly verticalAutoScroll: () => boolean;
}

/** 技能移动和框选共用轨道可视区。指针移动只读缓存，滚动时以浏览器实际位移为准。 */
export function useTimelineViewportDrag(owner: string, options: TimelineViewportDragOptions) {
  const drag = usePointerDrag(owner, options.interactionSession);
  const area = shallowReactive({
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    scrollLeft: 0,
    scrollTop: 0,
  });
  let active: HTMLElement | null = null;

  function syncScroll(viewport: HTMLElement) {
    area.scrollLeft = viewport.scrollLeft;
    area.scrollTop = viewport.scrollTop;
  }

  function refreshViewport() {
    if (!active) return;
    const bounds = active.getBoundingClientRect();
    area.left = bounds.left + options.headerWidth;
    area.top = bounds.top + options.rulerHeight;
    area.right = bounds.right;
    area.bottom = bounds.bottom;
    syncScroll(active);
  }

  function begin(
    event: PointerEvent,
    /** 返回 true 表示已超过该手势的拖动阈值，可以捕获指针并启动边缘滚动。 */
    update: (pointer: PointerEvent) => boolean,
    finish: (release?: PointerEvent) => void,
  ) {
    const viewport = options.viewport.value;
    if (!viewport) return false;
    let latest = event;
    let animation: number | null = null;
    const edgeDelta = () => {
      const delta = projectTimelineEdgeAutoScrollDelta({
        pointerX: latest.clientX,
        pointerY: latest.clientY,
        left: area.left,
        right: area.right,
        top: area.top,
        bottom: area.bottom,
      });
      const y = options.verticalAutoScroll() ? delta.y : 0;
      return delta.x || y ? { x: delta.x, y } : null;
    };
    const scroll = () => {
      animation = null;
      const delta = edgeDelta();
      if (!delta) return;
      const left = viewport.scrollLeft;
      const top = viewport.scrollTop;
      if (delta.x) viewport.scrollLeft = left + delta.x;
      if (delta.y) viewport.scrollTop = top + delta.y;
      syncScroll(viewport);
      if (left === area.scrollLeft && top === area.scrollTop) return;
      try {
        if (update(latest) && active) animation = requestAnimationFrame(scroll);
      } catch (error) {
        drag.cancel();
        throw error;
      }
    };
    const onScroll = (e: Event) => {
      const target = e.target;
      if (target === viewport) syncScroll(viewport);
      else if (target === document || (target instanceof Element && target.contains(viewport)))
        refreshViewport();
    };
    const onCaptureLost = (lost: PointerEvent) => {
      // 忽略触屏从技能块转交给视口时，由技能块冒泡的捕获丢失。
      if (lost.target === viewport && lost.pointerId === event.pointerId) drag.cancel();
    };
    const move = (next: PointerEvent) => {
      latest = next;
      if (!update(next) || !active) return;
      if (!viewport.hasPointerCapture(event.pointerId)) viewport.setPointerCapture(event.pointerId);
      if (animation === null && edgeDelta()) animation = requestAnimationFrame(scroll);
    };
    const end = (release?: PointerEvent) => {
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', refreshViewport);
      viewport.removeEventListener('lostpointercapture', onCaptureLost);
      if (viewport.hasPointerCapture(event.pointerId))
        viewport.releasePointerCapture(event.pointerId);
      if (animation !== null) cancelAnimationFrame(animation);
      // 滚轮和松手可能发生在浏览器派发 scroll 或 resize 之前。
      if (release) refreshViewport();
      active = null;
      finish(release);
    };
    if (!drag.begin(event, move, end)) return false;
    active = viewport;
    refreshViewport();
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', refreshViewport);
    viewport.addEventListener('lostpointercapture', onCaptureLost);
    return true;
  }
  return { begin, cancel: drag.cancel, area, refreshViewport };
}
