import { describe, expect, it } from 'vitest';
import fixture from './fixtures/battle-input-v1.json';
import { projectRecordedButtonPresses } from './recordedButtonPresses';
import {
  parseBattleInputRecording,
  projectBattleInputFrames,
  type BattleInputBinding,
  type BattleInputChange,
  type BattleInputSample,
} from './battleInputRecording';

const keyboard = (code: string, value: number) => ({ device: 'keyboard', code, value });
const pad = (code: string, value: number) => ({ device: 'pad1', code, value });
const data = (timeUs: number, ...changes: BattleInputChange[]) => ({ timeUs, changes });
const defaults = [
  ...fixture.bindings,
  {
    action: 'slotSkill3',
    controls: [
      { device: 'pad1', code: 'LeftShoulder' },
      { device: 'pad1', code: 'B' },
    ],
  },
  { action: 'combo', controls: [{ device: 'pad1', code: 'RightShoulder' }] },
  { action: 'combo', controls: [{ device: 'keyboard', code: 'KeyE' }] },
];

function frames(
  samples: BattleInputSample[],
  bindings: readonly BattleInputBinding[] = defaults,
  initial: BattleInputChange[] = [],
) {
  return projectBattleInputFrames(
    parseBattleInputRecording({
      ...fixture,
      bindings,
      initial,
      samples,
      durationUs: samples.at(-1)?.timeUs ?? 0,
    }),
    30,
  );
}

