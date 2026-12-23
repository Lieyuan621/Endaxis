import type { GameDataRepository } from '../../../src/core/game-data/gameDataRepository';
import type { ScenarioDocument } from '../../../src/core/project/schema';
import type { PreparedBattle } from './client.mjs';
import { prepareBattle as prepare } from './plan.mjs';

/** 编译一次，供同一份输入的多次模拟或多场独立战斗使用。 */
export function prepareBattle(
  repository: GameDataRepository,
  scenario: ScenarioDocument,
  end: number = scenario.battle.simulationRange?.endFrame ?? scenario.battle.durationFrames,
): PreparedBattle {
  return prepare(repository, scenario, end);
}
