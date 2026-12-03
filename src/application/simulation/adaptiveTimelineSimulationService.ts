import type { RecursiveSkillChain } from './recursiveSkillChain';
import type {
  ScenarioSimulationPerformanceSample,
  ScenarioSimulationPerformanceSubscriber,
  ScenarioSimulationRun,
  ScenarioSimulationService,
} from './scenarioSimulationService';
import type { WorkerScenarioSimulationService } from './workerScenarioSimulationService';
import type { ScenarioDocument } from '../../core/project/schema';

type SimulationBackend = Pick<
  ScenarioSimulationService,
  'simulate' | 'subscribePerformance' | 'clearCache'
>;

type WorkerBackend = Pick<
  WorkerScenarioSimulationService,
  | 'simulate'
  | 'planSkillChain'
  | 'inferRecordedActions'
  | 'subscribePerformance'
  | 'clearCache'
  | 'dispose'
>;

export const INTERACTIVE_SIMULATION_BUDGET_MS = 200;

/**
 * 普通编辑始终放到 Worker。拖动开始时，如果最近一次完整模拟足够快，整段拖动
 * 改在主线程运行同一套模拟器，使场景和完整投影一起更新。
 */
export class AdaptiveTimelineSimulationService {
  private local: SimulationBackend;
  private localUnsubscribe: () => void;
  private readonly workerUnsubscribe: () => void;
  private readonly subscribers = new Set<ScenarioSimulationPerformanceSubscriber>();
  private lastCompletedDurationMs: number | undefined;
  private interactiveDepth = 0;
  private interactiveBackend: 'worker' | 'local' = 'worker';

  constructor(
    private readonly worker: WorkerBackend,
    private readonly createLocal: () => SimulationBackend,
    private readonly fastThresholdMs = INTERACTIVE_SIMULATION_BUDGET_MS,
  ) {
    if (!Number.isFinite(fastThresholdMs) || fastThresholdMs <= 0)
      throw new RangeError('fastThresholdMs must be positive');
    this.local = createLocal();
    this.workerUnsubscribe = worker.subscribePerformance(sample => this.acceptSample(sample));
    this.localUnsubscribe = this.local.subscribePerformance(sample => this.acceptSample(sample));
  }

  beginInteractiveSession(): void {
    this.interactiveDepth += 1;
    if (this.interactiveDepth !== 1) return;
    this.interactiveBackend =
      this.lastCompletedDurationMs !== undefined &&
      this.lastCompletedDurationMs <= this.fastThresholdMs
        ? 'local'
        : 'worker';
  }

  endInteractiveSession(): void {
    this.interactiveDepth = Math.max(0, this.interactiveDepth - 1);
    if (this.interactiveDepth === 0) this.interactiveBackend = 'worker';
  }

  simulate(
    scenario: ScenarioDocument,
    endFrame: number,
    signal?: AbortSignal,
  ): Promise<ScenarioSimulationRun> {
    const { inputRecording: _recording, ...inputs } = scenario;
    return (this.interactiveBackend === 'local' ? this.local : this.worker).simulate(
      inputs,
      endFrame,
      signal,
    );
  }

  async planSkillChain(
    scenario: ScenarioDocument,
    castIds: readonly string[],
    endFrame: number,
    signal?: AbortSignal,
    mode: 'continuation' | 'compact' = 'continuation',
    extension?: RecursiveSkillChain,
  ) {
    const { inputRecording, ...inputs } = scenario;
    const result = await this.worker.planSkillChain(
      inputs,
      castIds,
      endFrame,
      signal,
      mode,
      extension,
    );
    if (inputRecording && result.scenario)
      return { ...result, scenario: { ...result.scenario, inputRecording } };
    return result;
  }

  subscribePerformance(listener: ScenarioSimulationPerformanceSubscriber): () => void {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }

  inferRecordedActions(...args: Parameters<WorkerBackend['inferRecordedActions']>) {
    return this.worker.inferRecordedActions(...args);
  }

  clearCache(): void {
    this.worker.clearCache();
    this.local.clearCache();
    this.localUnsubscribe();
    this.local = this.createLocal();
    this.localUnsubscribe = this.local.subscribePerformance(sample => this.acceptSample(sample));
    this.lastCompletedDurationMs = undefined;
    this.interactiveBackend = 'worker';
  }

  dispose(): void {
    this.local.clearCache();
    this.workerUnsubscribe();
    this.localUnsubscribe();
    this.worker.dispose();
    this.subscribers.clear();
  }

  private acceptSample(sample: ScenarioSimulationPerformanceSample): void {
    if (sample.outcome === 'completed') {
      this.lastCompletedDurationMs = sample.totalMs;
    }
    for (const listener of this.subscribers) listener(sample);
  }
}
