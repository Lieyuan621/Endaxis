import { snapshotStandardCombat } from '../../core/combat/runtime/combatRuntimeSession';
import type { ContinuationPlan } from '../../core/combat/runtime/combatInputRuntime';
import { controlSwitchInputs } from '../../core/project/scenarioMarkers';
import { firstScenarioEnemy, levelEnemies } from '../../core/project/level';
import { compileScenarioEnemyInstances } from '../../core/compiler/compileScenarioEnemyInstances';
import type { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';
import type { ResolvedCombatStepForKind } from '../../core/compiler/combatProgram';
import { skillSettingResources } from '../../data/combat/skillSettings';
import { GAMEPLAY_MISC_SETTING } from '../../data/combat/movementSettingCatalog.generated';

/**
 * 一条现成的模拟入口：编译场景 → 跑标准战斗环境 → 返回结果。
 * 随机样本等输入由调用方给；环境不支持的东西在跑之前就报错。
 */
import type { CombatBuffDefinitionsDocument } from '../../../packages/game-data-contract/src/buffs';
import type { PlayerDamageNonRandomRuntimeSnapshot } from '../../core/combat/damage/playerActiveDamageInput';
import type { CompoundStatusFactoriesDocument } from '../../core/combat/infliction/compoundStatusFactories';
import type { SkillSettingsDocument } from '../../core/combat/infliction/skillSettings';
import type { CriticalSampleSource } from '../../core/combat/random/criticalSampleSource';
import type { ProbabilitySampleSource } from '../../core/combat/random/probabilitySampleSource';
import type {
  SimulationRandomMode,
  SimulationRandomSettings,
} from '../../core/combat/random/simulationRandom';
import { createEnemyCombatVitals } from '../../core/combat/resources/combatVitalsFactory';
import {
  type CombatEffectContext,
  CombatRuntimeAssembly,
  type CombatRuntimeAssemblyOptions,
} from '../../core/combat/runtime/combatRuntimeAssembly';
import type { RestoredCombatEnvironmentInput } from '../../core/combat/runtime/restoration/combatRuntimeRestoreFoundation';
import { assertStandardPlayerDamageCompatibility } from '../../core/combat/runtime/standardPlayerDamageCompatibility';
import {
  StandardPlayerDamageEnvironment,
  type StandardPlayerDamageEnvironmentOptions,
} from '../../core/combat/runtime/standardPlayerDamageEnvironment';
import { isOperatorControlledAt } from '../../core/combat/skills/operatorControlTimeline';
import type { OrdinaryKnockDownRuntime } from '../../core/combat/status/ordinaryKnockDownRuntime';
import { GameplayTagPredefine } from '../../core/combat/tags/gameplayTagPredefine';
import { compileScenarioEnemy } from '../../core/compiler/compileScenarioEnemy';
import type { CompileScenarioRuntimeAssemblyOptions } from '../../core/compiler/compileScenarioRuntimeAssembly';
import { compileScenarioRuntimeAssembly } from '../../core/compiler/compileScenarioRuntimeAssembly';
import { resolveControlTimeline } from '../../core/project/resolveControlTimeline';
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

type DamageStep = ResolvedCombatStepForKind<'dealDamage'>;

export interface RunStandardPlayerDamageScenarioInput {
  readonly executionTrace?: ActionExecutionTrace;
  readonly scenario: ScenarioDocument;
  readonly options: Omit<CompileScenarioRuntimeAssemblyOptions, 'environment'>;
  readonly endFrame: number;
  readonly criticalSamples: CriticalSampleSource;
  readonly probabilitySamples?: ProbabilitySampleSource;
  readonly randomMode?: SimulationRandomMode;
  readonly randomState?: StandardPlayerDamageEnvironmentOptions['randomState'];
  /** 存在完整随机状态时用于恢复分支重建样本源；自定义无状态样本端口省略。 */
  readonly simulationRandomSettings?: SimulationRandomSettings;
  readonly resolveNonRandomRuntimeSnapshot: (
    context: CombatEffectContext,
    step: DamageStep,
  ) => PlayerDamageNonRandomRuntimeSnapshot;
  /** 提供后 `applyElementalInfliction` 步骤按定义附着状态机执行。 */
  readonly elementalInflictionDocument?: CombatBuffDefinitionsDocument;
  /** 法术爆发倍率（SkillSetting）；缺失时爆发触发会明确报错。 */
  readonly spellInflictionSettings?: SkillSettingsDocument;
  readonly compoundStatusFactories?: CompoundStatusFactoriesDocument;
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
  const enemy = compileScenarioEnemy(firstScenarioEnemy(input.scenario).enemy, input.options.index);
  const enemyVitals = createEnemyCombatVitals(enemy);
  const restoredEnvironmentBase = createEnvironmentSettings(input);
  const directSamples = {
    criticalSamples: input.criticalSamples,
    probabilitySamples: input.probabilitySamples,
    randomMode: input.randomMode,
  };
  const environment = new StandardPlayerDamageEnvironment({
    ...restoredEnvironmentBase,
    ...directSamples,
    randomState: input.randomState,
    enemyVitals,
  });
  const compiled = compileScenarioRuntimeAssembly(input.scenario, {
    ...input.options,
    environment: {
      ...environment.runtimeOptions,
      comboSkillPendingInterval: skillSettingResources.comboSkillPendingInterval,
      skillAvailabilityTags: new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE),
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
    },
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

/** 恢复所用的主控查询只依赖场景时间线，避免闭包持有装配后的战斗。 */
function createEnvironmentSettings(input: RunStandardPlayerDamageScenarioInput) {
  const controlTimeline = resolveControlTimeline(
    input.scenario.tracks,
    input.options.liveInputInitialFrame === undefined ? controlSwitchInputs(input.scenario) : [],
    input.options.liveInputInitialFrame ?? -input.scenario.battle.prepFrames,
  );
  const additionalEnemies = new Map(
    [
      ...compileScenarioEnemyInstances(
        levelEnemies(input.scenario.level).slice(1),
        input.options.liveInputInitialFrame ?? -input.scenario.battle.prepFrames,
        input.options.index,
      ),
    ].map(([id, program]) => [id, { program, vitals: createEnemyCombatVitals(program) }]),
  );
  const weaknessBreakStagger = new Map<string, number>();
  for (const [hit, mark] of Object.entries(input.scenario.battle.hitWeaknessBreaks ?? {})) {
    if (mark) weaknessBreakStagger.set(hit, mark === true ? 0 : mark.stagger);
  }
  return {
    primaryEnemyId: firstScenarioEnemy(input.scenario).id,
    enemyAutomaticDeath: input.scenario.battle.enemyAutomaticDeath ?? false,
    additionalEnemies,
    weaknessBreakStagger,
    hitCriticalOverrides: input.scenario.battle.hitCriticalOverrides,
    resolveNonRandomRuntimeSnapshot: input.resolveNonRandomRuntimeSnapshot,
    tagPredefine: new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE),
    knockDown: {
      predefine: new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE),
      // 下方整场消费者预检通过后才会执行；没有可观察起身阶段时只结束倒地，不模拟动画。
      onDurationElapsed: (runtime: OrdinaryKnockDownRuntime) => runtime.exit(),
    },
    isOperatorControlled: (operatorId: string, frame: number) =>
      isOperatorControlledAt(controlTimeline, operatorId, frame),
    ...(input.elementalInflictionDocument === undefined
      ? {}
      : { elementalInflictionDocument: input.elementalInflictionDocument }),
    ...(input.spellInflictionSettings === undefined
      ? {}
      : { spellInflictionSettings: input.spellInflictionSettings }),
    ...(input.compoundStatusFactories === undefined
      ? {}
      : { compoundStatusFactories: input.compoundStatusFactories }),
  };
}
