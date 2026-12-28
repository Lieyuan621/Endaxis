import {
  restoreCombatReceiptView,
  type CombatReceiptView,
} from '../../core/combat/receipt/combatReceiptHistory';
import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import type { ScenarioBuildAttributes } from './scenarioBuildAttributes';
import type { PreviewProgram } from './battlePreview';
import type { ScenarioDocument } from '../../core/project/schema';
import type { RecursiveSkillChain } from './recursiveSkillChain';
import type {
  ScenarioSimulationRun,
  ScenarioSimulationPerformanceSample,
} from './editorSimulation';
import type {
  SimulationWorkerInput,
  SimulationWorkerRequest,
  EditorWorkerMessage,
  SimulationPlan,
  RecordingReplayRequest,
} from './scenarioSimulationWorkerProtocol';
import type { RecordedPlayerActions } from './recordedPlayerActions';
import { fromSimulationWorkerResult } from './scenarioSimulationWorkerProtocol';
import { movedSkillAnchors, PREVIEW_IDLE_MS } from './scenarioSimulationInputs';
import type { SharedTimeline } from './sharedTimeline';
import {
  ScenarioGameDataSelection,
  type ScenarioSimulationGameData,
} from './scenarioSimulationGameData';

import type { TimelinePreview, TimelineSimulationRun } from './timelinePreview';
import {
  appendTimelineChunk,
  prepareTimeline,
  unpackTimelinePreview,
} from './timelinePreviewTransfer';
import { TimelineQueries } from './timelineQueries';

// 只有正式预览能作为拖动时的耗时依据，试排中途的模拟只参与性能统计。
type WorkerPerformanceSubscriber = (
  sample: ScenarioSimulationPerformanceSample,
  preview?: ScenarioDocument,
  program?: PreviewProgram,
) => void;

type Pending = {
  request: SimulationWorkerRequest;
  interactive: boolean;
  receiptBase?: CombatReceiptView;
  timelineBase?: TimelineSimulationRun;
  timelineRows?: CombatReceiptEntry[];
  prepared?: TimelinePreview;
  received?: CombatReceiptView;
  signal: AbortSignal | undefined;
  resolve(value: TimelineSimulationRun | SimulationPlan | RecordedPlayerActions): void;
  reject(reason: Error): void;
  cleanup(): void;
};
const abort = () => new DOMException('模拟请求已被较新位置替代', 'AbortError');

