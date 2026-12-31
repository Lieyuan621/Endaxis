import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, ref } from 'vue';
import { createInteractionSession } from './interactionSession';
import { useTimelineMarqueeGesture } from '../timeline/interaction/useTimelineMarqueeGesture';
import { useTimelineViewportPan } from '../timeline/interaction/useTimelineViewportPan';

function pointer(type: string, pointerId = 1, x = 0, buttons = 1, y = 0): PointerEvent {
  return Object.assign(new Event(type), {
    pointerId,
    buttons,
    clientX: x,
    clientY: y,
    button: 0,
    ctrlKey: false,
    metaKey: false,
  }) as PointerEvent;
}

afterEach(() => vi.unstubAllGlobals());

function fixture() {
  const events = new EventTarget();
  vi.stubGlobal('window', events);
  vi.stubGlobal('Element', class {});
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const viewport = Object.assign(new EventTarget(), {
    getBoundingClientRect: vi.fn(() => ({ left: 0, top: 0, right: 500, bottom: 200 })),
    scrollLeft: 0,
    scrollTop: 0,
    hasPointerCapture: () => false,
    setPointerCapture: vi.fn(),
  });
  const scope = effectScope();
  const session = createInteractionSession();
  const applySelection = vi.fn();
  const marquee = scope.run(() =>
    useTimelineMarqueeGesture({
      interactionSession: session,
      viewport: ref(viewport as unknown as HTMLElement),
      headerWidth: 0,
      rulerHeight: 0,
      verticalAutoScroll: () => true,
      collectRectangles: () => [],
      getSelection: () => ({ selectedIds: new Set<string>(), primaryId: null }),
      applySelection,
    }),
  )!;
  return { events, scope, session, marquee, applySelection, viewport };
}

describe('marquee uses the workbench ownership lifecycle', () => {
  it('框选只拦截松手时的第一次点击，未触发点击时不影响下次操作', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const f = fixture();
    const select = () => {
      f.marquee.beginMarqueeGesture(pointer('pointerdown', 1, 50, 1, 50));
      f.events.dispatchEvent(pointer('pointerup', 1, 100, 0, 100));
    };
    try {
      select();
      expect(f.marquee.consumeLaneClickSuppression()).toBe(true);
      expect(f.marquee.consumeLaneClickSuppression()).toBe(false);
      select();
      vi.runAllTimers();
      expect(f.marquee.consumeLaneClickSuppression()).toBe(false);
    } finally {
      f.scope.stop();
      vi.useRealTimers();
    }
  });

  it('贴边轻点不触发滚动，拖动后两轴跟随实际位移，取消立即停滚', () => {
    const f = fixture();
    try {
      f.marquee.beginMarqueeGesture(pointer('pointerdown', 1, 480, 1, 180));
      f.events.dispatchEvent(pointer('pointermove', 1, 483, 1, 183));
      expect(requestAnimationFrame).not.toHaveBeenCalled();
      f.events.dispatchEvent(pointer('pointermove', 1, 500, 1, 200));
      const frames = vi.mocked(requestAnimationFrame).mock.calls;
      frames[0]![0](0);
      expect(f.marquee.marqueeStyle.value).toMatchObject({
        left: '462px',
        top: '162px',
        width: '38px',
        height: '38px',
      });
      expect(f.viewport.getBoundingClientRect).toHaveBeenCalledTimes(1);
      expect(frames).toHaveLength(2);
      f.session.cancel();
      expect(cancelAnimationFrame).toHaveBeenCalledWith(1);
      expect(f.marquee.marqueeStyle.value).toBeNull();
      expect(f.applySelection).not.toHaveBeenCalled();
    } finally {
      f.scope.stop();
    }
  });

  it('does not start or replace an existing library gesture', () => {
    const f = fixture();
    const drag = f.session.tryStart('library-drag', vi.fn())!;
    f.marquee.beginMarqueeGesture(pointer('pointerdown'));
    expect(f.marquee.marqueeStyle.value).toBeNull();
    expect(drag.isCurrent()).toBe(true);
    f.scope.stop();
    expect(drag.isCurrent()).toBe(true);
  });

  it('ignores another pointer cancellation and releases on its own pointer cancellation', () => {
    const f = fixture();
    f.marquee.beginMarqueeGesture(pointer('pointerdown'));
    f.events.dispatchEvent(pointer('pointercancel', 2));
    expect(f.session.current?.owner).toBe('marquee');
    f.events.dispatchEvent(pointer('pointercancel', 1));
    expect(f.session.current).toBeNull();
    expect(f.marquee.marqueeStyle.value).toBeNull();
    expect(f.applySelection).not.toHaveBeenCalled();
    f.scope.stop();
  });

  it('owner cancellation removes listeners and never commits the pending selection', () => {
    const f = fixture();
    f.marquee.beginMarqueeGesture(pointer('pointerdown'));
    f.events.dispatchEvent(pointer('pointermove', 1, 20));
    expect(f.marquee.marqueeStyle.value?.width).toBe('20px');
    f.session.cancel();
    f.events.dispatchEvent(pointer('pointerup', 1, 20));
    expect(f.applySelection).not.toHaveBeenCalled();
    expect(f.marquee.marqueeStyle.value).toBeNull();
    expect(f.session.tryStart('track-order', vi.fn())).not.toBeNull();
    f.scope.stop();
  });

  it('disposal releases only its own session and permits the next gesture', () => {
    const f = fixture();
    f.marquee.beginMarqueeGesture(pointer('pointerdown'));
    f.scope.stop();
    expect(f.session.current).toBeNull();
    f.events.dispatchEvent(pointer('pointerup', 1, 20));
    expect(f.applySelection).not.toHaveBeenCalled();
  });
});

describe('viewport pan shares ownership with selection tools', () => {
  it('cannot overlap marquee and releases its listeners on owner cancellation', () => {
    const f = fixture();
    const viewport = { scrollLeft: 100, scrollTop: 50 } as HTMLElement;
    const pan = f.scope.run(() =>
      useTimelineViewportPan({
        interactionSession: f.session,
        viewport: ref(viewport),
      }),
    )!;
    const middleDown = () => Object.assign(pointer('pointerdown'), { button: 1, buttons: 4 });
    f.marquee.beginMarqueeGesture(pointer('pointerdown'));
    expect(pan.beginViewportPan(middleDown())).toBe(false);
    f.session.cancel();
    expect(pan.beginViewportPan(middleDown())).toBe(true);
    f.events.dispatchEvent(pointer('pointermove', 1, 20, 4));
    expect(viewport.scrollLeft).toBe(80);
    f.events.dispatchEvent(pointer('pointerup', 2));
    expect(pan.isPanning.value).toBe(true);
    f.session.cancel();
    expect(pan.isPanning.value).toBe(false);
    f.events.dispatchEvent(pointer('pointermove', 1, 40, 4));
    expect(viewport.scrollLeft).toBe(80);
    expect(f.session.current).toBeNull();
    f.scope.stop();
  });
});
