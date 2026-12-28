import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import { freezeReceivedReceipt } from '../../core/combat/receipt/combatReceiptHistory';
import { sendReceiptChunks, type ReceiptChunk } from './scenarioSimulationWorkerProtocol';
import { projectTimelineReceipt, receiptLowerBound } from '../../core/projection/timelineReceipts';
import type {
  CombatResourceCurves,
  ResourceCurvePoint,
} from '../../core/projection/resourceCurves';
import type { ScenarioSimulationRun } from './editorSimulation';
import {
  TimelinePreview,
  type TimelineExtent,
  type TimelineDetails,
  type TimelineSimulationRun,
} from './timelinePreview';

interface PackedPoints {
  readonly prefix: number;
  readonly points: Float64Array<ArrayBuffer>;
}
type PackedCurve<T> = Omit<T, 'points'> & PackedPoints;
type PackedResources = {
  readonly sp: PackedCurve<CombatResourceCurves['sp']>;
  readonly ultimateEnergy: readonly PackedCurve<CombatResourceCurves['ultimateEnergy'][number]>[];
};
export interface TimelineChunk extends ReceiptChunk {
  readonly end?: TimelineExtent;
}
export interface TimelinePreviewPayload {
  readonly run: Omit<TimelineSimulationRun, 'receiptHistory' | 'resourceCurves'>;
  readonly resourceCurves: PackedResources;
  readonly rowCount: number;
}

// 保留浮点值、时间和同帧序号。初值序号用 -1 表示，自动回复用最后一列标识。
const POINT_SIZE = 5;

function packCurve<T extends { readonly points: readonly ResourceCurvePoint[] }>(
  curve: T,
  receiptPrefix: number,
  transfer: ArrayBuffer[],
): PackedCurve<T> {
  const { points, ...header } = curve;
  const prefix = receiptPrefix ? receiptLowerBound(points, receiptPrefix) : 0;
  const values = new Float64Array((points.length - prefix) * POINT_SIZE);
  for (let i = prefix, offset = 0; i < points.length; i++, offset += POINT_SIZE) {
    const point = points[i]!;
    values[offset] = point.frame;
    values[offset + 1] = point.time;
    values[offset + 2] = point.sequence ?? -1;
    values[offset + 3] = point.value;
    values[offset + 4] = point.source === 'autoRecovery' ? 1 : 0;
  }
  transfer.push(values.buffer);
  return { ...header, prefix, points: values };
}

function unpackPoints(
  { prefix, points }: PackedPoints,
  previous: readonly ResourceCurvePoint[] | undefined,
  timeline: TimelinePreview,
) {
  if (
    !Number.isSafeInteger(prefix) ||
    prefix < 0 ||
    prefix > (previous?.length ?? 0) ||
    points.length % POINT_SIZE !== 0 ||
    (prefix > 0 &&
      (!timeline.prefix || (previous![prefix - 1]!.sequence ?? -1) >= timeline.prefix)) ||
    (timeline.prefix > 0 &&
      previous?.[prefix] &&
      (previous[prefix]!.sequence ?? -1) < timeline.prefix)
  )
    throw new Error('Invalid timeline curve prefix');
  const result = prefix ? previous!.slice(0, prefix) : [];
  for (let i = 0; i < points.length; i += POINT_SIZE) {
    const sequence = points[i + 2]!;
    if (
      result.length === 0
        ? sequence !== -1
        : !Number.isSafeInteger(sequence) ||
          sequence < timeline.prefix ||
          sequence >= timeline.length ||
          sequence <= (result.at(-1)?.sequence ?? -1)
    )
      throw new Error('Invalid timeline curve sequence');
    result.push(
      Object.freeze({
        frame: points[i]!,
        time: points[i + 1]!,
        sequence: sequence === -1 ? null : sequence,
        value: points[i + 3]!,
        ...(points[i + 4] ? { source: 'autoRecovery' as const } : {}),
      }),
    );
  }
  if (!result.length) throw new Error('Missing initial resource point');
  return Object.freeze(result);
}

/** 只打包实际变化的预览后缀。共享会话的执行权和切面索引由调度层单独交接。 */
export function packTimelinePreview(
  result: ScenarioSimulationRun,
  prefix: number,
  send: (chunk: TimelineChunk) => void,
) {
  const { receiptHistory, resourceCurves, ...run } = result;
  const { offset, rows } = sendReceiptChunks(
    receiptHistory.summary,
    prefix,
    send,
    projectTimelineReceipt,
  );
  // 末批独立发送，主线程可以在曲线到达前拼接前缀并完成分组。
  send({ offset, rows, end: { length: receiptHistory.length, prefix, frame: run.frame } });
  const transfer: ArrayBuffer[] = [];
  const payload: TimelinePreviewPayload = {
    run,
    rowCount: offset + rows.length,
    resourceCurves: {
      sp: packCurve(resourceCurves.sp, prefix, transfer),
      ultimateEnergy: resourceCurves.ultimateEnergy.map(curve =>
        packCurve(curve, prefix, transfer),
      ),
    },
  };
  return { payload, transfer };
}

/** 分批接收、校验和冻结，直到收到最终结果才向界面发布。 */
export function appendTimelineChunk(
  received: CombatReceiptEntry[],
  { offset, rows }: TimelineChunk,
) {
  if (received.length !== offset) throw new Error('Invalid timeline chunk offset');
  let last = received.at(-1)?.sequence ?? -1;
  for (const row of rows) {
    if (!Number.isSafeInteger(row.sequence) || row.sequence <= last)
      throw new Error('Invalid timeline receipt sequence');
    received.push(freezeReceivedReceipt(row));
    last = row.sequence;
  }
}

export function prepareTimeline(
  rows: readonly CombatReceiptEntry[],
  end: TimelineExtent,
  details: TimelineDetails,
  previous?: TimelineSimulationRun,
) {
  const base = previous?.receiptHistory;
  return new TimelinePreview(
    { ...end, rows },
    details,
    base instanceof TimelinePreview ? base : undefined,
  );
}

export function unpackTimelinePreview(
  { run, rowCount, resourceCurves }: TimelinePreviewPayload,
  timeline: TimelinePreview | undefined,
  previous?: TimelineSimulationRun,
): TimelineSimulationRun {
  if (
    !timeline ||
    timeline.frame !== run.frame ||
    rowCount !== timeline.rows.length - receiptLowerBound(timeline.rows, timeline.prefix)
  )
    throw new Error('Incomplete timeline preview');
  const curves = previous?.resourceCurves;
  const { sp, ultimateEnergy } = resourceCurves;
  return Object.freeze({
    ...run,
    receiptHistory: timeline,
    resourceCurves: Object.freeze({
      sp: Object.freeze({
        resource: sp.resource,
        maxValue: sp.maxValue,
        points: unpackPoints(sp, curves?.sp.points, timeline),
      }),
      ultimateEnergy: Object.freeze(
        ultimateEnergy.map(curve =>
          Object.freeze({
            resource: curve.resource,
            operatorId: curve.operatorId,
            maxValue: curve.maxValue,
            points: unpackPoints(
              curve,
              curves?.ultimateEnergy.find(item => item.operatorId === curve.operatorId)?.points,
              timeline,
            ),
          }),
        ),
      ),
    }),
  });
}
