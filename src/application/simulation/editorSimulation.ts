import { BattlePreview, type BattlePreviewOptions } from './battlePreview';
import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import type { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';

import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import {
  projectBattleInputRecording,
  type BattleInputReplayOptions,
} from './replayBattleInputRecording';
import { planRecursiveSkillChain, type RecursiveSkillChain } from './recursiveSkillChain';
import type { ScenarioDocument } from '../../core/project/schema';
import {
  projectSkillDiagnostics,
  type SkillDiagnostics,
} from '../../core/projection/skillDiagnostics';
import type { StandardPlayerDamageScenarioResult } from './simulationResult';
import type { ScenarioBuildAttributes } from './scenarioBuildAttributes';

export type ScenarioSimulationPerformanceOutcome = 'completed' | 'aborted' | 'failed';

/** 一次 simulate 调用的墙钟耗时；各阶段互斥，可直接堆叠展示。 */
export interface ScenarioSimulationPerformanceSample {
  /** 本次耗时包含战斗程序的编译和加载。仅从首帧重跑时仍可能沿用已有程序。 */
  readonly compiledProgram?: boolean;
  /** 生成程序的耗时。接收已编译程序的线程仍要自行加载和推进。 */
  readonly compilationMs?: number;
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

/** 编辑器统一安排试排、回放和最终发布。执行器独占战斗状态及切面。 */
export class EditorSimulation {
  readonly #performanceNow: () => number;
  readonly #performanceSubscribers = new Set<ScenarioSimulationPerformanceSubscriber>();

  readonly #battle: BattlePreview;

  constructor(
    index: GameDataRepository,
    module: WebAssembly.Module,
    now: () => number = () => globalThis.performance.now(),
    shared?: WebAssembly.Instance,
  ) {
    this.#performanceNow = now;
    this.#battle = new BattlePreview(index, module, now, shared);
  }

  get previewIndices(): Pick<BattlePreview, 'adoptChanges' | 'takeChanges' | 'canResume'> {
    return this.#battle;
  }

  resolveInputForms(scenario: ScenarioDocument, allowed: ReadonlyMap<string, readonly string[]>) {
    return this.#battle.resolveInputForms(scenario, allowed);
  }

  readOpeningAttributes(scenario: ScenarioDocument): ScenarioBuildAttributes {
    return this.#battle.readOpeningAttributes(scenario);
  }

  diagnoseExecution(
    scenario: ScenarioDocument,
    trace: ActionExecutionTrace,
  ): StandardPlayerDamageScenarioResult {
    return this.#battle.diagnoseExecution(scenario, trace);
  }

  clearCache() {
    this.#battle.clearCache();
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
    const history = this.#battle.trial(candidate, endFrame, { castIds, mode });
    assertNotAborted(signal);
    const frames = new Map<string, number>();
    for (const entry of history) {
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
      run: (candidate, frame, plan) => this.#battle.trial(candidate, frame, plan),
    });
  }

  inferRecordedActions(
    scenario: ScenarioDocument,
    recording: BattleInputRecording,
    offsetFrames: number,
    options: BattleInputReplayOptions,
  ) {
    return projectBattleInputRecording(scenario, recording, offsetFrames, options, pass =>
      this.#battle.replay(pass),
    );
  }

  async simulate(
    scenario: ScenarioDocument,
    endFrame: number,
    signal?: AbortSignal,
    options?: BattlePreviewOptions,
  ): Promise<ScenarioSimulationRun> {
    return this.simulateNow(scenario, endFrame, signal, options);
  }

  simulateNow(
    scenario: ScenarioDocument,
    endFrame: number,
    signal?: AbortSignal,
    options?: BattlePreviewOptions,
  ): ScenarioSimulationRun {
    const startedAt = this.#performanceNow();
    let simulationStartedAt: number | null = null;
    let simulationEndedAt: number | null = null;
    let projectionStartedAt: number | null = null;
    let receiptCount: number | null = null;
    try {
      assertNotAborted(signal);
      simulationStartedAt = startedAt;
      const { result, compiledProgram, compilationMs, resumedFromFrame } =
        this.#battle.runSimulation(scenario, endFrame, options);
      simulationEndedAt = this.#performanceNow();
      projectionStartedAt = simulationEndedAt;
      receiptCount = result.receiptHistory.length;

      const run = Object.freeze({
        ...result,
        ...projectSkillDiagnostics(result.receiptHistory.summary),
      });

      assertNotAborted(signal);
      const endedAt = this.#performanceNow();
      this.#publishPerformance({
        totalMs: endedAt - startedAt,
        simulationMs: simulationEndedAt - simulationStartedAt,
        projectionMs: endedAt - projectionStartedAt,
        outcome: 'completed',
        compiledProgram,
        compilationMs,
        resumedFromFrame,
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
