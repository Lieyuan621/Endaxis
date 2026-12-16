import { createTestTrack } from '../../../core/project/fixtures/track';
import { describe, expect, it } from 'vitest';
import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { createEmptyScenario } from '../../../core/project/createProject';
import {
  projectTimelineDamageAnalysis,
  projectPublishedTimelineDamageAnalysis,
} from './timelineDamageAnalysis';
import { computed, shallowRef } from 'vue';
import { createTimelineSampleScenario } from '../timelineSampleScenario';
import { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';

describe('projectTimelineDamageAnalysis', () => {
  it('全部敌人的伤害计入总量和贡献，能力实体转伤不重复计算', () => {
    const scenario = createTimelineSampleScenario();
    const sourceId = scenario.tracks[0]!.id;
    const result = projectTimelineDamageAnalysis(
      new CombatObjectOrigins(
        ['enemy', 'enemy:second', 'track:1', 'ability-entity:1'].map((targetId, sequence) => ({
          sequence,
          frame: sequence * 30,
          time: sequence,
          event: 'DamageApplied',
          sourceId,
          targetId,
          data: { value: (sequence + 1) * 100, damageType: 'physical' },
        })),
      ),
      scenario,
      String,
      String,
    );
    expect(result.totalDamage).toBe(300);
    expect(result.byOperator.map(entry => entry.value)).toEqual([300]);
    expect(result.byContribution.map(entry => entry.value)).toEqual([300]);
  });
  it('按直接提供者汇总贡献，保留负贡献并与攻击者总伤害守恒', () => {
    const scenario = createTimelineSampleScenario();
    const attacker = scenario.tracks[0]!;
    const provider = scenario.tracks[1]!;
    const result = projectTimelineDamageAnalysis(
      new CombatObjectOrigins([
        {
          sequence: 0,
          frame: 0,
          time: 0,
          event: 'DamageApplied',
          sourceId: attacker.id,
          targetId: 'enemy',
          data: { value: 80, damageType: 'physical', 'damageScale:normal:attacker': 0.8 },
          appliedDamageModifiers: [
            {
              kind: 'damageScale',
              zone: 'normal',
              side: 'attacker',
              sourceId: provider.id,
              buffId: 'negative',
              addition: -0.2,
            },
          ],
        },
      ]),
      scenario,
      String,
      String,
    );
    expect(result.totalDamage).toBe(80);
    expect(result.byOperator[0]!.value).toBe(80);
    expect(result.byContribution.map(entry => entry.value)).toEqual([100, expect.closeTo(-20)]);
    expect(result.byContribution).toMatchObject([
      { key: '0', self: 100, external: 0 },
      { key: '1', self: 0, external: expect.closeTo(-20) },
    ]);
    expect(result.byContribution.reduce((sum, entry) => sum + entry.value, 0)).toBeCloseTo(80);
  });

  it('贡献按总量排序，干员的伤害和对他人的增益始终随总量一起移动', () => {
    const scenario = createTimelineSampleScenario();
    const attacker = scenario.tracks[0]!,
      provider = scenario.tracks[1]!;
    const result = projectTimelineDamageAnalysis(
      new CombatObjectOrigins([
        {
          sequence: 0,
          frame: 0,
          time: 0,
          event: 'DamageApplied',
          sourceId: attacker.id,
          targetId: 'enemy',
          data: { value: 200, damageType: 'physical', 'damageScale:normal:attacker': 2 },
          appliedDamageModifiers: [
            {
              kind: 'damageScale',
              zone: 'normal',
              side: 'attacker',
              sourceId: provider.id,
              buffId: 'positive',
              addition: 1,
            },
          ],
        },
        {
          sequence: 1,
          frame: 1,
          time: 1 / 30,
          event: 'DamageApplied',
          sourceId: provider.id,
          targetId: 'enemy',
          data: { value: 40, damageType: 'heat' },
        },
      ]),
      scenario,
      String,
      String,
    );
    expect(result.byContribution).toMatchObject([
      { key: '1', self: 40, external: expect.closeTo(100, 10), value: expect.closeTo(140, 10) },
      { key: '0', self: expect.closeTo(100, 10), external: 0, value: expect.closeTo(100, 10) },
    ]);
  });

  it('keeps owner and analysis range paired with the published receipt across edits and publication', () => {
    const original = createEmptyScenario('snapshot', 'snapshot');
    original.battle.simulationRange = { startFrame: 0, endFrame: 300 };
    original.tracks[0] = createTestTrack('track:1', 'perlica', {
      operator: {
        trustLevel: 0,
        skillLevels: { basicAttack: 1, battleSkill: 1, comboSkill: 1, ultimate: 1 },
      },
    });
    const receipt: CombatReceiptEntry = {
      sequence: 1,
      frame: 90,
      time: 3,
      event: 'DamageApplied',
      sourceId: 'track:1',
      targetId: 'enemy',
      data: { value: 300, damageType: 'electric' },
    };
    const published = shallowRef<Parameters<typeof projectPublishedTimelineDamageAnalysis>[0]>({
      scenario: original,
      origins: new CombatObjectOrigins([receipt]),
    });
    const analysis = computed(() =>
      projectPublishedTimelineDamageAnalysis(published.value, String, String),
    );
    const edited = structuredClone(original);
    edited.tracks[0]!.operator!.operatorSlug = 'arclight';
    edited.battle.simulationRange!.startFrame = 60;
    // Waiting/failed runs retain this entire snapshot, not just its damage array.
    expect(analysis.value.byOperator[0]?.label).toBe('perlica');
    expect(analysis.value.dps).toBe(100);
    published.value = {
      scenario: edited,
      origins: new CombatObjectOrigins([receipt]),
    };
    expect(analysis.value.byOperator[0]?.label).toBe('arclight');
    expect(analysis.value.dps).toBe(300);
    published.value = null;
    expect(analysis.value.totalDamage).toBe(0);
    expect(analysis.value.byOperator).toEqual([]);
  });

  it('groups resolved damage by cast owner and type without capping to remaining health', () => {
    const scenario = createEmptyScenario('scenario:1', 'test');
    scenario.battle.prepFrames = 30;
    scenario.tracks[0] = {
      id: 'track:1',
      operator: null,
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      initialState: { ultimateEnergy: 0 },
      skillCasts: [
        {
          id: 'cast:1',
          source: { kind: 'operatorSkill', skillGroupKey: 'g', skillKey: 's' },
          placement: { startFrame: 30 },
        },
      ],
    };
    const receipt = (frame: number, value: number, actualDamage: number): CombatReceiptEntry => ({
      frame,
      time: frame / 30,
      sequence: frame,
      event: 'DamageApplied',
      sourceId: 'ability-entity',
      targetId: 'enemy',
      data: {
        value,
        actualDamage,
        remainingHealth: 0,
        isCritical: false,
        damageType: 'heat',
        castId: 'cast:1',
      },
    });

    const result = projectTimelineDamageAnalysis(
      new CombatObjectOrigins([receipt(60, 100, 10), receipt(90, 200, 0)]),
      scenario,
      index => `干员 ${index + 1}`,
      type => type,
      () => '#112233',
      () => '#445566',
    );
    expect(result.totalDamage).toBe(300);
    expect(result.rotationSeconds).toBe(3);
    expect(result.dps).toBe(100);
    expect(result.byOperator[0]).toMatchObject({ label: '干员 1', value: 300, ratio: 1 });
    expect(result.byOperator[0]?.color).toBe('#112233');
    expect(result.byDamageType[0]).toMatchObject({
      key: 'heat',
      value: 300,
      color: '#445566',
    });
  });

  it('uses frame zero as the default analysis start and filters negative preparation damage', () => {
    const scenario = createEmptyScenario('scenario:1', 'test');
    scenario.battle.prepFrames = 30;
    const entries: CombatReceiptEntry[] = [
      {
        frame: -10,
        time: -1 / 3,
        sequence: 1,
        event: 'DamageApplied',
        sourceId: 'unknown',
        targetId: 'enemy',
        data: { value: 50, damageType: 'physical' },
      },
      {
        frame: 60,
        time: 2,
        sequence: 2,
        event: 'DamageApplied',
        sourceId: 'unknown',
        targetId: 'enemy',
        data: { value: 80, damageType: 'physical' },
      },
    ];
    const result = projectTimelineDamageAnalysis(
      new CombatObjectOrigins(entries),
      scenario,
      String,
      String,
    );
    expect(result.totalDamage).toBe(80);
    expect(result.unattributedDamage).toBe(80);
  });

  it('honors an explicit negative simulation start inside the preparation range', () => {
    const scenario = createEmptyScenario('scenario:1', 'test');
    scenario.battle.prepFrames = 30;
    scenario.battle.simulationRange = { startFrame: -15 };
    const entries: CombatReceiptEntry[] = [
      {
        frame: -20,
        time: -2 / 3,
        sequence: 1,
        event: 'DamageApplied',
        sourceId: 'unknown',
        targetId: 'enemy',
        data: { value: 50, damageType: 'physical' },
      },
      {
        frame: -10,
        time: -1 / 3,
        sequence: 2,
        event: 'DamageApplied',
        sourceId: 'unknown',
        targetId: 'enemy',
        data: { value: 80, damageType: 'physical' },
      },
    ];
    const result = projectTimelineDamageAnalysis(
      new CombatObjectOrigins(entries),
      scenario,
      String,
      String,
    );
    expect(result.totalDamage).toBe(80);
    expect(result.rotationSeconds).toBeCloseTo(5 / 30);
  });
});
