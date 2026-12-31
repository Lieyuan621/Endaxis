import { createNodeBattle, createNodeSimulation } from './nodeSimulation';
import { gameDataRepository } from '../../data/gameDataRepository';
import { restoreAndAdvance } from './testSupport/battleFixture';

import { RECEIPT_BATCH_SIZE } from './scenarioSimulationInputs';
import { createReceiptPrefixLookup } from '../../core/combat/receipt/combatReceiptHistory';
import { createTestTrack } from '../../core/project/fixtures/track';
import {
  controlSwitchInputs,
  operatorOwner,
  markersOfKind,
} from '../../core/project/scenarioMarkers';
import { firstScenarioEnemy } from '../../core/project/level';
import { skillFixture } from '../../test/skillFixture';
import type { SkillDefinition } from '../../../packages/game-data-contract/src/skills.ts';
import { describe, expect, it, vi } from 'vitest';

import type {
  ActionGraphNode,
  ActionGraphStep,
} from '../../../packages/game-data-contract/src/actionGraph';
import { ActionGraphDefinitionRepository } from '../../core/compiler/actionGraphDefinitionRepository';
import { createGameDataRepository } from '../../data/createGameDataRepository';
import { createEmptyScenario } from '../../core/project/createProject';
import type { ScenarioDocument } from '../../core/project/schema';
import type { OperatorDefinition } from '../../core/game-data/operatorDefinition';
import type { GlobalEffectDefinition } from '../../core/game-data/globalEffectDefinition';
import { GLOBAL_EFFECT_PRESETS } from '../../data/globalEffectPresets';

import { perlica } from '../../data/operators/perlica.generated';

/** 单段调度技能夹具：整条 main 图只有一条线性链，节点由调用侧显式给出。 */
function graphFixtureSkillOf(fixture: {
  readonly key: string;
  readonly skillType: 'battleSkill';
  readonly levelSource: 'battleSkill';
  readonly timelineBlockFrames: number;
  readonly steps: readonly ActionGraphStep[];
}): SkillDefinition {
  const nodes: Record<string, ActionGraphNode> = {};
  fixture.steps.forEach((action, index) => {
    nodes[`step-${index}`] = {
      action,
      next: index + 1 < fixture.steps.length ? `step-${index + 1}` : null,
    };
  });
  return skillFixture({
    key: fixture.key,
    skillType: fixture.skillType,
    levelSource: fixture.levelSource,
    timelineBlockFrames: fixture.timelineBlockFrames,
    scheduledSequences: [
      { startFrame: 0, sequence: { $sequence: fixture.steps.length === 0 ? null : 'step-0' } },
    ],
    actionGraph: { main: { nodes }, macros: {} },
  });
}

function findSkill(operator: OperatorDefinition, key: string) {
  const skill = operator.skills.find(candidate => candidate.key === key);
  if (!skill) throw new Error(`missing skill: ${key}`);
  return skill;
}
const perlicaBattleSkill = findSkill(perlica, 'chr_0004_pelica_normal_skill');
import { commonBuffDefinitions } from '../../data/buffs/commonDefinitions';

import { placeSkillGroup } from '../editor/skillGroupPlacement';

import { type ScenarioSimulationPerformanceSample } from './editorSimulation';
import type { PreviewProgram } from './battlePreview';

function createPerlicaScenario(): ScenarioDocument {
  const scenario = createEmptyScenario('scenario:service', '服务样本');
  scenario.battle.durationFrames = 900;

  scenario.tracks[0] = createTestTrack('track:0', perlica.slug);
  return scenario;
}

function createTwoOperatorComboScenario(): {
  readonly scenario: ScenarioDocument;
  readonly attacker: OperatorDefinition;
} {
  const scenario = createPerlicaScenario();
  const attacker: OperatorDefinition = {
    ...perlica,
    slug: 'perlica-combo-test-attacker',
    // 该夹具只模拟“另一名角色的末段普攻”。若复制佩丽卡的角色级连携注册，
    // 攻击者也会按原生规则为自己打开窗口，反而不再是单一触发来源。
    comboSkillConditions: undefined,
  };
  scenario.tracks[0]!.operator!.operatorSlug = attacker.slug;
  scenario.tracks[1] = createTestTrack('track:1', perlica.slug);
  return { scenario, attacker };
}

