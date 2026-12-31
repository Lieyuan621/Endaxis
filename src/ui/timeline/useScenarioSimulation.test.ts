import { createNodeSimulation } from '../../application/simulation/nodeSimulation';
import {
  TimelinePreview,
  type TimelineSimulationRun,
} from '../../application/simulation/timelinePreview';
import { trackSkillCastChains } from '../../core/project/skillCastPlacement';
import { createTestTrack } from '../../core/project/fixtures/track';
import { effectScope, nextTick, shallowRef, watch } from 'vue';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import type { ScenarioDocument } from '../../core/project/schema';
import { createScenarioEditorSession } from '../../test/scenarioEditorSession';
import { createEmptyScenario } from '../../core/project/createProject';
import { arclight, perlica } from '../../data/operators';
import { gameDataRepository } from '../../data/gameDataRepository';

import { placeSkillGroup } from '../../application/editor/skillGroupPlacement';
import {
  filterHideUiPlacementReceipts,
  projectHideUiPlacementIntervals,
  snapSkillPlacementDelta,
} from './interaction/hideUiPlacement';
import { matchPublishedSkillCasts } from './interaction/skillCastGroupInteraction';
import { projectSkillCastTiming } from '../../core/projection/timelineDisplayTime';
import {
  EditorSimulation,
  type ScenarioSimulationRun,
} from '../../application/simulation/editorSimulation';
import {
  PREVIEW_HISTORY_LIMIT,
  PREVIEW_IDLE_MS,
  RECEIPT_BATCH_SIZE,
} from '../../application/simulation/scenarioSimulationInputs';
import {
  useScenarioSimulation,
  type UseScenarioSimulationResult,
  type UseScenarioSimulationOptions,
} from './useScenarioSimulation';
import {
  CombatReceiptCollector,
  type CombatReceiptEntry,
} from '../../core/combat/receipt/combatReceipt';

function historyOf(entries: readonly CombatReceiptEntry[]) {
  const receipt = new CombatReceiptCollector();
  for (const { sequence: _sequence, ...entry } of entries) receipt.record(entry);
  return receipt.history.snapshot();
}

const service = createNodeSimulation(gameDataRepository);

async function waitFor(predicate: () => boolean, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise(resolve => setTimeout(resolve, 1));
  }
}

function createHarness(
  initial: ScenarioDocument,
  simulationService: UseScenarioSimulationOptions['service'] = service,
) {
  const session = createScenarioEditorSession(initial);
  const scenario = shallowRef<ScenarioDocument>(initial);
  session.subscribe(snapshot => {
    scenario.value = snapshot.scenario;
  });
  let result!: UseScenarioSimulationResult;
  const scope = effectScope();
  scope.run(() => {
    result = useScenarioSimulation({ scenario, service: simulationService, debounceMs: 0 });
  });
  return { session, scenario, result, stop: () => scope.stop() };
}

function createPerlicaScenario(): ScenarioDocument {
  const scenario = createEmptyScenario('scenario:composable', '组合式函数样本');
  scenario.battle.durationFrames = 300;

  scenario.tracks[0] = createTestTrack('track:0', perlica.slug);
  return scenario;
}

function withDuration(scenario: ScenarioDocument, durationFrames: number): ScenarioDocument {
  return { ...scenario, battle: { ...scenario.battle, durationFrames } };
}

