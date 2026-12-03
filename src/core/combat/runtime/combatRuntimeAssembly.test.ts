import { EnemyLifecycle } from '../enemies/enemyLifecycle';
import { describe, expect, it, vi } from 'vitest';
import type {
  ActionGraphDefinition,
  ActionGraphNode,
  ActionGraphStep,
} from '../../../../packages/game-data-contract/src/actionGraph';
import type { CombatObjectType } from '../../../../packages/game-data-contract/src/primitives';
import type { SkillDefinition } from '../../../../packages/game-data-contract/src/skills.ts';
import { GAMEPLAY_TAG_PREDEFINE } from '../../../data/combat/gameplayTagPredefine.generated';
import { gilberta as gilbertaGeneratedOperator } from '../../../data/operators/gilberta.generated';
import { rootActionSteps } from '../../compiler/actionProgramInspection';
import type {
  CompiledOperatorPassiveProgram,
  CompiledSkillProgram,
  CompiledSkillSlotGroup,
  ResolvedActionSequence,
} from '../../compiler/combatProgram';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import type { CombatAbilityEvent } from '../events/combatAbilityEvent';

import type { CombatBuffDefinitionEntry } from '../../../../packages/game-data-contract/src/buffs';
import type { AbilityEntityChildSkillDefinition } from '../../../../packages/game-data-contract/src/skills';
import { ActionGraphDefinitionRepository } from '../../compiler/actionGraphDefinitionRepository';
import { createIndependentAbilityEntityImportResolver } from '../../compiler/compileCommonAbilityEntityImports';
import { compileIndependentBuffResource, compileSkill } from '../../compiler/compileSkill';
import {
  logicalAbilityEntityRuntimeId,
  type RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import { CombatObjectOrigins } from '../../projection/combatObjectOrigins';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatAttributeSet } from '../attributes/combatAttributes';
import { BuffDefinitionOperationTarget } from '../buffs/buffDefinitionOperationTarget';
import { CompiledCombatBuffDefinitions } from '../buffs/combatBuffDefinitions';
import { CombatBuffContainer } from '../buffs/combatBuffs';
import { createNativeEventFixture } from '../events/nativeEventTestFixture';
import { CombatVitals } from '../resources/combatVitals';
import { CombatSkillPrograms } from '../skills/combatSkillPrograms';
import type { CombatOperationExecutor } from '../skills/skillRuntime';
import { createTimelineActionState, type ActionGraphExecutionState } from '../state/actionState';
import { createBuffInstanceState } from '../state/instanceState';
import { GameplayTagPredefine } from '../tags/gameplayTagPredefine';
import { GameplayTagRegistry } from '../tags/gameplayTags';
import { CombatRuntimeAssembly, type CombatEnemyProgram } from './combatRuntimeAssembly';
import { prepareCombatRuntimeRestore } from './restoration/combatRuntimeRestorePreparation';

const emptyEnemyBuffRuntime = {
  ownerId: 'enemy',
  advanceFrame: () => undefined,
  releaseAll: () => {},
  getCountByIds: () => 0,
  finishByIds: () => 0,
  holdByIds: () => ({ release: () => undefined }),
  getCountByTags: () => 0,
  matchesEntityTags: () => false,
  findFirstByIds: () => undefined,
  findFirstByTags: () => undefined,
  finishByTags: () => 0,
};

const rejectingExecutor: CombatOperationExecutor = {
  execute: () => false,
  evaluate: () => false,
};

const gilbertaBattleSkill = gilbertaGeneratedOperator.skills.find(
  skill => skill.key === 'chr_0013_aglina_normal_skill',
) as SkillDefinition;

const compileGraphEntry = (
  revision: string,
  entry: string | null,
  nodes: Record<string, ActionGraphNode>,
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
): ResolvedActionSequence => ({
  graph: createActionGraphCompilation(
    { nodes, dataNodes },
    1,
    revision,
    {},
    { abilityEntities: {} },
  ).compileAll(),
  entry,
  callSite: revision,
});

const chainEntry = (
  revision: string,
  actions: readonly ActionGraphStep[],
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
): ResolvedActionSequence => {
  const nodes: Record<string, ActionGraphNode> = {};
  actions.forEach((action, index) => {
    nodes[`step-${index}`] = {
      action,
      next: index + 1 < actions.length ? `step-${index + 1}` : null,
    };
  });
  return compileGraphEntry(revision, actions.length === 0 ? null : 'step-0', nodes, dataNodes);
};

const testEnemy: CombatEnemyProgram = {
  id: 'enemy',
  source: { kind: 'custom', level: 90 },
  rank: 'mob',
  health: 1000,
  superArmor: 0,
  defenderAttributes: {
    defense: 0,
    shelterDamageMultiplier: 0,
    breakingAttackDamageTakenMultiplier: 1,
    resistances: {
      physical: { percent: 0, damageTakenMultiplier: 1 },
      heat: { percent: 0, damageTakenMultiplier: 1 },
      electric: { percent: 0, damageTakenMultiplier: 1 },
      cryo: { percent: 0, damageTakenMultiplier: 1 },
      nature: { percent: 0, damageTakenMultiplier: 1 },
      ether: { percent: 0, damageTakenMultiplier: 1 },
    },
  },
  stagger: {
    maximum: 100,
    knotThresholds: [0.5],
    knotBreakDurationFrames: 30,
    brokenDurationFrames: 300,
    finisherSpRecovery: 100,
  },
};

function asBuffRuntime(container: CombatBuffContainer<string>) {
  return {
    ownerId: container.ownerId,
    entityBlackboard: container.entityBlackboard,
    advanceFrame: () => container.tick(1 / 30),
    releaseAll: () => container.releaseAll(),
    getCountByIds: (ids: readonly string[]) => container.getCountByIds(ids),
    findFirstByIds: (ids: readonly string[]) => container.findFirstByIds(ids),
    finishByIds: (ids: readonly string[], reason: 'early' | 'absorbed' | 'other') =>
      container.finishByIds(ids, reason),
    holdByIds: (ids: readonly string[]) => container.holdByIds(ids),
    getCountByTags: (...args: Parameters<typeof container.getCountByTags>) =>
      container.getCountByTags(...args),
    matchesEntityTags: (...args: Parameters<typeof container.matchesEntityTags>) =>
      container.matchesEntityTags(...args),
    findFirstByTags: (...args: Parameters<typeof container.findFirstByTags>) =>
      container.findFirstByTags(...args),
    finishByTags: (...args: Parameters<typeof container.finishByTags>) =>
      container.finishByTags(...args),
  };
}

type TestSkillProgram = CompiledSkillProgram & { readonly castId?: string };

function skill(
  overrides: Partial<CompiledSkillProgram> & { readonly castId?: string } = {},
): TestSkillProgram {
  return {
    operatorId: 'operator',
    skillGroupKey: 'battleSkill',
    skillId: 'skill',
    skillType: 'battleSkill',
    skillLevel: 1,
    initialBlackboard: {},
    timelineBlockFrames: 2,
    costFrame: 1,
    costs: [{ resource: 'sp', value: 100 }],
    timelineActions: [],
    ...overrides,
  };
}

it('被动写入EntityBB由同角色主动技能读取，而非留在被动局部板', () => {
  const program = skill({
    costFrame: undefined,
    costs: [],
    timelineActions: [
      {
        startFrame: 0,
        sequence: chainEntry(
          'passive-entitybb-writer',
          [
            {
              kind: 'changeResource',
              parameters: {
                resource: 'ultimateEnergy',
                source: { kind: 'fixed' as const, target: 'caster' as const },
                targets: { kind: 'fixed' as const, target: 'caster' as const },
                amount: { kind: 'valueNode', nodeId: 'input_1' },
                coefficient: { kind: 'constant', value: 1 },
              },
            },
          ],
          {
            input_1: { type: 'number', expression: { kind: 'blackboard', key: 'EntityBB_value' } },
          },
        ),
      },
    ],
  });
  const passive: CompiledOperatorPassiveProgram = {
    key: 'writer',
    initialBlackboard: {},
    enableSequence: chainEntry('passive-writer-enable', [
      {
        kind: 'modifyActionValue',
        parameters: {
          key: 'EntityBB_value',
          operation: 'assign',
          value: { kind: 'constant', value: 7 },
        },
      },
    ]),
  };
  const assembly = createAssembly(
    [program],
    undefined,
    undefined,
    emptyEnemyBuffRuntime,
    undefined,
    testEnemy,
    undefined,
    undefined,
    { EntityBB_value: 1 },
    undefined,
    undefined,
    undefined,
    [passive],
  );
  expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
  expect(assembly.resources.getUltimateEnergy('operator')).toBe(7);
});

function nativeEventRuntimeOptions() {
  const native = createNativeEventFixture();
  return {
    registerCombatAbilityEvent: native.register,
    emitAbilityEvent: ((_owner, event, payload) =>
      native.dispatcher.dispatch({ event, payload } as CombatAbilityEvent, [])) as NonNullable<
      ConstructorParameters<typeof CombatRuntimeAssembly>[0]['emitAbilityEvent']
    >,
  };
}

function createAssembly(
  input:
    | readonly TestSkillProgram[]
    | {
        enemyInstances?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['enemyInstances'];
        programs: readonly TestSkillProgram[];
        playerActionRoutes?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['operators'][number]['playerActionRoutes'];
        attackCacheSeconds?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['attackCacheSeconds'];
        skillCasts?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['operators'][number]['skillCasts'];
        definitionSkillPrograms?: readonly CompiledSkillProgram[];
        skillCooldownPrograms?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['operators'][number]['skillCooldownPrograms'];
        createOperationExecutor?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['createOperationExecutor'];
        emitAbilityEvent?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['emitAbilityEvent'];
        registerCombatAbilityEvent: NonNullable<
          ConstructorParameters<typeof CombatRuntimeAssembly>[0]['registerCombatAbilityEvent']
        >;
        registerPassiveAbilityEventAction?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['registerPassiveAbilityEventAction'];
        combatSkillPrograms?: CombatSkillPrograms;
        dodgeProgram?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['operators'][number]['dodgeProgram'];
        dodgeInputs?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['dodgeInputs'];
        dashTiming?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['dashTiming'];
        createOperatorBuffRuntime?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['createOperatorBuffRuntime'];
        skillAvailabilityTags?: GameplayTagPredefine;
        resolveDashControllerState?: ConstructorParameters<
          typeof CombatRuntimeAssembly
        >[0]['resolveDashControllerState'];
      },
  isOperatorControlled?: (operatorId: string, frame: number) => boolean,
  resolveVitals?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['resolveVitals'],
  enemyBuffRuntime: ConstructorParameters<
    typeof CombatRuntimeAssembly
  >[0]['enemyBuffRuntime'] = emptyEnemyBuffRuntime,
  createOperatorBuffRuntime?: ConstructorParameters<
    typeof CombatRuntimeAssembly
  >[0]['createOperatorBuffRuntime'],
  enemy: CombatEnemyProgram = testEnemy,
  timeDilation?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['timeDilation'],
  createAbilityEntityBuffRuntime?: ConstructorParameters<
    typeof CombatRuntimeAssembly
  >[0]['createAbilityEntityBuffRuntime'],
  initialEntityBlackboard?: Readonly<Record<string, number>>,
  skillSlotGroups?: readonly CompiledSkillSlotGroup[],
  emitAbilityEvent?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['emitAbilityEvent'],
  buffDefinitions?: ConstructorParameters<
    typeof CombatRuntimeAssembly
  >[0]['operators'][number]['buffDefinitions'],
  passivePrograms?: readonly CompiledOperatorPassiveProgram[],
  panel?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['operators'][number]['panel'],
  inputs?: ConstructorParameters<typeof CombatRuntimeAssembly>[0]['inputs'],
  playerActionRoutes?: ConstructorParameters<
    typeof CombatRuntimeAssembly
  >[0]['operators'][number]['playerActionRoutes'],
  skillAvailabilityTags?: GameplayTagPredefine,
): CombatRuntimeAssembly {
  const testPrograms = 'programs' in input ? input.programs : input;
  const routes = ('programs' in input ? input.playerActionRoutes : undefined) ?? playerActionRoutes;
  const programs = testPrograms.flatMap(program => (program.castId === undefined ? [program] : []));
  const skillCasts = [
    ...('programs' in input ? (input.skillCasts ?? []) : []),
    ...testPrograms.flatMap(program => {
      const { castId, ...definition } = program;
      return castId === undefined ? [] : [{ castId, program: definition }];
    }),
  ];
  for (const binding of skillCasts) {
    if (
      programs.some(program => program.skillId === binding.program.skillId) ||
      ('programs' in input &&
        input.definitionSkillPrograms?.some(program => program.skillId === binding.program.skillId))
    )
      continue;
    programs.push(binding.program);
  }
  const resolvedSkillAvailabilityTags =
    ('programs' in input ? input.skillAvailabilityTags : undefined) ?? skillAvailabilityTags;
  const resolvedCreateOperatorBuffRuntime =
    ('programs' in input ? input.createOperatorBuffRuntime : undefined) ??
    createOperatorBuffRuntime;
  return new CombatRuntimeAssembly({
    comboSkillPendingInterval: 5,
    ...nativeEventRuntimeOptions(),
    ...('programs' in input
      ? { registerCombatAbilityEvent: input.registerCombatAbilityEvent }
      : {}),
    ...('programs' in input && input.emitAbilityEvent
      ? { emitAbilityEvent: input.emitAbilityEvent }
      : {}),
    ...('programs' in input && input.registerPassiveAbilityEventAction
      ? { registerPassiveAbilityEventAction: input.registerPassiveAbilityEventAction }
      : {}),
    ...(resolvedSkillAvailabilityTags === undefined
      ? {}
      : { skillAvailabilityTags: resolvedSkillAvailabilityTags }),
    ...('programs' in input && input.resolveDashControllerState !== undefined
      ? { resolveDashControllerState: input.resolveDashControllerState }
      : {}),
    ...('programs' in input && input.attackCacheSeconds !== undefined
      ? { attackCacheSeconds: input.attackCacheSeconds }
      : {}),
    ...('programs' in input && input.combatSkillPrograms !== undefined
      ? { combatSkillPrograms: input.combatSkillPrograms }
      : {}),
    enemy,
    ...('programs' in input ? { enemyInstances: input.enemyInstances } : {}),
    resources: {
      sp: 100,
      maxSp: 300,
      returnedSp: 0,
      sharedSpGain: { baseGainEfficiency: 1 },
      spRecovery: { valuePerSecond: 30, pauseDuration: 1, pauseRemaining: 0 },
      ultimateEnergySystemUnlocked: true,
      normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
      squad: [
        {
          operatorId: 'operator',
          ultimateEnergy: 0,
          maxUltimateEnergy: 100,
          ultimateEnergyGainMultiplier: 1,
          allowedUltimateEnergyRecoveryTags: null,
        },
      ],
    },
    enemyBuffRuntime,
    ...(timeDilation === undefined ? {} : { timeDilation }),
    operators: [
      {
        operatorId: 'operator',
        skills: programs,
        ...(skillCasts.length === 0 ? {} : { skillCasts }),
        ...('programs' in input && input.skillCooldownPrograms !== undefined
          ? { skillCooldownPrograms: input.skillCooldownPrograms }
          : {}),
        ...('programs' in input && input.definitionSkillPrograms !== undefined
          ? { definitionSkillPrograms: input.definitionSkillPrograms }
          : {}),
        ...('programs' in input && input.dodgeProgram !== undefined
          ? { dodgeProgram: input.dodgeProgram }
          : {}),
        ...(buffDefinitions === undefined ? {} : { buffDefinitions }),
        ...(skillSlotGroups === undefined ? {} : { skillSlotGroups }),
        ...(routes === undefined ? {} : { playerActionRoutes: routes }),
        ...(initialEntityBlackboard === undefined ? {} : { initialEntityBlackboard }),
        ...(passivePrograms === undefined ? {} : { passivePrograms }),
        ...(panel === undefined ? {} : { panel }),
      },
    ],
    createOperationExecutor:
      'programs' in input && input.createOperationExecutor !== undefined
        ? input.createOperationExecutor
        : () => rejectingExecutor,
    ...(inputs === undefined ? {} : { inputs }),
    ...('programs' in input && input.dodgeInputs !== undefined
      ? { dodgeInputs: input.dodgeInputs }
      : {}),
    ...('programs' in input && input.dashTiming !== undefined
      ? { dashTiming: input.dashTiming }
      : {}),
    ...(resolvedCreateOperatorBuffRuntime === undefined
      ? {}
      : { createOperatorBuffRuntime: resolvedCreateOperatorBuffRuntime }),
    ...(createAbilityEntityBuffRuntime === undefined ? {} : { createAbilityEntityBuffRuntime }),
    ...(isOperatorControlled === undefined ? {} : { isOperatorControlled }),
    ...(resolveVitals === undefined
      ? {}
      : {
          resolveVitals,
          resolveOperatorVitals: (operatorId: string) => resolveVitals('caster', operatorId),
        }),
    ...(emitAbilityEvent === undefined ? {} : { emitAbilityEvent }),
  });
}

