import { requireEnemyEnvironment } from '../../core/combat/state/environmentState';
import { controlSwitchInputs } from '../../core/project/scenarioMarkers';
import { firstScenarioEnemy, levelEnemies } from '../../core/project/level';
import { compileScenarioEnemyInstances } from '../../core/compiler/compileScenarioEnemyInstances';
import type { RangeSampleSource } from '../../core/combat/random/simulationRandom';
import type { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';
import type { CombatReceiptView } from '../../core/combat/receipt/combatReceiptHistory';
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
import type {
  CombatDamageExecutorContext,
  CombatRuntimeAssembly,
  CombatRuntimeAssemblyOptions,
} from '../../core/combat/runtime/combatRuntimeAssembly';
import type { RestoredCombatEnvironmentInput } from '../../core/combat/runtime/restoration/combatRuntimeRestoreFoundation';
import { assertStandardPlayerDamageCompatibility } from '../../core/combat/runtime/standardPlayerDamageCompatibility';
import {
  StandardPlayerDamageEnvironment,
  type StandardPlayerDamageEnvironmentOptions,
} from '../../core/combat/runtime/standardPlayerDamageEnvironment';
import { isOperatorControlledAt } from '../../core/combat/skills/operatorControlTimeline';
import type { CombatStateGraph } from '../../core/combat/state/combatState';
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
import { gameplayTagRegistry } from '../../data/combat/gameplayTagCatalog';
import { skillInputTiming } from '../../data/combat/skillSettings';
import { GAMEPLAY_TAG_PREDEFINE } from '../../data/combat/gameplayTagPredefine.generated';
import { timeDilationRuntimeConfig } from '../../data/combat/timeDilationConfig';
import {
  advanceCombatRuntimeToFrame,
  collectCombatStateGraphResult,
  createCompiledScenarioRuntime,
  type ScenarioSimulationResult,
} from './scenarioSimulationRuntime';

type DamageStep = ResolvedCombatStepForKind<'dealDamage'>;

export interface RunStandardPlayerDamageScenarioInput {
  readonly executionTrace?: ActionExecutionTrace;
  readonly scenario: ScenarioDocument;
  readonly options: Omit<CompileScenarioRuntimeAssemblyOptions, 'environment'>;
  readonly endFrame: number;
  readonly criticalSamples: CriticalSampleSource;
  readonly probabilitySamples?: ProbabilitySampleSource;
  readonly rangeSamples?: RangeSampleSource;
  readonly randomMode?: SimulationRandomMode;
  readonly randomState?: StandardPlayerDamageEnvironmentOptions['randomState'];
  /** 存在完整随机状态时用于恢复分支重建样本源；自定义无状态样本端口省略。 */
  readonly simulationRandomSettings?: SimulationRandomSettings;
  readonly resolveNonRandomRuntimeSnapshot: (
    context: CombatDamageExecutorContext,
    step: DamageStep,
  ) => PlayerDamageNonRandomRuntimeSnapshot;
  /** 提供后 `applyElementalInfliction` 步骤按定义附着状态机执行。 */
  readonly elementalInflictionDocument?: CombatBuffDefinitionsDocument;
  /** 法术爆发倍率（SkillSetting）；缺失时爆发触发会明确报错。 */
  readonly spellInflictionSettings?: SkillSettingsDocument;
  readonly compoundStatusFactories?: CompoundStatusFactoriesDocument;
  /** 原生 TimeManager 模式原值；值 2 使用未缩放默认时钟，其他值使用全局缩放时钟。 */
  /** 临时规划实例专用，不进入项目协议或正式模拟缓存。 */
  readonly continuationPlanCastIds?: readonly string[];
  readonly continuationPlanMode?: 'continuation' | 'compact';
}

/** 本次模拟敌人生命账本的初始与最终快照；投影和结果收集读取同一实例。 */
export interface EnemyVitalsSimulationResult {
  readonly initialHealth: number;
  readonly maxHealth: number;
  readonly initialPoise: number;
  readonly maxPoise: number;
  readonly finalPoise: number;
}

export interface StandardPlayerDamageScenarioResult extends ScenarioSimulationResult {
  readonly finalEnemyHealth: number;
  readonly enemyVitals: EnemyVitalsSimulationResult;
  readonly enemyVitalsById: Readonly<Record<string, EnemyVitalsSimulationResult>>;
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
  if (!Number.isInteger(endFrame) || endFrame < 0) {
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
  const assembly = createCompiledScenarioRuntime(prepared.compiled);
  advanceCombatRuntimeToFrame(assembly, input.endFrame);
  return collectStandardPlayerDamageScenarioResult(assembly, prepared.compiled);
}

/** 编译标准战斗并同时产出只绑定候选数据的恢复环境输入。 */
export function prepareStandardPlayerDamageScenarioRuntime(
  input: RunStandardPlayerDamageScenarioInput,
): PreparedStandardPlayerDamageScenarioRuntime {
  assertScenarioSimulationEndFrame(input.scenario, input.endFrame);
  const enemy = compileScenarioEnemy(firstScenarioEnemy(input.scenario).enemy, input.options.index);
  const enemyVitals = createEnemyCombatVitals(enemy);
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
  const restoredEnvironmentBase = {
    primaryEnemyId: firstScenarioEnemy(input.scenario).id,
    enemyAutomaticDeath: input.scenario.battle.enemyAutomaticDeath ?? false,
    additionalEnemies,
    weaknessBreakStagger,
    hitCriticalOverrides: input.scenario.battle.hitCriticalOverrides,
    resolveNonRandomRuntimeSnapshot: input.resolveNonRandomRuntimeSnapshot,
    tagRegistry: gameplayTagRegistry,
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
  const environmentOptions: StandardPlayerDamageEnvironmentOptions = {
    ...restoredEnvironmentBase,
    criticalSamples: input.criticalSamples,
    ...(input.randomState === undefined ? {} : { randomState: input.randomState }),
    randomMode: input.randomMode,
    ...(input.rangeSamples === undefined ? {} : { rangeSamples: input.rangeSamples }),
    ...(input.probabilitySamples === undefined
      ? {}
      : { probabilitySamples: input.probabilitySamples }),
    enemyVitals,
  };
  const environment = new StandardPlayerDamageEnvironment(environmentOptions);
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
  assertStandardPlayerDamageCompatibility({
    operators: compiled.operators,
    // 持久组的全部成员由编译器携带锚点帧，预检因此不会漏掉可能提前执行的后段。
    // 临时规划还可能早于静态建议帧，需额外从模拟起点检查这些输入。
    inputs:
      input.continuationPlanCastIds === undefined
        ? compiled.inputs
        : compiled.inputs?.map(scheduled =>
            scheduled.castId !== undefined &&
            input.continuationPlanCastIds!.includes(scheduled.castId)
              ? { ...scheduled, frame: compiled.initialFrame ?? 0 }
              : scheduled,
          ),
    endFrame: input.endFrame,
    supportsElementalInfliction: input.elementalInflictionDocument !== undefined,
    supportsKnockDown: true,
  });
  const executable: CombatRuntimeAssemblyOptions = {
    ...compiled,
    ...(input.executionTrace === undefined ? {} : { executionTrace: input.executionTrace }),
    ...(input.continuationPlanCastIds === undefined
      ? {}
      : {
          continuationPlanCastIds: input.continuationPlanCastIds,
          continuationPlanMode: input.continuationPlanMode ?? 'continuation',
        }),
  };
  let restoredEnvironment: RestoredCombatEnvironmentInput;
  if (input.randomState === undefined) {
    restoredEnvironment = {
      ...restoredEnvironmentBase,
      criticalSamples: input.criticalSamples,
      randomMode: input.randomMode,
      ...(input.rangeSamples === undefined ? {} : { rangeSamples: input.rangeSamples }),
      ...(input.probabilitySamples === undefined
        ? {}
        : { probabilitySamples: input.probabilitySamples }),
    };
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

/** 从一次性或检查点会话的标准装配收集同一种完整结果。 */
export function collectStandardPlayerDamageScenarioResult(
  assembly: CombatRuntimeAssembly,
  compiled: CombatRuntimeAssemblyOptions,
): StandardPlayerDamageScenarioResult {
  return collectStandardPlayerDamageStateGraphResult(
    assembly.stateGraph,
    compiled,
    assembly.receipt.history.snapshot(),
  );
}

/** 从会话的复制数据图收集标准伤害结果，不让结果层持有活动分支。 */
export function collectStandardPlayerDamageStateGraphResult(
  graph: CombatStateGraph,
  compiled: CombatRuntimeAssemblyOptions,
  history: CombatReceiptView,
): StandardPlayerDamageScenarioResult {
  const result = collectCombatStateGraphResult(graph, compiled, history);
  const environmentState = graph.environment;
  if (environmentState === null)
    throw new Error('standard combat result requires environment state');
  const vitals = requireEnemyEnvironment(graph.enemies, graph.primaryEnemyId).vitals;
  return Object.freeze({
    ...result,
    finalEnemyHealth: vitals.health,
    enemyVitalsById: Object.freeze(
      Object.fromEntries(
        [...graph.enemies.keys()].map(id => {
          const enemy = requireEnemyEnvironment(graph.enemies, id);
          return [
            id,
            Object.freeze({
              initialHealth: enemy.initialVitals.health,
              maxHealth: enemy.initialVitals.maxHealth,
              initialPoise: enemy.initialVitals.poise,
              maxPoise: enemy.initialVitals.maxPoise,
              finalPoise: enemy.vitals.poise,
            }),
          ];
        }),
      ),
    ),
    enemyVitals: Object.freeze({
      initialHealth: compiled.enemy.health,
      maxHealth: vitals.maxHealth,
      initialPoise: vitals.maxPoise,
      maxPoise: vitals.maxPoise,
      finalPoise: vitals.poise,
    }),
  });
}
