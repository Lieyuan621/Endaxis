import { createReceiptPrefixLookup } from '../../core/combat/receipt/combatReceiptHistory';
import { resolveScenarioBuildAttributes } from '../editor/scenarioBuildAttributes';
import { createScenarioSimulationService } from './createScenarioSimulationService';
import type {
  SimulationWorkerMessage,
  SimulationWorkerRequest,
  SimulationWorkerResponse,
} from './scenarioSimulationWorkerProtocol';
import { toSimulationWorkerResult } from './scenarioSimulationWorkerProtocol';
import type {
  ScenarioSimulationPerformanceSample,
  ScenarioSimulationService,
} from './scenarioSimulationService';
import { restoreScenarioSimulationGameData } from './scenarioSimulationGameData';
import { replayBattleInputRecording } from './replayBattleInputRecording';

let session:
  | {
      repository: ReturnType<typeof restoreScenarioSimulationGameData>;
      service: ScenarioSimulationService;
      sent?: { id: number; prefix: ReturnType<typeof createReceiptPrefixLookup> };
    }
  | undefined;
// 主线程保证单个在途请求；此处只执行正式模拟与投影，不维护另一套模型。
self.onmessage = async (event: MessageEvent<SimulationWorkerRequest>) => {
  const request = event.data;
  const samples: ScenarioSimulationPerformanceSample[] = [];
  let response: SimulationWorkerResponse;
  let unsubscribe: (() => void) | undefined;
  try {
    if (request.gameData !== undefined) {
      session?.service.clearCache();
      session = undefined;
      const repository = restoreScenarioSimulationGameData(request.gameData);
      session = { repository, service: createScenarioSimulationService(repository, true) };
    }
    if (!session) throw new Error('后台模拟缺少当前场景的游戏数据');
    const { repository, service: currentService } = session;
    if (request.previewBuild) {
      self.postMessage({
        id: request.id,
        buildAttributes: resolveScenarioBuildAttributes(
          request.scenario,
          repository,
          currentService,
        ),
      } satisfies SimulationWorkerMessage);
    }
    unsubscribe = currentService.subscribePerformance(sample => samples.push(sample));
    if (request.replay) {
      const { recording, offsetFrames, options } = request.replay;
      const { skills, controlSwitches, dodges, jumps } = replayBattleInputRecording(
        currentService,
        request.scenario,
        recording,
        offsetFrames,
        options,
      );
      response = {
        id: request.id,
        ok: true,
        recordedActions: { skills, controlSwitches, dodges, jumps },
        samples,
      };
    } else {
      const result = request.plan
        ? await currentService.planSkillChain(
            request.scenario,
            request.plan.castIds,
            request.endFrame,
            undefined,
            request.plan.mode,
            request.plan.extension,
          )
        : await currentService.simulate(request.scenario, request.endFrame);
      let receiptPrefix = 0;
      if ('receiptHistory' in result) {
        if (session.sent && request.receiptBaseId === session.sent.id) {
          receiptPrefix = session.sent.prefix(result.receiptHistory);
        }
        session.sent = { id: request.id, prefix: createReceiptPrefixLookup(result.receiptHistory) };
      }
      response = {
        id: request.id,
        ok: true,
        result: toSimulationWorkerResult(result, receiptPrefix),
        receiptPrefix,
        samples,
      };
    }
    self.postMessage(response);
  } catch (error) {
    // 结果无法结构化克隆时，也要结束主线程的在途请求。
    self.postMessage({
      id: request.id,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      samples,
    } satisfies SimulationWorkerResponse);
  } finally {
    unsubscribe?.();
  }
};
