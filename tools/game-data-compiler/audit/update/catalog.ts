import type { EnemyDefinition } from '../../../../packages/game-data-contract/src/enemies';
import { operatorDefinitions } from '../../../../src/data/operators';
import {
  gearDefinitions,
  gearSetDefinitions,
  weaponDefinitions,
} from '../../../../src/data/equipment';
import { sharedGameData } from '../../../../src/data/sharedGameData';
import { contingencyContractTags } from '../../../../src/data/contingencyContract/contingencyContractCatalog';
import { GAMEPLAY_TAG_PATHS } from '../../../../src/data/combat/gameplayTagCatalog.generated';
import { GAMEPLAY_TAG_PREDEFINE } from '../../../../src/data/combat/gameplayTagPredefine.generated';
import {
  generatedSkillSettings,
  skillInputTiming,
} from '../../../../src/data/combat/skillSettings.generated';
import { BATTLE_COMMAND_MAPPING_CONFIG } from '../../../../src/data/combat/battleCommandMappingCatalog.generated';
import {
  MOVEMENT_SETTING_DEFAULT,
  GAMEPLAY_MISC_SETTING,
} from '../../../../src/data/combat/movementSettingCatalog.generated';
import { HIT_STOP_NAMED_CURVE_DEFINITIONS } from '../../../../src/data/combat/hitStopCurveCatalog.generated';
import * as timeDilation from '../../../../src/data/combat/timeDilationCatalog.generated';
import { indexGameImages } from '../../../../src/core/game-data/imageCatalog';
import { imagePaths } from '../../../../src/imageCatalog.generated';
function index<T>(items: readonly T[], id: (item: T) => string) {
  const result = new Map<string, T>();
  for (const item of items) {
    const key = id(item);
    if (result.has(key)) throw new Error(`定义身份重复 ${key}`);
    result.set(key, item);
  }
  return Object.fromEntries(result);
}

function keys(values: Iterable<string>) {
  return Object.fromEntries(Array.from(values, key => [key, true]));
}

/** 读取编辑器实际注册的对象。同一出生配置可在不同关卡重复使用，技能引用也只在组内唯一。 */
export function catalog() {
  const stages = sharedGameData.enemyStages;
  const spawns = stages.flatMap(stage =>
    stage.enemies.map(spawn => ({
      key: `${stage.id}/${spawn.id}`,
      spawn,
    })),
  );
  return {
    干员: index(operatorDefinitions, x => x.slug),
    技能引用: keys(
      operatorDefinitions.flatMap(op =>
        op.skillGroups.flatMap(group =>
          [...group.skillIds, ...(group.variants ?? []).flatMap(v => v.skillIds)].map(
            id => `${op.slug}/${group.key}/${id}`,
          ),
        ),
      ),
    ),
    武器: index(weaponDefinitions, x => x.slug),
    装备: index(gearDefinitions, x => x.slug),
    套装: index(gearSetDefinitions, x => x.slug),
    消耗品: index(sharedGameData.consumables, x => x.id),
    敌人: index(sharedGameData.enemies, x => x.id),
    关卡: index(stages, x => x.id),
    出生配置: index(spawns, x => x.key),
    出生选项: keys([
      ...spawns.flatMap(({ key, spawn }) =>
        (spawn.birthBuffs ?? []).filter(buff => buff.supported).map(buff => `${key}/${buff.key}`),
      ),
      ...sharedGameData.enemies.flatMap((enemy: EnemyDefinition) =>
        (enemy.birthBuffs ?? [])
          .filter(buff => buff.supported)
          .map(buff => `${enemy.id}/${buff.key}`),
      ),
    ]),
    合约指标: index(contingencyContractTags, x => String(x.tagId)),
    机制: index(sharedGameData.mechanics, x => x.id),
    公共状态: Object.fromEntries(
      sharedGameData.commonDefinitionSources.flatMap(({ id, buffDefinitions }) =>
        Object.entries(buffDefinitions).map(([key, value]) => [`${id}/${key}`, value]),
      ),
    ),
    战斗设置: {
      generatedSkillSettings,
      skillInputTiming,
      BATTLE_COMMAND_MAPPING_CONFIG,
      MOVEMENT_SETTING_DEFAULT,
      GAMEPLAY_MISC_SETTING,
      HIT_STOP_NAMED_CURVE_DEFINITIONS,
      ...timeDilation,
    },
    标签: keys(GAMEPLAY_TAG_PATHS),
    预定义标签: { ...GAMEPLAY_TAG_PREDEFINE },
    图片: Object.fromEntries(indexGameImages(imagePaths)),
  };
}
