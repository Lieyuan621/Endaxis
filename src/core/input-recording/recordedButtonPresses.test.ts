import { describe, expect, it } from 'vitest';
import {
  parseBattleInputRecording,
  type BattleInputChange,
  type BattleInputRecording,
} from './battleInputRecording';
import { projectRecordedButtonPresses } from './recordedButtonPresses';

function change(device: string, code: string, value: number): BattleInputChange {
  return { device, code, value };
}
function recording(overrides: Partial<BattleInputRecording>) {
  return parseBattleInputRecording({
    kind: 'battleInputRecording',
    version: 1,
    durationUs: 1_000_000,
    devices: [
      { id: 'keyboard', kind: 'keyboard' },
      { id: 'mouse', kind: 'mouse' },
      { id: 'pad1', kind: 'gamepad' },
      { id: 'pad2', kind: 'gamepad' },
    ],
    initial: [],
    bindings: [],
    samples: [],
    ...overrides,
  });
}

describe('recorded physical button presses', () => {
  it('preserves simultaneous buttons, remapped keys and repeated taps within one timestamp', () => {
    const ctrl = change('keyboard', 'ControlLeft', 1);
    const q = change('keyboard', 'KeyQ', 1);
    const a1 = change('pad1', 'A', 1),
      a2 = change('pad2', 'A', 1);
    const release = { ...q, value: 0 };
    const input = recording({
      bindings: [
        { action: 'slotSkill1', controls: [ctrl, q].map(({ device, code }) => ({ device, code })) },
      ],
      samples: [
        { timeUs: 100, changes: [ctrl, q, a1, a2] },
        { timeUs: 110, changes: [q] },
        { timeUs: 110, changes: [release] },
        { timeUs: 110, changes: [q] },
        { timeUs: 110, changes: [release] },
      ],
    });
    const presses = projectRecordedButtonPresses(input);
    expect(
      presses.map(({ device, code, startUs, endUs }) => [device, code, startUs, endUs]),
    ).toEqual([
      ['keyboard', 'ControlLeft', 100, input.durationUs],
      ['keyboard', 'KeyQ', 100, 110],
      ['pad1', 'A', 100, input.durationUs],
      ['pad2', 'A', 100, input.durationUs],
      ['keyboard', 'KeyQ', 110, 110],
    ]);
    expect(new Set(presses.map(p => p.id)).size).toBe(presses.length);
  });

  it('distinguishes observed baselines and interruptions from presses and releases', () => {
    const mouse = change('mouse', 'Button2', 1);
    const x = change('pad1', 'X', 1);
    const input = recording({
      initial: [x],
      samples: [
        { timeUs: 100, changes: [mouse] },
        { timeUs: 200, disconnected: ['pad1'], changes: [] },
        { timeUs: 300, connected: ['pad1'], changes: [x, { ...mouse, value: 0 }] },
        { timeUs: 400, focus: 'lost', changes: [] },
        { timeUs: 500, focus: 'gained', changes: [mouse] },
        { timeUs: 600, changes: [{ ...mouse, value: 0 }, x] },
      ],
    });
    expect(
      projectRecordedButtonPresses(input).map(p => [
        p.code,
        p.startUs,
        p.startReason,
        p.endUs,
        p.endReason,
      ]),
    ).toEqual([
      ['X', 0, 'baseline', 200, 'disconnected'],
      ['Button2', 100, 'pressed', 300, 'released'],
      ['X', 300, 'baseline', 400, 'focusLost'],
      ['Button2', 500, 'baseline', 600, 'released'],
      ['X', 600, 'pressed', input.durationUs, 'recordingEnd'],
    ]);
  });

  it('ignores continuous motion and retains independent wheel impulses and bound trigger holds', () => {
    const trigger = { device: 'pad1', code: 'RightTrigger', pressPoint: 0.6, releasePoint: 0.4 };
    const tight = { ...trigger, pressPoint: 0.9, releasePoint: 0.2 };
    const axis = (value: number) => change('pad1', 'RightTrigger', value);
    const wheel = (value: number) => change('mouse', 'WheelY', value);
    const input = recording({
      bindings: [
        { action: 'attack', controls: [trigger] },
        { action: 'jump', controls: [{ device: 'pad1', code: 'A' }], unless: [tight] },
      ],
      samples: [
        {
          timeUs: 10,
          changes: [axis(0.4), change('mouse', 'DeltaX', 10), change('pad1', 'RightX', 1)],
        },
        { timeUs: 20, changes: [axis(0.6), change('pad1', 'LeftTrigger', 1)] },
        { timeUs: 30, changes: [axis(0.9), wheel(120)] },
        { timeUs: 30, changes: [wheel(-240)] },
        { timeUs: 40, changes: [axis(0.3), change('pad1', 'LeftTrigger', 0.01)] },
        { timeUs: 50, changes: [axis(0.2), change('pad1', 'LeftTrigger', 0)] },
      ],
    });
    expect(
      projectRecordedButtonPresses(input).map(p => [p.code, p.startUs, p.endUs, p.wheelDelta]),
    ).toEqual([
      ['RightTrigger', 20, 50, undefined],
      ['LeftTrigger', 20, 50, undefined],
      ['WheelY', 30, 30, 120],
      ['WheelY', 30, 30, -240],
    ]);
  });
});
