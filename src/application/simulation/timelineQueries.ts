import type { CombatObjectRef, CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import {
  type CombatReceiptView,
  createReceiptPrefixLookup,
  freezeReceivedReceipt,
  restoreCombatReceiptView,
} from '../../core/combat/receipt/combatReceiptHistory';
import type { ScenarioDocument } from '../../core/project/schema';
import {
  projectCombatOriginGraph,
  type CombatOriginGraph,
  type OriginRelationFilter,
} from '../../core/projection/combatOriginGraph';
import { CombatObjectOrigins } from '../../core/projection/combatObjectOrigins';
import { projectDamageTotals, type DamageTotals } from '../../core/projection/damageTotals';
import { sendReceiptChunks } from './scenarioSimulationWorkerProtocol';
import { TimelinePreview, type TimelineDetails } from './timelinePreview';
import { projectTimelineReceipt } from '../../core/projection/timelineReceipts';
import type { ScenarioSimulationRun } from './editorSimulation';

type Query =
  | { kind: 'damage'; sequence: number }
  | { kind: 'totals'; startFrame: number }
  | { kind: 'originGraph'; sequence: number; filter: OriginRelationFilter; root?: CombatObjectRef }
  | { kind: 'history' };

export type TimelineCommand =
  { timelineId: number; release: true } | { timelineId: number; queryId: number; query: Query };

export type TimelineAnswer = { queryId: number } & (
  | { damage: CombatReceiptEntry }
  | { totals: DamageTotals }
  | { originGraph: CombatOriginGraph }
  | { rows: readonly CombatReceiptEntry[]; done: boolean }
  | { error: string }
);

/** 本次发布的明细只读对应的历史。读取单次命中无需先构造整场来源图。 */
class TimelineArchive {
  private index?: CombatObjectOrigins;
  constructor(
    private readonly scenario: ScenarioDocument,
    readonly history: CombatReceiptView,
  ) {}

  private origins() {
    return (this.index ??= new CombatObjectOrigins(this.history));
  }

  damage(sequence: number) {
    const damage = this.history.get(sequence);
    if (damage?.event !== 'DamageApplied') throw new Error('Missing damage receipt');
    return damage;
  }

  originGraph(sequence: number, filter: OriginRelationFilter, root?: CombatObjectRef) {
    return projectCombatOriginGraph(this.origins(), sequence, filter, root);
  }

  totals(startFrame: number) {
    return projectDamageTotals(this.origins(), this.scenario, startFrame);
  }
}

function localDetails(scenario: ScenarioDocument, history: CombatReceiptView): TimelineDetails {
  let snapshot: TimelineArchive | undefined = new TimelineArchive(scenario, history);
  function active() {
    if (!snapshot) throw new Error('Timeline result has been released');
    return snapshot;
  }
  return {
    async damage(sequence) {
      return active().damage(sequence);
    },
    async originGraph(sequence, filter, root) {
      return active().originGraph(sequence, filter, root);
    },
    async totals(startFrame) {
      return active().totals(startFrame);
    },
    async history() {
      return active().history;
    },
    release() {
      snapshot = undefined;
    },
  };
}

/** 每个本地会话只记住上次预览。与 Worker 一样，只有共享封存段的历史才能复用预览行。 */
export function createLocalTimelinePreview() {
  let previous:
    | {
        preview: WeakRef<TimelinePreview>;
        prefix: ReturnType<typeof createReceiptPrefixLookup>;
      }
    | undefined;
  return (run: ScenarioSimulationRun, scenario: ScenarioDocument) => {
    const { receiptHistory: history } = run;
    const base = previous?.preview.deref();
    const prefix = base && previous ? previous.prefix(history) : 0;
    const rows: CombatReceiptEntry[] = [];
    history.summary.forEach(entry => {
      const row = projectTimelineReceipt(entry);
      if (row) rows.push(row === entry ? row : freezeReceivedReceipt(row));
    }, prefix);
    const receiptHistory = new TimelinePreview(
      { length: history.length, frame: run.frame, prefix, rows },
      localDetails(scenario, history),
      base,
    );
    if (typeof WeakRef === 'function') {
      previous = {
        preview: new WeakRef(receiptHistory),
        prefix: createReceiptPrefixLookup(history),
      };
    }
    return Object.freeze({ ...run, receiptHistory });
  };
}

/** Worker 按发布编号保留固定历史。换队伍、清理切面和尝试排轴均不能改写已显示的结果。 */
export class TimelineArchives {
  private readonly published = new Map<number, TimelineArchive>();

  retain(id: number, scenario: ScenarioDocument, history: CombatReceiptView) {
    this.published.set(id, new TimelineArchive(scenario, history));
  }

  handle(command: TimelineCommand, post: (message: TimelineAnswer) => void) {
    if ('release' in command) {
      this.published.delete(command.timelineId);
      return;
    }
    const { queryId, query } = command;
    try {
      const snapshot = this.published.get(command.timelineId);
      if (!snapshot) throw new Error('Timeline result has been released');
      switch (query.kind) {
        case 'damage': {
          post({ queryId, damage: snapshot.damage(query.sequence) });
          return;
        }
        case 'originGraph': {
          const originGraph = snapshot.originGraph(query.sequence, query.filter, query.root);
          post({ queryId, originGraph });
          return;
        }
        case 'totals': {
          // 起始线只改变统计范围，可以在保留同一次模拟的情况下移动。
          const totals = snapshot.totals(query.startFrame);
          post({ queryId, totals });
          return;
        }
        case 'history': {
          const { rows } = sendReceiptChunks(snapshot.history, 0, chunk =>
            post({ queryId, rows: chunk.rows, done: false }),
          );
          post({ queryId, rows, done: true });
          return;
        }
      }
    } catch (error) {
      post({ queryId, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

interface PendingQuery {
  accept(answer: TimelineAnswer): boolean;
  reject(error: Error): void;
}

/** 查询独立于编辑请求的合并和取消。一旦发出，日志读取会在释放对应发布之前完成。 */
export class TimelineQueries {
  private nextId = 0;
  private readonly pending = new Map<number, PendingQuery>();
  private failure?: Error;

  constructor(private readonly post: (command: TimelineCommand) => void) {}

  receive(answer: TimelineAnswer) {
    const task = this.pending.get(answer.queryId);
    if (!task) return;
    try {
      if ('error' in answer) throw new Error(answer.error);
      if (!task.accept(answer)) return;
    } catch (error) {
      task.reject(error instanceof Error ? error : new Error(String(error)));
    }
    this.pending.delete(answer.queryId);
  }

  close(error: Error) {
    this.failure = error;
    for (const task of this.pending.values()) task.reject(error);
    this.pending.clear();
  }

  release(timelineId: number) {
    if (!this.failure) this.post({ timelineId, release: true });
  }

  open(timelineId: number, length: number): TimelineDetails {
    let released = false;
    let cached: WeakRef<CombatReceiptView> | undefined;
    let loading: Promise<CombatReceiptView> | undefined;
    const active = () => !released && !this.failure;
    const read = <T>(query: Query, consume: (answer: TimelineAnswer) => T | undefined) =>
      new Promise<T>((resolve, reject) => {
        if (!active())
          return reject(this.failure ?? new Error('Timeline result has been released'));
        const queryId = ++this.nextId;
        this.pending.set(queryId, {
          reject,
          accept(answer) {
            const result = consume(answer);
            if (result === undefined) return false;
            resolve(result);
            return true;
          },
        });
        try {
          this.post({ timelineId, queryId, query });
        } catch (error) {
          this.pending.delete(queryId);
          reject(error);
        }
      });
    return {
      async damage(sequence) {
        const entry = active() ? cached?.deref()?.get(sequence) : undefined;
        if (entry?.event === 'DamageApplied') return entry;
        return read({ kind: 'damage', sequence }, answer => {
          if (
            !('damage' in answer) ||
            answer.damage.sequence !== sequence ||
            answer.damage.event !== 'DamageApplied'
          )
            throw new Error('Invalid damage receipt');
          return freezeReceivedReceipt(answer.damage);
        });
      },
      originGraph(sequence, filter, root) {
        return read(
          { kind: 'originGraph', sequence, filter, root: root && { ...root } },
          answer => {
            if (!('originGraph' in answer)) throw new Error('Invalid origin graph');
            return answer.originGraph;
          },
        );
      },
      totals(startFrame) {
        return read({ kind: 'totals', startFrame }, answer => {
          if (!('totals' in answer)) throw new Error('Invalid damage totals');
          return answer.totals;
        });
      },
      history() {
        if (active()) {
          const view = cached?.deref();
          if (view) return Promise.resolve(view);
          if (loading) return loading;
        }
        let received: CombatReceiptView | undefined;
        loading = read({ kind: 'history' }, answer => {
          if (!('rows' in answer)) throw new Error('Invalid timeline history');
          received = restoreCombatReceiptView(
            answer.rows,
            'take',
            received && { source: received, length: received.length },
          );
          if (!answer.done) return;
          if (received.length !== length) throw new Error('Incomplete timeline history');
          if (typeof WeakRef === 'function') cached = new WeakRef(received);
          return received;
        }).finally(() => {
          loading = undefined;
        });
        return loading;
      },
      release: () => {
        if (!released) this.release(timelineId);
        released = true;
      },
    };
  }
}
