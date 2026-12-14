import { createTestTrack } from '../../core/project/fixtures/track';
import { expect, it, vi } from 'vitest';
import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills.ts';
import { skillFixture } from '../../test/skillFixture';
import type { SimulationWorkerRequest } from './scenarioSimulationWorkerProtocol';

import type { ActionGraphNode } from '../../../packages/game-data-contract/src/actionGraph';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';
import { createEmptyScenario } from '../../core/project/createProject';
import recordingFile from '../../core/input-recording/fixtures/battle-input-v1.json';
import { parseBattleInputRecording } from '../../core/input-recording/battleInputRecording';
import { createGameDataRepository } from '../../data/createGameDataRepository';
import { perlica } from '../../data/operators/perlica.generated';
import { placeSkillGroup } from '../../ui/timeline/interaction/placeSkillGroup';
import { createScenarioSimulationService } from './createScenarioSimulationService';
import type { ScenarioSimulationGameData } from './scenarioSimulationGameData';
import {
  captureScenarioSimulationGameData,
  restoreScenarioSimulationGameData,
} from './scenarioSimulationGameData';
import { toSimulationWorkerResult } from './scenarioSimulationWorkerProtocol';
import { WorkerScenarioSimulationService } from './workerScenarioSimulationService';

function harness(buildPreview?: ConstructorParameters<typeof WorkerScenarioSimulationService>[2]) {
  const worker = {
    postMessage: vi.fn(message => structuredClone(message)),
    terminate: vi.fn(),
    onmessage: null as any,
    onerror: null as any,
  };
  const gameData: ScenarioSimulationGameData = {
    revision: 'test',
    selectionKey: '',
    commonDefinitionSources: [],
    operators: [],
    weapons: [],
    gears: [],
    gearSets: [],
    enemies: [],
    mechanics: [],
    consumables: [],
    globalEffects: [],
  };
  const captureGameData = vi.fn(() => gameData);
  const service = new WorkerScenarioSimulationService(
    worker as unknown as Worker,
    captureGameData,
    buildPreview,
  );
  const reply = (id: number) =>
    worker.onmessage({ data: { id, ok: true, result: { frame: id }, samples: [] } });
  return { worker, service, reply, captureGameData };
}

it('录制推演只返回受理的操作，后续普通模拟沿用场景定义', async () => {
  const { worker, service, reply, captureGameData } = harness();
  const scenario = createEmptyScenario('replay', '回放');
  const recording = parseBattleInputRecording(recordingFile);
  const options = { fromFrame: 3, endFrame: 60 };
  const inferred = service.inferRecordedActions(
    { ...scenario, inputRecording: { startFrame: 1, recording } },
    recording,
    2,
    options,
  );
  expect(worker.postMessage.mock.lastCall![0].scenario).not.toHaveProperty('inputRecording');
  expect(worker.postMessage.mock.lastCall![0]).toMatchObject({
    scenario,
    endFrame: 60,
    replay: { recording, offsetFrames: 2, options },
  });
  const recordedActions = { skills: [], jumps: [], controlSwitches: [], dodges: [] };
  worker.onmessage({ data: { id: 1, ok: true, recordedActions, samples: [] } });
  await expect(inferred).resolves.toEqual(recordedActions);
  const simulation = service.simulate(scenario, 60);
  expect(worker.postMessage.mock.lastCall![0]).not.toHaveProperty('replay');
  expect(captureGameData).toHaveBeenCalledOnce();
  reply(2);
  await simulation;
  service.dispose();
});

it('普通预览和技能规划不传原始录制，规划结果保留录制', async () => {
  const { worker, service, reply } = harness();
  const scenario = createEmptyScenario('recording', '录制方案');
  const inputRecording = { startFrame: 3, recording: parseBattleInputRecording(recordingFile) };
  const source = { ...scenario, inputRecording };
  const run = service.simulate(source, 60);
  expect(worker.postMessage.mock.lastCall![0].scenario).not.toHaveProperty('inputRecording');
  reply(1);
  await run;
  const plan = service.planSkillChain(source, [], 60);
  expect(worker.postMessage.mock.lastCall![0].scenario).not.toHaveProperty('inputRecording');
  const result = { status: 'incomplete', scenario, unresolvedCastIds: [] };
  worker.onmessage({ data: { id: 2, ok: true, result, samples: [] } });
  expect((await plan).scenario?.inputRecording).toBe(inputRecording);
  service.dispose();
});

