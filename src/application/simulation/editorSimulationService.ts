import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import battleUrl from '../../../packages/battle-kernel/compiled/battle.wasm?url';
import { EditorSimulation } from './editorSimulation';
import { loadBattleModule } from '../../../packages/battle-kernel/bridge/loadModule';

// 每个线程只编译一次模块。仓库变化时重新创建战斗会话，不共用内存或切面。
let modulePromise: Promise<WebAssembly.Module> | undefined;

export async function createEditorSimulationService(repository: GameDataRepository) {
  modulePromise ??= loadBattleModule(battleUrl).catch(error => {
    modulePromise = undefined;
    throw error;
  });
  return new EditorSimulation(repository, await modulePromise);
}
