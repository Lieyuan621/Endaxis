import { watch } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { createInteractionSession } from './interactionSession';

describe('workbench interaction ownership', () => {
  it('a synchronous dialog may cancel the gesture during acquisition', () => {
    const session = createInteractionSession();
    const cancel = vi.fn();
    const stop = watch(
      () => session.current,
      gesture => {
        if (gesture) session.block()();
      },
      { flush: 'sync' },
    );
    expect(session.tryStart('drag', cancel)).toBeNull();
    expect(session.current).toBeNull();
    expect(cancel).toHaveBeenCalledOnce();
    stop();
  });

  it('blocks keyboard shortcuts by default but permits pointer-only ownership', () => {
    const session = createInteractionSession();
    const gesture = session.tryStart('drag', vi.fn())!;

    expect(gesture.blocksKeyboard).toBe(true);
    gesture.release();

    const placement = session.tryStart('library-placement', vi.fn(), {
      blocksKeyboard: false,
    })!;
    expect(placement.blocksKeyboard).toBe(false);
  });

  it('blocks before cancelling, so a cancellation callback cannot restart a background gesture', () => {
    const session = createInteractionSession();
    const cancelled = vi.fn(() => {
      expect(session.tryStart('replacement', vi.fn())).toBeNull();
    });
    session.tryStart('library-drag', cancelled);
    const release = session.block();
    expect(cancelled).toHaveBeenCalledOnce();
    expect(session.current).toBeNull();
    expect(session.tryStart('cast-move', vi.fn())).toBeNull();
    release();
    expect(session.tryStart('cast-move', vi.fn())).not.toBeNull();
  });

  it('releasing one overlay cannot release another overlay barrier', () => {
    const session = createInteractionSession();
    const first = session.block();
    const second = session.block();
    first();
    first();
    expect(session.tryStart('cast-move', vi.fn())).toBeNull();
    second();
    expect(session.tryStart('cast-move', vi.fn())).not.toBeNull();
  });
  it.each(['track-order', 'workbench-resize', 'cast-move', 'library-placement'])(
    'does not allow %s to replace an active library drag',
    owner => {
      const session = createInteractionSession();
      const cancel = vi.fn();
      const drag = session.tryStart('library-drag', cancel)!;
      expect(session.tryStart(owner, vi.fn())).toBeNull();
      expect(drag.isCurrent()).toBe(true);
      expect(cancel).not.toHaveBeenCalled();
      drag.release();
      expect(session.tryStart(owner, vi.fn())).not.toBeNull();
    },
  );

  it('makes stale and repeated cleanup harmless even when the next owner has the same label', () => {
    const session = createInteractionSession();
    const old = session.tryStart('cast-move', vi.fn())!;
    old.release();
    const next = session.tryStart('cast-move', vi.fn())!;
    old.release();
    expect(next.isCurrent()).toBe(true);
    expect(old.isCurrent()).toBe(false);
  });

  it('cancels once and allows a cleanup callback to release its stale lease safely', () => {
    const session = createInteractionSession();
    const callback = vi.fn(() => lease.release());
    const lease = session.tryStart('library-drag', callback)!;
    expect(session.cancel()).toBe(true);
    expect(session.cancel()).toBe(false);
    expect(callback).toHaveBeenCalledOnce();
    expect(session.current).toBeNull();
  });

  it('keeps workbench instances independent', () => {
    const first = createInteractionSession();
    const second = createInteractionSession();
    first.tryStart('cast-move', vi.fn());
    expect(second.tryStart('cast-move', vi.fn())).not.toBeNull();
    first.cancel();
    expect(second.current?.owner).toBe('cast-move');
  });

  it('release commits ownership without calling cancellation or cancelling a successor', () => {
    const session = createInteractionSession();
    const cancel = vi.fn();
    const first = session.tryStart('library-placement', cancel)!;
    first.release();
    expect(cancel).not.toHaveBeenCalled();
    const successor = session.tryStart('library-drag', cancel)!;
    first.release();
    expect(successor.isCurrent()).toBe(true);
  });
});

it('非模态浮层同步关闭后，同一次按下可以取得拖动权限', () => {
  const session = createInteractionSession();
  const close = vi.fn(() => unregister());
  const unregister = session.registerDismissibleLayer(close);
  const lease = session.tryStart('cast-move', vi.fn());
  expect(close).toHaveBeenCalledOnce();
  expect(lease?.isCurrent()).toBe(true);
});

it('关闭浮层时弹出模态框或重入申请，都不能留下半启动手势', () => {
  const session = createInteractionSession();
  let unblock = () => {};
  const unregister = session.registerDismissibleLayer(() => {
    unregister();
    expect(session.tryStart('nested', vi.fn())).toBeNull();
    unblock = session.block();
  });
  expect(session.tryStart('cast-move', vi.fn())).toBeNull();
  expect(session.current).toBeNull();
  unblock();
  expect(session.tryStart('cast-move', vi.fn())).not.toBeNull();
});
