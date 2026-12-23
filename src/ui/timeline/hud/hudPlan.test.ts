import { describe, expect, it } from 'vitest';
import { createEmptyScenario } from '@/core/project/createProject';
import type { CombatReceiptEntry } from '@/core/combat/receipt/combatReceipt';
import type {
  TimelineSkillCastViewModel,
  TimelineTrackViewModel,
} from '../timelineEditorViewModel';
import { projectTimelineReceipt } from '@/core/projection/timelineReceipts';
import { projectHudSpCosts } from './hudCueProjection';
import { buildHudPlan } from './hudPlan';

describe('HUD 计划投影', () => {
  it('预览保留技能的实际扣费，但原始序号中断时不合并同帧的另一笔技力变化', () => {
    const stamp = { frame: 12, time: 0.4, sourceId: 'op' };
    const skill = { castId: 'c', skillId: 's' };
    const debit = {
      ...stamp,
      event: 'SpChanged',
      data: {
        ...skill,
        recipient: 'team',
        baseValue: -30,
        requestedValue: -30,
        actualValue: -30,
        previousValue: 90,
        currentValue: 60,
      },
    };
    const entries: CombatReceiptEntry[] = [
      { ...debit, sequence: 1 },
      { ...stamp, sequence: 2, event: 'CombatStepReached' },
      { ...debit, sequence: 3, data: { ...debit.data, previousValue: 60, currentValue: 30 } },
      { ...stamp, sequence: 4, event: 'SkillCostApplied', data: skill },
    ];
    const preview = entries.flatMap(e => projectTimelineReceipt(e) ?? []);
    expect(preview.map(e => e.sequence)).toEqual([1, 3, 4]);
    expect(projectHudSpCosts(preview)).toEqual(projectHudSpCosts(entries));
    expect(projectHudSpCosts(preview).get('c')).toBe(30);
  });

  it('沿用模拟时间并在终止线截断，保留槽位、同帧顺序和资源回执', () => {
    const expectedName = '轴'.repeat(511);
    const scenario = createEmptyScenario('scenario', `${expectedName}😀`);
    scenario.markers = [
      {
        id: 'unassigned',
        kind: 'controlSwitch',
        frame: 5,
        owner: { scope: 'emptySlot', trackIndex: 0 },
      },
      {
        id: 'overridden',
        kind: 'controlSwitch',
        frame: 30,
        owner: { scope: 'emptySlot', trackIndex: 0 },
      },
      {
        id: 'switch',
        kind: 'controlSwitch',
        frame: 30,
        owner: { scope: 'operator', trackId: 'op-3' },
      },
    ];
    const cast = (
      id: string,
      startFrame: number,
      disabled = false,
    ): TimelineSkillCastViewModel => ({
      id,
      startFrame,
      durationFrames: 40,
      source: { kind: 'custom', name: id, actionType: 'battleSkill' },
      operationType: null,
      hitMarkers: [],
      disabled,
      locked: false,
      edited: false,
    });
    scenario.tracks[2] = {
      id: 'op-3',
      operator: null,
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [
        { id: 'recast', source: cast('recast', 24).source, placement: { startFrame: 24 } },
        {
          id: 'recast-tail',
          source: cast('recast-tail', 64).source,
          placement: { afterCastId: 'recast' },
        },
      ],
    };
    const tracks: TimelineTrackViewModel[] = [
      {
        trackIndex: 0,
        operatorInstanceId: null,
        operatorSlug: null,
        operatorAssetSlug: null,
        operatorSupport: null,
        initialUltimateEnergy: 0,
        maxUltimateEnergy: null,
        skillLibrary: [],
        skillCasts: [cast('empty', 0)],
        issues: [],
      },
      {
        trackIndex: 2,
        operatorInstanceId: 'op-3',
        operatorSlug: 'perlica',
        operatorAssetSlug: 'perlica',
        operatorSupport: null,
        initialUltimateEnergy: 0,
        maxUltimateEnergy: 100,
        skillLibrary: [],
        skillCasts: [
          cast('prep', -15),
          cast('actual', 10),
          cast('recast', 24),
          cast('recast-tail', 64),
          cast('disabled', 10, true),
          cast('switch:switch', 30),
          cast('late', 31),
        ],
        issues: [],
      },
    ];
    const receipts: CombatReceiptEntry[] = [
      {
        sequence: 1,
        frame: 12,
        time: 0.4,
        event: 'SkillStarted',
        data: { castId: 'actual' },
      },
      {
        sequence: 2,
        frame: 15,
        time: 0.5,
        event: 'SkillInterrupted',
        data: { castId: 'actual' },
      },
      {
        sequence: 3,
        frame: 18,
        time: 0.6,
        event: 'SkillInputProcessed',
        data: { castId: 'recast' },
      },
      {
        sequence: 4,
        frame: 18,
        time: 0.6,
        event: 'SkillSwitchedToBuff',
        data: { castId: 'recast' },
      },
      {
        sequence: 5,
        frame: 20,
        time: 2 / 3,
        event: 'ComboWindowOpened',
        sourceId: 'op-3',
        data: { windowSequence: 1, nextSkillKey: 'combo' },
      },
      {
        sequence: 6,
        frame: 21,
        time: 0.7,
        event: 'SkillCostUnavailableAtStart',
        sourceId: 'op-3',
        data: { castId: 'prep', spNeed: 90 },
      },
      {
        sequence: 7,
        frame: 22,
        time: 22 / 30,
        event: 'SkillCostRejected',
        sourceId: 'op-3',
        data: { castId: 'actual', spNeed: 45 },
      },
      {
        sequence: 8,
        frame: 23,
        time: 23 / 30,
        event: 'SpChanged',
        sourceId: 'op-3',
        data: {
          recipient: 'team',
          castId: 'actual',
          skillId: 'battle',
          baseValue: -35.5,
          requestedValue: -35.5,
          actualValue: -30,
          previousValue: 30,
          currentValue: 0,
        },
      },
      {
        sequence: 9,
        frame: 23,
        time: 23 / 30,
        event: 'SkillCostApplied',
        sourceId: 'op-3',
        data: { castId: 'actual', skillId: 'battle' },
      },
      {
        sequence: 13,
        frame: 25,
        time: 25 / 30,
        event: 'BuffPresentationStarted',
        targetId: 'enemy',
        producedBy: { kind: 'action', ownerId: 'op-3', actionId: 'actual' },
        data: {
          buffId: 'frozen-status',
          instanceId: 99,
          iconStyleInSquad: 'SpellAbnormal',
          abnormalColorType: 'Cryst',
          icon: 'endaxis:icons/icon_battle_frozen',
          layers: 1,
          displayCount: 2,
          maxStackCount: 1,
          enabled: true,
        },
      },
    ];
    const point = (frame: number, value: number) => ({
      frame,
      time: frame / 30,
      sequence: null,
      value,
    });
    const plan = buildHudPlan(
      scenario,
      tracks,
      {
        frame: 30,
        rows: receipts,
        resourceCurves: {
          sp: {
            resource: 'sp',
            maxValue: 300,
            points: [point(-15, 100), point(12, 70), point(31, 80)],
          },
          ultimateEnergy: [
            {
              resource: 'ultimateEnergy',
              operatorId: 'op-3',
              maxValue: 100,
              points: [point(-15, 3)],
            },
            {
              resource: 'ultimateEnergy',
              operatorId: 'unknown',
              maxValue: 100,
              points: [point(0, 5)],
            },
          ],
        },
      },
      {
        track: () => ({ name: ' 佩丽卡 ', avatar: '/operators/perlica/avatar.webp' }),
        action: item => ({ name: item.id, actionLabel: ' 战技 ', element: 'electric' }),
        switchName: '切人',
      },
    );

    expect(plan.actions.find(action => action.id === 'cast:actual')).not.toHaveProperty(
      'statusEffects',
    );
    expect(plan.resources).not.toHaveProperty('enemyBuffs');
    expect(plan).toMatchObject({
      kind: 'EndaxisHudPlan',
      schemaVersion: 1,
      name: expectedName,
      startMs: -500,
      endMs: 1000,
      tracks: [{ id: 'op-3', slot: 3, name: '佩丽卡' }],
      actions: [
        { id: 'cast:prep', type: 'battleSkill', startMs: -500, endMs: 833, spCost: 90 },
        {
          id: 'cast:actual',
          type: 'battleSkill',
          startMs: 400,
          endMs: 500,
          actionLabel: '战技',
          element: 'electric',
          spCost: 35.5,
        },
        { id: 'cast:recast', startMs: 600, endMs: 633 },
        { id: 'cast:recast-tail', startMs: 633, endMs: 1000 },
        { id: 'switch:switch', type: 'switch', startMs: 1000, endMs: 1000 },
        { id: 'cast:switch:switch', startMs: 1000, endMs: 1000 },
      ],
      resources: {
        skillPoints: {
          max: 300,
          points: [
            { timeMs: -500, value: 100 },
            { timeMs: 400, value: 70 },
          ],
        },
        ultimateEnergy: [{ trackId: 'op-3', max: 100, points: [{ timeMs: -500, value: 3 }] }],
        comboWindows: [{ trackId: 'op-3', startMs: 667, endMs: 1000 }],
      },
    });
  });
});
