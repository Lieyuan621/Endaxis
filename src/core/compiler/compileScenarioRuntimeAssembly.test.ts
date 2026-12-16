import type { CombatRuntimeEnvironmentOptions } from '../combat/runtime/combatRuntimeEnvironment';
import { testCombatEffects } from '../../test/combatOperations';
import { createTestTrack } from '../project/fixtures/track';
import { operatorOwner } from '../project/scenarioMarkers';
import { firstScenarioEnemy } from '../project/level';
import { GAMEPLAY_TAG_PREDEFINE } from '../../data/combat/gameplayTagPredefine.generated';
import { GameplayTagPredefine } from '../combat/tags/gameplayTagPredefine';
import { actionSteps } from '../../test/actionProgramMatchers';
import type { EnemyPrograms } from '../combat/runtime/combatRuntimeProgram';
import { createEnemyCombatVitals } from '../combat/resources/combatVitalsFactory';
import { emptyBuffContainer, createTestBuffReference } from '../combat/buffs/buffTestFixtures';

import { createActionGraphCompilation } from './compileActionGraph';
import type { ActionGraphNode } from '../../../packages/game-data-contract/src/actionGraph';
import { ActionGraphDefinitionRepository } from './actionGraphDefinitionRepository';
import { describe, expect, it, vi } from 'vitest';
import { CombatRuntimeAssembly } from '../combat/runtime/combatRuntimeAssembly';
import {
  getCombatRuntimeProgram,
  type EnemyBuffRuntime,
  type OperatorBuffRuntime,
  type OperatorEffectContext,
} from '../combat/runtime/combatRuntimeEnvironment';
import type { CompiledSkillProgram } from './combatProgram';
import type { OperatorDefinition } from '../game-data/operatorDefinition';
import { createEmptyScenario } from '../project/createProject';
import type { ScenarioDocument } from '../project/schema';
import { perlica } from '../../data/operators/perlica.generated';
import type {
  GearDefinition,
  GearSetDefinition,
  WeaponDefinition,
} from '../game-data/equipmentDefinition';
import { placeSkillGroup } from '../../application/editor/skillGroupPlacement';
import {
  compileScenarioCustomSkillCastPrograms,
  compileOperatorEntityBlackboardInitialValues,
  compileScenarioRuntimeAssembly,
  type CompileScenarioRuntimeAssemblyOptions,
} from './compileScenarioRuntimeAssembly';

it('逐帧自定义技能在图干员上保留技能块身份和覆盖黑板', () => {
  const placed = placeSkillGroup({
    scenario: createScenario(),
    trackIndex: 0,
    operator: perlica,
    skillGroupKey: 'battleSkill',
    startFrame: 30,
    ids: { allocate: () => 'cast:custom-graph' },
  }).scenario;
  const group = perlica.skillGroups.find(value => value.key === 'battleSkill')!;
  const skill = perlica.skills.find(skill => skill.key === group.skillIds[0])!;
  placed.tracks[0]!.skillCasts[0]!.customDefinition = {
    ...skill,
    blackboard: { ...skill.blackboard, custom_marker: 42 },
  };
  const graphScenario: ScenarioDocument = placed;
  const programs = compileScenarioCustomSkillCastPrograms(graphScenario, {
    getOperator: () => perlica,
    getWeapon: () => null,
    getGear: () => null,
    getGearSet: () => null,
    getGlobalEffect: () => null,
    getCommonDefinitionSources: () => [],
    actionPrograms: new ActionGraphDefinitionRepository(),
  });
  expect(programs).toHaveLength(1);
  expect(programs[0]!.castId).toBe('cast:custom-graph');
  expect(programs[0]!.program.initialBlackboard.custom_marker).toBe(42);
});

function createScenario(): ScenarioDocument {
  const scenario = createEmptyScenario('scenario:assembly', '运行时装配样本');

  scenario.tracks[0] = createTestTrack('track:0', perlica.slug, {
    initialState: { ultimateEnergy: 20 },
  });
  scenario.battle.resourceRules = {
    maxSp: 300,
    initialSp: 120,
    spRecoveryPerSecond: 10,
  };
  return scenario;
}

function enemyBuffRuntime(): EnemyBuffRuntime {
  return {
    ownerId: 'enemy',
    advanceFrame: () => undefined,
    releaseAll: () => {},
    container: {
      ...emptyBuffContainer,
      holdByIds: () => ({ release() {} }),
    },
  };
}

function options(): CompileScenarioRuntimeAssemblyOptions {
  return {
    index: {
      getOperator: slug => (slug === perlica.slug ? perlica : null),
      getWeapon: () => null,
      getGear: () => null,
      getGearSet: () => null,
      getGlobalEffect: () => null,
      getCommonDefinitionSources: () => [],
      actionPrograms: new ActionGraphDefinitionRepository(),
    },
    resources: {
      sharedSpGain: { baseGainEfficiency: 1 },
      spRecoveryPauseDuration: 1.5,
      ultimateEnergySystemUnlocked: true,
      normalSkillUltimateEnergy: { selfGainPerSp: 0.065, otherGainPerSp: 0.065 },
    },
  };
}

