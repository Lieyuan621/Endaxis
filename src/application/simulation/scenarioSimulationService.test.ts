import { ActionExecutionTrace } from '../../core/combat/actions/actionExecutionTrace';
import { createInheritedScenario } from '../editor/scenarioInheritance';
import { inheritanceInputFrames } from './inheritanceInputFrames';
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
import { CombatAttributeSet } from '../../core/combat/attributes/combatAttributes';
import {
  placeSkillGroup,
  groupPlacedSkillSequence,
} from '../../ui/timeline/interaction/placeSkillGroup';
import { CombatInputSchedule } from './combatInputSchedule';
import { createScenarioSimulationService } from './createScenarioSimulationService';
import { createEditorSimulationService } from './editorSimulationService';
import type { CombatSkillInputPhase } from '../../core/combat/runtime/combatFrameInput';
import {
  compileFixedCombatInputSchedule,
  compileCombatInputSchedule,
} from './compileFixedCombatInputSchedule';
import {
  ScenarioSimulationService,
  type ScenarioSimulationPerformanceSample,
} from './scenarioSimulationService';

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

function createService(
  performanceNow?: () => number,
  reuseCheckpoint = false,
): ScenarioSimulationService {
  return new ScenarioSimulationService({
    reuseCheckpoint,
    index: testIndex,
    resources: {
      sharedSpGain: { baseGainEfficiency: 1 },
      spRecoveryPauseDuration: 1.5,
      ultimateEnergySystemUnlocked: true,
      normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
    },
    ...(performanceNow === undefined ? {} : { performanceNow }),
  });
}

