import { onScopeDispose } from 'vue';
import type { InteractionSession } from './interactionSession';

/** 一次只接收发起拖动的指针。通过按钮发起连线时，等待下一次指针释放。 */
export function usePointerDrag(owner: string, session: InteractionSession) {
  let stop: (() => void) | undefined;
  let disposed = false;
  const cancel = () => stop?.();
  onScopeDispose(() => {
    disposed = true;
    cancel();
  });

  function begin(
    start: PointerEvent | null,
    move: (event: PointerEvent) => void,
    /** 正常松开传入事件，取消、失焦和卸载不传。 */
    end: (release?: PointerEvent) => void,
  ): boolean {
    if (disposed || stop) return false;
    const lease = session.tryStart(owner, cancel);
    if (lease === null) return false;
    if (disposed) {
      lease.release();
      return false;
    }
    const matches = (event: PointerEvent) => start === null || event.pointerId === start.pointerId;
    const held = start?.button === 1 ? 4 : 1;
    const onMove = (event: PointerEvent) => {
      if (!matches(event)) return;
      // 鼠标在窗口外松开时，浏览器可能收不到 pointerup。
      if (start && !(event.buttons & held)) return cancel();
      try {
        move(event);
      } catch (error) {
        cancel();
        throw error;
      }
    };
    const events = new AbortController();
    const options = { capture: true, signal: events.signal };
    const finish = (release?: PointerEvent) => {
      stop = undefined;
      events.abort();
      lease.release();
      end(release);
    };
    stop = finish;
    window.addEventListener('pointermove', onMove, options);
    window.addEventListener(
      'pointerup',
      event => {
        if (matches(event)) finish(event);
      },
      options,
    );
    window.addEventListener(
      'pointercancel',
      event => {
        if (matches(event)) cancel();
      },
      options,
    );
    window.addEventListener('blur', cancel, { signal: events.signal });
    return true;
  }

  return { begin, cancel };
}