it('图场景通过 Worker 数据包往返后仍执行技能', async () => {
  const nodes: Record<string, ActionGraphNode> = {
    'step-0': { action: { kind: 'dealStagger', parameters: { value: 1 } }, next: null },
  };
  const graphSkill: SkillDefinition = skillFixture({
    key: 'worker-graph-skill',
    skillType: 'battleSkill',
    levelSource: 'battleSkill',
    timelineBlockFrames: 1,
    scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'step-0' } }],
    actionGraph: { main: { nodes }, macros: {} },
  });
  const definition: OperatorDefinition = {
    ...perlica,
    talents: [],
    potentials: [],
    comboSkillConditions: [],
    skills: [graphSkill, ...perlica.skills.filter(skill => skill.key !== graphSkill.key)],
    skillGroups: [
      {
        key: 'battleSkill',
        operationType: 'battleSkill' as const,
        skillIds: [graphSkill.key],
      },
    ],
  };
  const source = createEmptyScenario('worker-graph', 'Worker graph');
  source.tracks[0] = createTestTrack('track:graph', perlica.slug, {
    initialState: { ultimateEnergy: 0, maxUltimateEnergyOverride: 100 },
  });
  const scenario = placeSkillGroup({
    scenario: source,
    trackIndex: 0,
    operator: definition,
    skillGroupKey: 'battleSkill',
    startFrame: 1,
    ids: { allocate: () => 'cast:worker-graph' },
  }).scenario;
  const repository = createGameDataRepository({
    revision: 'worker-graph',
    operators: [definition],
    commonDefinitionSources: [],
  });
  const worker = {
    postMessage: vi.fn(async (request: SimulationWorkerRequest) => {
      try {
        const restored = restoreScenarioSimulationGameData(request.gameData!);
        const service = createScenarioSimulationService(restored);
        const result = await service.simulate(request.scenario, request.endFrame);
        worker.onmessage?.({
          data: { id: request.id, ok: true, result: toSimulationWorkerResult(result), samples: [] },
        } as MessageEvent);
      } catch (error) {
        worker.onerror?.({
          message: error instanceof Error ? error.message : String(error),
        } as ErrorEvent);
      }
    }),
    terminate: vi.fn(),
    onmessage: null as ((event: MessageEvent) => void) | null,
    onerror: null as ((event: ErrorEvent) => void) | null,
  };
  const bridge = new WorkerScenarioSimulationService(worker as unknown as Worker, current =>
    captureScenarioSimulationGameData(current, repository),
  );
  const result = await bridge.simulate(scenario, 4);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  expect(result.receiptEntries.some(entry => entry.event === 'SkillInputProcessed')).toBe(true);
  expect(result.enemyVitals.finalPoise).toBeLessThan(result.enemyVitals.initialPoise);
  bridge.dispose();
});
it('开场属性先返回时仍等待同一请求的战斗结果，切换定义后不接收旧属性', async () => {
  const preview = { needsUpdate: () => true, publish: vi.fn(), clear: vi.fn() };
  const { worker, service, reply } = harness(preview);
  const scenario = createEmptyScenario('build', '构筑');
  const buildAttributes = {
    enemies: new Map(),
    operators: new Map(),
    operatorModifiers: new Map(),
  };
  const first = service.simulate(scenario, 30);
  const second = service.simulate(scenario, 60);
  expect(worker.postMessage.mock.lastCall![0].previewBuild).toBe(true);
  worker.onmessage({ data: { id: 1, buildAttributes } });
  expect(preview.publish).toHaveBeenCalledWith(scenario, buildAttributes);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  reply(1);
  await first;
  service.clearCache();
  expect(preview.clear).toHaveBeenCalledOnce();
  worker.onmessage({ data: { id: 2, buildAttributes } });
  expect(preview.publish).toHaveBeenCalledOnce();
  reply(2);
  await expect(second).rejects.toMatchObject({ name: 'AbortError' });
  service.dispose();
});

