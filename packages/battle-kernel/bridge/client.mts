import { loadBattleModule } from './loadModule';
import {
  fromSimulationWorkerResult,
  type TransferableScenarioSimulationRun,
} from '../../../src/application/simulation/scenarioSimulationWorkerProtocol';
import type { ScenarioSimulationRun } from '../../../src/application/simulation/editorSimulation';
import {
  restoreCombatReceiptView,
  type CombatReceiptPrefix,
  type CombatReceiptView,
} from '../../../src/core/combat/receipt/combatReceiptHistory';
import type { CombatReceiptEntry } from '../../../src/core/combat/receipt/combatReceipt';

/** 由 prepareBattle 生成。除了输入缓冲的所有权，调用者无需解释内部布局。 */
export interface PreparedBattle {
  readonly abi: number;
  readonly initial: number;
  readonly end: number;
  readonly data: Float64Array<ArrayBuffer>;
  readonly words: number;
  readonly meta: unknown;
}

export interface BattleCheckpoint {
  readonly frame: number;
  readonly entries: number;
}

interface Saved {
  id: number;
  history?: CombatReceiptView;
}

interface Response {
  id: number;
  ok: boolean;
  frame: number;
  entries: number;
  bytes: number;
  checkpoint?: number;
  unloaded?: boolean;
  error?: string;
  message?: string;
  receiptPrefix?: number;
  receiptChunk?: readonly CombatReceiptEntry[];
  result?: TransferableScenarioSimulationRun;
}

/** 独占一个 Worker。命令按提交顺序执行，调用者拿不到线性内存或数字切面句柄。 */
export class BattleWorker {
  #worker: Worker;
  #serial = 0;
  #queue = Promise.resolve();
  #closed?: Error;
  #reject?: (error: Error) => void;
  #cuts = new Map<BattleCheckpoint, Saved>();
  #base?: Saved;
  #latest?: WeakRef<CombatReceiptView>;
  #frame = 0;
  #entries = 0;
  #bytes = 0;
  #chunks = 0;
  #prefix = 0;

  private constructor(worker: Worker) {
    this.#worker = worker;
    worker.onerror = e => this.#stop(Error(e.message || 'Battle Worker failed'));
    worker.onmessageerror = () => this.#stop(Error('Invalid battle message'));
  }

  static async open(
    options: { module?: WebAssembly.Module; worker?: Worker } = {},
  ): Promise<BattleWorker> {
    const module =
      options.module ?? (await loadBattleModule(new URL('battle.wasm', import.meta.url)));
    const url = new URL('worker.mjs', import.meta.url);
    const client = new BattleWorker(options.worker ?? new Worker(url, { type: 'module' }));
    try {
      await client.#request('initialize', { module });
      return client;
    } catch (error) {
      client.close();
      throw error;
    }
  }

  get frame(): number {
    return this.#frame;
  }
  get receiptCount(): number {
    return this.#entries;
  }
  get bytes(): number {
    return this.#bytes;
  }
  get receivedChunks(): number {
    return this.#chunks;
  }
  get sharedEntries(): number {
    return this.#prefix;
  }

