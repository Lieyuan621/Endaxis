import { assertScenarioSimulationEndFrame } from '../../../src/application/simulation/scenarioSimulationInputs';
import {
  standardCombatRules,
  standardScenarioOptions,
} from '../../../src/application/simulation/standardCombatConfig';
import { compileScenarioRuntimeAssembly } from '../../../src/core/compiler/compileScenarioRuntimeAssembly';
import type { GameDataRepository } from '../../../src/core/game-data/gameDataRepository';
import type { ScenarioDocument } from '../../../src/core/project/schema';

/** 复用网页的构筑、目录和图编译。战斗状态只在 Rust 中创建。 */
export function compileBattle(
  repository: GameDataRepository,
  scenario: ScenarioDocument,
  end: number,
) {
  assertScenarioSimulationEndFrame(scenario, end);
  return {
    ...standardCombatRules(),
    ...compileScenarioRuntimeAssembly(scenario, standardScenarioOptions(repository)),
  };
}

export { bindMacroParameters } from '../../../src/core/compiler/bindMacroParameters';
export { elementalAttachments } from '../../../src/data/buffs/elementalAttachments';
export {
  timeScaleCurveDefinitions as curves,
  globalTimeDilationSlots,
} from '../../../src/data/combat/timeDilationConfig';
export {
  POISE_BREAK_BUFF_ID,
  FINISHER_ELIGIBILITY_BUFF_ID,
} from '../../../src/core/combat/status/poiseBuffs';
export {
  PHYSICAL_NO_GUARD_BUFF,
  PHYSICAL_INFLICTION_BUFFS,
  PHYSICAL_INFLICTION_TAGS,
} from '../../../src/core/combat/status/physicalInfliction';
export { standardGameplayTags } from '../../../src/application/simulation/standardCombatConfig';
export { ABILITY_EVENT_ACTION_CONTEXT_BINDINGS } from '../../game-data-contract/src/abilityEvents';
export { summarizeModifierCondition } from '../../../src/core/combat/damage/modifierConditionSummary';
export {
  childCallSite,
  deriveAnonymousDamageStepKey,
} from '../../../src/core/combat/timeline/deriveHitId';
export { OPERATOR_ATTRIBUTES } from '../../../src/core/game-data/operatorDefinition';
export {
  ATTACK_FACTOR_ATTRIBUTE_BY_OPERATOR_ATTRIBUTE,
  EQUIPMENT_DAMAGE_SCALE_ATTRIBUTES,
} from '../../../src/core/combat/attributes/operatorAttackAttributes';
export { compoundStatusFactories } from '../../../src/data/buffs/compoundStatusFactories';
export { compileCatalogBuff } from '../../../src/core/compiler/compileBuff';
export { FORCED_SPELL_STATUS_BUFFS } from '../../../src/core/combat/infliction/forcedSpellStatus';
export { CHARACTER_INFLICTION_BUFFS } from '../../../src/core/combat/infliction/characterInfliction';
export {
  NATIVE_ELEMENT_VALUES,
  ELEMENTAL_ATTACHMENT_TAGS,
} from '../../../src/core/combat/infliction/elementalInfliction';
export { DAMAGE_RESISTANCE_ATTRIBUTES } from '../../../src/core/combat/damage/damageResistance';
export { createSkillSettingSource } from '../../../src/core/combat/infliction/skillSettings';
export { skillSettings } from '../../../src/data/combat/skillSettings';
