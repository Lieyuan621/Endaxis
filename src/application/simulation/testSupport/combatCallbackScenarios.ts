import type { GameDataRepository } from '../../../core/game-data/gameDataRepository';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { firstScenarioEnemy } from '../../../core/project/level';
import { skillFixture } from '../../../test/skillFixture';
import { createDefaultOperatorInstance } from '../../editor/loadoutBuildFactory';
import { placeSkillGroup } from '../../editor/skillGroupPlacement';

/** 每次放置独立计数；对照场景可复用相同前缀，但同一次多段放置不能共享释放身份。 */
export function numberedPlacementIds(prefix: string) {
  let nextId = 0;
  return { allocate: (kind: string) => `${kind}:${prefix}:${++nextId}` };
}

export function mingheThunderScenario(gameDataRepository: GameDataRepository) {
  const operator = gameDataRepository.getOperator('minghe')!;
  let scenario = createEmptyScenario('scenario:minghe-thunder', '明河殷雷');
  scenario.battle.durationFrames = 900;
  scenario.tracks[0] = createTestTrack('track:minghe', operator.slug, {
    operator: createDefaultOperatorInstance(operator),
  });
  const ids = numberedPlacementIds('minghe-thunder');
  for (const [skillGroupKey, skillKey, startFrame] of [
    ['battleSkill', 'chr_0037_minghe_normalskill_1', 1],
    ['comboSkill', 'chr_0037_minghe_combo_skill', 120],
    ['battleSkill', 'chr_0037_minghe_normalskill_2', 240],
    ['ultimate', 'chr_0037_minghe_ultimate_skill', 450],
  ] as const) {
    scenario = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator,
      skillGroupKey,
      skillKey,
      startFrame,
      ids,
    }).scenario;
  }
  return scenario;
}

export function kayProjectileScenario() {
  const scenario = createEmptyScenario('kay:callback', 'kay');
  const track = createTestTrack('track:kay', 'kay', {
    operator: { talentStates: { 0: 2, 1: 2 } },
  });
  scenario.tracks[0] = track;
  const key = 'chr_0040_sweetpie_attack1';
  track.skillCasts = [
    {
      id: 'trigger',
      placement: { startFrame: 15 },
      source: { kind: 'operatorSkill', skillGroupKey: 'basicAttack', skillKey: key },
      customDefinition: skillFixture({
        key,
        timelineBlockFrames: 10,
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'apply' } }],
        actionGraph: {
          main: {
            nodes: {
              apply: {
                action: {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'buff_chr_0040_sweetpie_passive_talent2_do' }],
                    targets: { kind: 'owner' },
                  },
                },
                next: null,
              },
            },
          },
          macros: {},
        },
      }),
    },
  ];
  return scenario;
}

export function laevatainDeathScenario(spawnFrame: number, automaticDeath: boolean) {
  const scenario = createEmptyScenario('laevatain:callback', 'laevatain');
  const track = createTestTrack('track:laevatain', 'laevatain', {
    operator: { talentStates: { 0: 3 } },
  });
  scenario.tracks[0] = track;
  scenario.battle.enemyAutomaticDeath = automaticDeath;
  scenario.level = {
    kind: 'multiEnemies',
    enemies: [
      firstScenarioEnemy(scenario),
      {
        id: 'enemy:second',
        name: '第二个敌人',
        enemy: {
          ...structuredClone(firstScenarioEnemy(scenario).enemy),
          lifecycle: { spawnFrame, presenceChanges: [], deathFrame: 30 },
        },
      },
    ],
  };
  track.skillCasts = [
    {
      id: 'inflict',
      placement: { startFrame: 15 },
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'basicAttack',
        skillKey: 'chr_0016_laevat_attack1',
      },
      customDefinition: skillFixture({
        key: 'chr_0016_laevat_attack1',
        timelineBlockFrames: 10,
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'inflict' } }],
        actionGraph: {
          main: {
            nodes: {
              inflict: {
                action: {
                  kind: 'applyElementalInfliction',
                  parameters: {
                    element: 'heat',
                    isExtra: false,
                    target: { kind: 'enemyByTags', tagQueryType: 'hasAll', tags: [] },
                  },
                },
                next: null,
              },
            },
          },
          macros: {},
        },
      }),
    },
  ];
  return scenario;
}
