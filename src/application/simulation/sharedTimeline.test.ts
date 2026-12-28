import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { compileSharedBattleModule } from '../../../packages/battle-kernel/bridge/sharedModule.mjs';
import { createEmptyScenario } from '../../core/project/createProject';
import { createTestTrack } from '../../core/project/fixtures/track';
import { commonBuffDefinitions } from '../../data/buffs/commonDefinitions';
import { createGameDataRepository } from '../../data/createGameDataRepository';
import { perlica } from '../../data/operators/perlica.generated';
import { createNodeSimulation } from './nodeSimulation';
import type { ScenarioSimulationPerformanceSample } from './editorSimulation';
import { SharedTimeline, SharedWorkerTimeline } from './sharedTimeline';
import { WorkerScenarioSimulationService } from './workerScenarioSimulationService';
import type { SimulationWorkerRequest } from './scenarioSimulationWorkerProtocol';
import { packTimelinePreview } from './timelinePreviewTransfer';
import { PREVIEW_IDLE_MS } from './scenarioSimulationInputs';
import { TimelinePreview } from './timelinePreview';

const repository = createGameDataRepository({
  revision: 'shared',
  operators: [perlica],
  commonDefinitionSources: [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
});
const kernel = compileSharedBattleModule(
  readFileSync(new URL('../../../packages/battle-kernel/compiled/battle.wasm', import.meta.url)),
);

it('在途预览只保留最后一次拖动，回包后直接在主线程续算，闲置回收不使详情失效', async () => {
  const main = new SharedTimeline(repository, await kernel);
  const port = {
    postMessage: vi.fn((request: SimulationWorkerRequest) => structuredClone(request)),
    terminate: vi.fn(),
    onmessage(_event: { data: unknown }) {},
    onerror: null,
    onmessageerror: null,
  };
  const service = new WorkerScenarioSimulationService(
    port,
    selection => selection.capture(repository),
    undefined,
    async () => main,
  );
  const samples: ScenarioSimulationPerformanceSample[] = [];
  service.subscribePerformance(sample => samples.push(sample));
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  let now = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 30));
  try {
    const inFlight = service.previewTimeline(scenarioAt(800), 1000);
    await Promise.resolve();
    const request = port.postMessage.mock.results[0]!.value as SimulationWorkerRequest;
    const worker = new SharedWorkerTimeline(repository, request.shared!.attach!);
    const middle = service.previewTimeline(scenarioAt(801), 1000, { interactive: true });
    const latest = service.previewTimeline(scenarioAt(802), 1000, { interactive: true });
    await expect(middle).rejects.toMatchObject({ name: 'AbortError' });
    expect(port.postMessage).toHaveBeenCalledTimes(1);
    const observed: ScenarioSimulationPerformanceSample[] = [];
    const { result, changes } = worker.run(request.shared!, request.scenario, 1000, {}, observed);
    const id = request.id;
    const { payload } = packTimelinePreview(result, 0, timelineChunk =>
      port.onmessage({ data: structuredClone({ id, timelineChunk }) }),
    );
    clock.mockImplementation(() => ++now);
    port.onmessage({
      data: structuredClone({
        id,
        ok: true,
        preview: payload,
        shared: { changes },
        samples: [{ ...observed[0]!, totalMs: 20 }],
      }),
    });
    await inFlight;
    const { receiptHistory } = await latest;
    expect(port.postMessage).toHaveBeenCalledTimes(1);
    expect(samples.map(sample => sample.resumedFromFrame)).toEqual([null, 500]);
    vi.advanceTimersByTime(PREVIEW_IDLE_MS);
    expect(service.sharesTimeline).toBe(false);
    expect(port.postMessage).toHaveBeenLastCalledWith({ releaseSharedPreview: true });
    if (!(receiptHistory instanceof TimelinePreview)) throw Error('missing timeline');
    expect((await receiptHistory.details.history()).toArray()).toStrictEqual(
      createNodeSimulation(repository).simulateNow(scenarioAt(802), 1000).receiptHistory.toArray(),
    );
  } finally {
    service.dispose();
    clock.mockRestore();
    vi.useRealTimers();
  }
});

function scenarioAt(frame: number) {
  const scenario = createEmptyScenario('shared', '佩丽卡');
  scenario.battle.durationFrames = 1000;
  const track = createTestTrack('track:0', perlica.slug);
  scenario.tracks[0] = track;
  track.skillCasts = [1, 150, frame].map((startFrame, index) => ({
    id: 'cast:' + index,
    placement: { startFrame },
    source: {
      kind: 'operatorSkill',
      skillGroupKey: 'battleSkill',
      skillKey: 'chr_0004_pelica_normal_skill',
    },
  }));
  return scenario;
}

