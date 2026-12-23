import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import type { CompileScenarioRuntimeAssemblyOptions } from '../../core/compiler/compileScenarioRuntimeAssembly';
import { GameplayTagPredefine } from '../../core/combat/tags/gameplayTagPredefine';
import { MechanicAdapterRegistry } from '../../core/scenarioMechanics/mechanicCompiler';
import { contingencyContractMechanicAdapter } from '../../data/contingencyContract/contingencyContractAdapter';
import {
  battleCommandMappingConfig,
  createNativeDashTimingProgram,
  createNativePlungingAttackMotion,
} from '../../data/combat/battleCommandMappingCatalog';
import { GAMEPLAY_TAG_PREDEFINE } from '../../data/combat/gameplayTagPredefine.generated';
import { skillInputTiming, skillSettingResources } from '../../data/combat/skillSettings';
import { GAMEPLAY_MISC_SETTING } from '../../data/combat/movementSettingCatalog.generated';

/** 正式游戏数据对应的属性、技力和终结技能量规则。 */
export function standardScenarioOptions(repository: GameDataRepository) {
  return {
    index: repository,
    resources: {
      // 未取得账号的 ServerGameVarDashEnergyLimit；只记录相对消耗和返还，不把全局最大值当账号余额。
      sharedSpGain: { baseGainEfficiency: skillSettingResources.atbGainEfficiency },
      spRecoveryPauseDuration: skillSettingResources.atbRecoverInterval,
      ultimateEnergySystemUnlocked: true,
      normalSkillUltimateEnergy: {
        selfGainPerSp: skillSettingResources.atbConsumedDefaultUspGainSelf,
        otherGainPerSp: skillSettingResources.atbConsumedDefaultUspGainOther,
      },
    },
    mechanicAdapters: new MechanicAdapterRegistry([contingencyContractMechanicAdapter]),
  } satisfies CompileScenarioRuntimeAssemblyOptions;
}

// 输入规则只依赖游戏版本。构筑和编辑续算均复用解析后的标签路径。
export const standardGameplayTags = new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE);

const inputGates = {
  any: standardGameplayTags.inputGate('CantCastAnySkill'),
  channeling: standardGameplayTags.inputGate('CantCastSkillWhenChanneling', {
    queryType: 'hasAny',
    tags: [standardGameplayTags.getTag('CantCastSkillWhenChanneling')],
  }),
  disarmed: standardGameplayTags.inputGate('InDisarmed'),
  silence: standardGameplayTags.inputGate('InSilence'),
  normalExceptAdditional: standardGameplayTags.inputGate('DisableNormalSkillExceptForAdditional'),
  normal: standardGameplayTags.inputGate('DisableNormalSkill'),
  combo: standardGameplayTags.inputGate('DisableCastComboSkill'),
  dash: standardGameplayTags.inputGate('InDisableDash'),
};

/** 输入与时钟参数从同一份游戏配置解析，与执行器及战斗实例无关。 */
export function standardCombatRules() {
  return {
    comboSkillPendingInterval: skillSettingResources.comboSkillPendingInterval,
    inputGates,
    dashTiming: createNativeDashTimingProgram(),
    controlSwitchCooldownSeconds: GAMEPLAY_MISC_SETTING.switchCenterCooldownSeconds,
    skillButtonTiming: skillInputTiming,
    normalSkillCacheSeconds: battleCommandMappingConfig.defaultCacheTimes[3],
    attackCacheSeconds: {
      normal: battleCommandMappingConfig.defaultCacheTimes[0],
      dash: battleCommandMappingConfig.attackCacheTimeInDash,
      perfectDodge: battleCommandMappingConfig.attackCacheTimeInPerfectDodge,
    },
    plungingAttackMotion: createNativePlungingAttackMotion(),
  };
}
