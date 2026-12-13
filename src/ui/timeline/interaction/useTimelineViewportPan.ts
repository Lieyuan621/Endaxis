/**
 * 管理时间轴视口的中键拖拽平移。
 *
 * 本模块只修改滚动容器，不修改场景文档；调用方应仅从轨道空白区域启动它，避免与动作块
 * 的原生拖拽语义冲突。
 */
import { ref, type Ref } from 'vue';
import { usePointerDrag } from '../../interaction/usePointerDrag';
import type { InteractionSession } from '../../interaction/interactionSession';
import { resolveTimelineViewportPan, type TimelineViewportPanOrigin } from './timelineViewport';

export interface UseTimelineViewportPanOptions {
  readonly interactionSession: InteractionSession;
  readonly viewport: Ref<HTMLElement | null>;
  readonly verticalPanEnabled?: () => boolean;
}

const INTERACTIVE_PAN_EXCLUSION_SELECTOR = [
  '[data-timeline-item-key]',
  '[data-timeline-single-item]',
  '[data-timeline-action-id]',
  '[data-timeline-interactive]',
  'button',
  'input',
  'select',
  'textarea',
  'a[href]',
  '[contenteditable="true"]',
  '[role="button"]',
  '[draggable="true"]',
].join(',');

/** Middle-button panning belongs to lane blank space, never to nested controls. */
export function isTimelineViewportPanExcludedTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(INTERACTIVE_PAN_EXCLUSION_SELECTOR) !== null;
}

export function useTimelineViewportPan(options: UseTimelineViewportPanOptions) {
  const isPanning = ref(false);
  const drag = usePointerDrag('viewport-pan', options.interactionSession);

  function begin(event: PointerEvent): boolean {
    const viewport = options.viewport.value;
    const target = event.target;
    if (viewport === null || event.button !== 1 || isTimelineViewportPanExcludedTarget(target)) {
      return false;
    }
    event.preventDefault();
    const origin: TimelineViewportPanOrigin = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      scrollLeft: viewport.scrollLeft,
      scrollTop: viewport.scrollTop,
    };
    const onMove = (moveEvent: PointerEvent) => {
      const position = resolveTimelineViewportPan(origin, moveEvent.clientX, moveEvent.clientY);
      viewport.scrollLeft = position.left;
      viewport.scrollTop = options.verticalPanEnabled?.() === false ? 0 : position.top;
    };
    if (
      !drag.begin(event, onMove, () => {
        isPanning.value = false;
      })
    )
      return false;
    isPanning.value = true;
    return true;
  }

  return { isPanning, beginViewportPan: begin };
}
