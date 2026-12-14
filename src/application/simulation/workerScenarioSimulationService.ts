import type { CombatReceiptView } from '../../core/combat/receipt/combatReceiptHistory';
import type { ScenarioBuildAttributes } from '../editor/scenarioBuildAttributes';
import type { ScenarioDocument } from '../../core/project/schema';
import type { RecursiveSkillChain } from './recursiveSkillChain';
import type {
  ScenarioSimulationRun,
  ScenarioSimulationPerformanceSubscriber,
} from './scenarioSimulationService';
import type {
  SimulationWorkerRequest,
  SimulationWorkerMessage,
  SimulationPlan,
  RecordingReplayRequest,
} from './scenarioSimulationWorkerProtocol';
import type { RecordedPlayerActions } from './recordedPlayerActions';
import { fromSimulationWorkerResult } from './scenarioSimulationWorkerProtocol';
import {
  scenarioSimulationGameDataSelectionKey,
  type ScenarioSimulationGameData,
} from './scenarioSimulationGameData';

type Pending = {
  request: SimulationWorkerRequest;
  receiptBase?: CombatReceiptView;
  signal: AbortSignal | undefined;
  resolve(value: ScenarioSimulationRun | SimulationPlan | RecordedPlayerActions): void;
  reject(reason: Error): void;
  cleanup(): void;
};
const abort = () => new DOMException('模拟请求已被较新位置替代', 'AbortError');

/** 复制消息中的纯数据并剥离 Vue 代理；JSON 往返会把原生曲线使用的 Infinity 改成 null。 */
function transferableData<T>(value: T): T {
  const copied = new WeakMap<object, unknown>();
  const visit = (current: unknown): unknown => {
    if (current === null || typeof current !== 'object') {
      if (typeof current === 'function' || typeof current === 'symbol')
        throw new TypeError('simulation worker request contains non-transferable data');
      return current;
    }
    const previous = copied.get(current);
    if (previous !== undefined) return previous;
    if (Array.isArray(current)) {
      const array: unknown[] = [];
      copied.set(current, array);
      for (const item of current) array.push(visit(item));
      return array;
    }
    if (
      Object.getPrototypeOf(current) !== Object.prototype &&
      Object.getPrototypeOf(current) !== null
    )
      throw new TypeError('simulation worker request contains a non-plain object');
    const record: Record<string, unknown> = Object.create(null);
    copied.set(current, record);
    for (const [key, item] of Object.entries(current)) record[key] = visit(item);
    return record;
  };
  return visit(value) as T;
}

