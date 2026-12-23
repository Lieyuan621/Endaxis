import type {
  GameDataBrowser,
  GameDataRepository,
} from '../../../src/core/game-data/gameDataRepository';
import type { ScenarioDocument } from '../../../src/core/project/schema';
import type { ScenarioSimulationPerformanceSample } from '../../../src/application/simulation/editorSimulation';
import { WorkerScenarioSimulationService } from '../../../src/application/simulation/workerScenarioSimulationService';
import {
  releaseTimeline,
  type TimelineSimulationRun,
} from '../../../src/application/simulation/timelinePreview';
import { verifyPublication, type Verify } from './editorPublication';

/** 使用编辑器的真实 Worker 和主线程回执拼接，计时范围从请求到结果可用。 */
export function createClient() {
  const worker = new Worker(
    new URL('../../../src/application/simulation/scenarioSimulation.worker.ts', import.meta.url),
    { type: 'module' },
  );
  let repository: GameDataRepository & GameDataBrowser;
  let refresh = true;
  let prefix = 0;
  let transmitted = 0;
  let current: TimelineSimulationRun | undefined;
  let sample: ScenarioSimulationPerformanceSample;
  worker.addEventListener('message', ({ data }) => {
    if (data.timelineChunk?.end) prefix = data.timelineChunk.end.prefix;
    if (data.preview) transmitted = data.preview.rowCount;
  });
  const service = new WorkerScenarioSimulationService(worker, s => s.capture(repository), {
    needsUpdate: () => refresh,
    publish: () => {
      refresh = false;
    },
    clear: () => {
      refresh = true;
    },
  });
  service.subscribePerformance(s => {
    sample = s;
  });
  return {
    load(source: GameDataRepository & GameDataBrowser) {
      releaseTimeline(current);
      current = undefined;
      repository = source;
      service.clearCache();
    },
    async run(scenario: ScenarioDocument, end: number, verify?: Verify) {
      const start = performance.now();
      const preview = await service.previewTimeline(scenario, end);
      const elapsed = performance.now() - start;
      releaseTimeline(current);
      current = preview;
      const result = verify
        ? await verifyPublication(repository, scenario, preview, verify)
        : preview;
      return {
        result,
        elapsed,
        transmitted,
        worker: sample.totalMs,
        from: sample.resumedFromFrame,
        prefix,
      };
    },
    close: () => service.dispose(),
  };
}
