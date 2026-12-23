import { createNodeSimulation } from './nodeSimulation';
import { createTestTrack } from '../../core/project/fixtures/track';
import { expect, it, vi } from 'vitest';
import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills.ts';
import { skillFixture } from '../../test/skillFixture';
import type {
  SimulationWorkerMessage,
  SimulationWorkerRequest,
} from './scenarioSimulationWorkerProtocol';
import { CombatReceiptCollector } from '../../core/combat/receipt/combatReceipt';

import type { ActionGraphNode } from '../../../packages/game-data-contract/src/actionGraph';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';
import { createEmptyScenario } from '../../core/project/createProject';
import recordingFile from '../../core/input-recording/fixtures/battle-input-v1.json';
import { parseBattleInputRecording } from '../../core/input-recording/battleInputRecording';
import { createGameDataRepository } from '../../data/createGameDataRepository';
import { commonBuffDefinitions } from '../../data/buffs/commonDefinitions';
import { perlica } from '../../data/operators/perlica.generated';
import { placeSkillGroup } from '../editor/skillGroupPlacement';

import type { ScenarioSimulationGameData } from './scenarioSimulationGameData';
import { postSimulationResult, resolveSimulationRequest } from './scenarioSimulationWorkerProtocol';
import { TimelinePreview, releaseTimeline } from './timelinePreview';
import { WorkerScenarioSimulationService } from './workerScenarioSimulationService';

function workerCallbacks() {
  return {
    onmessage(_event: { data: unknown }) {},
    onerror(_event: { message: string }) {},
    onmessageerror: null,
  };
}

