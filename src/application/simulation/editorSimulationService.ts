import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import battleUrl from '../../../packages/battle-kernel/compiled/battle.wasm?url';
import { EditorSimulation } from './editorSimulation';
import { loadBattleModule } from '../../../packages/battle-kernel/bridge/loadModule';

// 只缓存编译后的代码。每个编辑器单独拥有自己的内存。
let modulePromise: Promise<WebAssembly.Module> | undefined;

export async function createEditorSimulationService(repository: GameDataRepository) {
  modulePromise ??= loadBattleModule(battleUrl).catch(error => {
    modulePromise = undefined;
    throw error;
  });
  return new EditorSimulation(repository, await modulePromise);
}