describe('CombatRuntimeAssembly', () => {
  it('固定敌人初始化后入战一次，逐帧推进不重放敌人入战事件', () => {
    const events: { entity: string; event: string; payload: unknown }[] = [];
    const assembly = createAssembly({
      programs: [],
      registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
      emitAbilityEvent: (entity, event, payload) => {
        events.push({ entity, event, payload });
      },
    });
    expect(events.filter(item => item.event === 'enemyEnterFight')).toEqual([
      { entity: 'enemy', event: 'enemyEnterFight', payload: { sourceId: 'enemy' } },
    ]);
    assembly.advanceFrame();
    assembly.advanceFrame();
    expect(events.filter(item => item.event === 'enemyEnterFight')).toHaveLength(1);
  });

  it.each([
    ['comboSkill', 0, 25],
    ['comboSkill', 40, 65],
    ['normalSkill', 0, 15],
    ['attack', 0, 0],
    ['ultimateSkill', 0, 0],
  ] as const)('原生 %s 的基础技力 %i 独立叠加对应费用属性', (nativeSkillType, base, expected) => {
    const attributes = new CombatAttributeSet<string>();
    attributes.define('AtbCostAddition', 15, {});
    attributes.define('ComboSkillAtbCostAddition', 25, {});
    const container = new CombatBuffContainer<string>('operator', attributes);
    const assembly = createAssembly({
      registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
      programs: [
        skill({
          nativeSkillType,
          costs: base ? [{ resource: 'sp', value: base }] : [],
          costFrame: 0,
        }),
      ],
      createOperatorBuffRuntime: () => ({
        ...asBuffRuntime(container),
        getAttributeValue: key => attributes.get(key),
      }),
    });
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(assembly.resources.sp).toBe(100 - expected);
  });

  it('连携技附加费用记录资源不足，并在实际扣费时重读', () => {
    const attributes = new CombatAttributeSet<string>();
    attributes.define('ComboSkillAtbCostAddition', 101, {});
    const container = new CombatBuffContainer<string>('operator', attributes);
    const create = () =>
      createAssembly({
        registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
        programs: [
          skill({
            nativeSkillType: 'comboSkill',
            costs: [],
            costFrame: 2,
            cooldownFrames: 30,
            timelineBlockFrames: 4,
            naturalDurationFrames: 4,
          }),
        ],
        createOperatorBuffRuntime: () => ({
          ...asBuffRuntime(container),
          getAttributeValue: key => attributes.get(key),
        }),
      });
    const unavailable = create();
    expect(unavailable.tryStartSkill('operator', 'skill')).toBe(true);
    expect(unavailable.receipt.entries.some(e => e.event === 'SkillCostUnavailableAtStart')).toBe(
      true,
    );
    attributes.setRawValue('ComboSkillAtbCostAddition', 25);
    const assembly = create();
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(assembly.resources.sp).toBe(100);
    attributes.setRawValue('ComboSkillAtbCostAddition', 10);
    assembly.advanceFrames(3);
    expect(
      assembly.receipt.entries.find(e => e.event === 'SkillCostApplied')?.data?.nonReturnedSpCost,
    ).toBe(10);
  });

  it('缺少未查明的闪避数据时保留输入并记录局部告警，不终止整场模拟', () => {
    const current = skill({
      skillId: 'current',
      costs: [],
      timelineBlockFrames: 30,
      exclusiveFrame: 30,
    });
    const assembly = createAssembly({
      programs: [current],
      registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
    });
    expect(assembly.tryStartSkill('operator', 'current')).toBe(true);

    expect(() =>
      assembly.advanceInputFrame({
        dodges: [
          { kind: 'dash', dodgeId: 'd1', operatorId: 'operator', direction: 'forward' },
          { kind: 'perfectDodgeSuccess', dodgeId: 'd1', operatorId: 'operator' },
        ],
      }),
    ).not.toThrow();

    expect(assembly.stateGraph.operators.get('operator')?.center).toMatchObject({
      state: 'dash',
      dashId: 'd1',
      dashTimingKnown: false,
    });
    expect(assembly.receipt.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ event: 'SkillInterrupted' }),
        expect.objectContaining({
          event: 'DashInputExecuted',
          data: expect.objectContaining({ timingKnown: false }),
        }),
        expect.objectContaining({
          event: 'DodgeInputForced',
          data: expect.objectContaining({
            dodgeId: 'd1',
            operatorNotControlled: true,
          }),
        }),
        expect.objectContaining({
          event: 'DodgeInputPartiallySimulated',
          data: expect.objectContaining({
            dodgeId: 'd1',
            missingDashTiming: true,
            missingDodgeProgram: true,
            missingDashTagRules: true,
          }),
        }),
        expect.objectContaining({
          event: 'PerfectDodgeDeclarationForced',
          data: expect.objectContaining({
            dodgeId: 'd1',
            missingDodgeProgram: true,
            dashNotActive: false,
          }),
        }),
      ]),
    );
  });

  it('步态共用最后写入槽，结束后写动作不恢复先写限制，计数归零才清除', () => {
    const program = skill({
      costs: [],
      costFrame: undefined,
      timelineBlockFrames: 10,
      timelineActions: [5, 2].map((endFrame, i) => ({
        startFrame: 0,
        endFrame,
        sequence: chainEntry('gait-' + i, [
          {
            kind: 'limitMovementGait',
            parameters: { min: 'Walk', max: i === 0 ? 'Sprint' : 'Run' },
          },
        ]),
      })),
    });
    const first = createAssembly([program]);
    first.tryStartSkill('operator', 'skill');
    first.advanceFrame();
    const ability = first.stateGraph.operators.get('operator')!.ability;
    expect(ability.movementGaitActionCount).toBe(2);
    first.advanceFrame();
    expect(ability.movementGaitActionCount).toBe(1);
    expect(ability.skillMovementGaitLimit?.max).toBe('Run');
    expect(
      structuredClone(first.stateGraph).operators.get('operator')!.ability.skillMovementGaitLimit
        ?.max,
    ).toBe('Run');
    first.advanceInputFrame({
      dodges: [
        { kind: 'dash', dodgeId: 'restricted', operatorId: 'operator', direction: 'forward' },
      ],
    });
    expect(first.receipt.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'DodgeInputForced',
          data: expect.objectContaining({ dodgeId: 'restricted', movementGaitTooLow: true }),
        }),
      ]),
    );
    const expired = createAssembly([program]);
    expired.tryStartSkill('operator', 'skill');
    for (let i = 0; i < 6; i++) expired.advanceFrame();
    expect(expired.stateGraph.operators.get('operator')!.ability.movementGaitActionCount).toBe(0);
    expect(expired.stateGraph.operators.get('operator')!.ability.skillMovementGaitLimit).toBeNull();
    expired.advanceInputFrame({
      dodges: [{ kind: 'dash', dodgeId: 'expired', operatorId: 'operator', direction: 'forward' }],
    });
    expect(
      expired.receipt.entries
        .filter(entry => entry.event === 'DodgeInputForced')
        .every(entry => entry.data?.movementGaitTooLow !== true),
    ).toBe(true);
  });

  it('原生闪避标签门禁逐项告警，但时间轴声明的 Dash 仍然执行', () => {
    const table = new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE);
    const container = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
    container.addEntityTags([
      table.getQuery('InImmobilized').tags[0]!,
      table.getQuery('InDisableDash').tags[0]!,
      table.getTag('SuperArmor'),
    ]);
    const assembly = createAssembly({
      programs: [],
      registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
      createOperatorBuffRuntime: () => asBuffRuntime(container),
      skillAvailabilityTags: table,
      resolveDashControllerState: () => ({
        playerActionEnabled: false,
        movementGaitAllowsDash: false,
        isInAir: true,
      }),
    });

    assembly.advanceInputFrame({
      dodges: [{ kind: 'dash', dodgeId: 'blocked', operatorId: 'operator', direction: 'forward' }],
    });

    expect(assembly.receipt.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'DashInputExecuted',
          producedBy: {
            kind: 'action',
            ownerId: 'operator',
            actionId: 'dash:blocked',
          },
        }),
        expect.objectContaining({
          event: 'DodgeInputForced',
          data: expect.objectContaining({
            dodgeId: 'blocked',
            inImmobilized: true,
            inDisableDash: true,
            hasSuperArmor: true,
            playerActionDisabled: true,
            movementGaitTooLow: true,
            isInAir: true,
          }),
        }),
      ]),
    );
  });

  it('Dash 中断当前技能并附着原生 Buff，成功事实经原生监听请求隐藏 Dodge 技能', () => {
    const container = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
    const buffRuntime = new BuffDefinitionOperationTarget(container, {
      get: () => undefined,
      compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
    });
    const current = skill({
      skillId: 'current',
      costs: [],
      timelineBlockFrames: 30,
      exclusiveFrame: 30,
    });
    const dodge = skill({
      skillGroupKey: 'dodge',
      skillId: 'perfectDodge',
      skillType: 'dodge',
      nativeSkillType: 'dodge',
      costs: [],
      costFrame: undefined,
      timelineBlockFrames: 2,
      exclusiveFrame: 2,
    });
    let assembly!: CombatRuntimeAssembly;
    assembly = createAssembly(
      {
        programs: [current, dodge],
        skillCooldownPrograms: [current, dodge],
        registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
        emitAbilityEvent: (_operatorId, event) => {
          if (event !== 'beforeTakeDamage') return;
          assembly.requestPostSkillCast('operator', {
            skillId: 'perfectDodge',
            resolveSkillSlot: false,
          });
        },
        dodgeProgram: {
          skillId: 'perfectDodge',
          dashBuffs: [{ buffId: 'dash-buff', blackboard: { dodgeSkillId: 'perfectDodge' } }],
        },
        dashTiming: {
          dashOffsetFrames: 30,
          skillOffsetFrames: 30,
          blockAttackFramesInDash: 2,
          allowAttackAfterFramesInDash: 4,
          blockAttackFramesInPerfectDodge: 2,
          allowAttackAfterFramesInPerfectDodge: 4,
          blockDashAfterPerfectDodgeFrames: 3,
          dashInputCooldownFrames: 24,
          dashSecondDashIntervalFrames: 9,
        },
      },
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      () => buffRuntime,
      testEnemy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { 'dash-buff': { stackingType: 'unique' } },
    );
    expect(assembly.tryStartSkill('operator', 'current')).toBe(true);

    assembly.advanceInputFrame({
      dodges: [
        { kind: 'dash', dodgeId: 'd1', operatorId: 'operator', direction: 'forward' },
        { kind: 'perfectDodgeSuccess', dodgeId: 'd1', operatorId: 'operator' },
      ],
    });
    assembly.advanceInputFrame({});

    expect(
      assembly.receipt.entries.findLast(entry => entry.event === 'SkillStarted')?.data?.skillId,
    ).toBe('perfectDodge');
    expect(assembly.stateGraph.operators.get('operator')?.center).toMatchObject({
      state: 'free',
      dashId: null,
      perfectDodgeActive: false,
      perfectDodgeConsumed: true,
    });
    expect(container.getCountByIds(['dash-buff'])).toBe(0);
    expect(assembly.receipt.entries.map(entry => entry.event)).toEqual(
      expect.arrayContaining([
        'SkillInterrupted',
        'DashInputExecuted',
        'PerfectDodgeDeclared',
        'PerfectDodgeSkillStarted',
      ]),
    );
  });

  it('Buff 容器接入干员节点并与技能共用实体黑板，清理不改写副本', () => {
    const container = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
    const target = new BuffDefinitionOperationTarget(container, { get: () => undefined });
    const assembly = createAssembly(
      [skill()],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      () => target,
    );
    const operator = assembly.stateGraph.operators.get('operator')!;
    expect(operator.buffs).toBe(container.runtimeState);
    expect(operator.buffs!.entityBlackboard).toBe(operator.blackboard);
    container.add({ id: 'test', stackingType: 'unlimited' }, 'operator');
    const saved = structuredClone(assembly.stateGraph);
    container.finishByIds(['test'], 'other');
    container.recycleFinishedBuffs();
    expect(saved.operators.get('operator')!.buffs!.instances.size).toBe(1);
    expect(operator.buffs!.instances.size).toBe(0);
    expect(saved.operators.get('operator')!.buffs!.entityBlackboard).toBe(
      saved.operators.get('operator')!.blackboard,
    );
  });

  it('固定定义相同时，不同未来块的身份和黑板不进入相同前缀的数据图', () => {
    const build = (futureId: string, futureValue: number) =>
      createAssembly({
        programs: [
          skill({ castId: 'prefix' }),
          skill({ castId: futureId, initialBlackboard: { futureValue } }),
        ],
        definitionSkillPrograms: [skill()],
        ...nativeEventRuntimeOptions(),
      });
    const a = build('future-a', 11);
    const b = build('future-b', 99);
    expect(a.stateGraph).toEqual(b.stateGraph);
    a.tryStartPlayerInput('operator', 'skill', 'prefix');
    b.tryStartPlayerInput('operator', 'skill', 'prefix');
    expect(a.stateGraph.operators.get('operator')!.ability.currentSkillKey).toBe(
      'skill\u0000prefix',
    );
    a.advanceFrame();
    b.advanceFrame();
    expect(a.stateGraph).toEqual(b.stateGraph);
    expect([...a.stateGraph.operators.get('operator')!.skills.keys()]).toEqual([
      'skill\u0000',
      'skill\u0000prefix',
    ]);
    const saved = structuredClone(a.stateGraph);
    const savedOperator = saved.operators.get('operator')!;
    expect(savedOperator.cooldowns.get('skill')).toBe(
      savedOperator.skills.get('skill\u0000')!.cooldown,
    );
    expect(savedOperator.cooldowns.get('skill')).toBe(
      savedOperator.skills.get('skill\u0000prefix')!.cooldown,
    );
    expect(saved.operators.get('operator')!.skills.get('skill\u0000')!.blackboard.entity).toBe(
      saved.operators.get('operator')!.skills.get('skill\u0000prefix')!.blackboard.entity,
    );
    a.tryStartPlayerInput('operator', 'skill', 'future-a');
    expect(a.stateGraph.operators.get('operator')!.skills.has('skill\u0000future-a')).toBe(true);
    expect(saved.operators.get('operator')!.skills.has('skill\u0000future-a')).toBe(false);
    expect(
      saved.operators.get('operator')!.skills.get('skill\u0000prefix')!.blackboard.entity,
    ).toBe(saved.operators.get('operator')!.blackboard);
    expect(saved.operators.get('operator')!.ability.currentSkillKey).toBeNull();
  });

  it('只配置冷却而没有施放实例的技能也进入数据图', () => {
    const assembly = createAssembly({
      programs: [],
      skillCooldownPrograms: [skill({ skillId: 'unplaced', cooldownFrames: 100, costFrame: 0 })],
      ...nativeEventRuntimeOptions(),
    });
    const operator = assembly.stateGraph.operators.get('operator')!;
    expect(operator.skills.size).toBe(0);
    expect([...operator.cooldowns.keys()]).toEqual(['unplaced']);
    const saved = structuredClone(assembly.stateGraph);
    expect(saved.operators.get('operator')!.cooldowns.get('unplaced')).toEqual(
      operator.cooldowns.get('unplaced'),
    );
    expect(saved.operators.get('operator')!.cooldowns.get('unplaced')).not.toBe(
      operator.cooldowns.get('unplaced'),
    );
  });

  it('有固定定义的未来技能块在提交时才创建执行器，重复输入不重复创建', () => {
    const created: (string | undefined)[] = [];
    const definition = skill();
    const placed = skill({ castId: 'future' });
    const assembly = createAssembly({
      programs: [placed],
      definitionSkillPrograms: [definition],
      ...nativeEventRuntimeOptions(),
      createOperationExecutor: context => {
        created.push(context.castId);
        return rejectingExecutor;
      },
    });
    expect(created).not.toContain('future');
    assembly.advanceFrame();
    expect(created).not.toContain('future');
    assembly.tryStartPlayerInput('operator', placed.skillId, 'future');
    expect(created.filter(id => id === 'future')).toHaveLength(1);
    assembly.tryStartPlayerInput('operator', placed.skillId, 'future');
    expect(created.filter(id => id === 'future')).toHaveLength(1);
  });

  it('共享层引用正式运行数据，复制后不会被后续帧和事件改写', () => {
    const assembly = createAssembly([]);
    const state = assembly.sharedState;
    expect(state.clock).toBe(assembly.clock.runtimeState);
    expect(state.resources).toBe(assembly.resources.runtimeState);
    expect(state).not.toHaveProperty('receipts');
    expect(state.comboWindows).toBe(assembly.comboWindows.runtimeState);
    const saved = structuredClone(state);
    const savedHistory = assembly.receipt.history.snapshot();
    assembly.comboWindows.open('operator', 'combo');
    assembly.ultimatePresentation.setActive(true, 'operator', 'hide');
    assembly.advanceFrame();
    expect(state.clock.frame).toBe(saved.clock.frame + 1);
    expect(state.comboWindows.records.size).toBe(1);
    expect(state.ultimatePresentation.inUltimateCasting).toBe(true);
    expect(saved.comboWindows.records.size).toBe(0);
    expect(saved.ultimatePresentation.inUltimateCasting).toBe(false);
    expect(assembly.receipt.history.length).toBeGreaterThan(savedHistory.length);
  });

  it('整场恢复预检接受完整复制图，并拒绝丢失程序或共享引用的候选', () => {
    const definition = skill();
    const placed = skill();
    const operator = {
      operatorId: 'operator',
      skills: [],
      definitionSkillPrograms: [definition],
      skillCasts: [{ castId: 'future', program: placed }],
    };
    const assembly = createAssembly({
      programs: [],
      skillCasts: operator.skillCasts,
      definitionSkillPrograms: [definition],
      ...nativeEventRuntimeOptions(),
    });
    const saved = structuredClone(assembly.stateGraph);

    const prepared = prepareCombatRuntimeRestore(saved, [operator], assembly.combatSkillPrograms);

    expect(prepared.graph).toBe(saved);
    expect(prepared.operators).toBe(saved.operators);
    expect(prepared.skills.get('operator')![0]!.state).toBe(
      saved.operators.get('operator')!.skills.get('skill\u0000'),
    );
    expect(prepared.skills.get('operator')![0]!.fixed.program).toBe(definition);
    expect(() => prepareCombatRuntimeRestore(saved, [operator], new CombatSkillPrograms())).toThrow(
      "combat skill program 'operator",
    );
    const missingSkill = structuredClone(saved);
    missingSkill.operators.get('operator')!.skills.delete('skill\u0000');
    expect(() =>
      prepareCombatRuntimeRestore(missingSkill, [operator], assembly.combatSkillPrograms),
    ).toThrow("restored operator 'operator' is missing skill");
    const splitCooldown = structuredClone(saved);
    const splitOperator = splitCooldown.operators.get('operator')!;
    splitOperator.skills.set('skill\u0000', {
      ...splitOperator.skills.get('skill\u0000')!,
      cooldown: structuredClone(splitOperator.cooldowns.get('skill')!),
    });
    expect(() =>
      prepareCombatRuntimeRestore(splitCooldown, [operator], assembly.combatSkillPrograms),
    ).toThrow("restored skill 'operator:skill");
    const wrongOrder = structuredClone(saved);
    (wrongOrder.shared.resources.squad[0] as { operatorId: string }).operatorId = 'other';
    expect(() =>
      prepareCombatRuntimeRestore(wrongOrder, [operator], assembly.combatSkillPrograms),
    ).toThrow('restored resource squad order does not match combat operators');
    const splitResources = structuredClone(saved);
    const member = splitResources.shared.resources.squad[0]!;
    splitResources.shared.resources.operators.set(member.operatorId, structuredClone(member));
    expect(() =>
      prepareCombatRuntimeRestore(splitResources, [operator], assembly.combatSkillPrograms),
    ).toThrow("restored resource operator 'operator' uses another ledger");
    const missingAttachedBuff = structuredClone(saved);
    missingAttachedBuff.operators
      .get('operator')!
      .skills.get('skill\u0000')!
      .execution.attachedBuffs.set('["enemy",99]', { ownerId: 'enemy', instanceId: 99 });
    expect(() =>
      prepareCombatRuntimeRestore(missingAttachedBuff, [operator], assembly.combatSkillPrograms),
    ).toThrow('restored attached Buff');

    const missingActionBuff = structuredClone(saved);
    const actionSequence: ActionGraphExecutionState = {
      revision: 'restore-preflight',
      entry: 'step-0',
      invocation: 'restore-preflight/invocation',
      callSite: 'restore-preflight',
      closed: false,
      nodes: new Map([
        [
          'step-0',
          {
            lifecycle: { state: 'started', executeResult: true, executionPermitted: true },
            data: {
              kind: 'buffHold',
              buffs: {
                active: true,
                references: [{ ownerId: 'enemy', instanceId: 100 }],
              },
            },
          },
        ],
      ]),
    };
    missingActionBuff.operators.get('operator')!.skills.get('skill\u0000')!.timeline = {
      scheduling: createTimelineActionState(),
      sequences: [actionSequence],
    };
    expect(() =>
      prepareCombatRuntimeRestore(missingActionBuff, [operator], assembly.combatSkillPrograms),
    ).toThrow('restored action-owned Buff');
  });

  it('整场恢复预检拒绝脱离干员实体黑板的被动状态', () => {
    const definition = skill();
    const passive: CompiledOperatorPassiveProgram = {
      key: 'passive',
      initialBlackboard: {},
      enableSequence: chainEntry('restore-detached-passive-enable', []),
    };
    const operator = {
      operatorId: 'operator',
      skills: [definition],
      passivePrograms: [passive],
    };
    const assembly = createAssembly(
      [definition],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      [passive],
    );
    const saved = structuredClone(assembly.stateGraph);
    const passiveState = saved.operators.get('operator')!.passives.get('passive')!;
    Object.defineProperty(passiveState.blackboard, 'entity', {
      value: structuredClone(saved.operators.get('operator')!.blackboard),
    });

    expect(() =>
      prepareCombatRuntimeRestore(saved, [operator], assembly.combatSkillPrograms),
    ).toThrow("restored passive 'operator:passive' uses another entity blackboard");
  });

  it('整场恢复预检在创建对象前拒绝能力实体 Buff 容器的不完整拓扑', () => {
    const definition = skill();
    const operator = {
      operatorId: 'operator',
      skills: [definition],
    };
    const assembly = createAssembly([definition]);
    const target = assembly.abilityEntities.spawn({
      abilityEntityId: 'summon',
      definition: { lifetime: { kind: 'limited', durationSeconds: 10 } },
      ownerId: 'operator',
      source: { kind: 'operator', operatorId: 'operator' },
    });
    if (target.kind !== 'abilityEntity') throw new Error('test entity was not created');
    const entity = assembly.stateGraph.instances.abilityEntities.instances.get(target.instanceId)!;
    const buffs = new CombatBuffContainer(
      logicalAbilityEntityRuntimeId(target.instanceId),
      new CombatAttributeSet<string>(),
      undefined,
      null,
      ActionBlackboard.bindRuntimeState(entity.blackboard),
    );
    entity.buffContainerCreated = true;
    entity.buffs = buffs.runtimeState;
    const valid = structuredClone(assembly.stateGraph);

    expect(() =>
      prepareCombatRuntimeRestore(valid, [operator], assembly.combatSkillPrograms),
    ).not.toThrow();

    const missing = structuredClone(valid);
    missing.instances.abilityEntities.instances.get(target.instanceId)!.buffs = null;
    expect(() =>
      prepareCombatRuntimeRestore(missing, [operator], assembly.combatSkillPrograms),
    ).toThrow(`restored AbilityEntity '${target.instanceId}' created Buff container has no data`);

    const splitBlackboard = structuredClone(valid);
    const splitEntity = splitBlackboard.instances.abilityEntities.instances.get(target.instanceId)!;
    splitEntity.buffs = {
      ...splitEntity.buffs!,
      entityBlackboard: structuredClone(splitEntity.blackboard),
    };
    expect(() =>
      prepareCombatRuntimeRestore(splitBlackboard, [operator], assembly.combatSkillPrograms),
    ).toThrow(`restored AbilityEntity '${target.instanceId}' Buffs use another blackboard`);

    const duplicateChildOwner = structuredClone(valid);
    const duplicateEntity = duplicateChildOwner.instances.abilityEntities.instances.get(
      target.instanceId,
    )!;
    const ownerId = logicalAbilityEntityRuntimeId(target.instanceId);
    const child = createBuffInstanceState({
      ownerId,
      instanceId: 1,
      definitionId: 'child',
      sourceId: 'operator',
    });
    duplicateEntity.buffs!.instances.set(1, child);
    duplicateEntity.childBuffs.push(child.identity, child.identity);
    expect(() =>
      prepareCombatRuntimeRestore(duplicateChildOwner, [operator], assembly.combatSkillPrograms),
    ).toThrow(`restored AbilityEntity child Buff '["${ownerId}",1]' has multiple owners`);
  });

  it.each([
    { scope: 'global', scale: 0.5, blockFrames: 2, nextFrame: 5, instant: false, frozenFrames: 0 },
    { scope: 'entity', scale: 0.5, blockFrames: 2, nextFrame: 5, instant: false, frozenFrames: 0 },
    { scope: 'global', scale: 1, blockFrames: 0, nextFrame: 1, instant: false, frozenFrames: 0 },
    { scope: 'global', scale: 1, blockFrames: 2, nextFrame: 1, instant: true, frozenFrames: 0 },
    { scope: 'global', scale: 0, blockFrames: 2, nextFrame: 6, instant: false, frozenFrames: 3 },
  ] as const)(
    '持久组按 $scope 时钟的实际块边界接续，块宽 $blockFrames，旁路 $instant',
    ({ scope, scale, blockFrames, nextFrame, instant, frozenFrames }) => {
      const programs = ['a', 'b', 'c'].map(castId =>
        skill({
          skillId: castId,
          castId,
          costs: [],
          costFrame: undefined,
          timelineBlockFrames: blockFrames,
          // 自然周期明显大于块宽，防止把自然结束误当成组内衔接点。
          naturalDurationFrames: 300,
          ...(instant
            ? {
                switchToBuffCast: {
                  asSkillCast: true,
                  sequence: chainEntry('switch-buff-cast', []),
                },
              }
            : {}),
        }),
      );
      const assembly = new CombatRuntimeAssembly({
        comboSkillPendingInterval: 5,
        ...nativeEventRuntimeOptions(),
        enemy: testEnemy,
        enemyBuffRuntime: emptyEnemyBuffRuntime,
        resources: {
          sp: 100,
          maxSp: 300,
          returnedSp: 0,
          sharedSpGain: { baseGainEfficiency: 1 },
          spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
          ultimateEnergySystemUnlocked: true,
          normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
          squad: [
            {
              operatorId: 'operator',
              ultimateEnergy: 0,
              maxUltimateEnergy: 100,
              ultimateEnergyGainMultiplier: 1,
              allowedUltimateEnergyRecoveryTags: null,
            },
          ],
        },
        operators: [{ operatorId: 'operator', skills: programs }],
        inputs: programs.map((program, declarationOrder) => ({
          frame: 0,
          operatorId: 'operator',
          skillId: program.skillId,
          castId: program.castId!,
          declarationOrder,
        })),
        skillInputGroups: [{ anchorCastId: 'a', castIds: ['a', 'b', 'c'] }],
        timeDilation: { config: {} },
        createOperationExecutor: () => rejectingExecutor,
      });
      const dilationId =
        scope === 'global'
          ? assembly.timeDilation!.startGlobal({
              durationSeconds: 30,
              slot: 'Test/TimeSlot1',
              priority: 10,
              constantScale: scale,
            })
          : assembly.timeDilation!.startEntity({
              entityId: 'operator',
              durationSeconds: 30,
              slot: 'Test/TimeSlot1',
              priority: 10,
              curve: () => scale,
            });
      if (frozenFrames > 0) {
        assembly.advanceFrames(frozenFrames);
        expect(
          assembly.receipt.entries.filter(entry => entry.event === 'SkillInputProcessed'),
        ).toHaveLength(1);
        assembly.timeDilation!.stop(dilationId);
      }
      assembly.advanceFrames(nextFrame - frozenFrames - 1);
      expect(
        assembly.receipt.entries
          .filter(entry => entry.event === 'SkillInputProcessed')
          .map(entry => [entry.data?.castId, entry.frame]),
      ).toEqual([['a', 0]]);
      assembly.advanceFrame();
      expect(
        assembly.receipt.entries
          .filter(entry => entry.event === 'SkillInputProcessed')
          .map(entry => [entry.data?.castId, entry.frame]),
      ).toEqual([
        ['a', 0],
        ['b', nextFrame],
      ]);
      // 缺少玩家路由只产生告警，已经执行的组成员仍继续衔接。
      expect(
        assembly.receipt.entries.some(entry => entry.event === 'SkillInputResolutionUnknown'),
      ).toBe(true);
      expect(assembly.receipt.entries.some(entry => entry.event === 'SkillInputGroupBlocked')).toBe(
        false,
      );
      if (instant) {
        expect(assembly.receipt.entries.some(entry => entry.event === 'SkillStarted')).toBe(false);
        expect(
          assembly.receipt.entries.filter(entry => entry.event === 'SkillSwitchedToBuff'),
        ).toHaveLength(2);
      }
      const nextInterval = frozenFrames > 0 ? blockFrames + 1 : nextFrame;
      assembly.advanceFrames(nextInterval);
      expect(
        assembly.receipt.entries
          .filter(entry => entry.event === 'SkillInputProcessed')
          .map(entry => [entry.data?.castId, entry.frame]),
      ).toEqual([
        ['a', 0],
        ['b', nextFrame],
        ['c', nextFrame + nextInterval],
      ]);
    },
  );

  it('Dash 中断连续组前段后，等待原生攻击接续窗口再放置下一段', () => {
    const programs = ['a', 'b'].map(castId =>
      skill({
        skillId: castId,
        castId,
        costs: [],
        costFrame: undefined,
        timelineBlockFrames: 30,
        naturalDurationFrames: 300,
        exclusiveFrame: 300,
      }),
    );
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      resources: {
        sp: 100,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      operators: [{ operatorId: 'operator', skills: programs }],
      operatorControl: {
        initialOperatorId: 'operator',
        automaticSwitches: false,
        scheduledSwitches: [],
      },
      inputs: programs.map((program, declarationOrder) => ({
        frame: 0,
        operatorId: 'operator',
        skillId: program.skillId,
        castId: program.castId!,
        declarationOrder,
      })),
      skillInputGroups: [{ anchorCastId: 'a', castIds: ['a', 'b'] }],
      dodgeInputs: [
        { frame: 1, kind: 'dash', dodgeId: 'd1', operatorId: 'operator', direction: 'forward' },
      ],
      dashTiming: {
        dashOffsetFrames: 30,
        skillOffsetFrames: 30,
        blockAttackFramesInDash: 1,
        allowAttackAfterFramesInDash: 4,
        blockAttackFramesInPerfectDodge: 1,
        allowAttackAfterFramesInPerfectDodge: 3,
        blockDashAfterPerfectDodgeFrames: 15,
        dashInputCooldownFrames: 24,
        dashSecondDashIntervalFrames: 9,
      },
      createOperationExecutor: () => rejectingExecutor,
    });

    assembly.advanceFrames(4);
    expect(
      assembly.receipt.entries
        .filter(entry => entry.event === 'SkillInputProcessed')
        .map(entry => [entry.data?.castId, entry.frame]),
    ).toEqual([['a', 0]]);
    assembly.advanceFrame();
    expect(
      assembly.receipt.entries
        .filter(entry => entry.event === 'SkillInputProcessed')
        .map(entry => [entry.data?.castId, entry.frame]),
    ).toEqual([
      ['a', 0],
      ['b', 5],
    ]);
  });

  it.each(
    (['finish', 'reach', 'hit'] as const).flatMap(event =>
      (['actionSource', 'actionOwner'] as const).map(source => ({ event, source })),
    ),
  )('嵌套投射物 $event 回调按 $source 选择来源与发射事件身份', ({ event, source }) => {
    const emitAbilityEvent = vi.fn();
    const callbackMeta = {
      skillId: 'callback',
      nativeSkillType: 'normalSkill' as const,
      naturalDurationFrames: 3,
      blackboard: {},
      castResource: {
        costFrame: 0,
        cooldownSeconds: 0,
        maxChargeTime: 1,
        cost: { resource: 'ultimateEnergy' as const, value: 0, availabilityThreshold: 0 },
      },
    };
    const sourceProbeNodes = (prefix: string, objectType: CombatObjectType, name: string) => {
      const nodes: Record<string, ActionGraphNode> = {
        [`${prefix}-merge`]: {
          action: {
            kind: 'mergeContextTargets',
            parameters: {
              saveToContextKey: 'source',
              sources: [{ kind: 'abilitySystemSource', owner: { kind: 'owner' } }],
            },
          },
          next: `${prefix}-branch`,
        },
        [`${prefix}-branch`]: {
          action: {
            kind: 'conditional',
            parameters: {
              condition: { kind: 'conditionNode', nodeId: `${prefix}-type` },
            },
            whenTrue: { $sequence: `${prefix}-emit` },
          },
          next: null,
        },
        [`${prefix}-emit`]: {
          action: {
            kind: 'triggerCustomAbilityEvent',
            parameters: {
              target: 'caster',
              source: 'currentAbilityEntity',
              eventName: name,
              eventParam: 1,
            },
          },
          next: null,
        },
      };
      return {
        nodes,
        entry: `${prefix}-merge`,
        dataNodes: {
          [`${prefix}-type`]: {
            type: 'boolean' as const,
            expression: {
              kind: 'targetObjectTypeMatch' as const,
              target: { kind: 'context' as const, key: 'source' },
              objectTypes: [objectType],
            },
          },
        },
      };
    };
    const callbackStep = (
      probes: readonly ReturnType<typeof sourceProbeNodes>[],
      source: 'actionSource' | 'actionOwner' = 'actionSource',
    ): ActionGraphNode => {
      const callbackSkill: AbilityEntityChildSkillDefinition = {
        ...callbackMeta,
        scheduledSequences: [
          { startFrame: 0, endFrame: 0, sequence: { $sequence: probes[0]!.entry } },
        ],
        actionGraph: {
          main: {
            nodes: Object.assign({}, ...probes.map(probe => probe.nodes)),
            dataNodes: Object.assign({}, ...probes.map(probe => probe.dataNodes)),
          },
          macros: {},
        },
      };
      return {
        action: {
          kind: 'launchProjectile',
          parameters: {
            inheritActionBlackboard: true,
            source,

            projectileId: event === 'hit' ? 'hitPoint' : event === 'reach' ? 'point' : 'brief',

            recycleDelaySeconds: 10,
          },
          callbacks: [{ event, skill: callbackSkill }],
        },
        next: null,
      };
    };
    // 内层回调自己的图：来源探针 + abilityEntity 探针。
    const innerProbeA = sourceProbeNodes(
      'inner-probe-a',
      source === 'actionOwner' ? 'projectile' : 'character',
      'nested-source',
    );
    const innerProbeB = sourceProbeNodes(
      'inner-probe-b',
      'abilityEntity',
      'incorrect-ability-entity-match',
    );
    innerProbeA.nodes['inner-probe-a-branch'] = {
      ...innerProbeA.nodes['inner-probe-a-branch']!,
      next: 'inner-probe-b-merge',
    };
    // 外层回调自己的图：character 探针 + 内层回调调度节点。
    const outerProbe = sourceProbeNodes('outer-probe', 'character', 'source-is-operator');
    outerProbe.nodes['outer-probe-branch'] = {
      ...outerProbe.nodes['outer-probe-branch']!,
      next: 'inner-callback',
    };
    outerProbe.nodes['inner-callback'] = callbackStep([innerProbeA, innerProbeB], source);
    const nodes: Record<string, ActionGraphNode> = {
      'outer-callback': callbackStep([outerProbe]),
    };
    const assembly = createAssembly({
      ...nativeEventRuntimeOptions(),
      emitAbilityEvent,
      programs: [
        skill({
          costs: [],
          costFrame: undefined,
          timelineActions: [
            {
              startFrame: 0,
              sequence: compileGraphEntry('nested-projectile-source', 'outer-callback', nodes),
            },
          ],
        }),
      ],
    });
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    assembly.advanceFrames(2);
    const launches = emitAbilityEvent.mock.calls.filter(call => call[1] === 'projectileLaunched');
    expect(launches.map(call => call[0])).toEqual([
      'operator',
      source === 'actionOwner' ? 'ability-entity:1' : 'operator',
    ]);
    expect(
      emitAbilityEvent.mock.calls
        .filter(call => call[1] === 'customAbilityEvent')
        .map(call => call[2].eventName),
    ).toEqual(['source-is-operator', 'nested-source']);
    expect(assembly.projectileLifetimes.getUnfinishedTargets()).toEqual([]);
  });
  it('显式延迟 Skill ID 的来源身份与 BeforeCast 不被当前技能槽改写', () => {
    const emitAbilityEvent = vi.fn();
    const base = skill({
      skillId: 'base',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          endFrame: 0,
          sequence: chainEntry('slot-rewrite-source-identity', [
            {
              kind: 'changeSkillSlot',
              parameters: { skillSlotKey: 'battleSkill', targetSkillKey: 'replacement' },
            },
          ]),
        },
      ],
    });
    const followup = skill({ skillId: 'followup', costs: [], costFrame: undefined });
    const replacement = skill({ skillId: 'replacement', costs: [], costFrame: undefined });
    const args: Parameters<typeof createAssembly> = [[base, followup, replacement]];
    args[9] = [
      {
        skillSlotKey: 'battleSkill',
        baseSkillKey: 'base',
        stableInputSkillKeys: ['base', 'followup'],
        replacementSkillKeys: ['replacement'],
      },
    ];
    args[10] = emitAbilityEvent;
    const assembly = createAssembly(...args);
    expect(assembly.tryStartSkill('operator', 'base')).toBe(true);
    emitAbilityEvent.mockClear();
    const inherited = {
      skillCastId: 42,
      originSkillId: 'origin',
      originSkillType: 'battleSkill' as const,
      nonReturnedSpCost: 10,
    };
    assembly.requestPostSkillCast('operator', {
      skillId: 'followup',
      resolveSkillSlot: false,
      inheritedSkillCastInfo: inherited,
      inputTarget: { kind: 'operator', operatorId: 'operator' },
    });
    assembly.advanceFrame();
    const before = emitAbilityEvent.mock.calls.filter(call => call[1] === 'beforeCastSkill');
    expect(
      assembly.stateGraph.operators.get('operator')!.skills.get('followup\u0000')!.execution
        .inputTargets?.[0],
    ).toEqual({ kind: 'operator', operatorId: 'operator' });
    expect(before).toHaveLength(1);
    expect(before[0]![2]).toMatchObject({
      skillId: 'followup',
      skillCastId: 42,
      skillCastInfo: inherited,
    });
    assembly.advanceFrame();
    const end = emitAbilityEvent.mock.calls.filter(
      call => call[1] === 'skillEnd' && call[2].skillId === 'followup',
    );
    expect(end).toHaveLength(1);
    expect(end[0]![2]).toMatchObject({ skillId: 'followup', skillCastId: 42 });
  });

  it('publishes the launched projectile instance and preserves its source cast until reset', () => {
    const emitAbilityEvent = vi.fn();
    const assembly = createAssembly({
      ...nativeEventRuntimeOptions(),
      emitAbilityEvent,
      programs: [
        skill({
          costs: [],
          costFrame: undefined,
          timelineActions: [
            {
              startFrame: 0,
              endFrame: 0,
              sequence: compileGraphEntry('projectile-publish-callback', 'step-0', {
                'step-0': {
                  action: {
                    kind: 'launchProjectile',
                    parameters: {
                      projectileId: 'stationary',

                      inheritActionBlackboard: true,

                      recycleDelaySeconds: 0,
                    },
                    callbacks: [
                      {
                        event: 'finish',
                        skill: {
                          skillId: 'callback',
                          nativeSkillType: 'normalSkill',
                          naturalDurationFrames: 1,
                          castResource: {
                            costFrame: 0,
                            cooldownSeconds: 0,
                            maxChargeTime: 1,
                            cost: {
                              resource: 'ultimateEnergy',
                              value: 0,
                              availabilityThreshold: 0,
                            },
                          },
                          blackboard: {},
                          scheduledSequences: [],
                          actionGraph: { main: { nodes: {} }, macros: {} },
                        },
                      },
                    ],
                  },
                  next: null,
                },
              }),
            },
          ],
        }),
      ],
    });
    expect(emitAbilityEvent.mock.calls.filter(call => call[0] === 'operator')).toEqual([]);
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    const launch = emitAbilityEvent.mock.calls.find(call => call[1] === 'projectileLaunched');
    const cast = emitAbilityEvent.mock.calls.find(call => call[1] === 'beforeCastSkill');
    expect(launch?.[0]).toBe('operator');
    expect(launch?.[2].sourceId).toBe('operator');
    expect(launch?.[2].entity).not.toHaveProperty('target');
    expect(launch?.[2].entity.instanceId).toBeGreaterThan(0);
    expect(launch?.[2].skillCastInfo.skillCastId).toBe(cast?.[2].skillCastId);
    const reset = vi.fn(() => {
      expect(assembly.projectileLifetimes.findSource(1)).toEqual({
        kind: 'operator',
        operatorId: 'operator',
      });
      expect(
        emitAbilityEvent.mock.calls
          .filter(call => call[0] === 'ability-entity:1')
          .map(call => call[1]),
      ).toEqual(['beforeCastSkill', 'afterSkillApplyCost', 'skillEnd']);
    });
    launch?.[2].entity.onReset(reset);
    expect(reset).not.toHaveBeenCalled();
    for (let i = 0; i < 30; i++) assembly.advanceFrame();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(assembly.projectileLifetimes.findSource(1)).toBeUndefined();
    const origins = new CombatObjectOrigins(assembly.receipt.entries);
    const historical = origins.get({ kind: 'abilityEntity', instanceId: 1 });
    expect(historical.fact?.event).toBe('ProjectileLaunched');
    expect(
      origins.relations(historical).find(link => link.relation === 'producedBy')?.target.ref,
    ).toEqual({ kind: 'action', ownerId: 'operator', actionId: 'skill' });
    expect(
      origins.relations(historical).find(link => link.relation === 'runtimeSource')?.target.ref,
    ).toEqual({ kind: 'operator', operatorId: 'operator' });
    const callbackEvents = emitAbilityEvent.mock.calls.filter(
      call => call[0] === 'ability-entity:1',
    );
    for (const [, , payload] of callbackEvents) {
      expect(payload).toMatchObject({
        sourceId: 'ability-entity:1',
        targetId: 'ability-entity:1',
        skillId: 'callback',
        skillCastId: cast?.[2].skillCastId,
      });
      expect(payload.skillType).toBeUndefined();
    }
    expect(
      emitAbilityEvent.mock.calls.filter(call => call[1] === 'projectileLaunched'),
    ).toHaveLength(1);
  });

  it.each(
    [0, 1.5].flatMap(recycleDelaySeconds =>
      [1, 0.5].map(globalScale => ({ recycleDelaySeconds, globalScale })),
    ),
  )(
    '无战斗回调发射按全局缩放$globalScale保留$recycleDelaySeconds秒回收延迟',
    ({ recycleDelaySeconds, globalScale }) => {
      const emitAbilityEvent = vi.fn();
      const assembly = createAssembly(
        {
          ...nativeEventRuntimeOptions(),
          emitAbilityEvent,
          programs: [
            skill({
              costs: [],
              costFrame: undefined,
              timelineActions: [
                {
                  startFrame: 0,
                  endFrame: 0,
                  sequence: chainEntry('recycle-delay-launch', [
                    {
                      kind: 'launchProjectile',
                      parameters: {
                        inheritActionBlackboard: true,

                        projectileId: 'point',

                        schedule: { endFrame: 1, callbacks: [] },
                        recycleDelaySeconds,
                      },
                      callbacks: [],
                    },
                    { kind: 'interruptCurrentSkill', parameters: { targets: { kind: 'owner' } } },
                  ]),
                },
              ],
            }),
          ],
        },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        { config: {} },
      );
      assembly.timeDilation!.startGlobal({
        durationSeconds: 10,
        slot: 'Test/TimeSlot1',
        priority: 1,
        constantScale: globalScale,
      });
      expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
      const launch = emitAbilityEvent.mock.calls.find(call => call[1] === 'projectileLaunched');
      expect(launch).toBeDefined();
      const reset = vi.fn(() =>
        expect(assembly.projectileLifetimes.findSource(1)).toEqual({
          kind: 'operator',
          operatorId: 'operator',
        }),
      );
      launch![2].entity.onReset(reset);
      // 动作结束不持有此对象的释放句柄。
      assembly.advanceFrame();
      expect(assembly.timeDilation!.currentGlobalScale).toBe(globalScale);
      expect(assembly.receipt.entries.some(entry => entry.event === 'SkillInterrupted')).toBe(true);
      expect(reset).not.toHaveBeenCalled();
      // 先完成一帧逻辑寿命，再验证独立的回收等待。
      for (let i = 1; i < Math.ceil(1 / globalScale); i++)
        assembly.projectileLifetimes.advanceFrame();
      for (let i = 0; i < Math.floor((recycleDelaySeconds * 30) / globalScale); i++) {
        assembly.projectileLifetimes.advanceFrame();
        expect(reset).not.toHaveBeenCalled();
      }
      assembly.projectileLifetimes.advanceFrame();
      expect(reset).not.toHaveBeenCalled();
      assembly.projectileLifetimes.advanceFrame();
      expect(reset).toHaveBeenCalledOnce();
      expect(assembly.projectileLifetimes.findSource(1)).toBeUndefined();
      expect(emitAbilityEvent.mock.calls.filter(call => call[0] === 'ability-entity:1')).toEqual(
        [],
      );
    },
  );

  it('runs projectile finish and reset before the enemy AbilitySystem buff pass', () => {
    const calls: string[] = [];
    const assembly = createAssembly([], undefined, undefined, {
      ...emptyEnemyBuffRuntime,
      advanceFrame: () => calls.push('enemy-buffs'),
    });
    calls.length = 0;
    const projectile = assembly.projectileLifetimes.launch({
      schedule: {
        endFrame: 1,
        callbacks: [{ event: 'finish', triggerFrames: [1] }],
      },
      invokeScheduledCallback: () => calls.push('finish-callback'),
      recycleDelaySeconds: 0,
      resolveTickDeltaSeconds: () => 1 / 30,
      beforeReset: () => calls.push('end-callback'),
      abilityRuntime: { advanceFrame: () => calls.push('ability') },
    });
    projectile.onReset(() => calls.push('reset'));
    const savedGraph = structuredClone(assembly.stateGraph);
    expect(assembly.stateGraph.shared).toBe(assembly.sharedState);
    expect(assembly.stateGraph.events.native).toBeNull();
    expect(assembly.stateGraph.instances.abilityEntities).toBe(
      assembly.abilityEntities.runtimeState,
    );
    expect(assembly.stateGraph.instances.globalBuffs).toBe(assembly.globalBuffs.runtimeState);
    expect(savedGraph.instances.projectiles.instances.has(projectile.target.instanceId)).toBe(true);
    assembly.advanceFrame();
    expect(calls).toEqual(['finish-callback', 'enemy-buffs', 'ability']);
    calls.length = 0;
    assembly.advanceFrame();
    expect(calls).toEqual(['enemy-buffs', 'ability']);
    calls.length = 0;
    assembly.advanceFrame();
    expect(calls).toEqual(['end-callback', 'reset', 'enemy-buffs']);
    expect(assembly.stateGraph.instances.projectiles.instances.size).toBe(0);
    expect(savedGraph.instances.projectiles.instances.size).toBe(1);
  });

  it.each([
    { cacheEndByAction: true, cacheTimeSeconds: 0.4, starts: false },
    { cacheEndByAction: false, cacheTimeSeconds: 0.4, starts: true },
    { cacheEndByAction: false, cacheTimeSeconds: 0.05, starts: false },
  ])(
    'uses the originating mapping lifetime and cache time $cacheTimeSeconds (cacheEndByAction=$cacheEndByAction)',
    ({ cacheEndByAction, cacheTimeSeconds, starts }) => {
      const assembly = createAssembly(
        {
          ...nativeEventRuntimeOptions(),
          attackCacheSeconds: { normal: 0.01, dash: 0.2, perfectDodge: 0.3 },
          playerActionRoutes: {
            basicAttack: { kind: 'basicAttack', skillKeys: ['a1', 'a2'], defaultSkillKey: 'a1' },
          },
          programs: [
            skill({
              skillId: 'a1',
              skillType: 'basicAttack',
              exclusiveFrame: 50,
              naturalDurationFrames: 6,
              costs: [],
              timelineActions: [
                {
                  startFrame: 0,
                  endFrame: 2,
                  sequence: chainEntry('map-attack', [
                    {
                      kind: 'overrideBasicAttackMapping',
                      parameters: {
                        priority: 'skill',
                        skillIds: ['a2'],
                        cacheEndByAction,
                        cacheTimeSeconds: { kind: 'constant', value: cacheTimeSeconds },
                      },
                    },
                  ]),
                },
              ],
            }),
            skill({ skillId: 'a2', skillType: 'basicAttack', costs: [] }),
          ],
        },
        () => true,
      );
      expect(assembly.tryStartSkill('operator', 'a1')).toBe(true);
      const buffered = assembly.resolvePlayerAttack('operator')!;
      expect(buffered).toMatchObject({ skillKey: 'a2', cacheTimeSeconds });
      expect(buffered.mapping?.kind).toBe('skill');
      expect(
        assembly.tryStartPlayerAttack('operator', buffered.skillKey, 0, buffered.mapping),
      ).toBe('waiting');
      assembly.advanceInputFrame({
        attackButtonChanges: [{ kind: 'press', pressIndex: 0 }, { kind: 'release' }],
      });
      expect(assembly.stateGraph.inputs.recordedAttack?.pending?.remainingSeconds).toBe(
        cacheTimeSeconds,
      );
      for (let frame = 0; frame < 6; frame++) assembly.advanceInputFrame({});
      expect(assembly.receipt.entries.filter(entry => entry.event === 'SkillStarted')).toHaveLength(
        starts ? 2 : 1,
      );
      expect(
        assembly.receipt.entries
          .filter(e => e.event === 'PlayerSkillStarted')
          .map(e => e.data?.skillId),
      ).toEqual(starts ? ['a2'] : []);
    },
  );

  it.each(['common', 'type'] as const)(
    'diagnoses current %s tags without rejecting an authored skill',
    kind => {
      const table = new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE);
      const container = new CombatBuffContainer('operator', new CombatAttributeSet<string>());
      const tags =
        kind === 'common'
          ? [table.getTag('CantCastSkillWhenChanneling'), table.getQuery('InDisarmed').tags[0]!]
          : [table.getQuery('InDisarmed').tags[0]!];
      const event =
        kind === 'common' ? 'SkillInputBlockedByCommonTag' : 'SkillInputBlockedByTypeTag';
      container.addEntityTags(tags);
      const assembly = createAssembly(
        [skill({ costs: [], nativeSkillType: 'attack' })],
        () => true,
        undefined,
        emptyEnemyBuffRuntime,
        () => asBuffRuntime(container),
        testEnemy,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        table,
      );
      expect(assembly.tryStartPlayerAttack('operator', 'skill', 0)).toBe('unavailable');
      expect(assembly.receipt.entries.some(entry => entry.event === 'SkillStarted')).toBe(false);
      expect(assembly.tryStartPlayerInput('operator', 'skill', undefined, 'battleSkill')).toBe(
        true,
      );
      expect(assembly.receipt.entries).toContainEqual(
        expect.objectContaining({
          event,
          data: expect.objectContaining({
            skillId: 'skill',
            blocker: kind === 'common' ? 'CantCastSkillWhenChanneling' : 'InDisarmed',
          }),
        }),
      );
      expect(assembly.receipt.entries.some(entry => entry.event === 'SkillStarted')).toBe(true);
      if (kind === 'common') {
        expect(
          assembly.receipt.entries.some(entry => entry.event === 'SkillInputBlockedByTypeTag'),
        ).toBe(false);
      }
      container.removeEntityTags(tags);
      assembly.advanceFrame();
      assembly.advanceFrame();
      assembly.advanceFrame();
      expect(assembly.tryStartPlayerInput('operator', 'skill', undefined, 'battleSkill')).toBe(
        true,
      );
      expect(assembly.receipt.entries.filter(entry => entry.event === event)).toHaveLength(1);
    },
  );

  it.each(['basicAttack', 'battleSkill', 'comboSkill', 'ultimate', undefined] as const)(
    'diagnoses player input during another operator presentation without suppressing simulation: %s',
    action => {
      const assembly = createAssembly([skill({ costs: [] })]);
      assembly.ultimatePresentation.setActive(true, 'another-operator', 'cinematic');
      expect(assembly.tryStartPlayerInput('operator', 'skill', undefined, action)).toBe(true);
      expect(
        assembly.receipt.entries.filter(entry => entry.event === 'SkillInputBlockedByPresentation'),
      ).toHaveLength(1);
      expect(assembly.receipt.entries).toContainEqual(
        expect.objectContaining({ event: 'SkillStarted' }),
      );
    },
  );

  it('does not diagnose ultimate input after presentation ends or an internal cast during it', () => {
    const assembly = createAssembly([skill({ costs: [] })]);
    assembly.ultimatePresentation.setActive(true, 'another-operator', 'cinematic');
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    assembly.ultimatePresentation.setActive(false, 'another-operator', 'cinematic');
    assembly.advanceFrame();
    assembly.advanceFrame();
    assembly.advanceFrame();
    expect(assembly.tryStartPlayerInput('operator', 'skill', undefined, 'ultimate')).toBe(true);
    expect(
      assembly.receipt.entries.filter(entry => entry.event === 'SkillInputBlockedByPresentation'),
    ).toHaveLength(0);
  });

  it('resolves Buff lifecycle operations from a deferred unbound skill definition', () => {
    const container = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
    const buffRuntime = new BuffDefinitionOperationTarget(container, {
      get: () => undefined,
      compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
    });
    const hidden = skill({
      skillId: 'native-hidden',
      nativeSkillType: 'normalSkill',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('deferred-hidden-apply-buff', [
            {
              kind: 'applyBuff',
              parameters: {
                buffs: [{ buffId: 'hidden-buff' }],
                targets: { kind: 'fixed', target: 'caster' },
                inheritSourceSkillCastInfo: true,
              },
            },
          ]),
        },
      ],
    });
    const placed = skill({
      skillId: 'placed',
      castId: 'placed-cast',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('deferred-hidden-cast-during-action', [
            {
              kind: 'castSkillDuringAction',
              parameters: {
                skillId: 'native-hidden',
                target: 'enemy',
                skipApplyCost: true,
                inheritSourceSkillCastInfo: false,
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly(
      [placed, hidden],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      () => buffRuntime,
      testEnemy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        'hidden-buff': {
          stackingType: 'unique',
          lifecycleSequences: {
            enable: [
              chainEntry('hidden-buff-enable', [
                {
                  kind: 'modifyActionValue',
                  parameters: {
                    key: 'seen',
                    operation: 'assign',
                    value: { kind: 'constant', value: 1 },
                  },
                },
              ]),
            ],
          },
        },
      },
      undefined,
      undefined,
      undefined,
      undefined,
    );

    expect(assembly.tryStartSkill('operator', 'placed', 'placed-cast')).toBe(true);
    assembly.advanceFrame();
    expect(container.getCountById('hidden-buff')).toBe(1);
  });

  it('emits native owner switch events exactly when the control timeline changes', () => {
    const emitted = vi.fn();
    const assembly = createAssembly(
      [],
      (_operatorId, frame) => frame < 2 || frame >= 3,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      undefined,
      emitted,
    );

    assembly.advanceFrame();
    expect(emitted.mock.calls.filter(call => call[0] === 'operator')).toEqual([]);
    assembly.advanceFrame();
    assembly.advanceFrame();

    expect(emitted.mock.calls.filter(call => call[0] === 'operator')).toEqual([
      ['operator', 'ownerSwitchToGuard', { sourceId: 'operator', targetId: 'operator' }],
      ['operator', 'ownerSwitchToCenter', { sourceId: 'operator', targetId: 'operator' }],
    ]);
  });

  it('warns on a mismatched player slot but executes the explicitly placed skill', () => {
    const base = skill({ skillId: 'battleSkill', castId: 'cast:base', costs: [] });
    const replacement = skill({
      skillId: 'battleSkillDuringUltimate',
      castId: 'cast:replacement',
      costs: [{ resource: 'sp', value: 150 }],
    });
    const assembly = createAssembly(
      [base, replacement],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [
        {
          skillSlotKey: 'battleSkill',
          baseSkillKey: 'battleSkill',
          replacementSkillKeys: ['battleSkillDuringUltimate'],
        },
      ],
      undefined,
      undefined,
      undefined,
      undefined,
      [
        {
          frame: 0,
          operatorId: 'operator',
          skillId: 'battleSkillDuringUltimate',
          castId: 'cast:replacement',
          action: 'battleSkill',
        },
      ],
      {
        battleSkill: { kind: 'skillSlot', skillSlotKey: 'battleSkill' },
      },
    );

    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillInputResolvedToDifferentSkill',
        data: expect.objectContaining({
          skillId: 'battleSkillDuringUltimate',
          actualSkillId: 'battleSkill',
        }),
      }),
    );
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillStarted',
        data: expect.objectContaining({ skillId: 'battleSkillDuringUltimate' }),
      }),
    );

    assembly.advanceFrame();
    expect(assembly.resources.sp).toBe(-49);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SpChanged',
        data: expect.objectContaining({ actualValue: -150, currentValue: -49 }),
      }),
    );
  });

  it('resolves the combo action to the active HUD candidate before the static combo slot', () => {
    const first = skill({ skillId: 'combo-stage-1', skillType: 'comboSkill', costs: [] });
    const second = skill({ skillId: 'combo-stage-2', skillType: 'comboSkill', costs: [] });
    const assembly = createAssembly(
      [first, second],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [
        {
          skillSlotKey: 'comboSkill',
          baseSkillKey: 'combo-stage-1',
          stableInputSkillKeys: ['combo-stage-1', 'combo-stage-2'],
          replacementSkillKeys: [],
        },
      ],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { comboSkill: { kind: 'skillSlot', skillSlotKey: 'comboSkill' } },
    );
    assembly.comboWindows.open('operator', 'combo-stage-2');

    expect(assembly.tryStartPlayerInput('operator', 'combo-stage-2', undefined, 'comboSkill')).toBe(
      true,
    );
    expect(
      assembly.receipt.entries.some(entry => entry.event === 'SkillInputResolvedToDifferentSkill'),
    ).toBe(false);
  });

  it('录制连携只尝试队首候选，受锁或费用不足时保留窗口', () => {
    const available = skill({ skillId: 'available', skillType: 'comboSkill', costs: [] });
    const expensive = skill({
      skillId: 'expensive',
      skillType: 'comboSkill',
      costs: [{ resource: 'sp', value: 200 }],
    });
    const assembly = createAssembly([available, expensive]);
    assembly.comboWindows.queueLock(0.1);
    assembly.comboWindows.open('operator', 'available');
    assembly.advanceInputFrame({
      skillButtonEvents: [{ kind: 'combo', pressIndex: 1, timeUs: 0 }],
    });
    expect(assembly.comboWindows.first?.nextSkillKey).toBe('available');
    for (let frame = 0; frame < 3; frame++) assembly.advanceInputFrame({});
    expect(assembly.comboWindows.isLocked).toBe(false);
    assembly.comboWindows.open('operator', 'expensive');
    assembly.advanceInputFrame({
      skillButtonEvents: [{ kind: 'combo', pressIndex: 2, timeUs: 0 }],
    });
    expect(assembly.comboWindows.first?.nextSkillKey).toBe('expensive');
    expect(assembly.comboWindows.pending).toHaveLength(2);
    expect(assembly.receipt.entries.filter(entry => entry.event === 'PlayerSkillStarted')).toEqual(
      [],
    );
    expect(assembly.receipt.entries.some(entry => entry.event === 'SkillCostApplied')).toBe(false);
    assembly.comboWindows.open('operator', 'available');
    assembly.advanceInputFrame({
      skillButtonEvents: [{ kind: 'combo', pressIndex: 3, timeUs: 0 }],
    });
    expect(
      assembly.receipt.entries
        .filter(entry => entry.event === 'PlayerSkillStarted')
        .map(entry => entry.data),
    ).toEqual([
      { castId: expect.any(String), skillId: 'available', action: 'comboSkill', pressIndex: 3 },
    ]);
  });

  it('resolves a native combo candidate through the current combo skill slot', () => {
    const ultimate = skill({
      skillId: 'ultimate',
      skillType: 'ultimate',
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('combo-candidate-slot-change', [
            {
              kind: 'changeSkillSlot',
              parameters: {
                skillSlotKey: 'comboSkill',
                targetSkillKey: 'enhancedComboSkill',
                inheritOriginSkillCooldownProgress: true,
              },
            },
          ]),
        },
      ],
    });
    const base = skill({ skillId: 'comboSkill', skillType: 'comboSkill', costs: [] });
    const enhanced = skill({
      skillId: 'enhancedComboSkill',
      skillType: 'comboSkill',
      costs: [],
    });
    const assembly = createAssembly(
      [ultimate, base, enhanced],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [
        {
          skillSlotKey: 'comboSkill',
          baseSkillKey: 'comboSkill',
          replacementSkillKeys: ['enhancedComboSkill'],
        },
      ],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { comboSkill: { kind: 'skillSlot', skillSlotKey: 'comboSkill' } },
    );

    expect(assembly.tryStartSkill('operator', 'ultimate')).toBe(true);
    assembly.comboWindows.open(
      'operator',
      'comboSkill',
      {},
      {
        skillSlotKey: 'comboSkill',
        inputTargets: [{ kind: 'enemy', enemyId: 'enemy' }],
        triggerTargets: null,
        assignPairs: null,
      },
    );

    expect(
      assembly.tryStartPlayerInput('operator', 'enhancedComboSkill', undefined, 'comboSkill'),
    ).toBe(true);
    expect(
      assembly.receipt.entries.some(entry => entry.event === 'SkillInputResolvedToDifferentSkill'),
    ).toBe(false);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillStarted',
        data: expect.objectContaining({ skillId: 'enhancedComboSkill' }),
      }),
    );
  });

  it('resolves descendant Buff definitions from the source skill after crossing to a teammate', () => {
    const sourceBuffs = new CombatBuffContainer('source', new CombatAttributeSet<string>());
    const allyBuffs = new CombatBuffContainer('ally', new CombatAttributeSet<string>());
    const compileInline = (entry: CombatBuffDefinitionEntry) => ({
      id: entry.id,
      stackingType: entry.stackingType,
    });
    const sourceRuntime = new BuffDefinitionOperationTarget(sourceBuffs, {
      get: () => undefined,
      compile: compileInline,
    });
    const allyRuntime = new BuffDefinitionOperationTarget(allyBuffs, {
      get: () => undefined,
      compile: compileInline,
    });
    const childDefinition = { stackingType: 'unique' as const };
    const parentDefinition = {
      stackingType: 'unique' as const,
      lifecycleSequences: {
        enable: [
          chainEntry('source-parent-enable', [
            {
              kind: 'applyBuff' as const,
              parameters: {
                buffs: [{ buffId: 'source-child' }],
                targets: { kind: 'owner' } as const,
                inheritSourceSkillCastInfo: true,
              },
            },
          ]),
        ],
      },
    };
    const sourceSkill = skill({
      operatorId: 'source',
      skillId: 'support',
      castId: 'support-cast',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('support-apply-parent', [
            {
              kind: 'applyBuff',
              parameters: {
                buffs: [{ buffId: 'source-parent' }],
                targets: { kind: 'characterTeam', excludeOwner: true },
                inheritSourceSkillCastInfo: true,
              },
            },
          ]),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: ['source', 'ally'].map(operatorId => ({
          operatorId,
          ultimateEnergy: 0,
          maxUltimateEnergy: 100,
          ultimateEnergyGainMultiplier: 1,
          allowedUltimateEnergyRecoveryTags: null,
        })),
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'source',
          skills: [sourceSkill],
          buffRuntime: sourceRuntime,
          buffDefinitions: {
            'source-parent': parentDefinition,
            'source-child': childDefinition,
          },
        },
        { operatorId: 'ally', skills: [], buffRuntime: allyRuntime },
      ],
      createOperationExecutor: () => rejectingExecutor,
    });

    expect(assembly.tryStartSkill('source', 'support', 'support-cast')).toBe(true);
    expect(allyBuffs.getCountById('source-parent')).toBe(1);
    expect(allyBuffs.getCountById('source-child')).toBe(1);
    expect(sourceBuffs.getCountById('source-child')).toBe(0);
  });

  it('emits before-cast events for both direct and deferred skill starts', () => {
    const emitAbilityEvent = vi.fn();
    const first = skill({
      skillId: 'first',
      element: 'electric',
      costs: [],
      costFrame: undefined,
    });
    const second = skill({
      skillGroupKey: 'ultimate',
      skillId: 'second',
      skillType: 'ultimate',
      element: 'physical',
      costs: [],
      costFrame: undefined,
    });
    const assembly = createAssembly(
      [first, second],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      emitAbilityEvent,
    );

    expect(assembly.tryStartSkill('operator', 'first')).toBe(true);
    assembly.requestPostSkillCast('operator', { skillId: 'second' });
    assembly.advanceFrame();

    expect(emitAbilityEvent.mock.calls.filter(call => call[0] === 'operator')).toEqual([
      [
        'operator',
        'beforeCastSkill',
        {
          sourceId: 'operator',
          targetId: 'operator',
          skillType: 'battleSkill',
          element: 'electric',
          skillId: 'first',
          skillCastId: 1,
          skillCastInfo: {
            skillCastId: 1,
            originSkillId: 'first',
            originSkillType: 'battleSkill',
            nonReturnedSpCost: 0,
          },
          attachBuffToCurrentSkill: expect.any(Function),
        },
      ],
      [
        'operator',
        'skillEnd',
        {
          sourceId: 'operator',
          targetId: 'operator',
          skillType: 'battleSkill',
          element: 'electric',
          skillId: 'first',
          skillCastId: 1,
          skillCastInfo: {
            skillCastId: 1,
            originSkillId: 'first',
            originSkillType: 'battleSkill',
            nonReturnedSpCost: 0,
          },
        },
      ],
      [
        'operator',
        'beforeCastSkill',
        {
          sourceId: 'operator',
          targetId: 'operator',
          skillType: 'ultimate',
          element: 'physical',
          skillId: 'second',
          skillCastId: 2,
          skillCastInfo: {
            skillCastId: 2,
            originSkillId: 'second',
            originSkillType: 'ultimate',
            nonReturnedSpCost: 0,
          },
          attachBuffToCurrentSkill: expect.any(Function),
        },
      ],
    ]);
  });

  it('keeps a frame-zero slot change on the current release and selects it next time', () => {
    const base = skill({
      castId: 'ultimate-cast',
      skillGroupKey: 'ultimate',
      skillId: 'ultimate',
      skillType: 'ultimate',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          endFrame: 1,
          sequence: chainEntry('frame-zero-slot-arcana', [
            {
              kind: 'changeSkillSlot',
              parameters: { skillSlotKey: 'ultimate', targetSkillKey: 'arcana' },
            },
          ]),
        },
      ],
    });
    const arcana = skill({
      castId: 'ultimate-cast',
      skillGroupKey: 'ultimate',
      skillId: 'arcana',
      skillType: 'ultimate',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          endFrame: 1,
          sequence: chainEntry('frame-zero-slot-ultimate', [
            {
              kind: 'changeSkillSlot',
              parameters: { skillSlotKey: 'ultimate', targetSkillKey: 'ultimate' },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly(
      [base, arcana],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [
        {
          skillSlotKey: 'ultimate',
          baseSkillKey: 'ultimate',
          replacementSkillKeys: ['arcana'],
        },
      ],
    );

    expect(assembly.tryStartSkill('operator', 'ultimate', 'ultimate-cast')).toBe(true);
    expect(
      assembly.receipt.entries.filter(entry => entry.event === 'SkillStarted').at(-1)?.data
        ?.skillId,
    ).toBe('ultimate');
    assembly.advanceFrames(2);

    expect(assembly.tryStartSkill('operator', 'ultimate', 'ultimate-cast')).toBe(true);
    expect(
      assembly.receipt.entries.filter(entry => entry.event === 'SkillStarted').at(-1)?.data
        ?.skillId,
    ).toBe('arcana');
    expect(
      assembly.receipt.entries
        .filter(entry => entry.event === 'SkillSlotChanged')
        .map(entry => [entry.data?.skillSlotKey, entry.data?.targetSkillKey]),
    ).toEqual([
      ['ultimate', 'arcana'],
      ['ultimate', 'ultimate'],
    ]);
  });

  it('installs static entity blackboard values before creating skill runtimes', () => {
    const entityBlackboard = new ActionBlackboard();
    const operatorBuffRuntime = {
      ...emptyEnemyBuffRuntime,
      ownerId: 'operator',
      entityBlackboard,
    };

    createAssembly(
      [skill()],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      () => operatorBuffRuntime,
      testEnemy,
      undefined,
      undefined,
      { EntityBB_form: 1 },
    );

    expect(entityBlackboard.getNumber('EntityBB_form')).toBe(1);
  });

  it('runs logical AbilityEntity spawn steps through the shared scene directory', () => {
    const emitAbilityEvent = vi.fn();
    const program = skill({
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('spawn-logical-entity', [
            {
              kind: 'spawnAbilityEntity',
              parameters: {
                bornAt: { kind: 'owner' as const },
                abilityEntityId: 'fixture_entity',
                definition: {
                  lifetime: { kind: 'limited', durationSeconds: 5 },
                  childSkill: {
                    skillId: 'fixture_child',
                    nativeSkillType: 'normalSkill' as const,
                    naturalDurationFrames: 30,
                    castResource: {
                      costFrame: 0,
                      cooldownSeconds: 0,
                      maxChargeTime: 1,
                      cost: {
                        resource: 'ultimateEnergy' as const,
                        value: 0,
                        availabilityThreshold: 0,
                      },
                    },
                    blackboard: {},
                    scheduledSequences: [],
                    actionGraph: { main: { nodes: {} }, macros: {} },
                  },
                },
                target: 'enemy',
                overrideDurationSeconds: { kind: 'constant', value: 2 },
                saveToContextKey: 'spawned',
                dieWhenSourceDies: false,
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly({
      ...nativeEventRuntimeOptions(),
      programs: [program],
      emitAbilityEvent,
    });

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(assembly.abilityEntities.activeCount).toBe(1);
    const [entity] = assembly.abilityEntities.findAll();
    const origin = assembly.abilityEntities.snapshot(entity!).skillCastInfo;
    expect(origin).toMatchObject({ originSkillId: 'skill', originSkillType: 'battleSkill' });
    assembly.abilityEntities.finish(entity!, 'explicit');
    for (const event of [
      'abilityEntitySpawned',
      'abilityEntitySelfFinished',
      'abilityEntityFinished',
    ]) {
      const published = emitAbilityEvent.mock.calls.find(call => call[1] === event);
      expect(published?.[2].skillCastInfo).toBe(origin);
    }
    const entityId = logicalAbilityEntityRuntimeId(entity!.instanceId);
    expect(
      emitAbilityEvent.mock.calls.filter(
        call => call[1] === 'abilityEntitySelfFinished' || call[1] === 'abilityEntityFinished',
      ),
    ).toEqual([
      [
        entityId,
        'abilityEntitySelfFinished',
        { skillCastInfo: origin, sourceId: entityId, targetId: entityId, finishReason: 'other' },
      ],
      [
        'operator',
        'abilityEntityFinished',
        { skillCastInfo: origin, sourceId: entityId, targetId: entityId, finishReason: 'other' },
      ],
    ]);
    expect(assembly.receipt.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          event: 'AbilityEntitySpawned',
          sourceId: 'operator',
          data: expect.objectContaining({
            abilityEntityId: 'fixture_entity',
            remainingDurationSeconds: 2,
          }),
        }),
        expect.objectContaining({
          event: 'AbilityEntityChildSkillRequested',
          data: expect.objectContaining({ childSkillId: 'fixture_child' }),
        }),
      ]),
    );
  });

  it('advances a logical AbilityEntity lifetime with its entity time scale', () => {
    const assembly = createAssembly(
      [],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      {
        config: {},
      },
    );
    const entity = assembly.abilityEntities.spawn({
      abilityEntityId: 'fixture_entity',
      definition: { lifetime: { kind: 'limited', durationSeconds: 1 } },
      ownerId: 'operator',
      source: { kind: 'operator', operatorId: 'operator' },
    });
    if (entity.kind !== 'abilityEntity') throw new Error('spawn must return an AbilityEntity');
    assembly.timeDilation!.startEntity({
      entityId: logicalAbilityEntityRuntimeId(entity.instanceId),
      durationSeconds: 10,
      slot: 'Test/TimeSlot1',
      priority: 10,
      curve: () => 0.5,
    });

    assembly.advanceFrames(30);

    const snapshot = assembly.abilityEntities.snapshot(entity);
    expect(snapshot.remainingDurationSeconds).toBeCloseTo(0.5);
    expect(snapshot.elapsedDurationSeconds).toBeCloseTo(0.5);
  });

  it('installs each AbilityEntity passive on spawn and unregisters it when the entity finishes', () => {
    const native = createNativeEventFixture();
    const program = skill({
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry('spawn-passive-host', 'step-0', {
            'step-0': {
              action: {
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' as const },
                  abilityEntityId: 'passive-host',
                  dieWhenSourceDies: false,
                  definition: {
                    lifetime: { kind: 'infinite' },
                    blackboard: { EntityBB_seed: 7 },
                    passiveSkills: [
                      {
                        key: 'entity-passive',
                        blackboard: {},
                        enableSequence: { $sequence: null },
                        abilityEventResponses: [
                          {
                            event: 'addedBuff',
                            priority: 0,
                            sequence: { $sequence: 'passive-added-buff-response' },
                          },
                        ],
                        actionGraph: {
                          main: {
                            nodes: {
                              'passive-added-buff-response': {
                                action: {
                                  kind: 'changeResource',
                                  parameters: {
                                    resource: 'sp',
                                    amount: 10,
                                    source: { kind: 'fixed' as const, target: 'caster' as const },
                                    targets: { kind: 'fixed' as const, target: 'caster' as const },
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
                  },
                },
              },
              next: null,
            },
          }),
        },
      ],
    });
    const assembly = createAssembly({
      programs: [program],
      registerCombatAbilityEvent: native.register,
      registerPassiveAbilityEventAction: (_entityId, event, priority, handle) =>
        native.dispatcher.registerAction(event, priority, published => handle(published)),
    });
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    const [entity] = assembly.abilityEntities.findAll();
    expect(entity).toBeDefined();
    expect(assembly.abilityEntities.entityBlackboard(entity!).getNumber('EntityBB_seed')).toBe(7);
    const entityState = assembly.stateGraph.instances.abilityEntities.instances.get(
      entity!.instanceId,
    )!;
    const passiveState = entityState.passiveAbilities.get('entity-passive')!;
    expect(passiveState.host.enabled).toBe(true);
    expect(passiveState.host.registrations).toHaveLength(1);
    expect(passiveState.blackboard.entity).toBe(entityState.blackboard);
    native.emitAddedBuff({
      sourceId: 'operator',
      targetId: 'enemy',
      buffId: 'signal',
      buffTags: [],
    });
    expect(assembly.resources.sp).toBe(110);
    assembly.abilityEntities.finish(entity!);
    native.emitAddedBuff({
      sourceId: 'operator',
      targetId: 'enemy',
      buffId: 'signal',
      buffTags: [],
    });
    expect(assembly.resources.sp).toBe(110);
  });

  it('runs an AbilityEntity child timeline on the same entity time scale', () => {
    const program = skill({
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry('entity-child-timeline', 'step-0', {
            'step-0': {
              action: {
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' as const },
                  abilityEntityId: 'fixture_entity',
                  dieWhenSourceDies: false,
                  definition: {
                    lifetime: { kind: 'limited', durationSeconds: 10 },
                    childSkill: {
                      skillId: 'fixture_child',
                      nativeSkillType: 'normalSkill' as const,
                      naturalDurationFrames: 30,
                      castResource: {
                        costFrame: 0,
                        cooldownSeconds: 0,
                        maxChargeTime: 1,
                        cost: {
                          resource: 'ultimateEnergy' as const,
                          value: 0,
                          availabilityThreshold: 0,
                        },
                      },
                      blackboard: {},
                      scheduledSequences: [
                        {
                          startFrame: 2,
                          sequence: { $sequence: 'child-resource' },
                        },
                      ],
                      actionGraph: {
                        main: {
                          nodes: {
                            'child-resource': {
                              action: {
                                kind: 'changeResource',
                                parameters: {
                                  resource: 'sp',
                                  amount: 10,
                                  source: { kind: 'fixed' as const, target: 'caster' as const },
                                  targets: { kind: 'fixed' as const, target: 'caster' as const },
                                },
                              },
                              next: null,
                            },
                          },
                        },
                        macros: {},
                      },
                    },
                  },
                },
              },
              next: null,
            },
          }),
        },
      ],
    });
    const assembly = createAssembly(
      [program],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      {
        config: {},
      },
    );

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    const [entity] = assembly.abilityEntities.findAll();
    if (entity?.kind !== 'abilityEntity') throw new Error('spawn must return an AbilityEntity');
    assembly.timeDilation!.startEntity({
      entityId: logicalAbilityEntityRuntimeId(entity.instanceId),
      durationSeconds: 10,
      slot: 'Test/TimeSlot1',
      priority: 10,
      curve: () => 0.5,
    });

    assembly.advanceFrames(3);
    expect(
      assembly.receipt.entries.some(
        entry => entry.event === 'SpChanged' && entry.data?.requestedValue === 10,
      ),
    ).toBe(false);
    assembly.advanceFrame();
    expect(
      assembly.receipt.entries.some(
        entry => entry.event === 'SpChanged' && entry.data?.requestedValue === 10,
      ),
    ).toBe(true);
  });

  it('lets an AbilityEntity child skill launch a projectile through the battle scheduler', () => {
    const program = skill({
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry('entity-child-projectile', 'step-0', {
            'step-0': {
              action: {
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' as const },
                  abilityEntityId: 'projectile-child-host',
                  dieWhenSourceDies: false,
                  definition: {
                    lifetime: { kind: 'limited', durationSeconds: 10 },
                    childSkill: {
                      skillId: 'projectile-child',
                      nativeSkillType: 'normalSkill' as const,
                      naturalDurationFrames: 30,
                      castResource: {
                        costFrame: 0,
                        cooldownSeconds: 0,
                        maxChargeTime: 1,
                        cost: {
                          resource: 'ultimateEnergy' as const,
                          value: 0,
                          availabilityThreshold: 0,
                        },
                      },
                      blackboard: {},
                      scheduledSequences: [
                        {
                          startFrame: 1,
                          sequence: { $sequence: 'child-launch' },
                        },
                      ],
                      actionGraph: {
                        main: {
                          nodes: {
                            'child-launch': {
                              action: {
                                kind: 'launchProjectile',
                                parameters: {
                                  inheritActionBlackboard: true,

                                  projectileId: 'point',
                                },
                                callbacks: [],
                              },
                              next: null,
                            },
                          },
                        },
                        macros: {},
                      },
                    },
                  },
                },
              },
              next: null,
            },
          }),
        },
      ],
    });
    const assembly = createAssembly([program]);

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(() => assembly.advanceFrame()).not.toThrow();
    expect(assembly.projectileLifetimes.activeCount).toBe(1);
    assembly.advanceFrames(3);
    expect(assembly.projectileLifetimes.activeCount).toBe(0);
    const launched = assembly.receipt.entries.find(entry => entry.event === 'ProjectileLaunched');
    expect(launched?.data?.projectileId).toBe('point');
    expect(launched?.subject).toEqual({ kind: 'abilityEntity', instanceId: 2 });
    expect(launched?.producedBy).toEqual({ kind: 'abilityEntity', instanceId: 1 });
  });

  it.each([
    { scope: undefined, reverse: false },
    { scope: 'global', reverse: false },
    { scope: 'global', reverse: true },
  ] as const)('敌人查询范围 $scope，逆序 $reverse 保留顺序与生命周期过滤', ({ scope, reverse }) => {
    const program = skill({
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('notify-enemy', [
            {
              kind: 'setCharacterPassiveUiValue',
              parameters: {
                target: {
                  kind: 'enemyByTags',
                  tags: [],
                  tagQueryType: 'hasAll',
                  ...(scope ? { scope } : {}),
                  reverse,
                },
                value: { kind: 'constant', value: 1 },
              },
            },
          ]),
        },
      ],
    });
    const vitals = new CombatVitals({
      health: 100,
      maxHealth: 100,
      poise: 0,
      maxPoise: 100,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const phases = ['unspawned', 'dead', 'absent', 'present'] as const;
    const assembly = createAssembly({
      programs: [program],
      registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
      enemyInstances: new Map(
        phases.map(phase => {
          const id = `enemy:${phase}`;
          return [
            id,
            {
              vitals,
              buffRuntime: { ...emptyEnemyBuffRuntime, ownerId: id, matchesEntityTags: () => true },
              lifecycle: new EnemyLifecycle(
                {
                  spawnFrame: phase === 'unspawned' ? 100 : 0,
                  presenceChanges: [],
                  deathFrame: null,
                },
                false,
                {
                  phase,
                  deathFrame: phase === 'dead' ? 0 : null,
                  lastFrame: 0,
                },
              ),
            },
          ];
        }),
      ),
    });
    assembly.tryStartSkill('operator', 'skill');
    assembly.advanceFrame();
    expect(
      assembly.receipt.entries
        .filter(entry => entry.event === 'CharacterPassiveUiValueChanged')
        .map(entry => entry.targetId),
    ).toEqual([scope === 'global' && !reverse ? 'enemy:absent' : 'enemy:present']);
  });

  it.each(['enemy', 'enemy:secondary'])(
    'initializes Souls from %s body attributes and their own health blackboard',
    bodyId => {
      const bodyTarget =
        bodyId === 'enemy'
          ? { kind: 'enemy' as const, enemyId: 'enemy' }
          : { kind: 'enemy' as const, enemyId: 'enemy:secondary' };
      const body = new CombatVitals({
        health: 100,
        maxHealth: 1000,
        poise: 25,
        maxPoise: 100,
        poiseRecoveryTime: 0,
        poiseRecoveryTimeMultiplier: 1,
        poiseBrokenEndTime: 0,
        poiseImmune: false,
      });
      const attributes = new CombatAttributeSet<string>();
      attributes.setRawValue('attack', 80);
      const definitions = new CompiledCombatBuffDefinitions<string>(
        'soul-test',
        [
          { id: 'ordinary', stackingType: 'unique' },
          {
            id: 'soul-only',
            stackingType: 'unique',
            applyTags: ['Skill/Character/chr_0036_jsspsi/soul/SoulBuff'],
          },
        ],
        {
          emitElementalInflictionStarted: () => {},
        },
      );
      const applied = vi.fn();
      const enemyRuntime = new BuffDefinitionOperationTarget(
        new CombatBuffContainer(bodyId, attributes),
        definitions,
        bodyTarget,
        undefined,
        applied,
      );
      const entityContainers: CombatBuffContainer<string>[] = [];
      const entityTargets: BuffDefinitionOperationTarget<string>[] = [];
      const program = skill({
        costs: [],
        costFrame: undefined,
        timelineActions: [
          {
            startFrame: 0,
            sequence: chainEntry(
              'spawn-souls',
              [0, 200].map(health => ({
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' },
                  target: { kind: 'enemyByTags', tagQueryType: 'hasAll', tags: [] },
                  abilityEntityId: 'soul',
                  dieWhenSourceDies: false,
                  blackboardAssignments: { soulHp: { kind: 'constant', value: health } },
                  definition: {
                    lifetime: { kind: 'infinite' },
                    blackboard: { ratio: 1.5 },
                    soul: {
                      useMainBodyHp: false,
                      useMainBodyPoise: true,
                      canBeHitIndividually: false,
                      onlyHitByNormalAttack: false,
                      canBeDirectlyBuffed: false,
                      damageTransferType: 'sharedDamage',
                      damageRatio: 0,
                      poiseRatio: 1,
                      soulHpBlackboardKey: 'soulHp',
                      soulDamageRatio: { blackboardKey: 'ratio', fallback: 1 },
                      soulPoiseRatio: 1,
                      asPrimaryTarget: false,
                    },
                  },
                },
              })),
            ),
          },
        ],
      });
      const assembly = createAssembly(
        {
          programs: [program],
          registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
          enemyInstances: new Map([
            [
              bodyId,
              {
                vitals: body,
                buffRuntime: enemyRuntime,
                lifecycle: new EnemyLifecycle(
                  { spawnFrame: 0, presenceChanges: [], deathFrame: null },
                  false,
                  { phase: 'present', deathFrame: null, lastFrame: 0 },
                ),
              },
            ],
          ]),
        },
        undefined,
        () => new CombatVitals({ ...body.runtimeState, maxHealth: 9999 }),
        bodyId === 'enemy' ? enemyRuntime : emptyEnemyBuffRuntime,
        undefined,
        testEnemy,
        undefined,
        (id, blackboard, target) => {
          const container = new CombatBuffContainer(
            id,
            new CombatAttributeSet<string>(),
            undefined,
            null,
            blackboard,
          );
          entityContainers.push(container);
          const runtime = new BuffDefinitionOperationTarget(container, definitions, target);
          entityTargets.push(runtime);
          return runtime;
        },
      );
      expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
      const first = { kind: 'abilityEntity', instanceId: 1 } as const;
      const second = { kind: 'abilityEntity', instanceId: 2 } as const;
      expect(assembly.abilityEntities.soulVitals(first)?.health).toBe(1000);
      const routed = entityTargets[0]!.applyScoped({
        buffId: 'ordinary',
        sourceId: 'operator',
        blackboardValues: {},
        partTransferInfo: {
          currentMainBodyId: 'previous',
          mainBodyToPart: new Map([['previous', 'ability-entity:2']]),
        },
      });
      const retained = entityTargets[0]!.applyScoped({
        buffId: 'soul-only',
        sourceId: 'operator',
        blackboardValues: {},
      });
      expect(routed?.reference.ownerId).toBe(bodyId);
      expect(applied.mock.calls[0]![0].partTransferInfo).toEqual({
        currentMainBodyId: bodyId,
        mainBodyToPart: new Map([
          ['previous', 'ability-entity:2'],
          [bodyId, 'ability-entity:1'],
        ]),
      });
      expect(retained?.reference.ownerId).toBe('ability-entity:1');
      const instanceTransfer = enemyRuntime.container.buffs[0]!.runtimeState.partTransferInfo;
      expect(instanceTransfer).toEqual(applied.mock.calls[0]![0].partTransferInfo);
      expect(instanceTransfer).not.toBe(applied.mock.calls[0]![0].partTransferInfo);
      expect(
        structuredClone(enemyRuntime.runtimeState).instances.get(routed!.reference.instanceId)
          ?.partTransferInfo,
      ).toEqual(instanceTransfer);
      expect(enemyRuntime.getCountByIds(['ordinary'])).toBe(1);
      expect(entityTargets[0]!.getCountByIds(['ordinary'])).toBe(0);
      expect(entityTargets[0]!.getCountByIds(['soul-only'])).toBe(1);
      routed!.finish('early');
      expect(enemyRuntime.getCountByIds(['ordinary'])).toBe(0);
      expect(assembly.abilityEntities.soulVitals(second)?.health).toBe(200);
      expect(assembly.abilityEntities.runtimeState.instances.get(2)?.soul).toMatchObject({
        damageRatio: 1.5,
        poiseRatio: 1,
        useMainBodyPoise: true,
      });
      expect(
        entityContainers.map(container =>
          container.runtimeState.attributes.rawValues.get('attack'),
        ),
      ).toEqual([80, 80]);
      attributes.setRawValue('attack', 160);
      expect(entityContainers[0]!.runtimeState.attributes.rawValues.get('attack')).toBe(80);
      assembly.abilityEntities.soulVitals(second)!.takeDamage(50);
      expect(body.health).toBe(100);
      expect(assembly.abilityEntities.soulVitals(first)?.health).toBe(1000);
    },
  );

  it('lets an AbilityEntity Buff lifecycle finish its owning entity through the shared chain', () => {
    let entityBuffs: CombatBuffContainer<string> | undefined;
    const ownerHpZeroCleanupStates: boolean[] = [];
    const emitAbilityEvent = vi.fn((_entityId, event) => {
      if (event === 'ownerHpZero') {
        ownerHpZeroCleanupStates.push(entityBuffs?.buffs[0]?.isFinished ?? true);
      }
    });
    const createAbilityEntityBuffRuntime = vi.fn(
      (entityId: string, blackboard: ActionBlackboard, target: RuntimeTargetRef) => {
        entityBuffs = new CombatBuffContainer(
          entityId,
          new CombatAttributeSet<string>(),
          undefined,
          null,
          blackboard,
        );
        return new BuffDefinitionOperationTarget(
          entityBuffs,
          {
            get: () => undefined,
            compile: entry => ({
              id: entry.id,
              stackingType: entry.stackingType,
              triggerIntervalSeconds: entry.triggerIntervalSeconds,
              waitFirstTriggerInterval: entry.waitFirstTriggerInterval,
              maxTriggerCount: entry.maxTriggerCount,
            }),
          },
          target,
        );
      },
    );
    const program = skill({
      castId: 'entity-buff-cast',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry('entity-buff-lifecycle', 'step-0', {
            'step-0': {
              action: {
                kind: 'spawnAbilityEntity',
                parameters: {
                  bornAt: { kind: 'owner' as const },
                  abilityEntityId: 'buff-host',
                  dieWhenSourceDies: false,
                  definition: {
                    lifetime: { kind: 'limited', durationSeconds: 10 },
                    childSkill: {
                      skillId: 'buff-child',
                      nativeSkillType: 'normalSkill' as const,
                      naturalDurationFrames: 30,
                      castResource: {
                        costFrame: 0,
                        cooldownSeconds: 0,
                        maxChargeTime: 1,
                        cost: {
                          resource: 'ultimateEnergy' as const,
                          value: 0,
                          availabilityThreshold: 0,
                        },
                      },
                      blackboard: {},
                      scheduledSequences: [
                        {
                          startFrame: 0,
                          sequence: { $sequence: 'child-apply-monitor' },
                        },
                      ],
                      actionGraph: {
                        main: {
                          nodes: {
                            'child-apply-monitor': {
                              action: {
                                kind: 'applyBuff',
                                parameters: {
                                  buffs: [{ buffId: 'entity-monitor' }],
                                  targets: { kind: 'owner' },
                                  inheritSourceSkillCastInfo: true,
                                },
                              },
                              next: null,
                            },
                          },
                        },
                        macros: {},
                      },
                    },
                  },
                },
              },
              next: null,
            },
          }),
        },
      ],
    });
    const assembly = createAssembly(
      [program],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      createAbilityEntityBuffRuntime,
      undefined,
      undefined,
      emitAbilityEvent,
      {
        'entity-monitor': {
          stackingType: 'unique',
          triggerIntervalSeconds: 1 / 30,
          waitFirstTriggerInterval: true,
          maxTriggerCount: 1,
          lifecycleSequences: {
            trigger: [
              chainEntry('entity-monitor-trigger', [
                {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'entity-trigger-result' }],
                    targets: { kind: 'owner' },
                    inheritSourceSkillCastInfo: true,
                  },
                },
                { kind: 'finishOwner', parameters: { targets: { kind: 'owner' } } },
              ]),
            ],
          },
        },
        'entity-trigger-result': { stackingType: 'unique' },
      },
    );

    expect(assembly.tryStartSkill('operator', 'skill', 'entity-buff-cast')).toBe(true);
    expect(createAbilityEntityBuffRuntime).toHaveBeenCalledOnce();
    expect(entityBuffs?.buffs.map(buff => buff.definition.id)).toEqual(['entity-monitor']);
    const entityState = [...assembly.stateGraph.instances.abilityEntities.instances.values()][0]!;
    expect(entityState.buffContainerCreated).toBe(true);
    expect(entityState.buffs).toBe(entityBuffs!.runtimeState);
    expect(entityState.buffs!.entityBlackboard).toBe(entityState.blackboard);
    const savedEntity = structuredClone(entityState);
    const monitor = entityBuffs?.buffs[0];
    expect(assembly.abilityEntities.activeCount).toBe(1);
    assembly.advanceFrames(1);
    expect(assembly.abilityEntities.activeCount).toBe(1);
    assembly.advanceFrames(1);
    expect(assembly.abilityEntities.activeCount).toBe(0);
    expect(monitor?.isFinished).toBe(true);
    expect(monitor?.isRecycled).toBe(true);
    expect(entityBuffs?.buffs).toEqual([]);
    expect(ownerHpZeroCleanupStates).toEqual([false]);
    expect(savedEntity.buffs!.instances.size).toBe(1);
    expect(savedEntity.buffs!.entityBlackboard).toBe(savedEntity.blackboard);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'AbilityEntityFinished',
        data: expect.objectContaining({ reason: 'explicit' }),
      }),
    );
  });

  it('runs Gilberta generated caster-health monitor through the assembled entity Buff chain', () => {
    let entityBuffs: CombatBuffContainer<string> | undefined;
    const createAbilityEntityBuffRuntime = (
      entityId: string,
      blackboard: ActionBlackboard,
      target: RuntimeTargetRef,
    ) => {
      entityBuffs = new CombatBuffContainer(
        entityId,
        new CombatAttributeSet<string>(),
        undefined,
        null,
        blackboard,
      );
      return new BuffDefinitionOperationTarget(
        entityBuffs,
        {
          get: () => undefined,
          compile: entry => ({
            id: entry.id,
            stackingType: entry.stackingType,
            priority: entry.priority,
            maxStackCount: entry.maxStackCount,
            triggerIntervalSeconds: entry.triggerIntervalSeconds,
            waitFirstTriggerInterval: entry.waitFirstTriggerInterval,
            maxTriggerCount: entry.maxTriggerCount,
          }),
        },
        target,
      );
    };
    const programs = new ActionGraphDefinitionRepository();
    const compiled = compileSkill({
      operatorId: 'operator',
      skillGroupKey: 'battleSkill',
      skillType: 'battleSkill',
      skillLevel: 1,
      skill: gilbertaBattleSkill,
      programs,
      resourceImports: createIndependentAbilityEntityImportResolver(
        gilbertaGeneratedOperator.abilityEntityDefinitions ?? {},
        programs,
      )(1),
    });
    const spawnAction = compiled.timelineActions.find(action =>
      rootActionSteps(action.sequence).some(step => step.kind === 'spawnAbilityEntity'),
    );
    if (spawnAction === undefined) throw new Error('Gilberta generated spawn action is missing');
    const castId = 'gilberta-monitor-cast';
    const operatorBuffs = new CombatBuffContainer('operator', new CombatAttributeSet<string>());
    const program: CompiledSkillProgram = {
      ...compiled,
      skillId: 'gilberta-monitor-fixture',
      timelineBlockFrames: 1,
      costFrame: undefined,
      costs: [],
      // 保留前置目标查询；抽出 Spawn 并移到零帧会丢失出生位置 Context。
      timelineActions: compiled.timelineActions.filter(
        action => action.startFrame <= spawnAction.startFrame,
      ),
    };
    const operatorVitals = new CombatVitals({
      health: 0,
      maxHealth: 100,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const assembly = createAssembly(
      {
        programs: [{ ...program, castId }],
        skillAvailabilityTags: new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE),
        registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
      },
      undefined,
      () => operatorVitals,
      emptyEnemyBuffRuntime,
      () => asBuffRuntime(operatorBuffs),
      testEnemy,
      undefined,
      createAbilityEntityBuffRuntime,
      undefined,
      undefined,
      undefined,
      Object.fromEntries(
        Object.entries(gilbertaGeneratedOperator.buffDefinitions ?? {}).map(([id, definition]) => [
          id,
          compileIndependentBuffResource(definition, id, programs),
        ]),
      ),
    );

    expect(assembly.tryStartSkill('operator', program.skillId, castId)).toBe(true);
    assembly.advanceFrames(spawnAction.startFrame);
    expect(assembly.abilityEntities.activeCount).toBe(1);
    expect(entityBuffs?.buffs.map(buff => buff.definition.id)).toEqual([
      'buff_chr_0013_aglina_normal_skill_monitor',
    ]);
    const monitor = entityBuffs?.buffs[0];
    expect(
      assembly.abilityEntities.notifyEntityDied({ kind: 'operator', operatorId: 'operator' }),
    ).toBe(0);
    assembly.advanceFrames(6);

    expect(assembly.abilityEntities.activeCount).toBe(0);
    expect(monitor?.isFinished).toBe(true);
    expect(monitor?.isRecycled).toBe(true);
    expect(entityBuffs?.buffs).toEqual([]);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'AbilityEntityFinished',
        // 蓝图未启用 dieWhenSourceDies；实体由监视 Buff 的显式结束动作关闭。
        data: expect.objectContaining({ reason: 'explicit' }),
      }),
    );
  });

  it('resolves direct-owner AbilityEntity targets through the assembled time-dilation chain', () => {
    const program = skill({
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('dilation-owner-entity-targets', [
            {
              kind: 'startTimeDilation',
              parameters: {
                scope: 'entity',
                durationSeconds: { kind: 'constant', value: 1 },
                slot: 'Test/TimeSlot1',
                priority: 10,
                curve: { kind: 'named', key: 'half' },
                finishByAction: false,
                targets: [],
                abilityEntityTargets: [
                  {
                    kind: 'ownerSpawned',
                  },
                ],
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly(
      [program],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      {
        config: {
          curves: new Map([['half', () => 0.5]]),
        },
      },
    );
    const markedEntity = assembly.abilityEntities.spawn({
      abilityEntityId: 'marked',
      definition: {
        lifetime: { kind: 'limited', durationSeconds: 2 },
      },
      ownerId: 'operator',
      source: { kind: 'operator', operatorId: 'operator' },
    });
    assembly.abilityEntities.spawn({
      abilityEntityId: 'plain',
      definition: { lifetime: { kind: 'limited', durationSeconds: 2 } },
      ownerId: 'other',
      source: { kind: 'operator', operatorId: 'other' },
    });
    if (markedEntity.kind !== 'abilityEntity') throw new Error('spawn must return an entity');

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);

    expect(assembly.timeDilation!.entityInstances.map(instance => instance.entityId)).toEqual([
      logicalAbilityEntityRuntimeId(markedEntity.instanceId),
    ]);
  });

  it('shares one cooldown ledger across placed casts of the same skill', () => {
    const assembly = createAssembly([
      skill({ castId: 'cast:1', cooldownFrames: 10, costs: [], costFrame: 0 }),
      skill({ castId: 'cast:2', cooldownFrames: 10, costs: [], costFrame: 0 }),
    ]);

    expect(assembly.tryStartSkill('operator', 'skill', 'cast:1')).toBe(true);
    assembly.advanceFrame();
    expect(assembly.tryStartSkill('operator', 'skill', 'cast:2')).toBe(true);

    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillCooldownUnavailableAtStart',
        data: expect.objectContaining({ castId: 'cast:2', skillId: 'skill' }),
      }),
    );
  });

  it('applies a scoped native cooldown multiplier to the shared combo-skill ledger', () => {
    const panel = {
      operatorId: 'operator',
      level: 90,
      attributes: { strength: 0, agility: 0, intellect: 0, will: 0 },
      attack: 1,
      attackBeforeAttributeScalar: 1,
      mainAttribute: 'strength' as const,
      secondaryAttribute: 'agility' as const,
      health: 1,
      defense: 0,
      criticalRate: 0,
      criticalDamage: 0,
      artsIntensity: 0,
      ultimateEnergyGainEfficiency: 1,
      skillCooldownReduction: 0,
      staggerDamagePercent: 0,
      combatModifiers: [
        {
          kind: 'skillCooldownMultiplier' as const,
          skillTypes: 'comboSkill' as const,
          value: 0.85,
        },
      ],
      receipt: [],
    };
    const programs = ['cast:1', 'cast:2', 'cast:3'].map(castId =>
      skill({
        castId,
        skillGroupKey: 'comboSkill',
        skillType: 'comboSkill',
        cooldownFrames: 10,
        costs: [],
        costFrame: 0,
      }),
    );
    const assembly = createAssembly(
      programs,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      panel,
    );

    expect(assembly.tryStartSkill('operator', 'skill', 'cast:1')).toBe(true);
    for (let frame = 0; frame < 8; frame += 1) assembly.advanceFrame();
    expect(assembly.tryStartSkill('operator', 'skill', 'cast:2')).toBe(true);
    assembly.advanceFrame();
    expect(assembly.tryStartSkill('operator', 'skill', 'cast:3')).toBe(true);

    const cooldownEvents = assembly.receipt.entries.filter(entry =>
      entry.event.startsWith('SkillCooldown'),
    );
    expect(cooldownEvents.map(entry => entry.event)).toEqual([
      'SkillCooldownReserved',
      'SkillCooldownUnavailableAtStart',
      'SkillCooldownReady',
      'SkillCooldownReserved',
    ]);
  });

  it('reads the native combo cooldown recovery scalar on every cooldown tick', () => {
    const attributes = new CombatAttributeSet<string>();
    attributes.define('ComboSkillCooldownScalar', 1, {});
    attributes.define('ComboSkillCooldownRecoveryScalar', 2, { minimum: 0 });
    const container = new CombatBuffContainer('operator', attributes);
    const buffRuntime = new BuffDefinitionOperationTarget(container, {
      get: () => undefined,
      compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
    });
    const programs = ['cast:1', 'cast:2', 'cast:3'].map(castId =>
      skill({
        castId,
        skillGroupKey: 'comboSkill',
        skillType: 'comboSkill',
        cooldownFrames: 10,
        costs: [],
        costFrame: 0,
      }),
    );
    const assembly = createAssembly(programs, undefined, undefined, undefined, () => buffRuntime);

    expect(assembly.tryStartSkill('operator', 'skill', 'cast:1')).toBe(true);
    for (let frame = 0; frame < 4; frame += 1) assembly.advanceFrame();
    expect(assembly.tryStartSkill('operator', 'skill', 'cast:2')).toBe(true);
    assembly.advanceFrame();
    expect(assembly.tryStartSkill('operator', 'skill', 'cast:3')).toBe(true);

    expect(
      assembly.receipt.entries
        .filter(entry => entry.event.startsWith('SkillCooldown'))
        .map(entry => entry.event),
    ).toEqual([
      'SkillCooldownReserved',
      'SkillCooldownUnavailableAtStart',
      'SkillCooldownReady',
      'SkillCooldownReserved',
    ]);
  });

  it('inherits normalized cooldown progress when changing a skill slot', () => {
    const base = skill({
      castId: 'battle-cast',
      skillId: 'battleSkill',
      cooldownFrames: 10,
      costs: [],
      costFrame: 0,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('inherit-cooldown-slot-change', [
            {
              kind: 'changeSkillSlot',
              parameters: {
                skillSlotKey: 'battleSkill',
                targetSkillKey: 'battleSkillEnd',
                inheritOriginSkillCooldownProgress: true,
              },
            },
          ]),
        },
      ],
    });
    const end = skill({
      castId: 'battle-cast',
      skillId: 'battleSkillEnd',
      cooldownFrames: 20,
      costs: [],
      costFrame: 0,
    });
    const assembly = createAssembly(
      [base, end],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [
        {
          skillSlotKey: 'battleSkill',
          baseSkillKey: 'battleSkill',
          replacementSkillKeys: ['battleSkillEnd'],
        },
      ],
    );

    expect(assembly.tryStartSkill('operator', 'battleSkill', 'battle-cast')).toBe(true);
    assembly.advanceFrames(2);
    expect(
      assembly.receipt.entries.find(entry => entry.event === 'SkillSlotChanged')?.data,
    ).toEqual(
      expect.objectContaining({
        previousSkillKey: 'battleSkill',
        targetSkillKey: 'battleSkillEnd',
        inheritOriginSkillCooldownProgress: true,
        inheritedCooldownProgress: 0,
      }),
    );

    expect(assembly.tryStartSkill('operator', 'battleSkill', 'battle-cast')).toBe(true);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillCooldownUnavailableAtStart',
        data: expect.objectContaining({ skillId: 'battleSkillEnd' }),
      }),
    );
  });

  it('技能槽替换的还原数据保存在能力系统中，动作结束后清除登记', () => {
    const base = skill({
      castId: 'cast',
      skillId: 'base',
      costs: [],
      costFrame: 0,
      timelineActions: [
        {
          startFrame: 0,
          endFrame: 3,
          sequence: chainEntry('slot-replacement-registration', [
            {
              kind: 'changeSkillSlot',
              parameters: {
                skillSlotKey: 'battle',
                targetSkillKey: 'enhanced',
                lifetime: 'finishByAction',
                inheritOriginSkillCooldownProgress: true,
              },
            },
          ]),
        },
      ],
    });
    const enhanced = skill({ castId: 'cast', skillId: 'enhanced', costs: [], costFrame: 0 });
    const assembly = createAssembly(
      [base, enhanced],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [{ skillSlotKey: 'battle', baseSkillKey: 'base', replacementSkillKeys: ['enhanced'] }],
    );
    expect(assembly.tryStartSkill('operator', 'base', 'cast')).toBe(true);
    const state = assembly.stateGraph.operators.get('operator')!.ability;
    expect(state.skillSlotReplacements.get('battle')).toEqual({
      registrationId: 0,
      revertedSkillKey: 'base',
      inheritOriginSkillCooldownProgress: true,
    });
    const saved = structuredClone(state);
    assembly.advanceFrames(4);
    expect(state.skillSlotReplacements.size).toBe(0);
    expect(state.skillSlotGroups.get('battle')!.currentSkillKey).toBe('base');
    expect(saved.skillSlotReplacements.size).toBe(1);
    expect(saved.nextSkillSlotReplacementId).toBe(1);
  });

  it('changes an unplaced skill slot without fabricating cooldown ledgers', () => {
    const ultimate = skill({
      castId: 'ultimate-cast',
      skillGroupKey: 'ultimate',
      skillId: 'ultimate',
      skillType: 'ultimate',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('unplaced-group-slot-change', [
            {
              kind: 'changeSkillSlot',
              parameters: {
                skillSlotKey: 'comboSkill',
                targetSkillKey: 'enhancedComboSkill',
                inheritOriginSkillCooldownProgress: true,
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly(
      [
        ultimate,
        ...['comboSkill', 'enhancedComboSkill'].map(skillId =>
          skill({ skillId, skillType: 'comboSkill', costs: [], costFrame: undefined }),
        ),
      ],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [
        {
          skillSlotKey: 'comboSkill',
          baseSkillKey: 'comboSkill',
          replacementSkillKeys: ['enhancedComboSkill'],
        },
      ],
    );

    const cooldownsBefore = structuredClone(
      assembly.stateGraph.operators.get('operator')!.cooldowns,
    );
    expect(assembly.tryStartSkill('operator', 'ultimate', 'ultimate-cast')).toBe(true);
    expect(assembly.stateGraph.operators.get('operator')!.cooldowns).toEqual(cooldownsBefore);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillSlotChanged',
        data: expect.objectContaining({
          skillSlotKey: 'comboSkill',
          previousSkillKey: 'comboSkill',
          targetSkillKey: 'enhancedComboSkill',
          inheritOriginSkillCooldownProgress: true,
        }),
      }),
    );
  });

  it('rejects conflicting cooldown definitions for placed casts of the same skill', () => {
    expect(() =>
      createAssembly([
        skill({ castId: 'cast:1', cooldownFrames: 10, costs: [], costFrame: 0 }),
        skill({ castId: 'cast:2', cooldownFrames: 20, costs: [], costFrame: 0 }),
      ]),
    ).toThrow("skill 'skill' of 'operator' has inconsistent cooldown configuration");

    expect(() =>
      createAssembly([
        skill({ castId: 'cast:1', cooldownFrames: undefined, costs: [], costFrame: 0 }),
        skill({ castId: 'cast:2', cooldownFrames: 20, costs: [], costFrame: 0 }),
      ]),
    ).toThrow("skill 'skill' of 'operator' has inconsistent cooldown configuration");
  });

  it.each(['enemy', 'enemy:replacement'])(
    'routes time-dilation clocks with enemy %s without moving later actual-frame inputs',
    enemyId => {
      const enemyDeltas: Array<{ selfScaledDeltaSeconds: number }> = [];
      const casterDeltas: Array<{ selfScaledDeltaSeconds: number }> = [];
      const otherDeltas: Array<{ selfScaledDeltaSeconds: number }> = [];
      const makeBuffRuntime = (
        ownerId: string,
        sink: Array<{ selfScaledDeltaSeconds: number }>,
      ) => ({
        ...emptyEnemyBuffRuntime,
        ownerId,
        advanceWithDeltas: (deltas: { selfScaledDeltaSeconds: number }) => sink.push(deltas),
      });
      const freeze = skill({
        operatorId: 'caster',
        skillId: 'freeze',
        castId: 'freeze-cast',
        costs: [],
        costFrame: undefined,
        timelineActions: [
          {
            startFrame: 0,
            sequence: chainEntry('freeze-global-dilation', [
              {
                kind: 'startTimeDilation',
                parameters: {
                  scope: 'global',
                  durationSeconds: { kind: 'constant', value: 1 },
                  slot: 'Test/TimeSlot1',
                  priority: 10,
                  curve: { kind: 'named', key: 'half' },
                  finishByAction: false,
                  ignoredTargets: ['controlled', 'enemy'],
                },
              },
            ]),
          },
        ],
      });
      const followUp = skill({ operatorId: 'other', skillId: 'follow-up' });
      const assembly = new CombatRuntimeAssembly({
        comboSkillPendingInterval: 5,
        ...nativeEventRuntimeOptions(),
        enemy: { ...testEnemy, id: enemyId },
        resources: {
          sp: 0,
          maxSp: 300,
          returnedSp: 0,
          sharedSpGain: { baseGainEfficiency: 1 },
          spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
          ultimateEnergySystemUnlocked: true,
          normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
          squad: ['caster', 'other'].map(operatorId => ({
            operatorId,
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          })),
        },
        enemyBuffRuntime: makeBuffRuntime(enemyId, enemyDeltas),
        operators: [
          {
            operatorId: 'caster',
            skills: [freeze],
            buffRuntime: makeBuffRuntime('caster', casterDeltas),
          },
          {
            operatorId: 'other',
            skills: [followUp],
            buffRuntime: makeBuffRuntime('other', otherDeltas),
          },
        ],
        inputs: [{ frame: 1, operatorId: 'other', skillId: 'follow-up' }],
        timeDilation: {
          config: {
            curves: new Map([['half', () => 0.5]]),
          },
        },
        isOperatorControlled: operatorId => operatorId === 'other',
        createOperationExecutor: () => rejectingExecutor,
      });

      expect(assembly.tryStartSkill('caster', 'freeze', 'freeze-cast')).toBe(true);
      expect(
        assembly.receipt.entries.find(entry => entry.event === 'TimeDilationStarted'),
      ).toMatchObject({
        frame: 0,
        sourceId: 'caster',
        data: { kind: 'global', sourceActionId: 'freeze', currentScale: 0.5 },
      });
      assembly.advanceFrame();

      expect(enemyDeltas[0]?.selfScaledDeltaSeconds).toBeCloseTo(1 / 30);
      expect(casterDeltas[0]?.selfScaledDeltaSeconds).toBeCloseTo(1 / 60);
      expect(otherDeltas[0]?.selfScaledDeltaSeconds).toBeCloseTo(1 / 30);
      expect(
        assembly.receipt.entries.find(entry => entry.event === 'SkillInputProcessed'),
      ).toMatchObject({
        frame: 1,
        data: { scheduledActualFrame: 1 },
      });

      assembly.advanceFrames(3);

      expect(
        assembly.receipt.entries.find(entry => entry.event === 'SkillOperableBoundaryReached'),
      ).toMatchObject({
        frame: 4,
        sourceId: 'caster',
        data: { castId: 'freeze-cast', durationFrames: 2 },
      });
    },
  );

  it('advances enemy Buff lifetime and periodic triggers with each native clock domain', () => {
    const triggerCounts = new Map([
      ['default', 0],
      ['global', 0],
      ['self', 0],
    ]);
    const definitions = (['default', 'global', 'self'] as const).map(timeClock => ({
      id: `${timeClock}-clock`,
      stackingType: 'unique' as const,
      timeClock,
      durationSeconds: 1 / 30,
      triggerIntervalSeconds: 1 / 60,
      waitFirstTriggerInterval: true,
      maxTriggerCount: -1,
      actions: {
        trigger: () => triggerCounts.set(timeClock, triggerCounts.get(timeClock)! + 1),
      },
    }));
    const enemyBuffs = new CombatBuffContainer<string>('enemy', new CombatAttributeSet<string>());
    const enemyBuffRuntime = new BuffDefinitionOperationTarget(enemyBuffs, {
      get: id => definitions.find(definition => definition.id === id),
    });
    for (const definition of definitions) {
      enemyBuffRuntime.apply({
        buffId: definition.id,
        sourceId: 'operator',
        blackboardValues: {},
      });
    }
    const assembly = createAssembly(
      [],
      undefined,
      undefined,
      enemyBuffRuntime,
      undefined,
      undefined,
      {
        config: {},
      },
    );
    assembly.timeDilation!.startGlobal({
      durationSeconds: 1,
      slot: 'Test/TimeSlot1',
      priority: 1,
      constantScale: 0.5,
    });
    assembly.timeDilation!.startEntity({
      entityId: 'enemy',
      durationSeconds: 1,
      slot: 'Test/TimeSlot2',
      priority: 1,
      curve: () => 0.5,
    });

    assembly.advanceFrame();

    expect(enemyBuffs.getCountById('default-clock')).toBe(1);
    expect(enemyBuffs.getCountById('global-clock')).toBe(1);
    expect(enemyBuffs.getCountById('self-clock')).toBe(1);
    expect(Object.fromEntries(triggerCounts)).toEqual({ default: 1, global: 0, self: 0 });

    assembly.advanceFrame();

    expect(enemyBuffs.getCountById('default-clock')).toBe(0);
    expect(enemyBuffs.getCountById('global-clock')).toBe(1);
    expect(enemyBuffs.getCountById('self-clock')).toBe(1);
    expect(Object.fromEntries(triggerCounts)).toEqual({ default: 2, global: 1, self: 1 });

    assembly.advanceFrames(2);
    expect(enemyBuffs.getCountById('global-clock')).toBe(0);
    expect(enemyBuffs.getCountById('self-clock')).toBe(0);
    expect(Object.fromEntries(triggerCounts)).toEqual({ default: 2, global: 2, self: 2 });
  });

  it('installs equipment event handlers and executes their resource sequence', () => {
    const nativeEvents = createNativeEventFixture();
    const initialize = chainEntry('equipment-initialize', [
      {
        kind: 'modifyActionValue',
        parameters: {
          key: 'gain',
          operation: 'assign',
          value: { kind: 'constant', value: 10 },
        },
      },
    ]);
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      registerCombatAbilityEvent: nativeEvents.register,
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'operator',
          skills: [],
          equipmentContributions: [
            {
              source: { kind: 'weaponTrait', slug: 'fixture-weapon', traitKey: 'skill' },
              selectedLevel: 1,
              modifiers: [],
              eventHandlers: [
                {
                  key: 'gain-sp',
                  event: { kind: 'damageTagHit', tag: 'normalSkill', scope: 'operator' },
                  condition: { kind: 'combatActive' },
                  sequence: chainEntry(
                    'equipment-gain-sp',
                    [
                      {
                        kind: 'changeResource',
                        parameters: {
                          resource: 'sp',
                          amount: { kind: 'valueNode', nodeId: 'input_1' },
                          source: { kind: 'fixed' as const, target: 'caster' as const },
                          targets: { kind: 'fixed' as const, target: 'caster' as const },
                        },
                      },
                    ],
                    {
                      input_1: { type: 'number', expression: { kind: 'blackboard', key: 'gain' } },
                    },
                  ),
                },
              ],
              blackboard: { gain: 1 },
              initializationSequence: initialize,
            },
          ],
          initializationPrograms: [
            { key: 'equipment-fixture', equipmentContributionIndex: 0, sequence: initialize },
          ],
        },
      ],
      createOperationExecutor: () => rejectingExecutor,
      createEquipmentEventOperationExecutor: () => rejectingExecutor,
    });

    nativeEvents.emitOutputDamage({
      sourceId: 'operator',
      tags: ['normalSkill'],
    });

    expect(assembly.resources.sp).toBe(10);
    expect(assembly.receipt.entries.at(-1)).toMatchObject({
      event: 'SpChanged',
      sourceId: 'operator',
      data: {
        skillId: 'equipment:weaponTrait:fixture-weapon:gain-sp',
        actualValue: 10,
      },
    });
  });

  it('配装逐能力启用：自身启动不响应，已启用能力及启用后安装正常响应', () => {
    const native = createNativeEventFixture();
    const observed: string[] = [];
    const sequence = chainEntry('equipment-enable-sequence', [
      {
        kind: 'changeResource',
        parameters: {
          resource: 'sp',
          amount: 1,
          source: { kind: 'fixed' as const, target: 'caster' as const },
          targets: { kind: 'fixed' as const, target: 'caster' as const },
        },
      },
    ]);
    new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      emitAbilityEvent: (_owner, event, payload) =>
        native.dispatcher.dispatch({ event, payload } as CombatAbilityEvent, []),
      registerEquipmentAbilityEventAction: (_owner, event, priority, handle) =>
        native.dispatcher.registerAction(event, priority, published => handle(published)),
      enemy: testEnemy,
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: false,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [],
      },
      operators: [
        {
          operatorId: 'operator',
          skills: [],
          equipmentContributions: ['first', 'second'].map(key => ({
            source: { kind: 'weaponTrait', slug: 'fixture', traitKey: key },
            selectedLevel: 1,
            modifiers: [],
            enableSequence: sequence,
            initializationSequence: sequence,
            eventHandlers: [
              {
                key,
                abilityEvent: 'skillSpGained',
                sequence: chainEntry('equipment-empty-handler', []),
              },
            ],
          })),
          initializationPrograms: ['first', 'second'].map((key, equipmentContributionIndex) => ({
            key,
            equipmentContributionIndex,
            enableSequence: sequence,
            sequence,
          })),
        },
      ],
      createOperationExecutor: () => rejectingExecutor,
      createEquipmentEventOperationExecutor: context => {
        observed.push(context.handlerKey);
        return rejectingExecutor;
      },
    });
    expect(observed).toEqual(['first', 'first', 'first', 'second']);
  });

  it.each(['registration', 'initialization', 'enable'] as const)(
    '配装 %s 失败清理之前所有干员的监听',
    failure => {
      const disposals: string[] = [];
      const eventHandler = {
        key: 'gain',
        abilityEvent: 'skillSpGained',
        sequence: chainEntry('equipment-cleanup-handler', []),
      } as const;
      expect(
        () =>
          new CombatRuntimeAssembly({
            comboSkillPendingInterval: 5,
            ...nativeEventRuntimeOptions(),
            enemy: testEnemy,
            resources: {
              sp: 0,
              maxSp: 300,
              returnedSp: 0,
              sharedSpGain: { baseGainEfficiency: 1 },
              spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
              ultimateEnergySystemUnlocked: false,
              normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
              squad: [],
            },
            enemyBuffRuntime: emptyEnemyBuffRuntime,
            operators: ['first', 'second'].map(operatorId => ({
              operatorId,
              skills: [],
              equipmentContributions: [
                {
                  source: { kind: 'weaponTrait', slug: 'fixture', traitKey: 'skill' },
                  selectedLevel: 1,
                  modifiers: [],
                  eventHandlers: [eventHandler],
                },
              ],
              initializationPrograms: [
                {
                  key: operatorId,
                  equipmentContributionIndex:
                    failure === 'initialization' && operatorId === 'second' ? 99 : 0,
                  ...(failure === 'enable' && operatorId === 'second'
                    ? {
                        enableSequence: chainEntry(
                          'equipment-missing-enable-value',
                          [
                            {
                              kind: 'modifyActionValue' as const,
                              parameters: {
                                key: 'result',
                                operation: 'assign' as const,
                                value: { kind: 'valueNode', nodeId: 'input_1' },
                              },
                            },
                          ],
                          {
                            input_1: {
                              type: 'number',
                              expression: {
                                kind: 'blackboard' as const,
                                key: 'missing-enable-value',
                              },
                            },
                          },
                        ),
                      }
                    : {}),
                  sequence: chainEntry('equipment-cleanup-initialization', []),
                },
              ],
            })),
            createOperationExecutor: () => rejectingExecutor,
            createEquipmentEventOperationExecutor: () => rejectingExecutor,
            registerEquipmentAbilityEventAction: operatorId => {
              if (operatorId === 'second' && failure === 'registration')
                throw new Error('registration failed');
              return {
                dispose: () => {
                  disposals.push(operatorId);
                },
              };
            },
          }),
      ).toThrow(
        failure === 'registration'
          ? 'registration failed'
          : failure === 'enable'
            ? /missing-enable-value/
            : "equipment Ability '99' is not active",
      );
      expect(disposals).toEqual(failure === 'registration' ? ['first'] : ['first', 'second']);
    },
  );

  it('requires an explicit terminal executor when equipment events are present', () => {
    expect(
      () =>
        new CombatRuntimeAssembly({
          comboSkillPendingInterval: 5,
          ...nativeEventRuntimeOptions(),
          enemy: testEnemy,
          resources: {
            sp: 0,
            maxSp: 300,
            returnedSp: 0,
            sharedSpGain: { baseGainEfficiency: 1 },
            spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
            ultimateEnergySystemUnlocked: false,
            normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
            squad: [],
          },
          enemyBuffRuntime: emptyEnemyBuffRuntime,
          operators: [
            {
              operatorId: 'operator',
              skills: [],
              equipmentContributions: [
                {
                  source: { kind: 'gearSet', slug: 'fixture-set' },
                  selectedLevel: 1,
                  modifiers: [],
                  eventHandlers: [
                    {
                      key: 'handler',
                      event: { kind: 'damageTagHit', tag: 'normalSkill', scope: 'team' },
                      sequence: chainEntry('equipment-handler-requires-executor', []),
                    },
                  ],
                },
              ],
            },
          ],
          createOperationExecutor: () => rejectingExecutor,
        }),
    ).toThrow("operator 'operator' has equipment event handlers but no equipment event executor");
  });

  it('executes inline Buff lifecycle steps through the originating cast operation chain', () => {
    const buffs = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
    const buffRuntime = new BuffDefinitionOperationTarget(buffs, {
      get: () => undefined,
      compile: entry => ({
        id: entry.id,
        stackingType: entry.stackingType,
        durationSeconds: entry.durationSeconds,
      }),
    });
    const program = skill({
      castId: 'cast-1',
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('inline-buff-lifecycle-apply', [
            {
              kind: 'applyBuff',
              parameters: {
                buffs: [{ buffId: 'resource-buff' }],
                targets: { kind: 'fixed', target: 'caster' },
                inheritSourceSkillCastInfo: true,
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly(
      [program],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      () => buffRuntime,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        'resource-buff': {
          stackingType: 'unique',
          lifecycleSequences: {
            start: [
              chainEntry('resource-buff-start', [
                {
                  kind: 'changeResource',
                  parameters: {
                    resource: 'sp',
                    amount: 20,
                    source: { kind: 'fixed' as const, target: 'caster' as const },
                    targets: { kind: 'fixed' as const, target: 'caster' as const },
                  },
                },
              ]),
            ],
          },
        },
      },
    );

    expect(assembly.tryStartSkill('operator', 'skill', 'cast-1')).toBe(true);
    expect(assembly.resources.sp).toBe(120);
    expect(buffs.buffs[0]?.skillCastInfo).toMatchObject({
      originSkillId: 'skill',
      originCastId: 'cast-1',
    });
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({ event: 'SpChanged', sourceId: 'operator' }),
    );
  });

  it('dispatches a successful Buff application to an active skill listener', () => {
    const nativeEvents = createNativeEventFixture();
    const buffs = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
    const buffRuntime = new BuffDefinitionOperationTarget(
      buffs,
      {
        get: () => undefined,
        compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
      },
      undefined,
      undefined,
      nativeEvents.emitAddedBuff,
    );
    const program = skill({
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          endFrame: 2,
          sequence: compileGraphEntry(
            'buff-application-listener',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'listenForCombatEvents',
                  parameters: {
                    responses: [
                      {
                        key: 'on-added-buff',
                        event: { kind: 'buffApplied' },
                        condition: { kind: 'conditionNode', nodeId: 'input_1' },
                        sequence: { $sequence: 'respond-added-buff' },
                      },
                    ],
                  },
                },
                next: 'step-1',
              },
              'step-1': {
                action: {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'watched-buff' }],
                    targets: { kind: 'fixed', target: 'caster' },
                  },
                },
                next: null,
              },
              'respond-added-buff': {
                action: {
                  kind: 'changeResource',
                  parameters: {
                    resource: 'sp',
                    amount: 7,
                    source: { kind: 'fixed' as const, target: 'caster' as const },
                    targets: { kind: 'fixed' as const, target: 'caster' as const },
                  },
                },
                next: null,
              },
            },
            {
              input_1: {
                type: 'boolean',
                expression: { kind: 'eventBuffIdMatch', buffIds: ['watched-buff'] },
              },
            },
          ),
        },
      ],
    });
    const assembly = createAssembly(
      { programs: [program], registerCombatAbilityEvent: nativeEvents.register },
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      () => buffRuntime,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      {
        'watched-buff': { stackingType: 'unique' },
      },
    );

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(assembly.resources.sp).toBe(107);
  });

  it('keeps passive combat event listeners active after their enable sequence completes', () => {
    const program = skill({
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('passive-listener-sp-gain', [
            {
              kind: 'changeResource',
              parameters: {
                resource: 'sp',
                amount: 10,
                source: { kind: 'fixed' as const, target: 'caster' as const },
                targets: { kind: 'fixed' as const, target: 'caster' as const },
                spGainKind: 'gain',
                spGainSource: 'skill',
              },
            },
          ]),
        },
      ],
    });
    const passivePrograms: readonly CompiledOperatorPassiveProgram[] = [
      {
        key: 'skill-sp-listener',
        initialBlackboard: {},
        enableSequence: compileGraphEntry('passive-skill-sp-listener', 'listen', {
          listen: {
            action: {
              kind: 'listenForCombatEvents',
              parameters: {
                responses: [
                  {
                    key: 'on-skill-sp',
                    event: { kind: 'spGained', source: 'skill', gainKind: 'gain' },
                    phase: 'dataAction',
                    priority: 0,
                    sequence: { $sequence: 'respond-skill-sp' },
                  },
                ],
              },
            },
            next: null,
          },
          'respond-skill-sp': {
            action: {
              kind: 'changeResource',
              parameters: {
                resource: 'ultimateEnergy',
                amount: 9,
                source: { kind: 'fixed' as const, target: 'caster' as const },
                targets: { kind: 'fixed' as const, target: 'caster' as const },
              },
            },
            next: null,
          },
        }),
      },
    ];
    const assembly = createAssembly(
      [program],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      passivePrograms,
    );

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(assembly.resources.getUltimateEnergy('operator')).toBe(9);
  });

  it('executes party Buff lifecycle steps relative to each actual operator owner', () => {
    const sourceBuffs = new CombatBuffContainer<string>('source', new CombatAttributeSet<string>());
    const allyBuffs = new CombatBuffContainer<string>('ally', new CombatAttributeSet<string>());
    const createBuffRuntime = (container: CombatBuffContainer<string>) =>
      new BuffDefinitionOperationTarget(container, {
        get: () => undefined,
        compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
      });
    const sourceBuffRuntime = createBuffRuntime(sourceBuffs);
    const allyBuffRuntime = createBuffRuntime(allyBuffs);
    const program = skill({
      operatorId: 'source',
      castId: 'party-cast',
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('party-owner-buff-apply', [
            {
              kind: 'applyBuff',
              parameters: {
                buffs: [{ buffId: 'party-owner-buff' }],
                targets: { kind: 'characterTeam', excludeOwner: false },
                inheritSourceSkillCastInfo: true,
              },
            },
          ]),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'source',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
          {
            operatorId: 'ally',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'source',
          skills: [program],
          buffRuntime: sourceBuffRuntime,
          buffDefinitions: {
            'party-owner-buff': {
              stackingType: 'unique',
              lifecycleSequences: {
                start: [
                  chainEntry('party-owner-buff-start', [
                    {
                      kind: 'changeResource',
                      parameters: {
                        resource: 'ultimateEnergy',
                        amount: 10,
                        source: { kind: 'fixed' as const, target: 'caster' as const },
                        targets: { kind: 'fixed' as const, target: 'caster' as const },
                      },
                    },
                  ]),
                ],
              },
            },
          },
        },
        { operatorId: 'ally', skills: [], buffRuntime: allyBuffRuntime },
      ],
      createOperationExecutor: () => rejectingExecutor,
    });

    expect(assembly.tryStartSkill('source', 'skill', 'party-cast')).toBe(true);
    expect(sourceBuffs.buffs).toHaveLength(1);
    expect(allyBuffs.buffs).toHaveLength(1);
    expect(assembly.resources.snapshot().squad).toEqual([
      expect.objectContaining({ operatorId: 'source', ultimateEnergy: 10 }),
      expect.objectContaining({ operatorId: 'ally', ultimateEnergy: 10 }),
    ]);
    expect(
      assembly.receipt.entries.filter(entry => entry.event === 'UltimateEnergyChanged'),
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sourceId: 'source', targetId: 'source' }),
        expect.objectContaining({ sourceId: 'ally', targetId: 'ally' }),
      ]),
    );
  });

  it.each(['equipment', 'missing-root', 'upgrade'] as const)(
    'initialization child Buff requires its equipment Ability root (%s)',
    owner => {
      const buffs = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
      const buffRuntime = new BuffDefinitionOperationTarget(buffs, {
        get: () => undefined,
        compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
      });
      const configureLifecycle = vi.spyOn(buffRuntime, 'configureLifecycleOperations');
      const sequence = chainEntry('equipment-child-apply', [
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'equipment-child' }],
            targets: { kind: 'fixed', target: 'caster' },
            source: { kind: 'source' },
            asChildBuff: true,
          },
        },
      ]);
      const create = () =>
        new CombatRuntimeAssembly({
          comboSkillPendingInterval: 5,
          ...nativeEventRuntimeOptions(),
          enemy: testEnemy,
          resources: {
            sp: 0,
            maxSp: 300,
            returnedSp: 0,
            sharedSpGain: { baseGainEfficiency: 1 },
            spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
            ultimateEnergySystemUnlocked: false,
            normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
            squad: [],
          },
          enemyBuffRuntime: emptyEnemyBuffRuntime,
          operators: [
            {
              operatorId: 'operator',
              skills: [],
              buffRuntime,
              buffDefinitions: { 'equipment-child': { stackingType: 'unique' } },
              equipmentContributions: [
                {
                  source: { kind: 'weaponTrait', slug: 'fixture', traitKey: 'skill' },
                  selectedLevel: 1,
                  modifiers: [],
                  eventHandlers: [],
                  initializationSequence: sequence,
                },
              ],
              initializationPrograms: [
                {
                  key: 'fixture',
                  sequence,
                  ...(owner === 'upgrade'
                    ? {}
                    : {
                        equipmentContributionIndex: owner === 'equipment' ? 0 : 99,
                      }),
                },
              ],
            },
          ],
          createOperationExecutor: () => rejectingExecutor,
          // Initialization-only Ability must not require an event terminal executor.
        });
      if (owner !== 'equipment') {
        expect(create).toThrow(
          owner === 'upgrade'
            ? 'requires a Buff, Ability, or Skill owner context'
            : "equipment Ability '99' is not active",
        );
        return;
      }
      const assembly = create();
      expect(buffs.buffs).toHaveLength(1);
      const child = buffs.buffs[0]!;
      const equipmentState = assembly.stateGraph.operators.get('operator')!.equipment!;
      expect(equipmentState.contributions.get(0)!.host.enabled).toBe(true);
      expect(equipmentState.contributions.get(0)!.host.childBuffs).toEqual([child.reference]);
      const initializationState = assembly.stateGraph.operators
        .get('operator')!
        .initializations.get('fixture')!;
      expect(initializationState.initializationExecuted).toBe(true);
      expect(initializationState.blackboard).toBe(equipmentState.contributions.get(0)!.blackboard);
      expect(initializationState.operations).toBeDefined();
      expect(child.sourceId).toBe('operator');
      expect(child.isFinished).toBe(false);
      // 无施法来源的装备被动也必须为每个 Buff 分配独立的有状态执行链。
      const resolveOperations = configureLifecycle.mock.calls[0]![0];
      const source = {
        ownerId: child.owner.ownerId,
        sourceId: child.sourceId,
        definitionOwnerId: child.definitionOwnerId,
        sourceActionId: child.sourceActionId,
        skillCastInfo: child.skillCastInfo,
      };
      expect(child.skillCastInfo).toBeNull();
      expect(resolveOperations(source)).not.toBe(resolveOperations(source));
      expect(assembly.receipt.entries).toContainEqual(
        expect.objectContaining({
          event: 'OperatorUpgradeInitialized',
          frame: 0,
        }),
      );
    },
  );

  it('enables compiled passive programs once after Buff runtimes are configured', () => {
    const buffs = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
    const buffRuntime = new BuffDefinitionOperationTarget(buffs, {
      get: () => undefined,
      compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'operator',
          skills: [],
          buffRuntime,
          initializationPrograms: [
            {
              key: 'potential:potential1',
              sequence: chainEntry('potential-marker-apply', [
                {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [
                      {
                        buffId: 'potential-marker',
                        blackboardAssignments: {
                          ratio: { kind: 'constant', value: 0.5 },
                        },
                      },
                    ],
                    targets: { kind: 'fixed', target: 'caster' },
                  },
                },
              ]),
            },
          ],
          buffDefinitions: {
            'potential-marker': {
              stackingType: 'unique',
              blackboard: { ratio: 0.5 },
            },
            'talent-aura': {
              stackingType: 'unique',
              lifecycleSequences: {
                start: [
                  chainEntry('talent-aura-start', [
                    {
                      kind: 'changeResource',
                      parameters: {
                        resource: 'sp',
                        amount: 20,
                        source: { kind: 'fixed' as const, target: 'caster' as const },
                        targets: { kind: 'fixed' as const, target: 'caster' as const },
                      },
                    },
                  ]),
                ],
              },
            },
          },
          passivePrograms: [
            {
              key: 'talent-aura',
              initialBlackboard: { attackIncrease: 0.2 },
              enableSequence: chainEntry(
                'talent-aura-enable',
                [
                  {
                    kind: 'applyBuff',
                    parameters: {
                      buffs: [
                        {
                          buffId: 'talent-aura',
                          blackboardAssignments: {
                            attackIncrease: { kind: 'valueNode', nodeId: 'input_1' },
                          },
                        },
                      ],
                      targets: { kind: 'fixed', target: 'caster' },
                      asChildBuff: true,
                    },
                  },
                ],
                {
                  input_1: {
                    type: 'number',
                    expression: { kind: 'blackboard', key: 'attackIncrease' },
                  },
                },
              ),
            },
          ],
        },
      ],
      createOperationExecutor: () => rejectingExecutor,
    });

    expect(buffs.buffs).toHaveLength(2);
    expect(buffs.buffs[0]?.sourceActionId).toBe('upgrade-initialization:potential:potential1');
    expect(buffs.buffs[0]?.blackboard.getNumber('ratio')).toBeCloseTo(0.5);
    expect(buffs.buffs[1]?.sourceActionId).toBe('passive:talent-aura');
    expect(buffs.buffs[1]?.blackboard.getNumber('attackIncrease')).toBeCloseTo(0.2);
    const passiveState = assembly.stateGraph.operators
      .get('operator')!
      .passives.get('talent-aura')!;
    expect(passiveState.host.enabled).toBe(true);
    expect(passiveState.blackboard.values.get('attackIncrease')).toBeCloseTo(0.2);
    expect(passiveState.host.childBuffs).toEqual([buffs.buffs[1]!.reference]);
    expect(passiveState.operations).toBeDefined();
    expect(passiveState.enableSequence).not.toBeNull();
    expect(assembly.resources.sp).toBe(20);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({ event: 'SpChanged', sourceId: 'operator' }),
    );
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        frame: 0,
        event: 'OperatorUpgradeInitialized',
        sourceId: 'operator',
        data: { key: 'potential:potential1' },
      }),
    );
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        frame: 0,
        event: 'PassiveSkillEnabled',
        sourceId: 'operator',
        data: { passiveKey: 'talent-aura' },
      }),
    );
    assembly.disposePassiveAbilityEvents();
    expect(buffs.buffs[1]?.isFinished).toBe(true);
    expect(buffs.buffs[0]?.isFinished).toBe(false);
    assembly.disposePassiveAbilityEvents();
  });

  it('executes operator upgrade events through the shared Buff runtime', () => {
    const native = createNativeEventFixture();
    const attributes = new CombatAttributeSet<string>();
    attributes.define('Atk', 500, { minimum: 0, maximum: 10000 });
    const buffs = new CombatBuffContainer<string>('operator', attributes);
    const buffRuntime = new BuffDefinitionOperationTarget(buffs, {
      get: () => undefined,
      compile: entry =>
        new CompiledCombatBuffDefinitions('test', [entry], {
          emitElementalInflictionStarted: () => undefined,
        }).get(entry.id)!,
    });
    new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      registerCombatAbilityEvent: native.register,
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'operator',
          skills: [],
          buffRuntime,
          upgradeEventPrograms: [
            {
              key: 'potential:attackAfterSpGain:0',
              event: { kind: 'spGained' },
              initialBlackboard: {},
              sequence: chainEntry('upgrade-attack-after-sp-gain', [
                {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'attack-up' }],
                    targets: { kind: 'fixed', target: 'caster' },
                  },
                },
              ]),
            },
          ],
          buffDefinitions: {
            'attack-up': {
              stackingType: 'enhanceAndRefresh',
              maxStackCount: 2,
              durationSeconds: 5,
              attributeModifiers: [{ attribute: 'Atk', slot: 'baseMultiplier', value: 0.2 }],
            },
          },
        },
      ],
      createOperationExecutor: () => rejectingExecutor,
    });

    const event = {
      event: 'skillSpGained' as const,
      payload: {
        sourceId: 'operator',
        source: 'skill' as const,
        gainKind: 'gain' as const,
        requestedAmount: 1,
        amount: 1,
      },
    };
    native.dispatcher.dispatch(event, []);
    expect(attributes.get('Atk')).toBe(600);
    native.dispatcher.dispatch(event, []);
    expect(attributes.get('Atk')).toBe(700);
    expect(buffs.getCountByIds(['attack-up'])).toBe(2);
  });

  it('executes operator upgrade events only for actual skill-source SP gains', () => {
    const native = createNativeEventFixture();
    const attributes = new CombatAttributeSet<string>();
    attributes.define('Atk', 500, { minimum: 0, maximum: 10000 });
    const buffs = new CombatBuffContainer<string>('operator', attributes);
    const buffRuntime = new BuffDefinitionOperationTarget(
      buffs,
      {
        get: () => undefined,
        compile: entry =>
          new CompiledCombatBuffDefinitions('test', [entry], {
            emitElementalInflictionStarted: () => undefined,
          }).get(entry.id)!,
      },
      undefined,
      (event, priority, handle) =>
        native.dispatcher.registerAction(event, priority, published => handle(published)),
    );
    const gainSkill = skill({
      skillId: 'sp-skill',
      costs: [],
      costFrame: undefined,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('sp-skill-gain', [
            {
              kind: 'changeResource',
              parameters: {
                resource: 'sp',
                amount: 20,
                source: { kind: 'fixed' as const, target: 'caster' as const },
                targets: { kind: 'fixed' as const, target: 'caster' as const },
                spGainKind: 'gain',
                spGainSource: 'skill',
              },
            },
          ]),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      registerCombatAbilityEvent: native.register,
      emitAbilityEvent: (_owner, event, payload) =>
        native.dispatcher.dispatch({ event, payload } as CombatAbilityEvent, []),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'operator',
          skills: [gainSkill],
          buffRuntime,
          initializationPrograms: [
            {
              key: 'skill-sp-buff-listener',
              sequence: chainEntry('skill-sp-listener-apply', [
                {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'skill-sp-listener' }],
                    targets: { kind: 'fixed', target: 'caster' },
                  },
                },
              ]),
            },
          ],
          buffDefinitions: {
            'skill-sp-listener': {
              stackingType: 'unique',
              abilityEventResponses: [
                {
                  event: 'skillSpGained',
                  priority: 0,
                  sequence: chainEntry('skill-sp-listener-response', [
                    {
                      kind: 'applyBuff',
                      parameters: {
                        buffs: [{ buffId: 'skill-sp-listener-attack' }],
                        targets: { kind: 'fixed', target: 'caster' },
                      },
                    },
                  ]),
                },
              ],
            },
            'skill-sp-listener-attack': {
              stackingType: 'unique',
              attributeModifiers: [
                {
                  attribute: 'Atk',
                  slot: 'baseMultiplier',
                  value: 0.1,
                },
              ],
            },
            'skill-sp-attack': {
              stackingType: 'enhanceAndRefresh',
              maxStackCount: 5,
              durationSeconds: 10,
              attributeModifiers: [{ attribute: 'Atk', slot: 'baseMultiplier', value: 0.1 }],
            },
          },
          upgradeEventPrograms: [
            {
              key: 'potential:skill-sp-attack:0',
              event: { kind: 'spGained', source: 'skill', gainKind: 'gain' },
              initialBlackboard: {},
              sequence: chainEntry('upgrade-skill-sp-attack', [
                {
                  kind: 'applyBuff',
                  parameters: {
                    buffs: [{ buffId: 'skill-sp-attack' }],
                    targets: { kind: 'fixed', target: 'caster' },
                  },
                },
              ]),
            },
          ],
        },
      ],
      createOperationExecutor: () => rejectingExecutor,
    });

    const operatorState = assembly.stateGraph.operators.get('operator')!;
    expect(operatorState.upgradeEvents?.programs).toEqual([
      expect.objectContaining({ key: 'potential:skill-sp-attack:0' }),
    ]);
    expect(operatorState.upgradeEvents?.programs[0]!.subscriptions.length).toBeGreaterThan(0);
    expect(operatorState.initializations.has('skill-sp-buff-listener')).toBe(true);
    expect(assembly.tryStartSkill('operator', 'sp-skill')).toBe(true);
    assembly.advanceFrame();
    expect(assembly.resources.sp).toBe(20);
    expect(attributes.get('Atk')).toBe(600);
    expect(buffs.getCountByIds(['skill-sp-attack'])).toBe(1);
    expect(buffs.getCountByIds(['skill-sp-listener-attack'])).toBe(1);
  });

  it('opens and consumes the matching combo window without blocking other skills', () => {
    const opener = skill({
      skillId: 'combo-stage-1',
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('combo-window-opener', [
            {
              kind: 'openComboWindow',
              parameters: { nextSkillKey: 'combo-stage-2' },
            },
          ]),
        },
      ],
    });
    const stage2 = skill({ skillId: 'combo-stage-2', skillType: 'comboSkill' });
    const unrelated = skill({ skillId: 'unrelated' });
    const assembly = createAssembly([opener, stage2, unrelated]);

    expect(assembly.tryStartSkill('operator', 'combo-stage-1')).toBe(true);
    expect(assembly.comboWindows.first?.nextSkillKey).toBe('combo-stage-2');

    expect(assembly.tryStartSkill('operator', 'unrelated')).toBe(true);
    expect(assembly.comboWindows.first?.nextSkillKey).toBe('combo-stage-2');

    expect(assembly.tryStartSkill('operator', 'combo-stage-2')).toBe(true);
    expect(assembly.comboWindows.first).toBeUndefined();
    expect(
      assembly.receipt.entries.some(entry => entry.event === 'ComboWindowUnavailableAtStart'),
    ).toBe(false);
  });

  it('records a diagnostic fact but still starts a combo skill without a window', () => {
    const combo = skill({ skillId: 'comboSkill', skillType: 'comboSkill' });
    const assembly = createAssembly([combo]);

    expect(assembly.tryStartSkill('operator', 'comboSkill')).toBe(true);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'ComboWindowUnavailableAtStart',
        sourceId: 'operator',
        data: expect.objectContaining({ skillId: 'comboSkill', reason: 'windowMissing' }),
      }),
    );
  });

  it('does not consume a combo window when a combo-typed skill starts from the battle input', () => {
    const pursuit = skill({
      skillId: 'pursuit',
      skillType: 'comboSkill',
      skillGroupKey: 'battleSkill',
      costs: [],
    });
    const assembly = createAssembly(
      [pursuit],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      testEnemy,
      undefined,
      undefined,
      undefined,
      [{ skillSlotKey: 'battleSkill', baseSkillKey: 'pursuit', replacementSkillKeys: [] }],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      { battleSkill: { kind: 'skillSlot', skillSlotKey: 'battleSkill' } },
    );

    expect(assembly.tryStartPlayerInput('operator', 'pursuit', undefined, 'battleSkill')).toBe(
      true,
    );
    expect(
      assembly.receipt.entries.filter(entry => entry.event === 'ComboWindowUnavailableAtStart'),
    ).toEqual([]);
  });

  it('advances an environment-created operator Buff runtime as the ability-system owner', () => {
    const advanceFrame = vi.fn();
    const operatorBuffRuntime = {
      ...emptyEnemyBuffRuntime,
      ownerId: 'operator',
      advanceFrame,
    };
    const createOperatorBuffRuntime = vi.fn(() => operatorBuffRuntime);
    const assembly = createAssembly(
      [],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      createOperatorBuffRuntime,
    );

    assembly.advanceFrames(3);
    expect(createOperatorBuffRuntime).toHaveBeenCalledOnce();
    expect(createOperatorBuffRuntime).toHaveBeenCalledWith('operator', undefined);
    expect(advanceFrame).toHaveBeenCalledTimes(3);
  });

  it('advances the enemy Buff runtime once per combat frame', () => {
    const advanceFrame = vi.fn();
    const assembly = createAssembly([], undefined, undefined, {
      ...emptyEnemyBuffRuntime,
      advanceFrame,
    });

    assembly.advanceFrames(3);
    expect(advanceFrame).toHaveBeenCalledTimes(3);
  });

  it('rejects an enemy Buff runtime with a mismatched owner', () => {
    expect(() =>
      createAssembly([], undefined, undefined, {
        ...emptyEnemyBuffRuntime,
        ownerId: 'operator',
      }),
    ).toThrow('enemy Buff runtime owner must match its program');
  });

  it('evaluates health conditions against the current combat vitals', () => {
    const enemyVitals = new CombatVitals({
      health: 400,
      maxHealth: 1000,
      maxPoise: 0,
      poise: 0,
      poiseRecoveryTime: 0,
      poiseRecoveryTimeMultiplier: 1,
      poiseBrokenEndTime: 0,
      poiseImmune: false,
    });
    const program = skill({
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry(
            'health-compare-vitals',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'conditional',
                  parameters: {
                    condition: { kind: 'conditionNode', nodeId: 'input_1' },
                  },
                  whenTrue: { $sequence: 'grant-sp' },
                },
                next: null,
              },
              'grant-sp': {
                action: {
                  kind: 'changeResource',
                  parameters: {
                    resource: 'sp',
                    amount: 20,
                    source: { kind: 'fixed' as const, target: 'caster' as const },
                    targets: { kind: 'fixed' as const, target: 'caster' as const },
                  },
                },
                next: null,
              },
            },
            {
              input_1: {
                type: 'boolean',
                expression: {
                  kind: 'healthCompare',
                  target: { kind: 'fixed', target: 'enemy' },
                  valueType: 'ratio',
                  operator: 'less',
                  value: { kind: 'constant', value: 0.5 },
                },
              },
            },
          ),
        },
      ],
    });
    const assembly = createAssembly([program], undefined, target => {
      expect(target).toBe('enemy');
      return enemyVitals;
    });

    assembly.tryStartSkill('operator', 'skill');

    expect(assembly.resources.sp).toBe(120);
  });

  it('evaluates rank conditions from the compiled scenario enemy', () => {
    const program = skill({
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry(
            'enemy-rank-condition',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'conditional',
                  parameters: { condition: { kind: 'conditionNode', nodeId: 'input_1' } },
                  whenTrue: { $sequence: 'rank-grant' },
                },
                next: null,
              },
              'rank-grant': {
                action: {
                  kind: 'changeResource',
                  parameters: {
                    resource: 'sp',
                    amount: 20,
                    source: { kind: 'fixed' as const, target: 'caster' as const },
                    targets: { kind: 'fixed' as const, target: 'caster' as const },
                  },
                },
                next: null,
              },
            },
            {
              input_1: {
                type: 'boolean',
                expression: {
                  kind: 'enemyRankIn',
                  target: { kind: 'fixed', target: 'enemy' },
                  ranks: ['elite', 'boss'],
                },
              },
            },
          ),
        },
      ],
    });
    const assembly = createAssembly(
      [program],
      undefined,
      undefined,
      emptyEnemyBuffRuntime,
      undefined,
      { ...testEnemy, rank: 'elite' },
    );

    assembly.tryStartSkill('operator', 'skill');

    expect(assembly.resources.sp).toBe(120);
  });

  it.each([true, false])(
    'evaluates caster control conditions from the current simulation frame: %s',
    controlled => {
      const isOperatorControlled = vi.fn(() => controlled);
      const program = skill({
        timelineActions: [
          {
            startFrame: 1,
            sequence: compileGraphEntry(
              'caster-controlled-condition',
              'step-0',
              {
                'step-0': {
                  action: {
                    kind: 'conditional',
                    parameters: { condition: { kind: 'conditionNode', nodeId: 'input_1' } },
                    whenTrue: { $sequence: 'control-grant' },
                  },
                  next: null,
                },
                'control-grant': {
                  action: {
                    kind: 'changeResource',
                    parameters: {
                      resource: 'sp',
                      amount: 20,
                      source: { kind: 'fixed' as const, target: 'caster' as const },
                      targets: { kind: 'fixed' as const, target: 'caster' as const },
                    },
                  },
                  next: null,
                },
              },
              {
                input_1: {
                  type: 'boolean',
                  expression: { kind: 'checkMainCharacter', target: { kind: 'owner' } },
                },
              },
            ),
          },
        ],
      });
      const assembly = createAssembly([program], isOperatorControlled);

      assembly.tryStartSkill('operator', 'skill');
      assembly.advanceFrame();

      expect(isOperatorControlled).toHaveBeenCalledWith('operator', 1);
      expect(assembly.resources.sp).toBe(controlled ? 21 : 1);
    },
  );

  it('rejects caster control conditions when the scenario did not provide control state', () => {
    const program = skill({
      timelineActions: [
        {
          startFrame: 1,
          sequence: compileGraphEntry(
            'caster-controlled-requires-state',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'conditional',
                  parameters: { condition: { kind: 'conditionNode', nodeId: 'input_1' } },
                  whenTrue: { $sequence: null },
                },
                next: null,
              },
            },
            {
              input_1: {
                type: 'boolean',
                expression: { kind: 'checkMainCharacter', target: { kind: 'owner' } },
              },
            },
          ),
        },
      ],
    });
    const assembly = createAssembly([program]);

    assembly.tryStartSkill('operator', 'skill');

    expect(() => assembly.advanceFrame()).toThrow(
      "skill 'skill' requires the current controlled operator",
    );
  });

  it('runs resource recovery before the skill cost frame and records the result', () => {
    const assembly = createAssembly([skill()]);
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);

    assembly.advanceFrame();

    expect(assembly.resources.sp).toBe(1);
    expect(assembly.receipt.entries.map(entry => entry.event)).toEqual([
      'SkillStarted',
      'SpChanged',
      'SpChanged',
      'SkillCostApplied',
      'SkillEnded',
    ]);
  });

  it('wraps delegate executors with shared-resource behavior', () => {
    const refundProgram = skill({
      skillId: 'refund',
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 1,
          sequence: chainEntry('refund-shared-resource', [
            {
              kind: 'changeResource',
              parameters: {
                resource: 'sp',
                amount: 20,
                source: { kind: 'fixed' as const, target: 'caster' as const },
                targets: { kind: 'fixed' as const, target: 'caster' as const },
                spGainKind: 'refund',
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly([refundProgram]);
    expect(assembly.tryStartSkill('operator', 'refund')).toBe(true);

    assembly.advanceFrame();

    expect(assembly.resources.sp).toBe(121);
    expect(assembly.resources.returnedSp).toBe(20);
    expect(assembly.receipt.entries).toContainEqual(
      expect.objectContaining({ event: 'SpChanged', sourceId: 'operator' }),
    );
  });

  it('rejects mismatched operator ownership instead of silently reparenting skills', () => {
    expect(() => createAssembly([skill({ operatorId: 'other' })])).toThrow(
      "skill 'skill' belongs to 'other', expected 'operator'",
    );
  });

  it('wires enemy buff blackboard reads into the skill operation chain', () => {
    const path = 'buff/status/conduct';
    const enemyBuffs = new CombatBuffContainer(
      'enemy',
      new CombatAttributeSet(),
      new GameplayTagRegistry([path]),
    );
    enemyBuffs.add(
      {
        id: 'conduct',
        stackingType: 'unlimited',
        durationSeconds: 1 / 30,
        applyTags: [path],
        blackboard: { count: 4 },
      },
      'operator',
    );
    let observedValue: number | undefined;
    const program = skill({
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('read-buff-blackboard-count', [
            {
              kind: 'readBuffBlackboard',
              parameters: {
                target: 'enemy',
                query: {
                  kind: 'tag',
                  tagQueryType: 'hasAny',
                  buffTags: [path],
                },
                desiredKey: 'count',
                outputKey: 'conductCount',
              },
            },
            {
              kind: 'dealStagger',
              parameters: { value: 0 },
            },
          ]),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: asBuffRuntime(enemyBuffs),
      operators: [{ operatorId: 'operator', skills: [program] }],
      createOperationExecutor: () => ({
        execute: (_step, context) => {
          observedValue = context?.blackboard.getNumber('conductCount');
          return true;
        },
        evaluate: () => false,
      }),
    });

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(observedValue).toBe(4);
    assembly.advanceFrame();
    expect(enemyBuffs.getCountById('conduct')).toBe(0);
  });

  it('evaluates action blackboard comparisons inside the assembled executor chain', () => {
    let reachedBranch = false;
    const program = skill({
      costFrame: undefined,
      costs: [],
      initialBlackboard: { swordCount: 3 },
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry(
            'action-value-compare-branch',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'conditional',
                  parameters: {
                    condition: { kind: 'conditionNode', nodeId: 'input_2' },
                  },
                  whenTrue: { $sequence: 'mark-reached' },
                },
                next: null,
              },
              'mark-reached': {
                action: {
                  kind: 'dealStagger',
                  parameters: { value: 0 },
                },
                next: null,
              },
            },
            {
              input_1: { type: 'number', expression: { kind: 'blackboard', key: 'swordCount' } },
              input_2: {
                type: 'boolean',
                expression: {
                  kind: 'actionValueCompare',
                  left: { kind: 'valueNode', nodeId: 'input_1' },
                  operator: 'greaterOrEqual',
                  right: { kind: 'constant', value: 3 },
                },
              },
            },
          ),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [{ operatorId: 'operator', skills: [program] }],
      createOperationExecutor: () => ({
        execute: step => {
          reachedBranch = step.kind === 'dealStagger';
          return true;
        },
        evaluate: () => false,
      }),
    });

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(reachedBranch).toBe(true);
  });

  it('shares entity blackboard values between different skills of one operator', () => {
    let reachedBranch = false;
    const writer = skill({
      skillId: 'writer',
      costFrame: undefined,
      costs: [],
      timelineBlockFrames: 1,
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('entity-sword-writer', [
            {
              kind: 'modifyActionValue',
              parameters: {
                key: 'EntityBB_SwordNum',
                operation: 'add',
                value: { kind: 'constant', value: 1 },
              },
            },
          ]),
        },
      ],
    });
    const reader = skill({
      skillId: 'reader',
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry(
            'entity-sword-reader',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'conditional',
                  parameters: {
                    condition: { kind: 'conditionNode', nodeId: 'input_2' },
                  },
                  whenTrue: { $sequence: 'reader-reached' },
                },
                next: null,
              },
              'reader-reached': {
                action: {
                  kind: 'dealStagger',
                  parameters: { value: 0 },
                },
                next: null,
              },
            },
            {
              input_1: {
                type: 'number',
                expression: { kind: 'blackboard', key: 'EntityBB_SwordNum' },
              },
              input_2: {
                type: 'boolean',
                expression: {
                  kind: 'actionValueCompare',
                  left: { kind: 'valueNode', nodeId: 'input_1' },
                  operator: 'greaterOrEqual',
                  right: { kind: 'constant', value: 1 },
                },
              },
            },
          ),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [{ operatorId: 'operator', skills: [writer, reader] }],
      createOperationExecutor: () => ({
        execute: step => {
          reachedBranch ||= step.kind === 'dealStagger';
          return true;
        },
        evaluate: () => false,
      }),
    });

    expect(assembly.tryStartSkill('operator', 'writer')).toBe(true);
    assembly.advanceFrame();
    expect(assembly.tryStartSkill('operator', 'reader')).toBe(true);
    expect(reachedBranch).toBe(true);
  });

  it('uses the same entity blackboard for an operator buff runtime and its skills', () => {
    const casterBuffs = new CombatBuffContainer('operator', new CombatAttributeSet());
    casterBuffs.entityBlackboard.assignDynamic('EntityBB_SwordNum', 4);
    let reachedBranch = false;
    const reader = skill({
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry(
            'buff-runtime-entity-blackboard',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'conditional',
                  parameters: {
                    condition: { kind: 'conditionNode', nodeId: 'input_2' },
                  },
                  whenTrue: { $sequence: 'buff-board-reached' },
                },
                next: null,
              },
              'buff-board-reached': {
                action: {
                  kind: 'dealStagger',
                  parameters: { value: 0 },
                },
                next: null,
              },
            },
            {
              input_1: {
                type: 'number',
                expression: { kind: 'blackboard', key: 'EntityBB_SwordNum' },
              },
              input_2: {
                type: 'boolean',
                expression: {
                  kind: 'actionValueCompare',
                  left: { kind: 'valueNode', nodeId: 'input_1' },
                  operator: 'equal',
                  right: { kind: 'constant', value: 4 },
                },
              },
            },
          ),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        { operatorId: 'operator', skills: [reader], buffRuntime: asBuffRuntime(casterBuffs) },
      ],
      createOperationExecutor: () => ({
        execute: step => {
          reachedBranch ||= step.kind === 'dealStagger';
          return true;
        },
        evaluate: () => false,
      }),
    });

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(reachedBranch).toBe(true);
  });

  it('routes party Buff applications to every configured operator runtime', () => {
    const appliedTo: string[] = [];
    const createBuffRuntime = (ownerId: string) => ({
      ownerId,
      advanceFrame: () => undefined,
      apply: () => {
        appliedTo.push(ownerId);
        return true;
      },
      getCountByIds: () => 0,
      finishByIds: () => 0,
      holdByIds: () => ({ release: () => undefined }),
      getCountByTags: () => 0,
      matchesEntityTags: () => false,
      findFirstByIds: () => undefined,
      findFirstByTags: () => undefined,
      finishByTags: () => 0,
    });
    const program = skill({
      operatorId: 'operator-a',
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('party-buff-apply', [
            {
              kind: 'applyBuff',
              parameters: {
                buffs: [{ buffId: 'party-buff' }],
                targets: { kind: 'characterTeam', excludeOwner: false },
              },
            },
          ]),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator-a',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
          {
            operatorId: 'operator-b',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'operator-a',
          skills: [program],
          buffRuntime: createBuffRuntime('operator-a'),
        },
        {
          operatorId: 'operator-b',
          skills: [],
          buffRuntime: createBuffRuntime('operator-b'),
        },
      ],
      createOperationExecutor: () => rejectingExecutor,
    });

    expect(assembly.tryStartSkill('operator-a', 'skill')).toBe(true);
    expect(appliedTo).toEqual(['operator-b', 'operator-a']);
  });

  it.each([
    {
      target: 'casterAndControlledOperator' as const,
      operatorIds: ['operator-a', 'operator-b', 'operator-c'],
      expected: ['operator-a', 'operator-c'],
    },
    {
      target: 'casterAndLowestHealthRatioOperatorExceptCaster' as const,
      operatorIds: ['operator-a', 'operator-b', 'operator-c'],
      expected: ['operator-a', 'operator-b'],
    },
    {
      target: 'casterAndLowestHealthRatioOperatorExceptCaster' as const,
      operatorIds: ['operator-a'],
      expected: ['operator-a'],
    },
  ])(
    'routes the proven teammate collection $target with $operatorIds',
    ({ target, operatorIds, expected }) => {
      const appliedTo: string[] = [];
      const createBuffRuntime = (ownerId: string) => ({
        ownerId,
        advanceFrame: () => undefined,
        apply: () => {
          appliedTo.push(ownerId);
          return true;
        },
        getCountByIds: () => 0,
        finishByIds: () => 0,
        holdByIds: () => ({ release: () => undefined }),
        getCountByTags: () => 0,
        matchesEntityTags: () => false,
        findFirstByIds: () => undefined,
        findFirstByTags: () => undefined,
        finishByTags: () => 0,
      });
      const createVitals = (health: number) =>
        new CombatVitals({
          health,
          maxHealth: 100,
          maxPoise: 0,
          poise: 0,
          poiseRecoveryTime: 0,
          poiseRecoveryTimeMultiplier: 1,
          poiseBrokenEndTime: 0,
          poiseImmune: false,
        });
      const vitals = new Map([
        ['operator-a', createVitals(100)],
        ['operator-b', createVitals(20)],
        ['operator-c', createVitals(80)],
      ]);
      const program = skill({
        operatorId: 'operator-a',
        costFrame: undefined,
        costs: [],
        timelineActions: [
          {
            startFrame: 0,
            sequence: chainEntry(`teammate-shield-apply-${target}`, [
              {
                kind: 'findCharacterTeamTargets',
                parameters: {
                  saveToContextKey: 'selected',
                  selection:
                    target === 'casterAndControlledOperator'
                      ? { kind: 'controlledOperator' }
                      : { kind: 'lowestHealthRatioOperator', excludeCaster: true },
                },
              },
              {
                kind: 'mergeContextTargets',
                parameters: {
                  saveToContextKey: 'recipients',
                  sources: [
                    { kind: 'fixed', target: 'caster' },
                    { kind: 'context', key: 'selected' },
                  ],
                },
              },
              {
                kind: 'applyBuff',
                parameters: {
                  buffs: [{ buffId: 'shield' }],
                  targets: { kind: 'context', key: 'recipients' },
                },
              },
            ]),
          },
        ],
      });
      const assembly = new CombatRuntimeAssembly({
        comboSkillPendingInterval: 5,
        ...nativeEventRuntimeOptions(),
        enemy: testEnemy,
        resources: {
          sp: 0,
          maxSp: 300,
          returnedSp: 0,
          sharedSpGain: { baseGainEfficiency: 1 },
          spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
          ultimateEnergySystemUnlocked: true,
          normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
          squad: operatorIds.map(operatorId => ({
            operatorId,
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          })),
        },
        enemyBuffRuntime: emptyEnemyBuffRuntime,
        operators: operatorIds.map(operatorId => ({
          operatorId,
          skills: operatorId === 'operator-a' ? [program] : [],
          buffRuntime: createBuffRuntime(operatorId),
        })),
        isOperatorControlled:
          target === 'casterAndControlledOperator'
            ? operatorId => operatorId === 'operator-c'
            : undefined,
        resolveOperatorVitals:
          operatorIds.length > 1 ? operatorId => vitals.get(operatorId)! : undefined,
        createOperationExecutor: () => rejectingExecutor,
      });

      expect(assembly.tryStartSkill('operator-a', 'skill')).toBe(true);
      expect(appliedTo).toEqual(expected);
    },
  );

  it('routes caster Buff identity operations to that operator Buff runtime', () => {
    const casterBuffs = new CombatBuffContainer('operator', new CombatAttributeSet());
    const previous = casterBuffs.add({ id: 'sword-trigger', stackingType: 'unique' }, 'operator');
    const program = skill({
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: compileGraphEntry(
            'caster-buff-identity-operations',
            'step-0',
            {
              'step-0': {
                action: {
                  kind: 'conditional',
                  parameters: {
                    condition: { kind: 'conditionNode', nodeId: 'input_1' },
                  },
                  whenTrue: { $sequence: 'finish-sword-trigger' },
                },
                next: null,
              },
              'finish-sword-trigger': {
                action: {
                  kind: 'finishBuffsById',
                  parameters: {
                    targets: { kind: 'fixed', target: 'caster' },
                    finishSource: { kind: 'source' },
                    buffIds: ['sword-trigger'],
                    reason: 'other',
                  },
                },
                next: null,
              },
            },
            {
              input_1: {
                type: 'boolean',
                expression: {
                  kind: 'buffIdStackCompare',
                  target: { kind: 'fixed', target: 'caster' },
                  compareZeroWhenTargetMissing: false,
                  buffIds: ['sword-trigger'],
                  operator: 'greaterOrEqual',
                  value: 1,
                },
              },
            },
          ),
        },
      ],
    });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 0,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 0, pauseDuration: 0, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        { operatorId: 'operator', skills: [program], buffRuntime: asBuffRuntime(casterBuffs) },
      ],
      createOperationExecutor: () => rejectingExecutor,
    });

    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(previous?.finishReason).toBe('other');
  });

  it('processes frame input after recovery and before the skill cost tick', () => {
    const program = skill({ costFrame: 0 });
    const assembly = new CombatRuntimeAssembly({
      comboSkillPendingInterval: 5,
      ...nativeEventRuntimeOptions(),
      enemy: testEnemy,
      resources: {
        sp: 99,
        maxSp: 300,
        returnedSp: 0,
        sharedSpGain: { baseGainEfficiency: 1 },
        spRecovery: { valuePerSecond: 30, pauseDuration: 1, pauseRemaining: 0 },
        ultimateEnergySystemUnlocked: true,
        normalSkillUltimateEnergy: { selfGainPerSp: 0, otherGainPerSp: 0 },
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 0,
            maxUltimateEnergy: 100,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      },
      enemyBuffRuntime: emptyEnemyBuffRuntime,
      operators: [
        {
          operatorId: 'operator',
          skills: [program],
          skillSlotGroups: [
            {
              skillSlotKey: 'battleSkill',
              baseSkillKey: 'skill',
              replacementSkillKeys: [],
            },
          ],
          playerActionRoutes: {
            battleSkill: { kind: 'skillSlot', skillSlotKey: 'battleSkill' },
          },
        },
      ],
      inputs: [{ frame: 1, operatorId: 'operator', skillId: 'skill', action: 'battleSkill' }],
      createOperationExecutor: () => rejectingExecutor,
    });

    assembly.advanceFrame();

    expect(assembly.resources.sp).toBe(0);
    expect(assembly.receipt.entries.map(entry => entry.event)).toEqual([
      'SpChanged',
      'SkillStarted',
      'SpChanged',
      'SkillCostApplied',
      'SkillInputProcessed',
      'SkillEnded',
    ]);
  });
});

