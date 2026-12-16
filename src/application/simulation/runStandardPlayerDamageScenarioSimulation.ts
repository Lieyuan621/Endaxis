import { snapshotStandardCombat } from '../../core/combat/runtime/combatRuntimeSession';
import type { ContinuationPlan } from '../../core/combat/runtime/combatInputRuntime';
import type { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';
import { skillSettingResources } from '../../data/combat/skillSettings';
import { GAMEPLAY_MISC_SETTING } from '../../data/combat/movementSettingCatalog.generated';

/**
 * 一条现成的模拟入口：编译场景 → 跑标准战斗环境 → 返回结果。
 * 随机样本等输入由调用方给；环境不支持的东西在跑之前就报错。
 */
import type { SimulationRandomSettings } from '../../core/combat/random/simulationRandom';
import {
  CombatRuntimeAssembly,
  type CombatRuntimeAssemblyOptions,
} from '../../core/combat/runtime/combatRuntimeAssembly';
import type { RestoredCombatEnvironmentInput } from '../../core/combat/runtime/restoration/combatRuntimeRestoreFoundation';
import { assertStandardPlayerDamageCompatibility } from '../../core/combat/runtime/standardPlayerDamageCompatibility';
import {
  StandardPlayerDamageEnvironment,
  type PlayerDamageOptions,
} from '../../core/combat/runtime/standardPlayerDamageEnvironment';
import type { OrdinaryKnockDownRuntime } from '../../core/combat/status/ordinaryKnockDownRuntime';
import { GameplayTagPredefine } from '../../core/combat/tags/gameplayTagPredefine';
import type { CompileScenarioRuntimeAssemblyOptions } from '../../core/compiler/compileScenarioRuntimeAssembly';
import { compileScenarioRuntimeAssembly } from '../../core/compiler/compileScenarioRuntimeAssembly';
import type { ScenarioDocument } from '../../core/project/schema';
import {
  battleCommandMappingConfig,
  createNativeDashTimingProgram,
  createNativePlungingAttackMotion,
} from '../../data/combat/battleCommandMappingCatalog';
import { skillInputTiming } from '../../data/combat/skillSettings';
import { GAMEPLAY_TAG_PREDEFINE } from '../../data/combat/gameplayTagPredefine.generated';
import { timeDilationRuntimeConfig } from '../../data/combat/timeDilationConfig';
import {
  collectScenarioResult,
  type StandardPlayerDamageScenarioResult,
} from './scenarioSimulationRuntime';
export type { StandardPlayerDamageScenarioResult } from './scenarioSimulationRuntime';

export interface RunStandardPlayerDamageScenarioInput extends PlayerDamageOptions {
  readonly executionTrace?: ActionExecutionTrace;
  readonly scenario: ScenarioDocument;
  readonly options: CompileScenarioRuntimeAssemblyOptions;
  readonly endFrame: number;
  /** 存在完整随机状态时用于恢复分支重建样本源；自定义无状态样本端口省略。 */
  readonly simulationRandomSettings?: SimulationRandomSettings;
  /** 临时规划不进入项目协议或模拟缓存。 */
  readonly continuationPlan?: ContinuationPlan;
}

export interface PreparedStandardPlayerDamageScenarioRuntime {
  readonly compiled: CombatRuntimeAssemblyOptions;
  readonly restoredEnvironment: RestoredCombatEnvironmentInput;
}

/** 完整重算与切面续算使用同一终点约束。 */
export function assertScenarioSimulationEndFrame(
  scenario: ScenarioDocument,
  endFrame: number,
): void {
  if (!Number.isSafeInteger(endFrame) || endFrame < 0) {
    throw new RangeError('endFrame must be a non-negative integer');
  }
  if (endFrame > scenario.battle.durationFrames) {
    throw new RangeError('endFrame must not exceed scenario battle duration');
  }
}

/** 执行一次不会跨场景复用状态的标准玩家生命伤害模拟。 */
export function runStandardPlayerDamageScenarioSimulation(
  input: RunStandardPlayerDamageScenarioInput,
): StandardPlayerDamageScenarioResult {
  assertScenarioSimulationEndFrame(input.scenario, input.endFrame);

  const prepared = prepareStandardPlayerDamageScenarioRuntime(input);
  const assembly = new CombatRuntimeAssembly(prepared.compiled);
  assembly.advanceFrames(input.endFrame - assembly.clock.frame);
  return collectScenarioResult(
    snapshotStandardCombat(assembly, prepared.compiled.resources),
    prepared.compiled,
  );
}

/** 编译标准战斗并同时产出只绑定候选数据的恢复环境输入。 */
export function prepareStandardPlayerDamageScenarioRuntime(
  input: RunStandardPlayerDamageScenarioInput,
): PreparedStandardPlayerDamageScenarioRuntime {
  assertScenarioSimulationEndFrame(input.scenario, input.endFrame);
  const compiled = compileScenarioRuntimeAssembly(input.scenario, input.options);
  const tagPredefine = new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE);
  const restoredEnvironmentBase = createEnvironmentSettings(input, tagPredefine);
  const directSamples = {
    criticalSamples: input.criticalSamples,
    probabilitySamples: input.probabilitySamples,
    randomMode: input.randomMode,
  };
  const environment = new StandardPlayerDamageEnvironment({
    ...restoredEnvironmentBase,
    ...directSamples,
    randomState: input.randomState,
    enemyPrograms: compiled.enemyPrograms,
  });
  const plan = input.continuationPlan;
  assertStandardPlayerDamageCompatibility({
    operators: compiled.operators,
    // 持久组的全部成员由编译器携带锚点帧，预检因此不会漏掉可能提前执行的后段。
    // 临时规划还可能早于静态建议帧，需额外从模拟起点检查这些输入。
    inputs: !plan
      ? compiled.inputs
      : compiled.inputs?.flatMap(scheduled => {
          if (scheduled.castId === undefined || !plan.castIds.includes(scheduled.castId))
            return [scheduled];
          if (plan.mode !== 'recursive')
            return [{ ...scheduled, frame: compiled.initialFrame ?? 0 }];
          // 递归接续只有首段已排入文档，后续可能走到同组的任一技能。
          return [
            scheduled,
            ...plan.allowedSkillKeys.map(skillId => ({
              operatorId: scheduled.operatorId,
              skillId,
              frame: scheduled.frame,
            })),
          ];
        }),
    endFrame: input.endFrame,
    supportsElementalInfliction: input.elementalInflictionDocument !== undefined,
    supportsKnockDown: true,
  });
  const executable: CombatRuntimeAssemblyOptions = {
    ...environment.runtimeOptions,
    comboSkillPendingInterval: skillSettingResources.comboSkillPendingInterval,
    skillAvailabilityTags: tagPredefine,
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
    timeDilation: {
      config: timeDilationRuntimeConfig,
    },
    ...compiled,
    ...(input.executionTrace === undefined ? {} : { executionTrace: input.executionTrace }),
    ...(input.continuationPlan && { continuationPlan: input.continuationPlan }),
  };
  let restoredEnvironment: RestoredCombatEnvironmentInput;
  if (input.randomState === undefined) {
    restoredEnvironment = { ...restoredEnvironmentBase, ...directSamples };
  } else {
    if (input.simulationRandomSettings === undefined) {
      throw new Error('stateful simulation random requires restoration settings');
    }
    restoredEnvironment = {
      ...restoredEnvironmentBase,
      simulationRandomSettings: input.simulationRandomSettings,
    };
  }
  return { compiled: executable, restoredEnvironment };
}

/** 初次执行和分支恢复只共享配置，生命、Buff 和主控身份由各自的环境持有。 */
function createEnvironmentSettings(
  input: RunStandardPlayerDamageScenarioInput,
  tagPredefine: GameplayTagPredefine,
) {
  const weaknessBreakStagger = new Map<string, number>();
  for (const [hit, mark] of Object.entries(input.scenario.battle.hitWeaknessBreaks ?? {})) {
    if (mark) weaknessBreakStagger.set(hit, mark === true ? 0 : mark.stagger);
  }
  return {
    weaknessBreakStagger,
    hitCriticalOverrides: input.scenario.battle.hitCriticalOverrides,
    resolveNonRandomRuntimeSnapshot: input.resolveNonRandomRuntimeSnapshot,
    tagPredefine,
    knockDown: {
      predefine: tagPredefine,
      // 下方整场消费者预检通过后才会执行；没有可观察起身阶段时只结束倒地，不模拟动画。
      onDurationElapsed: (runtime: OrdinaryKnockDownRuntime) => runtime.exit(),
    },
    elementalInflictionDocument: input.elementalInflictionDocument,
    spellInflictionSettings: input.spellInflictionSettings,
    compoundStatusFactories: input.compoundStatusFactories,
  };
}
