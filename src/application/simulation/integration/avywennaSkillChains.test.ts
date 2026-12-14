import { createTestTrack } from '../../../core/project/fixtures/track';
import { firstScenarioEnemy } from '../../../core/project/level';
import { describe, expect, it } from 'vitest';
import { ActionGraphDefinitionRepository } from '../../../core/compiler/actionGraphDefinitionRepository';
import { avywenna } from '../../../data/operators/avywenna.generated';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { ScenarioSimulationService } from '../scenarioSimulationService';
import { createEmptyScenario } from '../../../core/project/createProject';
import { placeSkillGroup } from '../../../ui/timeline/interaction/placeSkillGroup';
import { skillSettings } from '../../../data/combat/skillSettings';

describe('艾维文娜技能召回与实体回收', () => {
  it('真实连携→战技能生成枪、召回并造成伤害', async () => {
    const result = await simulate([
      ['comboSkill', 1],
      ['battleSkill', 200],
    ]);
    const spawned = result.receiptEntries.filter(entry => entry.event === 'AbilityEntitySpawned');
    const finished = result.receiptEntries.filter(entry => entry.event === 'AbilityEntityFinished');
    expect(spawned.length).toBeGreaterThan(0);
    expect(finished).toHaveLength(spawned.length);
    expect(finished.every(entry => entry.frame < 600)).toBe(true);
    expect(
      result.receiptEntries.some(entry => entry.event === 'DamageApplied' && entry.frame > 200),
    ).toBe(true);
  });

  it('真实终结技→战技走完整实体/Buff/回收链', async () => {
    const result = await simulate([
      ['ultimate', 1],
      ['battleSkill', 200],
    ]);
    expect(
      result.receiptEntries.filter(entry => entry.event === 'AbilityEntitySpawned'),
    ).toHaveLength(1);
    expect(
      result.receiptEntries.filter(entry => entry.event === 'AbilityEntityFinished'),
    ).toHaveLength(1);
    expect(result.receiptEntries.some(entry => entry.event === 'DamageApplied')).toBe(true);
  });
});

async function simulate(casts: readonly (readonly [string, number])[]) {
  const operator = avywenna;
  let scenario = createEmptyScenario('full-operator', '艾维文娜技能链');
  scenario.battle.durationFrames = 600;
  firstScenarioEnemy(scenario).enemy.editable.hp = 1e9;
  scenario.tracks[0] = createTestTrack('track:full', operator.slug, {
    operator: { talentStates: { '0': 2, '1': 2 } },
    initialState: { ultimateEnergy: 1000, maxUltimateEnergyOverride: 1000 },
  });
  let serial = 0;
  for (const [skillGroupKey, startFrame] of casts)
    scenario = placeSkillGroup({
      scenario,
      operator,
      trackIndex: 0,
      skillGroupKey,
      startFrame,
      ids: { allocate: kind => `${kind}:full:${serial++}` },
    }).scenario;
  return new ScenarioSimulationService({
    index: {
      actionPrograms: new ActionGraphDefinitionRepository(),
      getCommonDefinitionSources: () => [
        { id: 'shared', buffDefinitions: gameDataRepository.getCommonBuffDefinitions!() },
      ],
      getOperator: slug => (slug === operator.slug ? operator : null),
      getCommonBuffDefinitions: () => gameDataRepository.getCommonBuffDefinitions!(),
      getWeapon: () => null,
      getGear: () => null,
      getGearSet: () => null,
      getGlobalEffect: () => null,
    },
    resources: {
      sharedSpGain: { baseGainEfficiency: 1 },
      spRecoveryPauseDuration: 1.5,
      ultimateEnergySystemUnlocked: true,
      normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
    },
    spellInflictionSettings: skillSettings,
  }).simulate(scenario, 600);
}
