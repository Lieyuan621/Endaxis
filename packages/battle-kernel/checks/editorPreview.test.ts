import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { EditorSimulation } from '../../../src/application/simulation/editorSimulation';
import { ScenarioGameDataSelection } from '../../../src/application/simulation/scenarioSimulationGameData';
import type { ScenarioSimulationPerformanceSample } from '../../../src/application/simulation/editorSimulation';
import { mingheThunderScenario } from '../../../src/application/simulation/testSupport/combatCallbackScenarios';
import { createReceiptPrefixLookup } from '../../../src/core/combat/receipt/combatReceiptHistory';
import type { GameDataRepository } from '../../../src/core/game-data/gameDataRepository';
import { createEmptyScenario } from '../../../src/core/project/createProject';
import type { ScenarioDocument } from '../../../src/core/project/schema';
import { createGameDataRepository } from '../../../src/data/createGameDataRepository';
import { createProjectGameDataRepository } from '../../../src/data/projectGameDataRepository';
import { IndependentBattle } from '../bridge/battle.mjs';
import { encodeTimeline } from '../bridge/codec.mjs';
import {
  compileTimelineReplacement,
  type PreviewProgram,
} from '../../../src/application/simulation/battlePreview';
import { prepareEditableBattle } from '../bridge/plan.mjs';

let module: WebAssembly.Module;
let repository: GameDataRepository;
beforeAll(async () => {
  module = new WebAssembly.Module(
    readFileSync(new URL('../compiled/battle.wasm', import.meta.url)),
  );
  repository = await createProjectGameDataRepository([{ operatorSlug: 'minghe' }]);
});

function editor(source: ScenarioDocument) {
  // 与正式 Worker 一样，只拿本次方案实际引用的定义。
  const data = new ScenarioGameDataSelection(source).capture(repository);
  const workerRepository = createGameDataRepository(structuredClone(data));
  let clock = 0;
  const service = new EditorSimulation(workerRepository, module, () => (clock += 30));
  const samples: ScenarioSimulationPerformanceSample[] = [];
  service.subscribePerformance(sample => samples.push(sample));
  let previous: ReturnType<typeof createReceiptPrefixLookup> | undefined;
  const check = async (scenario: ScenarioDocument, end = scenario.battle.durationFrames) => {
    const actual = await service.simulate(structuredClone(scenario), end);
    const expected = await new EditorSimulation(workerRepository, module).simulate(scenario, end);
    const { receiptHistory: history, ...result } = actual;
    const { receiptHistory: expectedHistory, ...other } = expected;
    expect(result).toStrictEqual(other);
    expect(history.toArray()).toStrictEqual(expectedHistory.toArray());
    const prefix = previous?.(history) ?? 0;
    previous = createReceiptPrefixLookup(history);
    return { prefix, resumed: samples.at(-1)?.resumedFromFrame };
  };
  return { service, check };
}