  #useBase(base?: Saved) {
    this.#base = base;
    this.#latest = base?.history ? new WeakRef(base.history) : undefined;
    this.#chunks = this.#prefix = 0;
  }

  #clear() {
    this.#cuts.clear();
    this.#useBase();
    this.#entries = this.#frame = this.#bytes = 0;
  }

  #stop(reason: Error) {
    if (this.#closed) return;
    this.#closed = reason;
    this.#worker.terminate();
    this.#clear();
    this.#reject?.(reason);
    this.#worker.onmessage = null;
    this.#worker.onerror = null;
    this.#worker.onmessageerror = null;
  }

  close(): void {
    this.#stop(Error('Battle Worker closed'));
  }

  #enqueue<T>(perform: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(() => {
      if (this.#closed) throw this.#closed;
      return perform();
    });
    // 一条被明确拒绝的命令不应阻止下一条 restore 或 reset。
    this.#queue = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  #request(
    command: string,
    fields: object = {},
    transfer: Transferable[] = [],
  ): Promise<{ checkpoint?: number; run?: ScenarioSimulationRun }> {
    const id = ++this.#serial;
    const history = command === 'run' && this.#base?.history;
    const shared = history ? history.length : 0;
    let prefix: CombatReceiptPrefix | undefined = history
      ? { source: history, length: shared }
      : undefined;
    let chunks = 0;
    return new Promise<{ checkpoint?: number; run?: ScenarioSimulationRun }>((resolve, reject) => {
      this.#reject = reject;
      this.#worker.onmessage = ({ data }: MessageEvent<Response>) => {
        try {
          if (data.id !== id) throw Error('Unexpected battle response');
          if (
            (data.receiptChunk || data.result) &&
            (command !== 'run' || data.receiptPrefix !== shared)
          )
            throw Error('Mismatched battle receipt prefix');
          if (data.receiptChunk) {
            const source = restoreCombatReceiptView(data.receiptChunk, 'take', prefix);
            prefix = { source, length: source.length };
            chunks++;
            return;
          }
          if (!data.ok) {
            if (data.unloaded) this.#clear();
            const error =
              data.error === 'RangeError' ? new RangeError(data.message) : Error(data.message);
            error.name = data.error ?? 'Error';
            reject(error);
            return;
          }
          if (command !== 'initialize') {
            this.#frame = data.frame;
            this.#entries = data.entries;
            this.#bytes = data.bytes;
          }
          if (command === 'run') {
            if (!data.result) throw Error('Missing battle result');
            const run = fromSimulationWorkerResult(data.result, prefix);
            if (
              !('receiptHistory' in run) ||
              run.receiptHistory.length !== data.entries ||
              run.frame !== data.frame
            )
              throw Error('Invalid battle result');
            this.#chunks = chunks;
            this.#prefix = shared;
            this.#latest =
              typeof WeakRef === 'function' ? new WeakRef(run.receiptHistory) : undefined;
            resolve({ run });
          } else resolve({ checkpoint: data.checkpoint });
        } catch (error) {
          this.#stop(error instanceof Error ? error : Error(String(error)));
        }
      };
      this.#worker.postMessage({ id, command, ...fields }, transfer);
    }).finally(() => {
      this.#worker.onmessage = null;
      this.#reject = undefined;
    });
  }

  #cut(checkpoint: BattleCheckpoint) {
    const cut = this.#cuts.get(checkpoint);
    if (!cut) throw Error('Unrelated or released checkpoint');
    return cut;
  }

  /** transfer 为 true 时移交程序的整个输入缓冲，此后调用方不能再用它创建其他会话。 */
  load(plan: PreparedBattle, options: { transfer?: boolean } = {}): Promise<void> {
    return this.#enqueue(async () => {
      await this.#request('load', { plan }, options.transfer ? [plan.data.buffer] : []);
      this.#cuts.clear();
      this.#useBase();
    });
  }

  reset(): Promise<void> {
    return this.#enqueue(async () => {
      await this.#request('reset');
      this.#useBase();
    });
  }

  advance(frame: number): Promise<void> {
    return this.#enqueue(async () => {
      await this.#request('advance', { frame });
      this.#latest = undefined;
    });
  }

  run(frame?: number): Promise<ScenarioSimulationRun> {
    return this.#enqueue(async () => {
      const from = this.#base?.history ? this.#base.id : undefined;
      const { run } = await this.#request('run', { frame, from });
      return run!;
    });
  }

  save(): Promise<BattleCheckpoint> {
    return this.#enqueue(async () => {
      const { checkpoint } = await this.#request('save');
      if (checkpoint === undefined) throw Error('Missing battle checkpoint');
      const token = Object.freeze({ frame: this.#frame, entries: this.#entries });
      this.#base = { id: checkpoint, history: this.#latest?.deref() };
      this.#cuts.set(token, this.#base);
      return token;
    });
  }

  restore(checkpoint: BattleCheckpoint): Promise<void> {
    return this.#enqueue(async () => {
      const base = this.#cut(checkpoint);
      await this.#request('restore', { checkpoint: base.id });
      this.#useBase(base);
    });
  }

  release(checkpoint: BattleCheckpoint): Promise<void> {
    return this.#enqueue(async () => {
      const cut = this.#cut(checkpoint);
      await this.#request('release', { checkpoint: cut.id });
      if (this.#base === cut) this.#base = undefined;
      this.#cuts.delete(checkpoint);
    });
  }

  retime(castId: string, frame: number): Promise<void> {
    return this.#enqueue(async () => {
      await this.#request('retime', { castId, frame });
    });
  }
}