it('首次请求携带当前场景数据，引用集合不变时由后台复用', async () => {
  const { worker, service, reply, captureGameData } = harness();
  const scenario = createEmptyScenario('definitions', 'definitions');
  const first = service.simulate(scenario, 1);
  expect(worker.postMessage.mock.lastCall![0]).toHaveProperty('gameData');
  reply(1);
  await first;
  const second = service.simulate(scenario, 2);
  expect(worker.postMessage.mock.lastCall![0]).not.toHaveProperty('gameData');
  reply(2);
  await second;
  expect(captureGameData).toHaveBeenCalledOnce();
  scenario.mechanics.selections.push({
    id: 'selection',
    mechanicId: 'mechanic',
    enabled: false,
    parameters: {},
  });
  const changed = service.simulate(scenario, 3);
  expect(worker.postMessage.mock.lastCall![0]).toHaveProperty('gameData');
  expect(captureGameData).toHaveBeenCalledTimes(2);
  reply(3);
  await changed;
  service.dispose();
});

it('去除请求代理时保留 Infinity 和共享图引用', async () => {
  const { worker, service, reply, captureGameData } = harness();
  const scenario = new Proxy(createEmptyScenario('proxy', 'proxy'), {});
  const graphNode = {
    action: { kind: 'dealStagger' as const, parameters: { value: Number.POSITIVE_INFINITY } },
    next: null,
  };
  const data = captureGameData.getMockImplementation()!;
  captureGameData.mockImplementation(() => {
    const packet = data();
    return {
      ...packet,
      commonDefinitionSources: [
        { id: 'graph', actionGraph: { nodes: { first: graphNode, second: graphNode } } },
      ],
    };
  });
  const pending = service.simulate(scenario, 1);
  const sent = worker.postMessage.mock.lastCall![0];
  const nodes = sent.gameData.commonDefinitionSources[0].actionGraph.nodes;
  expect(nodes.first.action.parameters.value).toBe(Number.POSITIVE_INFINITY);
  expect(nodes.first).toBe(nodes.second);
  expect(() => structuredClone(sent)).not.toThrow();
  reply(1);
  await pending;
  service.dispose();
});
it('在主线程从纯回执数据重建固定历史视图', async () => {
  const { worker, service } = harness();
  const scenario = createEmptyScenario('history', 'history');
  const pending = service.simulate(scenario, 1);
  const result = {
    frame: 1,
    receiptEntries: [
      { sequence: 0, frame: 1, time: 1 / 30, event: 'SkillStarted', data: { castId: 'cast' } },
      { sequence: 1, frame: 1, time: 1 / 30, event: 'old' },
    ],
  };
  worker.onmessage({
    data: { id: 1, ok: true, result, samples: [] },
  });
  const received = await pending;
  expect(received.receiptHistory.get(0)).toEqual(result.receiptEntries[0]);
  expect(received.receiptHistory.toArray()).toEqual(result.receiptEntries);
  expect(received.receiptHistory.toArray()).toBe(received.receiptEntries);
  expect(Object.isFrozen(received.receiptEntries)).toBe(true);

  const next = service.simulate(scenario, 2);
  expect(worker.postMessage.mock.lastCall![0].receiptBaseId).toBe(1);
  const tail = [{ sequence: 1, frame: 2, time: 2 / 30, event: 'new' }];
  worker.onmessage({
    data: {
      id: 2,
      ok: true,
      receiptPrefix: 1,
      result: { frame: 2, receiptEntries: tail },
      samples: [],
    },
  });
  const continued = await next;
  expect(continued.receiptEntries[0]).toBe(received.receiptEntries[0]);
  expect(continued.receiptHistory.get(1)?.event).toBe('new');
  expect(received.receiptHistory.get(1)?.event).toBe('old');
  expect(continued.receiptHistory.toArray()).toBe(continued.receiptEntries);
  service.dispose();
});
it('后台规划携带递归停止条件与预留身份，原场景不预先展开', async () => {
  const { worker, service, reply } = harness();
  const scenario = createEmptyScenario('recursive', 'recursive');
  const extension = {
    allowedSkillKeys: ['first', 'heavy'],
    terminalSkillKey: 'heavy',
    reservedCastIds: ['next'],
  };
  const planned = service.planSkillChain(
    scenario,
    ['seed'],
    100,
    undefined,
    'continuation',
    extension,
  );
  expect(worker.postMessage.mock.calls[0]![0].plan).toEqual({
    castIds: ['seed'],
    mode: 'continuation',
    extension,
  });
  expect(worker.postMessage.mock.calls[0]![0].scenario).toEqual(scenario);
  reply(1);
  await planned;
  service.dispose();
});
it('只发送一个在途与最新待算位置，完整结果返回后才继续', async () => {
  const { worker, service, reply } = harness();
  const scenario = createEmptyScenario('qa', 'qa');
  const first = service.simulate(scenario, 10);
  const replaced = service.simulate(scenario, 11).catch(error => error.name);
  const latest = service.simulate(scenario, 12);
  expect(await replaced).toBe('AbortError');
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  reply(1);
  expect((await first).frame).toBe(1);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect(worker.postMessage.mock.lastCall![0].endFrame).toBe(12);
  expect(worker.postMessage.mock.lastCall![0]).not.toHaveProperty('gameData');
  reply(3);
  await latest;
  service.dispose();
});
it('定义版本变更使旧结果作废，新请求重新传当前场景数据', async () => {
  const { worker, service, reply } = harness();
  const scenario = createEmptyScenario('qa', 'qa');
  const old = service.simulate(scenario, 10).catch(error => error.name);
  service.clearCache();
  const next = service.simulate(scenario, 12);
  reply(1);
  expect(await old).toBe('AbortError');
  expect(worker.postMessage.mock.lastCall![0]).toHaveProperty('gameData');
  reply(2);
  await next;
  service.dispose();
});
it('性能回调同步切换方案时丢弃旧结果', async () => {
  const { worker, service } = harness();
  const invalidate = vi.fn(() => service.clearCache());
  service.subscribePerformance(invalidate);
  const old = service.simulate(createEmptyScenario('a', 'a'), 10);
  worker.onmessage({ data: { id: 1, ok: true, result: { frame: 10 }, samples: [{}, {}] } });
  await expect(old).rejects.toMatchObject({ name: 'AbortError' });
  expect(invalidate).toHaveBeenCalledOnce();
  service.dispose();
});

