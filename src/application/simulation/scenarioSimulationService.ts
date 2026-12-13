import { CombatRuntimeAssembly } from '../../core/combat/runtime/combatRuntimeAssembly';
import type { ContinuationPlan } from '../../core/combat/runtime/combatInputRuntime';
import type { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';
import type { ResolvedCombatStepForKind } from '../../core/compiler/combatProgram';

import {
  compileCombatInputSchedule,
  compileFixedCombatInputSchedule,
} from './compileFixedCombatInputSchedule';
import { IncrementalScenarioSimulation } from './incrementalScenarioSimulation';
import { InheritedScenarioSimulation } from './inheritedScenarioSimulation';
import { previewEndFrame } from './scenarioSimulationInputs';
import { planRecursiveSkillChain, type RecursiveSkillChain } from './recursiveSkillChain';
/**
 * 给页面提供"跑一次模拟"的入口。
 *
 * 跑完会把资源曲线、敌人生命、失衡、技能警告都算好再返回。
 * 完整结果由调用方持有，服务不缓存；请求调度与过期结果处理由页面调度层负责。
 */
import type { CombatBuffDefinitionsDocument } from '../../../packages/game-data-contract/src/buffs';
import type { PlayerDamageNonRandomRuntimeSnapshot } from '../../core/combat/damage/playerActiveDamageInput';
import type { CompoundStatusFactoriesDocument } from '../../core/combat/infliction/compoundStatusFactories';
import type { SkillSettingsDocument } from '../../core/combat/infliction/skillSettings';
import type { CriticalSampleSource } from '../../core/combat/random/criticalSampleSource';
import type { ProbabilitySampleSource } from '../../core/combat/random/probabilitySampleSource';
import {
  SimulationRandomSource,
  type SimulationRandomMode,
} from '../../core/combat/random/simulationRandom';
import type { CombatEffectContext } from '../../core/combat/runtime/combatRuntimeAssembly';
import { createSimulationRandomState } from '../../core/combat/state/environmentState';
import type { CompileScenarioResourcesOptions } from '../../core/compiler/compileScenarioResources';
import {
  compileScenarioCustomSkillCastPrograms,
  type CompileScenarioRuntimeAssemblyOptions,
} from '../../core/compiler/compileScenarioRuntimeAssembly';
import { MechanicAdapterRegistry } from '../../core/scenarioMechanics/mechanicCompiler';
import type { ScenarioDocument } from '../../core/project/schema';
import {
  projectSkillDiagnostics,
  type SkillDiagnostics,
} from '../../core/projection/skillDiagnostics';
import { compoundStatusFactories } from '../../data/buffs/compoundStatusFactories';
import { elementalAttachments } from '../../data/buffs/elementalAttachments';
import { contingencyContractMechanicAdapter } from '../../data/contingencyContract/contingencyContractAdapter';
import {
  prepareStandardPlayerDamageScenarioRuntime,
  runStandardPlayerDamageScenarioSimulation,
  type RunStandardPlayerDamageScenarioInput,
  type StandardPlayerDamageScenarioResult,
} from './runStandardPlayerDamageScenarioSimulation';
import {
  createStandardPlayerDamageCombatSession,
  type StandardPlayerDamageCombatSession,
} from './standardPlayerDamageCombatSession';

type DamageStep = ResolvedCombatStepForKind<'dealDamage'>;

/** 命中时需要的几个运行时数值的默认值；这些是中性基线，不假装是游戏原版规则。 */
export function defaultNonRandomRuntimeSnapshot(): PlayerDamageNonRandomRuntimeSnapshot {
  return {
    runtimeExtensionMultiplier: 1,
    appliesIgniteDamageMultiplier: false,
    appliesPhysicalInflictionDamageMultiplier: false,
  };
}

function resolveScenarioRandomSettings(scenario: ScenarioDocument): {
  readonly mode: SimulationRandomMode;
  readonly globalSeed: number;
} {
  return {
    mode: scenario.battle.random?.mode ?? 'expected',
    globalSeed: scenario.battle.random?.globalSeed ?? 0,
  };
}

export interface ScenarioSimulationServiceOptions {
  /** 慢轴单切面复用试验；只在 Worker 中开启，完整重算保留作对照。 */
  readonly reuseCheckpoint?: boolean;
  readonly index: CompileScenarioRuntimeAssemblyOptions['index'];
  readonly resources: Omit<CompileScenarioResourcesOptions, 'operators'>;
  readonly criticalSamples?: CriticalSampleSource;
  readonly probabilitySamples?: ProbabilitySampleSource;
  readonly resolveNonRandomRuntimeSnapshot?: (
    context: CombatEffectContext,
    step: DamageStep,
  ) => PlayerDamageNonRandomRuntimeSnapshot;
  /** 元素附着定义集；默认使用当前游戏数据版本已审核的附着定义。 */
  readonly elementalInflictionDocument?: CombatBuffDefinitionsDocument;
  /** 法术爆发倍率（SkillSetting）；缺失时爆发触发会明确报错。 */
  readonly spellInflictionSettings?: SkillSettingsDocument;
  readonly compoundStatusFactories?: CompoundStatusFactoriesDocument;
  /** 仅用于性能计时；测试可注入单调时钟，产品环境默认使用 performance.now()。 */
  readonly performanceNow?: () => number;
  readonly mechanicAdapters?: MechanicAdapterRegistry;
}

export type ScenarioSimulationPerformanceOutcome = 'completed' | 'aborted' | 'failed';

/** 一次 simulate 调用的墙钟耗时；各阶段互斥，可直接堆叠展示。 */
export interface ScenarioSimulationPerformanceSample {
  readonly resumedFromFrame?: number | null;
  readonly totalMs: number;
  readonly simulationMs: number;
  readonly projectionMs: number;
  readonly outcome: ScenarioSimulationPerformanceOutcome;
  readonly endFrame: number;
  readonly receiptCount: number | null;
}

export type ScenarioSimulationPerformanceSubscriber = (
  sample: ScenarioSimulationPerformanceSample,
) => void;

export type ScenarioSimulationRun = StandardPlayerDamageScenarioResult & SkillDiagnostics;

function createAbortError(reason?: unknown): Error {
  if (reason !== undefined) return reason as Error;
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw createAbortError(signal.reason);
}

/**
 * 一个服务实例绑定一套固定的游戏数据和规则。
 * 不缓存完整结果；可选复用未变化的前缀切面。想换数据或规则就新建一个实例。
 */
export class ScenarioSimulationService {
  readonly #options: ScenarioSimulationServiceOptions & {
    readonly elementalInflictionDocument: CombatBuffDefinitionsDocument;
  };
  readonly #inheritedSimulation = new InheritedScenarioSimulation();
  readonly #usesRuntimeSampling: boolean;
  readonly #incrementalSimulation: IncrementalScenarioSimulation;
  readonly #performanceNow: () => number;
  readonly #performanceSubscribers = new Set<ScenarioSimulationPerformanceSubscriber>();

  constructor(options: ScenarioSimulationServiceOptions) {
    // 外部采样器的状态不属于战斗切面，不能跨模拟复用已经消耗过的历史。
    this.#usesRuntimeSampling =
      options.criticalSamples === undefined && options.probabilitySamples === undefined;
    this.#options = {
      ...options,
      resolveNonRandomRuntimeSnapshot:
        options.resolveNonRandomRuntimeSnapshot ?? defaultNonRandomRuntimeSnapshot,
      elementalInflictionDocument: options.elementalInflictionDocument ?? elementalAttachments,
      compoundStatusFactories: options.compoundStatusFactories ?? compoundStatusFactories,
      mechanicAdapters:
        options.mechanicAdapters ??
        new MechanicAdapterRegistry([contingencyContractMechanicAdapter]),
    };
    this.#performanceNow = options.performanceNow ?? (() => globalThis.performance.now());
    this.#incrementalSimulation = new IncrementalScenarioSimulation(this.#performanceNow);
  }

  /** 订阅每次模拟调用的耗时样本；返回值用于解除订阅。 */
  subscribePerformance(subscriber: ScenarioSimulationPerformanceSubscriber): () => void {
    this.#performanceSubscribers.add(subscriber);
    return () => this.#performanceSubscribers.delete(subscriber);
  }

  /**
   * 为新链放置或已选技能紧凑排列产生显式帧建议。临时规划不缓存，不改原场景。
   * compact 可返回已计算前缀供编辑器补齐剩余布局；正式复跑仍采用作者帧语义。
   * 调用 UI 必须自行检查场景版本，再作为一次撤销事务提交返回的新场景。
   */
  async planSkillChain(
    scenario: ScenarioDocument,
    castIds: readonly string[],
    endFrame: number,
    signal?: AbortSignal,
    mode: 'continuation' | 'compact' = 'continuation',
    extension?: RecursiveSkillChain,
  ): Promise<
    | {
        readonly status: 'incomplete';
        readonly unresolvedCastIds: readonly string[];
        readonly scenario?: ScenarioDocument;
        readonly skillCastIds?: readonly string[];
        /** 紧凑排列已确认的前缀；其余技能仍由编辑器按块宽完成，不代表模拟合法。 */
        readonly plannedStartFrames?: ReadonlyMap<string, number>;
      }
    | {
        readonly status: 'planned';
        readonly scenario: ScenarioDocument;
        readonly run: ScenarioSimulationRun;
        readonly skillCastIds?: readonly string[];
      }
  > {
    assertNotAborted(signal);
    // 一次性整理不能拆掉用户保存的接续关系；连续组由正式模拟直接排程。
    const selected = new Set(castIds);
    for (const track of scenario.tracks) {
      for (const cast of track?.skillCasts ?? []) {
        if (
          cast.placement.afterCastId !== undefined &&
          (selected.has(cast.id) || selected.has(cast.placement.afterCastId))
        )
          throw new Error('dissolve continuous skill groups before planning fixed positions');
      }
    }
    if (extension !== undefined) {
      if (mode !== 'continuation' || castIds.length !== 1)
        throw new Error('recursive placement requires one seed');
      const planned = this.planRecursiveSkillChain(scenario, castIds[0]!, extension, endFrame);
      assertNotAborted(signal);
      if (!planned.complete)
        return {
          status: 'incomplete',
          scenario: planned.scenario,
          skillCastIds: planned.skillCastIds,
          unresolvedCastIds: [],
        };
      const run = await this.simulate(planned.scenario, endFrame, signal);
      return {
        status: 'planned',
        scenario: planned.scenario,
        skillCastIds: planned.skillCastIds,
        run,
      };
    }
    const candidate = structuredClone(scenario);
    const result = this.#runSimulation(candidate, endFrame, { castIds, mode });
    assertNotAborted(signal);
    const frames = new Map<string, number>();
    for (const entry of result.receiptHistory.entries()) {
      if (
        entry.event === 'SkillInputProcessed' &&
        entry.data !== undefined &&
        (entry.data?.accepted === true || mode === 'compact') &&
        typeof entry.data.castId === 'string' &&
        castIds.includes(entry.data.castId)
      )
        frames.set(entry.data.castId, entry.frame);
    }
    const unresolvedCastIds = castIds.filter(id => !frames.has(id));
    if (unresolvedCastIds.length > 0)
      return {
        status: 'incomplete',
        unresolvedCastIds,
        ...(mode === 'compact' ? { plannedStartFrames: frames } : {}),
      };
    for (const track of candidate.tracks) {
      for (const cast of track?.skillCasts ?? []) {
        const frame = frames.get(cast.id);
        if (frame !== undefined) cast.placement = { startFrame: frame };
      }
    }
    const run = await this.simulate(candidate, endFrame, signal);
    if (mode === 'compact') return { status: 'planned', scenario: candidate, run };
    // 临时规划与最终显式帧必须产生相同接续判定，不吞掉其他独立诊断。
    const blockingReasons = new Set([
      'skillInputMismatch',
      'skillInputUnknown',
      'skillInterruptUnavailable',
      'skillInterruptUnknown',
    ]);
    const invalid = run.availabilityDiagnostics.filter(
      d =>
        d.receiptSequences.some(sequence => {
          const entry = run.receiptHistory.get(sequence);
          return typeof entry?.data?.castId === 'string' && castIds.includes(entry.data.castId);
        }) && d.reasons.some(reason => blockingReasons.has(reason)),
    );
    if (invalid.length > 0) return { status: 'incomplete', unresolvedCastIds: [...castIds] };
    return { status: 'planned', scenario: candidate, run };
  }

  /** 旧版轴转换和技能库放置共用同步试算，只有正式放置才投影完整的时间轴。 */
  planRecursiveSkillChain(
    scenario: ScenarioDocument,
    seedCastId: string,
    extension: RecursiveSkillChain,
    endFrame: number,
  ) {
    return planRecursiveSkillChain({
      scenario,
      seedCastId,
      extension,
      endFrame,
      run: (candidate, frame, plan) => this.#runSimulation(candidate, frame, plan).receiptHistory,
    });
  }

  #runSimulation(
    scenario: ScenarioDocument,
    endFrame: number,
    continuationPlan?: ContinuationPlan,
  ): StandardPlayerDamageScenarioResult {
    if (scenario.inheritance !== undefined) {
      this.#incrementalSimulation.clear();
      return this.#inheritedSimulation.run(this, scenario, endFrame, continuationPlan);
    }
    this.#inheritedSimulation.clear();
    if (this.#options.reuseCheckpoint && !continuationPlan && this.#usesRuntimeSampling) {
      return this.#incrementalSimulation.run(this, scenario, endFrame);
    }
    this.#incrementalSimulation.clear();
    return runStandardPlayerDamageScenarioSimulation(
      this.#createStandardSimulationInput(scenario, endFrame, continuationPlan),
    );
  }

  /** 创建完整战斗会话，供真实轴检查点和后续输入试探使用。 */
  createCombatSession(
    scenario: ScenarioDocument,
    endFrame = scenario.battle.durationFrames,
  ): StandardPlayerDamageCombatSession {
    return this.#createCombatSession(scenario, endFrame);
  }

  /** 只装配构筑与固定定义，停在首帧输入前；原场景的人工排程不会执行。 */
  createInputCombatSession(
    scenario: ScenarioDocument,
    initialFrame = 0,
    endFrame = scenario.battle.durationFrames,
  ): StandardPlayerDamageCombatSession {
    return this.#createCombatSession(scenario, endFrame, initialFrame);
  }

  /** 完成正常开场初始化后供构筑面板读取；不推进时间或执行时间轴输入。 */
  createBuildAttributeRuntime(scenario: ScenarioDocument): CombatRuntimeAssembly {
    const input = this.#createStandardSimulationInput(scenario, 0);
    const prepared = prepareStandardPlayerDamageScenarioRuntime({
      ...input,
      options: { ...input.options, liveInputInitialFrame: 0 },
    });
    return new CombatRuntimeAssembly(prepared.compiled);
  }

  /** 仅解析已指定帧的人工输入；不包含自定义技能程序，普通固定轴转换优先用此入口。 */
  compileFixedInputs(scenario: ScenarioDocument) {
    return compileFixedCombatInputSchedule(scenario, this.#options.index);
  }

  /** 编译保存点外部的人工输入计划，以及提交时才会绑定的自定义技能程序。 */
  compileInputSchedule(scenario: ScenarioDocument) {
    return {
      ...compileCombatInputSchedule(scenario, this.#options.index),
      customSkillPrograms: compileScenarioCustomSkillCastPrograms(scenario, this.#options.index),
    };
  }

  #createCombatSession(
    scenario: ScenarioDocument,
    endFrame: number,
    liveInputInitialFrame?: number,
  ): StandardPlayerDamageCombatSession {
    if (!this.#usesRuntimeSampling) {
      throw new Error('checkpoint combat sessions require the stateful simulation random source');
    }
    const input = this.#createStandardSimulationInput(scenario, endFrame);
    const prepared = prepareStandardPlayerDamageScenarioRuntime({
      ...input,
      options: {
        ...input.options,
        ...(liveInputInitialFrame === undefined ? {} : { liveInputInitialFrame }),
      },
    });
    return createStandardPlayerDamageCombatSession(prepared.compiled, prepared.restoredEnvironment);
  }

  #createStandardSimulationInput(
    scenario: ScenarioDocument,
    endFrame: number,
    continuationPlan?: ContinuationPlan,
  ): RunStandardPlayerDamageScenarioInput {
    const randomSettings = resolveScenarioRandomSettings(scenario);
    const randomState = createSimulationRandomState();
    const randomSource = new SimulationRandomSource(randomSettings, () => randomState);
    return {
      scenario,
      endFrame,
      ...(continuationPlan && { continuationPlan }),
      criticalSamples: this.#options.criticalSamples ?? randomSource,
      probabilitySamples: this.#options.probabilitySamples ?? randomSource,
      randomMode: randomSettings.mode,
      simulationRandomSettings: randomSettings,
      ...(this.#usesRuntimeSampling ? { randomState } : {}),
      resolveNonRandomRuntimeSnapshot: this.#options.resolveNonRandomRuntimeSnapshot!,
      elementalInflictionDocument: this.#options.elementalInflictionDocument,
      ...(this.#options.spellInflictionSettings === undefined
        ? {}
        : { spellInflictionSettings: this.#options.spellInflictionSettings }),
      compoundStatusFactories: this.#options.compoundStatusFactories,
      options: {
        index: this.#options.index,
        resources: this.#options.resources,
        mechanicAdapters: this.#options.mechanicAdapters,
      },
    };
  }

  /** 执行追踪从历史输入重放到预览终点，不读写交互模拟的切面。 */
  diagnoseExecution(scenario: ScenarioDocument, trace: ActionExecutionTrace) {
    // 继承方案已保存完整历史。这里从准备区起算，不能把继承帧当成初始化帧。
    const { inheritance: _boundary, ...replay } = scenario;
    return runStandardPlayerDamageScenarioSimulation({
      ...this.#createStandardSimulationInput(replay, previewEndFrame(scenario)),
      executionTrace: trace,
    });
  }

  async simulate(
    scenario: ScenarioDocument,
    endFrame: number,
    signal?: AbortSignal,
  ): Promise<ScenarioSimulationRun> {
    const startedAt = this.#performanceNow();
    let simulationStartedAt: number | null = null;
    let simulationEndedAt: number | null = null;
    let projectionStartedAt: number | null = null;
    let receiptCount: number | null = null;
    try {
      assertNotAborted(signal);
      simulationStartedAt = startedAt;
      const result = this.#runSimulation(scenario, endFrame);
      simulationEndedAt = this.#performanceNow();
      projectionStartedAt = simulationEndedAt;
      receiptCount = result.receiptHistory.length;

      const run = Object.freeze({
        ...result,
        ...projectSkillDiagnostics(result.receiptEntries),
      });

      assertNotAborted(signal);
      const endedAt = this.#performanceNow();
      this.#publishPerformance({
        totalMs: endedAt - startedAt,
        simulationMs: simulationEndedAt - simulationStartedAt,
        projectionMs: endedAt - projectionStartedAt,
        outcome: 'completed',
        resumedFromFrame:
          this.#incrementalSimulation.resumedFromFrame ??
          this.#inheritedSimulation.resumedFromFrame,
        endFrame,
        receiptCount,
      });
      return run;
    } catch (error) {
      const endedAt = this.#performanceNow();
      const simulationEnd = simulationEndedAt ?? (simulationStartedAt === null ? null : endedAt);
      const projectionEnd = projectionStartedAt === null ? null : endedAt;
      this.#publishPerformance({
        totalMs: endedAt - startedAt,
        simulationMs:
          simulationStartedAt === null || simulationEnd === null
            ? 0
            : simulationEnd - simulationStartedAt,
        projectionMs:
          projectionStartedAt === null || projectionEnd === null
            ? 0
            : projectionEnd - projectionStartedAt,
        outcome: signal?.aborted === true ? 'aborted' : 'failed',
        endFrame,
        receiptCount,
      });
      throw error;
    }
  }

  /** 释放继承方案复用的前缀检查点；不涉及完整结果。 */
  clearCache(): void {
    this.#incrementalSimulation.clear();
    this.#inheritedSimulation.clear();
  }

  #publishPerformance(sample: ScenarioSimulationPerformanceSample): void {
    const frozen = Object.freeze({
      ...sample,
      totalMs: Math.max(0, sample.totalMs),
      simulationMs: Math.max(0, sample.simulationMs),
      projectionMs: Math.max(0, sample.projectionMs),
    });
    for (const subscriber of this.#performanceSubscribers) subscriber(frozen);
  }
}
