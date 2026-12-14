import { onScopeDispose } from 'vue';

export const TOUCH_DRAG_HOLD_MS = 280;

type TouchPosition = Pick<Touch, 'clientX' | 'clientY'>;

/** 抽屉长按拿起；常驻侧栏还允许直接横拖，纵向滑动留给列表。 */
export function useLibraryTouchDrag<T>(handlers: {
  allowHorizontalPickup?: boolean;
  pickup(item: T, point: TouchPosition): void;
  move(item: T, point: TouchPosition): void;
  drop(item: T, point: TouchPosition): void;
  cancel(): void;
}) {
  let stop: (() => void) | undefined;
  const cancel = () => stop?.();
  onScopeDispose(cancel);

  function start(event: TouchEvent, item: T): void {
    cancel();
    if (event.touches.length !== 1) return;
    const { identifier, clientX, clientY } = event.touches[0]!;
    let pickedUp = false;
    let moved = false;
    function pickup(point: TouchPosition): void {
      pickedUp = true;
      handlers.pickup(item, point);
    }
    const timer = window.setTimeout(() => pickup({ clientX, clientY }), TOUCH_DRAG_HOLD_MS);

    function cleanup(): void {
      window.clearTimeout(timer);
      window.removeEventListener('touchstart', additionalTouch, true);
      window.removeEventListener('touchmove', move, true);
      window.removeEventListener('touchend', end, true);
      window.removeEventListener('touchcancel', cancel, true);
      window.removeEventListener('pointercancel', cancel, true);
      window.removeEventListener('blur', cancel);
      window.removeEventListener('keydown', escape, true);
      stop = undefined;
    }
    function additionalTouch(next: TouchEvent): void {
      if (next.touches.length > 1) cancel();
    }
    function escape(key: KeyboardEvent): void {
      if (key.key === 'Escape') cancel();
    }
    function move(next: TouchEvent): void {
      const point = next.touches[0];
      if (point?.identifier !== identifier || next.touches.length !== 1) return cancel();
      const dx = Math.abs(point.clientX - clientX);
      const dy = Math.abs(point.clientY - clientY);
      if (Math.max(dx, dy) > 8) moved = true;
      if (!pickedUp) {
        if (!moved) return;
        if (!handlers.allowHorizontalPickup || dx <= dy) return cancel();
        window.clearTimeout(timer);
        pickup(point);
      }
      if (next.cancelable) next.preventDefault();
      else if (!handlers.allowHorizontalPickup) return cancel();
      handlers.move(item, point);
    }
    function end(next: TouchEvent): void {
      const point = Array.from(next.changedTouches).find(t => t.identifier === identifier);
      if (!point) return;
      cleanup();
      if (!pickedUp) return;
      if (next.cancelable) next.preventDefault();
      if (moved) handlers.drop(item, point);
      else handlers.cancel();
    }
    stop = () => {
      cleanup();
      if (pickedUp) handlers.cancel();
    };
    // 技能库抽屉会在拿起后收起，剩下的触摸事件由窗口接收。
    window.addEventListener('touchstart', additionalTouch, { capture: true, passive: true });
    window.addEventListener('touchmove', move, { capture: true, passive: false });
    window.addEventListener('touchend', end, { capture: true, passive: false });
    window.addEventListener('touchcancel', cancel, true);
    if (handlers.allowHorizontalPickup) window.addEventListener('pointercancel', cancel, true);
    window.addEventListener('blur', cancel);
    window.addEventListener('keydown', escape, true);
  }
  return { start, cancel, isTracking: () => stop !== undefined };
}
