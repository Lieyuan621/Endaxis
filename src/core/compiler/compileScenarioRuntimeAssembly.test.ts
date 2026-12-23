import { createNodeBattle } from '../../application/simulation/nodeSimulation';
import { skillCast } from '../../application/simulation/testSupport/battleFixture';
import { gameDataRepository } from '../../data/gameDataRepository';
import { createTestTrack } from '../project/fixtures/track';
import { operatorOwner } from '../project/scenarioMarkers';
import { firstScenarioEnemy } from '../project/level';

import { actionSteps } from '../../test/actionProgramMatchers';

import { ActionGraphDefinitionRepository } from './actionGraphDefinitionRepository';
import { describe, expect, it, vi } from 'vitest';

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
  const programs = compileScenarioRuntimeAssembly(placed, options()).operators[0]!.skillCasts;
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
    scenario.markers.push({
      kind: 'controlSwitch',
      id: 'start',
      frame: -12,
      owner: operatorOwner(scenario, 0),
    });
    const compiled = compileScenarioRuntimeAssembly(scenario, options());
    expect(
      [...compiled.enemyPrograms].map(([id, program]) => [
        id,
        program.id,
        program.lifecycle.spawnFrame,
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
    scenario.level.enemies[1]!.id = 'track:1';
    expect(() => compileScenarioRuntimeAssembly(scenario, options())).toThrow(
      'invalid enemy instance id',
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
    expect(compiled.inputs.map(input => input.frame)).toEqual([-12, -12, -12]);
  });

  it('空轴也编译静态连携槽位、冷却和内部技能，但不执行定义动作或虚构施法', () => {
    const scenario = createScenario();
    const compiled = compileScenarioRuntimeAssembly(scenario, options());
    expect(compiled.squadSlotCount).toBe(4);
    expect(compiled.operators).toHaveLength(1);
    const operator = compiled.operators[0]!;
    expect(operator.skillCasts).toEqual([]);
    expect(compiled.inputs).toEqual([]);
    expect(operator.skillSlotGroups).toContainEqual(
      expect.objectContaining({
        key: 'comboSkill',
        input: 'comboSkill',
        baseSkillKey: 'chr_0004_pelica_combo_skill',
        replacementSkillKeys: [],
      }),
    );
    const combo = operator.skills.find(
      program => program.skillId === 'chr_0004_pelica_combo_skill',
    );
    expect(combo).toMatchObject({
      operatorId: 'track:0',
      skillType: 'comboSkill',
      skillId: 'chr_0004_pelica_combo_skill',
    });
    expect(combo?.cooldownFrames).toBeGreaterThan(0);
    expect(combo).not.toHaveProperty('castId');
    const resultReceipts = createNodeBattle(gameDataRepository, scenario, 10)
      .run()
      .receiptHistory.toArray();
    expect(resultReceipts.some(entry => entry.event === 'SkillStarted')).toBe(false);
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
    expect(
      compiled.operators[0]!.skills.filter(program => program.skillType === 'comboSkill').map(
        program => [program.skillId, program.cooldownFrames],
      ),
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
    expect(compiled.operators[0]!.skillCasts[0]!.program.cooldownFrames).toBe(123);
    expect(
      compiled.operators[0]!.skills.find(
        program => program.skillId === 'chr_0004_pelica_combo_skill',
      )!.cooldownFrames,
    ).not.toBe(123);
  });
  it('shares installed template values across real skill starts but not across battles', () => {
    const scenario = createScenario();
    const definition = perlica.skills[0]!;
    const operator: OperatorDefinition = {
      ...perlica,
      entityBlackboard: { ...perlica.entityBlackboard, EntityBB_type: 2 },
    };
    const attack: typeof definition = {
      ...definition,
      actionGraph: {
        main: {
          nodes: {
            hit: {
              action: {
                kind: 'dealDamage',
                parameters: {
                  damageType: 'physical',
                  attackScale: { kind: 'valueNode', nodeId: 'scale' },
                  tags: [],
                },
              },
              next: 'set',
            },
            set: {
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
          },
          dataNodes: {
            scale: { type: 'number', expression: { kind: 'blackboard', key: 'EntityBB_type' } },
          },
        },
        macros: {},
      },
      scheduledSequences: [{ startFrame: 0, endFrame: 0, sequence: { $sequence: 'hit' } }],
    };
    scenario.tracks[0]!.skillCasts = [0, 30].map(frame => ({
      ...skillCast('probe:' + frame, 'basicAttack', definition.key, frame),
      customDefinition: attack,
    }));
    const repository = {
      ...gameDataRepository,
      actionPrograms: new ActionGraphDefinitionRepository(),
      getOperator: () => operator,
    };
    for (let i = 0; i < 2; i++) {
      const receiptEntries = createNodeBattle(repository, scenario, 50)
        .run()
        .receiptHistory.toArray();
      expect(
        receiptEntries
          .filter(e => e.event === 'DamageApplied')
          .map(e => e.data?.skillMultiplierPercent),
      ).toEqual([200, 300]);
    }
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
    expect(operator.entityBlackboard.EntityBB_form).toBe(7);
    for (const skill of [
      ...compiled.operators[0]!.skills,
      ...compiled.operators[0]!.skillCasts.map(binding => binding.program),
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
    const panel = compileScenarioRuntimeAssembly(createScenario(), options()).operators[0]!.panel;
    expect(() =>
      compileOperatorEntityBlackboardInitialValues({ ...perlica, entityBlackboard }, panel),
    ).toThrow('entityBlackboard');
  });

  it('derives entity blackboard values from final deck attributes, including equality', () => {
    const panel = compileScenarioRuntimeAssembly(createScenario(), options()).operators[0]!.panel;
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
    expect(compiled.operators[0]!.buffDefinitions['scenario:custom-values']).toMatchObject({
      presentation: { visible: false },
      attributeModifiers: [
        { attribute: 'criticalRate', slot: 'baseAddition', value: 0.2 },
        { attribute: 'ComboSkillCooldownScalar', slot: 'finalMultiplier', value: 0.75 },
      ],
    });
  });

  it('rejects duplicate entity blackboard initializer keys', () => {
    const panel = compileScenarioRuntimeAssembly(createScenario(), options()).operators[0]!.panel;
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
    expect(compiled.operatorControl.initialOperatorId).toBe('track:0');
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

    expect(compiled.operatorControl).toMatchObject({
      initialOperatorId: 'track:0',
      scheduledSwitches: [{ frame: 30, operatorId: 'track:1' }],
    });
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
    expect(compiled.operatorControl.initialOperatorId).toBe('track:1');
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

  it('同一武器按装备者结算属性和事件变量，只有监听器的词条不产生开场动作', () => {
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
        {
          key: 'bonus',
          levelCount: 2,
          blackboard: { sp: [11, 17] },
          eventHandlers: [
            { key: 'opening', abilityEvent: 'enterFight', sequence: { $sequence: 'gain' } },
          ],
          actionGraph: {
            main: {
              dataNodes: {
                gainAmount: { type: 'number', expression: { kind: 'blackboard', key: 'sp' } },
              },
              nodes: {
                gain: {
                  action: {
                    kind: 'changeResource',
                    parameters: {
                      resource: 'sp',
                      amount: { kind: 'valueNode', nodeId: 'gainAmount' },
                      source: { kind: 'fixed', target: 'caster' },
                      targets: { kind: 'fixed', target: 'caster' },
                    },
                  },
                  next: null,
                },
              },
            },
            macros: {},
          },
        },
      ],
    };
    for (const i of [0, 1]) {
      scenario.tracks[i] = createTestTrack('track:' + i, perlica.slug, {
        weapon: {
          weaponSlug: weapon.slug,
          level: 90,
          tuned: true,
          potential: 0,
          traitLevels: [1, i + 1],
        },
      });
    }
    const repository = {
      ...gameDataRepository,
      getWeapon: (slug: string) => (slug === weapon.slug ? weapon : null),
    };
    const compiled = compileScenarioRuntimeAssembly(scenario, { ...options(), index: repository });

    expect(compiled.operators[0]!.panel.receipt).toContainEqual({
      source: {
        kind: 'equipment',
        contribution: { kind: 'weaponTrait', slug: weapon.slug, traitKey: 'main-attribute' },
      },
      stat: perlica.mainAttribute,
      operation: 'flat',
      value: 12,
    });
    const entries = createNodeBattle(repository, scenario, 0).run().receiptHistory.toArray();
    expect(
      entries.filter(e => e.event === 'SpChanged').map(e => [e.sourceId, e.data?.requestedValue]),
    ).toEqual([
      ['track:0', 11],
      ['track:1', 17],
    ]);
    expect(
      entries.some(
        e =>
          e.event === 'OperatorUpgradeInitialized' &&
          e.data?.key === 'weapon-trait:runtime-weapon:bonus',
      ),
    ).toBe(false);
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

    expect(compiled.operators[0]!.buffDefinitions['buff.runtime-set']).toMatchObject({
      stackingType: 'unique',
    });
    expect(compiled.operators[0]!.initializationPrograms.at(-1)).toMatchObject({
      key: 'gear-set:runtime-set',
      source: { kind: 'gearSet', slug: gearSet.slug },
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
      initializationSequence: actionSteps([
        { kind: 'applyBuff', parameters: { buffs: [{ buffId: 'buff.runtime-set' }] } },
      ]),
    });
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
  const index = {
    ...base.index,
    getOperator: (slug: string) => (slug === perlica.slug ? operator : null),
  };
  const compiled = compileScenarioRuntimeAssembly(placed, { ...base, index });
  const sequence = compiled.operators[0]!.skillCasts[0]!.program.timelineActions[0]!.sequence;
  expect('steps' in sequence).toBe(false);
  const upgrade = compiled.operators[0]!.initializationPrograms[0]!;
  if (!('sequence' in upgrade)) throw new Error('missing talent initialization');
  expect('steps' in upgrade.sequence).toBe(false);
  const battle = createNodeBattle(
    {
      ...gameDataRepository,
      ...index,
      getCommonDefinitionSources: gameDataRepository.getCommonDefinitionSources,
    },
    placed,
    60,
  );
  expect(battle.run().receiptHistory.toArray()).toContainEqual(
    expect.objectContaining({
      event: 'BuffApplied',
      data: expect.objectContaining({ buffId: 'native-buff' }),
    }),
  );
  placed.tracks[0]!.skillCasts[0]!.customDefinition = {
    ...skill,
    blackboard: { ...skill.blackboard, custom_marker: 42 },
  };
  const custom = compileScenarioRuntimeAssembly(placed, { ...base, index });
  expect(custom.operators[0]!.skillCasts[0]!.program.initialBlackboard.custom_marker).toBe(42);
});
