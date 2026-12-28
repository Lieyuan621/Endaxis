import type { GameDataRepository } from '../../core/game-data/gameDataRepository';
import type { ScenarioDocument } from '../../core/project/schema';
import type { BattlePreviewOptions, PreviewChanges } from './battlePreview';
import { EditorSimulation, type ScenarioSimulationPerformanceSample } from './editorSimulation';
import { previewEndFrame } from './scenarioSimulationInputs';
import { createLocalTimelinePreview } from './timelineQueries';
import { INTERACTIVE_SIMULATION_BUDGET_MS } from './interactiveTimelinePreview';

export interface SharedPreviewMemory {
  readonly module: WebAssembly.Module;
  readonly memory: WebAssembly.Memory;
  readonly owner: Int32Array<SharedArrayBuffer>;
}

export interface SharedPreviewRequest {
  readonly attach?: SharedPreviewMemory;
  readonly changes?: PreviewChanges;
}

// 只有投递请求的主线程可以发起交接。两个实例共用栈、堆和输出缓冲，
// 从写入排程到消费完最后一批回执之间不能重入，也不能在主线程上等待。
const idle = 0,
  queued = 1,
  worker = 2,
  local = 3;

function exchange(owner: SharedPreviewMemory['owner'], expected: number, next: number) {
  if (Atomics.compareExchange(owner, 0, expected, next) !== expected)
    throw new Error('Invalid shared battle ownership');
}

function attach(repository: GameDataRepository, { module, memory }: SharedPreviewMemory) {
  const instance = new WebAssembly.Instance(module, { env: { memory } });
  return new EditorSimulation(repository, module, undefined, instance);
}

/** 只用于正式时间轴。试排、录制和独立属性查询使用私有实例。 */
export class SharedWorkerTimeline {
  private readonly service: EditorSimulation;
  constructor(
    repository: GameDataRepository,
    private readonly port: SharedPreviewMemory,
  ) {
    // 两侧都必须在 load 之前完成实例化，之后不得重新附着到已使用的内存。
    this.service = attach(repository, port);
  }

  run(
    request: SharedPreviewRequest,
    scenario: ScenarioDocument,
    endFrame: number,
    options: Pick<BattlePreviewOptions, 'publishBuild'>,
    samples: ScenarioSimulationPerformanceSample[],
  ) {
    exchange(this.port.owner, queued, worker);
    const unsubscribe = this.service.subscribePerformance(sample => samples.push(sample));
    try {
      if (request.changes) this.service.previewIndices.adoptChanges(request.changes);
      const result = this.service.simulateNow(scenario, endFrame, undefined, options);
      return { result, changes: this.service.previewIndices.takeChanges() };
    } finally {
      unsubscribe();
      exchange(this.port.owner, worker, idle);
    }
  }
}

export class SharedTimeline {
  private readonly service: EditorSimulation;
  private readonly preview = createLocalTimelinePreview();
  private readonly port: SharedPreviewMemory;
  private attached = false;
  private fast?: ScenarioSimulationPerformanceSample;

  constructor(
    repository: GameDataRepository,
    kernel: {
      module: WebAssembly.Module;
      initial: number;
      maximum: number;
    },
  ) {
    const { module, initial, maximum } = kernel;
    this.port = {
      module,
      memory: new WebAssembly.Memory({ initial, maximum, shared: true }),
      owner: new Int32Array(new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT)),
    };
    this.service = attach(repository, this.port);
  }

  send(): SharedPreviewRequest {
    exchange(this.port.owner, idle, queued);
    this.fast = undefined;
    return this.attached
      ? { changes: this.service.previewIndices.takeChanges() }
      : { attach: this.port };
  }

  receive(
    changes: PreviewChanges | undefined,
    sample: ScenarioSimulationPerformanceSample | undefined,
  ) {
    if (Atomics.load(this.port.owner, 0) !== idle || (!this.attached && !changes?.program))
      throw new Error('Missing shared battle handoff');
    if (changes) this.service.previewIndices.adoptChanges(changes);
    this.attached = true;
    this.measure(sample);
  }

  private measure(sample: ScenarioSimulationPerformanceSample | undefined) {
    this.fast =
      sample?.outcome === 'completed' && sample.totalMs <= INTERACTIVE_SIMULATION_BUDGET_MS
        ? sample
        : undefined;
  }

  tryLocal(scenario: ScenarioDocument, endFrame: number) {
    const last = this.fast;
    if (
      !last ||
      endFrame > last.endFrame ||
      endFrame !== previewEndFrame(scenario) ||
      last.resumedFromFrame === undefined ||
      !this.service.previewIndices.canResume(scenario, endFrame, last.resumedFromFrame)
    )
      return;
    if (Atomics.compareExchange(this.port.owner, 0, idle, local) !== idle) return;
    let sample!: ScenarioSimulationPerformanceSample;
    const unsubscribe = this.service.subscribePerformance(value => {
      sample = value;
    });
    try {
      const run = this.service.simulateNow(scenario, endFrame);
      this.measure(sample);
      return { result: this.preview(run, scenario), sample };
    } finally {
      unsubscribe();
      exchange(this.port.owner, local, idle);
    }
  }
}
