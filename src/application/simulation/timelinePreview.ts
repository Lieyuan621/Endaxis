import type { CombatObjectRef, CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import type { CombatReceiptView } from '../../core/combat/receipt/combatReceiptHistory';
import type {
  CombatOriginGraph,
  OriginRelationFilter,
} from '../../core/projection/combatOriginGraph';
import { CombatObjectOrigins } from '../../core/projection/combatObjectOrigins';
import { projectBuffPresentation } from '../../core/projection/buffTimelineViz';
import type { DamageTotals } from '../../core/projection/damageTotals';
import {
  groupTimelineReceipts,
  receiptPrefixRows,
  type TimelineReceiptGroups,
} from '../../core/projection/timelineReceipts';
import type { ScenarioSimulationRun } from './editorSimulation';

/** 完整历史和时间轴预览都能驱动编辑器。预览不提供可被误当作完整日志的数组。 */
export type TimelineSimulationRun = Omit<ScenarioSimulationRun, 'receiptHistory'> & {
  readonly receiptHistory: CombatReceiptView | TimelinePreview;
};

export interface TimelineDetails {
  damage(sequence: number): Promise<CombatReceiptEntry>;
  originGraph(
    sequence: number,
    filter: OriginRelationFilter,
    root?: CombatObjectRef,
  ): Promise<CombatOriginGraph>;
  history(): Promise<CombatReceiptView>;
  totals(startFrame: number): Promise<DamageTotals>;
  release(): void;
}

export interface TimelineExtent {
  readonly length: number;
  readonly prefix: number;
  readonly frame: number;
}

interface TimelineDelta extends TimelineExtent {
  readonly rows: readonly CombatReceiptEntry[];
}

/** 只在原始序号空间中寻址。length 包含未传输的回执，rows 只包含时间轴使用的事实。 */
export class TimelinePreview {
  readonly length: number;
  readonly rows: readonly CombatReceiptEntry[];
  readonly groups: TimelineReceiptGroups;
  readonly origins: CombatObjectOrigins;
  readonly buffs: ReturnType<typeof projectBuffPresentation>;
  readonly frame: number;
  readonly prefix: number;

  constructor(
    { length, prefix, rows, frame }: TimelineDelta,
    readonly details: TimelineDetails,
    previous?: TimelinePreview,
  ) {
    if (
      !Number.isSafeInteger(prefix) ||
      prefix < 0 ||
      prefix > (previous?.length ?? 0) ||
      !Number.isSafeInteger(length) ||
      length < prefix
    )
      throw new Error('Invalid timeline receipt prefix');
    if (rows.length && (rows[0]!.sequence < prefix || rows.at(-1)!.sequence >= length))
      throw new Error('Invalid timeline receipt range');
    this.length = length;
    this.frame = frame;
    this.prefix = prefix;
    this.rows = Object.freeze(
      prefix ? receiptPrefixRows(previous?.rows, prefix).concat(rows) : rows,
    );
    this.groups = groupTimelineReceipts(rows, previous?.groups, prefix);
    this.origins = new CombatObjectOrigins(this.rows);
    this.buffs = projectBuffPresentation(this.groups.effects, frame);
    Object.freeze(this);
  }

  get(sequence: number) {
    return this.origins.receipt(sequence);
  }
}

export function releaseTimeline(run: TimelineSimulationRun | undefined) {
  if (run?.receiptHistory instanceof TimelinePreview) run.receiptHistory.details.release();
}
