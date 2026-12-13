import { createGameDataRepository } from './createGameDataRepository';
import { sharedGameData } from './sharedGameData';

import { operatorDefinitions } from './operators';
import { gearDefinitions, gearSetDefinitions, weaponDefinitions } from './equipment';

export { createGameDataRepository } from './createGameDataRepository';
export type { GameDataRepositoryInput } from './createGameDataRepository';

/** 需要完整构筑目录的离线任务使用此仓库。 */
export const gameDataRepository = createGameDataRepository({
  ...sharedGameData,
  operators: operatorDefinitions,
  weapons: weaponDefinitions,
  gears: gearDefinitions,
  gearSets: gearSetDefinitions,
});
