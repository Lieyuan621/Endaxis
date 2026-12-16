import type { SkillInputGroup } from '../../core/combat/runtime/combatInputRuntime';
import { indexFrameInputs } from '../../core/combat/runtime/scheduledMarkerInputs';
import {
  compileScenarioSkillInputs,
  compileScenarioMarkerInputs,
} from '../../core/compiler/compileScenarioInputs';
import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import type { ScenarioDocument } from '../../core/project/schema';
import type { ScheduledCombatFrameInput } from './combatInputSchedule';

/**
 * 旧轴修复把各段拆成固定帧后，仅解析其人工输入，不编译技能动作或构筑。
 * 连续组仍需要动态排程；自定义技能程序由应用层另行编译，并在对应输入提交时绑定。
 */
export function compileFixedCombatInputSchedule(
  scenario: ScenarioDocument,
  index: Pick<GameDataRepository, 'getOperator'> &
    Partial<Pick<GameDataRepository, 'getConsumable'>>,
): readonly ScheduledCombatFrameInput[] {
  if (
    scenario.tracks.some(track =>
      track?.skillCasts.some(
        cast => !cast.presentation?.disabled && cast.customDefinition !== undefined,
      ),
    )
  ) {
    throw new Error('custom skill definitions require a compiled input schedule');
  }
  const schedule = compileCombatInputSchedule(scenario, index);
  if (schedule.groups.length > 0) throw new Error('casts require a continuation schedule');
  return schedule.inputs;
}

/** 只解析人工排程；连续组的实际接续帧由输入阶段决定。 */
export function compileCombatInputSchedule(
  scenario: ScenarioDocument,
  index: Pick<GameDataRepository, 'getOperator'> &
    Partial<Pick<GameDataRepository, 'getConsumable'>>,
): { inputs: readonly ScheduledCombatFrameInput[]; groups: readonly SkillInputGroup[] } {
  const { inputs, groups } = compileScenarioSkillInputs(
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
  const frames = indexFrameInputs(markers, inputs);
  return { inputs: [...frames.values()].sort((left, right) => left.frame - right.frame), groups };
}
