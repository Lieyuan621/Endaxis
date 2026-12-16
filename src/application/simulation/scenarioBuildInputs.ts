import { mapLevelEnemies } from '../../core/project/level';
import { mapScenarioTracks } from '../../core/project/scenarioTracks';
import type { ScenarioDocument } from '../../core/project/schema';

/** 开场属性计算与缓存共用这份输入。忽略轴上操作和出入场，所有敌人在第 0 帧同时出生。 */
export function scenarioBuildInputs(scenario: ScenarioDocument) {
  const { resourceRules, random, automaticPickup, automaticControlSwitches, comboSkillPriority } =
    scenario.battle;
  return {
    tracks: mapScenarioTracks(scenario, track => ({ ...track, skillCasts: [] })).tracks,
    level: mapLevelEnemies(scenario.level, instance => ({
      ...instance,
      enemy: { ...instance.enemy, lifecycle: { spawnFrame: 0, presenceChanges: [] } },
    })),
    mechanics: scenario.mechanics,
    globalConfig: scenario.globalConfig,
    battle: {
      resourceRules,
      random,
      automaticPickup,
      automaticControlSwitches,
      comboSkillPriority,
    },
  };
}
