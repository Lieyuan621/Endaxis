import type { ScenarioDocument } from '../../core/project/schema';
import { previewEndFrame, sameSimulationSetup } from './scenarioSimulationInputs';
import type {
  ScenarioSimulationPerformanceSample,
  ScenarioSimulationPerformanceSubscriber,
  EditorSimulation,
} from './editorSimulation';
import type { TimelineSimulationRun } from './timelinePreview';
import type { WorkerScenarioSimulationService } from './workerScenarioSimulationService';

export const INTERACTIVE_SIMULATION_BUDGET_MS = 50;

type LocalSimulation = Pick<EditorSimulation, 'simulate' | 'subscribePerformance' | 'clearCache'>;
type WorkerPreview = Pick<
  WorkerScenarioSimulationService,
  'previewTimeline' | 'subscribePerformance'
>;

/** 主线程在本次指针事件的绘制前交付完整结果。后台预览沿用 Worker 的分批传输和详情查询。 */
export class InteractiveTimelinePreview {
  private fastScenario?: ScenarioDocument;
  private local?: LocalSimulation;
  private preparing?: Promise<LocalSimulation>;
  private readonly backgroundDrags = new WeakSet<object>();
  private readonly listeners = new Set<ScenarioSimulationPerformanceSubscriber>();
  private readonly unsubscribeWorker: () => void;
  private unsubscribeLocal?: () => void;

  constructor(
    private readonly worker: WorkerPreview,
    private readonly createLocal: () => Promise<LocalSimulation>,
    private readonly currentDrag: () => object | null,
  ) {
    this.unsubscribeWorker = worker.subscribePerformance((sample, scenario) => {
      if (scenario) {
        // 两个线程独立编译。复用程序或切面的耗时只能维持已有判断，不能作为首次接手的依据。
        const measured = sample.compiledProgram || this.canRunLocally(scenario);
        this.fastScenario = measured && withinBudget(sample) ? scenario : undefined;
        if (this.fastScenario) this.prepareLocal();
      }
      this.publishSample(sample);
    });
  }

  private canRunLocally(scenario: ScenarioDocument) {
    return (
      !!this.fastScenario &&
      sameSimulationSetup(this.fastScenario, scenario) &&
      this.fastScenario.battle.durationFrames === scenario.battle.durationFrames &&
      previewEndFrame(scenario) <= previewEndFrame(this.fastScenario)
    );
  }

  private prepareLocal() {
    if (this.local || this.preparing) return;
    const pending = this.createLocal();
    this.preparing = pending;
    void pending.then(
      local => {
        if (this.preparing !== pending) return;
        this.preparing = undefined;
        this.local = local;
        this.unsubscribeLocal = local.subscribePerformance(sample => {
          if (!withinBudget(sample)) this.fastScenario = undefined;
          this.publishSample(sample);
        });
      },
      () => {
        // 可选的主线程模块未就绪时继续用同一内核的 Worker，后续预览可以重试。
        if (this.preparing === pending) this.preparing = undefined;
      },
    );
  }

  simulate(scenario: ScenarioDocument, endFrame: number): Promise<TimelineSimulationRun> {
    const drag = this.currentDrag();
    if (drag && !this.backgroundDrags.has(drag)) {
      if (this.local && this.canRunLocally(scenario)) {
        const { inputRecording: _recording, ...inputs } = scenario;
        return this.local.simulate(inputs, endFrame);
      }
      // 本次拖动一旦转到后台，即使下一次很快，也只在下一次手势重新选择。
      this.backgroundDrags.add(drag);
    }
    return this.worker.previewTimeline(scenario, endFrame);
  }

  private publishSample(sample: ScenarioSimulationPerformanceSample) {
    for (const listener of this.listeners) listener(sample);
  }

  subscribePerformance(listener: ScenarioSimulationPerformanceSubscriber): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  clearCache() {
    this.fastScenario = undefined;
    this.preparing = undefined;
    this.unsubscribeLocal?.();
    this.unsubscribeLocal = undefined;
    this.local?.clearCache();
    this.local = undefined;
  }

  dispose() {
    this.clearCache();
    this.unsubscribeWorker();
    this.listeners.clear();
  }
}

function withinBudget(sample: ScenarioSimulationPerformanceSample) {
  return sample.outcome === 'completed' && sample.totalMs <= INTERACTIVE_SIMULATION_BUDGET_MS;
}
