import { createReceiptPrefixLookup } from '../../core/combat/receipt/combatReceiptHistory';
import type { ScenarioBuildAttributes } from './scenarioBuildAttributes';
import { createEditorSimulationService } from './editorSimulationService';
import type {
  EditorWorkerInput,
  EditorWorkerMessage,
  SimulationWorkerMessage,
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from './scenarioSimulationWorkerProtocol';
import { postSimulationResult, resolveSimulationRequest } from './scenarioSimulationWorkerProtocol';
import type { ScenarioSimulationPerformanceSample, EditorSimulation } from './editorSimulation';
import type { PreviewProgram } from './battlePreview';
import { createGameDataRepository } from '../../data/createGameDataRepository';
import { TimelineArchives } from './timelineQueries';
import { packTimelinePreview } from './timelinePreviewTransfer';
import { SharedWorkerTimeline } from './sharedTimeline';
import type { PreviewChanges } from './battlePreview';

const archives = new TimelineArchives();
let session:
  | {
      repository: ReturnType<typeof createGameDataRepository>;
      service?: EditorSimulation;
      shared?: SharedWorkerTimeline;
      sent?: Pick<SimulationWorkerRequest, 'id' | 'scenario'> & {
        prefix: ReturnType<typeof createReceiptPrefixLookup>;
      };
    }
  | undefined;
// 主线程保证单个在途请求；此处只执行正式模拟与投影，不维护另一套模型。
self.onmessage = async (event: MessageEvent<EditorWorkerInput>) => {
  const input = event.data;
  if ('releaseSharedPreview' in input) {
    if (session) session.shared = undefined;
    return;
  }
  if ('timelineId' in input) {
    archives.handle(input, message => self.postMessage(message));
    return;
  }
  const samples: ScenarioSimulationPerformanceSample[] = [];
  let unsubscribe: (() => void) | undefined;
  try {
    const request = resolveSimulationRequest(input, session?.sent);
    if (request.gameData !== undefined) {
      session?.service?.clearCache();
      session = { repository: createGameDataRepository(request.gameData) };
    }
    if (!session) throw new Error('后台模拟缺少当前场景的游戏数据');
    if (request.shared?.attach) {
      const port = request.shared.attach;
      session.shared = undefined;
      try {
        session.shared = new SharedWorkerTimeline(session.repository, port);
      } catch (error) {
        // 主页面和 Worker 的浏览器能力可能不同，首次附着失败可退回独立实例。
        console.warn('Cannot attach shared battle memory', error);
      }
    }
    const publishBuild = request.previewBuild
      ? (buildAttributes: ScenarioBuildAttributes) => {
          self.postMessage({ id: request.id, buildAttributes } satisfies SimulationWorkerMessage);
        }
      : undefined;
    let shared: { changes?: PreviewChanges } | undefined;
    let program: PreviewProgram | undefined;
    let result;
    if (request.shared && session.shared) {
      const preview = session.shared.run(
        request.shared,
        request.scenario,
        request.endFrame,
        { publishBuild },
        samples,
      );
      shared = { changes: preview.changes };
      result = preview.result;
    } else {
      const currentService = (session.service ??= await createEditorSimulationService(
        session.repository,
      ));
      unsubscribe = currentService.subscribePerformance(sample => samples.push(sample));
      if (request.replay) {
        const { recording, offsetFrames, options } = request.replay;
        const recordedActions = currentService.inferRecordedActions(
          request.scenario,
          recording,
          offsetFrames,
          options,
        );
        self.postMessage({
          id: request.id,
          ok: true,
          recordedActions,
          samples,
        } satisfies SimulationWorkerResponse);
        return;
      }
      result = request.plan
        ? await currentService.planSkillChain(
            request.scenario,
            request.plan.castIds,
            request.endFrame,
            undefined,
            request.plan.mode,
            request.plan.extension,
          )
        : await currentService.simulate(request.scenario, request.endFrame, undefined, {
            publishBuild,
            fromStart: request.fromStart,
            onCompiled: request.timeline
              ? value => {
                  program = value;
                }
              : undefined,
          });
    }
    let receiptPrefix = 0;
    if ('receiptHistory' in result) {
      if (session.sent && request.receiptBaseId === session.sent.id) {
        receiptPrefix = session.sent.prefix(result.receiptHistory);
      }
      session.sent = {
        id: request.id,
        scenario: request.scenario,
        prefix: createReceiptPrefixLookup(result.receiptHistory),
      };
      if (request.timeline) {
        const { payload, transfer } = packTimelinePreview(result, receiptPrefix, timelineChunk =>
          self.postMessage({ id: request.id, timelineChunk } satisfies EditorWorkerMessage),
        );
        // 独立实例交付编译结果，共享实例只同步变动的索引。
        self.postMessage(
          {
            id: request.id,
            ok: true,
            preview: payload,
            shared,
            program,
            samples,
          } satisfies EditorWorkerMessage,
          { transfer: program ? [...transfer, program.plan.data.buffer] : transfer },
        );
        archives.retain(request.id, request.scenario, result.receiptHistory);
        return;
      }
    }
    postSimulationResult(request.id, result, samples, receiptPrefix, message =>
      self.postMessage(message),
    );
  } catch (error) {
    if (session) session.shared = undefined;
    // 结果无法结构化克隆时，也要结束主线程的在途请求。
    self.postMessage({
      id: input.id,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      samples,
    } satisfies SimulationWorkerResponse);
  } finally {
    unsubscribe?.();
  }
};