it('线程故障拒绝在途及等待请求，不让页面永久运行中', async () => {
  const { worker, service } = harness();
  const scenario = createEmptyScenario('qa', 'qa');
  const first = service.simulate(scenario, 10).catch(error => error.message);
  const second = service.simulate(scenario, 11).catch(error => error.message);
  worker.onerror({ message: 'broken' });
  expect(await first).toBe('broken');
  expect(await second).toBe('broken');
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('非法消息不阻塞后续请求，下次重新传递游戏定义', async () => {
  const { worker, service, reply } = harness();
  const scenario = createEmptyScenario('recovery', '恢复');
  const first = service.simulate(scenario, 10);
  const next = service.simulate(scenario, 11);
  worker.onmessage({ data: null });
  await expect(first).rejects.toThrow('Invalid simulation worker response');
  expect(worker.postMessage.mock.lastCall![0]).toHaveProperty('gameData');
  reply(2);
  await next;
  service.dispose();
});

it('损坏的回执只拒绝本次模拟，下一次请求仍能完成', async () => {
  const { worker, service, reply } = harness();
  const scenario = createEmptyScenario('history', 'history');
  const first = service.simulate(scenario, 10);
  const second = service.simulate(scenario, 11);
  worker.onmessage({
    data: { id: 1, ok: true, result: { receiptEntries: [{ sequence: 5 }] }, samples: [] },
  });
  await expect(first).rejects.toThrow('expected sequence 0');
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  reply(2);
  await expect(second).resolves.toMatchObject({ frame: 2 });
  service.dispose();
});