function harness(buildPreview?: ConstructorParameters<typeof WorkerScenarioSimulationService>[2]) {
  const worker = {
    postMessage: vi.fn(message => structuredClone(message)),
    terminate: vi.fn(),
    ...workerCallbacks(),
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
  const service = new WorkerScenarioSimulationService(worker, captureGameData, buildPreview);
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
    commonDefinitionSources: [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
  });
  const worker = {
    postMessage: vi.fn(async (request: SimulationWorkerRequest) => {
      try {
        const restored = createGameDataRepository(request.gameData!);
        const service = createNodeSimulation(restored);
        const result = await service.simulate(request.scenario, request.endFrame);
        postSimulationResult(request.id, result, [], 0, message =>
          worker.onmessage({ data: structuredClone(message) }),
        );
      } catch (error) {
        worker.onerror({
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),
    terminate: vi.fn(),
    ...workerCallbacks(),
  };
  const bridge = new WorkerScenarioSimulationService(worker, selection =>
    selection.capture(repository),
  );
  const result = await bridge.simulate(scenario, 4);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  expect(result.receiptHistory.toArray().some(entry => entry.event === 'SkillInputProcessed')).toBe(
    true,
  );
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

  preview.publish.mockImplementationOnce(() => {
    throw new Error('publish failed');
  });
  const failed = service.simulate(scenario, 30);
  const retry = service.simulate(scenario, 60);
  worker.onmessage({ data: { id: 3, buildAttributes } });
  await expect(failed).rejects.toThrow('publish failed');
  reply(3);
  reply(4);
  await expect(retry).resolves.toMatchObject({ frame: 4 });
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
it('查询上次发布不结清正在排队的编辑请求，丢弃的预览也要释放', async () => {
  const { worker, service, reply } = harness();
  const source = createEmptyScenario('timeline', 'timeline');
  const respond = (id: number, prefix = 0) => {
    worker.onmessage({
      data: {
        id,
        timelineChunk: {
          offset: 0,
          end: { length: 1, prefix, frame: id },
          rows: prefix ? [] : [{ sequence: 0, frame: 0, time: 0, event: 'SkillStarted' }],
        },
      },
    });
    worker.onmessage({
      data: {
        id,
        ok: true,
        samples: [],
        preview: {
          run: { frame: id },
          rowCount: 1 - prefix,
          resourceCurves: {
            sp: {
              resource: 'sp',
              maxValue: 300,
              prefix,
              points: new Float64Array(prefix ? [] : [0, 0, -1, 200, 0]),
            },
            ultimateEnergy: [],
          },
        },
      },
    });
  };
  try {
    const initial = service.previewTimeline(source, 1);
    expect(worker.postMessage.mock.lastCall![0]).toMatchObject({ id: 1, timeline: true });
    respond(1);
    const first = await initial;
    const history = first.receiptHistory;
    if (!(history instanceof TimelinePreview)) throw Error('missing timeline');
    const next = service.previewTimeline(source, 2);
    expect(worker.postMessage.mock.lastCall![0]).toMatchObject({
      id: 2,
      receiptBaseId: 1,
      timeline: true,
    });
    const queued = service.previewTimeline(source, 3);
    const details = history.details.history();
    expect(worker.postMessage.mock.lastCall![0]).toMatchObject({ timelineId: 1, queryId: 1 });
    worker.onmessage({ data: { queryId: 1, rows: history.rows, done: true } });
    expect((await details).toArray()).toEqual(history.rows);
    expect(worker.postMessage).toHaveBeenCalledTimes(3);
    respond(2, 1);
    const second = await next;
    expect(second.receiptHistory.get(0)).toBe(history.get(0));
    service.clearCache();
    respond(3);
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker.postMessage.mock.lastCall![0]).toEqual({ timelineId: 3, release: true });
    releaseTimeline(first);
    releaseTimeline(second);
    const full = service.simulate(source, 1);
    expect(worker.postMessage.mock.lastCall![0]).not.toHaveProperty('receiptBaseId');
    reply(4);
    await full;
  } finally {
    service.dispose();
  }
});

it('在主线程从纯回执数据重建固定历史视图', async () => {
  const { worker, service } = harness();
  const scenario = createEmptyScenario('history', 'history');
  const pending = service.simulate(scenario, 1);
  const result = {
    frame: 1,
    receiptChunk: [
      { sequence: 0, frame: 1, time: 1 / 30, event: 'SkillStarted', data: { castId: 'cast' } },
      { sequence: 1, frame: 1, time: 1 / 30, event: 'old' },
    ],
  };
  worker.onmessage({
    data: { id: 1, ok: true, result, samples: [] },
  });
  const received = await pending;
  expect(received.receiptHistory.get(0)).toEqual(result.receiptChunk[0]);
  expect(received.receiptHistory.toArray()).toEqual(result.receiptChunk);
  expect(Object.isFrozen(received.receiptHistory.toArray())).toBe(true);

  const next = service.simulate(scenario, 2);
  expect(worker.postMessage.mock.lastCall![0].receiptBaseId).toBe(1);
  const tail = [{ sequence: 1, frame: 2, time: 2 / 30, event: 'new' }];
  worker.onmessage({
    data: {
      id: 2,
      ok: true,
      receiptPrefix: 1,
      result: { frame: 2, receiptChunk: tail },
      samples: [],
    },
  });
  const continued = await next;
  expect(continued.receiptHistory.get(0)).toBe(received.receiptHistory.get(0));
  expect(continued.receiptHistory.get(1)?.event).toBe('new');
  expect(received.receiptHistory.get(1)?.event).toBe('old');
  service.dispose();
});
it('拖动只传锚点，改动释放参数、结构或标记时重新传递方案', async () => {
  const { worker, service } = harness();
  const source = createEmptyScenario('moves', 'moves');
  const track = createTestTrack('track', perlica.slug);
  source.tracks[0] = track;
  track.skillCasts = [20, 80].map((frame, index) => ({
    id: 'cast-' + index,
    placement: { startFrame: frame },
    source: { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: 'skill' },
  }));
  const respond = (id: number) =>
    worker.onmessage({
      data: { id, ok: true, samples: [], result: { frame: 120, receiptChunk: [] } },
    });
  const first = service.simulate(source, 120);
  respond(1);
  await first;
  const moved = { ...source, tracks: [...source.tracks] as typeof source.tracks };
  moved.tracks[0] = {
    ...track,
    skillCasts: track.skillCasts.map((c, i) => ({
      ...c,
      placement: { startFrame: i * 60 },
    })),
  };
  const pending = service.simulate(moved, 120);
  const patch = worker.postMessage.mock.lastCall![0];
  expect(patch).not.toHaveProperty('scenario');
  expect(patch.moves).toEqual([
    { castId: 'cast-0', frame: 0 },
    { castId: 'cast-1', frame: 60 },
  ]);
  const previous = { id: 1, scenario: source };
  expect(resolveSimulationRequest(patch, previous).scenario).toEqual(moved);
  expect(track.skillCasts[0]!.placement.startFrame).toBe(20);
  expect(() => resolveSimulationRequest(patch, { ...previous, id: 2 })).toThrow('edit base');
  expect(() =>
    resolveSimulationRequest({ ...patch, moves: [{ castId: 'removed', frame: 1 }] }, previous),
  ).toThrow('anchor');
  respond(2);
  await pending;
  const modified = moved.tracks[0].skillCasts;
  const withSeed = { ...modified[0]!, simulationInputs: { randomSeed: 7 } };
  for (const [index, casts] of [
    [withSeed, modified[1]!],
    [withSeed, { ...modified[1]!, placement: { afterCastId: withSeed.id } }],
    [withSeed],
  ].entries()) {
    const next = { ...source, tracks: [...source.tracks] as typeof source.tracks };
    next.tracks[0] = { ...track, skillCasts: casts };
    const run = service.simulate(next, 120);
    expect(worker.postMessage.mock.lastCall![0].scenario).toEqual(next);
    respond(index + 3);
    await run;
  }
  const marked = {
    ...source,
    markers: [
      {
        kind: 'operatorHit' as const,
        id: 'hit',
        frame: 10,
        owner: { scope: 'operator' as const, trackId: track.id },
      },
    ],
  };
  const run = service.simulate(marked, 120);
  expect(worker.postMessage.mock.lastCall![0].scenario).toEqual(marked);
  respond(6);
  await run;
  service.dispose();
});

it('中断的在途拖动不会被用作下一次移动的基准', async () => {
  const { worker, service } = harness();
  const source = createEmptyScenario('abort-shift', 'abort-shift');
  source.tracks[0] = createTestTrack('track', perlica.slug);
  const scenario = placeSkillGroup({
    scenario: source,
    trackIndex: 0,
    operator: perlica,
    skillGroupKey: 'battleSkill',
    startFrame: 10,
    ids: { allocate: () => 'cast' },
  }).scenario;
  const move = (frame: number) => {
    const track = scenario.tracks[0]!;
    const tracks: typeof scenario.tracks = [...scenario.tracks];
    tracks[0] = {
      ...track,
      skillCasts: [{ ...track.skillCasts[0]!, placement: { startFrame: frame } }],
    };
    return { ...scenario, tracks };
  };
  const reply = (id: number) =>
    worker.onmessage({
      data: { id, ok: true, samples: [], result: { frame: 100, receiptChunk: [] } },
    });
  const first = service.simulate(scenario, 100);
  reply(1);
  await first;
  const controller = new AbortController();
  const obsolete = service.simulate(move(20), 100, controller.signal).catch(error => error.name);
  expect(worker.postMessage.mock.lastCall![0].moves).toBeDefined();
  controller.abort();
  const latest = service.simulate(move(30), 100);
  reply(2);
  expect(await obsolete).toBe('AbortError');
  expect(worker.postMessage.mock.lastCall![0].scenario).toEqual(move(30));
  reply(3);
  await latest;
  service.dispose();
});

it('长回执分批接续已发布的前缀，最后一批到达前不发布也不启动下一次预览', async () => {
  const { worker, service } = harness();
  const scenario = createEmptyScenario('chunks', '分批传输');
  const initial = service.simulate(scenario, 1);
  worker.onmessage({
    data: {
      id: 1,
      ok: true,
      samples: [],
      result: {
        frame: 1,
        receiptChunk: [
          { sequence: 0, frame: 0, time: 0, event: 'shared' },
          { sequence: 1, frame: 1, time: 1 / 30, event: 'discarded' },
        ],
      },
    },
  });
  const previous = await initial;
  const history = new CombatReceiptCollector();
  history.record({ frame: 0, time: 0, event: 'shared' });
  for (let index = 0; index < 3100; index++) {
    history.record({ frame: 1, time: 1 / 30, event: 'new', data: { index } });
  }
  const run = {
    ...previous,
    receiptHistory: history.history.snapshot(),
  };
  const completed = vi.fn();
  const pending = service.simulate(scenario, 1).then(result => {
    completed();
    return result;
  });
  const plan = service.planSkillChain(scenario, [], 1);
  const messages: SimulationWorkerMessage[] = [];
  postSimulationResult(2, run, [], 1, message => messages.push(structuredClone(message)));
  const last = messages.pop()!;
  expect(messages.length).toBeGreaterThan(1);
  for (const data of messages) {
    expect(data).toHaveProperty('receiptChunk');
    worker.onmessage({ data });
  }
  await Promise.resolve();
  expect(completed).not.toHaveBeenCalled();
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  worker.onmessage({ data: last });
  const published = await pending;
  expect(published.receiptHistory.toArray()).toEqual(history.entries);
  expect(published.receiptHistory.get(0)).toBe(previous.receiptHistory.get(0));
  expect(Object.isFrozen(published.receiptHistory.get(2000)!.data)).toBe(true);
  expect(previous.receiptHistory.get(1)!.event).toBe('discarded');
  postSimulationResult(3, { status: 'planned', scenario, run }, [], 0, message =>
    worker.onmessage({ data: structuredClone(message) }),
  );
  const result = await plan;
  expect(result.status === 'planned' && result.run.receiptHistory.toArray()).toEqual(
    history.entries,
  );
  service.dispose();
});

it('接收期间取消或丢批不会发布半份历史，也不会污染下一个请求', async () => {
  const { worker, service } = harness();
  const scenario = createEmptyScenario('interrupt', '中断');
  const controller = new AbortController();
  const cancelled = service.simulate(scenario, 1, controller.signal);
  const missing = service.simulate(scenario, 2);
  const chunk = { receiptPrefix: 0, receiptChunk: [{ sequence: 0, event: 'partial' }] };
  worker.onmessage({ data: { id: 1, ...chunk } });
  controller.abort();
  await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' });
  worker.onmessage({ data: { id: 1, ok: true, samples: [], result: { receiptChunk: [] } } });
  const next = service.simulate(scenario, 3);
  worker.onmessage({ data: { id: 2, ...chunk } });
  worker.onmessage({ data: { id: 2, receiptPrefix: 0, receiptChunk: [{ sequence: 2 }] } });
  await expect(missing).rejects.toThrow('expected sequence 1');
  expect(worker.postMessage.mock.lastCall![0].receiptBaseId).toBeUndefined();
  for (const id of [2, 3])
    worker.onmessage({
      data: { id, ok: true, samples: [], result: { frame: id, receiptChunk: [] } },
    });
  await expect(next).resolves.toMatchObject({ frame: 3, receiptHistory: { length: 0 } });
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
    data: { id: 1, ok: true, result: { receiptChunk: [{ sequence: 5 }] }, samples: [] },
  });
  await expect(first).rejects.toThrow('expected sequence 0');
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  reply(2);
  await expect(second).resolves.toMatchObject({ frame: 2 });
  service.dispose();
});