function createService(now?: () => number) {
  return createNodeSimulation(testIndex, now);
}
const testIndex = {
  ...gameDataRepository,
  revision: 'test-definitions',
  actionPrograms: new ActionGraphDefinitionRepository(),
  getCommonDefinitionSources: () => [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
  getOperator: (slug: string) => (slug === perlica.slug ? perlica : null),
  getCommonBuffDefinitions: () => commonBuffDefinitions,
  getWeapon: () => null,
  getGear: () => null,
  getGearSet: () => null,
  getGlobalEffect: () => null,
};

describe('EditorSimulation', () => {
  it.each([true, undefined, false])(
    '自动主控只在实际输入时切换且不写入切人标记：开关=%s',
    async enabled => {
      const scenario = createPerlicaScenario();
      scenario.tracks[1] = {
        ...structuredClone(scenario.tracks[0]!),
        id: 'track:1',
        skillCasts: [],
      };
      if (enabled === undefined) delete scenario.battle.automaticControlSwitches;
      else scenario.battle.automaticControlSwitches = enabled;
      const placed = placeSkillGroup({
        scenario,
        trackIndex: 1,
        operator: perlica,
        skillGroupKey: 'plungingAttack',
        startFrame: 30,
        ids: { allocate: kind => `${kind}:auto-control` },
      }).scenario;
      const runReceipts = (await createService().simulate(placed, 90)).receiptHistory.toArray();
      expect(runReceipts.filter(entry => entry.event === 'AutomaticControlSwitched')).toEqual(
        enabled === false ? [] : [expect.objectContaining({ frame: 30, sourceId: 'track:1' })],
      );
      expect(controlSwitchInputs(placed)).toEqual([]);
    },
  );
  it('实际操作而非技能库分组决定自动切人', async () => {
    const base = createPerlicaScenario();
    base.tracks[1] = { ...structuredClone(base.tracks[0]!), id: 'track:1', skillCasts: [] };
    const scenario = placeSkillGroup({
      scenario: base,
      trackIndex: 1,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 30,
      ids: { allocate: kind => `${kind}:action-routing` },
    }).scenario;
    const cast = scenario.tracks[1]!.skillCasts[0]!;
    if (cast.source.kind !== 'operatorSkill') throw new Error('expected operator skill');
    cast.source.action = 'basicAttack';
    const resultReceipts = (await createService().simulate(scenario, 90)).receiptHistory.toArray();
    expect(resultReceipts.filter(e => e.event === 'AutomaticControlSwitched')).toEqual([
      expect.objectContaining({ frame: 30, sourceId: 'track:1' }),
    ]);
  });

  it('切面之后按完整队伍槽位查找存活干员，包含空槽', () => {
    const scenario = createPerlicaScenario();
    const skill = graphFixtureSkillOf({
      key: perlicaBattleSkill.key,
      skillType: 'battleSkill',
      levelSource: 'battleSkill',
      timelineBlockFrames: 1,
      steps: [
        {
          kind: 'findCharacterBySquadSlot',
          parameters: { slotIndex: { kind: 'constant', value: 0 }, saveToContextKey: 'member' },
        },
        {
          kind: 'findNextAliveCharacterBySquadSlot',
          parameters: { slotIndex: { kind: 'constant', value: 0 }, saveToContextKey: 'next' },
        },
      ],
    });
    scenario.tracks[0]!.skillCasts.push({
      id: 'next',
      placement: { startFrame: 12 },
      source: { kind: 'operatorSkill', skillGroupKey: 'battleSkill', skillKey: skill.key },
      customDefinition: skill,
    });
    const original = createNodeBattle(testIndex, scenario);
    original.advance(11);
    const uninterrupted = restoreAndAdvance(original, 14);
    expect(original.collectResult()).toEqual(uninterrupted);
  });

  it('自动切人身份随切面恢复，后续手动切人和完整重算一致', async () => {
    let now = 0;
    const service = createService(() => (now += 30));
    let scenario = createPerlicaScenario();
    scenario.battle.automaticControlSwitches = true;
    scenario.tracks[1] = { ...structuredClone(scenario.tracks[0]!), id: 'track:1', skillCasts: [] };
    for (const frame of [1, 210]) {
      scenario = placeSkillGroup({
        scenario,
        trackIndex: 1,
        operator: perlica,
        skillGroupKey: 'plungingAttack',
        startFrame: frame,
        ids: { allocate: kind => `${kind}:${frame}` },
      }).scenario;
    }
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
      {
        kind: 'controlSwitch' as const,
        id: 'manual',
        frame: 190,
        owner: operatorOwner(scenario, 0),
      },
    ];
    const samples: ScenarioSimulationPerformanceSample[] = [];
    service.subscribePerformance(sample => samples.push(sample));
    await service.simulate(scenario, 300);
    scenario.tracks[1]!.skillCasts[1]!.placement = { startFrame: 220 };
    const resumedReceipts = (await service.simulate(scenario, 300)).receiptHistory.toArray();
    const fullReceipts = (await createService().simulate(scenario, 300)).receiptHistory.toArray();
    expect(samples.at(-1)?.resumedFromFrame).toBe(150);
    expect(resumedReceipts).toEqual(fullReceipts);
    expect(
      resumedReceipts.filter(e => e.event === 'AutomaticControlSwitched').map(e => e.frame),
    ).toEqual([1, 220]);
    service.clearCache();
  });

  it('主线程复用后台编译结果，连续移动技能时两个会话各自从原切面恢复', async () => {
    let now = 0;
    const repository = createGameDataRepository({
      revision: 'editor-resume',
      operators: [perlica],
      commonDefinitionSources: [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
    });
    const worker = createNodeSimulation(repository, () => (now += 30));
    const local = createNodeSimulation(repository, () => (now += 30));
    const full = createNodeSimulation(repository);
    const samples: ScenarioSimulationPerformanceSample[] = [];
    worker.subscribePerformance(sample => samples.push(sample));
    local.subscribePerformance(sample => samples.push(sample));
    try {
      const scenario = placeSkillGroup({
        scenario: createPerlicaScenario(),
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'plungingAttack',
        startFrame: 210,
        ids: { allocate: kind => `${kind}:editor-resume` },
      }).scenario;
      let prepared: PreviewProgram | undefined;
      await worker.simulate(scenario, 320, undefined, {
        onCompiled: program => {
          prepared = structuredClone(program, { transfer: [program.plan.data.buffer] });
        },
      });
      await local.simulate(scenario, 300, undefined, { prepared });
      expect(samples.at(-1)).toMatchObject({ compiledProgram: false, resumedFromFrame: null });
      // 不同的终止线让两边分别在第 160、150 帧保留切面。
      for (const [service, frame] of [
        [local, 220],
        [local, 230],
        [worker, 215],
        [local, 225],
      ] as const) {
        const moved = structuredClone(scenario);
        moved.tracks[0]!.skillCasts[0]!.placement = { startFrame: frame };
        const end = service === worker ? 320 : 300;
        const actual = await service.simulate(moved, end);
        const expected = await full.simulate(moved, end, undefined, { fromStart: true });
        expect(samples.at(-1)?.resumedFromFrame).toBe(end / 2);
        const { receiptHistory: actualHistory, ...actualData } = actual;
        const { receiptHistory: expectedHistory, ...expectedData } = expected;
        expect(actualData).toEqual(expectedData);
        expect(actualHistory.toArray()).toEqual(expectedHistory.toArray());
      }
    } finally {
      worker.clearCache();
      local.clearCache();
      full.clearCache();
    }
  });

  it.each(['expected', 'sampled'] as const)('切面续算与完整重算一致：%s', async mode => {
    let now = 0;
    const incremental = createService(() => (now += 30));
    const full = createService();
    let scenario = createPerlicaScenario();
    scenario.battle.random = { mode, globalSeed: 123 };
    for (const frame of [1, 210]) {
      scenario = placeSkillGroup({
        scenario,
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'plungingAttack',
        startFrame: frame,
        ids: { allocate: kind => `${kind}:${frame}` },
      }).scenario;
    }
    const samples: ScenarioSimulationPerformanceSample[] = [];
    incremental.subscribePerformance(sample => samples.push(sample));
    const check = async (candidate: ScenarioDocument, resumed: number | null) => {
      const actual = await incremental.simulate(candidate, 300);
      const expected = await full.simulate(candidate, 300);
      const { receiptHistory: actualHistory, ...actualData } = actual;
      const { receiptHistory: expectedHistory, ...expectedData } = expected;
      expect(actualData).toEqual(expectedData);
      expect(actualHistory.toArray()).toEqual(expectedHistory.toArray());
      expect(samples.at(-1)?.resumedFromFrame).toBe(resumed);
    };
    await check(scenario, null);
    const styled = structuredClone(scenario);
    styled.tracks[0]!.skillCasts[0]!.presentation = { locked: true, color: '#cc4400' };
    await check(styled, 150);
    const moved = structuredClone(scenario);
    moved.tracks[0]!.skillCasts.at(-1)!.placement = { startFrame: 220 };
    await check(moved, 150);
    await check(scenario, 150);
    const early = structuredClone(scenario);
    early.tracks[0]!.skillCasts[0]!.placement = { startFrame: 2 };
    await check(early, null);
    const build = structuredClone(early);
    build.battle.resourceRules.initialSp -= 1;
    await check(build, null);
    incremental.clearCache();
    await check(build, null);
    incremental.clearCache();
  });

  it('跨切面的连续组和极限闪避续算一致，修改历史组会失效，闲置释放切面', async () => {
    vi.useFakeTimers();
    let now = 0;
    const service = createService(() => (now += 30));
    const samples: ScenarioSimulationPerformanceSample[] = [];
    service.subscribePerformance(sample => samples.push(sample));
    let id = 0;
    let scenario = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: 120,
      ids: { allocate: kind => `${kind}:${id++}` },
    }).scenario;
    const casts = scenario.tracks[0]!.skillCasts;
    casts.forEach((cast, index) => {
      if (index > 0) cast.placement = { afterCastId: casts[index - 1]!.id };
    });
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'dodge'),
      {
        kind: 'dodge' as const,
        id: 'dodge',
        frame: 148,
        owner: operatorOwner(scenario, 0),
        direction: 'forward',
        mode: { kind: 'perfectDodge', successDelayFrames: 5 },
      },
    ];
    const check = async (resumed: number | null) => {
      const actual = await service.simulate(scenario, 300);
      const expected = await createService().simulate(scenario, 300);
      expect(actual.receiptHistory.toArray()).toEqual(expected.receiptHistory.toArray());
      expect(actual.finalResources).toEqual(expected.finalResources);
      expect(samples.at(-1)?.resumedFromFrame).toBe(resumed);
    };
    try {
      await check(null);
      scenario = structuredClone(scenario);
      markersOfKind(scenario, 'dodge')![0]!.mode = { kind: 'perfectDodge', successDelayFrames: 6 };
      await check(150);
      scenario.tracks[0]!.skillCasts.at(-1)!.simulationInputs = { randomSeed: 42 };
      await check(null);
      await check(89);
      vi.advanceTimersByTime(15_000);
      await check(null);
    } finally {
      service.clearCache();
      vi.useRealTimers();
    }
  });

  it('负帧输入与初始切人保持完整重算语义，快轴不保留切面', async () => {
    const scenario = createPerlicaScenario();
    scenario.battle.prepFrames = 60;
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
      {
        kind: 'controlSwitch' as const,
        id: 'initial-switch',
        frame: -20,
        owner: operatorOwner(scenario, 0),
      },
    ];
    const service = createService(() => 0);
    const samples: ScenarioSimulationPerformanceSample[] = [];
    service.subscribePerformance(sample => samples.push(sample));
    const expected = await createService().simulate(scenario, 100);
    for (let i = 0; i < 2; i++) {
      const actual = await service.simulate(scenario, 100);
      expect(actual.receiptHistory.toArray()).toEqual(expected.receiptHistory.toArray());
      expect(actual.finalResources).toEqual(expected.finalResources);
      expect(samples.at(-1)).toMatchObject({ resumedFromFrame: null, compiledProgram: i === 0 });
    }

    scenario.battle.prepFrames = 19;
    for (const simulator of [createService(), service]) {
      await expect(simulator.simulate(scenario, 100)).rejects.toThrow('preparation start');
    }
  });

  it('前缀推进很快但累积了整批回执，改轴时直接复用这批回执', async () => {
    const service = createService(() => 0);
    const scenario = createPerlicaScenario();
    const track = scenario.tracks[0]!;
    const count = 40;
    scenario.battle.durationFrames = count * 60;
    track.skillCasts = Array.from({ length: count }, (_, index) => ({
      source: {
        kind: 'operatorSkill',
        skillGroupKey: 'battleSkill',
        skillKey: perlicaBattleSkill.key,
      },
      id: `batch:${index}`,
      placement: { startFrame: 60 * index + 1 },
    }));
    try {
      const first = await service.simulate(scenario, scenario.battle.durationFrames);
      const edited = structuredClone(scenario);
      edited.tracks[0]!.skillCasts.at(-1)!.placement = {
        startFrame: scenario.battle.durationFrames - 30,
      };
      const next = await service.simulate(edited, edited.battle.durationFrames);
      expect(
        createReceiptPrefixLookup(first.receiptHistory)(next.receiptHistory),
      ).toBeGreaterThanOrEqual(RECEIPT_BATCH_SIZE);
      const fullReceipts = (
        await createService().simulate(edited, edited.battle.durationFrames)
      ).receiptHistory.toArray();
      expect(next.receiptHistory.toArray()).toStrictEqual(fullReceipts);
    } finally {
      service.clearCache();
    }
  });

  it('小幅拖动复用最近的切面，越过切面时回退到较早的保存点', async () => {
    let now = 0;
    const service = createService(() => (now += 30));
    const samples: ScenarioSimulationPerformanceSample[] = [];
    service.subscribePerformance(sample => samples.push(sample));
    let scenario = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'plungingAttack',
      startFrame: 800,
      ids: { allocate: kind => `${kind}:drag` },
    }).scenario;
    scenario.battle.durationFrames = 1000;
    const check = async (frame: number, resumed: number | null) => {
      scenario = structuredClone(scenario);
      scenario.tracks[0]!.skillCasts[0]!.placement = { startFrame: frame };
      const actualReceipts = (await service.simulate(scenario, 1000)).receiptHistory.toArray();
      const expectedReceipts = (
        await createService().simulate(scenario, 1000)
      ).receiptHistory.toArray();
      expect(actualReceipts).toEqual(expectedReceipts);
      expect(samples.at(-1)?.resumedFromFrame).toBe(resumed);
    };
    try {
      await check(800, null);
      await check(801, 500); // 本次从旧中点恢复，并在 769 帧留下新切面。
      await check(802, 769);
      await check(790, 769); // 一秒余量内向左拖动，不重新保存。
      await check(740, 500); // 越过 769，仍可从 500 帧续算，在 709 帧保存。
      await check(739, 709);
    } finally {
      service.clearCache();
    }
  });

  it('终止线可以来回移动，但落在切面当帧或更早的编辑会使后续保存点失效', async () => {
    let now = 0;
    const service = createService(() => (now += 30));
    const full = createService();
    const samples: ScenarioSimulationPerformanceSample[] = [];
    service.subscribePerformance(sample => samples.push(sample));
    let scenario = createPerlicaScenario();
    for (const frame of [40, 210, 460, 690]) {
      scenario = placeSkillGroup({
        scenario,
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'plungingAttack',
        startFrame: frame,
        ids: { allocate: kind => `${kind}:${frame}` },
      }).scenario;
    }
    const check = async (end: number, resumed: number | null, lastFrame?: number) => {
      if (lastFrame !== undefined) {
        scenario = structuredClone(scenario);
        scenario.tracks[0]!.skillCasts.at(-1)!.placement = { startFrame: lastFrame };
      }
      const actual = await service.simulate(scenario, end);
      expect(samples.at(-1)?.resumedFromFrame).toBe(resumed);
      expect(actual).toEqual(await full.simulate(scenario, end));
    };
    try {
      await check(900, null); // 前段和中段分别在 179、429 帧保存。
      await check(900, 429, 830); // 追加 659。
      await check(900, 659, 835); // 799 替换 659。
      await check(740, 429);
      await check(179, 179);
      await check(100, null);
      await check(900, 799);
      await check(900, 429, 799);
      await check(200, 179, 429); // 即使改在当前终止线之后，也不能保留 429 及以后的点。
      await check(900, 179);
      await check(900, null, 179);
    } finally {
      service.clearCache();
      full.clearCache();
    }
  });

  it('恢复前后按完整编队槽位查询下一位存活干员，空位不影响后续动作', async () => {
    const graphFixtureSkill = graphFixtureSkillOf({
      key: 'service-graph-skill',
      skillType: 'battleSkill',
      levelSource: 'battleSkill',
      timelineBlockFrames: 1,
      steps: [
        {
          kind: 'findNextAliveCharacterBySquadSlot',
          parameters: { slotIndex: { kind: 'constant', value: 0 }, saveToContextKey: 'next' },
        },
        { kind: 'dealStagger', parameters: { value: 1 } },
      ],
    });
    const definition: OperatorDefinition = {
      ...perlica,
      talents: [],
      potentials: [],
      comboSkillConditions: [],
      skillGroups: [
        {
          key: 'battleSkill',
          operationType: 'battleSkill',
          skillIds: [graphFixtureSkill.key],
        },
      ],
    };
    definition.skills = [
      graphFixtureSkill,
      ...perlica.skills.filter(skill => skill.key !== graphFixtureSkill.key),
    ];
    const scenario = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: definition,
      skillGroupKey: 'battleSkill',
      startFrame: 1,
      ids: { allocate: () => 'cast:service-graph' },
    }).scenario;
    scenario.tracks[0]!.initialState.maxUltimateEnergyOverride = 100;
    const graphService = createNodeSimulation({ ...testIndex, getOperator: () => definition });
    const graph = await graphService.simulate(scenario, 4);
    const graphReceipts = graph.receiptHistory.toArray();
    expect(graphReceipts.some(entry => entry.event === 'SkillInputProcessed')).toBe(true);
    expect(graph.enemyVitals.finalPoise).toBeLessThan(graph.enemyVitals.initialPoise);
    expect((await graphService.simulate(scenario, 4)).receiptHistory.toArray()).toEqual(
      graphReceipts,
    );
    const factoryService = createNodeSimulation(
      createGameDataRepository({
        revision: 'graph-service',
        operators: [definition],
        commonDefinitionSources: [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
      }),
    );
    expect((await factoryService.simulate(scenario, 4)).enemyVitals.finalPoise).toBe(
      graph.enemyVitals.finalPoise,
    );
  });

  it('引用的全局效果与内置预设同时生效，停用保留定义且不影响同组其他效果', () => {
    const scenario = createPerlicaScenario();
    scenario.tracks[1] = { ...structuredClone(scenario.tracks[0]!), id: 'track:1' };
    const criticalEffect = (id: string): GlobalEffectDefinition => ({
      id,
      buff: {
        stackingType: 'unlimited',
        attributeModifiers: [{ attribute: 'criticalRate', slot: 'baseAddition', value: 0.2 }],
        actionGraph: { main: { nodes: {} }, macros: {} },
      },
    });
    const effects = [
      ...GLOBAL_EFFECT_PRESETS,
      criticalEffect('project:globalEffect:critical-a'),
      criticalEffect('project:globalEffect:critical-b'),
    ];
    scenario.globalConfig.effects = [
      { effectId: 'combo-cdr-50', enabled: true },
      { effectId: 'project:globalEffect:critical-a', enabled: true },
      { effectId: 'project:globalEffect:critical-b', enabled: false },
    ];
    const service = createNodeSimulation({
      ...testIndex,
      getGlobalEffect: id => effects.find(e => e.id === id) ?? null,
    });
    function check(rate: number) {
      const { operators } = service.readOpeningAttributes(scenario);
      expect(operators.size).toBe(2);
      for (const op of operators.values()) {
        expect(op.criticalRate).toBeCloseTo(rate);
        expect(op.comboSkillCooldownMultiplier).toBeCloseTo(0.5);
      }
    }
    check(0.25);
    scenario.globalConfig.effects[1]!.enabled = false;
    check(0.05);
  });
  it('全局修正经全队 Buff 生效，负帧输入前已安装，切面恢复不重复施加', () => {
    const scenario = createPerlicaScenario();
    scenario.tracks[1] = { ...structuredClone(scenario.tracks[0]!), id: 'track:1' };
    scenario.globalConfig.customBuff = {
      stackingType: 'unlimited',
      attributeModifiers: [
        { attribute: 'Atk', slot: 'baseMultiplier' as const, value: 0.2 },
        { attribute: 'criticalRate', slot: 'baseAddition' as const, value: 0.3 },
        { attribute: 'criticalDamageIncrease', slot: 'baseAddition' as const, value: 0.4 },
        {
          attribute: 'PhysicalAndSpellInflictionEnhance',
          slot: 'baseAddition' as const,
          value: 50,
        },
        { attribute: 'UltimateSpGainScalar', slot: 'baseAddition' as const, value: 0.2 },
        { attribute: 'ComboSkillCooldownScalar', slot: 'finalMultiplier' as const, value: 1 - 0.2 },
        { attribute: 'ComboSkillCooldownScalar', slot: 'finalMultiplier' as const, value: 1 - 0.2 },
      ],
    };

    const service = createService();
    const panel = service.readOpeningAttributes(scenario);
    expect(panel.operators.size).toBe(2);
    for (const [id, attributes] of panel.operators) {
      expect(attributes.criticalRate).toBeCloseTo(0.35);
      expect(attributes.criticalDamageIncrease).toBeCloseTo(0.9);
      expect(attributes.PhysicalAndSpellInflictionEnhance).toBeCloseTo(50);
      expect(attributes.UltimateSpGainScalar).toBeCloseTo(1.2);
      expect(attributes.comboSkillCooldownMultiplier).toBeCloseTo(0.64);
      expect(
        panel.operatorModifiers
          .get(id)
          ?.filter(m => m.buffId === 'scenario:custom-values' && m.attribute === 'criticalRate'),
      ).toHaveLength(1);
    }
  });

  it('在同一份回执上投影资源和技能诊断', async () => {
    const scenario = createPerlicaScenario();
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'plungingAttack',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:1` },
    }).scenario;

    const run = await createService().simulate(placed, 100);

    const damage = run.receiptHistory.toArray().find(entry => entry.event === 'DamageApplied');
    expect(damage).toBeDefined();
    // 一次下落攻击输入完成起跳与落地，不应被当成地面的普通攻击路由。
    expect(run.availabilityDiagnostics).toEqual([]);
    expect(run.executionDiagnostics).toEqual([]);
    expect(run.resourceCurves.sp.points[0]).toMatchObject({ value: run.initialResources.sp });
  });

  it('战技在附着与失衡运行时接入后可以完整执行', async () => {
    const scenario = createPerlicaScenario();
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:1` },
    }).scenario;

    const runReceipts = (await createService().simulate(placed, 60)).receiptHistory.toArray();

    expect(runReceipts.some(entry => entry.event === 'ElementalInflictionApplied')).toBe(true);
    expect(runReceipts.some(entry => entry.event === 'PoiseApplied')).toBe(true);
    expect(runReceipts.some(entry => entry.event === 'DamageApplied')).toBe(true);
  });

  it('连携技按原生公共 Buff 链施加导电并保留完整持续时间', async () => {
    const scenario = createPerlicaScenario();
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'comboSkill',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:1` },
    }).scenario;

    const run = await createService().simulate(placed, 240);
    const runReceipts = run.receiptHistory.toArray();

    const conduct = runReceipts.find(
      entry =>
        entry.event === 'BuffApplied' &&
        entry.data?.buffId === 'buff_common_pulse_pulse_conduct_triggered_do',
    );
    expect(conduct).toMatchObject({ targetId: 'enemy', data: { layers: 1 } });
    if (conduct === undefined) throw new Error('expected Perlica conduct Buff receipt');
    const finished = runReceipts.find(
      entry =>
        entry.event === 'BuffFinished' &&
        entry.data?.buffId === 'buff_common_pulse_pulse_conduct_triggered_do',
    );
    expect((finished?.frame ?? 0) - conduct.frame).toBeGreaterThanOrEqual(149);
    expect((finished?.frame ?? 0) - conduct.frame).toBeLessThanOrEqual(152);
    expect(runReceipts.some(entry => entry.event === 'DamageApplied')).toBe(true);
    expect(runReceipts.some(entry => entry.event === 'PoiseApplied')).toBe(true);
    expect(run.comboWindowDiagnostics[0]?.reasons).toEqual(['windowMissing']);
  });

  it('由队友末段普攻开启佩丽卡窗口并在后续输入中消费', async () => {
    const { scenario, attacker } = createTwoOperatorComboScenario();
    let nextId = 0;
    const ids = { allocate: (kind: string) => `${kind}:${++nextId}` };
    const withTrigger = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: attacker,
      skillGroupKey: 'basicAttack',
      skillKey: 'chr_0004_pelica_attack4',
      startFrame: 1,
      ids,
    }).scenario;
    const withCombo = placeSkillGroup({
      scenario: withTrigger,
      trackIndex: 1,
      operator: perlica,
      skillGroupKey: 'comboSkill',
      startFrame: 31,
      ids,
    }).scenario;
    const service = createNodeSimulation({
      ...testIndex,
      getOperator: slug => (slug === attacker.slug ? attacker : testIndex.getOperator(slug)),
    });

    const run = await service.simulate(withCombo, 90);
    const runReceipts = run.receiptHistory.toArray();
    const opened = runReceipts.find(entry => entry.event === 'ComboWindowOpened');
    const consumed = runReceipts.find(entry => entry.event === 'ComboWindowConsumed');

    // 第28帧发射；3米标定时延为2帧，窗口在第31帧的连携输入前开启。
    expect(opened).toMatchObject({ frame: 30, sourceId: 'track:1' });
    expect(consumed).toMatchObject({ frame: 31, sourceId: 'track:1' });
    expect(opened!.sequence).toBeLessThan(consumed!.sequence);
    expect(run.comboWindowDiagnostics).toEqual([]);
    expect(
      runReceipts.some(entry => entry.event === 'DamageApplied' && entry.sourceId === 'track:1'),
    ).toBe(true);
  });

  it('重复施加附着时打出爆发伤害', async () => {
    const scenario = createPerlicaScenario();
    const ids = { allocate: (kind: string) => `${kind}:${Math.random()}` };
    const first = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 1,
      ids,
    }).scenario;
    const second = placeSkillGroup({
      scenario: first,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 40,
      ids,
    }).scenario;
    const service = createService();
    const run = await service.simulate(second, 120);

    const bursts = run.receiptHistory
      .toArray()
      .filter(
        entry => entry.event === 'DamageApplied' && typeof entry.data?.spellBurstType === 'string',
      );
    expect(bursts.length).toBeGreaterThan(0);
    expect(bursts[0]?.data?.spellBurstType).toBe('Pulse');
    expect((bursts[0]?.data?.value ?? 0) as number).toBeGreaterThan(0);
    expect(run.finalEnemyHealth).toBeLessThan(run.enemyVitals.initialHealth);
  });

  it('每次重新模拟并发布模拟与投影耗时', async () => {
    let now = 0;
    const service = createService(() => now++);
    const samples: ScenarioSimulationPerformanceSample[] = [];
    const unsubscribe = service.subscribePerformance(sample => samples.push(sample));

    await service.simulate(createPerlicaScenario(), 30);
    await service.simulate(createPerlicaScenario(), 30);
    unsubscribe();

    expect(samples).toHaveLength(2);
    for (const sample of samples) {
      expect(sample.outcome).toBe('completed');
      expect(sample.totalMs).toBe(sample.simulationMs + sample.projectionMs);
      expect(sample.totalMs).toBeGreaterThan(0);
    }
  });
  it('拒绝已中止的请求', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      createService().simulate(createPerlicaScenario(), 30, controller.signal),
    ).rejects.toThrow('aborted');
  });

  it('回到旧场景时重新模拟且结果一致', async () => {
    const service = createService();
    const firstScenario = createPerlicaScenario();
    const first = await service.simulate(firstScenario, 30);
    const secondScenario = createPerlicaScenario();
    firstScenarioEnemy(secondScenario).enemy.editable.hp = 200000;
    const second = await service.simulate(secondScenario, 30);

    expect(second).not.toBe(first);
    expect(await service.simulate(secondScenario, 30)).not.toBe(second);

    const replayed = await service.simulate(firstScenario, 30);
    const replayedReceipts = replayed.receiptHistory.toArray();
    expect(replayed).not.toBe(first);
    expect(replayedReceipts).toEqual(first.receiptHistory.toArray());
    expect(Object.isFrozen(replayedReceipts)).toBe(true);
  });

  it.each(['expected', 'sampled'] as const)(
    '%s 模式下技能块种子隔离同轨前面新增技能的暴击取样',
    async mode => {
      const empty = createPerlicaScenario();
      empty.battle.random = { mode, globalSeed: 123 };
      empty.globalConfig.customBuff = {
        stackingType: 'unlimited',
        attributeModifiers: [
          { attribute: 'criticalRate', slot: 'baseAddition' as const, value: 0.3 },
        ],
      };
      const later = placeSkillGroup({
        scenario: empty,
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'battleSkill',
        startFrame: 180,
        ids: { allocate: kind => `${kind}:later` },
      }).scenario;
      const laterCast = later.tracks[0]!.skillCasts[0]!;
      laterCast.simulationInputs = { randomSeed: 7 };
      const withEarlier = placeSkillGroup({
        scenario: structuredClone(later),
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'battleSkill',
        startFrame: 1,
        ids: { allocate: kind => `${kind}:earlier` },
      }).scenario;
      const service = createService();
      const hits = async (scenario: ScenarioDocument) =>
        (await service.simulate(scenario, 240)).receiptHistory
          .toArray()
          .filter(
            entry =>
              entry.event === 'DamageApplied' &&
              entry.data?.castId === laterCast.id &&
              entry.producedBy?.kind === 'action',
          )
          .map(entry => ({
            stepKey: entry.data?.stepKey,
            isCritical: entry.data?.isCritical,
            criticalRate: entry.data?.criticalRate,
          }));
      const baseline = await hits(later);
      expect(baseline.length).toBeGreaterThan(0);
      expect(await hits(withEarlier)).toEqual(baseline);
    },
  );
});