it('冻结标签立即中断当前技能，移除标签不恢复技能', () => {
  const container = new CombatBuffContainer<string>('operator', new CombatAttributeSet<string>());
  const runtime = new BuffDefinitionOperationTarget(container, { get: () => undefined });
  const assembly = createAssembly({
    programs: [skill({ timelineBlockFrames: 30, costs: [] })],
    registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
    createOperatorBuffRuntime: () => runtime,
    skillAvailabilityTags: new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE),
  });
  expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
  container.addEntityTags(['Status/Immobilized/Frozen']);
  expect(assembly.receipt.entries.filter(entry => entry.event === 'SkillInterrupted')).toHaveLength(
    1,
  );
  container.removeEntityTags(['Status/Immobilized/Frozen']);
  assembly.advanceFrame();
  expect(assembly.receipt.entries.filter(entry => entry.event === 'SkillInterrupted')).toHaveLength(
    1,
  );
});

it('顶层初始化覆盖只改本次实例，不修改定义或引入未声明变量', () => {
  const program = skill({ initialBlackboard: { delay: 3 } });
  const assembly = createAssembly([program]);
  expect(
    assembly.tryStartPlayerInput('operator', 'skill', undefined, 'battleSkill', {
      initialBlackboard: { delay: 5, unknown: 9 },
    }),
  ).toBe(true);
  const state = assembly.stateGraph.operators.get('operator')!.skills.get('skill\u0000')!;
  expect(state.blackboard.values.get('delay')).toBe(5);
  expect(state.blackboard.values.has('unknown')).toBe(false);
  expect(program.initialBlackboard).toEqual({ delay: 3 });
});

