import { describe, expect, it } from 'vitest';
import fixture from './fixtures/battle-input-v1.json';
import {
  parseBattleInputRecording,
  projectAttackInputFrames,
  projectBattleInputFrames,
  type BattleInputChange,
  type BattleInputSample,
} from './battleInputRecording';

const mouse = (value: number) => ({ device: 'mouse', code: 'Button0', value });
const pad = (code: string, value: number) => ({ device: 'pad1', code, value });
const project = (samples: unknown[], initial: unknown[] = []) =>
  projectAttackInputFrames(parseBattleInputRecording({ ...fixture, initial, samples }), 30);
const key = (code: string, value: number) => ({ device: 'keyboard', code, value });
const remappedBindings = [
  {
    action: 'switch4',
    controls: [{ device: 'keyboard', code: 'KeyQ' }],
    unless: [{ device: 'keyboard', code: 'ShiftLeft' }],
  },
  {
    action: 'switch2',
    controls: [
      { device: 'pad1', code: 'LeftShoulder' },
      { device: 'pad1', code: 'DpadUp' },
    ],
  },
  { action: 'switch2', controls: [{ device: 'mouse', code: 'Button4' }] },
  { action: 'dash', controls: [{ device: 'keyboard', code: 'ShiftRight' }] },
  {
    action: 'dash',
    controls: [{ device: 'pad1', code: 'B' }],
    unless: [{ device: 'pad1', code: 'LeftShoulder' }],
  },
  { action: 'moveForward', controls: [{ device: 'keyboard', code: 'KeyT' }] },
  { action: 'moveBack', controls: [{ device: 'keyboard', code: 'KeyG' }] },
  { action: 'moveX', controls: [{ device: 'pad1', code: 'RightX' }] },
  { action: 'moveY', controls: [{ device: 'pad1', code: 'RightY' }] },
];
function battleFrames(samples: BattleInputSample[], initial: BattleInputChange[] = []) {
  return projectBattleInputFrames(
    parseBattleInputRecording({
      ...fixture,
      bindings: [...fixture.bindings, ...remappedBindings],
      initial,
      samples,
    }),
    30,
  );
}

