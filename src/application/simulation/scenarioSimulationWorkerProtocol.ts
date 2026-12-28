import type {
  EditorSimulation,
  ScenarioSimulationRun,
  ScenarioSimulationPerformanceSample,
} from './editorSimulation';
import type { TimelineChunk, TimelinePreviewPayload } from './timelinePreviewTransfer';
import type { PreviewProgram, PreviewChanges } from './battlePreview';
import type { SharedPreviewRequest } from './sharedTimeline';
import type { TimelineAnswer, TimelineCommand } from './timelineQueries';
import type { ScenarioBuildAttributes } from './scenarioBuildAttributes';
import type { ScenarioDocument } from '../../core/project/schema';
import type { BattleInputRecording } from '../../core/input-recording/battleInputRecording';
import type { RecordedPlayerActions } from './recordedPlayerActions';
import type { BattleInputReplayOptions } from './replayBattleInputRecording';

import type { RecursiveSkillChain } from './recursiveSkillChain';
import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';
import {
  type CombatReceiptPrefix,
  type CombatReceiptView,
  restoreCombatReceiptView,
} from '../../core/combat/receipt/combatReceiptHistory';
import type { ScenarioSimulationGameData } from './scenarioSimulationGameData';
import { RECEIPT_BATCH_SIZE, type SkillAnchorMove } from './scenarioSimulationInputs';

export type SimulationPlan = Awaited<ReturnType<EditorSimulation['planSkillChain']>>;
export type TransferableScenarioSimulationRun = Omit<ScenarioSimulationRun, 'receiptHistory'> & {
  readonly receiptChunk: readonly CombatReceiptEntry[];
};
type TransferableSimulationPlan =
  | Exclude<SimulationPlan, { readonly status: 'planned' }>
  | (Omit<Extract<SimulationPlan, { readonly status: 'planned' }>, 'run'> & {
      readonly run: TransferableScenarioSimulationRun;
    });
export type SimulationWorkerResult = TransferableScenarioSimulationRun | TransferableSimulationPlan;
export interface RecordingReplayRequest {
  readonly recording: BattleInputRecording;
  readonly offsetFrames: number;
  readonly options: BattleInputReplayOptions;
}
export interface SimulationWorkerRequest {
  readonly id: number;
  readonly revision: number;
  /** 首次请求、定义变更或场景引用集合变更时发送；其余请求复用 Worker 中的仓库。 */
  readonly gameData?: ScenarioSimulationGameData;
  /** 在模拟推进前单独返回开场属性。 */
  readonly previewBuild?: boolean;
  /** 编辑器只订阅绘制时间轴所需的事实，明细由对应的发布单独提供。 */
  readonly timeline?: true;
  readonly shared?: SharedPreviewRequest;
  readonly fromStart?: true;
  /** 仅在主线程仍持有该次预览的历史时提供。 */
  readonly receiptBaseId?: number;
  readonly scenario: ScenarioDocument;
  readonly endFrame: number;
  readonly replay?: RecordingReplayRequest;
  readonly plan?: {
    readonly castIds: readonly string[];
    readonly mode: 'continuation' | 'compact';
    readonly extension?: RecursiveSkillChain;
  };
}
/** 拖动时只更新上次已经发布的方案。换仓库、试排和回放始终发送完整请求。 */
export type SimulationWorkerInput =
  | SimulationWorkerRequest
  | (Pick<
      SimulationWorkerRequest,
      'id' | 'revision' | 'endFrame' | 'timeline' | 'fromStart' | 'shared'
    > & {
      readonly receiptBaseId: number;
      readonly moves: readonly SkillAnchorMove[];
    });

export type EditorWorkerInput =
  SimulationWorkerInput | TimelineCommand | { releaseSharedPreview: true };
export type EditorWorkerMessage =
  | SimulationWorkerMessage
  | TimelineAnswer
  | { readonly id: number; readonly timelineChunk: TimelineChunk }
  | {
      readonly id: number;
      readonly ok: true;
      readonly preview: TimelinePreviewPayload;
      readonly program?: PreviewProgram;
      readonly shared?: { changes?: PreviewChanges };
      readonly samples: readonly ScenarioSimulationPerformanceSample[];
    };

