import { indexFrameInputs } from '../runtime/scheduledMarkerInputs';
import { describe, expect, it, vi } from 'vitest';
import { CombatClock } from '../time/combatClock';
import { ExternalCombatEventRuntime } from './externalCombatEventRuntime';

describe('ExternalCombatEventRuntime', () => {
  it('从完整帧恢复后只处理尚未发生的连携冷却控制', () => {
    const events = [0, 2].map(frame => ({
      frame,
      operatorIds: ['operator'],
      kind: 'comboCooldownControl' as const,
      mode: 'ready' as const,
    }));
    const frames = indexFrameInputs({ externalEvents: events });
    const clock = new CombatClock();
    const controlComboCooldown = vi.fn();
    const original = new ExternalCombatEventRuntime({ clock, controlComboCooldown });
    original.applyInputs(frames.get(clock.frame)?.externalEvents);
    clock.advanceFrame();
    const saved = structuredClone(clock.runtimeState);

    const restoredClock = new CombatClock(saved);
    const restoredControl = vi.fn();
    const restored = new ExternalCombatEventRuntime({
      clock: restoredClock,
      controlComboCooldown: restoredControl,
    });
    restored.applyInputs(frames.get(restoredClock.frame)?.externalEvents);
    restoredClock.advanceFrame();
    restored.applyInputs(frames.get(restoredClock.frame)?.externalEvents);

    expect(restoredControl).toHaveBeenCalledExactlyOnceWith('operator', 'ready');
    clock.advanceFrame();
    original.applyInputs(frames.get(clock.frame)?.externalEvents);
    expect(controlComboCooldown).toHaveBeenCalledTimes(2);
  });

  it('按逻辑帧顺序处理输入', () => {
    expect(() =>
      indexFrameInputs({
        externalEvents: [
          {
            frame: 2,
            operatorIds: ['operator'],
            kind: 'comboCooldownControl',
            mode: 'ready',
          },
          {
            frame: 1,
            operatorIds: ['operator'],
            kind: 'comboCooldownControl',
            mode: 'cooldown',
          },
        ],
      }),
    ).toThrow('scheduled external event inputs must be ordered by frame');
  });
});