it('正式装配按瞄准列表施加标记，技能动作结束只清理自身标记', () => {
  const container = new CombatBuffContainer('enemy', new CombatAttributeSet<string>());
  const enemyRuntime = new BuffDefinitionOperationTarget(
    container,
    {
      get: () => undefined,
      compile: entry =>
        new CompiledCombatBuffDefinitions('archery', [entry], {
          emitElementalInflictionStarted: () => undefined,
        }).get(entry.id)!,
    },
    { kind: 'enemy', enemyId: 'enemy' },
  );
  const candidates = ['enemy', 'enemy:b', 'enemy:c'].map(id => {
    const buffs =
      id === 'enemy' ? container : new CombatBuffContainer(id, new CombatAttributeSet<string>());
    const buffRuntime =
      id === 'enemy'
        ? enemyRuntime
        : new BuffDefinitionOperationTarget(buffs, enemyRuntime.definitions, {
            kind: 'enemy',
            enemyId: 'enemy:' + id.slice(6),
          });
    return {
      id,
      buffs,
      buffRuntime,
      lifecycle: new EnemyLifecycle(
        { spawnFrame: 0, presenceChanges: [], deathFrame: null },
        false,
        { phase: 'present', deathFrame: null, lastFrame: 0 },
      ),
      vitals: new CombatVitals({
        health: 1000,
        maxHealth: 1000,
        poise: 0,
        maxPoise: 100,
        poiseRecoveryTime: 0,
        poiseRecoveryTimeMultiplier: 1,
        poiseBrokenEndTime: 0,
        poiseImmune: false,
      }),
    };
  });
  candidates[2]!.buffs.add(
    { id: 'preferred', stackingType: 'unique', applyTags: ['Preferred'] },
    'operator',
  );
  const program = skill({
    costs: [],
    costFrame: undefined,
    timelineBlockFrames: 6,
    naturalDurationFrames: 6,
    timelineActions: [
      {
        startFrame: 0,
        endFrame: 6,
        sequence: chainEntry('register-archery', [
          {
            kind: 'startTyphoeaArchery',
            parameters: {
              targetCount: { kind: 'constant', value: 2 },
              markBuffId: 'mark',
              priorityTags: ['Preferred'],
              priorityTagQueryType: 'hasAny',
            },
          },
        ]),
      },
    ],
  });
  const assembly = createAssembly(
    {
      programs: [program],
      registerCombatAbilityEvent: nativeEventRuntimeOptions().registerCombatAbilityEvent,
      enemyInstances: new Map(candidates.map(candidate => [candidate.id, candidate])),
    },
    undefined,
    undefined,
    enemyRuntime,
    undefined,
    testEnemy,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    { mark: { stackingType: 'unique', applyTags: ['Locked'] } },
  );
  expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
  assembly.advanceFrame();
  expect(container.getCountById('mark')).toBe(1);
  expect(assembly.sharedState.typhoeaArcherySelection.selected).toEqual([
    { kind: 'enemy', enemyId: 'enemy:c' },
    { kind: 'enemy', enemyId: 'enemy' },
  ]);
  expect(candidates.map(candidate => candidate.buffs.getCountById('mark'))).toEqual([1, 0, 1]);
  candidates[0]!.lifecycle.runtimeState.phase = 'absent';
  assembly.advanceFrame();
  expect(candidates.map(candidate => candidate.buffs.getCountById('mark'))).toEqual([0, 1, 1]);
  expect(assembly.sharedState.typhoeaArcherySelection.marks.size).toBe(2);
  assembly.advanceFrames(10);
  expect(candidates.map(candidate => candidate.buffs.getCountById('mark'))).toEqual([0, 0, 0]);
  expect(candidates[2]!.buffs.getCountById('preferred')).toBe(1);
  expect(assembly.sharedState.typhoeaArcherySelection.marks.size).toBe(0);
});