describe('slot-skill and combo button input', () => {
  it('keeps world interaction and batch pickup as recorded presses without issuing operator pickups', () => {
    const controls = [
      { device: 'keyboard', code: 'KeyF' },
      { device: 'pad1', code: 'Y' },
    ];
    const recording = parseBattleInputRecording({
      ...fixture,
      bindings: controls.flatMap(c =>
        ['interact', 'pickupAll'].map(action => ({ action, controls: [c] })),
      ),
      samples: [
        data(5, keyboard('KeyF', 1)),
        data(8, keyboard('KeyF', 0)),
        data(14, pad('Y', 1)),
        data(21, pad('Y', 0)),
      ],
    });
    expect(
      projectRecordedButtonPresses(recording).map(({ code, startUs, endUs }) => [
        code,
        startUs,
        endUs,
      ]),
    ).toEqual([
      ['KeyF', 5, 8],
      ['Y', 14, 21],
    ]);
    expect(projectBattleInputFrames(recording, 30)).toEqual([]);
  });

  it('requests jump and dedicated ultimates on main press, without normal-skill starts or release repeats', () => {
    const modifier = { device: 'keyboard', code: 'AltLeft' };
    const digit = { device: 'keyboard', code: 'Digit1' };
    const bindings = [
      { action: 'slotUltimate1', controls: [modifier, digit] },
      { action: 'slotSkill1', controls: [digit], unless: [modifier] },
      { action: 'jump', controls: [{ device: 'keyboard', code: 'Space' }] },
    ];
    expect(
      frames(
        [
          data(0, keyboard('Digit1', 1), keyboard('AltLeft', 1), keyboard('Space', 1)),
          data(12, keyboard('AltLeft', 0)),
          data(18, keyboard('Digit1', 0), keyboard('Space', 0)),
        ],
        bindings,
      ),
    ).toEqual([
      {
        frame: 0,
        sampleIndex: 0,
        jumpPressed: true,
        ultimateRequests: [{ trackIndex: 0, pressIndex: 0 }],
      },
    ]);
  });
  it('keeps the original press for keyboard, gamepad and simultaneous distinct slots', () => {
    const result = frames([
      data(100, keyboard('Digit1', 1), pad('LeftShoulder', 1), pad('B', 1)),
      data(249_100, keyboard('Digit1', 0)),
      data(251_100, pad('B', 0)),
    ]);
    expect(result).toEqual([
      {
        sampleIndex: 0,
        frame: 1,
        slotSkillChanges: [
          { trackIndex: 0, pressIndex: 0, kind: 'press' },
          { trackIndex: 2, pressIndex: 0, kind: 'press' },
        ],
      },
      {
        sampleIndex: 1,
        frame: 8,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'release' }],
      },
      {
        sampleIndex: 2,
        frame: 8,
        slotSkillChanges: [{ trackIndex: 2, pressIndex: 0, kind: 'release' }],
      },
    ]);
  });

  it('checks the modifier on the main edge and ignores the order within the physical poll', () => {
    const onlySlot = defaults.filter(b => b.action === 'slotSkill1');
    const lb = (v: number) => pad('LeftShoulder', v);
    const x = (v: number) => pad('X', v);
    expect(frames([data(0, x(1)), data(4, lb(1)), data(9, x(0))], onlySlot)).toEqual([]);
    for (const down of [
      [lb(1), x(1)],
      [x(1), lb(1)],
    ]) {
      expect(
        frames([data(0, ...down), data(4, lb(0)), data(6, lb(1)), data(9, x(0))], onlySlot),
      ).toEqual([
        {
          sampleIndex: 0,
          frame: 0,
          slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'press' }],
        },
        {
          sampleIndex: 3,
          frame: 1,
          slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'release' }],
        },
      ]);
      expect(
        frames([data(0, ...down), data(4, lb(0), x(0))], onlySlot)
          .flatMap(f => f.slotSkillChanges ?? [])
          .some(c => c.kind === 'release'),
      ).toBe(false);
    }
  });

  it('leaves the timer running after a controller release with no LB, until the next accepted press or device loss', () => {
    const onlySlot = defaults.filter(b => b.action === 'slotSkill1');
    const lb = (v: number) => pad('LeftShoulder', v);
    const x = (v: number) => pad('X', v);
    const prefix = [data(0, lb(1), x(1)), data(10, lb(0), x(0))];
    expect(frames([...prefix, data(20, x(1)), data(40, lb(1)), data(60, x(0))], onlySlot)).toEqual([
      {
        frame: 0,
        sampleIndex: 0,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'press' }],
      },
      {
        frame: 1,
        sampleIndex: 4,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'release' }],
      },
    ]);
    expect(frames([...prefix, data(40_000, lb(1), x(1)), data(80_000, x(0))], onlySlot)).toEqual([
      {
        frame: 0,
        sampleIndex: 0,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'press' }],
      },
      {
        frame: 2,
        sampleIndex: 2,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 2, kind: 'press' }],
      },
      {
        frame: 3,
        sampleIndex: 3,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 2, kind: 'release' }],
      },
    ]);
    expect(
      frames([...prefix, { timeUs: 50_000, disconnected: ['pad1'], changes: [] }], onlySlot),
    ).toEqual([
      {
        frame: 0,
        sampleIndex: 0,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'press' }],
      },
      {
        frame: 2,
        sampleIndex: 2,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'cancel' }],
      },
    ]);
  });

  it('shares one gesture between overlapping devices and cleans up only after the last source leaves', () => {
    expect(
      frames([
        data(10, pad('LeftShoulder', 1), pad('X', 1)),
        data(20, keyboard('Digit1', 1)),
        { timeUs: 30, changes: [], disconnected: ['pad1'] },
        data(40, keyboard('Digit1', 0)),
        { timeUs: 50, connected: ['pad1'], changes: [pad('LeftShoulder', 1), pad('X', 1)] },
        data(60, pad('X', 0)),
        data(70, pad('X', 1)),
        { timeUs: 80, changes: [], disconnected: ['pad1'] },
      ]),
    ).toEqual([
      {
        sampleIndex: 0,
        frame: 1,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'press' }],
      },
      {
        sampleIndex: 3,
        frame: 1,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 0, kind: 'release' }],
      },
      {
        sampleIndex: 6,
        frame: 1,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 6, kind: 'press' }],
      },
      {
        sampleIndex: 7,
        frame: 1,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 6, kind: 'cancel' }],
      },
    ]);
  });

  it('cancels on focus loss and end-of-recording and ignores held baselines', () => {
    expect(
      frames(
        [
          data(0, keyboard('Digit1', 0)),
          data(1, keyboard('Digit1', 1)),
          { timeUs: 2, focus: 'lost', changes: [] },
          { timeUs: 3, focus: 'gained', changes: [keyboard('Digit1', 1)] },
          data(4, keyboard('Digit1', 0)),
          data(5, keyboard('Digit1', 1)),
        ],
        defaults,
        [keyboard('Digit1', 1)],
      ),
    ).toEqual([
      {
        sampleIndex: 1,
        frame: 1,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 1, kind: 'press' }],
      },
      {
        sampleIndex: 2,
        frame: 1,
        attack: { pressed: false, reset: true },
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 1, kind: 'cancel' }],
      },
      {
        sampleIndex: 5,
        frame: 1,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 5, kind: 'press' }],
      },
      {
        sampleIndex: null,
        frame: 1,
        slotSkillChanges: [{ trackIndex: 0, pressIndex: 5, kind: 'cancel' }],
      },
    ]);
  });

  it('emits one combo intent at each fresh logical down edge with rebinding and focus recovery', () => {
    const rt = { device: 'pad1', code: 'RightTrigger', pressPoint: 0.8, releasePoint: 0.2 };
    const bindings = [
      { action: 'combo', controls: [rt] },
      { action: 'combo', controls: [{ device: 'keyboard', code: 'KeyR' }] },
    ];
    expect(
      frames(
        [
          data(0, keyboard('KeyR', 1)),
          data(1, pad('RightTrigger', 0.8)),
          data(2, keyboard('KeyR', 0)),
          data(3, pad('RightTrigger', 0.2)),
          data(4, pad('RightTrigger', 0.9)),
          { timeUs: 5, focus: 'lost', changes: [] },
          { timeUs: 6, focus: 'gained', changes: [keyboard('KeyR', 1)] },
          data(7, keyboard('KeyR', 0)),
          data(8, keyboard('KeyR', 1)),
        ],
        bindings,
      )
        .filter(f => f.comboPressed)
        .map(f => f.sampleIndex),
    ).toEqual([0, 4, 8]);
  });
});