async function dragHarness() {
  const scenario = shallowRef(createPerlicaScenario());
  const run = await service.simulate(scenario.value, 300);
  const frames: number[] = [];
  const simulate = async (current: ScenarioDocument) => {
    frames.push(current.battle.durationFrames);
    return run;
  };
  const simulateDrag = vi.fn(simulate);
  const scope = effectScope();
  let drag: object | null = null;
  vi.useFakeTimers();
  onTestFinished(() => {
    scope.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const result = scope.run(() =>
    useScenarioSimulation({
      scenario,
      currentDrag: () => drag,
      service: {
        subscribePerformance: () => () => {},
        simulate,
        simulateDrag,
      },
    }),
  )!;
  await Promise.resolve();
  drag = {};
  return {
    result,
    frames,
    simulateDrag,
    move(frame: number) {
      scenario.value = withDuration(scenario.value, frame);
    },
    release() {
      drag = null;
      return result.ensureCurrentSimulation();
    },
    nextDrag() {
      drag = {};
    },
  };
}

function mockDisplayFrames() {
  const request = vi.fn((_callback: FrameRequestCallback) => 1);
  vi.stubGlobal('requestAnimationFrame', request);
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  return () => request.mock.calls.at(-1)![0](performance.now());
}

async function longDragHarness() {
  const initial = createPerlicaScenario();
  const scenario = shallowRef(initial);
  const scope = effectScope();
  let drag: object | null = null;
  const releases: ReturnType<typeof vi.fn>[] = [];
  const rows = Array.from({ length: RECEIPT_BATCH_SIZE }, (_, sequence) => ({
    sequence,
    frame: 1,
    time: 1 / 30,
    event: 'SkillInputProcessed',
  }));
  const simulate = vi.fn(async (_: ScenarioDocument, frame: number) => {
    const release = vi.fn();
    releases.push(release);
    const receiptHistory = new TimelinePreview(
      { length: rows.length, prefix: 0, rows, frame },
      { release, totals: vi.fn(), damage: vi.fn(), originGraph: vi.fn(), history: vi.fn() },
    );
    return { frame, receiptHistory } as TimelineSimulationRun;
  });
  vi.useFakeTimers();
  onTestFinished(() => {
    scope.stop();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const result = scope.run(() =>
    useScenarioSimulation({
      scenario,
      currentDrag: () => drag,
      service: { simulate, simulateDrag: simulate, subscribePerformance: () => () => {} },
    }),
  )!;
  await vi.advanceTimersByTimeAsync(0);
  drag = {};
  return {
    result,
    releases,
    simulate,
    move(frame: number) {
      scenario.value = withDuration(initial, frame);
    },
    release() {
      drag = null;
      return result.ensureCurrentSimulation();
    },
  };
}

describe('useScenarioSimulation', () => {
  it('连续移动时用刚完成的回执预览状态，正式结果和详情保持原样', async () => {
    const { result, move, releases, simulate, release } = await longDragHarness();
    const initial = result.published.value;
    move(301);
    vi.advanceTimersByTime(25);
    move(302);
    await vi.advanceTimersByTimeAsync(0);
    expect(result.dragPreview.value?.frame).toBe(301);
    expect(result.published.value).toBe(initial);
    expect(result.stale.value).toBe(true);
    expect(releases[1]).toHaveBeenCalledOnce();
    for (const frame of [303, 304, 305]) {
      await vi.advanceTimersByTimeAsync(20);
      move(frame);
    }
    expect(simulate).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(10);
    expect(result.dragPreview.value?.frame).toBe(305);
    expect(releases[2]).not.toHaveBeenCalled();
    expect(await release()).toBe(true);
    expect(result.dragPreview.value).toBeNull();
    expect(result.run.value?.frame).toBe(305);
    expect(simulate).toHaveBeenCalledTimes(3);
    expect(releases[2]).not.toHaveBeenCalled();
  });

  it('落点停稳后直接发布，取消和重置释放临时结果并取消延迟发布', async () => {
    const { result, move, releases, simulate } = await longDragHarness();
    move(301);
    vi.advanceTimersByTime(20);
    await vi.advanceTimersByTimeAsync(19);
    expect(result.dragPreview.value?.frame).toBe(301);
    await vi.advanceTimersByTimeAsync(1);
    expect(result.dragPreview.value).toBeNull();
    expect(result.run.value?.frame).toBe(301);
    expect(simulate).toHaveBeenCalledTimes(2);
    move(304);
    await vi.advanceTimersByTimeAsync(30);
    move(302);
    await vi.advanceTimersByTimeAsync(25);
    expect(result.dragPreview.value?.frame).toBe(302);
    move(301);
    expect(result.dragPreview.value).toBeNull();
    expect(releases[2]).toHaveBeenCalledOnce();
    move(303);
    vi.advanceTimersByTime(20);
    await vi.advanceTimersByTimeAsync(0);
    expect(result.dragPreview.value?.frame).toBe(303);
    result.resetPublication();
    await vi.advanceTimersByTimeAsync(200);
    expect(result.published.value).toBeNull();
    expect(result.dragPreview.value).toBeNull();
    for (const release of releases) expect(release).toHaveBeenCalledOnce();
  });

  it('过慢且过期的回执不参与预览，松手后只发布最新落点', async () => {
    const { result, move, release, releases } = await longDragHarness();
    move(301);
    vi.advanceTimersByTime(80);
    move(302);
    await vi.advanceTimersByTimeAsync(0);
    expect(result.dragPreview.value).toBeNull();
    expect(releases[1]).toHaveBeenCalledOnce();
    expect(await release()).toBe(true);
    expect(result.run.value?.frame).toBe(302);
  });

  it('先绘制指针帧，再显示状态，松手后排队的预览不能覆盖正式结果', async () => {
    const { result, move, release } = await longDragHarness();
    const paint = mockDisplayFrames();
    move(301);
    vi.advanceTimersByTime(20);
    await vi.advanceTimersByTimeAsync(0);
    paint();
    expect(result.dragPreview.value).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(result.dragPreview.value?.frame).toBe(301);
    for (const frame of [302, 303, 304]) {
      await vi.advanceTimersByTimeAsync(20);
      move(frame);
    }
    await vi.advanceTimersByTimeAsync(15);
    paint();
    expect(await release()).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(result.dragPreview.value).toBeNull();
    expect(result.run.value?.frame).toBe(304);
  });

  it('拖动先立即模拟，落点过期后合并，短暂停顿时补算最新结果', async () => {
    const { result, frames, move } = await dragHarness();
    move(301);
    await Promise.resolve();
    move(302);
    move(303);
    await vi.advanceTimersByTimeAsync(15);
    move(304);
    await vi.advanceTimersByTimeAsync(24);
    expect(frames).toEqual([300, 301, 302]);
    expect(result.stale.value).toBe(true);
    expect(result.published.value?.scenario.battle.durationFrames).toBe(301);
    await vi.advanceTimersByTimeAsync(16);
    expect(result.published.value?.scenario.battle.durationFrames).toBe(304);
    move(305);
    expect(frames).toEqual([300, 301, 302, 304, 305]);
  });

  it('收到过期结果时如果已经停稳，立即计算最新落点', async () => {
    const { frames, move } = await dragHarness();
    move(301);
    move(302);
    // 同步推进时钟，让在途请求在停顿之后才返回。
    vi.advanceTimersByTime(55);
    await Promise.resolve();
    expect(frames).toEqual([300, 301, 302]);
  });

  it('持续移动时首次过期后 50 ms 试算最新落点，松手跳过剩余等待', async () => {
    const { result, frames, move, release } = await dragHarness();
    move(301);
    move(302);
    for (let i = 0; i < 3; i++) {
      await vi.advanceTimersByTimeAsync(16);
      move(303 + i);
    }
    expect(frames).toEqual([300, 301]);
    await vi.advanceTimersByTimeAsync(2);
    expect(frames).toEqual([300, 301, 305]);
    move(306);
    move(307);
    await Promise.resolve();
    expect(frames.at(-1)).toBe(306);
    const done = release();
    expect(frames.at(-1)).toBe(307);
    expect(await done).toBe(true);
    await vi.advanceTimersByTimeAsync(200);
    expect(result.published.value?.scenario.battle.durationFrames).toBe(307);
    expect(frames).toEqual([300, 301, 305, 306, 307]);
  });

  it('反复丢弃时逐步延长等待，追上后下一次过期重新短等', async () => {
    const { frames, move } = await dragHarness();
    let frame = 301;
    async function expectRetries(delays: number[]) {
      move(frame++);
      for (const delay of delays) {
        // 上一轮定时器刚刚启动模拟，在它返回前就移动到新落点。
        move(frame++);
        await Promise.resolve();
        const count = frames.length;
        for (let t = 10; t < delay; t += 10) {
          vi.advanceTimersByTime(10);
          move(frame++);
        }
        expect(frames).toHaveLength(count);
        vi.advanceTimersByTime(10);
        expect(frames).toHaveLength(count + 1);
        expect(frames.at(-1)).toBe(frame - 1);
      }
    }
    await expectRetries([50, 100, 160, 160]);
    await expectRetries([50]);
  });

  it('连续长帧只合并预览，松手发布最后落点并停止采样', async () => {
    const { frames, move, release, result, simulateDrag } = await dragHarness();
    const paint = mockDisplayFrames();
    move(301);
    paint();
    await vi.advanceTimersByTimeAsync(30);
    paint();
    move(302);
    expect(frames).toEqual([300, 301]);
    await vi.advanceTimersByTimeAsync(3);
    expect(frames.at(-1)).toBe(302);
    await vi.advanceTimersByTimeAsync(27);
    paint();
    move(303);
    await vi.advanceTimersByTimeAsync(16);
    move(304);
    expect(frames.at(-1)).toBe(302);
    await vi.advanceTimersByTimeAsync(7);
    expect(frames.at(-1)).toBe(304);
    move(305);
    expect(result.stale.value).toBe(true);
    expect(await release()).toBe(true);
    expect(cancelAnimationFrame).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(100);
    expect(frames).toEqual([300, 301, 302, 304, 305]);
    expect(result.stale.value).toBe(false);
    expect(simulateDrag).toHaveBeenCalledTimes(4);
    move(306);
    expect(frames.at(-1)).toBe(306);
    expect(simulateDrag).toHaveBeenCalledTimes(4);
  });

  it('高刷新率下漏帧也会合并，连续平稳后在同一手势内恢复即时预览', async () => {
    const { frames, move } = await dragHarness();
    const paint = mockDisplayFrames();
    move(301);
    paint();
    await vi.advanceTimersByTimeAsync(8);
    paint();
    await vi.advanceTimersByTimeAsync(16);
    paint();
    move(302);
    expect(frames.at(-1)).toBe(301);
    for (let i = 0; i < 6; i++) {
      await vi.advanceTimersByTimeAsync(8);
      paint();
      move(303 + i);
    }
    expect(frames.at(-1)).toBe(308);
    await vi.advanceTimersByTimeAsync(8);
    move(309);
    expect(frames.at(-1)).toBe(309);
  });

  it('旧手势的在途结果不延迟下一次拖动的首次预览', async () => {
    const { result, frames, move, nextDrag } = await dragHarness();
    move(301);
    nextDrag();
    move(302);
    await vi.advanceTimersByTimeAsync(0);
    expect(frames).toEqual([300, 301, 302]);
    expect(result.published.value?.scenario.battle.durationFrames).toBe(302);
  });

  it('退回已发布落点、下一次手势和项目重置均不沿用上次拖动的等待', async () => {
    const { result, frames, move, nextDrag } = await dragHarness();
    move(301);
    move(302);
    await Promise.resolve();
    move(300);
    expect(result.stale.value).toBe(false);
    move(303);
    move(304);
    await Promise.resolve();
    nextDrag();
    move(305);
    move(306);
    await Promise.resolve();
    result.resetPublication();
    await vi.advanceTimersByTimeAsync(200);
    expect(frames).toEqual([300, 301, 303, 305]);
    expect(result.published.value).toBeNull();
  });

  it('循环分界线和终止线外平移不重算，技能压线时必须重算', async () => {
    const initial = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'plungingAttack',
      startFrame: 150,
      ids: { allocate: kind => kind + ':1' },
    }).scenario;
    initial.battle.simulationRange = { endFrame: 120 };
    const { result, scenario, stop } = createHarness(initial);
    const move = (startFrame: number) => {
      const track = initial.tracks[0]!;
      scenario.value = {
        ...scenario.value,
        tracks: [
          {
            ...track,
            skillCasts: track.skillCasts.map(cast => ({ ...cast, placement: { startFrame } })),
          },
          null,
          null,
          null,
        ],
      };
    };
    try {
      await result.ensureCurrentSimulation();
      const run = result.run.value!;
      expect(run).not.toBeNull();
      scenario.value = { ...initial, markers: [{ kind: 'cycleBoundary', id: 'cycle', frame: 15 }] };
      move(121);
      expect(result.running.value).toBe(false);
      expect(result.run.value).toBe(run);
      expect((await service.simulate(scenario.value, 120)).receiptHistory.toArray()).toEqual(
        run.receiptHistory.toArray(),
      );
      move(120);
      expect(result.running.value).toBe(true);
      await result.ensureCurrentSimulation();
      expect(
        result.run.value?.receiptHistory
          .toArray()
          .some(e => e.event === 'SkillInputProcessed' && e.frame === 120),
      ).toBe(true);
      scenario.value = {
        ...scenario.value,
        markers: [
          {
            kind: 'controlSwitch',
            frame: 15,
            id: 'switch',
            owner: { scope: 'operator', trackId: 'track:0' },
          },
        ],
      };
      expect(result.running.value).toBe(true);
    } finally {
      stop();
    }
  });

  it('紧邻的撤销与重做可以交换两份完整结果，显式重算和项目重置不能复用旧结果', async () => {
    const { session, result, stop } = createHarness(createPerlicaScenario());
    try {
      await result.ensureCurrentSimulation();
      const first = result.run.value;
      session.commit(
        'place',
        current =>
          placeSkillGroup({
            scenario: current,
            trackIndex: 0,
            operator: perlica,
            skillGroupKey: 'plungingAttack',
            startFrame: 1,
            ids: { allocate: kind => kind + ':1' },
          }).scenario,
      );
      await result.ensureCurrentSimulation();
      const second = result.run.value;
      expect(second).not.toBe(first);
      expect(session.undo()).toBe(true);
      expect(result.run.value).toBe(first);
      expect(result.stale.value).toBe(false);
      expect(session.redo()).toBe(true);
      expect(result.run.value).toBe(second);
      expect(await result.simulateNow()).toBe(true);
      expect(result.run.value).not.toBe(second);
      session.undo();
      await result.ensureCurrentSimulation();
      result.resetPublication();
      session.redo();
      expect(result.running.value).toBe(true);
      await result.ensureCurrentSimulation();
      expect(result.run.value).not.toBe(second);
    } finally {
      stop();
    }
  });

  it('撤销和重做互换发布，过期、丢弃和退出时才释放对应的后台回执', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef(initial);
    const change = withDuration(initial, 155);
    const scope = effectScope();
    const releases = [vi.fn(), vi.fn(), vi.fn(), vi.fn()];
    let count = 0;
    const simulate = async (
      doc: ScenarioDocument,
      frame: number,
    ): Promise<TimelineSimulationRun> => {
      const release = releases[count++]!;
      const run = await service.simulate(doc, frame);
      const history = new TimelinePreview(
        { length: 0, prefix: 0, rows: [], frame: 0 },
        {
          release,
          totals: vi.fn(),
          damage: vi.fn(),
          originGraph: vi.fn(),
          history: vi.fn(),
        },
      );
      return { ...run, receiptHistory: history };
    };
    vi.useFakeTimers();
    try {
      const result = scope.run(() =>
        useScenarioSimulation({
          scenario,
          service: { simulate, subscribePerformance: () => () => undefined },
        }),
      )!;
      await result.ensureCurrentSimulation();
      scenario.value = change;
      await result.ensureCurrentSimulation();
      scenario.value = initial;
      scenario.value = change;
      expect(count).toBe(2);
      expect(releases[0]).not.toHaveBeenCalled();
      expect(releases[1]).not.toHaveBeenCalled();
      vi.advanceTimersByTime(PREVIEW_IDLE_MS);
      expect(releases[0]).toHaveBeenCalledOnce();
      expect(releases[1]).not.toHaveBeenCalled();
      scenario.value = initial;
      result.resetPublication();
      expect(releases[1]).toHaveBeenCalledOnce();
      await result.ensureCurrentSimulation();
      expect(releases[2]).toHaveBeenCalledOnce();
      expect(releases[3]).not.toHaveBeenCalled();
    } finally {
      scope.stop();
      vi.useRealTimers();
    }
    for (const release of releases) expect(release).toHaveBeenCalledOnce();
  });

  it.each([
    { length: PREVIEW_HISTORY_LIMIT, wait: PREVIEW_IDLE_MS - 1, reuse: true },
    { length: PREVIEW_HISTORY_LIMIT, wait: PREVIEW_IDLE_MS, reuse: false },
    { length: PREVIEW_HISTORY_LIMIT + 1, wait: 0, reuse: false },
  ])(
    '上次结果有 $length 条回执，$wait 毫秒后撤销，复用为 $reuse',
    async ({ length, wait, reuse }) => {
      vi.useFakeTimers();
      const initial = createPerlicaScenario();
      const simulate = vi.fn(async () => ({ receiptHistory: { length } }) as ScenarioSimulationRun);
      const { scenario, result, stop } = createHarness(initial, {
        simulate,
        subscribePerformance: () => () => undefined,
      });
      try {
        await result.ensureCurrentSimulation();
        const first = result.run.value;
        scenario.value = withDuration(initial, 280);
        await result.ensureCurrentSimulation();
        vi.advanceTimersByTime(wait);
        scenario.value = initial;
        await result.ensureCurrentSimulation();
        expect(result.run.value === first).toBe(reuse);
        expect(simulate).toHaveBeenCalledTimes(reuse ? 2 : 3);
        scenario.value = { ...initial, id: 'other' };
        await result.ensureCurrentSimulation();
        scenario.value = initial;
        await result.ensureCurrentSimulation();
        expect(simulate).toHaveBeenCalledTimes(reuse ? 4 : 5);
      } finally {
        stop();
        vi.useRealTimers();
      }
    },
  );

  it('改名、连线、折叠准备区、锁定和布局只更新展示，禁用技能必须重算', async () => {
    const initial = createPerlicaScenario();
    initial.tracks[0]!.skillCasts = [
      {
        id: 'layout',
        source: { kind: 'operatorSkill', skillGroupKey: 'basicAttack', skillKey: 'basic' },
        placement: { startFrame: 0 },
      },
    ];
    const scenario = shallowRef(initial);
    let calls = 0;
    let finish!: (value: unknown) => void;
    const fakeService = {
      simulate: () => {
        calls++;
        return new Promise(resolve => {
          finish = resolve;
        });
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    let result!: UseScenarioSimulationResult;
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10_000 });
    });
    const move = (x: number, disabled = false) => {
      const track = scenario.value.tracks[0]!;
      scenario.value = {
        ...scenario.value,
        tracks: [
          {
            ...track,
            skillCasts: track.skillCasts.map(cast => ({
              ...cast,
              presentation: {
                disabled,
                locked: true,
                color: '#ffcc00',
                graph: { main: { nodePositions: { a: { x, y: 0 } }, entryPositions: {} } },
              },
            })),
          },
          null,
          null,
          null,
        ],
      };
    };
    try {
      const pending = result.simulateNow();
      move(100);
      finish({ availabilityDiagnostics: [], executionDiagnostics: [], comboWindowDiagnostics: [] });
      await pending;
      expect(result.stale.value).toBe(false);
      expect(result.published.value?.scenario).toBe(scenario.value);
      const published = result.published.value;
      move(200);
      scenario.value = {
        ...scenario.value,
        name: '演练',
        connections: [...scenario.value.connections],
        editor: { ...scenario.value.editor, prepExpanded: !scenario.value.editor.prepExpanded },
      };
      expect(await result.ensureCurrentSimulation()).toBe(true);
      expect(calls).toBe(1);
      expect(result.stale.value).toBe(false);
      expect(result.published.value).toBe(published);
      const withRange = (startFrame: number, endFrame?: number) => {
        scenario.value = {
          ...scenario.value,
          battle: { ...scenario.value.battle, simulationRange: { startFrame, endFrame } },
        };
      };
      withRange(5);
      expect(result.stale.value).toBe(false);
      expect(result.published.value?.scenario).toBe(scenario.value);
      expect(result.run.value).toBe(published?.run);
      expect(await result.ensureCurrentSimulation()).toBe(true);
      expect(calls).toBe(1);
      withRange(5, 90);
      expect(result.stale.value).toBe(true);
      withRange(5);
      expect(result.stale.value).toBe(false);
      move(200, true);
      expect(result.stale.value).toBe(true);
    } finally {
      scope.stop();
    }
  });
  it('publishes immediate results without waiting for a timer', async () => {
    const scenario = shallowRef(createPerlicaScenario());
    const frames: number[] = [];
    const fakeService = {
      simulate: async (current: ScenarioDocument) => {
        frames.push(current.battle.durationFrames);
        return {};
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    const result = scope.run(() =>
      useScenarioSimulation({
        scenario,
        service: fakeService,
      }),
    )!;
    try {
      await Promise.resolve();
      scenario.value = withDuration(scenario.value, 301);
      expect(frames.at(-1)).toBe(301);
      // 同一事件循环内密集到达的位置也不能在上一轮完成后重新进入定时器。
      scenario.value = withDuration(scenario.value, 302);
      await Promise.resolve();
      await Promise.resolve();
      expect(result.published.value?.scenario).toBe(scenario.value);
      expect(frames.at(-1)).toBe(302);
    } finally {
      scope.stop();
    }
  });

  it('starts only the latest queued position immediately after an in-flight run completes', async () => {
    const scenario = shallowRef(createPerlicaScenario());
    const run = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    let resolveFirst!: (value: typeof run) => void;
    const frames: number[] = [];
    const fakeService = {
      simulate: (current: ScenarioDocument) => {
        frames.push(current.battle.durationFrames);
        if (frames.length === 1)
          return new Promise<typeof run>(resolve => {
            resolveFirst = resolve;
          });
        return Promise.resolve(run);
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    scope.run(() =>
      useScenarioSimulation({
        scenario,
        service: fakeService,
      }),
    );
    try {
      scenario.value = withDuration(scenario.value, 301);
      scenario.value = withDuration(scenario.value, 302);
      expect(frames).toHaveLength(1);
      resolveFirst(run);
      await Promise.resolve();
      expect(frames).toHaveLength(2);
      expect(frames[1]).toBe(302);
    } finally {
      scope.stop();
    }
  });

  it('按回执释放身份定位接续成员诊断，并把停组原因标到尚未执行的后缀', async () => {
    const initial = createPerlicaScenario();
    const source = {
      kind: 'operatorSkill' as const,
      skillGroupKey: 'basicAttack',
      skillKey: 'chr_0004_pelica_attack1',
    };
    initial.tracks[0]!.skillCasts = [
      { id: 'first', source, placement: { startFrame: 55 } },
      { id: 'second', source, placement: { afterCastId: 'first' } },
      { id: 'third', source, placement: { afterCastId: 'second' } },
    ];
    const fakeService = {
      simulate: async () => {
        const receiptEntries: CombatReceiptEntry[] = [
          {
            sequence: 0,
            frame: 55,
            time: 55 / 30,
            event: 'SkillCostUnavailableAtStart',
            sourceId: 'track:0',
            data: { castId: 'second', skillId: 'chr_0004_pelica_attack1' },
          },
          {
            sequence: 1,
            frame: 55,
            time: 55 / 30,
            event: 'SkillInputProcessed',
            sourceId: 'track:0',
            data: { castId: 'second', accepted: false },
          },
          {
            sequence: 2,
            frame: 55,
            time: 55 / 30,
            event: 'SkillInputGroupBlocked',
            sourceId: 'track:0',
            data: {
              anchorCastId: 'first',
              castId: 'third',
              previousCastId: 'second',
              reason: 'inputRejected',
            },
          },
        ];
        return {
          receiptHistory: historyOf(receiptEntries),
          availabilityDiagnostics: [
            {
              frame: 55,
              sourceId: 'track:0',
              skillId: 'chr_0004_pelica_attack1',
              reasons: ['resourceUnavailable'],
              receiptSequences: [0],
            },
          ],
          executionDiagnostics: [],
          comboWindowDiagnostics: [],
        };
      },
    } as unknown as EditorSimulation;
    const harness = createHarness(initial, fakeService);
    try {
      expect(await harness.result.simulateNow()).toBe(true);
      expect(harness.result.diagnosticsByCastId.value.get('first')).toBeUndefined();
      expect(harness.result.diagnosticsByCastId.value.get('second')).toEqual([
        'resourceUnavailable',
      ]);
      expect(harness.result.diagnosticsByCastId.value.get('third')).toEqual([
        'skillGroupInputRejected',
      ]);
    } finally {
      harness.stop();
    }
  });
  it('连续编辑期间跳过过期快照，重置后禁止旧结果复活', async () => {
    const scenario = shallowRef(createPerlicaScenario());
    const requests: Array<(value: any) => void> = [];
    const fakeService = {
      simulate: () => new Promise(resolve => requests.push(resolve)),
    } as unknown as EditorSimulation;
    const scope = effectScope();
    const result = scope.run(() =>
      useScenarioSimulation({
        scenario,
        service: fakeService,
        debounceMs: 10000,
      }),
    )!;
    const first = result.simulateNow();
    scenario.value = withDuration(scenario.value, 301);
    const latest = result.simulateNow();
    requests[0]!({ frame: 1 });
    expect(await first).toBe(false);
    expect(result.published.value).toBeNull();
    expect(result.stale.value).toBe(true);
    result.resetPublication();
    requests[1]!({ frame: 2 });
    expect(await latest).toBe(false);
    expect(result.published.value).toBeNull();
    scope.stop();
  });
  it('切走再返回原方案时，不显示上一次请求迟到的错误', async () => {
    const initial = createPerlicaScenario();
    const simulate = vi
      .fn(service.simulate.bind(service))
      .mockRejectedValueOnce(new Error('旧请求'));
    const harness = createHarness(initial, { simulate, subscribePerformance: () => () => {} });
    const { scenario, result } = harness;
    const onError = vi.fn();
    const stop = watch(result.error, onError, { flush: 'sync' });
    try {
      scenario.value = { ...initial, id: 'other' };
      scenario.value = initial;
      expect(await result.ensureCurrentSimulation()).toBe(true);
      expect(simulate).toHaveBeenCalledTimes(2);
      expect(onError).not.toHaveBeenCalled();
      expect(result.published.value?.scenario).toBe(initial);
    } finally {
      stop();
      harness.stop();
    }
  });

  it('does not retain another scenario result while waiting or after failure', async () => {
    const scenario = shallowRef(createPerlicaScenario());
    let fail = false;
    const fakeService = {
      simulate: async () => {
        if (fail) throw new Error('new scenario failed');
        return {
          availabilityDiagnostics: [],
          executionDiagnostics: [],
          comboWindowDiagnostics: [],
        };
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    const result = scope.run(() =>
      useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10000 }),
    )!;
    try {
      await result.simulateNow();
      expect(result.published.value).not.toBeNull();
      const originalId = scenario.value.id;
      result.resetPublication();
      expect(scenario.value.id).toBe(originalId);
      expect(result.published.value).toBeNull();
      await result.simulateNow();
      expect(result.published.value).not.toBeNull();
      scenario.value = { ...scenario.value, id: 'another-scenario' };
      expect(result.published.value).toBeNull();
      expect(result.run.value).toBeNull();
      fail = true;
      await result.simulateNow();
      expect(result.error.value).toBe('new scenario failed');
      expect(result.published.value).toBeNull();
    } finally {
      scope.stop();
    }
  });

  it('不中断已开始的计算，并把连续编辑合并成一次后续计算', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef(initial);
    const run = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    let resolveSecond!: (value: typeof run) => void;
    let calls = 0;
    const fakeService = {
      simulate: async () => {
        calls += 1;
        if (calls === 1 || calls === 3) return run;
        return new Promise<typeof run>(resolve => {
          resolveSecond = resolve;
        });
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    const result = scope.run(() =>
      useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10_000 }),
    )!;
    try {
      await result.simulateNow();
      const inFlight = result.simulateNow();
      const finalScenario = withDuration(initial, 302);
      scenario.value = withDuration(initial, 301);
      scenario.value = finalScenario;
      expect(result.running.value).toBe(true);
      expect(result.stale.value).toBe(true);
      expect(calls).toBe(2);

      resolveSecond(run);
      expect(await inFlight).toBe(false);
      await waitFor(() => calls === 3 && result.running.value === false);
      expect(calls).toBe(3);
      expect(result.published.value?.scenario).toBe(finalScenario);
      expect(result.error.value).toBeNull();
    } finally {
      scope.stop();
    }
  });

  it('拖动已有更新落点等待时不发布过期模拟', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef(initial);
    const run = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    let resolveOld!: (value: typeof run) => void;
    let resolveLatest!: (value: typeof run) => void;
    let calls = 0;
    const fakeService = {
      simulate: () => {
        calls += 1;
        if (calls === 1) return Promise.resolve(run);
        return new Promise<typeof run>(resolve => {
          if (calls === 2) resolveOld = resolve;
          else resolveLatest = resolve;
        });
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    const result = scope.run(() => useScenarioSimulation({ scenario, service: fakeService }))!;
    try {
      await waitFor(() => result.published.value !== null);
      const initialPublication = result.published.value;
      scenario.value = withDuration(initial, 301);
      await waitFor(() => calls === 2);
      const latest = withDuration(initial, 302);
      scenario.value = latest;
      const release = vi.fn();
      const stale = new TimelinePreview(
        { length: 0, prefix: 0, rows: [], frame: 0 },
        { release, totals: vi.fn(), damage: vi.fn(), originGraph: vi.fn(), history: vi.fn() },
      );
      const prepare = vi.spyOn(TimelinePreview.prototype, 'prepareDisplay');
      try {
        const discarded = { ...run, receiptHistory: stale };
        resolveOld(discarded);
        await waitFor(() => calls === 3);
        expect(prepare).not.toHaveBeenCalled();
        expect(release).toHaveBeenCalledOnce();
      } finally {
        prepare.mockRestore();
      }
      expect(result.published.value).toBe(initialPublication);
      expect(result.stale.value).toBe(true);
      resolveLatest(run);
      await waitFor(() => result.published.value?.scenario === latest);
      expect(result.stale.value).toBe(false);
    } finally {
      scope.stop();
    }
  });

  it('状态区间构建失败时保留已有画面，释放失败结果的查询', async () => {
    const release = vi.fn();
    const broken = new TimelinePreview(
      {
        length: 1,
        prefix: 0,
        rows: [{ sequence: 0, frame: 0, time: 0, event: 'BuffApplied' }],
        frame: 1,
      },
      { release, totals: vi.fn(), damage: vi.fn(), originGraph: vi.fn(), history: vi.fn() },
    );
    const simulate = vi.fn().mockResolvedValueOnce({ frame: 1 }).mockResolvedValueOnce({
      frame: 1,
      receiptHistory: broken,
    });
    const { result, stop } = createHarness(createPerlicaScenario(), {
      simulate,
      subscribePerformance: () => () => undefined,
    });
    try {
      await result.ensureCurrentSimulation();
      const previous = result.published.value;
      expect(await result.simulateNow()).toBe(false);
      expect(result.error.value).toContain('has no targetId');
      expect(result.published.value).toBe(previous);
      expect(release).toHaveBeenCalledOnce();
    } finally {
      stop();
    }
  });

  it('定义换代取消模拟时，同一方案改名后排队的刷新不能复用换代前的结果', async () => {
    const updated = { frame: 3 };
    const simulate = vi
      .fn()
      .mockResolvedValueOnce({ frame: 1 })
      .mockRejectedValueOnce(new DOMException('缓存换代', 'AbortError'))
      .mockResolvedValueOnce(updated);
    const harness = createHarness(createPerlicaScenario(), {
      simulate,
    } as unknown as EditorSimulation);
    try {
      await harness.result.ensureCurrentSimulation();
      const cancelled = harness.result.simulateNow();
      harness.scenario.value = { ...harness.scenario.value, name: '改名' };
      const refresh = harness.result.simulateNow();
      expect(await cancelled).toBe(false);
      expect(await refresh).toBe(true);
      expect(harness.result.run.value).toBe(updated);
      expect(harness.result.stale.value).toBe(false);
    } finally {
      harness.stop();
    }
  });

  it('缓存换代取消当前请求时不显示失败，并发布随后排队的新结果', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef(initial);
    const run = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    let rejectReplaced!: (error: Error) => void;
    let calls = 0;
    const fakeService = {
      simulate: async () => {
        calls += 1;
        if (calls === 1 || calls === 3) return run;
        return new Promise<typeof run>((_resolve, reject) => {
          rejectReplaced = reject;
        });
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    const result = scope.run(() => useScenarioSimulation({ scenario, service: fakeService }))!;
    try {
      await waitFor(() => calls === 1 && result.running.value === false);
      const derivedScenario = withDuration(initial, 301);
      scenario.value = derivedScenario;
      await waitFor(() => calls === 2);
      const refreshed = result.simulateNow();
      const replaced = new Error('模拟请求已被较新位置替代');
      replaced.name = 'AbortError';
      rejectReplaced(replaced);

      expect(await refreshed).toBe(true);
      expect(calls).toBe(3);
      expect(result.error.value).toBeNull();
      expect(result.published.value).toEqual({ scenario: derivedScenario, run });
    } finally {
      scope.stop();
    }
  });

  it('clears the previous failure as soon as the user edits, without discarding the snapshot', async () => {
    const scenario = shallowRef(createPerlicaScenario());
    let fail = false;
    const fakeService = {
      simulate: async () => {
        if (fail) throw new Error('old failure');
        return {
          availabilityDiagnostics: [],
          executionDiagnostics: [],
          comboWindowDiagnostics: [],
        };
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    const result = scope.run(() =>
      useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10_000 }),
    )!;
    try {
      await result.simulateNow();
      const previous = result.published.value;
      fail = true;
      scenario.value = withDuration(scenario.value, 301);
      await result.simulateNow();
      expect(result.error.value).toBe('old failure');
      scenario.value = withDuration(scenario.value, 302);
      expect(result.error.value).toBeNull();
      expect(result.stale.value).toBe(true);
      expect(result.running.value).toBe(false);
      expect(result.published.value).toBe(previous);
    } finally {
      scope.stop();
    }
  });

  it.each([-60, 1])(
    'a freshly placed basic attack chain at %s does not diagnose its own default spacing as blocked',
    async startFrame => {
      const initial = createPerlicaScenario();
      const placed = placeSkillGroup({
        scenario: initial,
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'basicAttack',
        startFrame,
        ids: {
          allocate: (() => {
            let id = 0;
            return () => `chain:${id++}`;
          })(),
        },
      });
      const harness = createHarness(placed.scenario);
      try {
        expect(await harness.result.simulateNow(), harness.result.error.value ?? '').toBe(true);
        expect(
          harness.result.run.value!.availabilityDiagnostics.filter(d =>
            d.reasons.includes('skillInterruptUnavailable'),
          ),
        ).toEqual([]);
        expect(harness.scenario.value.tracks[0]!.skillCasts[0]!.placement.startFrame).toBe(
          startFrame,
        );
        const casts = placed.scenario.tracks[0]!.skillCasts;
        const { durations } = projectSkillCastTiming(
          harness.result.run.value!.receiptHistory.toArray(),
        );
        for (let index = 0; index < casts.length - 1; index++) {
          expect(casts[index]!.placement.startFrame! + durations.get(casts[index]!.id)!).toBe(
            casts[index + 1]!.placement.startFrame,
          );
        }
        // 修的是新链布局，不是取消校验：作者主动提前一帧仍得到原生中断诊断。
        const early = structuredClone(placed.scenario);
        const earlyCast = early.tracks[0]!.skillCasts[1]!;
        earlyCast.placement = { startFrame: earlyCast.placement.startFrame! - 1 };
        const earlyRun = await service.simulate(early, 300);
        expect(
          earlyRun.availabilityDiagnostics.some(
            d =>
              d.skillId === 'chr_0004_pelica_attack2' &&
              d.reasons.includes('skillInterruptUnavailable') &&
              d.currentCastId === casts[0]!.id,
          ),
        ).toBe(true);
      } finally {
        harness.stop();
      }
    },
  );

  it.each([
    [2, true, 'ultimate'],
    // Input precedes the update that would end Perlica's HideUI without a second cast.
    [53, true, 'ultimate'],
    [54, false, 'ultimate'],
    [2, true, 'battleSkill'],
    [54, false, 'battleSkill'],
    [2, true, 'comboSkill'],
    [54, false, 'comboSkill'],
  ] as const)(
    'locates cross-track presentation diagnostics at authored frame %s (blocked %s, input %s)',
    async (secondFrame, blocked, skillGroupKey) => {
      let initial = createPerlicaScenario();
      const firstTrack = initial.tracks[0]!;
      initial.tracks[1] = {
        ...structuredClone(firstTrack),
        id: 'track:1',
        operator: { ...firstTrack.operator!, operatorSlug: arclight.slug },
      };
      let nextId = 0;
      const ids = { allocate: (kind: string) => `${kind}:presentation:${nextId++}` };
      const first = placeSkillGroup({
        scenario: initial,
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'ultimate',
        startFrame: 1,
        ids,
      });
      const second = placeSkillGroup({
        scenario: first.scenario,
        trackIndex: 1,
        operator: arclight,
        skillGroupKey,
        startFrame: secondFrame,
        ids,
      });
      initial = second.scenario;
      const harness = createHarness(initial, createNodeSimulation(gameDataRepository));
      try {
        const succeeded = await harness.result.simulateNow();
        expect(succeeded, String(harness.result.error.value)).toBe(true);
        const diagnostics = harness.result.diagnosticsByCastId.value;
        expect(diagnostics.get(first.skillCastIds[0]!) ?? []).not.toContain(
          'skillInputDuringPresentation',
        );
        expect(
          (diagnostics.get(second.skillCastIds[0]!) ?? []).includes('skillInputDuringPresentation'),
        ).toBe(blocked);
        const entries = harness.result.run.value!.receiptHistory.toArray();
        const firstPresentationEnd = entries.filter(
          entry =>
            entry.event === 'UltimatePresentationChanged' &&
            entry.sourceId === 'track:0' &&
            entry.data?.active === false,
        );
        expect(firstPresentationEnd).toHaveLength(1);
        expect(firstPresentationEnd[0]!.data?.sourceCastId).toBe(first.skillCastIds[0]);
        const presentationReceipts = filterHideUiPlacementReceipts(
          entries,
          matchPublishedSkillCasts(initial.tracks.map(trackSkillCastChains), initial.tracks).ids,
        );
        const intervals = projectHideUiPlacementIntervals(presentationReceipts);
        expect(intervals[0]?.startFrame).toBe(1);
        expect(snapSkillPlacementDelta([2], 0, intervals)).toBeGreaterThan(0);
        expect(
          projectHideUiPlacementIntervals(filterHideUiPlacementReceipts(entries, new Set())),
        ).toEqual([]);
        // A forced overlapping ultimate introduces its own time dilation. Do not
        // turn the isolated 52-local-frame interval into a fixed wall-time lock.
        if (blocked) expect(firstPresentationEnd[0]!.frame).toBeGreaterThanOrEqual(secondFrame);
        else expect(firstPresentationEnd[0]!.frame).toBe(53);
        expect(entries).toContainEqual(
          expect.objectContaining({
            event: 'SkillStarted',
            frame: secondFrame,
            sourceId: 'track:1',
          }),
        );
        expect(entries).toContainEqual(
          expect.objectContaining({
            event: 'DamageApplied',
            sourceId: 'track:1',
          }),
        );
        expect(
          entries.filter(entry => entry.event === 'SkillInputBlockedByPresentation'),
        ).toHaveLength(blocked ? 1 : 0);
        expect(initial.tracks[1]!.skillCasts[0]!.placement.startFrame).toBe(secondFrame);
      } finally {
        harness.stop();
      }
    },
  );

  it('换装请求已发布临时面板时，撤销会重新发布原构筑', async () => {
    const initial = createPerlicaScenario();
    const changed = { ...initial, tracks: [...initial.tracks] as ScenarioDocument['tracks'] };
    changed.tracks[0] = createTestTrack('track:0', arclight.slug);
    let panel: ScenarioDocument | undefined;
    let finish!: () => void;
    const simulate = vi.fn(async (current: ScenarioDocument) => {
      panel = current;
      if (current === changed)
        await new Promise<void>(resolve => {
          finish = resolve;
        });
      return {} as ScenarioSimulationRun;
    });
    const scope = effectScope();
    const scenario = shallowRef(initial);
    const result = scope.run(() =>
      useScenarioSimulation({
        scenario,
        service: { simulate, subscribePerformance: () => () => undefined },
      }),
    )!;
    try {
      await result.ensureCurrentSimulation();
      scenario.value = changed;
      expect(panel).toBe(changed);
      scenario.value = initial;
      finish();
      expect(await result.ensureCurrentSimulation()).toBe(true);
      expect(panel).toBe(initial);
      expect(simulate).toHaveBeenCalledTimes(3);
    } finally {
      scope.stop();
    }
  });

  it('取消拖动恢复原场景后，不发布迟到的临时模拟结果', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef<ScenarioDocument>(initial);
    const restoredRun = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    const previewRun = { ...restoredRun };
    let resolvePreview!: (value: typeof previewRun) => void;
    const fakeService = {
      simulate: async (current: ScenarioDocument) =>
        current === initial
          ? restoredRun
          : new Promise<typeof previewRun>(resolve => {
              resolvePreview = resolve;
            }),
    } as unknown as EditorSimulation;
    const scope = effectScope();
    let result!: UseScenarioSimulationResult;
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10_000 });
    });
    try {
      await result.simulateNow();
      scenario.value = withDuration(initial, 301);
      await nextTick();
      const preview = result.simulateNow();
      scenario.value = initial;
      await nextTick();
      const restoredSimulation = result.simulateNow();
      resolvePreview(previewRun);
      expect(await preview).toBe(false);
      expect(await restoredSimulation).toBe(true);
      const restored = result.published.value;
      expect(result.published.value).toBe(restored);
      expect(result.published.value?.scenario).toBe(initial);
      expect(result.run.value).toBe(restoredRun);
      expect(result.stale.value).toBe(false);
      expect(result.running.value).toBe(false);
    } finally {
      scope.stop();
    }
  });

  it('uses the optional simulation end line as the execution boundary', async () => {
    const initial = createPerlicaScenario();
    initial.battle.simulationRange = { startFrame: 30, endFrame: 120 };
    const requestedEndFrames: number[] = [];
    const fakeService = {
      simulate: async (_scenario: ScenarioDocument, endFrame: number) => {
        requestedEndFrames.push(endFrame);
        return {
          availabilityDiagnostics: [],
          executionDiagnostics: [],
          comboWindowDiagnostics: [],
        };
      },
    } as unknown as EditorSimulation;
    const scenario = shallowRef<ScenarioDocument>(initial);
    let result!: UseScenarioSimulationResult;
    const scope = effectScope();
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10_000 });
    });
    try {
      await result.simulateNow();
      expect(requestedEndFrames).toEqual([120]);
    } finally {
      scope.stop();
    }
  });

  it('场景变化后立即把旧模拟标记为过期', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef<ScenarioDocument>(initial);
    const fakeRun = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    const fakeService = {
      simulate: async () => fakeRun,
    } as unknown as EditorSimulation;
    let result!: UseScenarioSimulationResult;
    const scope = effectScope();
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10_000 });
    });
    try {
      result.simulateNow();
      await waitFor(() => result.run.value !== null);
      expect(result.stale.value).toBe(false);

      scenario.value = withDuration(initial, 301);
      await nextTick();

      expect(result.run.value).not.toBeNull();
      expect(result.stale.value).toBe(true);
    } finally {
      scope.stop();
    }
  });

  it('确保当前结果复用有效发布，但等待同引用强制刷新，并在失败或重置后重新计算', async () => {
    const initial = createPerlicaScenario();
    const completed = await service.simulate(initial, 120);
    const scenario = shallowRef(initial);
    let finish!: (run: ScenarioSimulationRun) => void;
    let fail!: (error: Error) => void;
    const simulate = vi.fn(
      () =>
        new Promise<ScenarioSimulationRun>((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }),
    );
    const scope = effectScope();
    const result = scope.run(() =>
      useScenarioSimulation({
        scenario,
        service: { simulate, subscribePerformance: () => () => {} },
      }),
    )!;
    try {
      const first = result.ensureCurrentSimulation();
      finish(completed);
      expect(await first).toBe(true);
      expect(await result.ensureCurrentSimulation()).toBe(true);
      expect(simulate).toHaveBeenCalledTimes(1);

      const forced = result.simulateNow();
      let ensured = false;
      const pending = result.ensureCurrentSimulation().then(value => {
        ensured = true;
        return value;
      });
      await nextTick();
      expect(ensured).toBe(false);
      finish(completed);
      expect(await forced).toBe(true);
      expect(await pending).toBe(true);
      expect(simulate).toHaveBeenCalledTimes(2);

      const failed = result.simulateNow();
      fail(new Error('refresh failed'));
      expect(await failed).toBe(false);
      const retry = result.ensureCurrentSimulation();
      expect(simulate).toHaveBeenCalledTimes(4);
      finish(completed);
      expect(await retry).toBe(true);

      result.resetPublication();
      const reset = result.ensureCurrentSimulation();
      expect(simulate).toHaveBeenCalledTimes(5);
      finish(completed);
      expect(await reset).toBe(true);
    } finally {
      scope.stop();
    }
  });

  it('运行期间对同一输入的重复请求共用本次发布，不再启动第二次模拟', async () => {
    const scenario = shallowRef<ScenarioDocument>(createPerlicaScenario());
    let finish!: (run: ScenarioSimulationRun) => void;
    let calls = 0;
    const fakeService = {
      simulate: () => {
        calls += 1;
        return new Promise<ScenarioSimulationRun>(resolve => {
          finish = resolve;
        });
      },
    } as unknown as EditorSimulation;
    const scope = effectScope();
    let result!: UseScenarioSimulationResult;
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService });
    });
    try {
      const duplicate = result.simulateNow();
      const another = result.simulateNow();
      finish({
        availabilityDiagnostics: [],
        executionDiagnostics: [],
        comboWindowDiagnostics: [],
      } as unknown as ScenarioSimulationRun);
      expect(await duplicate).toBe(true);
      expect(await another).toBe(true);
      expect(calls).toBe(1);
      expect(result.running.value).toBe(false);
      expect(result.stale.value).toBe(false);
    } finally {
      scope.stop();
    }
  });

  it('场景 watcher 排队后立即模拟会清除待执行任务，不重复运行', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef<ScenarioDocument>(initial);
    let calls = 0;
    const fakeService = {
      simulate: async () => {
        calls += 1;
        return {
          availabilityDiagnostics: [],
          executionDiagnostics: [],
          comboWindowDiagnostics: [],
        };
      },
    } as unknown as EditorSimulation;
    let result!: UseScenarioSimulationResult;
    const scope = effectScope();
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService, debounceMs: 10_000 });
    });
    try {
      await result.simulateNow();
      expect(calls).toBe(1);

      scenario.value = withDuration(initial, 301);
      await nextTick();
      await result.simulateNow();
      await nextTick();

      expect(calls).toBe(2);
      expect(result.published.value?.scenario).toBe(scenario.value);
    } finally {
      scope.stop();
    }
  });

  it('场景变化后自动运行并保留防竞态的最新结果', async () => {
    const { session, result, stop } = createHarness(createPerlicaScenario());
    try {
      await waitFor(() => result.run.value !== null);
      expect(result.running.value).toBe(false);
      expect(result.stale.value).toBe(false);
      expect(result.error.value).toBeNull();

      session.commit(
        'placeSkillGroup',
        current =>
          placeSkillGroup({
            scenario: current,
            trackIndex: 0,
            operator: perlica,
            skillGroupKey: 'plungingAttack',
            startFrame: 1,
            ids: { allocate: kind => `${kind}:1` },
          }).scenario,
      );
      await waitFor(
        () =>
          result.run.value?.receiptHistory
            .toArray()
            .some(entry => entry.event === 'DamageApplied') ?? false,
      );
      expect(result.stale.value).toBe(false);
    } finally {
      stop();
    }
  });

  it('严格失败时保留上一份完整快照并暴露错误', async () => {
    const { session, result, stop } = createHarness(createPerlicaScenario());
    try {
      await waitFor(() => result.run.value !== null);
      const previous = result.published.value;

      // 不存在的定义必须在构筑解析边界严格失败。
      session.commit('placeUnsupportedOperator', () => {
        const next = createPerlicaScenario();
        const track = next.tracks[0];
        if (track === null || track.operator === null) throw new Error('missing fixture operator');
        track.operator.operatorSlug = 'missing-operator';
        return next;
      });
      await waitFor(() => result.error.value !== null);
      expect(result.published.value).toBe(previous);
      expect(result.run.value).toBe(previous?.run ?? null);
      expect(result.stale.value).toBe(true);
      expect(result.error.value?.length ?? 0).toBeGreaterThan(0);
    } finally {
      stop();
    }
  });

  it('新模拟完成前不改动已发布快照，完成后只替换一次快照引用', async () => {
    const initial = createPerlicaScenario();
    const scenario = shallowRef<ScenarioDocument>(initial);
    const firstRun = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    const secondRun = {
      availabilityDiagnostics: [],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    let resolveSecond!: (value: typeof secondRun) => void;
    let calls = 0;
    const fakeService = {
      simulate: async () => {
        calls += 1;
        if (calls === 1) return firstRun;
        return new Promise<typeof secondRun>(resolve => {
          resolveSecond = resolve;
        });
      },
    } as unknown as EditorSimulation;
    let result!: UseScenarioSimulationResult;
    const scope = effectScope();
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService, debounceMs: 0 });
    });
    try {
      await waitFor(() => result.published.value !== null);
      const firstSnapshot = result.published.value;

      scenario.value = withDuration(initial, 301);
      await waitFor(() => calls === 2);
      expect(result.running.value).toBe(true);
      expect(result.stale.value).toBe(true);
      expect(result.published.value).toBe(firstSnapshot);
      expect(result.run.value).toBe(firstRun);

      resolveSecond(secondRun);
      await waitFor(() => result.published.value !== firstSnapshot);
      expect(result.published.value).toEqual({ scenario: scenario.value, run: secondRun });
      expect(result.run.value).toBe(secondRun);
      expect(result.stale.value).toBe(false);
    } finally {
      scope.stop();
    }
  });

  it('新模拟完成前保留上一份完整诊断，完成后再整体替换', async () => {
    const initial = createPerlicaScenario();
    const fakeRun = {
      receiptHistory: historyOf([]),
      availabilityDiagnostics: [
        {
          frame: 1,
          sourceId: 'track:0',
          skillId: 'chr_0004_pelica_plunging_attack_end',
          reasons: ['resourceUnavailable' as const],
          receiptSequences: [0],
        },
      ],
      executionDiagnostics: [],
      comboWindowDiagnostics: [],
    };
    const fakeService = {
      simulate: async () => fakeRun,
    } as unknown as EditorSimulation;
    const session = createScenarioEditorSession(initial);
    const scenario = shallowRef<ScenarioDocument>(initial);
    session.subscribe(snapshot => {
      scenario.value = snapshot.scenario;
    });
    let result!: UseScenarioSimulationResult;
    const scope = effectScope();
    scope.run(() => {
      result = useScenarioSimulation({ scenario, service: fakeService, debounceMs: 0 });
    });
    try {
      session.commit(
        'placeSkillGroup',
        current =>
          placeSkillGroup({
            scenario: current,
            trackIndex: 0,
            operator: perlica,
            skillGroupKey: 'plungingAttack',
            startFrame: 1,
            ids: { allocate: kind => `${kind}:1` },
          }).scenario,
      );
      await waitFor(() => result.diagnosticsByCastId.value.size > 0);

      const cast = session.snapshot.scenario.tracks[0]?.skillCasts[0];
      const castId = cast?.id ?? 'missing';
      expect(result.diagnosticsByCastId.value.get(castId)).toEqual(['resourceUnavailable']);
      const previous = result.published.value;
      scenario.value = withDuration(scenario.value, 301);
      // 警告与其他模拟组件一起保留，避免等待期间消失后又出现。
      expect(result.stale.value).toBe(true);
      expect(result.diagnosticsByCastId.value.get(castId)).toEqual(['resourceUnavailable']);
      expect(result.published.value).toBe(previous);
    } finally {
      scope.stop();
    }
  });
});