it.each([
  ['Enemy', false, false, 7],
  ['Character', false, false, 0],
  ['Character', false, true, 7],
  ['Enemy', true, false, 0],
  ['Enemy', true, true, 7],
] as const)(
  'Pull 正式装配按处理结果截断后继：%s/空目的地=%s/继续=%s',
  (targetType, missingDestination, alwaysNext, expected) => {
    const program = skill({
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('pull-result', [
            {
              kind: 'pull',
              parameters: {
                targets: { kind: 'fixed', target: 'enemy' },
                destination: missingDestination
                  ? { kind: 'context', key: 'missing' }
                  : { kind: 'fixed', target: 'caster' },
                targetType,
                alwaysNext,
              },
            },
            {
              kind: 'changeResource',
              parameters: {
                resource: 'ultimateEnergy',
                source: { kind: 'fixed', target: 'caster' },
                targets: { kind: 'fixed', target: 'caster' },
                amount: { kind: 'constant', value: 7 },
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly([program]);
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(assembly.resources.getUltimateEnergy('operator')).toBe(expected);
  },
);

it.each([
  [false, false, 7],
  [true, false, 0],
  [false, true, 0],
] as const)(
  'PushBack 正式装配按来源与目标存在性截断后继：缺来源=%s/空目标=%s',
  (missingSource, missingTargets, expected) => {
    const program = skill({
      costFrame: undefined,
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          sequence: chainEntry('push-back-result', [
            {
              kind: 'pushBack',
              parameters: {
                source: missingSource
                  ? { kind: 'context', key: 'missing' }
                  : { kind: 'fixed', target: 'caster' },
                targets: missingTargets
                  ? { kind: 'context', key: 'missing' }
                  : { kind: 'fixed', target: 'enemy' },
                sourcePoint: { kind: 'context', key: 'missing-origin' },
              },
            },
            {
              kind: 'changeResource',
              parameters: {
                resource: 'ultimateEnergy',
                source: { kind: 'fixed', target: 'caster' },
                targets: { kind: 'fixed', target: 'caster' },
                amount: { kind: 'constant', value: 7 },
              },
            },
          ]),
        },
      ],
    });
    const assembly = createAssembly([program]);
    expect(assembly.tryStartSkill('operator', 'skill')).toBe(true);
    expect(assembly.resources.getUltimateEnergy('operator')).toBe(expected);
  },
);
