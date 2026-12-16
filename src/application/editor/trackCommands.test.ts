import { createTestTrack } from '../../core/project/fixtures/track';
import { describe, expect, it } from 'vitest';
import { zhuangFangyi } from '../../data/operators/zhuang-fangyi.generated';
import { createDefaultOperatorInstance } from './loadoutBuildFactory';
import { createEmptyScenario } from '../../core/project/createProject';
import type { ScenarioDocument } from '../../core/project/schema';
import {
  updateTrackGearArtificing,
  updateTrackOperatorInstance,
  updateTrackWeaponInstance,
} from './trackCommands';

function equippedScenario(): ScenarioDocument {
  const scenario = createEmptyScenario('scenario', 'Scenario');

  scenario.tracks[0] = createTestTrack('track:0', 'operator', {
    operator: { skillLevels: {} },
    weapon: {
      weaponSlug: 'weapon',
      level: 90,
      tuned: true,
      potential: 0,
      traitLevels: [1, 1, 1],
    },
    gears: {
      armor: {
        gearSlug: 'armor',
        artificingLevels: [0, 0],
      },
      gloves: null,
      accessory1: null,
      accessory2: null,
    },
  });
  return scenario;
}

describe('trackCommands', () => {
  it('庄方宜降低终结技能量上限时，同一次编辑收紧初始充能，保留原文档用于撤销', () => {
    const source = equippedScenario();
    source.tracks[0]!.operator = { ...createDefaultOperatorInstance(zhuangFangyi), potential: 0 };
    source.tracks[0]!.initialState.ultimateEnergy = 240;
    const updated = updateTrackOperatorInstance(source, 0, { potential: 4 }, zhuangFangyi);
    expect(updated.tracks[0]!.initialState.ultimateEnergy).toBe(204);
    expect(source.tracks[0]!.initialState.ultimateEnergy).toBe(240);
    expect(
      updateTrackOperatorInstance(updated, 0, { potential: 0 }, zhuangFangyi).tracks[0]!
        .initialState.ultimateEnergy,
    ).toBe(204);
    source.tracks[0]!.initialState.ultimateEnergy = 100;
    expect(
      updateTrackOperatorInstance(source, 0, { potential: 4 }, zhuangFangyi).tracks[0]!.initialState
        .ultimateEnergy,
    ).toBe(100);
    source.tracks[0]!.initialState = { ultimateEnergy: 240, maxUltimateEnergyOverride: 300 };
    expect(
      updateTrackOperatorInstance(source, 0, { potential: 4 }, zhuangFangyi).tracks[0]!.initialState
        .ultimateEnergy,
    ).toBe(240);
  });
  it('修改面板传入的词条数组不影响已提交的轨道和撤销快照', () => {
    const before = equippedScenario();
    const traitLevels = [2, 3, 1];
    const after = updateTrackWeaponInstance(before, 0, { traitLevels });
    traitLevels[1] = 6;
    expect(before.tracks[0]!.weapon!.traitLevels).toEqual([1, 1, 1]);
    expect(after.tracks[0]!.weapon!.traitLevels).toEqual([2, 3, 1]);
    expect(after.tracks[0]!.operator).toBe(before.tracks[0]!.operator);
  });
  it('rejects malformed inputs and builds that are not equipped by the track', () => {
    const scenario = equippedScenario();
    expect(() => updateTrackOperatorInstance(scenario, 0, { potential: -1 })).toThrow(
      'operator potential',
    );
    expect(() => updateTrackWeaponInstance(scenario, 0, { level: 0 })).toThrow('weapon level');
    expect(() => updateTrackWeaponInstance(scenario, 0, { traitLevels: [0] })).toThrow(
      'weapon trait level 0',
    );
    expect(() => updateTrackGearArtificing(scenario, 0, { gloves: [0] })).toThrow(
      "track 0 has no gear instance in 'gloves'",
    );
  });
});