const testIndex = {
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

describe('ScenarioSimulationService', () => {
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
      const run = await createService().simulate(placed, 90);
      expect(
        run.receiptEntries.filter(entry => entry.event === 'AutomaticControlSwitched'),
      ).toEqual(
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
    const result = await createService().simulate(scenario, 90);
    expect(result.receiptEntries.filter(e => e.event === 'AutomaticControlSwitched')).toEqual([
      expect.objectContaining({ frame: 30, sourceId: 'track:1' }),
    ]);
  });

  it('自动切人身份随切面恢复，后续手动切人和完整重算一致', async () => {
    let now = 0;
    const service = createService(() => (now += 30), true);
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
    const resumed = await service.simulate(scenario, 300);
    const full = await createService().simulate(scenario, 300);
    expect(samples.at(-1)?.resumedFromFrame).toBe(150);
    expect(resumed.receiptEntries).toEqual(full.receiptEntries);
    expect(
      resumed.receiptEntries.filter(e => e.event === 'AutomaticControlSwitched').map(e => e.frame),
    ).toEqual([1, 220]);
    service.clearCache();
  });

  it('主线程编辑服务连续移动技能时复用未改变的前缀', async () => {
    let now = 0;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => (now += 30));
    const repository = createGameDataRepository({
      revision: 'editor-resume',
      operators: [perlica],
      commonDefinitionSources: [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
    });
    const service = createEditorSimulationService(repository);
    const full = createScenarioSimulationService(repository);
    const samples: ScenarioSimulationPerformanceSample[] = [];
    service.subscribePerformance(sample => samples.push(sample));
    try {
      const scenario = placeSkillGroup({
        scenario: createPerlicaScenario(),
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'plungingAttack',
        startFrame: 210,
        ids: { allocate: kind => `${kind}:editor-resume` },
      }).scenario;
      await service.simulate(scenario, 300);
      expect(samples.at(-1)?.resumedFromFrame).toBeNull();
      for (const frame of [220, 230, 215]) {
        const moved = structuredClone(scenario);
        moved.tracks[0]!.skillCasts[0]!.placement = { startFrame: frame };
        const actual = await service.simulate(moved, 300);
        const expected = await full.simulate(moved, 300);
        expect(samples.at(-1)?.resumedFromFrame).toBe(150);
        const { receiptHistory: actualHistory, ...actualData } = actual;
        const { receiptHistory: expectedHistory, ...expectedData } = expected;
        expect(actualData).toEqual(expectedData);
        expect([...actualHistory.entries()]).toEqual([...expectedHistory.entries()]);
      }
    } finally {
      service.clearCache();
      full.clearCache();
      clock.mockRestore();
    }
  });

  it.each(['expected', 'sampled'] as const)('单切面续算与完整重算一致：%s', async mode => {
    let now = 0;
    const incremental = createService(() => (now += 30), true);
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
      expect([...actualHistory.entries()]).toEqual([...expectedHistory.entries()]);
      expect(samples.at(-1)?.resumedFromFrame).toBe(resumed);
    };
    await check(scenario, null);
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
    const service = createService(() => (now += 30), true);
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
      expect(actual.receiptEntries).toEqual(expected.receiptEntries);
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
    const service = createService(() => 0, true);
    const samples: ScenarioSimulationPerformanceSample[] = [];
    service.subscribePerformance(sample => samples.push(sample));
    const expected = await createService().simulate(scenario, 100);
    for (let i = 0; i < 2; i++) {
      const actual = await service.simulate(scenario, 100);
      expect(actual.receiptEntries).toEqual(expected.receiptEntries);
      expect(actual.finalResources).toEqual(expected.finalResources);
      expect(samples.at(-1)?.resumedFromFrame).toBeNull();
    }

    scenario.battle.prepFrames = 19;
    for (const simulator of [createService(), service]) {
      await expect(simulator.simulate(scenario, 100)).rejects.toThrow('preparation start');
    }
  });

  it('切面移到最近拖动位置之前，小幅拖动复用，越过切面重新建立', async () => {
    let now = 0;
    const service = createService(() => (now += 30), true);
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
      const actual = await service.simulate(scenario, 1000);
      const expected = await createService().simulate(scenario, 1000);
      expect(actual.receiptEntries).toEqual(expected.receiptEntries);
      expect(samples.at(-1)?.resumedFromFrame).toBe(resumed);
    };
    try {
      await check(800, null);
      await check(801, 500); // 本次从旧中点恢复，并在 769 帧留下新切面。
      await check(802, 769);
      await check(790, 769); // 一秒余量内向左拖动，不重新保存。
      await check(740, null); // 越过 769，须重算并在 709 帧保存。
      await check(739, 709);
    } finally {
      service.clearCache();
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
    const resources = {
      sharedSpGain: { baseGainEfficiency: 1 },
      spRecoveryPauseDuration: 1.5,
      ultimateEnergySystemUnlocked: true,
      normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
    };
    const graphService = new ScenarioSimulationService({
      index: { ...testIndex, getOperator: () => definition },
      resources,
    });
    const schedule = graphService.compileInputSchedule(scenario);
    expect(schedule.inputs.length).toBeGreaterThan(0);
    const graph = await graphService.simulate(scenario, 4);
    expect(graph.receiptEntries.some(entry => entry.event === 'SkillInputProcessed')).toBe(true);
    expect(graph.enemyVitals.finalPoise).toBeLessThan(graph.enemyVitals.initialPoise);
    expect((await graphService.simulate(scenario, 4)).receiptEntries).toEqual(graph.receiptEntries);
    const graphInherited = structuredClone(scenario);
    graphInherited.inheritance = { frame: 1, sourceScenarioId: 'source' };
    const inheritedGraphRun = await graphService.simulate(graphInherited, 4);
    expect(
      inheritedGraphRun.receiptEntries.some(entry => entry.event === 'SkillInputProcessed'),
    ).toBe(true);
    expect(inheritedGraphRun.enemyVitals.finalPoise).toBe(graph.enemyVitals.finalPoise);
    const factoryService = createScenarioSimulationService(
      createGameDataRepository({
        revision: 'graph-service',
        operators: [definition],
        commonDefinitionSources: [{ id: 'shared', buffDefinitions: commonBuffDefinitions }],
      }),
    );
    expect(factoryService.compileInputSchedule(scenario).inputs).toEqual(schedule.inputs);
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
    const service = new ScenarioSimulationService({
      index: {
        ...testIndex,
        getGlobalEffect: (id: string) => effects.find(effect => effect.id === id) ?? null,
      },
      resources: {
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecoveryPauseDuration: 1.5,
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
      },
    });
    const session = service.createInputCombatSession(scenario, -30);
    const check = (runtime: typeof session.runtime, rate: number) => {
      for (const operator of runtime.readState().operators.values()) {
        const attributes = new CombatAttributeSet(operator.buffs!.attributes);
        expect(attributes.get('criticalRate')).toBeCloseTo(rate);
        expect(attributes.get('ComboSkillCooldownScalar')).toBeCloseTo(0.5);
      }
    };
    check(session.runtime, 0.25);
    check(session.fork(session.runtime.save()).runtime, 0.25);
    scenario.globalConfig.effects[1]!.enabled = false;
    check(service.createInputCombatSession(scenario, -30).runtime, 0.05);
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
    const session = createService().createInputCombatSession(scenario, -30);
    const check = (runtime: typeof session.runtime) => {
      const state = runtime.readState();
      expect([...state.instances.globalBuffs.instances.values()].map(buff => buff.id)).toContain(
        'scenario:custom-values',
      );
      for (const [operatorId, operator] of state.operators) {
        const attributes = new CombatAttributeSet(operator.buffs!.attributes);
        expect(attributes.get('criticalRate')).toBeCloseTo(0.35);
        expect(attributes.get('criticalDamageIncrease')).toBeCloseTo(0.9);
        expect(attributes.get('PhysicalAndSpellInflictionEnhance')).toBeCloseTo(50);
        expect(attributes.get('UltimateSpGainScalar')).toBeCloseTo(1.2);
        expect(attributes.get('ComboSkillCooldownScalar')).toBeCloseTo(0.64);
        const panel = session.compiled.operators.find(
          item => item.operatorId === operatorId,
        )!.panel!;
        expect(attributes.getArmed('Atk')).toBeCloseTo(
          panel.attackBase!.rawValue * (1 + panel.attackBase!.baseMultiplier + 0.2) +
            panel.attackBase!.baseFinalAddition,
        );
        expect(
          [...operator.buffs!.instances.values()].filter(
            buff => buff.identity.definitionId === 'scenario:custom-values',
          ),
        ).toHaveLength(1);
      }
    };
    check(session.runtime);
    const saved = session.runtime.save();
    const branch = session.fork(saved);
    const branchSaved = branch.runtime.save();
    new CombatInputSchedule(branch, []).advanceToFrame(10);
    check(branch.runtime);
    branch.runtime.restore(branchSaved);
    check(branch.runtime);
    check(session.runtime);
  });
  it('继承切在 Dash 与成功之间，只重放历史输入，修改成功时刻可以复用同一切面', async () => {
    const base = createPerlicaScenario();
    base.battle.resourceRules.initialSp = 0;
    base.battle.resourceRules.spRecoveryPerSecond = 0;
    base.markers = [
      ...base.markers.filter(marker => marker.kind !== 'dodge'),
      {
        kind: 'dodge' as const,
        id: 'split',
        frame: 1,
        owner: operatorOwner(base, 0),
        direction: 'forward',
        mode: { kind: 'perfectDodge', successDelayFrames: 5 },
      },
    ];
    const inherited = structuredClone(base);
    inherited.inheritance = { frame: 3, sourceScenarioId: base.id };
    const service = createService();
    const resumedFrames: (number | null | undefined)[] = [];
    service.subscribePerformance(sample => resumedFrames.push(sample.resumedFromFrame));
    for (const delay of [5, 6, undefined]) {
      markersOfKind(inherited, 'dodge')![0]!.mode =
        delay === undefined
          ? { kind: 'dodge' }
          : { kind: 'perfectDodge', successDelayFrames: delay };
      const ordinary = structuredClone(inherited);
      delete ordinary.inheritance;
      const resumed = await service.simulate(inherited, 30);
      const full = await createService().simulate(ordinary, 30);
      expect(resumed.receiptEntries).toEqual(full.receiptEntries);
      expect(resumed.finalResources).toEqual(full.finalResources);
      expect(resumed.receiptEntries.filter(e => e.event === 'DashInputExecuted')).toHaveLength(1);
      expect(resumed.finalResources.sp).toBe(delay === undefined ? 0 : 7);
    }
    expect(resumedFrames).toEqual([null, 2, 2]);
  });
  it('中断当帧之前只保留连续组前缀，之后继承已中断的后缀且不补放', async () => {
    let id = 0;
    const placed = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: 0,
      ids: { allocate: kind => `${kind}:${id++}` },
    });
    const base = groupPlacedSkillSequence(placed.scenario, placed.skillCastIds);
    const casts = base.tracks[0]!.skillCasts;
    casts[1]!.presentation = { disabled: true };
    casts.push({ ...casts[0]!, id: 'interrupt', placement: { startFrame: 9 } });
    const original = await createService().simulate(base, 180);
    const resolved = inheritanceInputFrames(original.receiptEntries);
    const inherit = (frame: number) =>
      createInheritedScenario(base, {
        id: 'next',
        name: 'next',
        frame,
        resolveSkillFrame: (_, id, anchor) => resolved(id, anchor),
      });
    expect(inherit(9).tracks[0]!.skillCasts.map(c => c.id)).toEqual(
      placed.skillCastIds.slice(0, 2),
    );
    const replay = await createService().simulate(inherit(10), 180);
    expect(replay.receiptEntries.filter(e => e.event === 'SkillInputGroupBlocked')).toHaveLength(1);
    expect(replay.receiptEntries).toEqual(original.receiptEntries);
  });
  it('负帧连续组历史从原初始化帧重放，继承后回执与资源一致', async () => {
    let identity = 0;
    const base = createPerlicaScenario();
    base.battle.prepFrames = 300;
    const placed = placeSkillGroup({
      scenario: base,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: -180,
      ids: { allocate: kind => `${kind}:negative:${identity++}` },
    });
    const grouped = groupPlacedSkillSequence(placed.scenario, placed.skillCastIds);
    const inherited = structuredClone(grouped);
    inherited.inheritance = { frame: 180, sourceScenarioId: 'missing' };
    const ordinary = await createService().simulate(grouped, 240);
    const replayed = await createService().simulate(inherited, 240);
    expect(
      ordinary.receiptEntries.some(
        entry => entry.event === 'SkillInputProcessed' && entry.frame < 0,
      ),
    ).toBe(true);
    expect(replayed.receiptEntries).toEqual(ordinary.receiptEntries);
    expect(replayed.finalResources).toEqual(ordinary.finalResources);
    inherited.battle.simulationRange = { startFrame: 180, endFrame: 240 };
    const diagnosed = createService().diagnoseExecution(
      inherited,
      new ActionExecutionTrace(placed.skillCastIds[0]!),
    );
    expect(diagnosed.receiptEntries).toEqual(ordinary.receiptEntries);
    expect(diagnosed.finalResources).toEqual(ordinary.finalResources);
  });
  it.each(['continuation', 'compact'] as const)(
    '继承后的 %s 规划复用前缀且与普通规划一致',
    async mode => {
      let identity = 0;
      const placed = placeSkillGroup({
        scenario: createPerlicaScenario(),
        trackIndex: 0,
        operator: perlica,
        skillGroupKey: 'basicAttack',
        startFrame: 90,
        ids: { allocate: kind => `${kind}:${identity++}` },
      });
      const inherited = structuredClone(placed.scenario);
      inherited.inheritance = { frame: 60, sourceScenarioId: 'missing' };
      const service = createService();
      const create = vi.spyOn(service, 'createInputCombatSession');
      const ordinary = await createService().planSkillChain(
        placed.scenario,
        placed.skillCastIds,
        600,
        undefined,
        mode,
      );
      const planned = await service.planSkillChain(
        inherited,
        placed.skillCastIds,
        600,
        undefined,
        mode,
      );
      expect(planned.status).toBe('planned');
      expect(ordinary.status).toBe('planned');
      if (planned.status !== 'planned' || ordinary.status !== 'planned')
        throw new Error('planning failed');
      expect(planned.scenario.tracks).toEqual(ordinary.scenario.tracks);
      expect(planned.run.receiptEntries).toEqual(ordinary.run.receiptEntries);
      expect(create).toHaveBeenCalledTimes(1);
    },
  );
  it('继承续跑与完整重放一致，修改后缀只恢复前缀，清空缓存后才重建', async () => {
    const base = createPerlicaScenario();
    const first = placeSkillGroup({
      scenario: base,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:history` },
    });
    const second = placeSkillGroup({
      scenario: first.scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 180,
      ids: { allocate: kind => `${kind}:future` },
    });
    const inherited = structuredClone(second.scenario);
    inherited.inheritance = { frame: 60, sourceScenarioId: 'missing' };
    const service = createService();
    const create = vi.spyOn(service, 'createInputCombatSession');
    const full = await createService().simulate(second.scenario, 240);
    const restored = await service.simulate(inherited, 240);
    expect(restored.receiptEntries).toEqual(full.receiptEntries);
    expect(restored.finalResources).toEqual(full.finalResources);
    expect(create).toHaveBeenCalledTimes(1);
    const changed = structuredClone(inherited);
    changed.tracks[0]!.skillCasts.find(cast => cast.id === second.skillCastIds[0])!.placement = {
      startFrame: 200,
    };
    const next = await service.simulate(changed, 260);
    const ordinary = structuredClone(changed);
    delete ordinary.inheritance;
    expect(next.receiptEntries).toEqual(
      (await createService().simulate(ordinary, 260)).receiptEntries,
    );
    expect(create).toHaveBeenCalledTimes(1);
    const restyled = structuredClone(changed);
    restyled.tracks[0]!.skillCasts.find(cast => cast.id === first.skillCastIds[0])!.presentation = {
      color: '#abcdef',
      locked: true,
    };
    expect((await service.simulate(restyled, 260)).receiptEntries).toEqual(next.receiptEntries);
    expect(create).toHaveBeenCalledTimes(1);
    service.clearCache();
    await service.simulate(changed, 260);
    expect(create).toHaveBeenCalledTimes(2);
  });

  it('继承首帧输入不重复、不遗漏，并拒绝跨边界的未提交连续成员', async () => {
    let identity = 0;
    const placed = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: 0,
      ids: { allocate: kind => `${kind}:first:${identity++}` },
    });
    const inherited = structuredClone(placed.scenario);
    inherited.inheritance = { frame: 0, sourceScenarioId: 'missing' };
    expect((await createService().simulate(inherited, 120)).receiptEntries).toEqual(
      (await createService().simulate(placed.scenario, 120)).receiptEntries,
    );
    inherited.inheritance.frame = 1;
    const group = groupPlacedSkillSequence(inherited, placed.skillCastIds);
    expect(placed.skillCastIds.length).toBeGreaterThan(1);
    await expect(createService().simulate(group, 120)).rejects.toThrow('crosses');
  });

  it('排程回调只能在当前输入阶段提交，不能保留端口或改写其他帧', () => {
    const session = createService().createInputCombatSession(createPerlicaScenario());
    let retained: CombatSkillInputPhase | undefined;
    session.runtime.applyInitialInput({
      skills: phase => {
        retained = phase;
        expect(() =>
          phase.submit({ frame: 1, operatorId: 'track:0', skillId: 'basicAttack1' }, 1),
        ).toThrow('current frame input phase');
      },
    });
    expect(() =>
      retained!.canContinue({ frame: 0, operatorId: 'track:0', skillId: 'basicAttack1' }),
    ).toThrow('current frame input phase');
    expect(session.runtime.readReceipts(undefined, new Set(['SkillStarted'])).entries).toEqual([]);
  });

  it('逐帧会话不预装后续自定义技能，并在输入提交时按同一释放身份执行', () => {
    const placed = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:custom` },
    }).scenario;
    const cast = placed.tracks[0]!.skillCasts[0]!;
    cast.customDefinition = {
      ...perlicaBattleSkill,
      timelineBlockFrames: 1,
      naturalDurationFrames: 1,
      scheduledSequences: [],
    };
    const service = createService();
    const session = service.createInputCombatSession(placed);
    const schedule = service.compileInputSchedule(placed);
    expect(() => service.compileFixedInputs(placed)).toThrow(
      'custom skill definitions require a compiled input schedule',
    );
    expect(schedule.customSkillPrograms[0]?.program.timelineBlockFrames).toBe(1);
    expect(session.compiled.operators[0]!.skillCasts).toBeUndefined();

    const driver = new CombatInputSchedule(
      session,
      schedule.inputs,
      schedule.groups,
      schedule.customSkillPrograms,
    );
    driver.advanceToFrame(3);
    expect(
      session.runtime
        .readHistory()
        .toArray()
        .some(entry => entry.event === 'SkillStarted' && entry.data?.castId === cast.id),
    ).toBe(true);
  });

  it('同一保存点可用同一释放 ID 试验不同自定义定义，分支互不污染', () => {
    const base = createPerlicaScenario();
    const first = placeSkillGroup({
      scenario: base,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:candidate` },
    });
    const second = placeSkillGroup({
      scenario: first.scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'plungingAttack',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:after-candidate` },
    });
    const placed = groupPlacedSkillSequence(second.scenario, [
      ...first.skillCastIds,
      ...second.skillCastIds,
    ]);
    const cast = placed.tracks[0]!.skillCasts[0]!;
    const followingCastId = second.skillCastIds[0]!;
    const short = structuredClone(placed);
    short.tracks[0]!.skillCasts[0]!.customDefinition = {
      ...perlicaBattleSkill,
      timelineBlockFrames: 0,
      costs: [],
      scheduledSequences: [],
    };
    const long = structuredClone(placed);
    long.tracks[0]!.skillCasts[0]!.customDefinition = {
      ...perlicaBattleSkill,
      timelineBlockFrames: perlicaBattleSkill.timelineBlockFrames,
      costs: [],
      scheduledSequences: [],
    };
    const service = createService();
    const parent = new CombatInputSchedule(service.createInputCombatSession(base), []);
    const saved = parent.save();
    const shortSchedule = service.compileInputSchedule(short);
    const longSchedule = service.compileInputSchedule(long);
    expect(shortSchedule.inputs[0]!.skills![0]!.castId).toBe(cast.id);
    expect(longSchedule.inputs[0]!.skills![0]!.castId).toBe(cast.id);

    const branch = (schedule: ReturnType<ScenarioSimulationService['compileInputSchedule']>) =>
      saved.replaceFuture(schedule.inputs, schedule.groups, schedule.customSkillPrograms);
    const shortBranch = branch(shortSchedule);
    const longBranch = branch(longSchedule);
    const shortRetry = branch(shortSchedule);
    shortBranch.advanceToFrame(3);
    const afterCustomInput = shortBranch.save();
    const restoredShortBranch = afterCustomInput.fork();
    shortBranch.advanceToFrame(40);
    restoredShortBranch.advanceToFrame(40);
    longBranch.advanceToFrame(40);
    shortRetry.advanceToFrame(40);
    const followingInputFrame = (driver: CombatInputSchedule) =>
      driver.session.runtime
        .readHistory()
        .toArray()
        .find(
          entry => entry.event === 'SkillInputProcessed' && entry.data?.castId === followingCastId,
        )!.frame;
    expect(followingInputFrame(shortBranch)).toBeLessThan(followingInputFrame(longBranch));
    expect(restoredShortBranch.session.runtime.readState()).toEqual(
      shortBranch.session.runtime.readState(),
    );
    expect(shortRetry.session.runtime.readState()).toEqual(shortBranch.session.runtime.readState());
    expect(parent.session.runtime.readState().shared.clock.frame).toBe(0);
  });

  it('接续规划在首段后分支，后续输入帧与原排程一致', () => {
    let id = 0;
    const placed = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:plan:${id++}` },
    });
    const service = createService();
    for (const cast of placed.scenario.tracks[0]!.skillCasts.slice(1))
      cast.placement.startFrame = 500;
    const plan = service.compileInputSchedule(placed.scenario);
    const saved = new CombatInputSchedule(
      service.createInputCombatSession(placed.scenario),
      [],
    ).save();
    const current = saved.replaceFuture(plan.inputs, [], [], {
      mode: 'continuation',
      castIds: placed.skillCastIds,
    });
    current.advanceToFrame(2);
    const checkpoint = current.save();
    current.advanceToFrame(300);
    const branch = checkpoint.fork();
    branch.advanceToFrame(300);
    const starts = (driver: CombatInputSchedule) =>
      driver.session.runtime
        .readReceipts(undefined, new Set(['SkillInputProcessed']))
        .entries.map(entry => entry.frame);
    expect(starts(current)).toHaveLength(placed.skillCastIds.length);
    expect(starts(branch)).toEqual(starts(current));
  });

  it('外部连续组在截面恢复后沿实际边界接续，与正常排程投影一致', () => {
    let id = 0;
    const placed = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:group:${id++}` },
    });
    const scenario = groupPlacedSkillSequence(placed.scenario, placed.skillCastIds);
    const schedule = compileCombatInputSchedule(scenario, testIndex);
    expect(schedule.groups.length).toBeGreaterThan(0);
    const service = createService();
    const driver = new CombatInputSchedule(
      service.createInputCombatSession(scenario),
      schedule.inputs,
      schedule.groups,
    );
    driver.advanceToFrame(2);
    const saved = driver.save();
    const branch = saved.fork();
    driver.advanceToFrame(300);
    branch.advanceToFrame(300);
    expect(branch.session.runtime.readState()).toEqual(driver.session.runtime.readState());
    const scheduled = service.createCombatSession(scenario, 300);
    scheduled.advanceToFrame(300);
    expect(branch.session.collectResult()).toEqual(scheduled.collectResult());
    expect(
      branch.session.runtime.readReceipts(undefined, new Set(['SkillStarted'])).entries.length,
    ).toBeGreaterThan(1);
  });

  it('重新指定保存点后的输入时撤销未开始组，并保留已经启动的组及其游标', () => {
    let id = 0;
    const first = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:active:${id++}` },
    });
    let scenario = groupPlacedSkillSequence(first.scenario, first.skillCastIds);
    const future = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: 180,
      ids: { allocate: kind => `${kind}:future:${id++}` },
    });
    scenario = groupPlacedSkillSequence(future.scenario, future.skillCastIds);
    const schedule = compileCombatInputSchedule(scenario, testIndex);
    const driver = new CombatInputSchedule(
      createService().createInputCombatSession(scenario),
      schedule.inputs,
      schedule.groups,
    );
    driver.advanceToFrame(2);
    const saved = driver.save();
    const withoutPendingInputs = saved.replaceFuture([]);

    driver.advanceToFrame(500);
    withoutPendingInputs.advanceToFrame(500);
    const parentStarts = driver.session.runtime
      .readHistory()
      .toArray()
      .filter(entry => entry.event === 'SkillStarted')
      .map(entry => entry.data?.castId);
    const branchStarts = withoutPendingInputs.session.runtime
      .readHistory()
      .toArray()
      .filter(entry => entry.event === 'SkillStarted')
      .map(entry => entry.data?.castId);
    expect(branchStarts).toEqual(expect.arrayContaining([...first.skillCastIds]));
    expect(branchStarts.some(castId => future.skillCastIds.includes(String(castId)))).toBe(false);
    expect(parentStarts.some(castId => future.skillCastIds.includes(String(castId)))).toBe(true);
  });

  it('替换尚未提交的固定输入时允许复用原 castId', () => {
    const placed = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 180,
      ids: { allocate: kind => `${kind}:replace` },
    }).scenario;
    const originalCastId = placed.tracks[0]!.skillCasts[0]!.id;
    const service = createService();
    const schedule = compileCombatInputSchedule(placed, testIndex);
    const driver = new CombatInputSchedule(
      service.createInputCombatSession(placed),
      schedule.inputs,
      schedule.groups,
    );
    const saved = driver.save();
    const replacement = saved.replaceFuture([
      {
        frame: 10,
        skills: [
          {
            operatorId: 'track:0',
            skillId: 'chr_0004_pelica_plunging_attack_end',
            castId: originalCastId,
            declarationOrder: 0,
          },
        ],
      },
    ]);
    replacement.advanceToFrame(20);
    expect(
      replacement.session.runtime
        .readHistory()
        .toArray()
        .find(entry => entry.event === 'SkillStarted' && entry.data?.castId === originalCastId)
        ?.data?.skillId,
    ).toBe('chr_0004_pelica_plunging_attack_end');
    expect(driver.session.runtime.readState().shared.clock.frame).toBe(0);
  });

  it.each(['empty', 'fixed', 'group'] as const)(
    '截面后新增连续组，保留 %s 进度且候选不污染父分支',
    prefixKind => {
      let id = 0;
      const place = (scenario: ScenarioDocument, startFrame: number) => {
        const placed = placeSkillGroup({
          scenario,
          trackIndex: 0,
          operator: perlica,
          skillGroupKey: 'basicAttack',
          startFrame,
          ids: { allocate: kind => `${kind}:added:${id++}` },
        });
        return groupPlacedSkillSequence(placed.scenario, placed.skillCastIds);
      };
      const prefix =
        prefixKind === 'group' ? place(createPerlicaScenario(), 1) : createPerlicaScenario();
      if (prefixKind === 'fixed') {
        prefix.tracks[0]!.skillCasts = placeSkillGroup({
          scenario: prefix,
          trackIndex: 0,
          operator: perlica,
          skillGroupKey: 'plungingAttack',
          startFrame: 1,
          ids: { allocate: kind => `${kind}:prefix` },
        }).scenario.tracks[0]!.skillCasts;
      }
      const service = createService();
      const schedule = compileCombatInputSchedule(prefix, testIndex);
      const driver = new CombatInputSchedule(
        service.createInputCombatSession(prefix),
        schedule.inputs,
        schedule.groups,
      );
      driver.advanceToFrame(2);
      const saved = driver.save();
      const before = driver.session.runtime.readState();
      const candidate = place(prefix, 180);
      candidate.markers = [
        ...candidate.markers.filter(marker => marker.kind !== 'controlSwitch'),
        {
          kind: 'controlSwitch' as const,
          id: 'switch',
          frame: 180,
          owner: operatorOwner(candidate, 0),
        },
      ];
      candidate.markers = [
        ...candidate.markers.filter(marker => marker.kind !== 'comboCooldownControl'),
        {
          kind: 'comboCooldownControl' as const,
          id: 'weakness',
          frame: 180,
          owner: { scope: 'team' as const },
          mode: 'cooldown',
        },
      ];
      const planned = compileCombatInputSchedule(candidate, testIndex);
      const additions = planned.inputs.filter(input => input.frame >= 180);
      const groups = planned.groups.slice(schedule.groups.length);
      expect(() => saved.fork([{ frame: 2 }])).toThrow('saved input boundary');
      const branch = saved.fork(additions, groups);
      branch.advanceToFrame(500);
      const reference = service.createCombatSession(candidate, 500);
      reference.advanceToFrame(500);
      expect(branch.session.collectResult()).toEqual(reference.collectResult());
      expect(driver.session.runtime.readState()).toEqual(before);
      const retry = saved.fork(additions, groups);
      retry.advanceToFrame(500);
      expect(retry.session.runtime.readState()).toEqual(branch.session.runtime.readState());
    },
  );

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

    const damage = run.receiptEntries.find(entry => entry.event === 'DamageApplied');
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

    const run = await createService().simulate(placed, 60);

    expect(run.receiptEntries.some(entry => entry.event === 'ElementalInflictionApplied')).toBe(
      true,
    );
    expect(run.receiptEntries.some(entry => entry.event === 'PoiseApplied')).toBe(true);
    expect(run.receiptEntries.some(entry => entry.event === 'DamageApplied')).toBe(true);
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

    const conduct = run.receiptEntries.find(
      entry =>
        entry.event === 'BuffApplied' &&
        entry.data?.buffId === 'buff_common_pulse_pulse_conduct_triggered_do',
    );
    expect(conduct).toMatchObject({ targetId: 'enemy', data: { layers: 1 } });
    if (conduct === undefined) throw new Error('expected Perlica conduct Buff receipt');
    const finished = run.receiptEntries.find(
      entry =>
        entry.event === 'BuffFinished' &&
        entry.data?.buffId === 'buff_common_pulse_pulse_conduct_triggered_do',
    );
    expect((finished?.frame ?? 0) - conduct.frame).toBeGreaterThanOrEqual(149);
    expect((finished?.frame ?? 0) - conduct.frame).toBeLessThanOrEqual(152);
    expect(run.receiptEntries.some(entry => entry.event === 'DamageApplied')).toBe(true);
    expect(run.receiptEntries.some(entry => entry.event === 'PoiseApplied')).toBe(true);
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
    const service = new ScenarioSimulationService({
      index: {
        actionPrograms: new ActionGraphDefinitionRepository(),
        getCommonDefinitionSources: () => [
          { id: 'shared', buffDefinitions: commonBuffDefinitions },
        ],
        getOperator: slug =>
          slug === attacker.slug ? attacker : slug === perlica.slug ? perlica : null,
        getWeapon: () => null,
        getGear: () => null,
        getGearSet: () => null,
        getGlobalEffect: () => null,
        getCommonBuffDefinitions: () => commonBuffDefinitions,
      },
      resources: {
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecoveryPauseDuration: 1.5,
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
      },
    });

    const run = await service.simulate(withCombo, 90);
    const opened = run.receiptEntries.find(entry => entry.event === 'ComboWindowOpened');
    const consumed = run.receiptEntries.find(entry => entry.event === 'ComboWindowConsumed');

    // 第28帧发射；3米标定时延为2帧，窗口在第31帧的连携输入前开启。
    expect(opened).toMatchObject({ frame: 30, sourceId: 'track:1' });
    expect(consumed).toMatchObject({ frame: 31, sourceId: 'track:1' });
    expect(opened!.sequence).toBeLessThan(consumed!.sequence);
    expect(run.comboWindowDiagnostics).toEqual([]);
    expect(
      run.receiptEntries.some(
        entry => entry.event === 'DamageApplied' && entry.sourceId === 'track:1',
      ),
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
    const service = new ScenarioSimulationService({
      index: {
        actionPrograms: new ActionGraphDefinitionRepository(),
        getCommonDefinitionSources: () => [
          { id: 'shared', buffDefinitions: commonBuffDefinitions },
        ],
        getOperator: (slug: string) => (slug === perlica.slug ? perlica : null),
        getWeapon: () => null,
        getGear: () => null,
        getGearSet: () => null,
        getGlobalEffect: () => null,
      },
      resources: {
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecoveryPauseDuration: 1.5,
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
      },
      spellInflictionSettings: {
        schemaVersion: 1,
        revision: 'test',
        data: [
          {
            key: '法术爆发伤害倍率',
            values: [1.5, 2, 2.5, 3],
            enhanceFormulaKey: '',
          },
        ],
        enhanceFormulas: [],
      },
    });

    const run = await service.simulate(second, 120);

    const bursts = run.receiptEntries.filter(
      entry => entry.event === 'DamageApplied' && typeof entry.data?.spellBurstType === 'string',
    );
    expect(bursts.length).toBeGreaterThan(0);
    expect(bursts[0]?.data?.spellBurstType).toBe('Pulse');
    expect((bursts[0]?.data?.value ?? 0) as number).toBeGreaterThan(0);
    expect(run.finalEnemyHealth).toBeLessThan(run.enemy.health);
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
    expect(samples[0]).toMatchObject({
      totalMs: 2,
      simulationMs: 1,
      projectionMs: 1,
      outcome: 'completed',
    });
    expect(samples[1]).toMatchObject({
      totalMs: 2,
      simulationMs: 1,
      projectionMs: 1,
      outcome: 'completed',
    });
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
    expect(replayed).not.toBe(first);
    expect(replayed.receiptEntries).toEqual(first.receiptEntries);
    expect(Object.isFrozen(replayed.receiptEntries)).toBe(true);
  });

  it('完整会话仅在输入时提交技能种子，未来候选换种子不改父分支', () => {
    const scenario = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'plungingAttack',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:seeded` },
    }).scenario;
    scenario.battle.random = { mode: 'sampled', globalSeed: 123 };
    const cast = scenario.tracks[0]!.skillCasts[0]!;
    cast.simulationInputs = { randomSeed: 7 };
    const parent = createService().createCombatSession(scenario, 30);
    const saved = parent.runtime.save();
    expect(parent.runtime.readState().environment!.random!.submittedCastSeeds.size).toBe(0);
    const branch = parent.fork(saved, {
      ...parent.compiled,
      inputs: parent.compiled.inputs!.map(input => ({
        ...input,
        simulationInputs: { ...input.simulationInputs, randomSeed: 99 },
      })),
    });
    branch.advanceToFrame(30);
    expect(branch.runtime.readState().environment!.random!.submittedCastSeeds.get(cast.id)).toBe(
      99,
    );
    expect(parent.runtime.readState().environment!.random!.submittedCastSeeds.size).toBe(0);
    parent.advanceToFrame(30);
    expect(parent.runtime.readState().environment!.random!.submittedCastSeeds.get(cast.id)).toBe(7);
    const result = parent.runtime.readState();
    parent.runtime.restore(saved);
    parent.advanceToFrame(30);
    expect(parent.runtime.readState()).toEqual(result);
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
        (await service.simulate(scenario, 240)).receiptEntries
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

  it('逐帧应用会话不编译未来放置，新施放及恢复使用正式伤害投影', () => {
    const scenario = placeSkillGroup({
      scenario: createPerlicaScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'plungingAttack',
      startFrame: 1,
      ids: { allocate: kind => `${kind}:live` },
    }).scenario;
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'controlSwitch'),
      { kind: 'controlSwitch' as const, id: 'off', frame: 0, owner: operatorOwner(scenario, 1) },
      { kind: 'controlSwitch' as const, id: 'on', frame: 1, owner: operatorOwner(scenario, 0) },
    ];
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'comboCooldownControl'),
      {
        kind: 'comboCooldownControl' as const,
        id: 'weakness',
        frame: 1,
        owner: { scope: 'team' as const },
        mode: 'cooldown',
      },
    ];
    const service = createService();
    const scheduled = service.createCombatSession(scenario, 30);
    const input = scheduled.compiled.inputs![0]!;
    const live = service.createInputCombatSession(scenario);
    expect(live.compiled.inputs).toEqual([]);
    expect(live.compiled.operators.every(operator => operator.skills.length === 0)).toBe(true);
    const saved = live.runtime.save();
    const initial = live.runtime.readState();
    const branch = live.fork(saved);
    const driver = new CombatInputSchedule(
      branch,
      compileFixedCombatInputSchedule(scenario, testIndex),
    );
    driver.advanceToFrame(input.frame);
    const active = branch.runtime.save();
    driver.advanceToFrame(15);
    const cursor = branch.runtime.readReceipts(undefined, new Set(['SkillStarted']));
    expect(cursor.entries).toHaveLength(1);
    expect(cursor.entries[0]!.data!.castId).toBe(input.castId);
    driver.advanceToFrame(30);
    expect(
      branch.runtime
        .readReceipts(cursor.cursor, new Set(['SkillStarted']))
        .entries.filter(entry => entry.data?.castId === input.castId),
    ).toEqual([
      expect.objectContaining({
        data: { skillId: perlica.plungingAttack!.endSkillId, castId: input.castId },
      }),
    ]);
    scheduled.advanceToFrame(30);
    expect(branch.collectResult()).toEqual(scheduled.collectResult());
    const completed = branch.runtime.readState();
    branch.runtime.restore(active);
    expect(() => driver.advanceToFrame(30)).toThrow('previous combat generation');
    expect(
      () => new CombatInputSchedule(branch, [{ frame: input.frame, skills: [input] }]),
    ).toThrow('after the saved input boundary');
    new CombatInputSchedule(branch, []).advanceToFrame(30);
    expect(branch.runtime.readState()).toEqual(completed);
    expect(live.runtime.readState()).toEqual(initial);
  });
});
