import { computed, onScopeDispose, ref } from 'vue';
import {
  applyTimelineMarqueeSelection,
  type TimelineActionRectangle,
  type TimelineMarqueeRectangle,
} from './timelineMarqueeSelection';
import type { TimelineActionSelection } from './timelineActionSelection';
import {
  useTimelineViewportDrag,
  type TimelineViewportDragOptions,
} from './useTimelineViewportDrag';

const MARQUEE_DRAG_THRESHOLD_PX = 4;

interface Options extends TimelineViewportDragOptions {
  readonly collectRectangles: () => readonly TimelineActionRectangle[];
  readonly getSelection: () => TimelineActionSelection;
  readonly applySelection: (selection: TimelineActionSelection) => void;
}

export function useTimelineMarqueeGesture(options: Options) {
  const drag = useTimelineViewportDrag('marquee', options);
  const { area } = drag;
  const gesture = ref<{ anchorX: number; anchorY: number; x: number; y: number } | null>(null);
  let laneClickTimer: ReturnType<typeof setTimeout> | null = null;

  const clampX = (x: number) => Math.max(area.left, Math.min(x, area.right));
  const clampY = (y: number) => Math.max(area.top, Math.min(y, area.bottom));

  // 起点固定在轨道内容上，终点跟随屏幕指针。只裁剪选框的显示，命中仍包括已滚出视口的起点。
  const rectangle = computed<TimelineMarqueeRectangle | null>(() => {
    const current = gesture.value;
    if (!current) return null;
    return {
      startX: area.left + current.anchorX - area.scrollLeft,
      startY: area.top + current.anchorY - area.scrollTop,
      endX: clampX(current.x),
      endY: clampY(current.y),
    };
  });
  const marqueeStyle = computed(() => {
    const rect = rectangle.value;
    if (!rect) return null;
    const x = clampX(rect.startX);
    const y = clampY(rect.startY);
    return {
      left: `${Math.min(x, rect.endX)}px`,
      top: `${Math.min(y, rect.endY)}px`,
      width: `${Math.abs(rect.endX - x)}px`,
      height: `${Math.abs(rect.endY - y)}px`,
    };
  });

  function begin(event: PointerEvent, toggleSelection = event.ctrlKey || event.metaKey): void {
    const target = event.target;
    if (
      event.button !== 0 ||
      (target instanceof Element &&
        target.closest('[data-timeline-item-key], [data-timeline-single-item]') !== null)
    )
      return;

    let started = false;
    const move = (next: PointerEvent) => {
      const current = gesture.value;
      if (!current) return false;
      current.x = next.clientX;
      current.y = next.clientY;
      started ||=
        Math.abs(current.x - event.clientX) >= MARQUEE_DRAG_THRESHOLD_PX ||
        Math.abs(current.y - event.clientY) >= MARQUEE_DRAG_THRESHOLD_PX;
      return started;
    };
    const finish = (release?: PointerEvent) => {
      const rect = release && move(release) ? rectangle.value : null;
      gesture.value = null;
      if (!rect) return;
      options.applySelection(
        applyTimelineMarqueeSelection(options.getSelection(), rect, options.collectRectangles(), {
          ctrlKey: toggleSelection,
        }),
      );
      // 只拦截本次松手紧跟的 click，避免刚框选的内容被清空。
      clearLaneClickSuppression();
      laneClickTimer = setTimeout(() => {
        laneClickTimer = null;
      }, 0);
    };

    if (!drag.begin(event, move, finish)) return;
    gesture.value = {
      anchorX: event.clientX - area.left + area.scrollLeft,
      anchorY: event.clientY - area.top + area.scrollTop,
      x: event.clientX,
      y: event.clientY,
    };
  }

  function clearLaneClickSuppression(): boolean {
    if (laneClickTimer === null) return false;
    clearTimeout(laneClickTimer);
    laneClickTimer = null;
    return true;
  }

  onScopeDispose(clearLaneClickSuppression);

  return {
    marqueeStyle,
    beginMarqueeGesture: begin,
    consumeLaneClickSuppression: clearLaneClickSuppression,
    refreshViewport: drag.refreshViewport,
  };
}