/** 单个在途、单个最新待算请求；不向 Worker 消息队列堆积拖动中间位置。 */
export class WorkerScenarioSimulationService {
  private active?: Pending;
  private pending?: Pending;
  private sequence = 0;
  private revision = 0;
  private sentGameDataKey: string | undefined;
  private preview?: { id: number; history: WeakRef<CombatReceiptView> };
  private disposed = false;
  private subscribers = new Set<ScenarioSimulationPerformanceSubscriber>();
  constructor(
    private readonly worker: Worker,
    private readonly captureGameData: (scenario: ScenarioDocument) => ScenarioSimulationGameData,
    private readonly buildPreview?: {
      needsUpdate(scenario: ScenarioDocument): boolean;
      publish(scenario: ScenarioDocument, attributes: ScenarioBuildAttributes): void;
      clear(): void;
    },
  ) {
    worker.onmessage = (event: MessageEvent<SimulationWorkerMessage>) => {
      const response = event.data;
      const current = this.active;
      if (!current) return;
      if (!Number.isSafeInteger(response?.id)) {
        this.sentGameDataKey = undefined;
        current.reject(new Error('Invalid simulation worker response'));
        this.finish(current);
        return;
      }
      if (response.id !== current.request.id) return;
      const obsolete = () =>
        this.disposed || current.signal?.aborted || current.request.revision !== this.revision;
      // 开场属性可以先显示，同一请求仍在后台计算排轴。
      if ('buildAttributes' in response) {
        if (!obsolete())
          this.buildPreview?.publish(current.request.scenario, response.buildAttributes);
        return;
      }
      try {
        if (!response.ok) this.sentGameDataKey = undefined;
        // 订阅者可以同步切换方案，旧请求随即失效。
        for (const sample of response.samples) {
          for (const listener of this.subscribers) {
            if (obsolete()) return current.reject(abort());
            listener(sample);
          }
        }
        if (obsolete()) return current.reject(abort());
        if (!response.ok) current.reject(new Error(response.message));
        else if ('recordedActions' in response) current.resolve(response.recordedActions);
        else {
          const length = response.receiptPrefix ?? 0;
          const prefix =
            length !== 0 && current.receiptBase
              ? { source: current.receiptBase, length }
              : undefined;
          if (length !== 0 && !prefix) throw new Error('Missing simulation receipt prefix');
          const result = fromSimulationWorkerResult(response.result, prefix);
          if ('receiptHistory' in result && typeof WeakRef === 'function') {
            this.preview = { id: response.id, history: new WeakRef(result.receiptHistory) };
          }
          current.resolve(result);
        }
      } catch (error) {
        current.reject(error instanceof Error ? error : new Error(String(error)));
      } finally {
        // 单次结果损坏也必须让最新的待算请求继续。
        this.finish(current);
      }
    };
    worker.onerror = event => this.fail(new Error(event.message || '后台模拟线程失败'));
    worker.onmessageerror = () => this.fail(new Error('后台模拟结果无法反序列化'));
  }
  subscribePerformance(listener: ScenarioSimulationPerformanceSubscriber) {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }
  simulate(
    scenario: ScenarioDocument,
    endFrame: number,
    signal?: AbortSignal,
  ): Promise<ScenarioSimulationRun> {
    // 普通预览只读取已排好的动作，原始录制不参与模拟。
    const { inputRecording: _recording, ...inputs } = scenario;
    return this.enqueue(inputs, endFrame, signal) as Promise<ScenarioSimulationRun>;
  }
  async planSkillChain(
    scenario: ScenarioDocument,
    castIds: readonly string[],
    endFrame: number,
    signal?: AbortSignal,
    mode: 'continuation' | 'compact' = 'continuation',
    extension?: RecursiveSkillChain,
  ): Promise<SimulationPlan> {
    const { inputRecording, ...inputs } = scenario;
    const result = (await this.enqueue(inputs, endFrame, signal, {
      plan: { castIds, mode, ...(extension ? { extension } : {}) },
    })) as SimulationPlan;
    if (inputRecording && result.scenario)
      return { ...result, scenario: { ...result.scenario, inputRecording } };
    return result;
  }
  inferRecordedActions(
    scenario: ScenarioDocument,
    recording: RecordingReplayRequest['recording'],
    offsetFrames: number,
    options: RecordingReplayRequest['options'],
    signal?: AbortSignal,
  ): Promise<RecordedPlayerActions> {
    const { inputRecording: _previous, ...inputs } = scenario;
    return this.enqueue(inputs, options.endFrame ?? scenario.battle.durationFrames, signal, {
      replay: { recording, offsetFrames, options },
    }) as Promise<RecordedPlayerActions>;
  }
  clearCache() {
    this.revision++;
    this.preview = undefined;
    this.buildPreview?.clear();
    if (this.pending) {
      this.pending.cleanup();
      this.pending.reject(abort());
      this.pending = undefined;
    }
  }
  dispose() {
    this.fail(abort());
  }
  private fail(error: Error) {
    this.disposed = true;
    this.worker.terminate();
    for (const task of [this.active, this.pending]) {
      task?.cleanup();
      task?.reject(error);
    }
    this.active = this.pending = undefined;
    this.subscribers.clear();
  }
  private enqueue(
    scenario: ScenarioDocument,
    endFrame: number,
    signal?: AbortSignal,
    operation?:
      { plan: NonNullable<SimulationWorkerRequest['plan']> } | { replay: RecordingReplayRequest },
  ) {
    if (this.disposed || signal?.aborted) return Promise.reject(abort());
    return new Promise<ScenarioSimulationRun | SimulationPlan | RecordedPlayerActions>(
      (resolve, reject) => {
        this.pending?.cleanup();
        this.pending?.reject(abort());
        const task: Pending = {
          signal,
          request: {
            id: ++this.sequence,
            revision: this.revision,
            scenario,
            endFrame,
            ...operation,
          },
          resolve,
          reject,
          cleanup: () => signal?.removeEventListener('abort', cancel),
        };
        const cancel = () => {
          if (this.pending === task) this.pending = undefined;
          task.cleanup();
          reject(abort());
        };
        signal?.addEventListener('abort', cancel, { once: true });
        this.pending = task;
        this.pump();
      },
    );
  }
  private finish(task: Pending) {
    this.active = undefined;
    task.cleanup();
    this.pump();
  }
  private pump() {
    if (this.active || !this.pending || this.disposed) return;
    const task = this.pending;
    this.pending = undefined;
    this.active = task;
    try {
      // 定义集合未变化时由 Worker 复用。
      const selectionKey = scenarioSimulationGameDataSelectionKey(task.request.scenario);
      const gameDataKey = `${this.revision}\u001e${selectionKey}`;
      const gameData =
        this.sentGameDataKey === gameDataKey
          ? undefined
          : this.captureGameData(task.request.scenario);
      const previewBuild =
        !task.request.plan &&
        !task.request.replay &&
        this.buildPreview?.needsUpdate(task.request.scenario);
      // 主线程只在当前请求期间持有接续所需的历史，界面释放后直接取全量。
      const previous =
        gameData === undefined && !task.request.plan && !task.request.replay
          ? this.preview
          : undefined;
      task.receiptBase = previous?.history.deref();
      const request = {
        ...task.request,
        ...(task.receiptBase ? { receiptBaseId: previous?.id } : {}),
        ...(previewBuild ? { previewBuild } : {}),
        ...(gameData === undefined ? {} : { gameData }),
      };
      try {
        this.worker.postMessage(request);
      } catch (error) {
        // postMessage 已做结构化克隆，只有含代理的数据才需要额外遍历。
        if (!(error instanceof DOMException && error.name === 'DataCloneError')) throw error;
        this.worker.postMessage(transferableData(request));
      }
      this.sentGameDataKey = gameDataKey;
    } catch (error) {
      task.reject(error instanceof Error ? error : new Error(String(error)));
      this.finish(task);
    }
  }
}
