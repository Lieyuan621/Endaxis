import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import battleUrl from '../../../packages/battle-kernel/compiled/battle.wasm?url';
import { EditorSimulation } from './editorSimulation';
import { loadBattleModule } from '../../../packages/battle-kernel/bridge/loadModule';
import { compileSharedBattleModule } from '../../../packages/battle-kernel/bridge/sharedModule.mjs';
import { SharedTimeline } from './sharedTimeline';

// 只缓存编译后的代码。每个编辑器单独拥有自己的内存。
let modulePromise: Promise<WebAssembly.Module> | undefined;
let sharedModule: ReturnType<typeof compileSharedBattleModule> | undefined;

export async function createSharedTimeline(repository: GameDataRepository) {
  sharedModule ??= fetch(battleUrl)
    .then(async response => {
      if (!response.ok) throw Error('Cannot load battle.wasm (' + response.status + ')');
      return compileSharedBattleModule(await response.arrayBuffer());
    })
    .catch(error => {
      sharedModule = undefined;
      throw error;
    });
  return new SharedTimeline(repository, await sharedModule);
}

export async function createEditorSimulationService(repository: GameDataRepository) {
  modulePromise ??= loadBattleModule(battleUrl).catch(error => {
    modulePromise = undefined;
    throw error;
  });
  return new EditorSimulation(repository, await modulePromise);
}