describe('Wasm 编辑器预览', () => {
  it('后台交付程序后仍能重跑，主线程按新帧和标记独立推进，构筑不匹配时重新编译', async () => {
    const scenario = mingheThunderScenario(repository);
    const end = scenario.battle.durationFrames;
    const { service: worker } = editor(scenario);
    const local = new EditorSimulation(repository, module);
    const samples: ScenarioSimulationPerformanceSample[] = [];
    worker.subscribePerformance(sample => samples.push(sample));
    local.subscribePerformance(sample => samples.push(sample));
    try {
      let prepared: PreviewProgram | undefined;
      await worker.simulate(structuredClone(scenario), end, undefined, {
        onCompiled: program => {
          prepared = structuredClone(program, { transfer: [program.plan.data.buffer] });
        },
      });
      expect(prepared).toBeDefined();
      const track = scenario.tracks[0]!;
      track.skillCasts[3]!.placement = { startFrame: 472 };
      const moved = await worker.simulate(scenario, end, undefined, { fromStart: true });
      expect(samples.at(-1)).toMatchObject({ compiledProgram: false, resumedFromFrame: null });
      const drag = await local.simulate(scenario, end, undefined, { prepared });
      expect(samples.at(-1)?.compiledProgram).toBe(false);
      expect(drag.receiptHistory.toArray()).toEqual(moved.receiptHistory.toArray());
      scenario.markers.push({
        id: 'dash',
        kind: 'dodge',
        mode: { kind: 'dodge' },
        direction: 'forward',
        owner: { scope: 'operator', trackId: track.id },
        frame: 420,
      });
      const marked = await local.simulate(scenario, end);
      expect(samples.at(-1)?.compiledProgram).toBe(false);
      const reference = await worker.simulate(scenario, end);
      expect(marked.receiptHistory.toArray()).toEqual(reference.receiptHistory.toArray());
      scenario.battle.resourceRules.initialSp -= 1;
      await local.simulate(scenario, end, undefined, { prepared });
      expect(samples.at(-1)?.compiledProgram).toBe(true);
    } finally {
      worker.clearCache();
      local.clearCache();
    }
  });

  it.each(['expected', 'sampled'] as const)(
    '重复移动不同技能，回退和延长终止线后保留公共回执前缀（%s）',
    async mode => {
      const scenario = mingheThunderScenario(repository);
      scenario.battle.random = { mode, globalSeed: 123 };
      const { check, service } = editor(scenario);
      const casts = scenario.tracks[0]!.skillCasts;
      try {
        expect(await check(scenario)).toEqual({ prefix: 0, resumed: null });
        casts[3]!.placement = { startFrame: 472 };
        const moved = await check(scenario);
        expect(moved.resumed).toBe(209);
        expect(moved.prefix).toBeGreaterThan(0);
        casts[2]!.placement = { startFrame: 256 };
        expect((await check(scenario)).resumed).toBe(209);
        expect((await check(scenario, 150)).resumed).toBe(89);
        expect((await check(scenario, 0)).resumed).toBeNull();
        expect((await check(scenario)).resumed).toBe(209);
        // 同帧及跨越已提交的输入。比较完整回执，包含来源和诊断。
        casts[3]!.placement = { startFrame: 120 };
        expect((await check(scenario)).resumed).toBe(89);
        casts[3]!.placement = { startFrame: 1 };
        expect((await check(scenario)).resumed).toBeNull();
        service.clearCache();
        expect(await check(scenario)).toEqual({ prefix: 0, resumed: null });
      } finally {
        service.clearCache();
      }
    },
  );

  it('禁用组头后仍按组头移动，变更标记和组关系保留有效前缀，构筑改变时清空', async () => {
    const scenario = mingheThunderScenario(repository);
    const { check, service } = editor(scenario);
    const track = scenario.tracks[0]!;
    const casts = track.skillCasts;
    casts[2]!.presentation = { disabled: true };
    casts[3]!.placement = { afterCastId: casts[2]!.id };
    casts[2]!.placement = { startFrame: 550 };
    try {
      await check(scenario);
      casts[2]!.placement = { startFrame: 520 };
      expect((await check(scenario)).resumed).toBe(450);
      scenario.markers.push({
        id: 'dodge',
        kind: 'dodge',
        frame: 420,
        direction: 'forward',
        mode: { kind: 'dodge' },
        owner: { scope: 'operator', trackId: track.id },
      });
      expect((await check(scenario)).resumed).toBeNull();
      scenario.markers.length = 0;
      casts[3]!.placement = { startFrame: 475 };
      expect((await check(scenario)).resumed).toBe(389);
      casts.splice(2, 1);
      expect((await check(scenario)).resumed).toBe(389);
      scenario.battle.resourceRules.initialSp -= 1;
      expect((await check(scenario)).resumed).toBeNull();
    } finally {
      service.clearCache();
    }
  });

  it('已登记的连段和延迟引爆跨过增删、改组、改随机种子的编辑，派生施法仍归属原技能', async () => {
    const scenario = mingheThunderScenario(repository);
    const { check, service } = editor(scenario);
    const track = scenario.tracks[0]!;
    const casts = track.skillCasts;
    scenario.battle.random = { mode: 'sampled', globalSeed: 72 };
    try {
      await check(scenario);
      casts.push({ ...casts[0]!, id: 'duplicate', placement: { startFrame: 600 } });
      expect((await check(scenario)).resumed).toBe(209);
      casts[4]!.simulationInputs = { randomSeed: 23 };
      expect((await check(scenario)).resumed).toBe(569);
      casts.push({ ...casts[1]!, id: 'follow', placement: { afterCastId: 'duplicate' } });
      expect((await check(scenario)).resumed).toBe(569);
      casts[4]!.placement = { startFrame: 620 };
      expect((await check(scenario)).resumed).toBe(569);
      const owner = { scope: 'operator', trackId: track.id } as const;
      scenario.markers.push(
        { id: 'switch', kind: 'controlSwitch', owner, frame: 710 },
        { id: 'hit', kind: 'operatorHit', owner, frame: 710 },
        {
          id: 'cooldown',
          kind: 'comboCooldownControl',
          owner: { scope: 'team' },
          frame: 720,
          mode: 'ready',
        },
        {
          id: 'dash',
          kind: 'dodge',
          mode: { kind: 'perfectDodge', successDelayFrames: 3 },
          direction: 'backward',
          owner,
          frame: 738,
        },
      );
      expect((await check(scenario)).resumed).toBe(569);
      scenario.markers[3]!.frame = 765;
      expect((await check(scenario)).resumed).toBeGreaterThan(620);
      casts.splice(4);
      const removed = await check(scenario);
      expect(removed.resumed).toBeGreaterThan(0);
      expect(removed.prefix).toBeGreaterThan(0);
      expect((await check(scenario, 0)).resumed).toBeNull();
      await check(scenario);
    } finally {
      service.clearCache();
    }
  });

  it('首帧起每帧只提交最后一次切人，内核拒绝会阻塞后续操作的原始队列', () => {
    const scenario = mingheThunderScenario(repository);
    const { plan, compiler } = prepareEditableBattle(repository, scenario);
    const battle = new IndependentBattle(module, plan);
    const first = plan.initial;
    const operatorId = plan.meta.actorIds[0];
    const { timeline, casts } = compiler.compile({
      initialFrame: first,
      inputs: [],
      skillInputGroups: [],
      externalEvents: [],
      dodgeInputs: [],
      enemyTargetSwitches: [],
      operatorControl: {
        scheduledSwitches: [
          { frame: first - 1, operatorId },
          { frame: first, operatorId },
          { frame: first, operatorId: null },
          { frame: first + 2, operatorId },
        ],
      },
    });
    expect(timeline.switches).toEqual([
      { frame: first, actor: 0 },
      { frame: first + 2, actor: 1 },
    ]);
    const replace = (frames: number[]) => {
      const switches = frames.map(frame => ({ frame, actor: 1 }));
      battle.replaceFuture({ data: encodeTimeline({ ...timeline, switches }), casts });
    };
    for (const frames of [
      [first - 1, first],
      [first, first, first + 2],
      [first + 1, first],
    ]) {
      expect(() => replace(frames)).toThrow(/control switches/);
    }
    battle.replaceFuture({ data: encodeTimeline(timeline), casts });
    battle.advance(first + 2);
  });

  it('替换排程、恢复切面和重新载入后仍能展开先前发布的命中与日志', () => {
    const scenario = mingheThunderScenario(repository);
    const { plan, compiler } = prepareEditableBattle(repository, scenario);
    const battle = new IndependentBattle(module, plan, { deferDetails: true });
    battle.advance(300);
    const cut = battle.save();
    const original = battle.run().receiptHistory;
    battle.restore(cut);
    scenario.tracks[0]!.skillCasts[3]!.placement = { startFrame: 472 };
    battle.replaceFuture(compileTimelineReplacement(compiler, scenario, repository));
    const moved = battle.run().receiptHistory;
    battle.release(cut);
    const changed = prepareEditableBattle(repository, scenario).plan;
    battle.load(changed);
    battle.advance();

    const expected = new IndependentBattle(module, plan).run().receiptHistory.toArray();
    const hit = expected.find(
      e => e.frame > 300 && e.event === 'DamageApplied' && e.appliedDamageModifiers?.length,
    )!;
    expect(original.get(hit.sequence)).toStrictEqual(hit);
    expect(moved.toArray()).toStrictEqual(
      new IndependentBattle(module, changed).run().receiptHistory.toArray(),
    );
    expect(original.toArray()).toStrictEqual(expected);
  });

  it('试排只传回技能输入和诊断，重置后恢复完整战斗回执', () => {
    const scenario = mingheThunderScenario(repository);
    const { plan, compiler } = prepareEditableBattle(repository, scenario);
    const battle = new IndependentBattle(module, plan);
    const castIds = scenario.tracks[0]!.skillCasts.map(c => c.id);
    battle.replaceFuture(
      compileTimelineReplacement(compiler, scenario, repository, {
        trial: { mode: 'compact', castIds },
      }),
    );
    battle.advance();
    const inputs = battle.readHistory().toArray();
    expect(inputs.filter(e => e.event === 'SkillInputProcessed')).toHaveLength(castIds.length);
    expect(inputs.every(e => e.event.startsWith('SkillInput'))).toBe(true);
    battle.reset();
    const resultReceipts = battle.run().receiptHistory.toArray();
    expect(resultReceipts).toStrictEqual(
      new IndependentBattle(module, plan).run().receiptHistory.toArray(),
    );
    expect(resultReceipts.length).toBeGreaterThan(inputs.length);
  });

  it('拒绝改写切面之前的施法与标记，失败后仍可继续执行和恢复各自的排程', () => {
    const scenario = mingheThunderScenario(repository);
    const { plan, compiler } = prepareEditableBattle(repository, scenario);
    const battle = new IndependentBattle(module, plan);
    const replace = () =>
      battle.replaceFuture(compileTimelineReplacement(compiler, scenario, repository));
    const expected = () =>
      new IndependentBattle(module, prepareEditableBattle(repository, scenario).plan).run();
    const casts = scenario.tracks[0]!.skillCasts;
    const initial = expected();
    battle.advance(300);
    const before = battle.save();
    casts[2]!.placement = { startFrame: 241 };
    expect(replace).toThrow(RangeError);
    casts[2]!.placement = { startFrame: 240 };
    scenario.markers.push({
      id: 'past',
      kind: 'operatorHit',
      frame: 300,
      owner: { scope: 'operator', trackId: scenario.tracks[0]!.id },
    });
    expect(replace).toThrow(RangeError);
    scenario.markers.pop();
    expect(battle.run()).toStrictEqual(initial);
    battle.restore(before);
    casts.push({ ...casts[0]!, id: 'added', placement: { startFrame: 600 } });
    replace();
    battle.advance(500);
    const after = battle.save();
    expect(battle.run()).toStrictEqual(expected());
    battle.restore(before);
    expect(() => battle.retime('added', 625)).toThrow(RangeError);
    expect(battle.run()).toStrictEqual(initial);
    battle.restore(after);
    battle.retime('added', 625);
    casts.at(-1)!.placement = { startFrame: 625 };
    expect(battle.run()).toStrictEqual(expected());
    battle.release(after);
    battle.release(before);
  });

  it('未选择干员也可以打开空白方案', async () => {
    const scenario = createEmptyScenario('empty', '空白方案');
    const { check, service } = editor(scenario);
    try {
      await check(scenario);
    } finally {
      service.clearCache();
    }
  });
});