function testEnvironment(programs: EnemyPrograms): CombatRuntimeEnvironmentOptions {
  const enemyVitals = createEnemyCombatVitals(programs.get('enemy')!);
  return {
    skillAvailabilityTags: new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE),
    bindEnemyHealthChanged: (_id, listener) => enemyVitals.bindHealthChangeObserver(listener),
    comboSkillPendingInterval: 5,
    enemyInstances: new Map([['enemy', { buffRuntime: enemyBuffRuntime(), vitals: enemyVitals }]]),
    createOperatorEffects: () => testCombatEffects(() => true),
    registerComboSkillCondition: () => ({ dispose: () => undefined }),
    comboConditionEligibility: { isAlive: () => true, isSilenced: () => false },
  };
}

describe('compileScenarioRuntimeAssembly', () => {
  it('首轨与后续敌人使用相同的实际模拟起点，显式出生时间独立保留', () => {
    const scenario = createScenario();
    scenario.battle.prepFrames = 150;
    const first = firstScenarioEnemy(scenario);
    scenario.level = {
      kind: 'multiEnemies',
      enemies: [
        first,
        { ...first, id: 'enemy:b' },
        {
          ...first,
          id: 'enemy:c',
          enemy: { ...first.enemy, lifecycle: { spawnFrame: 24, presenceChanges: [] } },
        },
      ],
    };
    const compiled = compileScenarioRuntimeAssembly(scenario, {
      ...options(),
      liveInputStart: { frame: -12 },
    });
    expect(
      [...compiled.enemyPrograms].map(([id, program]) => [
        id,
        program.id,
        program.lifecycle?.spawnFrame,
      ]),
    ).toEqual([
      ['enemy', 'enemy', -12],
      ['enemy:b', 'enemy:b', -12],
      ['enemy:c', 'enemy:c', 24],
    ]);
    scenario.level.enemies[1]!.id = first.id;
    expect(() => compileScenarioRuntimeAssembly(scenario, options())).toThrow(
      'duplicate enemy instance',
    );
  });
  it('连续组进入正式装配，禁用原组头也只按该锚点启动准备期', () => {
    const scenario = createScenario();
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'basicAttack',
      startFrame: -12,
      ids: {
        allocate: (() => {
          let next = 0;
          return () => `cast:${++next}`;
        })(),
      },
    }).scenario;
    const casts = placed.tracks[0]!.skillCasts;
    casts[0]!.presentation = { disabled: true };
    for (let index = 1; index < casts.length; index += 1)
      casts[index]!.placement = { afterCastId: casts[index - 1]!.id };
    const compiled = compileScenarioRuntimeAssembly(placed, options());
    expect(compiled.initialFrame).toBe(-12);
    expect(compiled.skillInputGroups).toEqual([
      { anchorCastId: casts[0]!.id, castIds: casts.slice(1).map(cast => cast.id) },
    ]);
    expect(compiled.inputs?.map(input => input.frame)).toEqual([-12, -12, -12]);
  });

  it('空轴也编译静态连携槽位、冷却和内部技能，但不执行定义动作或虚构施法', () => {
    const settings = options();
    const execute = vi.fn(() => true);
    const createOperatorEffects = vi.fn(() => testCombatEffects(execute));
    const compiled = compileScenarioRuntimeAssembly(createScenario(), {
      ...settings,
    });
    expect(compiled.squadSlotCount).toBe(4);
    expect(compiled.operators).toHaveLength(1);
    const operator = compiled.operators[0]!;
    expect(operator.skills).toEqual([]);
    expect(compiled.inputs).toEqual([]);
    expect(operator.skillSlotGroups).toContainEqual(
      expect.objectContaining({
        key: 'comboSkill',
        input: 'comboSkill',
        baseSkillKey: 'chr_0004_pelica_combo_skill',
        replacementSkillKeys: [],
      }),
    );
    const combo = operator.definitionSkillPrograms!.find(
      program => program.skillId === 'chr_0004_pelica_combo_skill',
    );
    expect(combo).toMatchObject({
      operatorId: 'track:0',
      skillType: 'comboSkill',
      skillId: 'chr_0004_pelica_combo_skill',
    });
    expect(combo?.cooldownFrames).toBeGreaterThan(0);
    expect(combo).not.toHaveProperty('castId');
    expect(operator).not.toHaveProperty('skillCooldownPrograms');
    const assembly = new CombatRuntimeAssembly({
      ...compiled,
      ...testEnvironment(compiled.enemyPrograms),
      createOperatorEffects,
    });
    assembly.advanceFrames(10);
    // 静态技能留作内部路由目标，空轴不应为它们建立伤害执行器。
    expect(createOperatorEffects).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(assembly.receipt.entries.some(entry => entry.event === 'SkillStarted')).toBe(false);
  });

  it('未放置的基础与替换冷却同样解析技能等级和潜能修正', () => {
    const settings = options();
    const scenario = createScenario();
    scenario.tracks[0]!.operator!.skillLevels.comboSkill = 2;
    scenario.tracks[0]!.operator!.potential = 1;
    const operator: OperatorDefinition = {
      ...perlica,
      potentials: [
        {
          levels: 1,
          modifiers: [
            {
              kind: 'addSkillCooldownFrames',
              skillKey: 'chr_0004_pelica_combo_skill',
              frames: -15,
            },
            { kind: 'addSkillCooldownFrames', skillKey: 'replacement', frames: -15 },
          ],
        },
      ],
      skillSlots: perlica.skillSlots?.map(slot =>
        slot.key === 'comboSkill' ? { ...slot, replacementSkillKeys: ['replacement'] } : slot,
      ),
      skills: perlica.skills.flatMap(skill =>
        skill.key === 'chr_0004_pelica_combo_skill'
          ? [
              { ...skill, cooldownFrames: [60, 90] },
              { ...skill, key: 'replacement', cooldownFrames: [120, 180] },
            ]
          : [skill],
      ),
    };
    const compiled = compileScenarioRuntimeAssembly(scenario, {
      ...settings,
      index: { ...settings.index, getOperator: () => operator },
    });
    expect(compiled.operators[0]!.skills).toEqual([]);
    expect(
      compiled.operators[0]!.definitionSkillPrograms!.filter(
        program => program.skillType === 'comboSkill',
      ).map(program => [program.skillId, program.cooldownFrames]),
    ).toEqual([
      ['chr_0004_pelica_combo_skill', 75],
      ['replacement', 165],
    ]);
    expect(compiled.operators[0]!.skillSlotGroups).toContainEqual(
      expect.objectContaining({
        key: 'comboSkill',
        input: 'comboSkill',
        baseSkillKey: 'chr_0004_pelica_combo_skill',
        replacementSkillKeys: ['replacement'],
      }),
    );
  });

  it('放置块自定义冷却不改模板目录，实际装配使用放置定义而非强制模板值', () => {
    const scenario = placeSkillGroup({
      scenario: createScenario(),
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'comboSkill',
      startFrame: 10,
      ids: { allocate: kind => `${kind}:custom` },
    }).scenario;
    const cast = scenario.tracks[0]!.skillCasts[0]!;
    const skill = perlica.skills.find(skill => skill.key === 'chr_0004_pelica_combo_skill')!;
    cast.customDefinition = {
      ...skill,
      cooldownFrames: 123,
    };
    const compiled = compileScenarioRuntimeAssembly(scenario, options());
    expect(compiled.operators[0]!.skillCasts![0]!.program.cooldownFrames).toBe(123);
    expect(
      compiled.operators[0]!.definitionSkillPrograms!.find(
        program => program.skillId === 'chr_0004_pelica_combo_skill',
      )!.cooldownFrames,
    ).not.toBe(123);
    expect(
      () => new CombatRuntimeAssembly({ ...compiled, ...testEnvironment(compiled.enemyPrograms) }),
    ).not.toThrow();
  });
  it('shares installed template values across real skill starts but not across battles', () => {
    const settings = options();
    const observed: unknown[] = [];
    const make = () => {
      const compiled = compileScenarioRuntimeAssembly(createScenario(), {
        ...settings,
        index: {
          ...settings.index,
          getOperator: () => ({
            ...perlica,
            entityBlackboard: { EntityBB_type: 2, label: 'template' },
          }),
        },
      });
      const probeNodes: Record<string, ActionGraphNode> = {
        'step-0': {
          action: {
            kind: 'dealDamage',
            parameters: { damageType: 'physical', attackScale: 1, tags: [] },
          },
          next: 'step-1',
        },
        'step-1': {
          action: {
            kind: 'modifyActionValue',
            parameters: {
              key: 'EntityBB_type',
              operation: 'assign',
              value: { kind: 'constant', value: 3 },
            },
          },
          next: null,
        },
      };
      const program: CompiledSkillProgram = {
        operatorId: 'track:0',
        skillGroupKey: 'battleSkill',
        skillId: 'probe',
        skillType: 'battleSkill',
        skillLevel: 1,
        initialBlackboard: { consumed_type: 5 },
        costs: [],
        timelineBlockFrames: 1,
        timelineActions: [
          {
            startFrame: 0,
            sequence: {
              graph: createActionGraphCompilation({ nodes: probeNodes }, 1, 'probe').compileAll(),
              entry: 'step-0',
              callSite: 'probe',
            },
          },
        ],
      };
      return new CombatRuntimeAssembly({
        ...compiled,
        ...testEnvironment(compiled.enemyPrograms),
        inputs: [],
        operators: [{ ...compiled.operators[0]!, skills: [program] }],
        createOperatorEffects: () =>
          testCombatEffects((_step, context) => {
            observed.push([
              context!.blackboard.getNumber('EntityBB_type'),
              context!.blackboard.getNumber('consumed_type'),
              context!.blackboard.getString('label'),
            ]);
            return true;
          }),
      });
    };
    const first = make();
    expect(first.tryStartSkill('track:0', 'probe')).toBe(true);
    first.advanceFrames(2);
    expect(first.tryStartSkill('track:0', 'probe')).toBe(true);
    expect(make().tryStartSkill('track:0', 'probe')).toBe(true);
    expect(observed).toEqual([
      [2, 5, 'template'],
      [3, 5, 'template'],
      [2, 5, 'template'],
    ]);
  });

  it('installs template literals before Deck writes without leaking them into skill direct values', () => {
    const scenario = createScenario();
    const settings = options();
    const operator = {
      ...perlica,
      entityBlackboard: { EntityBB_form: 7, EntityBB_type: 0, label: 'template' },
      entityBlackboardInitializers: [
        {
          key: 'EntityBB_form',
          condition: {
            kind: 'deckAttributeCompare',
            left: 'intellect',
            operator: 'greaterOrEqual',
            right: 'will',
          },
          trueValue: 1,
          falseValue: 0,
        },
      ],
    } as const;
    const compiled = compileScenarioRuntimeAssembly(scenario, {
      ...settings,
      index: { ...settings.index, getOperator: () => operator },
    });
    expect(compiled.operators[0]!.initialEntityBlackboard).toMatchObject({
      EntityBB_form: 1,
      EntityBB_type: 0,
      label: 'template',
    });
    expect(
      () => new CombatRuntimeAssembly({ ...compiled, ...testEnvironment(compiled.enemyPrograms) }),
    ).not.toThrow();
    expect(operator.entityBlackboard.EntityBB_form).toBe(7);
    for (const skill of [
      ...(compiled.operators[0]!.definitionSkillPrograms ?? []),
      ...(compiled.operators[0]!.skillCasts ?? []).map(binding => binding.program),
    ])
      expect(skill.initialBlackboard).not.toHaveProperty('EntityBB_type');
  });

  it.each<Record<string, number>>([
    { '': 0 },
    { level: 1 },
    { strength: 99 },
    { invalid: Infinity },
    { invalid: NaN },
  ])('rejects invalid or panel-reserved template values %j', entityBlackboard => {
    const panel = compileScenarioRuntimeAssembly(createScenario(), options()).operators[0]!.panel!;
    expect(() =>
      compileOperatorEntityBlackboardInitialValues({ ...perlica, entityBlackboard }, panel),
    ).toThrow('entityBlackboard');
  });

  it('derives entity blackboard values from final deck attributes, including equality', () => {
    const panel = compileScenarioRuntimeAssembly(createScenario(), options()).operators[0]!.panel!;
    const operator = {
      ...perlica,
      entityBlackboardInitializers: [
        {
          key: 'EntityBB_form',
          condition: {
            kind: 'deckAttributeCompare',
            left: 'intellect',
            operator: 'greaterOrEqual',
            right: 'will',
          },
          trueValue: 1,
          falseValue: 0,
        },
      ],
    } as const;

    expect(
      compileOperatorEntityBlackboardInitialValues(operator, {
        ...panel,
        attributes: { ...panel.attributes, intellect: 20, will: 20 },
      }),
    ).toEqual({
      level: panel.level,
      maxHealth: panel.health,
      strength: Math.fround(panel.attributes.strength),
      agility: Math.fround(panel.attributes.agility),
      intellect: 20,
      will: 20,
      EntityBB_form: 1,
    });
    expect(
      compileOperatorEntityBlackboardInitialValues(operator, {
        ...panel,
        attributes: { ...panel.attributes, intellect: 19, will: 20 },
      }),
    ).toEqual({
      level: panel.level,
      maxHealth: panel.health,
      strength: Math.fround(panel.attributes.strength),
      agility: Math.fround(panel.attributes.agility),
      intellect: 19,
      will: 20,
      EntityBB_form: 0,
    });
  });

  it('compiles global modifiers into initialization Buffs without changing the build panel', () => {
    const scenario = createScenario();
    scenario.globalConfig.customBuff = {
      stackingType: 'unlimited',
      presentation: { visible: false },
      attributeModifiers: [
        { attribute: 'criticalRate', slot: 'baseAddition' as const, value: 0.2 },
        {
          attribute: 'ComboSkillCooldownScalar',
          slot: 'finalMultiplier' as const,
          value: 1 - 0.25,
        },
      ],
    };

    const compiled = compileScenarioRuntimeAssembly(scenario, options());
    expect(compiled.operators[0]!.panel).toMatchObject({
      criticalRate: 0.05,
      combatModifiers: [],
    });
    expect(compiled.operators[0]!.buffDefinitions?.['scenario:custom-values']).toMatchObject({
      presentation: { visible: false },
      attributeModifiers: [
        { attribute: 'criticalRate', slot: 'baseAddition', value: 0.2 },
        { attribute: 'ComboSkillCooldownScalar', slot: 'finalMultiplier', value: 0.75 },
      ],
    });
  });

  it('rejects duplicate entity blackboard initializer keys', () => {
    const panel = compileScenarioRuntimeAssembly(createScenario(), options()).operators[0]!.panel!;
    const initializer = {
      key: 'EntityBB_form',
      condition: {
        kind: 'deckAttributeCompare',
        left: 'intellect',
        operator: 'greaterOrEqual',
        right: 'will',
      },
      trueValue: 1,
      falseValue: 0,
    } as const;

    expect(() =>
      compileOperatorEntityBlackboardInitialValues(
        { ...perlica, entityBlackboardInitializers: [initializer, initializer] },
        panel,
      ),
    ).toThrow("duplicates entity blackboard initializer 'EntityBB_form'");
  });

  it('combines existing timeline and resource compilers into executable assembly options', () => {
    const settings = options();
    const compiled = compileScenarioRuntimeAssembly(createScenario(), settings);

    expect(compiled.resources.sp).toBe(120);
    expect(compiled.enemyPrograms.get('enemy')).toMatchObject({
      source: { kind: 'custom', level: 90 },
      health: 100000,
      defenderAttributes: {
        defense: 100,
        breakingAttackDamageTakenMultiplier: 1,
      },
    });
    expect(compiled.resources.squad[0]).toMatchObject({
      operatorId: 'track:0',
      ultimateEnergy: 20,
      maxUltimateEnergy: 80,
    });
    expect(compiled.operators).toHaveLength(1);
    expect(compiled.operators[0]!.operatorId).toBe('track:0');
    expect(compiled.operators[0]!.panel).toMatchObject({
      operatorId: 'track:0',
      attack: expect.closeTo(706.293, 3),
      health: 5950,
      defense: 0,
    });
    expect(compiled.inputs).toEqual([]);
    expect(compiled.isOperatorControlled?.('track:0', 0)).toBe(true);
    expect(compiled.isOperatorControlled?.('track:0', 30)).toBe(true);
    expect(compiled).not.toHaveProperty('enemyInstances');
    expect(compiled).not.toHaveProperty('createOperatorEffects');
    expect(
      () => new CombatRuntimeAssembly({ ...compiled, ...testEnvironment(compiled.enemyPrograms) }),
    ).not.toThrow();
  });

  it('derives the controlled operator from scenario switch events', () => {
    const scenario = createScenario();
    scenario.tracks[1] = {
      ...scenario.tracks[0]!,
      id: 'track:1',
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };
    scenario.markers.push({
      kind: 'controlSwitch' as const,
      id: 'switch:1',
      frame: 30,
      owner: operatorOwner(scenario, 1),
    });

    const compiled = compileScenarioRuntimeAssembly(scenario, options());

    expect(compiled.isOperatorControlled?.('track:0', 29)).toBe(true);
    expect(compiled.isOperatorControlled?.('track:0', 30)).toBe(false);
    expect(compiled.isOperatorControlled?.('track:1', 30)).toBe(true);
  });

  it('starts at a preparation-frame control switch instead of applying it at frame zero', () => {
    const scenario = createScenario();
    scenario.battle.prepFrames = 150;
    scenario.tracks[1] = {
      ...scenario.tracks[0]!,
      id: 'track:1',
      initialState: { ultimateEnergy: 0 },
      skillCasts: [],
    };
    scenario.markers.push({
      kind: 'controlSwitch' as const,
      id: 'switch:prep',
      frame: -90,
      owner: operatorOwner(scenario, 1),
    });

    const compiled = compileScenarioRuntimeAssembly(scenario, options());

    expect(compiled.initialFrame).toBe(-90);
    expect(compiled.operatorControl?.initialOperatorId).toBe('track:1');
    expect(compiled.isOperatorControlled?.('track:1', -90)).toBe(true);
  });

  it('compiles combo cooldown markers to stable operator instances in timeline order', () => {
    const scenario = createScenario();
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'comboCooldownControl'),
      {
        kind: 'comboCooldownControl' as const,
        id: 'combo:late',
        frame: 60,
        owner: { scope: 'team' as const },
        mode: 'ready',
      },
      {
        kind: 'comboCooldownControl' as const,
        id: 'combo:early',
        frame: 30,
        owner: { scope: 'team' as const },
        mode: 'cooldown',
      },
      {
        kind: 'comboCooldownControl' as const,
        id: 'combo:middle',
        frame: 45,
        owner: { scope: 'team' as const },
        mode: 'ready',
      },
    ];

    expect(compileScenarioRuntimeAssembly(scenario, options()).externalEvents).toEqual([
      {
        frame: 30,
        operatorIds: ['track:0'],
        kind: 'comboCooldownControl',
        mode: 'cooldown',
      },
      {
        frame: 45,
        operatorIds: ['track:0'],
        kind: 'comboCooldownControl',
        mode: 'ready',
      },
      {
        frame: 60,
        operatorIds: ['track:0'],
        kind: 'comboCooldownControl',
        mode: 'ready',
      },
    ]);

    // 全队标记保留在方案中，移除最后一名干员后没有可调度的目标。
    scenario.tracks = [null, null, null, null];
    expect(compileScenarioRuntimeAssembly(scenario, options()).externalEvents).toEqual([]);
  });

  it('rejects hit markers on empty operator tracks', () => {
    const scenario = createScenario();
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'operatorHit'),
      {
        kind: 'operatorHit' as const,
        id: 'combo:empty',
        frame: 0,
        owner: operatorOwner(scenario, 1),
      },
    ];

    expect(() => compileScenarioRuntimeAssembly(scenario, options())).toThrow(
      "interaction marker 'combo:empty' references empty track 1",
    );
  });

  it('compiles dodge markers in frame, phase and declaration order', () => {
    const scenario = createScenario();
    scenario.battle.prepFrames = 30;
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'dodge'),
      {
        kind: 'dodge' as const,
        id: 'perfect',
        frame: -10,
        owner: operatorOwner(scenario, 0),
        direction: 'backward',
        mode: { kind: 'perfectDodge', successDelayFrames: 5 },
      },
      {
        kind: 'dodge' as const,
        id: 'same-frame',
        frame: -5,
        owner: operatorOwner(scenario, 0),
        direction: 'forward',
        mode: { kind: 'dodge' },
      },
    ];

    const compiled = compileScenarioRuntimeAssembly(scenario, options());

    expect(compiled.initialFrame).toBe(-10);
    expect(compiled.dodgeInputs).toEqual([
      {
        kind: 'dash',
        frame: -10,
        dodgeId: 'perfect',
        operatorId: 'track:0',
        direction: 'backward',
      },
      {
        kind: 'dash',
        frame: -5,
        dodgeId: 'same-frame',
        operatorId: 'track:0',
        direction: 'forward',
      },
      {
        kind: 'perfectDodgeSuccess',
        frame: -5,
        dodgeId: 'perfect',
        operatorId: 'track:0',
      },
    ]);
  });

  it('rejects dodge markers on empty tracks', () => {
    const scenario = createScenario();
    scenario.markers = [
      ...scenario.markers.filter(marker => marker.kind !== 'dodge'),
      {
        kind: 'dodge' as const,
        id: 'empty',
        frame: 0,
        owner: operatorOwner(scenario, 1),
        direction: 'forward',
        mode: { kind: 'dodge' },
      },
    ];

    expect(() => compileScenarioRuntimeAssembly(scenario, options())).toThrow(
      "dodge marker 'empty' references empty track 1",
    );
  });

  it('delivers compiled equipment contributions to the runtime operation executor', () => {
    const scenario = createScenario();
    const weapon: WeaponDefinition = {
      slug: 'runtime-weapon',
      rarity: 6,
      weaponType: perlica.weaponType,
      baseAttackAtLevelNodes: [1, 2, 3, 4, 5, 6],
      traits: [
        {
          key: 'main-attribute',
          levelCount: 1,
          modifiers: [{ kind: 'attribute', attribute: 'main', operation: 'flat', value: 12 }],
        },
      ],
    };

    scenario.tracks[0]!.weapon = {
      weaponSlug: weapon.slug,
      level: 90,
      tuned: true,
      potential: 0,
      traitLevels: [1],
    };
    // 用实际施放块核对装备贡献，避免误命中同一干员的其他技能。
    let nextId = 0;
    const placed = placeSkillGroup({
      scenario,
      trackIndex: 0,
      operator: perlica,
      skillGroupKey: 'battleSkill',
      startFrame: 60,
      ids: { allocate: kind => `${kind}:${++nextId}` },
    }).scenario;
    const settings = options();
    const createOperatorEffects = vi.fn((_context: OperatorEffectContext) =>
      testCombatEffects(() => true),
    );
    const compiled = compileScenarioRuntimeAssembly(placed, {
      ...settings,
      index: {
        ...settings.index,
        getWeapon: slug => (slug === weapon.slug ? weapon : null),
      },
    });

    const assembly = new CombatRuntimeAssembly({
      ...compiled,
      ...testEnvironment(compiled.enemyPrograms),
      createOperatorEffects,
    });
    const { program, castId } = compiled.operators[0]!.skillCasts![0]!;
    expect(assembly.tryStartSkill(program.operatorId, program.skillId, castId)).toBe(true);
    const context = createOperatorEffects.mock.calls.find(
      ([effect]) => effect.castId === castId,
    )?.[0];
    expect(compiled.operators[0]!.equipmentContributions).toHaveLength(1);
    expect(context?.enemy).toBe(compiled.enemyPrograms.get('enemy'));
    expect(context?.equipmentContributions[0]!.modifiers[0]).toEqual({
      kind: 'attribute',
      attribute: perlica.mainAttribute,
      operation: 'flat',
      value: 12,
    });
    expect(context?.panel).toBe(compiled.operators[0]!.panel);
  });

  it('does not require empty runtime binding records', () => {
    const settings = options();
    expect(() => compileScenarioRuntimeAssembly(createScenario(), settings)).not.toThrow();
  });

  it('merges active equipment Buff blueprints and frame-zero installation programs', () => {
    const scenario = createScenario();
    const makeGear = (slug: string, slotType: GearDefinition['slotType']): GearDefinition => ({
      slug,
      slotType,
      levelRequirement: 1,
      baseDefense: 0,
      gearSetSlug: 'runtime-set',
      traits: [],
    });
    const armor = makeGear('runtime-set-armor', 'armor');
    const gloves = makeGear('runtime-set-gloves', 'gloves');
    const accessory = makeGear('runtime-set-accessory', 'accessory');
    const gearSet: GearSetDefinition = {
      slug: 'runtime-set',
      buffDefinitions: { 'buff.runtime-set': { stackingType: 'unique' } },
      enableSequence: { $sequence: 'enable' },
      initializationSequence: { $sequence: 'init' },
      actionGraph: {
        main: {
          nodes: {
            enable: {
              action: {
                kind: 'changeResource',
                parameters: {
                  resource: 'sp',
                  amount: 2,
                  source: { kind: 'fixed' as const, target: 'caster' as const },
                  targets: { kind: 'fixed' as const, target: 'caster' as const },
                },
              },
              next: null,
            },
            init: {
              action: {
                kind: 'applyBuff',
                parameters: {
                  buffs: [{ buffId: 'buff.runtime-set' }],
                  targets: { kind: 'fixed', target: 'caster' },
                },
              },
              next: null,
            },
          },
        },
        macros: {},
      },
    };
    scenario.tracks[0]!.gears = {
      armor: { gearSlug: armor.slug, artificingLevels: [] },
      gloves: { gearSlug: gloves.slug, artificingLevels: [] },
      accessory1: { gearSlug: accessory.slug, artificingLevels: [] },
      accessory2: null,
    };
    const settings = options();
    const gears = new Map([armor, gloves, accessory].map(entry => [entry.slug, entry]));

    const compiled = compileScenarioRuntimeAssembly(scenario, {
      ...settings,
      index: {
        ...settings.index,
        getGear: slug => gears.get(slug) ?? null,
        getGearSet: slug => (slug === gearSet.slug ? gearSet : null),
      },
    });

    expect(compiled.operators[0]!.buffDefinitions?.['buff.runtime-set']).toMatchObject({
      stackingType: 'unique',
    });
    expect(compiled.operators[0]!.initializationPrograms?.at(-1)).toMatchObject({
      key: 'gear-set:runtime-set',
      equipmentContributionIndex: compiled.operators[0]!.equipmentContributions!.length - 1,
      enableSequence: actionSteps([
        {
          kind: 'changeResource',
          parameters: {
            resource: 'sp',
            amount: 2,
            source: { kind: 'fixed' as const, target: 'caster' as const },
            targets: { kind: 'fixed' as const, target: 'caster' as const },
          },
        },
      ]),
      sequence: actionSteps([
        { kind: 'applyBuff', parameters: { buffs: [{ buffId: 'buff.runtime-set' }] } },
      ]),
    });
  });

  it('跨分支只共享编译结果，不保留原分支的容器、执行器和控制查询', () => {
    const settings = options();
    const runtime = {
      buffRuntime: { ...enemyBuffRuntime(), ownerId: 'track:0' },
      actionRuntime: { advanceFrame: vi.fn() },
    };
    const compiled = compileScenarioRuntimeAssembly(createScenario(), {
      ...settings,
      operatorRuntimeBindings: new Map([['track:0', runtime]]),
    });
    const assembly = {
      ...testEnvironment(compiled.enemyPrograms),
      ...compiled,
      resolveDashControllerState: vi.fn(),
    };
    const program = getCombatRuntimeProgram(assembly);
    expect(program.enemyPrograms).toBe(compiled.enemyPrograms);
    expect(compiled.operators[0]!.buffRuntime).toBe(runtime.buffRuntime);
    expect(program.operators[0]!.skills).toBe(compiled.operators[0]!.skills);
    expect(program.operators[0]).not.toHaveProperty('buffRuntime');
    expect(program.operators[0]).not.toHaveProperty('actionRuntime');
    expect(program).not.toHaveProperty('isOperatorControlled');
    expect(program).not.toHaveProperty('resolveDashControllerState');
    expect(program).not.toHaveProperty('enemyInstances');
    expect(program).not.toHaveProperty('createOperatorEffects');
  });

  it('fails when runtime bindings reference an inactive operator', () => {
    const settings = options();

    expect(() =>
      compileScenarioRuntimeAssembly(createScenario(), {
        ...settings,
        operatorRuntimeBindings: new Map([
          ['track:0', {}],
          ['inactive', {}],
        ]),
      }),
    ).toThrow("runtime bindings reference inactive operator build 'inactive'");
  });

  it('propagates child compiler failures instead of supplying missing rules', () => {
    const settings = options();
    const getOperator = vi.fn(() => null);

    expect(() =>
      compileScenarioRuntimeAssembly(createScenario(), {
        ...settings,
        index: { ...settings.index, getOperator },
      }),
    ).toThrow(`operator definition '${perlica.slug}' does not exist`);
    expect(getOperator).toHaveBeenCalledWith(perlica.slug);

    const invalidInitialEnergy = createScenario();
    invalidInitialEnergy.tracks[0]!.initialState.ultimateEnergy = 81;
    expect(() => compileScenarioRuntimeAssembly(invalidInitialEnergy, settings)).toThrow(
      'scenario.tracks[0].initialState.ultimateEnergy exceeds its maximum',
    );
  });
});

