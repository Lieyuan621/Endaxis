import { generatedEnemyStages } from './enemies/generated/stages.generated';
import { generatedSkillSettings } from './combat/skillSettings.generated';
import { generatedEnemyDefinitions } from './enemies/generated/index.generated';
import { commonBuffDefinitions } from './buffs/commonDefinitions';
import { contingencyContractBuffDefinitions } from './contingencyContract/definitions';
import { contingencyContractMechanicDefinitions } from './contingencyContract/contingencyContractAdapter';
import { consumableBuffDefinitions, consumableDefinitions } from './consumables';
import { GLOBAL_EFFECT_PRESETS } from './globalEffectPresets';
import type { GameDataRepositoryInput } from './createGameDataRepository';

/** 正式仓库与按项目加载的仓库共用同一份基础定义，程序目录仍由各仓库独立建立。 */
export const sharedGameData = {
  revision: generatedSkillSettings.revision,
  commonDefinitionSources: [
    { id: 'common-buffs', buffDefinitions: commonBuffDefinitions },
    { id: 'contingency-contracts', buffDefinitions: contingencyContractBuffDefinitions },
    { id: 'consumables', buffDefinitions: consumableBuffDefinitions },
  ],
  enemies: generatedEnemyDefinitions,
  enemyStages: generatedEnemyStages,
  mechanics: contingencyContractMechanicDefinitions,
  consumables: consumableDefinitions,
  globalEffects: GLOBAL_EFFECT_PRESETS,
} satisfies GameDataRepositoryInput;
