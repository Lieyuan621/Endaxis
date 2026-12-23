import { IndependentBattle } from '../../../../packages/battle-kernel/bridge/battle.mjs';
import { prepareEditableBattle } from '../../../../packages/battle-kernel/bridge/plan.mjs';
import type { BattleInputRecording } from '../../../core/input-recording/battleInputRecording';
import type { ScenarioDocument } from '../../../core/project/schema';
import { gameDataRepository } from '../../../data/gameDataRepository';
import { compileTimelineReplacement } from '../battlePreview';
import { nodeBattleModule } from '../nodeSimulation';
import {
  projectBattleInputRecording,
  type BattleInputReplayOptions,
} from '../replayBattleInputRecording';

/** 连同实际执行的回执返回，便于和固化成普通技能块后的战斗逐条对照。 */
export function replayRecording(
  scenario: ScenarioDocument,
  input: BattleInputRecording,
  offset = 0,
  options: BattleInputReplayOptions = {},
) {
  const { plan, compiler } = prepareEditableBattle(gameDataRepository, scenario);
  const session = new IndependentBattle(nodeBattleModule(), plan);
  const actions = projectBattleInputRecording(scenario, input, offset, options, recording => {
    session.reset();
    session.replaceFuture(
      compileTimelineReplacement(compiler, recording.scenario, gameDataRepository, {
        recording: { ...recording, fullReceipts: true },
      }),
    );
    session.advance(recording.endFrame);
    return session.readHistory();
  });
  return { ...actions, session };
}
