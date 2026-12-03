import { describe, expect, it } from 'vitest';
import { createEmptyScenario } from '@/core/project/createProject';
import type { CombatReceiptEntry } from '@/core/combat/receipt/combatReceipt';
import type {
  TimelineSkillCastViewModel,
  TimelineTrackViewModel,
} from '../timelineEditorViewModel';
import { buildHudPlan } from './hudPlan';

describe('HUD 计划投影', () => {
  it('覆盖主目标切换边界，保留同一敌方状态的独立叠层阶段', () => {
    const scenario = createEmptyScenario('scenario', '双目标');
    if (scenario.level.kind !== 'singleEnemy') throw new Error('expected a default enemy');
    const first = scenario.level.enemy;
    scenario.level = { kind: 'multiEnemies', enemies: [first, { ...first, id: 'other' }] };
    scenario.markers = [{ id: 'switch', kind: 'enemyTargetSwitch', frame: 18, enemyId: 'other' }];
    const receipt = (
      sequence: number,
      frame: number,
      event: string,
      targetId: string,
      data: CombatReceiptEntry['data'],
    ): CombatReceiptEntry => ({ sequence, frame, time: frame / 30, event, targetId, data });
    const visibleBuff = {
      buffId: 'visible',
      instanceId: 101,
      layers: 1,
      enabled: true,
      showInHeadBarCommon: true,
    };
    const plan = buildHudPlan(
      scenario,
      [],
      {
        frame: 30,
        resourceCurves: { sp: { resource: 'sp', maxValue: 300, points: [] }, ultimateEnergy: [] },
        receiptEntries: [
          receipt(1, 0, 'EnemyLifecycleChanged', first.id, { current: 'present' }),
          receipt(2, 0, 'EnemyLifecycleChanged', 'other', { current: 'present' }),
          receipt(3, 3, 'BuffApplied', first.id, visibleBuff),
          receipt(4, 6, 'BuffApplied', 'other', { ...visibleBuff, layers: 3 }),
          receipt(5, 12, 'BuffStackChanged', first.id, { ...visibleBuff, layers: 2 }),
        ],
      },
      {
        track: () => ({ name: '干员' }),
        action: () => ({ name: '战技' }),
        switchName: '切人',
      },
    );
    expect(plan.resources.enemyBuffs).toMatchObject([
      { buffId: 'visible', layers: 1, startMs: 100, endMs: 400, endReason: 'stackChanged' },
      { buffId: 'visible', layers: 2, startMs: 400, endMs: 600, endReason: 'targetChanged' },
      { buffId: 'visible', layers: 3, startMs: 600, endMs: 1000, endReason: 'simulationEnd' },
    ]);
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
        sequence: 10,
        frame: 24,
        time: 0.8,
        event: 'ElementalInflictionApplied',
        targetId: 'enemy',
        data: {
          castId: 'actual',
          outcomeKind: 'attachmentOnly',
          currentElement: 'heat',
          currentLayers: 1,
        },
      },
      {
        sequence: 11,
        frame: 24,
        time: 0.8,
        event: 'ElementalInflictionApplied',
        targetId: 'enemy',
        data: {
          castId: 'actual',
          outcomeKind: 'attachmentOnly',
          currentElement: 'heat',
          currentLayers: 2,
        },
      },
      {
        sequence: 12,
        frame: 25,
        time: 25 / 30,
        event: 'ElementalAttachmentConverted',
        targetId: 'enemy',
        data: {
          consumedBuffId: 'buff_common_energy_shard_attached_fire',
          outputInstanceId: 99,
        },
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
      {
        sequence: 14,
        frame: 26,
        time: 26 / 30,
        event: 'ElementalInflictionApplied',
        targetId: 'op-3',
        data: {
          castId: 'actual',
          outcomeKind: 'attachmentOnly',
          currentElement: 'nature',
          currentLayers: 1,
        },
      },
      {
        sequence: 15,
        frame: 27,
        time: 0.9,
        event: 'BuffApplied',
        targetId: 'enemy',
        data: {
          buffId: 'hidden',
          instanceId: 100,
          icon: 'endaxis:icons/icon_battle_frozen',
          layers: 1,
          showInHeadBarCommon: false,
          showInHeadBarAttached: false,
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
        receiptEntries: receipts,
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
        text: key =>
          ({
            'effects.name.heat_infliction': '灼热附着',
            'effects.name.solidification': '冻结',
          })[key] ?? key,
        buffName: buff => (buff.buffId === 'frozen-status' ? '冻结' : buff.buffId),
        switchName: '切人',
      },
    );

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
          statusEffects: [
            { result: '灼热附着', icon: '/icons/icon_energy_fusion_fire.webp' },
            {
              result: '冻结',
              from: '灼热附着',
              icon: '/icons/icon_battle_frozen.webp',
              fromIcon: '/icons/icon_energy_fusion_fire.webp',
            },
          ],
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
        enemyBuffs: [
          {
            buffId: 'frozen-status',
            name: '冻结',
            startMs: 833,
            endMs: 1000,
            endReason: 'simulationEnd',
            startSequence: 13,
            layers: 2,
            displayCount: 2,
            maxStackCount: 1,
            icon: '/icons/icon_battle_frozen.webp',
          },
        ],
      },
    });
  });
});