export function resolveSimulationRequest(
  input: SimulationWorkerInput,
  previous?: { readonly id: number; readonly scenario: ScenarioDocument },
): SimulationWorkerRequest {
  if (!('moves' in input)) return input;
  const { moves, ...request } = input;
  if (previous?.id !== request.receiptBaseId) throw new Error('Missing simulation edit base');
  const pending = new Map(moves.map(move => [move.castId, move.frame]));
  const tracks: ScenarioDocument['tracks'] = [...previous.scenario.tracks];
  for (const [slot, track] of tracks.entries()) {
    if (!track || !track.skillCasts.some(cast => pending.has(cast.id))) continue;
    tracks[slot] = {
      ...track,
      skillCasts: track.skillCasts.map(cast => {
        const frame = pending.get(cast.id);
        if (frame === undefined || cast.placement.startFrame === undefined) return cast;
        pending.delete(cast.id);
        return { ...cast, placement: { startFrame: frame } };
      }),
    };
  }
  if (pending.size) throw new Error('Unknown simulation edit anchor');
  return { ...request, scenario: { ...previous.scenario, tracks } };
}

export type SimulationWorkerMessage =
  | { readonly id: number; readonly buildAttributes: ScenarioBuildAttributes }
  | {
      readonly id: number;
      readonly receiptPrefix: number;
      readonly receiptChunk: readonly CombatReceiptEntry[];
    }
  | SimulationWorkerResponse;

export type SimulationWorkerResponse = {
  readonly id: number;
  readonly samples: readonly ScenarioSimulationPerformanceSample[];
} & (
  | { readonly ok: true; readonly result: SimulationWorkerResult; readonly receiptPrefix?: number }
  | { readonly ok: true; readonly recordedActions: RecordedPlayerActions }
  | { readonly ok: false; readonly message: string }
);

export interface ReceiptChunk {
  /** 按实际发送的行数计。预览会跳过不参与绘制的回执。 */
  readonly offset: number;
  readonly rows: readonly CombatReceiptEntry[];
}

/** 发送历史后缀，返回末批供调用方携带结束信息。空后缀也有末批。 */
export function sendReceiptChunks(
  history: Pick<CombatReceiptView, 'forEach'>,
  prefix: number,
  send: (chunk: ReceiptChunk) => void,
  project: (entry: CombatReceiptEntry) => CombatReceiptEntry | undefined = entry => entry,
): ReceiptChunk {
  let offset = 0;
  let rows: CombatReceiptEntry[] = [];
  history.forEach(entry => {
    const row = project(entry);
    if (!row) return;
    if (rows.length === RECEIPT_BATCH_SIZE) {
      send({ offset, rows });
      offset += rows.length;
      rows = [];
    }
    rows.push(row);
  }, prefix);
  return { offset, rows };
}

/** 每批声明相同的共享前缀长度。最后一批与结果同行，接收方据此校验序号并一次发布。 */
export function postSimulationResult(
  id: number,
  result: ScenarioSimulationRun | SimulationPlan,
  samples: readonly ScenarioSimulationPerformanceSample[],
  receiptPrefix: number,
  post: (message: SimulationWorkerMessage) => void,
) {
  function transfer(run: ScenarioSimulationRun): TransferableScenarioSimulationRun {
    const { receiptHistory, ...rest } = run;
    const { rows: receiptChunk } = sendReceiptChunks(receiptHistory, receiptPrefix, chunk =>
      post({ id, receiptPrefix, receiptChunk: chunk.rows }),
    );
    return { ...rest, receiptChunk };
  }
  const payload =
    'receiptHistory' in result
      ? transfer(result)
      : result.status === 'planned'
        ? { ...result, run: transfer(result.run) }
        : result;
  post({ id, ok: true, result: payload, receiptPrefix, samples });
}

function restoreRun(
  run: TransferableScenarioSimulationRun,
  prefix?: CombatReceiptPrefix,
): ScenarioSimulationRun {
  const { receiptChunk, ...rest } = run;
  const receiptHistory = restoreCombatReceiptView(receiptChunk, 'take', prefix);
  return Object.freeze({ ...rest, receiptHistory });
}

/** 主线程为收到的纯数据重建只属于当前进程的固定历史视图。 */
export function fromSimulationWorkerResult(
  result: SimulationWorkerResult,
  prefix?: CombatReceiptPrefix,
): ScenarioSimulationRun | SimulationPlan {
  if ('receiptChunk' in result) return restoreRun(result, prefix);
  if (result.status === 'planned') return { ...result, run: restoreRun(result.run, prefix) };
  return result;
}
