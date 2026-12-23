import { IndependentBattle } from '../../../../packages/battle-kernel/bridge/battle.mjs';
import { Builder } from '../../../../packages/battle-kernel/bridge/plan.mjs';
import {
  compileScenarioRuntimeAssembly,
  type CompileScenarioRuntimeAssemblyOptions,
} from '../../../core/compiler/compileScenarioRuntimeAssembly';
import type { ScenarioDocument, SkillCastDocument } from '../../../core/project/schema';
import { nodeBattleModule } from '../nodeSimulation';
import { standardCombatRules } from '../standardCombatConfig';

export interface BattleFixture {
  scenario: ScenarioDocument;
  endFrame: number;
  options: CompileScenarioRuntimeAssemblyOptions;
}

/** 测试可以替换资源规则和定义目录，使用正式编译器及同一份 Wasm。 */
export function createFixtureBattle({ scenario, endFrame, options }: BattleFixture) {
  const compiled = {
    ...standardCombatRules(),
    ...compileScenarioRuntimeAssembly(scenario, options),
  };
  const plan = new Builder(compiled).build(scenario, endFrame);
  return new IndependentBattle(nodeBattleModule(), plan);
}

export function simulateFixture(input: BattleFixture) {
  return createFixtureBattle(input).run();
}

/** 返回连续推进的结果，调用方持有的会话则从切面重跑到相同的帧。 */
export function restoreAndAdvance(battle: IndependentBattle, frame: number) {
  const checkpoint = battle.save();
  try {
    battle.advance(frame);
    const uninterrupted = battle.collectResult();
    battle.restore(checkpoint);
    battle.advance(frame);
    return uninterrupted;
  } finally {
    battle.release(checkpoint);
  }
}

export function skillCast(
  id: string,
  skillGroupKey: string,
  skillKey: string,
  startFrame: number,
): SkillCastDocument {
  return {
    id,
    source: { kind: 'operatorSkill', skillGroupKey, skillKey },
    placement: { startFrame },
  };
}