describe('battle input recordings', () => {
  it('uses the saved press and release points per binding while preserving the original trigger values', () => {
    const trigger = (pressPoint: number, releasePoint: number) => ({
      device: 'pad1',
      code: 'LeftTrigger',
      pressPoint,
      releasePoint,
    });
    const values = [0.55, 0.6, 0.75, 0.8, 0.65, 0.5, 0.79, 0.8, 0.4];
    const doc = parseBattleInputRecording({
      ...fixture,
      bindings: [
        { action: 'attack', controls: [trigger(0.6, 0.4)] },
        { action: 'dash', controls: [trigger(0.8, 0.5)] },
      ],
      samples: values.map((value, index) => ({
        timeUs: index,
        changes: [pad('LeftTrigger', value)],
      })),
    });
    expect(doc.samples.map(s => s.changes[0]!.value)).toEqual(values);
    expect(projectBattleInputFrames(doc, 30)).toEqual([
      { frame: 1, sampleIndex: 1, attack: { pressed: true } },
      { frame: 1, sampleIndex: 3, dodgePressed: true },
      { frame: 1, sampleIndex: 7, dodgePressed: true },
      { frame: 1, sampleIndex: 8, attack: { pressed: false } },
    ]);
  });
  it('completes a remapped trigger switch on its release threshold, even after a long hold', () => {
    const doc = parseBattleInputRecording({
      ...fixture,
      durationUs: 1_100_000,
      bindings: [
        {
          action: 'switch3',
          controls: [{ device: 'pad1', code: 'RightTrigger', pressPoint: 0.7, releasePoint: 0.4 }],
        },
      ],
      samples: [
        { timeUs: 100, changes: [pad('RightTrigger', 0.69)] },
        { timeUs: 101, changes: [pad('RightTrigger', 0.7)] },
        { timeUs: 1_010_000, changes: [pad('RightTrigger', 0.41)] },
        { timeUs: 1_100_000, changes: [pad('RightTrigger', 0.4)] },
      ],
    });
    expect(projectBattleInputFrames(doc, 30)).toEqual([
      { frame: 33, sampleIndex: 3, switchRequests: [{ trackIndex: 2, pressIndex: 1 }] },
    ]);
  });

  it('applies a trigger modifier atomically and ignores a trigger held in a reconnect snapshot', () => {
    const rt = { device: 'pad1', code: 'RightTrigger', pressPoint: 0.7, releasePoint: 0.4 };
    const doc = parseBattleInputRecording({
      ...fixture,
      bindings: [
        { action: 'attack', controls: [{ device: 'keyboard', code: 'KeyQ' }], unless: [rt] },
        { action: 'dash', controls: [rt] },
      ],
      initial: [pad('RightTrigger', 0.9)],
      samples: [
        { timeUs: 1, changes: [key('KeyQ', 1)] },
        { timeUs: 2, changes: [pad('RightTrigger', 0.3)] },
        { timeUs: 3, changes: [key('KeyQ', 0)] },
        { timeUs: 4, disconnected: ['pad1'], changes: [] },
        { timeUs: 5, connected: ['pad1'], changes: [pad('RightTrigger', 0.9), key('KeyQ', 1)] },
        { timeUs: 6, changes: [pad('RightTrigger', 0.3), key('KeyQ', 0)] },
        { timeUs: 7, changes: [key('KeyQ', 1), pad('RightTrigger', 0.7)] },
      ],
    });
    expect(projectBattleInputFrames(doc, 30)).toEqual([
      { frame: 1, sampleIndex: 6, dodgePressed: true },
    ]);
  });
  it('derives movement at the dodge sample from held direction bindings, cancelling opposite inputs', () => {
    const result = battleFrames(
      [
        { timeUs: 1, changes: [key('ShiftRight', 1)] },
        { timeUs: 2, changes: [key('ShiftRight', 0), key('KeyT', 1)] },
        { timeUs: 3, changes: [key('ShiftRight', 1)] },
        { timeUs: 4, focus: 'lost', changes: [] },
        { timeUs: 5, focus: 'gained', changes: [key('KeyT', 1)] },
        { timeUs: 6, changes: [pad('B', 1)] },
      ],
      [key('KeyG', 1)],
    );
    expect(
      result.filter(f => f.dodgePressed).map(f => [f.sampleIndex, !!f.hasMovementInput]),
    ).toEqual([
      [0, true],
      [2, false],
      [5, true],
    ]);
  });
  it('uses the mapped stick and its radial dead zone, and clears movement on unplug', () => {
    const result = battleFrames([
      { timeUs: 1, changes: [key('ShiftRight', 1), pad('RightX', 0.19), pad('LeftX', 1)] },
      { timeUs: 2, changes: [key('ShiftRight', 0)] },
      { timeUs: 3, changes: [key('ShiftRight', 1), pad('RightY', 0.19)] },
      { timeUs: 4, changes: [key('ShiftRight', 0)] },
      { timeUs: 5, disconnected: ['pad1'], changes: [key('ShiftRight', 1)] },
    ]);
    expect(
      result.filter(f => f.dodgePressed).map(f => [f.sampleIndex, !!f.hasMovementInput]),
    ).toEqual([
      [0, false],
      [2, true],
      [4, false],
    ]);
  });
  it('uses the game Xbox XInput radius of 0.25 for either mapped stick', () => {
    for (const stick of ['Left', 'Right']) {
      const doc = parseBattleInputRecording({
        ...fixture,
        bindings: [
          { action: 'dash', controls: [{ device: 'pad1', code: 'B' }] },
          { action: 'moveX', controls: [{ device: 'pad1', code: stick + 'X' }] },
          { action: 'moveY', controls: [{ device: 'pad1', code: stick + 'Y' }] },
        ],
        samples: [
          { timeUs: 1, changes: [pad('B', 1), pad(stick + 'X', 0.25)] },
          { timeUs: 2, changes: [pad('B', 0), pad(stick + 'X', 0.251)] },
          { timeUs: 3, changes: [pad('B', 1)] },
          { timeUs: 4, changes: [pad('B', 0), pad(stick + 'X', -0.19), pad(stick + 'Y', 0.19)] },
          { timeUs: 5, changes: [pad('B', 1)] },
        ],
      });
      expect(projectBattleInputFrames(doc, 30).map(f => Boolean(f.hasMovementInput))).toEqual([
        false,
        true,
        true,
      ]);
    }
  });
  it('only issues dodge on a fresh logical edge across keyboard and pad, suppressing held recovery baselines', () => {
    expect(
      battleFrames(
        [
          { timeUs: 1, changes: [key('ShiftRight', 0)] },
          { timeUs: 2, changes: [key('ShiftRight', 1)] },
          { timeUs: 3, changes: [pad('B', 1), key('ShiftRight', 0)] },
          { timeUs: 4, focus: 'lost', changes: [] },
          { timeUs: 5, focus: 'gained', changes: [pad('B', 1)] },
          { timeUs: 6, disconnected: ['pad1'], changes: [] },
          { timeUs: 7, connected: ['pad1'], changes: [pad('B', 1)] },
          { timeUs: 8, changes: [pad('B', 0)] },
          { timeUs: 9, changes: [pad('B', 1), pad('LeftShoulder', 1)] },
          { timeUs: 10, changes: [pad('LeftShoulder', 0)] },
          { timeUs: 11, changes: [pad('B', 0)] },
          { timeUs: 12, changes: [pad('B', 1)] },
        ],
        [key('ShiftRight', 1)],
      ),
    ).toEqual([
      { frame: 1, sampleIndex: 1, dodgePressed: true },
      { frame: 1, sampleIndex: 3, attack: { pressed: false, reset: true } },
      { frame: 1, sampleIndex: 11, dodgePressed: true },
    ]);
  });
  it('groups dodge and attack with switches completed in the same physical sample', () => {
    const pressed = [key('KeyQ', 1), pad('DpadUp', 1), pad('LeftShoulder', 1)];
    const released = [pad('DpadUp', 0), key('KeyQ', 0), key('ShiftRight', 1), mouse(1)];
    const project = (down: BattleInputChange[], up: BattleInputChange[]) =>
      battleFrames([
        { timeUs: 1, changes: down },
        { timeUs: 2, changes: up },
        { timeUs: 3, changes: [key('ShiftRight', 0), mouse(0)] },
      ]);
    const expected = [
      {
        frame: 1,
        sampleIndex: 1,
        attack: { pressed: true },
        dodgePressed: true,
        switchRequests: [
          { trackIndex: 1, pressIndex: 0 },
          { trackIndex: 3, pressIndex: 0 },
        ],
      },
      { frame: 1, sampleIndex: 2, attack: { pressed: false } },
    ];
    expect(project(pressed, released)).toEqual(expected);
    expect(project([...pressed].reverse(), [...released].reverse())).toEqual(expected);
  });

  it('emits each switch on real main-button release and retains the original press from long and overlapping clicks', () => {
    const side = (value: number) => ({ device: 'mouse', code: 'Button4', value });
    const doc = parseBattleInputRecording({
      ...fixture,
      bindings: remappedBindings,
      durationUs: 1_300_000,
      samples: [
        { timeUs: 1, changes: [pad('LeftShoulder', 1), pad('DpadUp', 1)] },
        { timeUs: 600_000, changes: [side(1)] },
        { timeUs: 1_100_000, changes: [side(0)] },
        { timeUs: 1_200_000, changes: [side(1)] },
        { timeUs: 1_300_000, changes: [side(0), pad('DpadUp', 0)] },
      ],
    });
    expect(projectBattleInputFrames(doc, 30)).toEqual([
      { frame: 33, sampleIndex: 2, switchRequests: [{ trackIndex: 1, pressIndex: 1 }] },
      {
        frame: 39,
        sampleIndex: 4,
        switchRequests: [
          { trackIndex: 1, pressIndex: 0 },
          { trackIndex: 1, pressIndex: 3 },
        ],
      },
    ]);
  });

  it('requires the pad modifier on both edges of the main button, never assigning order inside a sample', () => {
    const lb = (v: number) => pad('LeftShoulder', v);
    const dpad = (v: number) => pad('DpadUp', v);
    const chord = (changes: BattleInputChange[][]) =>
      battleFrames(changes.map((batch, index) => ({ timeUs: index + 1, changes: batch })));
    expect(chord([[dpad(1)], [lb(1)], [dpad(0)]])).toEqual([]);
    expect(chord([[lb(1), dpad(1)], [lb(0)], [dpad(0)]])).toEqual([]);
    expect(
      chord([
        [lb(1), dpad(1)],
        [dpad(0), lb(0)],
      ]),
    ).toEqual([]);
    expect(chord([[lb(1), dpad(1)], [lb(0)], [lb(1)], [dpad(0)]])).toEqual([
      { frame: 1, sampleIndex: 3, switchRequests: [{ trackIndex: 1, pressIndex: 0 }] },
    ]);
  });

  it('cancels incomplete clicks across loss and does not manufacture presses from reconnected or initial snapshots', () => {
    expect(
      battleFrames(
        [
          { timeUs: 1, changes: [key('KeyQ', 0)] },
          { timeUs: 2, changes: [key('KeyQ', 1)] },
          { timeUs: 3, focus: 'lost', changes: [] },
          { timeUs: 4, focus: 'gained', changes: [key('KeyQ', 1)] },
          { timeUs: 5, changes: [key('KeyQ', 0), pad('LeftShoulder', 1), pad('DpadUp', 1)] },
          { timeUs: 6, disconnected: ['pad1'], changes: [] },
          {
            timeUs: 7,
            connected: ['pad1'],
            changes: [pad('LeftShoulder', 1), pad('DpadUp', 1), key('KeyQ', 1)],
          },
          { timeUs: 8, changes: [pad('DpadUp', 0), key('KeyQ', 0)] },
          { timeUs: 9, changes: [pad('DpadUp', 1)] },
          { timeUs: 10, changes: [pad('DpadUp', 0)] },
        ],
        [key('KeyQ', 1)],
      ),
    ).toEqual([
      { frame: 1, sampleIndex: 2, attack: { pressed: false, reset: true } },
      { frame: 1, sampleIndex: 7, switchRequests: [{ trackIndex: 3, pressIndex: 6 }] },
      { frame: 1, sampleIndex: 9, switchRequests: [{ trackIndex: 1, pressIndex: 8 }] },
    ]);
  });
  it('reads a portable JSON recording and preserves the device and binding definitions', () => {
    expect(parseBattleInputRecording(JSON.stringify(fixture))).toEqual(fixture);
  });

  it('keeps an exact 30 FPS boundary on its frame even at fractional seconds', () => {
    const rec = parseBattleInputRecording({
      ...fixture,
      durationUs: 8_310_000,
      samples: [{ timeUs: 8_300_000, changes: [mouse(1)] }],
    });
    expect(projectAttackInputFrames(rec, 30)).toEqual([
      { frame: 249, pressed: true, sampleIndex: 0 },
      { frame: 250, pressed: false },
    ]);
  });

  it('reduces mouse and gamepad attack edges, excluding the shoulder skill chord', () => {
    expect(project(fixture.samples)).toEqual([
      { frame: 0, pressed: true, sampleIndex: 0 },
      { frame: 2, pressed: false },
      { frame: 6, pressed: true, sampleIndex: 4 },
      { frame: 9, pressed: false },
    ]);
  });

  it('preserves a tap shorter than a frame without imposing an order inside a device snapshot', () => {
    expect(
      project([
        { timeUs: 1, changes: [mouse(1)] },
        { timeUs: 2, changes: [mouse(0)] },
        { timeUs: 3, changes: [pad('LeftShoulder', 1), pad('X', 1)] },
        { timeUs: 4, changes: [pad('LeftShoulder', 0)] },
      ]),
    ).toEqual([
      { frame: 1, pressed: true, sampleIndex: 0 },
      { frame: 1, pressed: false },
    ]);
  });

  it('does not reinterpret a held control at start or refocus as a press', () => {
    expect(
      project(
        [
          { timeUs: 1, changes: [mouse(0)] },
          { timeUs: 2, focus: 'lost', changes: [] },
          { timeUs: 3, focus: 'gained', changes: [mouse(1)] },
          { timeUs: 4, changes: [mouse(0)] },
          { timeUs: 100000, changes: [mouse(1)] },
        ],
        [mouse(1)],
      ),
    ).toEqual([
      { frame: 1, pressed: false, reset: true },
      { frame: 3, pressed: true, sampleIndex: 4 },
      { frame: 9, pressed: false },
    ]);
  });

  it('cancels pending requests on device loss even after release, and ignores held reconnect baselines', () => {
    expect(
      project([
        { timeUs: 0, changes: [pad('X', 1)] },
        { timeUs: 1, changes: [pad('X', 0)] },
        { timeUs: 2, changes: [], disconnected: ['mouse'] },
        { timeUs: 3, changes: [], disconnected: ['pad1'] },
        { timeUs: 4, changes: [pad('X', 1)], connected: ['pad1'] },
        { timeUs: 5, changes: [pad('X', 0)] },
      ]),
    ).toEqual([
      { frame: 0, pressed: true, sampleIndex: 0 },
      { frame: 1, pressed: false },
      { frame: 1, pressed: false, reset: true },
    ]);
  });

  it('keeps attack active while any other valid binding is still held', () => {
    expect(
      project([
        { timeUs: 0, changes: [mouse(1)] },
        { timeUs: 1, changes: [pad('X', 1)] },
        { timeUs: 2, disconnected: ['mouse'], changes: [] },
        { timeUs: 3, changes: [pad('X', 0)] },
      ]),
    ).toEqual([
      { frame: 0, pressed: true, sampleIndex: 0 },
      { frame: 1, pressed: false },
    ]);
  });

  it('preserves analog and scroll samples independently of the implemented attack mapping', () => {
    const doc = {
      ...fixture,
      samples: [
        {
          timeUs: 200,
          changes: [
            pad('LeftX', -0.75),
            pad('RightTrigger', 0.3),
            { device: 'mouse', code: 'WheelY', value: -120 },
            { device: 'mouse', code: 'DeltaX', value: 14 },
          ],
        },
      ],
    };
    expect(parseBattleInputRecording(doc)).toEqual(doc);
    expect(project(doc.samples)).toEqual([]);
  });

  it.each([
    { version: 2 },
    { durationUs: -1 },
    { unknown: 1 },
    { devices: [...fixture.devices, fixture.devices[0]] },
    { initial: [{ device: 'ghost', code: 'A', value: 1 }] },
    { initial: [mouse(2)] },
    { initial: [pad('LeftY', -2)] },
    { initial: [pad('LeftTrigger', -1)] },
    { bindings: [{ action: 'attack', controls: [], unless: [] }] },
    { bindings: [{ action: 'attack', controls: [mouse(1)] }] },
    {
      bindings: [
        { action: 'attack', controls: [{ device: 'pad1', code: 'LeftTrigger', pressPoint: 0.4 }] },
      ],
    },
    {
      bindings: [
        {
          action: 'attack',
          controls: [{ device: 'pad1', code: 'LeftTrigger', pressPoint: 0.4, releasePoint: 0.6 }],
        },
      ],
    },
    {
      bindings: [
        {
          action: 'dash',
          controls: [{ device: 'mouse', code: 'Button0', pressPoint: 0.5, releasePoint: 0.3 }],
        },
      ],
    },
    { samples: [{ timeUs: 500000, changes: [] }] },
    {
      samples: [
        { timeUs: 2, changes: [] },
        { timeUs: 1, changes: [] },
      ],
    },
    { samples: [{ timeUs: 0, changes: [mouse(1), mouse(0)] }] },
    {
      samples: [
        { timeUs: 0, changes: [], focus: 'lost' },
        { timeUs: 1, changes: [mouse(1)] },
      ],
    },
    { samples: [{ timeUs: 0, disconnected: ['pad1'], changes: [pad('A', 0)] }] },
    {
      samples: [
        {
          timeUs: 0,
          connected: ['mouse'],
          changes: [{ device: 'mouse', code: 'DeltaX', value: 1 }],
        },
      ],
    },
  ])('rejects malformed documents %j', overrides => {
    expect(() => parseBattleInputRecording({ ...fixture, ...overrides })).toThrow(
      /battle input recording/,
    );
  });
});
