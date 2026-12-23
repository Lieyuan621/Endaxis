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

const archives = new TimelineArchives();
let session:
  | {
      service: EditorSimulation;
      sent?: Pick<SimulationWorkerRequest, 'id' | 'scenario'> & {
        prefix: ReturnType<typeof createReceiptPrefixLookup>;
      };
    }
  | undefined;
// 主线程保证单个在途请求；此处只执行正式模拟与投影，不维护另一套模型。
self.onmessage = async (event: MessageEvent<EditorWorkerInput>) => {
  const input = event.data;
  if ('timelineId' in input) {
    archives.handle(input, message => self.postMessage(message));
    return;
  }
  const samples: ScenarioSimulationPerformanceSample[] = [];
  let unsubscribe: (() => void) | undefined;
  try {
    const request = resolveSimulationRequest(input, session?.sent);
    if (request.gameData !== undefined) {
      session?.service.clearCache();
      session = undefined;
      const repository = createGameDataRepository(request.gameData);
      session = { service: await createEditorSimulationService(repository) };
    }
    if (!session) throw new Error('后台模拟缺少当前场景的游戏数据');
    const { service: currentService } = session;
    const publishBuild = request.previewBuild
      ? (buildAttributes: ScenarioBuildAttributes) => {
          self.postMessage({ id: request.id, buildAttributes } satisfies SimulationWorkerMessage);
        }
      : undefined;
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
    } else {
      let program: PreviewProgram | undefined;
      const result = request.plan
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
          // 内核已经将程序读入自己的内存。首次预览把输入缓冲交给主线程，后续平移不再传输。
          self.postMessage(
            {
              id: request.id,
              ok: true,
              preview: payload,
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
    }
  } catch (error) {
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
