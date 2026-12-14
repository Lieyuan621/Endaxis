import { describe, expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import {
  projectCastTimeDilationSegments,
  projectSkillCastTiming,
  projectTimelineTimeDilationBands,
} from './timelineDisplayTime';

function receipt(
  sequence: number,
  frame: number,
  event: string,
  data?: CombatReceiptEntry['data'],
): CombatReceiptEntry {
  return { sequence, frame, time: frame / 30, event, ...(data === undefined ? {} : { data }) };
}

describe('timeline display time', () => {
  it('falls back per ultimate cast to global intervals, prioritizing its dedicated ultimate interval', () => {
    const entries = [
      receipt(1, 1, 'TimeDilationStarted', {
        instanceId: 1,
        kind: 'global',
        sourceCastId: 'u1',
        curveKey: 'Other',
      }),
      receipt(2, 2, 'TimeDilationStarted', { instanceId: 2, kind: 'entity', sourceCastId: 'u1' }),
      receipt(3, 3, 'TimeDilationStarted', {
        instanceId: 3,
        kind: 'global',
        sourceCastId: 'u2',
        curveKey: 'ComboSkill',
      }),
      receipt(4, 4, 'TimeDilationStarted', {
        instanceId: 4,
        kind: 'global',
        sourceCastId: 'u2',
        slot: 'ultimate',
      }),
      receipt(5, 5, 'TimeDilationStarted', {
        instanceId: 5,
        kind: 'global',
        sourceCastId: 'battle',
        curveKey: 'Other',
      }),
      receipt(6, 6, 'TimeDilationStarted', {
        instanceId: 6,
        kind: 'global',
        sourceCastId: 'combo',
        curveKey: 'ComboSkill',
      }),
      receipt(7, 7, 'TimeDilationRejected', {
        instanceId: 7,
        kind: 'global',
        sourceCastId: 'u1',
        slot: 'ultimate',
      }),
      receipt(8, 8, 'TimeDilationEnded', { instanceId: 1 }),
    ];
    const bands = projectTimelineTimeDilationBands(entries, 100, new Set(['u1', 'u2']));
    expect(bands.map(band => band.instanceId)).toEqual([1, 4, 6]);
    expect(bands[0]).toMatchObject({ sourceCastId: 'u1', startFrame: 1, endFrame: 8 });
    expect(bands[1]).toMatchObject({ sourceCastId: 'u2', startFrame: 4, endFrame: 100 });
  });
  it('保留拒绝输入的尝试帧，即时转成 Buff 和起手到达边界都占一帧', () => {
    const timing = projectSkillCastTiming([
      receipt(0, 5, 'SkillInputProcessed', { castId: 'rejected', status: 'rejected' }),
      receipt(1, 6, 'SkillInputGroupBlocked', { castId: 'blocked' }),
      receipt(2, 7, 'SkillSwitchedToBuff', { castId: 'buff' }),
      receipt(3, 7, 'SkillInputProcessed', { castId: 'buff' }),
      receipt(4, 8, 'SkillInputProcessed', { castId: 'instant' }),
      receipt(5, 10, 'SkillOperableBoundaryReached', { castId: 'instant' }),
      receipt(6, 10, 'SkillStarted', { castId: 'instant' }),
    ]);
    expect([...timing.starts]).toEqual([['instant', 10]]);
    expect(timing.placements).toEqual(
      new Map([
        ['rejected', 5],
        ['buff', 7],
        ['instant', 10],
      ]),
    );
    expect(timing.durations).toEqual(
      new Map([
        ['instant', 1],
        ['buff', 1],
      ]),
    );
  });
  it('separates confirmed interruption from natural end and local display boundary', () => {
    const entries = [
      receipt(0, -10, 'SkillStarted', { castId: 'a' }),
      receipt(1, -10, 'SkillInterrupted', { castId: 'a' }),
      receipt(2, 0, 'SkillStarted', { castId: 'b' }),
      receipt(3, 5, 'SkillEnded', { castId: 'b' }),
      receipt(4, 20, 'SkillOperableBoundaryReached', { castId: 'a' }),
      receipt(5, 30, 'SkillOperableBoundaryReached', { castId: 'b' }),
    ];
    const { durations, interruptions } = projectSkillCastTiming(entries);
    expect([...interruptions]).toEqual([['a', -10]]);
    expect([...durations]).toEqual([
      ['a', 31],
      ['b', 31],
    ]);
  });
  it('takes each cast start from the first matching SkillStarted receipt', () => {
    const { starts } = projectSkillCastTiming([
      receipt(0, 12, 'SkillStarted', { castId: 'cast:1' }),
      receipt(1, 14, 'SkillEnded', { castId: 'cast:1' }),
      receipt(2, 20, 'SkillStarted', { castId: 'cast:2' }),
      receipt(3, 21, 'SkillStarted', { castId: 'cast:2' }),
    ]);
    expect([...starts]).toEqual([
      ['cast:1', 12],
      ['cast:2', 20],
    ]);
  });

  it('projects block width from the cast instance local boundary in actual frames', () => {
    const { durations } = projectSkillCastTiming([
      receipt(0, 10, 'SkillStarted', { castId: 'cast:normal' }),
      receipt(1, 40, 'SkillOperableBoundaryReached', {
        castId: 'cast:normal',
        durationFrames: 30,
      }),
      receipt(2, 50, 'SkillStarted', { castId: 'cast:slowed' }),
      receipt(3, 110, 'SkillOperableBoundaryReached', {
        castId: 'cast:slowed',
        durationFrames: 30,
      }),
    ]);

    expect([...durations]).toEqual([
      ['cast:normal', 31],
      ['cast:slowed', 61],
    ]);
  });

  it('only displays global ComboSkill curves and ultimate time dilation', () => {
    const entries: CombatReceiptEntry[] = [
      {
        ...receipt(0, 10, 'TimeDilationStarted', {
          instanceId: 1,
          kind: 'global',
          sourceCastId: 'cast:ultimate',
          slot: 'ultimate',
        }),
      },
      {
        ...receipt(1, 12, 'TimeDilationStarted', {
          instanceId: 2,
          kind: 'entity',
          curveKey: 'ComboSkill',
          sourceCastId: 'cast:entityCombo',
        }),
        targetId: 'track:1',
      },
      receipt(2, 14, 'TimeDilationStarted', {
        instanceId: 3,
        kind: 'global',
        sourceCastId: 'cast:global',
        curveKey: 'ComboSkill',
      }),
      receipt(3, 20, 'TimeDilationEnded', { instanceId: 1, kind: 'global' }),
      receipt(4, 21, 'TimeDilationStarted', {
        instanceId: 4,
        kind: 'global',
        sourceCastId: 'cast:comboSkill',
        curveKey: 'Other',
      }),
      receipt(5, 22, 'TimeDilationStarted', {
        instanceId: 5,
        kind: 'global',
        sourceCastId: 'cast:comboSkill',
      }),
    ];
    expect(projectTimelineTimeDilationBands(entries, 30)).toEqual([
      {
        instanceId: 1,
        kind: 'global',
        startFrame: 10,
        endFrame: 20,
        sourceCastId: 'cast:ultimate',
      },
      {
        instanceId: 3,
        kind: 'global',
        startFrame: 14,
        endFrame: 30,
        sourceCastId: 'cast:global',
      },
    ]);
  });

  it('keeps actual source intervals separate and clips them to the skill block', () => {
    expect(
      projectCastTimeDilationSegments(
        [
          {
            instanceId: 1,
            kind: 'global',
            startFrame: 8,
            endFrame: 14,
            sourceCastId: 'cast:ultimate',
          },
          {
            instanceId: 2,
            kind: 'entity',
            startFrame: 18,
            endFrame: 24,
            sourceCastId: 'cast:ultimate',
          },
          {
            instanceId: 3,
            kind: 'global',
            startFrame: 12,
            endFrame: 20,
            sourceCastId: 'cast:other',
          },
        ],
        new Map([
          ['cast:ultimate', 10],
          ['cast:other', 10],
        ]),
        () => 12,
      ).get('cast:ultimate'),
    ).toEqual([
      { offsetFrames: 0, durationFrames: 4 },
      { offsetFrames: 8, durationFrames: 4 },
    ]);
  });

  it('rejects an end receipt without its matching start', () => {
    expect(() =>
      projectTimelineTimeDilationBands(
        [receipt(0, 4, 'TimeDilationEnded', { instanceId: 3, kind: 'global' })],
        10,
      ),
    ).toThrow('ended without a start receipt');
  });
});