it('无干员总图时，完整运行时使用独立技能和声明式附着 Buff', () => {
  const appliedBuffs: string[] = [];
  const placed = placeSkillGroup({
    scenario: createScenario(),
    trackIndex: 0,
    operator: perlica,
    skillGroupKey: 'battleSkill',
    startFrame: 30,
    ids: { allocate: () => 'cast:independent' },
  }).scenario;
  placed.tracks[0]!.initialState = {
    ...placed.tracks[0]!.initialState,
    maxUltimateEnergyOverride: 300,
  };
  placed.tracks[0]!.operator!.talentStates = { 0: 2 };
  const sourceGroup = perlica.skillGroups.find(group => group.key === 'battleSkill')!;
  const skill = perlica.skills.find(skill => skill.key === sourceGroup.skillIds[0])!;
  const operator: OperatorDefinition = {
    ...perlica,
    skillGroups: [sourceGroup],
    skills: [skill],
    plungingAttack: undefined,
    skillSlots: perlica.skillSlots!.filter(slot => slot.key === 'battleSkill'),
    buffDefinitions: { 'native-buff': { stackingType: 'unique' as const } },
    abilityEntityDefinitions: {},
    comboSkillConditions: [],
    passiveSkills: [],
    eventHandlers: [],
    talents: [{ levels: 2, attachedBuffs: [{ buffId: 'native-buff' }] }],
    potentials: [],
    dodgeSkillId: undefined,
    entityBlackboardInitializers: [],
  };
  const base = options();
  const compiled = compileScenarioRuntimeAssembly(placed as unknown as ScenarioDocument, {
    ...base,
    index: {
      ...base.index,
      getOperator: slug => (slug === perlica.slug ? operator : null),
      getCommonDefinitionSources: () => [],
      actionPrograms: new ActionGraphDefinitionRepository(),
    },
  });
  const environment: CombatRuntimeEnvironmentOptions = {
    ...testEnvironment(compiled.enemyPrograms),
    createOperatorBuffRuntime: ownerId => {
      return {
        ownerId,
        advanceFrame: () => undefined,
        apply: buff => {
          appliedBuffs.push(buff.buffId);
          return true;
        },
        applyScoped: buff => {
          appliedBuffs.push(buff.buffId);
          return {
            isRecycled: false,
            reference: createTestBuffReference(),
            finish: () => true,
          };
        },
        container: {
          ...emptyBuffContainer,
          holdByIds: () => ({ release() {} }),
        },
      } satisfies OperatorBuffRuntime;
    },
  };
  const sequence = compiled.operators[0]!.skillCasts![0]!.program.timelineActions[0]!.sequence;
  expect('steps' in sequence).toBe(false);
  expect('steps' in compiled.operators[0]!.initializationPrograms![0]!.sequence).toBe(false);
  expect(compiled.operators[0]!.skills).toHaveLength(0);
  const runtime = new CombatRuntimeAssembly({ ...compiled, ...environment });
  runtime.advanceFrames(60);
  expect(appliedBuffs).toContain('native-buff');
  expect(runtime.receipt.entries.length).toBeGreaterThan(0);
  const graphScenario = placed as unknown as ScenarioDocument;
  graphScenario.tracks[0]!.skillCasts[0]!.customDefinition = {
    ...skill,
    blackboard: { ...skill.blackboard, custom_marker: 42 },
  };
  const custom = compileScenarioCustomSkillCastPrograms(graphScenario, {
    ...base.index,
    getOperator: slug => (slug === perlica.slug ? operator : null),
    getCommonDefinitionSources: () => [],
    actionPrograms: new ActionGraphDefinitionRepository(),
  });
  expect(custom[0]!.program.initialBlackboard.custom_marker).toBe(42);
});
