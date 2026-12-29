import type { ScenarioDocument } from '../../core/project/schema';
import type { PreviewProgram } from './battlePreview';
import { previewEndFrame, sameSimulationSetup } from './scenarioSimulationInputs';
import type {
  ScenarioSimulationPerformanceSample,
  ScenarioSimulationPerformanceSubscriber,
  EditorSimulation,
} from './editorSimulation';
import type { TimelineSimulationRun } from './timelinePreview';
import { createLocalTimelinePreview } from './timelineQueries';
import type { WorkerScenarioSimulationService } from './workerScenarioSimulationService';

// 60 Hz 下每帧约 16.7 ms，给指针处理、预览投影和绘制留出至少半帧。
export const INTERACTIVE_SIMULATION_BUDGET_MS = 8;

type LocalSimulation = Pick<EditorSimulation, 'simulate' | 'subscribePerformance' | 'clearCache'>;
type WorkerPreview = Pick<
  WorkerScenarioSimulationService,
  'previewTimeline' | 'subscribePerformance'
> & { readonly sharesTimeline?: boolean };

/** 主线程在本次指针事件的绘制前交付预览。后台预览通过 Worker 分批传输。 */
export class InteractiveTimelinePreview {
  private fastScenario?: ScenarioDocument;
  // 只保留最近一次编译的程序，主线程闲置释放战斗会话后仍可直接加载。
  private prepared?: PreviewProgram;
  private measureFromStart = false;
  private local?: {
    service: LocalSimulation;
    preview: ReturnType<typeof createLocalTimelinePreview>;
  };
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
    this.unsubscribeWorker = worker.subscribePerformance((sample, scenario, program) => {
      if (scenario && !this.worker.sharesTimeline) {
        if (sample.compiledProgram) this.prepared = program;
        // 主线程收到程序时只省去编译。复用程序从头跑完后也能重新评估，切面只代表后半段。
        const measured = sample.resumedFromFrame === null || this.canRunLocally(scenario);
        const savedMs = program ? (sample.compilationMs ?? 0) : 0;
        this.fastScenario = measured && withinBudget(sample, savedMs) ? scenario : undefined;
        // 冷启动超时或只有快速续算样本时，下次拖动用一个真实落点测整轴。
        this.measureFromStart =
          !this.fastScenario && (sample.compiledProgram === true || withinBudget(sample));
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
        this.local = { service: local, preview: createLocalTimelinePreview() };
        this.unsubscribeLocal = local.subscribePerformance(sample => {
          if (!withinBudget(sample)) {
            this.fastScenario = undefined;
            this.measureFromStart = true;
          }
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
    if (this.worker.sharesTimeline) {
      return this.worker.previewTimeline(scenario, endFrame, { interactive: !!drag });
    }
    let fromStart = false;
    if (drag && !this.backgroundDrags.has(drag)) {
      if (this.local && this.canRunLocally(scenario)) {
        const { inputRecording: _recording, ...inputs } = scenario;
        const { service, preview } = this.local;
        return service
          .simulate(inputs, endFrame, undefined, { prepared: this.prepared })
          .then(run => preview(run, inputs));
      }
      // 本次拖动一旦转到后台，即使下一次很快，也只在下一次手势重新选择。
      this.backgroundDrags.add(drag);
      fromStart = this.measureFromStart;
    }
    return this.worker.previewTimeline(scenario, endFrame, { fromStart });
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
    this.prepared = undefined;
    this.measureFromStart = false;
    this.preparing = undefined;
    this.unsubscribeLocal?.();
    this.unsubscribeLocal = undefined;
    this.local?.service.clearCache();
    this.local = undefined;
  }

  dispose() {
    this.clearCache();
    this.unsubscribeWorker();
    this.listeners.clear();
  }
}

function withinBudget(sample: ScenarioSimulationPerformanceSample, savedMs = 0) {
  return (
    sample.outcome === 'completed' && sample.totalMs - savedMs <= INTERACTIVE_SIMULATION_BUDGET_MS
  );
}