/** 首批可以从上次预览的任意已验证前缀开始，此后必须逐批接续。 */
function receiptPrefix(task: Pending, length: number) {
  if (task.received) return { source: task.received, length: task.received.length };
  if (length === 0) return undefined;
  const source = task.receiptBase;
  if (!source) throw new Error('Missing simulation receipt prefix');
  return { source, length };
}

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
  private preview?: Pick<SimulationWorkerRequest, 'id' | 'scenario'> & {
    history?: WeakRef<CombatReceiptView>;
    timeline?: WeakRef<TimelineSimulationRun>;
  };
  private readonly queries = new TimelineQueries(command => this.worker.postMessage(command));
  private disposed = false;
  private shared?: SharedTimeline;
  private expiry?: ReturnType<typeof setTimeout>;
  private subscribers = new Set<WorkerPerformanceSubscriber>();
  constructor(
    private readonly worker: Pick<
      Worker,
      'postMessage' | 'terminate' | 'onmessage' | 'onerror' | 'onmessageerror'
    >,
    private readonly captureGameData: (
      selection: ScenarioGameDataSelection,
    ) => ScenarioSimulationGameData,
    private readonly buildPreview?: {
      needsUpdate(scenario: ScenarioDocument): boolean;
      publish(scenario: ScenarioDocument, attributes: ScenarioBuildAttributes): void;
      clear(): void;
    },
    private createShared?: () => Promise<SharedTimeline>,
  ) {
    worker.onmessage = (event: MessageEvent<EditorWorkerMessage>) => {
      const response = event.data;
      if (response && 'queryId' in response) {
        this.queries.receive(response);
        return;
      }
      const current = this.active;
      if (!current || (Number.isSafeInteger(response?.id) && response.id !== current.request.id)) {
        if (response && 'preview' in response) this.queries.release(response.id);
        return;
      }
      if (!Number.isSafeInteger(response?.id)) {
        this.dropShared();
        this.sentGameDataKey = undefined;
        current.reject(new Error('Invalid simulation worker response'));
        this.finish(current);
        return;
      }
      const obsolete = () =>
        this.disposed || current.signal?.aborted || current.request.revision !== this.revision;
      if (
        'buildAttributes' in response ||
        'receiptChunk' in response ||
        'timelineChunk' in response
      ) {
        if (obsolete()) return;
        try {
          // 开场属性可以先显示，同一请求仍在后台计算排轴。
          if ('buildAttributes' in response) {
            this.buildPreview?.publish(current.request.scenario, response.buildAttributes);
            return;
          }
          if ('timelineChunk' in response) {
            if (current.prepared) throw new Error('Unexpected timeline chunk');
            const { end } = response.timelineChunk;
            const rows = (current.timelineRows ??= []);
            appendTimelineChunk(rows, response.timelineChunk);
            if (end) {
              const details = this.queries.open(response.id, end.length);
              current.prepared = prepareTimeline(rows, end, details, current.timelineBase);
              current.timelineRows = undefined;
            }
            return;
          }
          current.received = restoreCombatReceiptView(
            response.receiptChunk,
            'take',
            receiptPrefix(current, response.receiptPrefix),
          );
          current.receiptBase = undefined;
        } catch (error) {
          this.dropShared();
          current.reject(error instanceof Error ? error : new Error(String(error)));
          this.finish(current);
        }
        return;
      }
      let retained = false;
      try {
        if (!response.ok) {
          this.sentGameDataKey = undefined;
          this.dropShared();
        } else if (this.shared && 'preview' in response) {
          if (response.shared) {
            // 被更晚输入取代的计算依然可能改变了共享会话，先同步再决定是否发布。
            this.shared.receive(response.shared.changes, response.samples.at(-1));
            this.refreshExpiry();
          } else {
            this.createShared = undefined;
            this.dropShared();
          }
        }
        // 订阅者可以同步切换方案，旧请求随即失效。
        for (const sample of response.samples) {
          for (const listener of this.subscribers) {
            if (obsolete()) return current.reject(abort());
            listener(
              sample,
              current.request.timeline ? current.request.scenario : undefined,
              'preview' in response ? response.program : undefined,
            );
          }
        }
        if (obsolete()) return current.reject(abort());
        if (!response.ok) current.reject(new Error(response.message));
        else if ('recordedActions' in response) current.resolve(response.recordedActions);
        else if ('preview' in response) {
          const result = unpackTimelinePreview(
            response.preview,
            current.prepared,
            current.timelineBase,
          );
          if (typeof WeakRef === 'function')
            this.preview = {
              id: response.id,
              scenario: current.request.scenario,
              timeline: new WeakRef(result),
            };
          retained = true;
          current.resolve(result);
        } else {
          const prefix = receiptPrefix(current, response.receiptPrefix ?? 0);
          const result = fromSimulationWorkerResult(response.result, prefix);
          if ('receiptHistory' in result && typeof WeakRef === 'function') {
            this.preview = {
              id: response.id,
              scenario: current.request.scenario,
              history: new WeakRef(result.receiptHistory),
            };
          }
          current.resolve(result);
        }
      } catch (error) {
        this.dropShared();
        current.reject(error instanceof Error ? error : new Error(String(error)));
      } finally {
        if (!retained && 'preview' in response) this.queries.release(response.id);
        // 单次结果损坏也必须让最新的待算请求继续。
        this.finish(current);
      }
    };
    worker.onerror = event => this.fail(new Error(event.message || '后台模拟线程失败'));
    worker.onmessageerror = () => this.fail(new Error('后台模拟结果无法反序列化'));
  }
  subscribePerformance(listener: WorkerPerformanceSubscriber): () => void {
    this.subscribers.add(listener);
    return () => this.subscribers.delete(listener);
  }
  get sharesTimeline() {
    return !!this.shared;
  }
  private dropShared() {
    clearTimeout(this.expiry);
    if (this.shared && !this.disposed) this.worker.postMessage({ releaseSharedPreview: true });
    this.shared = undefined;
  }
  private refreshExpiry() {
    clearTimeout(this.expiry);
    this.expiry = setTimeout(() => this.dropShared(), PREVIEW_IDLE_MS);
    this.expiry.unref?.();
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
  previewTimeline(
    scenario: ScenarioDocument,
    endFrame: number,
    options: { signal?: AbortSignal; fromStart?: boolean; interactive?: boolean } = {},
  ): Promise<TimelineSimulationRun> {
    const { inputRecording: _recording, ...inputs } = scenario;
    return this.enqueue(
      inputs,
      endFrame,
      options.signal,
      {
        timeline: true,
        ...(options.fromStart ? { fromStart: true } : {}),
      },
      options.interactive,
    ) as Promise<TimelineSimulationRun>;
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
    this.dropShared();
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
    if (this.disposed) return;
    this.disposed = true;
    this.dropShared();
    this.preview = undefined;
    this.worker.onmessage = this.worker.onerror = this.worker.onmessageerror = null;
    this.queries.close(error);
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
      | { plan: NonNullable<SimulationWorkerRequest['plan']> }
      | { replay: RecordingReplayRequest }
      | { timeline: true; fromStart?: true },
    interactive = false,
  ) {
    if (this.disposed || signal?.aborted) return Promise.reject(abort());
    return new Promise<TimelineSimulationRun | SimulationPlan | RecordedPlayerActions>(
      (resolve, reject) => {
        this.pending?.cleanup();
        this.pending?.reject(abort());
        const task: Pending = {
          signal,
          interactive,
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
    void this.dispatch(task);
  }
  private async dispatch(task: Pending) {
    try {
      // 后台返回时，队列中可能已有更新的落点。到实际执行时才按最新耗时选线程。
      if (task.interactive && this.shared) {
        const local = this.shared.tryLocal(task.request.scenario, task.request.endFrame);
        if (local) {
          this.refreshExpiry();
          for (const listener of this.subscribers) listener(local.sample, task.request.scenario);
          if (task.request.revision !== this.revision || task.signal?.aborted || this.disposed) {
            local.result.receiptHistory.details.release();
            task.reject(abort());
          } else task.resolve(local.result);
          this.finish(task);
          return;
        }
      }
      // 定义集合未变化时由 Worker 复用。
      const selection = new ScenarioGameDataSelection(task.request.scenario);
      const gameDataKey = `${this.revision}\u001e${selection.key}`;
      const gameData =
        this.sentGameDataKey === gameDataKey ? undefined : this.captureGameData(selection);
      if (gameData) this.dropShared();
      if (task.request.timeline && this.createShared && !this.shared) {
        try {
          const shared = await this.createShared();
          if (this.disposed) return;
          if (task.request.revision !== this.revision || task.signal?.aborted) throw abort();
          this.shared = shared;
        } catch (error) {
          if (this.disposed) return;
          if (task.request.revision !== this.revision || task.signal?.aborted) throw abort();
          this.createShared = undefined;
          console.warn('Cannot initialize shared battle memory', error);
        }
      }
      const previewBuild =
        !task.request.plan &&
        !task.request.replay &&
        this.buildPreview?.needsUpdate(task.request.scenario);
      // 主线程只在当前请求期间持有接续所需的历史，界面释放后直接取全量。
      const previous =
        gameData === undefined && !task.request.plan && !task.request.replay
          ? this.preview
          : undefined;
      if (task.request.timeline) task.timelineBase = previous?.timeline?.deref();
      else task.receiptBase = previous?.history?.deref();
      const hasBase = task.receiptBase || task.timelineBase;
      // 在途预览即使被撤销也可能已改变 Worker 的场景。仅在收到成功结果后建立下一次基准。
      this.preview = undefined;
      const moves =
        previous && hasBase && !previewBuild
          ? movedSkillAnchors(previous.scenario, task.request.scenario)
          : undefined;
      const request: SimulationWorkerInput =
        moves && previous
          ? {
              id: task.request.id,
              revision: task.request.revision,
              endFrame: task.request.endFrame,
              receiptBaseId: previous.id,
              ...(task.request.timeline ? { timeline: true } : {}),
              ...(task.request.fromStart ? { fromStart: true } : {}),
              moves,
            }
          : {
              ...task.request,
              ...(hasBase ? { receiptBaseId: previous?.id } : {}),
              ...(previewBuild ? { previewBuild } : {}),
              ...(gameData === undefined ? {} : { gameData }),
            };
      // 在投递时才交出执行权。排队、取消和替换待算请求不触碰共享状态。
      if (task.request.timeline && this.shared) clearTimeout(this.expiry);
      const shared = task.request.timeline ? this.shared?.send() : undefined;
      const post = (message: SimulationWorkerInput) =>
        this.worker.postMessage(shared ? { ...message, shared } : message);
      try {
        post(request);
      } catch (error) {
        // postMessage 已做结构化克隆，只有含代理的数据才需要额外遍历。
        if (!(error instanceof DOMException && error.name === 'DataCloneError')) throw error;
        const data = transferableData(request);
        try {
          post(data);
        } catch (cloneError) {
          if (
            !shared ||
            !(cloneError instanceof DOMException && cloneError.name === 'DataCloneError')
          )
            throw cloneError;
          this.createShared = undefined;
          this.dropShared();
          this.worker.postMessage(data);
        }
      }
      this.sentGameDataKey = gameDataKey;
    } catch (error) {
      this.dropShared();
      task.reject(error instanceof Error ? error : new Error(String(error)));
      this.finish(task);
    }
  }
}
