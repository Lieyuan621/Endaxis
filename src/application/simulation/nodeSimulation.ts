import { IndependentBattle } from '../../../packages/battle-kernel/bridge/battle.mjs';
import { prepareBattle } from '../../../packages/battle-kernel/bridge/plan.mjs';
import type { ScenarioDocument } from '../../core/project/schema';
import { readFileSync } from 'node:fs';
import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import { EditorSimulation } from './editorSimulation';

// Node 工具和测试直接读取与网页同一份产物。每个模拟服务独占战斗实例和切面。
let module: WebAssembly.Module | undefined;

export function nodeBattleModule() {
  module ??= new WebAssembly.Module(
    readFileSync(new URL('../../../packages/battle-kernel/compiled/battle.wasm', import.meta.url)),
  );
  return module;
}

export function createNodeSimulation(repository: GameDataRepository, now?: () => number) {
  return new EditorSimulation(repository, nodeBattleModule(), now);
}

/** 逐区间推进、保存切面和还原分支时使用独立会话。 */
export function createNodeBattle(
  repository: GameDataRepository,
  scenario: ScenarioDocument,
  endFrame = scenario.battle.durationFrames,
) {
  return new IndependentBattle(nodeBattleModule(), prepareBattle(repository, scenario, endFrame));
}
