import { createNodeSimulation } from './nodeSimulation';
import { expect, it, vi } from 'vitest';
import { createEmptyScenario } from '../../core/project/createProject';
import type { ScenarioDocument } from '../../core/project/schema';
import { createGameDataRepository } from '../../data/createGameDataRepository';

import { InteractiveTimelinePreview } from './interactiveTimelinePreview';
import type { ScenarioSimulationPerformanceSample } from './editorSimulation';
import type { PreviewProgram } from './battlePreview';

function harness() {
  const scenario = createEmptyScenario('drag', '拖动');
  scenario.battle.durationFrames = 30;
  const repository = createGameDataRepository({ revision: 'test' });
  let duration = 1;
  let drag: object | null = null;
  const local = createNodeSimulation(repository);
  const subscribe = local.subscribePerformance.bind(local);
  vi.spyOn(local, 'subscribePerformance').mockImplementation(listener =>
    subscribe(sample =>
      listener({ ...sample, totalMs: duration, simulationMs: duration, projectionMs: 0 }),
    ),
  );
  const background = createNodeSimulation(repository);
  const workerRun = vi.fn((s: ScenarioDocument, end: number, options?: { fromStart?: boolean }) =>
    background.simulate(s, end, undefined, options),
  );
  const localRun = vi.spyOn(local, 'simulate');
  const prepare = vi.fn(async () => local);
  let report!: (
    sample: ScenarioSimulationPerformanceSample,
    source?: ScenarioDocument,
    program?: PreviewProgram,
  ) => void;
  const service = new InteractiveTimelinePreview(
    {
      previewTimeline: workerRun,
      subscribePerformance(listener) {
        report = listener;
        return vi.fn();
      },
    },
    prepare,
  );
  async function measure(
    ms: number,
    start: 'compile' | 'restart' | number = 'compile',
    preview = true,
    compilationMs = 0,
  ) {
    let program: PreviewProgram | undefined;
    if (compilationMs) {
      await background.simulate(scenario, 30, undefined, {
        onCompiled: value => {
          program = structuredClone(value, { transfer: [value.plan.data.buffer] });
        },
      });
    }
    report(
      {
        endFrame: 30,
        outcome: 'completed',
        totalMs: ms,
        simulationMs: ms,
        projectionMs: 0,
        receiptCount: 0,
        resumedFromFrame: typeof start === 'number' ? start : null,
        compiledProgram: start === 'compile',
        compilationMs,
      },
      preview ? scenario : undefined,
      program,
    );
    await Promise.resolve();
  }
  return {
    scenario,
    service,
    local,
    localRun,
    workerRun,
    prepare,
    measure,
    begin() {
      drag = {};
    },
    setDuration(ms: number) {
      duration = ms;
    },
    run: (source = scenario) =>
      drag ? service.simulateDrag(source, 30, drag) : service.simulate(source, 30),
  };
}

it('8 ms 以内只对拖动启用主线程，耗时和完整回执都在本次更新中可用', async () => {
  const h = harness();
  const samples: number[] = [];
  h.service.subscribePerformance(sample => samples.push(sample.totalMs));
  await h.measure(8);
  const ordinary = await h.run();
  expect(h.workerRun).toHaveBeenCalledOnce();
  h.begin();
  h.setDuration(8);
  const result = h.run();
  expect(samples).toEqual([8, 8]);
  expect((await result).receiptHistory.length).toBe(ordinary.receiptHistory.length);
  await h.run();
  expect(h.localRun).toHaveBeenCalledTimes(2);
  h.service.dispose();
});

it('主线程超时后从下个落点转到后台，本次拖动不再切回', async () => {
  const h = harness();
  await h.measure(5);
  h.begin();
  h.setDuration(8.1);
  await h.run();
  await h.run();
  await h.measure(2, 'restart');
  await h.run();
  expect(h.localRun).toHaveBeenCalledOnce();
  expect(h.workerRun).toHaveBeenCalledTimes(2);
  h.begin();
  await h.run();
  expect(h.localRun).toHaveBeenCalledTimes(2);
  h.service.dispose();
});

it('后台已交付编译结果时，只扣除主线程实际省去的编译时间', async () => {
  const h = harness();
  const samples: ScenarioSimulationPerformanceSample[] = [];
  h.service.subscribePerformance(sample => samples.push(sample));
  await h.measure(63, 'compile', true, 55);
  expect(samples[0]?.totalMs).toBe(63);
  h.begin();
  await h.run();
  expect(h.localRun).toHaveBeenCalledOnce();
  expect(samples[1]?.compiledProgram).toBe(false);
  // 闲置回收主线程的会话后，下一次拖动也无需在主线程编译。
  h.local.clearCache();
  h.begin();
  await h.run();
  expect(samples[2]?.compiledProgram).toBe(false);
  h.service.dispose();
});

it('冷启动超时后用真实落点重测，快速整轴重跑允许下次拖动恢复同步', async () => {
  const h = harness();
  await h.measure(63, 'compile', true, 54);
  expect(h.prepare).not.toHaveBeenCalled();
  h.begin();
  await h.run();
  expect(h.workerRun.mock.lastCall?.[2]?.fromStart).toBe(true);
  await h.measure(54, 'restart');
  await h.run();
  expect(h.workerRun.mock.lastCall?.[2]?.fromStart).toBe(false);
  await h.measure(4, 25);
  expect(h.prepare).not.toHaveBeenCalled();
  h.begin();
  await h.run();
  expect(h.workerRun.mock.lastCall?.[2]?.fromStart).toBe(true);
  await h.measure(8, 'restart');
  await h.run();
  expect(h.workerRun).toHaveBeenCalledTimes(4);
  h.begin();
  await h.run();
  expect(h.localRun).toHaveBeenCalledOnce();
  h.service.dispose();
});

it('快速续算、试排和其他构筑不能单独证明主线程能按时完成', async () => {
  const h = harness();
  h.begin();
  await h.run();
  await h.measure(8.1);
  await h.measure(1, 25);
  await h.measure(1, 'compile', false);
  h.begin();
  await h.run();
  expect(h.prepare).not.toHaveBeenCalled();
  await h.measure(5);
  h.begin();
  await h.run({ ...h.scenario, id: 'other' });
  h.begin();
  await h.run({ ...h.scenario, battle: { ...h.scenario.battle, durationFrames: 31 } });
  expect(h.workerRun).toHaveBeenCalledTimes(4);
  h.service.dispose();
});

it('定义重置时丢弃迟到的主线程服务，准备期间的手势始终使用后台', async () => {
  const h = harness();
  let ready!: (value: typeof h.local) => void;
  h.prepare.mockReturnValueOnce(
    new Promise(resolve => {
      ready = resolve;
    }),
  );
  await h.measure(1);
  h.begin();
  await h.run();
  h.service.clearCache();
  ready(h.local);
  await Promise.resolve();
  await h.measure(1);
  expect(h.prepare).toHaveBeenCalledTimes(2);
  await h.run();
  expect(h.workerRun).toHaveBeenCalledTimes(2);
  h.begin();
  await h.run();
  expect(h.localRun).toHaveBeenCalledOnce();
  h.service.dispose();
});
