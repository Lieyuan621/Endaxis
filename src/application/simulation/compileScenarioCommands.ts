import {
  compileScenarioSkillInputs,
  compileScenarioMarkerInputs,
} from '../../core/compiler/compileScenarioInputs';
import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import type { ScenarioDocument } from '../../core/project/schema';
/** 将编辑器中的块和标记解析为输入，保留各类事件原有的提交阶段和声明顺序。 */
export function compileScenarioCommands(
  scenario: ScenarioDocument,
  index: Pick<GameDataRepository, 'getOperator'> &
    Partial<Pick<GameDataRepository, 'getConsumable'>>,
) {
  const schedule = compileScenarioSkillInputs(
    scenario.tracks
      .filter(track => track !== null)
      .map(track => ({
        track,
        operator:
          track.operator && track.skillCasts.some(cast => !cast.presentation?.disabled)
            ? index.getOperator(track.operator.operatorSlug)
            : null,
      })),
  );
  const markers = compileScenarioMarkerInputs(scenario);
  for (const use of markers.consumableUses) {
    if (!index.getConsumable)
      throw new Error('consumable game data is required by the input schedule');
    if (!index.getConsumable(use.consumableId))
      throw new Error(`unknown consumable '${use.consumableId}'`);
  }
  return { ...schedule, markers };
}
