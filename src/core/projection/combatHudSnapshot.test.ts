import { describe, expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import { projectCombatHudSnapshot } from './combatHudSnapshot';
import { projectOperatorPassiveUiTimelineViz } from './operatorPassiveUiTimelineViz';

function receipt(
  sequence: number,
  frame: number,
  event: string,
  sourceId?: string,
  data?: CombatReceiptEntry['data'],
): CombatReceiptEntry {
  return {
    sequence,
    frame,
    time: frame / 30,
    event,
    sourceId,
    data,
    ...(event.startsWith('Poise') ? { targetId: 'enemy' } : {}),
  };
}

const curves = {
  sp: {
    resource: 'sp' as const,
    maxValue: 300,
    points: [
      { frame: 0, time: 0, sequence: null, value: 100 },
      { frame: 10, time: 1 / 3, sequence: 0, value: 80 },
    ],
  },
  ultimateEnergy: [
    {
      resource: 'ultimateEnergy' as const,
      operatorId: 'track:1',
      maxValue: 100,
      points: [
        { frame: 0, time: 0, sequence: null, value: 20 },
        { frame: 12, time: 0.4, sequence: 1, value: 55 },
      ],
    },
  ],
};

function project(
  frame: number,
  entries: readonly CombatReceiptEntry[],
  operatorPassiveUis: Parameters<typeof projectCombatHudSnapshot>[0]['operatorPassiveUis'] = [],
) {
  return projectCombatHudSnapshot({
    enemyTargetId: 'enemy',
    frame,
    endFrame: 60,
    resourceCurves: curves,
    enemyHealthCurve: {
      resource: 'enemyHealth',
      maxValue: 1000,
      points: [
        { frame: 0, time: 0, sequence: null, value: 1000 },
        { frame: 10, time: 1 / 3, sequence: 2, value: 700 },
      ],
    },
    poiseCurve: {
      resource: 'poise',
      maxValue: 100,
      points: [
        { frame: 0, time: 0, sequence: null, value: 100 },
        { frame: 10, time: 1 / 3, sequence: 3, value: 0 },
        { frame: 20, time: 2 / 3, sequence: 5, value: 100 },
      ],
    },
    receiptEntries: entries,
    operatorPassiveUis,
    operatorSkillSlots: [
      {
        operatorId: 'track:1',
        slots: [{ skillSlotKey: 'battleSlot', currentSkillKey: 'battle' }],
      },
    ],
  });
}

describe('projectCombatHudSnapshot', () => {
  it('samples gauges and preserves the poise recovery/end-window distinction', () => {
    const entries = [
      receipt(0, 10, 'PoiseApplied', undefined, {
        brokePoise: true,
        hasPoiseBrokenTag: true,
      }),
      receipt(1, 20, 'PoiseRecovered', undefined, { hasPoiseBrokenTag: true }),
      receipt(2, 25, 'PoiseBrokenTagEnded', undefined, { hasPoiseBrokenTag: false }),
    ];

    expect(project(15, entries).enemy).toMatchObject({
      health: { current: 700, maximum: 1000, ratio: 0.7 },
      poise: { current: 0, maximum: 100, ratio: 0, state: 'recovering' },
    });
    expect(project(22, entries).enemy.poise?.state).toBe('brokenEndWindow');
    expect(project(25, entries).enemy.poise?.state).toBe('normal');
  });

  it('projects active skill, cooldown and combo candidates at the cursor frame', () => {
    const entries = [
      receipt(0, 5, 'SkillStarted', 'track:1', { skillId: 'battle', castId: 'cast:1' }),
      receipt(1, 6, 'SkillCooldownReserved', 'track:1', {
        skillId: 'battle',
        castId: 'cast:1',
      }),
      receipt(2, 7, 'ComboWindowOpened', 'track:1', {
        windowSequence: 0,
        nextSkillKey: 'combo:1',
      }),
      receipt(3, 15, 'SkillEnded', 'track:1', { skillId: 'battle', castId: 'cast:1' }),
      receipt(4, 20, 'ComboWindowExpired', 'track:1', {
        windowSequence: 0,
        nextSkillKey: 'combo:1',
      }),
      receipt(5, 30, 'SkillCooldownReady', 'track:1', { skillId: 'battle' }),
      receipt(6, 35, 'SkillSlotChanged', 'track:1', {
        skillSlotKey: 'battleSlot',
        previousSkillKey: 'battle',
        targetSkillKey: 'enhancedBattle',
      }),
    ];

    const during = project(12, entries).operators[0]!;
    expect(during).toMatchObject({
      activeSkillId: 'battle',
      activeCastId: 'cast:1',
      ultimateEnergy: { current: 55, maximum: 100, ratio: 0.55 },
    });
    expect(during.cooldowns).toHaveLength(1);
    expect(during.comboWindows).toHaveLength(1);

    const after = project(30, entries).operators[0]!;
    expect(after.activeSkillId).toBeNull();
    expect(after.cooldowns).toEqual([]);
    expect(after.comboWindows).toEqual([]);
    expect(after.skillSlots).toEqual([{ skillSlotKey: 'battleSlot', currentSkillKey: 'battle' }]);
    expect(project(35, entries).operators[0]?.skillSlots).toEqual([
      { skillSlotKey: 'battleSlot', currentSkillKey: 'enhancedBattle' },
    ]);
  });

  it('rejects frames outside the simulated snapshot range', () => {
    expect(() =>
      projectCombatHudSnapshot({
        enemyTargetId: 'enemy',
        frame: 61,
        endFrame: 60,
        resourceCurves: curves,
        enemyHealthCurve: { resource: 'enemyHealth', maxValue: 1, points: [] },
        poiseCurve: { resource: 'poise', maxValue: 0, points: [] },
        receiptEntries: [],
      }),
    ).toThrow('endFrame');
  });

  it('samples preparation-time HUD state at a negative frame', () => {
    const snapshot = project(-1, [
      receipt(0, -2, 'SkillStarted', 'track:1', {
        skillId: 'battle',
        castId: 'cast:prep',
      }),
    ]);

    expect(snapshot.frame).toBe(-1);
    expect(snapshot.operators[0]?.activeCastId).toBe('cast:prep');
    expect(snapshot.sp).toMatchObject({ current: null, maximum: 300 });
  });

  it('projects mounted numeric and Buff-driven character passive widgets', () => {
    const numericEntries: CombatReceiptEntry[] = [
      {
        sequence: 0,
        frame: 3,
        time: 0.1,
        event: 'CharacterPassiveUiValueChanged',
        sourceId: 'track:1',
        targetId: 'track:1',
        data: { value: 3.6 },
      },
    ];
    expect(
      project(4, numericEntries, [
        {
          operatorId: 'track:1',
          definition: {
            kind: 'numeric',
            appearance: 'laevatainCounter',
            maximum: 4,
            activeAt: 4,
          },
        },
      ]).operators[0]?.passiveUi,
    ).toEqual({
      kind: 'numeric',
      appearance: 'laevatainCounter',
      value: 4,
      maximum: 4,
      active: true,
    });

    const buffEntries: CombatReceiptEntry[] = [
      {
        sequence: 0,
        frame: 2,
        time: 2 / 30,
        event: 'BuffApplied',
        targetId: 'track:1',
        data: { buffId: 'normal-music', instanceId: 8 },
      },
    ];
    expect(
      project(4, buffEntries, [
        {
          operatorId: 'track:1',
          definition: {
            kind: 'buffProgress',
            appearance: 'liinoMusic',
            normalBuffId: 'normal-music',
            ultimateBuffId: 'ultimate-music',
          },
        },
      ]).operators[0]?.passiveUi,
    ).toMatchObject({ kind: 'buffProgress', mode: 'normal' });
  });

  it('同帧切换演唱姿态时，旧实例结束不能关闭新姿态，持续段与光标状态一致', () => {
    const operatorId = 'track:1';
    const sources = [
      {
        operatorId,
        definition: {
          kind: 'buffProgress' as const,
          appearance: 'liinoMusic' as const,
          normalBuffId: 'a',
          ultimateBuffId: 'b',
        },
      },
    ];
    const entries = [
      {
        ...receipt(0, 1, 'BuffApplied', undefined, { buffId: 'a', instanceId: 1 }),
        targetId: operatorId,
      },
      {
        ...receipt(1, 3, 'BuffApplied', undefined, { buffId: 'b', instanceId: 2 }),
        targetId: operatorId,
      },
      {
        ...receipt(2, 3, 'BuffReleased', undefined, { buffId: 'a', instanceId: 1 }),
        targetId: operatorId,
      },
      {
        ...receipt(3, 7, 'BuffFinished', undefined, { buffId: 'b', instanceId: 2 }),
        targetId: operatorId,
      },
    ];
    const current = project(3, entries, sources).operators[0]?.passiveUi;
    expect(current).toMatchObject({ mode: 'ultimate', buffId: 'b', instanceId: 2 });
    expect(project(7, entries, sources).operators[0]?.passiveUi).toBeNull();
    expect(projectOperatorPassiveUiTimelineViz(entries, 10, sources)).toMatchObject([
      { mode: 'normal', startFrame: 1, endFrame: 3 },
      { ...current, startFrame: 3, endFrame: 7 },
    ]);
  });

  it('扣除部分猎矢时 HUD 和时间线同步更新，备用箭只在 HUD 中显示', () => {
    const operatorId = 'track:1';
    const sources = [
      {
        operatorId,
        definition: {
          kind: 'buffCounters' as const,
          appearance: 'typhoeaArrows' as const,
          reserveArrowBuffId: 'reserve',
          battleArrowBuffId: 'battle',
          pointBuffId: 'points',
          maximumArrows: 4,
          maximumPoints: 8,
        },
      },
    ];
    const counter = (
      frame: number,
      event: string,
      buffId: string,
      layers?: number,
    ): CombatReceiptEntry => ({
      sequence: frame,
      frame,
      time: frame / 30,
      targetId: operatorId,
      event,
      data: layers === undefined ? { buffId } : { buffId, layers },
    });
    const entries = [
      counter(1, 'BuffApplied', 'reserve', 3),
      counter(2, 'BuffApplied', 'battle', 5),
      counter(3, 'BuffApplied', 'points', 6),
      counter(4, 'BuffStackChanged', 'reserve', 2),
      counter(5, 'BuffStackChanged', 'battle', 3),
      counter(6, 'BuffFinished', 'battle'),
      counter(7, 'BuffReleased', 'points'),
    ];

    expect(project(5, entries, sources).operators[0]?.passiveUi).toMatchObject({
      battleArrows: 3,
      reserveArrows: 2,
      points: 6,
    });
    expect(projectOperatorPassiveUiTimelineViz(entries, 10, sources)).toMatchObject([
      { startFrame: 2, endFrame: 3, battleArrows: 4, points: 0 },
      { startFrame: 3, endFrame: 5, battleArrows: 4, points: 6 },
      { startFrame: 5, endFrame: 6, battleArrows: 3, points: 6 },
      { startFrame: 6, endFrame: 7, battleArrows: 0, points: 6 },
    ]);
  });
});
