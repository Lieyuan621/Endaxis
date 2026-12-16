import { describe, expect, it } from 'vitest';
import type { HeldSlotButton } from '../state/recordedInputState';
import { advanceRecordedSkillButtons } from './recordedSkillButtons';

describe('原生槽位按住手势', () => {
  const timing = { skillPressingUltimateTime: 0.25, skillPressingCancelTime: 0.75 };

  it('按住第二个槽位只取消第一个槽位的终结技手势，松开前者仍可请求战技', () => {
    const held = new Map<string, HeldSlotButton>();
    const events: unknown[][] = [];
    const host = {
      timing,
      isPaused: () => false,
      mode: () => 'ultimate' as const,
      castCombo: () => {},
      castSlot: (...args: [string, string, number]) => events.push(args),
    };
    advanceRecordedSkillButtons(
      held,
      [
        { operatorId: 'a', pressIndex: 0, kind: 'press', timeUs: 0 },
        { operatorId: 'b', pressIndex: 1, kind: 'press', timeUs: 100_000 },
        { operatorId: 'a', pressIndex: 0, kind: 'release', timeUs: 320_000 },
      ],
      350_000,
      host,
    );
    expect(events).toEqual([['a', 'battleSkill', 0]]);
    advanceRecordedSkillButtons(held, [], 350_001, host);
    expect(events).toEqual([
      ['a', 'battleSkill', 0],
      ['b', 'ultimate', 1],
    ]);
    expect(held.size).toBe(0);
  });

  it('长按跨过阈值时终结技失效会回退战技，专用终结技键仍只发起终结技请求', () => {
    const held = new Map<string, HeldSlotButton>();
    const events: unknown[][] = [];
    let mode: HeldSlotButton['mode'] = 'ultimate';
    const host = {
      timing,
      isPaused: () => false,
      mode: () => mode,
      castCombo: () => {},
      castSlot: (...args: [string, string, number]) => events.push(args),
    };
    advanceRecordedSkillButtons(
      held,
      [{ operatorId: 'a', kind: 'press', pressIndex: 1, timeUs: 0 }],
      100000,
      host,
    );
    mode = 'normal';
    advanceRecordedSkillButtons(
      held,
      [{ operatorId: 'a', kind: 'ultimate', pressIndex: 2, timeUs: 300000 }],
      350000,
      host,
    );
    expect(events).toEqual([
      ['a', 'battleSkill', 1],
      ['a', 'ultimate', 2],
    ]);
    expect(held.size).toBe(0);
  });

  it('终结技演出冻结手势计时，演出结束后继续累计未缩放时间', () => {
    const held = new Map<string, HeldSlotButton>();
    const events: unknown[][] = [];
    let paused = false;
    const host = {
      timing,
      isPaused: () => paused,
      mode: () => 'ultimate' as const,
      castCombo: () => {},
      castSlot: (...args: [string, string, number]) => events.push(args),
    };
    advanceRecordedSkillButtons(
      held,
      [{ operatorId: 'a', pressIndex: 2, kind: 'press', timeUs: 0 }],
      100_000,
      host,
    );
    paused = true;
    advanceRecordedSkillButtons(held, [], 1_100_000, host);
    paused = false;
    advanceRecordedSkillButtons(held, [], 1_250_000, host);
    expect(events).toEqual([]);
    advanceRecordedSkillButtons(held, [], 1_250_001, host);
    expect(events).toEqual([['a', 'ultimate', 2]]);
  });
});