it('后台慢轴的快续算可直接交给主线程，新增切面也能交还，旧的延迟详情仍可读', async () => {
  const main = new SharedTimeline(repository, await kernel);
  const first = structuredClone(main.send());
  const worker = new SharedWorkerTimeline(repository, first.attach!);
  const samples: ScenarioSimulationPerformanceSample[] = [];
  const full = (frame: number) =>
    createNodeSimulation(repository).simulateNow(scenarioAt(frame), 1000);
  let time = 0;
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => (time += 30));
  try {
    const cold = worker.run(first, scenarioAt(800), 1000, {}, samples);
    expect(cold.changes?.cuts.map(item => item.cut.frame)).toEqual([500]);
    expect(samples[0]!.totalMs).toBeGreaterThan(50);
    main.receive(structuredClone(cold.changes), samples[0]);
    expect(main.tryLocal(scenarioAt(801), 1000)).toBeUndefined();

    clock.mockImplementation(() => ++time);
    const warm = worker.run(structuredClone(main.send()), scenarioAt(801), 1000, {}, samples);
    expect(samples[1]!.resumedFromFrame).toBe(500);
    expect(warm.changes).toBeUndefined();
    main.receive(warm.changes, samples[1]);
    // 向前越过测量依据的切面，需要由后台重新测量。
    expect(main.tryLocal(scenarioAt(500), 1000)).toBeUndefined();

    clock.mockImplementation(() => (time += 30));
    const local = main.tryLocal(scenarioAt(802), 1000)!;
    expect(local.sample).toMatchObject({ resumedFromFrame: 500, compiledProgram: false });
    expect(main.tryLocal(scenarioAt(803), 1000)).toBeUndefined();
    const handoff = structuredClone(main.send());
    expect(handoff.attach).toBeUndefined();
    expect(handoff.changes?.program).toBeUndefined();
    // 双方最后一次共享的排程在第 800 帧释放，切面须为它留下完整一秒的移动余量。
    expect(handoff.changes?.cuts.map(item => item.cut.frame)).toEqual([500, 769]);
    expect(() => main.send()).toThrow('ownership');
    const next = worker.run(handoff, scenarioAt(803), 1000, {}, samples);
    expect(samples[2]!.resumedFromFrame).toBe(769);
    expect(next.result.receiptHistory.toArray()).toStrictEqual(full(803).receiptHistory.toArray());
    expect((await local.result.receiptHistory.details.history()).toArray()).toStrictEqual(
      full(802).receiptHistory.toArray(),
    );
    expect(cold.result.receiptHistory.toArray()).toStrictEqual(full(800).receiptHistory.toArray());
  } finally {
    clock.mockRestore();
  }
});

it('共享程序重新编排技能时同步追加的来源和回执，重编构筑后失效的切面不能再接管', async () => {
  const main = new SharedTimeline(repository, await kernel);
  const first = structuredClone(main.send());
  const worker = new SharedWorkerTimeline(repository, first.attach!);
  const samples: ScenarioSimulationPerformanceSample[] = [];
  const scenario = scenarioAt(800);
  const initial = worker.run(first, scenario, 1000, {}, samples);
  main.receive(structuredClone(initial.changes), { ...samples[0]!, totalMs: 50 });
  scenario.tracks[0]!.skillCasts.at(-1)!.id = 'cast:renamed';
  const edited = main.tryLocal(scenario, 1000)!;
  const delta = structuredClone(main.send());
  expect(delta.changes?.origins.length).toBeGreaterThan(0);
  scenario.tracks[0]!.skillCasts.at(-1)!.placement.startFrame = 820;
  const returned = worker.run(delta, scenario, 1000, {}, samples);
  const fresh = createNodeSimulation(repository).simulateNow(scenario, 1000);
  expect(returned.result.receiptHistory.toArray()).toStrictEqual(fresh.receiptHistory.toArray());
  expect(edited.result.receiptHistory.prepareDisplay().origins).toBeDefined();
  main.receive(structuredClone(returned.changes), { ...samples[1]!, totalMs: 1 });
  scenario.battle.durationFrames = 960;
  expect(main.tryLocal(scenario, 960)).toBeUndefined();
  const changed = worker.run(structuredClone(main.send()), scenario, 960, {}, samples);
  expect(changed.changes?.program).toBeDefined();
  main.receive(structuredClone(changed.changes), { ...samples[2]!, totalMs: 1 });
  expect(main.tryLocal(scenario, 960)!.sample.compiledProgram).toBe(false);
});
