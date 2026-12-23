import type {
  GearSetDefinition,
  GearDefinition,
} from '../../../core/game-data/equipmentDefinition';
import type {
  ActionGraphDefinition,
  ActionGraphResourceDefinition,
} from '../../../../packages/game-data-contract/src/actionGraph';
import type {
  OperatorDefinition,
  SkillDefinition,
} from '../../../core/game-data/operatorDefinition';
import { firstScenarioEnemy } from '../../../core/project/level';
import { createEmptyScenario } from '../../../core/project/createProject';
import { createTestTrack } from '../../../core/project/fixtures/track';
import { commonBuffDefinitions } from '../../../data/buffs/commonDefinitions';
import { perlica } from '../../../data/operators/perlica.generated';
import { createGameDataRepository } from '../../../data/createGameDataRepository';
import { createNodeBattle } from '../nodeSimulation';
import { skillCast } from './battleFixture';

interface SkillGraphOptions {
  gearSet?: GearSetDefinition;
  entry?: string;
  blackboard?: SkillDefinition['blackboard'];
  entityBlackboard?: OperatorDefinition['entityBlackboard'];
  buffs?: OperatorDefinition['buffDefinitions'];
  starts?: number[];
  scheduledSequences?: SkillDefinition['scheduledSequences'];
  controlled?: boolean;
  enemyCount?: number;
  endFrame?: number;
}

/** 用一段普攻承载待测动作图，从正式战斗回执观察图的效果。 */
export function graphBattle(
  graph: ActionGraphDefinition | ActionGraphResourceDefinition,
  options: SkillGraphOptions = {},
) {
  const {
    entry = 'entry',
    blackboard = {},
    entityBlackboard,
    buffs,
    starts = [0],
    endFrame = 60,
  } = options;
  const skill: SkillDefinition = {
    ...perlica.skills[0]!,
    blackboard,
    actionGraph: 'main' in graph ? graph : { main: graph, macros: {} },
    scheduledSequences: options.scheduledSequences ?? [
      { startFrame: 0, endFrame: 15, sequence: { $sequence: entry } },
    ],
  };
  const operator: OperatorDefinition = {
    ...perlica,
    entityBlackboard: { ...perlica.entityBlackboard, ...entityBlackboard },
    buffDefinitions: { ...perlica.buffDefinitions, ...buffs },
  };
  const gearSet = options.gearSet;
  const gears: GearDefinition[] = gearSet
    ? (['armor', 'gloves', 'accessory'] as const).map(slotType => ({
        slug: slotType,
        slotType,
        gearSetSlug: gearSet.slug,
        levelRequirement: 1,
        baseDefense: 0,
        traits: [],
      }))
    : [];
  const scenario = createEmptyScenario('graph', '动作图');
  scenario.battle.resourceRules.spRecoveryPerSecond = 0;
  scenario.tracks[0] = createTestTrack('owner', operator.slug, {
    ...(gearSet && {
      gears: {
        armor: { gearSlug: 'armor', artificingLevels: [] },
        gloves: { gearSlug: 'gloves', artificingLevels: [] },
        accessory1: { gearSlug: 'accessory', artificingLevels: [] },
        accessory2: null,
      },
    }),
    skillCasts: starts.map(frame => ({
      ...skillCast('probe:' + frame, 'basicAttack', skill.key, frame),
      customDefinition: skill,
    })),
  });
  if (options.controlled === false) {
    scenario.battle.automaticControlSwitches = false;
    scenario.tracks[1] = scenario.tracks[0];
    scenario.tracks[0] = createTestTrack('main', operator.slug);
  }
  if (options.enemyCount !== undefined) {
    const enemy = firstScenarioEnemy(scenario);
    scenario.level = {
      kind: 'multiEnemies',
      enemies: Array.from({ length: options.enemyCount }, (_, i) => ({
        ...enemy,
        id: 'enemy:' + i,
      })),
    };
  }
  const repository = createGameDataRepository({
    revision: 'graph',
    operators: [operator],
    gears,
    gearSets: gearSet ? [gearSet] : [],
    commonDefinitionSources: [{ id: 'common', buffDefinitions: commonBuffDefinitions }],
  });
  return createNodeBattle(repository, scenario, endFrame);
}
