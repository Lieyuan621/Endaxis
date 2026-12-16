import { testCombatOperations } from '../../../test/combatOperations';
import { createTestResources } from '../resources/fixtures/resources';
import { createSkillSlotExecutor } from './skillSlotTestFixture';
import { describe, expect, it, vi } from 'vitest';
import type {
  ActionGraphDefinition,
  ActionGraphNode,
  ActionGraphStep,
} from '../../../../packages/game-data-contract/src/actionGraph';
import type { OperatorDefinition } from '../../../../packages/game-data-contract/src/operators';
import type { SkillDefinition } from '../../../../packages/game-data-contract/src/skills.ts';
import { arcane } from '../../../data/operators/arcane.generated';
import { liino } from '../../../data/operators/liino.generated';
import { perlica } from '../../../data/operators/perlica.generated';
import { skillFixture } from '../../../test/skillFixture';
import { ActionGraphDefinitionRepository } from '../../compiler/actionGraphDefinitionRepository';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import { compileSkill } from '../../compiler/compileSkill';
import { listOperatorSkillDefinitionBindings } from '../../game-data/operatorSkillDefinitions';
import { projectResourceChangePoints } from '../../projection/resourceChangePoints';
import { createTestBuffReference } from '../buffs/buffTestFixtures';
import type { AbilitySkillPayload } from '../events/combatAbilityEvent';
import { CombatReceiptCollector } from '../receipt/combatReceipt';
import { CombatResources } from '../resources/combatResources';
import { CombatClock } from '../time/combatClock';
import { SkillRuntime, type CombatOperationExecutor } from './skillRuntime';

import type { CompiledSkillExecutionProgram } from '../../compiler/combatProgram';
import { AbilitySystemRuntime } from '../abilities/abilitySystemRuntime';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { createNativeEventFixture } from '../events/nativeEventTestFixture';
import { SkillCooldown } from './skillCooldown';

const skillPrograms = new ActionGraphDefinitionRepository();

function findGraphSkill(operator: OperatorDefinition, key: string): SkillDefinition {
  const skill = operator.skills.find(candidate => candidate.key === key);
  if (skill !== undefined) return skill;
  throw new Error(`missing skill '${key}'`);
}

function findPerlicaSkill(key: string): SkillDefinition {
  return findGraphSkill(perlica, key);
}

const arcaneUltimate = findGraphSkill(arcane, 'chr_0032_lizhiyan_ultimate_skill');

interface ScheduledFixture {
  readonly startFrame: number;
  readonly endFrame?: number;
  readonly steps: readonly ActionGraphStep[];
}

// 手写图节点构建技能夹具：每个调度项与旁路序列都是 main 图内的一条链。
function defineSkillFixture(options: {
  readonly dataNodes?: ActionGraphDefinition['dataNodes'];
  readonly key: string;
  readonly skillType?: SkillDefinition['skillType'];
  readonly nativeSkillType?: SkillDefinition['nativeSkillType'];
  readonly timelineBlockFrames: number;
  readonly naturalDurationFrames?: number;
  readonly exclusiveFrame?: number;
  readonly blackboard?: Readonly<Record<string, number>>;
  readonly costs?: SkillDefinition['costs'];
  readonly costFrame?: number;
  readonly cooldownFrames?: SkillDefinition['cooldownFrames'];
  readonly scheduled?: readonly ScheduledFixture[];
  readonly switchToBuffCast?: {
    readonly currentSkillTypes?: readonly (
      'basicAttack' | 'battleSkill' | 'comboSkill' | 'ultimate' | 'finisher'
    )[];
    readonly requiresCurrentSkillNotInterruptible?: boolean;
    readonly asSkillCast?: boolean;
    readonly steps: readonly ActionGraphStep[];
  };
  readonly extraNodes?: Readonly<Record<string, ActionGraphNode>>;
}): SkillDefinition {
  const nodes: Record<string, ActionGraphNode> = { ...options.extraNodes };
  const chain = (prefix: string, steps: readonly ActionGraphStep[]): string | null => {
    steps.forEach((action, index) => {
      nodes[`${prefix}-${index}`] = {
        action,
        next: index + 1 < steps.length ? `${prefix}-${index + 1}` : null,
      };
    });
    return steps.length === 0 ? null : `${prefix}-0`;
  };
  const switchToBuffCast =
    options.switchToBuffCast === undefined
      ? undefined
      : {
          ...(options.switchToBuffCast.currentSkillTypes === undefined
            ? {}
            : { currentSkillTypes: options.switchToBuffCast.currentSkillTypes }),
          ...(options.switchToBuffCast.requiresCurrentSkillNotInterruptible === undefined
            ? {}
            : {
                requiresCurrentSkillNotInterruptible:
                  options.switchToBuffCast.requiresCurrentSkillNotInterruptible,
              }),
          ...(options.switchToBuffCast.asSkillCast === undefined
            ? {}
            : { asSkillCast: options.switchToBuffCast.asSkillCast }),
          sequence: { $sequence: chain('switch', options.switchToBuffCast.steps) },
        };
  return skillFixture({
    key: options.key,
    ...(options.skillType === undefined ? {} : { skillType: options.skillType }),
    ...(options.nativeSkillType === undefined ? {} : { nativeSkillType: options.nativeSkillType }),
    timelineBlockFrames: options.timelineBlockFrames,
    ...(options.naturalDurationFrames === undefined
      ? {}
      : { naturalDurationFrames: options.naturalDurationFrames }),
    ...(options.exclusiveFrame === undefined ? {} : { exclusiveFrame: options.exclusiveFrame }),
    ...(options.blackboard === undefined ? {} : { blackboard: options.blackboard }),
    ...(options.costs === undefined ? {} : { costs: options.costs }),
    ...(options.costFrame === undefined ? {} : { costFrame: options.costFrame }),
    ...(options.cooldownFrames === undefined ? {} : { cooldownFrames: options.cooldownFrames }),
    scheduledSequences: (options.scheduled ?? []).map((item, index) => ({
      startFrame: item.startFrame,
      ...(item.endFrame === undefined ? {} : { endFrame: item.endFrame }),
      sequence: { $sequence: chain(`s${index}`, item.steps) },
    })),
    ...(switchToBuffCast === undefined ? {} : { switchToBuffCast }),
    actionGraph: { main: { nodes, dataNodes: options.dataNodes }, macros: {} },
  });
}

function advanceSkill(clock: CombatClock, runtime: SkillRuntime, frames: number) {
  for (let i = 0; i < frames; i++) {
    clock.advanceFrame();
    runtime.advanceFrame();
  }
}

function createBattleSkillRuntime(
  initialSp: number,
  costFrame?: number,
  cooldownFrames?: number,
  skillDefinition: SkillDefinition = findPerlicaSkill('chr_0004_pelica_normal_skill'),
  emitSkillEnd?: ConstructorParameters<typeof SkillRuntime>[1]['emitSkillEnd'],
  emitAfterSkillApplyCost?: ConstructorParameters<
    typeof SkillRuntime
  >[1]['emitAfterSkillApplyCost'],
  emitSkillInterrupted?: ConstructorParameters<typeof SkillRuntime>[1]['emitSkillInterrupted'],
) {
  const clock = new CombatClock();
  const resources = new CombatResources(
    createTestResources({
      sp: initialSp,
      spRecovery: { valuePerSecond: 10, pauseDuration: 1, pauseRemaining: 0 },
      normalSkillUltimateEnergy: { selfGainPerSp: 0.1, otherGainPerSp: 0.2 },
      squad: [{ operatorId: 'perlica' }],
    }),
  );
  const receipt = new CombatReceiptCollector();
  const { semanticEvents, emitAddedBuff, emitOutputDamage } = createNativeEventFixture();
  const operations: CombatOperationExecutor = {
    execute: vi.fn(() => true),
    evaluate: vi.fn(() => true),
  };
  const compiledProgram = compileSkill({
    operatorId: 'perlica',
    skillGroupKey: 'battleSkill',
    skillType: 'battleSkill',
    skillLevel: 12,
    programs: skillPrograms,
    skill:
      costFrame === undefined && cooldownFrames === undefined
        ? skillDefinition
        : {
            ...skillDefinition,
            ...(costFrame === undefined ? {} : { costFrame }),
            ...(cooldownFrames === undefined ? {} : { cooldownFrames }),
          },
  });
  let nextSkillCastId = 1;
  const runtime = new SkillRuntime(compiledProgram, {
    clock,
    resources,
    receipt,
    createOperations: () =>
      testCombatOperations(
        { skillSlots: createSkillSlotExecutor({ skillSlots: { change: () => 'before' } }) },
        operations,
      ),
    allocateSkillCastId: () => nextSkillCastId++,
    semanticEvents,
    emitSkillEnd,
    emitSkillInterrupted,
    emitAfterSkillApplyCost,
  });
  return {
    clock,
    resources,
    receipt,
    operations,
    runtime,
    semanticEvents,
    advanceFrames: (count: number) => advanceSkill(clock, runtime, count),
    emitAddedBuff,
    emitOutputDamage,
    compiledProgram,
  };
}

describe('SkillRuntime', () => {
  it('初始倍率标记技能来源，同值覆盖与父动作的计算来源分别保留', () => {
    const program: CompiledSkillExecutionProgram = {
      operatorId: 'operator',
      skillId: 'chr_0032_lizhiyan_combo_skill',
      skillLevel: 12,
      initialBlackboard: { atk_scale_laser2: 2.6, override: 9, carried: 0 },
      costs: [],
      naturalDurationFrames: 1,
      timelineActions: [],
    };
    const actionBlackboard = new ActionBlackboard({ override: 9, carried: 3 });
    const source = { operation: 'assign', left: 0, right: 3, result: 3 } as const;
    actionBlackboard.setValueCalculation('carried', source);
    const skill = new SkillRuntime(program, {
      actionBlackboard,
      clock: new CombatClock(),
      receipt: new CombatReceiptCollector(),
      resources: null,
      createOperations: () => ({ execute: () => true, evaluate: () => true }),
      allocateSkillCastId: () => 1,
    });
    expect(skill.tryStart()).toBe(true);
    expect(skill.runtimeState.blackboard.values.get('atk_scale_laser2')).toBe(2.6);
    expect(actionBlackboard.getValueCalculation('override')).toBeUndefined();
    expect(actionBlackboard.getValueCalculation('carried')).toEqual(source);
    expect(actionBlackboard.getValueCalculation('atk_scale_laser2')).toMatchObject({
      result: 2.6,
      sourceKind: 'skillBlackboard',
      sourceSkillId: program.skillId,
      sourceSkillLevel: 12,
      sourceKey: 'atk_scale_laser2',
    });
  });
  it('正式技能宿主执行图区间，施法中恢复保留身份、输入标记和自然结束时序', () => {
    const graph = createActionGraphCompilation(
      {
        nodes: {
          flag: { action: { kind: 'markCurrentSkillCanInterrupt', parameters: {} }, next: 'hit' },
          hit: {
            action: {
              kind: 'dealDamage',
              parameters: { damageType: 'physical', attackScale: 1, tags: [] },
            },
            next: null,
          },
        },
      },
      1,
      'skill-graph',
    ).compileAll();
    const program: CompiledSkillExecutionProgram = {
      operatorId: 'operator',
      skillId: 'skill',
      skillType: 'battleSkill',
      initialBlackboard: { power: 2 },
      costs: [],
      naturalDurationFrames: 6,
      timelineActions: [
        { startFrame: 3, endFrame: 5, sequence: { graph, entry: 'hit', callSite: 'late' } },
        { startFrame: 0, endFrame: 2, sequence: { graph, entry: 'flag', callSite: 'early' } },
      ],
    };
    const createDependencies = () => {
      const operations = {
        execute: vi.fn(() => true),
        evaluate: () => true,
        prepare: vi.fn(),
        end: vi.fn(),
      };
      return {
        castId: 'cast',
        clock: new CombatClock(),
        receipt: new CombatReceiptCollector(),
        resources: null,
        operations,
        createOperations: () => operations,
        allocateSkillCastId: vi.fn(() => 7),
        emitSkillEnd: vi.fn(),
      };
    };
    const original = createDependencies();
    const skill = new SkillRuntime(program, original);
    expect(skill.tryStart()).toBe(true);
    expect(skill.runtimeState.markedCanInterrupt).toBe(true);
    expect(original.operations.execute).toHaveBeenCalledTimes(1);
    skill.advanceFrame();
    const saved = structuredClone(skill.runtimeState);
    const restored = createDependencies();
    const resumed = new SkillRuntime(program, restored, {
      state: saved,
      resolveAttachedBuff: () => undefined,
    });
    expect(resumed.skillCastInfo).toEqual(skill.skillCastInfo);
    expect(restored.allocateSkillCastId).not.toHaveBeenCalled();
    expect(restored.operations.execute).not.toHaveBeenCalled();
    expect(restored.operations.prepare).not.toHaveBeenCalled();
    expect(restored.operations.end).not.toHaveBeenCalled();
    expect(restored.receipt.entries).toEqual([]);
    for (let frame = 0; frame < 6; frame++) {
      skill.advanceFrame();
      resumed.advanceFrame();
    }
    expect(restored.operations.execute).toHaveBeenCalledTimes(1);
    expect(restored.operations.end).toHaveBeenCalledTimes(2);
    expect(resumed.state).toBe(skill.state);
    expect(restored.emitSkillEnd.mock.calls).toEqual(original.emitSkillEnd.mock.calls);
    expect(resumed.runtimeState.timeline).toEqual(skill.runtimeState.timeline);
    expect(original.operations.execute).toHaveBeenCalledTimes(2);
  });
  it.each([false, true])(
    '施法输入按原生选项保存独立目标快照并支持恢复：multi=%s',
    allowMultiInputTarget => {
      const program = {
        operatorId: 'operator',
        skillId: 'multi-input',
        skillType: 'battleSkill' as const,
        initialBlackboard: {},
        costs: [],
        timelineActions: [],
        naturalDurationFrames: 4,
      };
      let nextId = 1;
      const dependencies = {
        clock: new CombatClock(),
        receipt: new CombatReceiptCollector(),
        createOperations: () => ({ execute: () => true, evaluate: () => true }),
        resources: null,
        allocateSkillCastId: () => nextId++,
      };
      const runtime = new SkillRuntime(program, dependencies);
      const targets = [
        { kind: 'enemy' as const, enemyId: 'enemy:first' },
        { kind: 'enemy' as const, enemyId: 'enemy:second' },
      ];
      runtime.prepareCastInput({
        skipApplyCost: false,
        inputTargets: targets,
        allowMultiInputTarget,
      });
      targets[0]!.enemyId = 'enemy:mutated';
      targets.pop();
      expect(runtime.tryStart()).toBe(true);
      const expected = allowMultiInputTarget
        ? [
            { kind: 'enemy', enemyId: 'enemy:first' },
            { kind: 'enemy', enemyId: 'enemy:second' },
          ]
        : [{ kind: 'enemy', enemyId: 'enemy:first' }];
      expect(runtime.operationContext.actionInputTargets).toEqual(expected);
      expect(runtime.runtimeState.execution.prepared).toBeUndefined();
      const restored = new SkillRuntime(program, dependencies, {
        state: structuredClone(runtime.runtimeState),
        resolveAttachedBuff: () => undefined,
      });
      expect(restored.operationContext.actionInputTargets).toEqual(expected);
      restored.interrupt('default');
      expect(restored.tryStart()).toBe(true);
      expect(restored.operationContext.actionInputTargets).toBeUndefined();
      restored.interrupt('default');
      restored.prepareCastInput({ skipApplyCost: false, inputTargets: [], allowMultiInputTarget });
      expect(restored.tryStart()).toBe(true);
      expect(restored.operationContext.actionInputTargets).toEqual([]);
      expect(restored.operationContext.actionInputTargets?.[0]).toBeUndefined();
    },
  );
  it('同一执行程序支持不同施放身份，回执与恢复使用实例身份', () => {
    const program = {
      operatorId: 'operator',
      skillId: 'shared',
      skillType: 'battleSkill' as const,
      initialBlackboard: {},
      costs: [],
      timelineActions: [],
      naturalDurationFrames: 4,
    };
    const clock = new CombatClock();
    const receipt = new CombatReceiptCollector();
    const operations = { execute: () => true, evaluate: () => true };
    let nextId = 1;
    const dependencies = {
      clock,
      receipt,
      createOperations: () => operations,
      resources: null,
      allocateSkillCastId: () => nextId++,
    };
    const first = new SkillRuntime(program, { ...dependencies, castId: 'first' });
    const second = new SkillRuntime(program, { ...dependencies, castId: 'second' });
    const inputTarget = { kind: 'operator' as const, operatorId: 'attacker' };
    first.prepareCastInput({ skipApplyCost: false, inputTarget });
    inputTarget.operatorId = 'changed-after-preparation';
    expect(first.tryStart()).toBe(true);
    expect(second.tryStart()).toBe(true);
    expect(first.skillCastInfo.originCastId).toBe('first');
    expect(second.skillCastInfo.originCastId).toBe('second');
    expect(
      receipt.entries
        .filter(entry => entry.event === 'SkillStarted')
        .map(entry => entry.data?.castId),
    ).toEqual(['first', 'second']);
    expect(program).not.toHaveProperty('castId');
    const saved = structuredClone(first.runtimeState);
    const restored = new SkillRuntime(
      program,
      { ...dependencies, castId: 'first' },
      {
        state: saved,
        resolveAttachedBuff: () => undefined,
      },
    );
    expect(restored.castId).toBe('first');
    expect(restored.skillCastInfo).toEqual(first.skillCastInfo);
    expect(restored.operationContext.actionInputTargets?.[0]).toEqual({
      kind: 'operator',
      operatorId: 'attacker',
    });
    expect(second.operationContext.actionInputTargets?.[0]).toBeUndefined();
    restored.interrupt('default');
    restored.tryStart();
    expect(restored.operationContext.actionInputTargets?.[0]).toBeUndefined();
    expect(
      () =>
        new SkillRuntime(
          program,
          { ...dependencies, castId: 'second' },
          {
            state: structuredClone(saved),
            resolveAttachedBuff: () => undefined,
          },
        ),
    ).toThrow('cast identity does not match');
  });

  it('恢复施放中的技能不重新扣费或开始，后续回执与连续执行一致，再次施放恢复初值', () => {
    const program = {
      operatorId: 'operator',
      skillId: 'saved-skill',
      skillType: 'battleSkill' as const,
      nativeSkillType: 'normalSkill' as const,
      costFrame: 0,
      naturalDurationFrames: 4,
      initialBlackboard: { count: 1 },
      costs: [],
      timelineActions: [
        {
          startFrame: 0,
          endFrame: 4,
          sequence: {
            graph: createActionGraphCompilation(
              {
                nodes: {
                  loop: {
                    action: {
                      kind: 'repeatEachTick',
                      parameters: {},
                      body: { $sequence: 'count' },
                    },
                    next: null,
                  },
                  count: {
                    action: {
                      kind: 'triggerCustomAbilityEvent',
                      parameters: { eventName: 'count', eventParam: 0, target: 'caster' as const },
                    },
                    next: null,
                  },
                },
              },
              1,
              'saved-skill-loop',
            ).compileAll(),
            entry: 'loop',
            callSite: 'saved-skill-loop',
          },
        },
      ],
    };
    const operations: CombatOperationExecutor = {
      evaluate: () => true,
      execute: (_step, context) => {
        const count = context!.blackboard.getNumber('count');
        if (count === undefined) throw new Error('count is missing');
        context!.blackboard.assignDynamic('count', count + 1);
        return true;
      },
    };
    const clock = new CombatClock();
    const receipt = new CombatReceiptCollector();
    const original = new SkillRuntime(program, {
      clock,
      receipt,
      createOperations: () => operations,
      resources: null,
      allocateSkillCastId: () => 1,
    });
    const originalAbility = new AbilitySystemRuntime({ skills: [original] });
    originalAbility.tryStartSkill(program.skillId);
    const originalBuff = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: vi.fn(),
    };
    original.attachBuffToCast(1, originalBuff);
    clock.advanceFrame();
    originalAbility.advanceFrame();
    const saved = structuredClone({
      skill: original.runtimeState,
      ability: originalAbility.runtimeState,
      clock: clock.runtimeState,
    });
    const savedHistory = receipt.history.snapshot();
    const savedReceiptCount = savedHistory.length;
    const restoredClock = new CombatClock(saved.clock);
    const restoredReceipt = new CombatReceiptCollector(savedHistory);
    const allocateSkillCastId = vi.fn(() => 2);
    const restoredBuff = { isRecycled: false, reference: originalBuff.reference, finish: vi.fn() };
    const resumed = new SkillRuntime(
      program,
      {
        clock: restoredClock,
        receipt: restoredReceipt,
        createOperations: () => operations,
        resources: null,
        allocateSkillCastId,
      },
      {
        state: saved.skill,
        resolveAttachedBuff: () => restoredBuff,
      },
    );
    const restoredAbility = new AbilitySystemRuntime({ skills: [resumed] }, saved.ability);
    expect(restoredAbility.currentSkillId).toBe(program.skillId);
    expect(allocateSkillCastId).not.toHaveBeenCalled();
    expect(restoredReceipt.entries).toHaveLength(savedReceiptCount);
    for (let frame = 2; frame <= 4; frame++) {
      clock.advanceFrame();
      originalAbility.advanceFrame();
      restoredClock.advanceFrame();
      restoredAbility.advanceFrame();
      expect(resumed.runtimeState).toEqual(original.runtimeState);
      expect(restoredAbility.runtimeState).toEqual(originalAbility.runtimeState);
      expect(restoredReceipt.entries).toEqual(receipt.entries);
    }
    expect(resumed.state).toBe('ended');
    expect(originalBuff.finish).toHaveBeenCalledExactlyOnceWith('other', null);
    expect(restoredBuff.finish).toHaveBeenCalledExactlyOnceWith('other', null);
    expect(resumed.runtimeState.blackboard.values.get('count')).toBeGreaterThan(2);
    restoredAbility.tryStartSkill(program.skillId);
    expect(resumed.runtimeState.blackboard.values.get('count')).toBe(2);
    expect(resumed.runtimeState.execution.skillCastId).toBe(2);
    expect(original.state).toBe('ended');
  });

  it('宿主数据连接实际进度，整图复制保留共享冷却和实体黑板', () => {
    const fixture = createBattleSkillRuntime(300);
    const cooldown = new SkillCooldown(30, 0);
    const entityBlackboard = new ActionBlackboard({ shared: 2 });
    const program = compileSkill({
      operatorId: 'perlica',
      skillGroupKey: 'battleSkill',
      skillType: 'battleSkill',
      skillLevel: 12,
      programs: skillPrograms,
      skill: findPerlicaSkill('chr_0004_pelica_normal_skill'),
    });
    let nextId = 1;
    const create = () =>
      new SkillRuntime(program, {
        clock: fixture.clock,
        resources: fixture.resources,
        receipt: fixture.receipt,
        createOperations: () => fixture.operations,
        allocateSkillCastId: () => nextId++,
        cooldown,
        entityBlackboard,
      });
    const first = create();
    const second = create();
    expect(first.runtimeState.timeline).toBeNull();
    expect(first.tryStart()).toBe(true);
    expect(first.runtimeState.execution.state).toBe(first.state);
    expect(first.runtimeState.timeline).not.toBeNull();
    expect(first.runtimeState.cooldown).toBe(cooldown.runtimeState);
    const copied = structuredClone([first.runtimeState, second.runtimeState]);
    expect(copied[0]!.cooldown).toBe(copied[1]!.cooldown);
    expect(copied[0]!.blackboard.entity).toBe(copied[1]!.blackboard.entity);
    expect(copied[0]!.blackboard).not.toBe(copied[1]!.blackboard);
    const savedProgress = copied[0]!.execution.passedFrames;
    first.advance(1 / 30, 1 / 30);
    expect(first.runtimeState.execution.passedFrames).toBe(first.passedFrames);
    expect(first.runtimeState.execution.passedFrames).toBeGreaterThan(savedProgress);
    expect(copied[0]!.execution.passedFrames).toBe(savedProgress);
  });

  it('中断事件携带实际原因并先于技能结束发布，自然结束不发布中断', () => {
    const order: string[] = [];
    const interrupted = vi.fn(payload => order.push(payload.reason));
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      undefined,
      () => order.push('end'),
      undefined,
      interrupted,
    );
    fixture.runtime.tryStart();
    fixture.runtime.interrupt('dash');
    expect(order).toEqual(['dash', 'end']);
    expect(fixture.runtime.runtimeState.timeline).toBeNull();
    fixture.runtime.tryStart();
    fixture.runtime.end();
    expect(order).toEqual(['dash', 'end', 'end']);
    expect(interrupted).toHaveBeenCalledTimes(1);
    expect(fixture.runtime.runtimeState.timeline).toBeNull();
  });

  it('结束回调同步重开技能时，保留新施放的时间线', () => {
    const restart = vi.fn<() => void>();
    const { runtime } = createBattleSkillRuntime(300, undefined, undefined, undefined, restart);
    restart.mockImplementationOnce(() => {
      expect(runtime.runtimeState.timeline).toBeNull();
      runtime.tryStart();
    });
    runtime.tryStart();
    const first = runtime.runtimeState.timeline;
    runtime.end();
    expect(runtime.runtimeState.timeline).not.toBe(first);
    expect(runtime.runtimeState.timeline).not.toBeNull();
    expect(runtime.state).toBe('casting');
  });

  it('零费用技能无需账户，仍执行费用阶段事件与正常结束，不生成余额', () => {
    const fixture = createBattleSkillRuntime(300);
    const initial = fixture.resources.snapshot();
    const afterCost = vi.fn();
    const ended = vi.fn();
    const dependencies = {
      clock: fixture.clock,
      receipt: fixture.receipt,
      createOperations: () => fixture.operations,
      allocateSkillCastId: () => 1,
      resources: null,
      hostIdentity: {
        actionOwnerId: 'ability-entity:17',
        actionSourceId: 'ability-entity:17',
        eventSourceId: 'ability-entity:17',
        actionOwnerAbilityEntity: { kind: 'abilityEntity' as const, instanceId: 17 },
      },
      emitAfterSkillApplyCost: afterCost,
      emitSkillEnd: ended,
    };
    const program = {
      operatorId: 'perlica',
      skillId: 'zero-cost',
      nativeSkillType: 'normalSkill' as const,
      costFrame: 0,
      naturalDurationFrames: 1,
      initialBlackboard: {},
      timelineActions: [],
      costs: [{ resource: 'ultimateEnergy' as const, value: 0 }],
    };
    const runtime = new SkillRuntime(program, dependencies);
    const ability = new AbilitySystemRuntime({ skills: [runtime] });
    expect(
      ability.tryStartEntitySkill('zero-cost', {
        skillCastId: 77,
        originSkillId: 'source',
        originSkillType: 'comboSkill',
        nonReturnedSpCost: 0,
      }),
    ).toBe(true);
    runtime.advance(1 / 30, 1 / 30);
    expect(afterCost).toHaveBeenCalledOnce();
    expect(ended).toHaveBeenCalledOnce();
    expect(fixture.resources.snapshot()).toEqual(initial);
    expect(projectResourceChangePoints(fixture.receipt.entries)).toEqual([]);
    expect(
      () =>
        new SkillRuntime(
          { ...program, costs: [{ resource: 'ultimateEnergy', value: 1 }] },
          dependencies,
        ),
    ).toThrow('nonzero cost but no resource account');
    expect(() =>
      new SkillRuntime(program, {
        ...dependencies,
        resolveCosts: () => [{ resource: 'ultimateEnergy', value: 1 }],
      }).tryStart(),
    ).toThrow('nonzero cost but no resource account');
  });

  it('能力实体宿主不能借发射干员的资源账本通过装配', () => {
    const fixture = createBattleSkillRuntime(300);
    expect(
      () =>
        new SkillRuntime(
          {
            operatorId: 'perlica',
            skillId: 'callback',
            nativeSkillType: 'normalSkill',
            initialBlackboard: {},
            timelineActions: [],
            costs: [],
          },
          {
            clock: fixture.clock,
            resources: fixture.resources,
            receipt: fixture.receipt,
            createOperations: () => fixture.operations,
            allocateSkillCastId: () => 1,
            hostIdentity: {
              actionOwnerId: 'ability-entity:1',
              actionSourceId: 'ability-entity:1',
              eventSourceId: 'ability-entity:1',
              actionOwnerAbilityEntity: { kind: 'abilityEntity', instanceId: 1 },
            },
          },
        ),
    ).toThrow('ability entity skill cannot own an operator resource ledger');
  });
  it('公共宿主接受无技能库分组、等级和技能块的执行程序', () => {
    const fixture = createBattleSkillRuntime(300);
    const ended = vi.fn();
    const runtime = new SkillRuntime(
      {
        operatorId: 'perlica',
        skillId: 'non-timeline-callback',
        skillType: 'battleSkill',
        nativeSkillType: 'normalSkill',
        naturalDurationFrames: 1,
        initialBlackboard: {},
        timelineActions: [],
        costs: [],
      },
      {
        clock: fixture.clock,
        resources: fixture.resources,
        receipt: fixture.receipt,
        createOperations: () => fixture.operations,
        allocateSkillCastId: () => 1,
        emitSkillEnd: ended,
      },
    );
    const ability = new AbilitySystemRuntime({ skills: [runtime] });
    expect(runtime.timelineBlockFrames).toBeUndefined();
    expect(
      ability.tryStartEntitySkill('non-timeline-callback', {
        skillCastId: 77,
        originSkillId: 'source',
        originSkillType: 'comboSkill',
        nonReturnedSpCost: 0,
      }),
    ).toBe(true);
    runtime.advance(1 / 30, 0);
    expect(ended).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        skillId: 'non-timeline-callback',
        skillCastId: 77,
        skillType: 'battleSkill',
      }),
    );
    expect(runtime.skillCastInfo.originSkillType).toBe('comboSkill');
  });

  it('运行宿主身份与静态定义归属、继承施法来源彼此独立', () => {
    const fixture = createBattleSkillRuntime(300);
    const ended = vi.fn();
    const paid = vi.fn();
    const entity = { kind: 'abilityEntity' as const, instanceId: 17 };
    const runtime = new SkillRuntime(
      {
        operatorId: 'definition-owner',
        skillId: 'entity-callback',
        nativeSkillType: 'normalSkill',
        costFrame: 0,
        naturalDurationFrames: 1,
        initialBlackboard: {},
        timelineActions: [],
        costs: [],
      },
      {
        clock: fixture.clock,
        resources: null,
        receipt: fixture.receipt,
        createOperations: () => fixture.operations,
        allocateSkillCastId: () => 1,
        emitSkillEnd: ended,
        emitAfterSkillApplyCost: paid,
        hostIdentity: {
          actionOwnerId: 'ability-entity:17',
          actionSourceId: 'ability-entity:17',
          actionOwnerAbilityEntity: entity,
          eventSourceId: 'ability-entity:17',
        },
      },
    );

    const ability = new AbilitySystemRuntime({ skills: [runtime] });
    expect(
      ability.tryStartEntitySkill('entity-callback', {
        skillCastId: 77,
        originSkillId: 'source-combo',
        originSkillType: 'comboSkill',
        nonReturnedSpCost: 0,
      }),
    ).toBe(true);
    expect(runtime.operationContext).toMatchObject({
      actionOwnerId: 'ability-entity:17',
      actionSourceId: 'ability-entity:17',
      actionOwnerAbilityEntity: entity,
    });
    expect(runtime.skillCastInfo).toMatchObject({
      skillCastId: 77,
      originSkillId: 'source-combo',
      originSkillType: 'comboSkill',
    });
    expect(fixture.receipt.entries.find(entry => entry.event === 'SkillStarted')).toMatchObject({
      event: 'SkillStarted',
      sourceId: 'ability-entity:17',
    });
    runtime.advance(1 / 30, 1 / 30);
    const payload = {
      sourceId: 'ability-entity:17',
      targetId: 'ability-entity:17',
      skillId: 'entity-callback',
      skillCastId: 77,
      skillCastInfo: {
        skillCastId: 77,
        originSkillId: 'source-combo',
        originSkillType: 'comboSkill',
        nonReturnedSpCost: 0,
      },
      skillType: undefined,
      element: undefined,
    };
    expect(paid).toHaveBeenCalledExactlyOnceWith(payload);
    expect(ended).toHaveBeenCalledExactlyOnceWith(payload);
    expect(fixture.resources.sp).toBe(300);
    expect(fixture.receipt.entries.find(entry => entry.event === 'SkillCostApplied')).toMatchObject(
      {
        data: { nonReturnedSpCost: 0 },
      },
    );
  });

  it('callback entry reuses a persistent skill timeline and preserves inherited source separately', () => {
    const ended = vi.fn();
    const callback = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'callback',
        timelineBlockFrames: 0,
        naturalDurationFrames: 4,
        blackboard: { value: 1 },
        scheduled: [
          {
            startFrame: 0,
            endFrame: 1,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'write', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
          {
            startFrame: 2,
            endFrame: 3,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'read', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
        ],
      }),
      ended,
    );
    const seen: number[] = [];
    const contexts: unknown[] = [];
    callback.operations.execute = (_step, context) => {
      contexts.push(context);
      seen.push(context!.blackboard.getNumber('value')!);
      context!.blackboard.assignDynamic('value', 2);
      return true;
    };
    const source = {
      skillCastId: 77,
      originSkillId: 'launch-skill',
      originSkillType: 'comboSkill' as const,
      nonReturnedSpCost: 12,
    };
    const ability = new AbilitySystemRuntime({ skills: [callback.runtime] });
    expect(ability.tryStartEntitySkill('callback', source, undefined, true)).toBe(true);
    const attached = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: vi.fn(() => true),
    };
    callback.runtime.attachBuffToCast(77, attached);
    source.nonReturnedSpCost = 99;
    callback.advanceFrames(2);
    expect(seen).toEqual([1, 2]);
    expect(contexts[0]).toBe(contexts[1]);
    expect(callback.runtime.skillCastInfo).toEqual({ ...source, nonReturnedSpCost: 12 });
    expect(ended).not.toHaveBeenCalled();
    callback.advanceFrames(2);
    expect(attached.finish).toHaveBeenCalledExactlyOnceWith('other', null);
    expect(ended).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        skillId: 'callback',
        skillCastId: 77,
      }),
    );
    expect(
      ability.tryStartEntitySkill('callback', { ...source, skillCastId: 88 }, undefined, true),
    ).toBe(true);
    expect(seen).toEqual([1, 2, 1]);
    expect(callback.runtime.skillCastInfo?.skillCastId).toBe(88);
    // Replacing the same callback is a fresh cast on the same Skill object, not
    // the source skill's CastNextSkill transition or reuse of its direct values.
    expect(
      ability.tryStartEntitySkill('callback', { ...source, skillCastId: 89 }, undefined, true),
    ).toBe(true);
    expect(seen).toEqual([1, 2, 1, 1]);
    expect(callback.runtime.skillCastInfo?.skillCastId).toBe(89);
    expect(ended).toHaveBeenLastCalledWith(expect.objectContaining({ skillCastId: 88 }));
  });
  it.each([false, true])(
    'Buff旁路processing身份独立且覆盖到结束事件：asSkillCast=%s',
    asSkillCast => {
      const current = createBattleSkillRuntime(300);
      current.runtime.prepareCastInput({ skillCastId: 42 });
      let ability: AbilitySystemRuntime;
      const observed: [string, number | undefined][] = [];
      const route = createBattleSkillRuntime(
        300,
        undefined,
        undefined,
        defineSkillFixture({
          key: 'processing-route',
          timelineBlockFrames: 1,
          switchToBuffCast: {
            asSkillCast,
            currentSkillTypes: ['battleSkill'],
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'probe', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
        }),
        () => observed.push(['end', ability.currentProcessingSkillCastId]),
      );
      route.runtime.prepareCastInput({ skillCastId: 73 });
      vi.mocked(route.operations.execute).mockImplementation(() => {
        observed.push(['body', ability.currentProcessingSkillCastId]);
        return true;
      });
      ability = new AbilitySystemRuntime({
        skills: [current.runtime, route.runtime],
        emitBeforeSkillCast: () => {
          observed.push(['before', ability.currentProcessingSkillCastId]);
          expect(ability.currentSkillId).toBe(current.runtime.skillId);
        },
      });
      expect(ability.currentProcessingSkillCastId).toBeUndefined();
      ability.tryStartSkill(current.runtime.skillId);
      expect(ability.currentProcessingSkillCastId).toBe(42);
      ability.prepareBeforeSkillCastStart(route.runtime.skillId, undefined, {
        sourceId: 'owner',
        targetId: 'owner',
        skillId: 'route',
        skillCastId: 73,
      });
      expect(ability.tryStartSkill(route.runtime.skillId)).toBe(true);
      expect(observed).toEqual(
        asSkillCast
          ? [
              ['before', 73],
              ['body', 73],
              ['end', 73],
            ]
          : [['body', 42]],
      );
      expect(ability.currentProcessingSkillCastId).toBe(42);
      expect(current.runtime.skillCastInfo.skillCastId).toBe(42);
      current.runtime.interrupt('castNextSkill');
      expect(ability.currentProcessingSkillCastId).toBeUndefined();
    },
  );

  it.each(['regular', 'buff-route'] as const)(
    'processing临时覆盖在异常后清除，不伪回滚已执行的切换：%s',
    kind => {
      const current = createBattleSkillRuntime(300);
      current.runtime.prepareCastInput({ skillCastId: 42 });
      const next = createBattleSkillRuntime(
        300,
        undefined,
        undefined,
        defineSkillFixture({
          key: 'next',
          timelineBlockFrames: 1,
          ...(kind === 'buff-route' ? { switchToBuffCast: { asSkillCast: true, steps: [] } } : {}),
        }),
      );
      next.runtime.prepareCastInput({ skillCastId: 73 });
      const ability = new AbilitySystemRuntime({
        skills: [current.runtime, next.runtime],
        emitBeforeSkillCast: () => {
          expect(ability.currentProcessingSkillCastId).toBe(73);
          throw new Error('fixture-before-cast');
        },
      });
      ability.tryStartSkill(current.runtime.skillId);
      ability.prepareBeforeSkillCastStart('next', undefined, {
        sourceId: 'owner',
        targetId: 'owner',
        skillId: 'next',
        skillCastId: 73,
      });
      expect(() => ability.tryStartSkill('next')).toThrow('fixture-before-cast');
      // 普通入口按原生顺序先结束旧技能、登记新技能，再执行 BeforeCastStart。
      // finally 只解除临时 processing 覆盖；完整回退必须由外层切面恢复，不能复活旧技能。
      expect(ability.currentProcessingSkillCastId).toBe(kind === 'regular' ? undefined : 42);
      expect(ability.currentSkillId).toBe(
        kind === 'regular' ? next.runtime.skillId : current.runtime.skillId,
      );
      expect(current.runtime.state).toBe(kind === 'regular' ? 'ended' : 'casting');
    },
  );

  it.each([1, 30])('展示宽度 %s 不裁切后续原生序列', timelineBlockFrames => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'display-is-not-lifetime',
        timelineBlockFrames,
        naturalDurationFrames: 20,
        scheduled: [
          {
            startFrame: 10,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'late-effect', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
        ],
      }),
    );
    fixture.runtime.tryStart();
    fixture.advanceFrames(10);
    expect(fixture.operations.execute).toHaveBeenCalledOnce();
    expect(fixture.runtime.state).toBe('casting');
    fixture.advanceFrames(10);
    expect(fixture.runtime.state).toBe('ended');
  });

  it('真实中断停止尚未到点的序列，而不是根据块体宽度停止', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'interrupted-sequence',
        timelineBlockFrames: 1,
        naturalDurationFrames: 20,
        scheduled: [
          {
            startFrame: 10,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'late-effect', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
        ],
      }),
    );
    fixture.runtime.tryStart();
    fixture.advanceFrames(5);
    fixture.runtime.interrupt('castNextSkill');
    fixture.advanceFrames(20);
    expect(fixture.operations.execute).not.toHaveBeenCalled();
    expect(
      fixture.receipt.entries.filter(entry => entry.event === 'SkillInterrupted'),
    ).toHaveLength(1);
  });

  it.each([0, 3])('准备期释放免技力费用，包括跨越 0 帧的延迟扣费：%s', costFrame => {
    const fixture = createBattleSkillRuntime(0, costFrame);
    fixture.clock.initializeFrame(-1);
    expect(fixture.runtime.tryStart()).toBe(true);
    fixture.advanceFrames(4);
    expect(fixture.resources.sp).toBe(0);
    expect(fixture.resources.spRecoveryPauseRemaining).toBe(0);
    expect(fixture.runtime.skillCastInfo.nonReturnedSpCost).toBe(0);
    expect(fixture.receipt.entries.filter(entry => entry.event === 'SpChanged')).toEqual([]);
    // 准备期免除的是技能费用，不屏蔽效果主动回技力。
    expect(fixture.resources.gainSp(20).actualValue).toBe(20);
  });

  it.each([-1, 0])('Buff施法旁路使用本次输入的扣费规则且不泄漏到后续施法：%s', frame => {
    const fixture = createBattleSkillRuntime(
      0,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'route-payment',
        timelineBlockFrames: 1,
        costFrame: 0,
        costs: [{ resource: 'sp', value: 100 }],
        switchToBuffCast: { asSkillCast: true, steps: [] },
      }),
    );
    fixture.clock.initializeFrame(frame);
    const ability = new AbilitySystemRuntime({ skills: [fixture.runtime] });
    expect(ability.tryStartTimelineSkill(fixture.runtime.skillId)).toBe(true);
    expect(fixture.resources.sp).toBe(frame < 0 ? 0 : -100);
    expect(fixture.receipt.entries.some(e => e.event === 'SkillCostRejected')).toBe(false);
    while (fixture.clock.frame < 1) fixture.clock.advanceFrame();
    expect(ability.tryStartSkill(fixture.runtime.skillId)).toBe(true);
    expect(fixture.resources.sp).toBe(frame < 0 ? 0 : -100);
    expect(fixture.receipt.entries.filter(e => e.event === 'SkillCostRejected')).toHaveLength(1);
  });

  it('拒绝来自不同施放的来源和编号，保留已准备的输入', () => {
    const { runtime } = createBattleSkillRuntime(300);
    runtime.prepareCastInput({ skillCastId: 7 });
    expect(() =>
      runtime.prepareCastInput({
        skillCastId: 8,
        inheritedSkillCastInfo: { skillCastId: 9, originSkillId: 'other', nonReturnedSpCost: 0 },
      }),
    ).toThrow('disagrees with inherited');
    expect(runtime.tryStart()).toBe(true);
    expect(runtime.skillCastInfo.skillCastId).toBe(7);
  });

  it('技能转入 Buff 旁路后，下一次施放不继承这次准备的身份、目标、来源或扣费策略', () => {
    const { runtime, receipt } = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'cast-input',
        timelineBlockFrames: 1,
        costFrame: 3,
        costs: [],
        switchToBuffCast: { asSkillCast: true, steps: [] },
      }),
    );
    runtime.prepareCastInput({
      inheritedSkillCastInfo: { skillCastId: 79, originSkillId: 'source', nonReturnedSpCost: 32 },
      inputTarget: { kind: 'enemy', enemyId: 'first' },
      producedBy: { kind: 'action', ownerId: 'source', actionId: 'first' },
      skipApplyCost: true,
      forceTimelinePayment: true,
      initialBlackboard: { amount: 9 },
    });
    expect(runtime.trySwitchToBuffCast()).toBe(true);
    expect(runtime.runtimeState.execution.prepared).toBeUndefined();
    expect(runtime.tryStart()).toBe(true);
    expect(runtime.skillCastInfo.skillCastId).not.toBe(79);
    expect(runtime.skillCastInfo.originSkillId).toBe('cast-input');
    expect(runtime.operationContext.actionInputTargets).toBeUndefined();
    expect(receipt.entries.find(entry => entry.event === 'SkillStarted')).not.toHaveProperty(
      'producedBy',
      expect.anything(),
    );
    expect(runtime.runtimeState.execution.attemptedCost).toBe(false);
    expect(runtime.runtimeState.execution.forceTimelinePayment).toBe(false);
    expect(runtime.runtimeState.execution.inheritedSkillCastInfo).toBeUndefined();
  });

  it.each([false, true])('施法前事件只在需要的 Buff 旁路发布，asSkillCast=%s', asSkillCast => {
    const current = createBattleSkillRuntime(300);
    const ending = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'route',
        timelineBlockFrames: 1,
        switchToBuffCast: {
          asSkillCast,
          currentSkillTypes: ['battleSkill'],
          steps: [],
        },
      }),
    );
    const beforeCastStart = vi.fn();
    const fallback = vi.fn();
    const ability = new AbilitySystemRuntime({
      skills: [current.runtime, ending.runtime],
      emitBeforeSkillCast: payload => {
        if (payload.skillCastId === 1) beforeCastStart();
        else fallback();
      },
    });
    ability.tryStartSkill(current.runtime.skillId);
    ability.prepareBeforeSkillCastStart('route', undefined, {
      sourceId: 'owner',
      targetId: 'owner',
      skillId: 'route',
      skillCastId: 1,
    });
    expect(ability.tryStartSkill('route')).toBe(true);
    expect(beforeCastStart).toHaveBeenCalledTimes(asSkillCast ? 1 : 0);
    // A later regular cast (no active matching current skill) must not replay
    // the callback which was consumed/discarded with this bypass attempt.
    current.runtime.interrupt('castNextSkill');
    ability.prepareBeforeSkillCastStart('route', undefined, {
      sourceId: 'owner',
      targetId: 'owner',
      skillId: 'route',
      skillCastId: 2,
    });
    expect(ability.tryStartSkill('route')).toBe(true);
    expect(fallback).toHaveBeenCalledTimes(1);
    expect(beforeCastStart).toHaveBeenCalledTimes(asSkillCast ? 1 : 0);
  });

  it('梨诺生成的终止动作走原生 Buff 旁路，不产生新的技能释放或费用事件', () => {
    const definition = listOperatorSkillDefinitionBindings(liino).find(
      ({ skill }) => skill.key === 'chr_0035_liino_normal_skill_end',
    )?.skill;
    expect(definition).toBeDefined();
    expect(definition!.nativeSkillType).toBe('extraActiveSkill');
    expect(definition!.switchToBuffCast).toMatchObject({
      asSkillCast: false,
      currentSkillTypes: ['battleSkill', 'ultimate'],
    });
    const current = createBattleSkillRuntime(300);
    const emitSkillEnd = vi.fn();
    const emitAfterSkillApplyCost = vi.fn();
    const ending = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      definition!,
      emitSkillEnd,
      emitAfterSkillApplyCost,
    );
    const afterCastStart = {
      trigger: [{ kind: 'enemy' as const, enemyId: 'enemy' }],
      assignPairs: { preparationProbe: 7 },
    };
    const ability = new AbilitySystemRuntime({ skills: [current.runtime, ending.runtime] });
    expect(ability.tryStartSkill(current.runtime.skillId)).toBe(true);
    const currentCast = current.runtime.skillCastInfo;
    ending.runtime.prepareCastInput({ afterCastStart: afterCastStart });
    expect(ability.tryStartSkill(ending.runtime.skillId)).toBe(true);
    expect(ability.currentSkillId).toBe(current.runtime.skillId);
    expect(ending.runtime.state).toBe('ready');
    expect(ending.resources.sp).toBe(300);
    expect(ending.operations.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'applyBuff',
        parameters: expect.objectContaining({
          buffs: [{ buffId: 'buff_chr_0035_liino_skill_end' }],
          inheritSourceSkillCastInfo: true,
        }),
      }),
      expect.objectContaining({ skillCastInfo: currentCast }),
      expect.anything(),
    );
    expect(ending.receipt.entries.map(entry => entry.event)).toEqual([
      'CombatStepReached',
      'SkillSwitchedToBuff',
    ]);
    expect(
      vi
        .mocked(ending.operations.execute)
        .mock.calls[0]?.[1]?.blackboard.getNumber('preparationProbe'),
    ).toBeUndefined();
    expect(emitSkillEnd).not.toHaveBeenCalled();
    expect(emitAfterSkillApplyCost).not.toHaveBeenCalled();
  });
  it('SwitchToAddBuff 旁路保留当前技能并且不启动结束技能时间轴', () => {
    const current = createBattleSkillRuntime(300);
    const ending = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'battleSkillEnd',
        timelineBlockFrames: 1,
        switchToBuffCast: {
          currentSkillTypes: ['battleSkill'],
          steps: [
            {
              kind: 'applyBuff',
              parameters: {
                buffs: [{ buffId: 'end-signal' }],
                targets: { kind: 'fixed', target: 'caster' },
              },
            },
          ],
        },
      }),
    );
    const ability = new AbilitySystemRuntime({ skills: [current.runtime, ending.runtime] });

    expect(ability.tryStartSkill(current.runtime.skillId)).toBe(true);
    expect(ability.tryStartSkill('battleSkillEnd')).toBe(true);

    expect(current.runtime.state).toBe('casting');
    expect(ending.runtime.state).toBe('ready');
    expect(ability.currentSkillId).toBe(current.runtime.skillId);
    expect(ending.operations.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'applyBuff',
        parameters: expect.objectContaining({ buffs: [{ buffId: 'end-signal' }] }),
      }),
      expect.objectContaining({
        skillCastInfo: expect.objectContaining({
          originSkillId: current.runtime.skillId,
          originSkillType: 'battleSkill',
        }),
      }),
      expect.anything(),
    );
  });

  it('SwitchToAddBuff can require the current skill to remain inside its native exclusive window', () => {
    const current = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'current',
        timelineBlockFrames: 101,
        exclusiveFrame: 10,
        scheduled: [{ startFrame: 100, steps: [] }],
      }),
    );
    const ending = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'ending',
        timelineBlockFrames: 1,
        switchToBuffCast: {
          currentSkillTypes: ['battleSkill'],
          requiresCurrentSkillNotInterruptible: true,
          steps: [],
        },
      }),
    );
    expect(current.runtime.tryStart()).toBe(true);
    const input = () => ({
      skillType: current.runtime.skillType,
      skillCastInfo: current.runtime.skillCastInfo!,
      canInterrupt: current.runtime.canInterrupt === true,
    });

    expect(ending.runtime.trySwitchToBuffCast(input())).toBe(true);
    expect(() => ending.runtime.trySwitchToBuffCast({ ...input(), skillType: undefined })).toThrow(
      'SwitchToBuffCast player-type condition requires the current skill player type',
    );
    current.advanceFrames(11);
    expect(ending.runtime.trySwitchToBuffCast(input())).toBe(false);
  });

  it('未比较玩家分类的旁路保留原生技能的不可打断判断', () => {
    const current = createBattleSkillRuntime(300);
    const ending = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'ending',
        timelineBlockFrames: 1,
        switchToBuffCast: {
          requiresCurrentSkillNotInterruptible: true,
          steps: [],
        },
      }),
    );
    expect(current.runtime.tryStart()).toBe(true);
    const input = {
      skillType: undefined,
      skillCastInfo: current.runtime.skillCastInfo!,
      canInterrupt: false,
    };
    expect(ending.runtime.trySwitchToBuffCast(input)).toBe(true);
    expect(ending.runtime.trySwitchToBuffCast({ ...input, canInterrupt: true })).toBe(false);
  });

  it('afterCastStart 在初值恢复和 SkillStarted 后、费用及第零帧动作前，只消费一次', () => {
    const fixture = createBattleSkillRuntime(
      300,
      0,
      undefined,
      defineSkillFixture({
        key: 'probe',
        blackboard: { local: 0 },
        timelineBlockFrames: 1,
        scheduled: [
          {
            startFrame: 0,
            steps: [
              {
                kind: 'dealDamage',
                parameters: {
                  damageType: 'nature',
                  attackScale: { kind: 'valueNode', nodeId: 'test_data_1' },
                  tags: ['normalSkill'],
                },
              },
            ],
          },
        ],

        dataNodes: {
          test_data_1: { type: 'number', expression: { kind: 'blackboard', key: 'local' } },
        },
      }),
    );
    const observed: number[] = [];
    vi.mocked(fixture.operations.execute).mockImplementation((_step, context) => {
      observed.push(context!.blackboard.getNumber('local')!);
      return true;
    });
    const callback = {
      trigger: [{ kind: 'enemy' as const, enemyId: 'enemy' }],
      assignPairs: { local: 4 },
    };
    fixture.runtime.prepareCastInput({ afterCastStart: callback });
    fixture.runtime.tryStart();
    expect(observed).toEqual([4]);
    expect(() => fixture.runtime.prepareCastInput({ afterCastStart: callback })).toThrow(
      'already casting',
    );
    fixture.advanceFrames(1);
    fixture.runtime.tryStart();
    expect(observed).toEqual([4, 0]);
  });

  it('keeps attachments on the addressed runtime while another skill is casting', () => {
    const previous = createBattleSkillRuntime(300).runtime;
    const next = createBattleSkillRuntime(300).runtime;
    const oldBuff = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: vi.fn(() => true),
    };
    const newBuff = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: vi.fn(() => true),
    };
    previous.prepareCastInput({ skillCastId: 10 });
    previous.tryStart();
    previous.attachBuffToCast(10, oldBuff);
    next.prepareCastInput({ skillCastId: 11 });
    next.attachBuffToCast(11, newBuff);
    previous.interrupt('castNextSkill');
    expect(oldBuff.finish).toHaveBeenCalledExactlyOnceWith('other', null);
    expect(newBuff.finish).not.toHaveBeenCalled();
    next.tryStart();
    next.end();
    expect(newBuff.finish).toHaveBeenCalledExactlyOnceWith('other', null);
  });
  it.each(['natural', 'interrupt', 'default'] as const)(
    'ends attached Buffs once, in order, before the %s skill-end event',
    mode => {
      const order: string[] = [];
      const fixture = createBattleSkillRuntime(
        300,
        undefined,
        undefined,
        defineSkillFixture({ key: 'attached', timelineBlockFrames: 0 }),
        () => order.push('skillEnd'),
      );
      const first = {
        isRecycled: false,
        reference: createTestBuffReference(),
        finish: vi.fn(() => {
          order.push('first');
          return true;
        }),
      };
      const alreadyFinished = {
        isRecycled: false,
        reference: createTestBuffReference(),
        finish: vi.fn(() => {
          order.push('second');
          return false;
        }),
      };
      fixture.runtime.prepareCastInput({ skillCastId: 10 });
      fixture.runtime.attachBuffToCast(10, first);
      fixture.runtime.attachBuffToCast(10, first);
      fixture.runtime.tryStart();
      fixture.runtime.attachBuffToCast(10, alreadyFinished);
      if (mode === 'natural') fixture.runtime.advanceFrame();
      else fixture.runtime.interrupt(mode === 'default' ? 'default' : 'castNextSkill');
      expect(order).toEqual(['first', 'second', 'skillEnd']);
      expect(first.finish).toHaveBeenCalledExactlyOnceWith('other', null);
      expect(alreadyFinished.finish).toHaveBeenCalledExactlyOnceWith('other', null);
      fixture.runtime.end();
      fixture.runtime.prepareCastInput({ skillCastId: 11 });
      expect(() => fixture.runtime.attachBuffToCast(10, first)).toThrow('stale skill cast context');
      fixture.runtime.tryStart();
      fixture.runtime.end();
      expect(first.finish).toHaveBeenCalledOnce();
      expect(order).toEqual(['first', 'second', 'skillEnd', 'skillEnd']);
    },
  );

  it.each(['natural', 'interrupt'] as const)(
    'snapshots attached Buffs before %s timeline cleanup',
    mode => {
      const fixture = createBattleSkillRuntime(
        300,
        undefined,
        undefined,
        defineSkillFixture({
          key: 'attachment-snapshot',
          timelineBlockFrames: 10,
          naturalDurationFrames: 1,
          scheduled: [
            {
              startFrame: 0,
              endFrame: 10,
              steps: [
                {
                  kind: 'triggerCustomAbilityEvent',
                  parameters: { eventName: 'active', eventParam: 0, target: 'caster' as const },
                },
              ],
            },
          ],
        }),
      );
      const addedDuringEnd = {
        isRecycled: false,
        reference: createTestBuffReference(),
        finish: vi.fn(() => true),
      };
      const addedDuringBuffFinish = {
        isRecycled: false,
        reference: createTestBuffReference(),
        finish: vi.fn(() => true),
      };
      const original = {
        isRecycled: false,
        reference: createTestBuffReference(),
        finish: vi.fn(() => {
          fixture.runtime.attachInheritedBuff(addedDuringBuffFinish);
          return true;
        }),
      };
      fixture.operations.end = vi.fn(() => fixture.runtime.attachInheritedBuff(addedDuringEnd));
      fixture.runtime.tryStart();
      fixture.runtime.attachInheritedBuff(original);
      if (mode === 'natural') fixture.runtime.advanceFrame();
      else fixture.runtime.interrupt('castNextSkill');
      expect(original.finish).toHaveBeenCalledExactlyOnceWith('other', null);
      expect(addedDuringEnd.finish).not.toHaveBeenCalled();
      expect(addedDuringBuffFinish.finish).not.toHaveBeenCalled();
      // 新增实例仍在宿主列表中，不被 clear() 丢失；下一次结束快照会包含它们。
      fixture.runtime.tryStart();
      fixture.runtime.end();
      expect(addedDuringEnd.finish).toHaveBeenCalledOnce();
      expect(addedDuringBuffFinish.finish).toHaveBeenCalledOnce();
      expect(original.finish).toHaveBeenCalledOnce();
    },
  );

  it('清理每个附属引用时重新检查有效性，前一个回调可回收后一个实例', () => {
    const fixture = createBattleSkillRuntime(300);
    const later = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: vi.fn(() => true),
    };
    const first = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: vi.fn(() => {
        later.isRecycled = true;
        return true;
      }),
    };
    fixture.runtime.tryStart();
    fixture.runtime.attachInheritedBuff(first);
    fixture.runtime.attachInheritedBuff(later);
    fixture.runtime.end();
    expect(first.finish).toHaveBeenCalledOnce();
    expect(later.finish).not.toHaveBeenCalled();
    expect(fixture.runtime.runtimeState.execution.attachedBuffs.size).toBe(0);
  });

  it.each(['markCurrentSkillCanDash', 'markCurrentSkillCanInterrupt'] as const)(
    '%s 标记归属当前施放、进入切面并在重放时重置',
    kind => {
      const fixture = createBattleSkillRuntime(
        300,
        undefined,
        undefined,
        defineSkillFixture({
          key: 'mark-can-dash',
          timelineBlockFrames: 10,
          naturalDurationFrames: 20,
          exclusiveFrame: 100,
          scheduled: [{ startFrame: 1, steps: [{ kind, parameters: {} }] }],
        }),
      );

      fixture.runtime.tryStart();
      expect(fixture.runtime.canInterrupt).toBe(false);
      expect(fixture.runtime.canDash).toBe(false);

      fixture.advanceFrames(1);

      expect(fixture.runtime.canInterrupt).toBe(kind === 'markCurrentSkillCanInterrupt');
      expect(fixture.runtime.canDash).toBe(true);
      expect(
        structuredClone(fixture.runtime.runtimeState)[
          kind === 'markCurrentSkillCanDash' ? 'markedCanDash' : 'markedCanInterrupt'
        ],
      ).toBe(true);

      fixture.runtime.interrupt('dash');
      fixture.runtime.tryStart();
      expect(fixture.runtime.canDash).toBe(false);
      expect(fixture.runtime.canInterrupt).toBe(false);
    },
  );

  it('chr_0032_lizhiyan 终结技按原生第 48 帧开放闪避', () => {
    const chainHasDashMark = (entry: string | null): boolean => {
      for (let nodeId = entry; nodeId !== null;) {
        const node = arcaneUltimate.actionGraph.main.nodes[nodeId]!;
        if (node.action.kind === 'markCurrentSkillCanDash') return true;
        nodeId = node.next;
      }
      return false;
    };
    const markWindow = arcaneUltimate.scheduledSequences.find(item =>
      chainHasDashMark(item.sequence.$sequence),
    );
    expect(markWindow?.startFrame).toBe(48);
    const fixture = createBattleSkillRuntime(300, undefined, undefined, {
      ...arcaneUltimate,
      scheduledSequences: markWindow === undefined ? [] : [markWindow],
    });
    fixture.runtime.prepareCastInput({ forceTimelinePayment: true });
    fixture.runtime.tryStart();

    fixture.advanceFrames(47);
    expect(fixture.runtime.canDash).toBe(false);

    fixture.advanceFrames(1);
    expect(fixture.runtime.canDash).toBe(true);
    expect(fixture.runtime.canInterrupt).toBe(false);
  });

  it('keeps equal local Buff numbers on different owners distinct', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({ key: 'attachment-owner-identity', timelineBlockFrames: 0 }),
    );
    const first = {
      isRecycled: false,
      reference: { ownerId: 'first', instanceId: 1 },
      finish: vi.fn(() => true),
    };
    const second = {
      isRecycled: false,
      reference: { ownerId: 'second', instanceId: 1 },
      finish: vi.fn(() => true),
    };
    fixture.runtime.tryStart();
    fixture.runtime.attachInheritedBuff(first);
    fixture.runtime.attachInheritedBuff(second);
    fixture.runtime.attachInheritedBuff(first);
    fixture.runtime.end();
    expect(first.finish).toHaveBeenCalledOnce();
    expect(second.finish).toHaveBeenCalledOnce();
  });

  it('does not infer a CastSkillContext for the paid-cost event from its source identity', () => {
    const onCost = vi.fn((event: AbilitySkillPayload) => {
      expect(event.attachBuffToCurrentSkill).toBeUndefined();
    });
    const { runtime } = createBattleSkillRuntime(300, 0, undefined, undefined, undefined, onCost);
    runtime.tryStart();
    expect(onCost).toHaveBeenCalledOnce();
    runtime.end();
  });
  it('publishes skillEnd after both natural completion and interruption', () => {
    const natural = vi.fn();
    const naturalFixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({ key: 'natural-end', timelineBlockFrames: 0 }),
      natural,
    );
    naturalFixture.runtime.tryStart();
    naturalFixture.runtime.advanceFrame();
    expect(natural).toHaveBeenCalledOnce();
    expect(natural).toHaveBeenCalledWith(expect.objectContaining({ skillId: 'natural-end' }));

    const interrupted = vi.fn();
    const interruptedFixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'interrupted-end',
        timelineBlockFrames: 10,
        scheduled: [{ startFrame: 0, endFrame: 10, steps: [] }],
      }),
      interrupted,
    );
    interruptedFixture.runtime.tryStart();
    interruptedFixture.runtime.interrupt('castNextSkill');
    expect(interrupted).toHaveBeenCalledOnce();
    expect(interrupted).toHaveBeenCalledWith(
      expect.objectContaining({ skillId: 'interrupted-end' }),
    );
  });

  it('uses native natural duration instead of the last retained combat action', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'native-duration',
        timelineBlockFrames: 2,
        naturalDurationFrames: 5,
        scheduled: [{ startFrame: 0, steps: [] }],
      }),
    );

    fixture.runtime.tryStart();
    fixture.advanceFrames(4);
    expect(fixture.runtime.state).toBe('casting');
    fixture.advanceFrames(1);
    expect(fixture.runtime.state).toBe('ended');
    expect(fixture.runtime.passedFrames).toBe(5);
  });

  it('keeps the current combo segment alive until the next independent input window', () => {
    const first = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'native.enhancedAttack1',
        skillType: 'basicAttack',
        timelineBlockFrames: 22,
        naturalDurationFrames: 160,
        exclusiveFrame: 135,
        scheduled: [
          {
            startFrame: 0,
            endFrame: 60,
            steps: [
              {
                kind: 'overrideBasicAttackMapping',
                parameters: { priority: 'skill', skillIds: ['native.enhancedAttack2'] },
              },
            ],
          },
          {
            startFrame: 22,
            endFrame: 60,
            steps: [
              {
                kind: 'reachSkillOperableBoundary',
                parameters: { skillIds: ['native.enhancedAttack2'] },
              },
            ],
          },
        ],
      }),
    );
    const second = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'native.enhancedAttack2',
        skillType: 'basicAttack',
        timelineBlockFrames: 27,
        naturalDurationFrames: 155,
        exclusiveFrame: 120,
      }),
    );
    const ability = new AbilitySystemRuntime({
      skills: [first.runtime, second.runtime],
      playerActionRoutes: {
        basicAttack: {
          kind: 'basicAttack',
          skillKeys: ['native.enhancedAttack1', 'native.enhancedAttack2'],
          defaultSkillKey: 'native.enhancedAttack1',
        },
      },
      playerActionModes: [
        {
          modeId: 'enhancedMode',
          modeLayer: 'enhancedMode',
          defaultEnabled: true,
          normalAttackSkillKeys: ['native.enhancedAttack1', 'native.enhancedAttack2'],
          commandMappings: {
            basicAttack: {
              skillId: 'native.enhancedAttack1',
            },
          },
        },
      ],
    });

    expect(ability.tryStartSkill('native.enhancedAttack1')).toBe(true);
    for (let frame = 0; frame < 22; frame++) {
      first.clock.advanceFrame();
      second.clock.advanceFrame();
      ability.advanceFrame();
    }

    expect(first.runtime.state).toBe('casting');
    expect(ability.resolvePlayerInputSkill('native.enhancedAttack2', 'basicAttack')).toEqual({
      status: 'matched',
      actualSkillKey: 'native.enhancedAttack2',
    });
    expect(ability.evaluatePlayerInputInterruption('native.enhancedAttack2')).toEqual({
      status: 'allowed',
    });
  });

  it('输入映射与接续窗口恢复后保持登记顺序，结束和再次施放不残留', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'native.input-windows',
        timelineBlockFrames: 10,
        naturalDurationFrames: 20,
        exclusiveFrame: 15,
        scheduled: [
          {
            startFrame: 1,
            endFrame: 3,
            steps: [
              {
                kind: 'overrideBasicAttackMapping',
                parameters: { priority: 'skill', skillIds: ['next'] },
              },
              { kind: 'reachSkillOperableBoundary', parameters: { skillIds: ['next'] } },
            ],
          },
          {
            startFrame: 2,
            endFrame: 5,
            steps: [
              {
                kind: 'overrideBasicAttackMapping',
                parameters: { priority: 'skill', skillIds: ['later'] },
              },
              { kind: 'reachSkillOperableBoundary', parameters: { skillIds: ['next'] } },
            ],
          },
        ],
      }),
    );
    fixture.runtime.tryStart();
    expect(fixture.runtime.basicAttackMappings.size).toBe(0);
    expect(fixture.runtime.activeAllowedNextSkillIds).toEqual([]);
    fixture.advanceFrames(2);
    expect(fixture.runtime.activeAllowedNextSkillIds).toEqual(['next', 'next']);
    expect(fixture.runtime.basicAttackMappings.values().next().value?.skillId).toBe('next');
    const restored = new SkillRuntime(
      fixture.compiledProgram,
      {
        clock: new CombatClock(),
        resources: null,
        receipt: new CombatReceiptCollector(),
        allocateSkillCastId: () => 2,
        createOperations: () =>
          testCombatOperations(
            {
              skillSlots: createSkillSlotExecutor({
                skillSlots: { change: () => 'before' },
              }),
            },
            fixture.operations,
          ),
      },
      {
        state: structuredClone(fixture.runtime.runtimeState),
        resolveAttachedBuff: () => undefined,
      },
    );
    expect(restored.basicAttackMappings.values().next().value?.skillId).toBe('next');
    restored.advanceFrame();
    restored.advanceFrame();
    expect(restored.basicAttackMappings.values().next().value?.skillId).toBe('later');
    expect(restored.activeAllowedNextSkillIds).toEqual(['next']);
    restored.interrupt('default');
    expect(restored.basicAttackMappings.size).toBe(0);
    expect(restored.activeAllowedNextSkillIds).toEqual([]);
    fixture.advanceFrames(2);
    expect(fixture.runtime.activeAllowedNextSkillIds).toEqual(['next']);
    expect(fixture.runtime.basicAttackMappings.values().next().value?.skillId).toBe('later');
    fixture.runtime.interrupt('castNextSkill');
    expect(fixture.runtime.activeAllowedNextSkillIds).toEqual([]);
    fixture.runtime.tryStart();
    expect(fixture.runtime.basicAttackMappings.size).toBe(0);
    expect(fixture.runtime.activeAllowedNextSkillIds).toEqual([]);
    fixture.advanceFrames(2);
    expect(fixture.runtime.activeAllowedNextSkillIds).toEqual(['next', 'next']);
    fixture.advanceFrames(4);
    expect(fixture.runtime.activeAllowedNextSkillIds).toEqual([]);
  });

  it('exposes the native rounded local execute frame to timeline actions', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'local-frame-fixture',
        timelineBlockFrames: 10,
        scheduled: [
          {
            startFrame: 0,
            endFrame: 10,
            steps: [
              {
                kind: 'repeatEachTick',
                parameters: {},
                body: { $sequence: null },
              },
            ],
          },
        ],
      }),
    );

    fixture.runtime.tryStart();
    fixture.runtime.advance(1 / 60, 0);
    expect(fixture.runtime.operationContext.getCurrentTimelineFrame?.()).toBe(0);

    fixture.runtime.advance(1 / 30, 0);
    expect(fixture.runtime.passedFrames).toBe(1.5);
    expect(fixture.runtime.operationContext.getCurrentTimelineFrame?.()).toBe(2);
  });

  it('时间轴跳转改写本次释放的局部帧并跳过中间调度项', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'timeline-jump-fixture',
        timelineBlockFrames: 6,
        scheduled: [
          {
            startFrame: 1,
            endFrame: 2,
            steps: [
              {
                kind: 'jumpTimeline',
                parameters: { destinationFrame: 5 },
                condition: { kind: 'constant', value: true },
              },
            ],
          },
          {
            startFrame: 3,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'skipped', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
          {
            startFrame: 5,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'destination', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
        ],
      }),
    );

    fixture.runtime.tryStart();
    fixture.advanceFrames(1);

    expect(fixture.runtime.passedFrames).toBe(5);
    expect(fixture.operations.execute).not.toHaveBeenCalled();
    expect(fixture.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillTimelineJumped',
        data: expect.objectContaining({ destinationFrame: 5 }),
      }),
    );

    fixture.advanceFrames(1);

    expect(fixture.operations.execute).toHaveBeenCalledTimes(1);
    expect(fixture.operations.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'triggerCustomAbilityEvent',
        parameters: expect.objectContaining({ eventName: 'destination' }),
      }),
      expect.anything(),
      expect.anything(),
    );
  });

  it('有效跳转推进自然结束计时，技能到期清理尚未到结束帧的动作', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'jump-natural-end',
        timelineBlockFrames: 10,
        naturalDurationFrames: 6,
        scheduled: [
          {
            startFrame: 0,
            endFrame: 10,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'active', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
          {
            startFrame: 1,
            endFrame: 2,
            steps: [
              {
                kind: 'jumpTimeline',
                parameters: { destinationFrame: 5 },
                condition: { kind: 'constant', value: true },
              },
            ],
          },
        ],
      }),
    );
    fixture.operations.end = vi.fn();
    fixture.runtime.tryStart();
    fixture.advanceFrames(1);
    expect(fixture.runtime.passedFrames).toBe(5);
    expect(fixture.receipt.entries.some(entry => entry.event === 'SkillEnded')).toBe(false);
    fixture.advanceFrames(1);
    expect(fixture.runtime.passedFrames).toBe(6);
    expect(fixture.receipt.entries.filter(entry => entry.event === 'SkillEnded')).toHaveLength(1);
    expect(fixture.operations.end).toHaveBeenCalledTimes(1);
  });

  it.each([
    { current: 6, destination: 5, expected: 6, jumped: false },
    { current: 5.0001, destination: 5, expected: 5, jumped: true },
  ])(
    '跳转下界由技能宿主管理：$current → $destination',
    ({ current, destination, expected, jumped }) => {
      const fixture = createBattleSkillRuntime(
        300,
        undefined,
        undefined,
        defineSkillFixture({
          key: 'jump-lower-bound',
          timelineBlockFrames: 20,
          naturalDurationFrames: 20,
        }),
      );
      fixture.runtime.tryStart();
      fixture.runtime.advance(current / 30, 0);
      expect(() =>
        fixture.runtime.operationContext.requestTimelineJump!(destination),
      ).not.toThrow();
      expect(fixture.runtime.passedFrames).toBeCloseTo(expected, 9);
      expect(fixture.receipt.entries.some(entry => entry.event === 'SkillTimelineJumped')).toBe(
        jumped,
      );
    },
  );

  it('越过自然时长同步清理并发布结束，不移动时间轴或执行跳转后的步骤', () => {
    const ended = vi.fn();
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'jump-past-end',
        timelineBlockFrames: 20,
        naturalDurationFrames: 5,
        scheduled: [
          {
            startFrame: 0,
            endFrame: 20,
            steps: [
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'active', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
          {
            startFrame: 1,
            endFrame: 2,
            steps: [
              {
                kind: 'jumpTimeline',
                parameters: { destinationFrame: 6 },
                condition: { kind: 'constant', value: true },
              },
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'unreachable', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
        ],
      }),
      ended,
    );
    fixture.operations.end = vi.fn(() => fixture.runtime.operationContext.requestTimelineJump!(3));
    ended.mockImplementation(() => fixture.runtime.operationContext.requestTimelineJump!(4));
    fixture.runtime.tryStart();
    fixture.advanceFrames(1);
    expect(fixture.runtime.state).toBe('ended');
    expect(fixture.runtime.passedFrames).toBe(1);
    expect(ended).toHaveBeenCalledTimes(1);
    expect(fixture.operations.end).toHaveBeenCalledTimes(1);
    expect(fixture.operations.execute).toHaveBeenCalledTimes(1);
    expect(fixture.receipt.entries.some(entry => entry.event === 'SkillTimelineJumped')).toBe(
      false,
    );
    fixture.advanceFrames(2);
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('只在调度区间内响应技能临时监听事件，并在中断时立即注销', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'listener-fixture',
        timelineBlockFrames: 4,
        scheduled: [
          {
            startFrame: 1,
            endFrame: 4,
            steps: [
              {
                kind: 'listenForCombatEvents',
                parameters: {
                  responses: [
                    {
                      key: 'normal-skill-hit',
                      event: { kind: 'damageTagHit', tag: 'normalSkill', scope: 'operator' },
                      condition: { kind: 'conditionNode', nodeId: 'test_data_1' },
                      sequence: { $sequence: 'respond-0' },
                    },
                  ],
                },
              },
            ],
          },
        ],
        extraNodes: {
          'respond-0': {
            action: {
              kind: 'triggerCustomAbilityEvent',
              parameters: { eventName: 'first', eventParam: 0, target: 'caster' as const },
            },
            next: 'respond-1',
          },
          'respond-1': {
            action: {
              kind: 'triggerCustomAbilityEvent',
              parameters: { eventName: 'second', eventParam: 0, target: 'caster' as const },
            },
            next: null,
          },
        },

        dataNodes: { test_data_1: { type: 'boolean', expression: { kind: 'combatActive' } } },
      }),
    );
    const emit = () =>
      fixture.emitOutputDamage({
        sourceId: 'perlica',
        tags: ['normalSkill'],
      });
    const evaluated: unknown[] = [];
    vi.mocked(fixture.operations.evaluate).mockImplementation((condition, context) => {
      // 公共响应退出后恢复同一草稿，须在调用中观察事件，不能检查 mock 保存的可变引用。
      evaluated.push([condition, { ...context }]);
      return true;
    });

    fixture.runtime.tryStart();
    emit();
    expect(fixture.operations.execute).not.toHaveBeenCalled();

    fixture.advanceFrames(1);
    emit();
    expect(evaluated).toContainEqual([
      { kind: 'combatActive' },
      expect.objectContaining({
        blackboard: fixture.runtime.operationContext.blackboard,
        event: expect.objectContaining({
          event: 'outputDamage',
          payload: expect.objectContaining({ sourceId: 'perlica', tags: ['normalSkill'] }),
        }),
      }),
    ]);
    expect(vi.mocked(fixture.operations.execute).mock.calls.map(call => call[0])).toMatchObject([
      {
        kind: 'triggerCustomAbilityEvent',
        parameters: { eventName: 'first', eventParam: 0, target: 'caster' as const },
      },
      {
        kind: 'triggerCustomAbilityEvent',
        parameters: { eventName: 'second', eventParam: 0, target: 'caster' as const },
      },
    ]);

    fixture.runtime.interrupt('castNextSkill');
    emit();
    expect(fixture.operations.execute).toHaveBeenCalledTimes(2);
  });

  it('只在事件响应条件通过时同步跳转宿主时间轴，并在区间结束后注销', () => {
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'listener-jump-fixture',
        timelineBlockFrames: 8,
        scheduled: [
          {
            startFrame: 1,
            endFrame: 8,
            steps: [
              {
                kind: 'listenForCombatEvents',
                parameters: {
                  responses: [
                    {
                      key: 'jump-on-buff',
                      event: { kind: 'buffApplied' },
                      sequence: { $sequence: 'jump-on-buff-guard' },
                    },
                  ],
                },
              },
            ],
          },
        ],
        extraNodes: {
          'jump-on-buff-guard': {
            action: {
              kind: 'conditional',
              parameters: {
                condition: { kind: 'conditionNode', nodeId: 'test_data_1' },
              },
              whenTrue: { $sequence: 'jump-on-buff-jump' },
            },
            next: null,
          },
          'jump-on-buff-jump': {
            action: {
              kind: 'jumpTimeline',
              parameters: { destinationFrame: 6 },
              condition: { kind: 'constant', value: true },
            },
            next: null,
          },
        },

        dataNodes: {
          test_data_1: {
            type: 'boolean',
            expression: {
              kind: 'buffIdStackCompare',
              target: { kind: 'fixed', target: 'caster' },
              compareZeroWhenTargetMissing: false,
              buffIds: ['buff.skill.end'],
              operator: 'greaterOrEqual',
              value: { kind: 'constant', value: 1 },
            },
          },
        },
      }),
    );

    fixture.runtime.tryStart();
    fixture.advanceFrames(1);
    vi.mocked(fixture.operations.evaluate).mockReturnValueOnce(false);
    fixture.emitAddedBuff({
      targetId: 'perlica',
      sourceId: 'enemy',
      buffId: 'buff.unrelated',
      buffTags: [],
    });
    expect(fixture.runtime.passedFrames).toBe(1);

    vi.mocked(fixture.operations.evaluate).mockReturnValueOnce(true);
    fixture.emitAddedBuff({
      targetId: 'perlica',
      sourceId: 'perlica',
      buffId: 'buff.skill.end',
      buffTags: [],
    });

    expect(fixture.runtime.passedFrames).toBe(6);
    expect(fixture.receipt.entries).toContainEqual(
      expect.objectContaining({
        event: 'SkillTimelineJumped',
        data: expect.objectContaining({ destinationFrame: 6 }),
      }),
    );

    fixture.advanceFrames(2);
    const evaluationCount = vi.mocked(fixture.operations.evaluate).mock.calls.length;
    fixture.emitAddedBuff({
      targetId: 'perlica',
      sourceId: 'perlica',
      buffId: 'buff.skill.end',
      buffTags: [],
    });
    expect(fixture.operations.evaluate).toHaveBeenCalledTimes(evaluationCount);
  });

  it('不同 DoOnce 调用各自执行一次，再次施放重置执行状态', () => {
    const onceBody = {
      kind: 'triggerCustomAbilityEvent',
      parameters: { eventName: 'executed', eventParam: 0, target: 'caster' as const },
    } as const satisfies ActionGraphStep;
    const onceStep = (body: string): ActionGraphStep => ({
      kind: 'once',
      parameters: {},
      body: { $sequence: body },
    });
    const fixture = createBattleSkillRuntime(
      300,
      undefined,
      undefined,
      defineSkillFixture({
        key: 'once-fixture',
        timelineBlockFrames: 2,
        scheduled: [
          {
            startFrame: 0,
            steps: [
              onceStep('once-body'),
              {
                kind: 'triggerCustomAbilityEvent',
                parameters: { eventName: 'continued', eventParam: 0, target: 'caster' as const },
              },
            ],
          },
          { startFrame: 1, steps: [onceStep('once-body')] },
        ],
        extraNodes: { 'once-body': { action: onceBody, next: null } },
      }),
    );
    vi.mocked(fixture.operations.execute).mockReturnValueOnce(false);

    fixture.runtime.tryStart();
    fixture.advanceFrames(1);
    expect(fixture.operations.execute).toHaveBeenCalledTimes(3);

    fixture.runtime.end();
    fixture.runtime.tryStart();
    expect(fixture.operations.execute).toHaveBeenCalledTimes(5);
  });

  it('为每个运行实例隔离动作黑板并在再次释放时重置', () => {
    const first = createBattleSkillRuntime(300);
    const second = createBattleSkillRuntime(300);

    first.runtime.operationContext.blackboard.assignDynamic('count', 2);
    expect(second.runtime.operationContext.blackboard.getNumber('count')).toBeUndefined();

    first.runtime.tryStart();
    expect(first.runtime.skillCastInfo).toEqual({
      skillCastId: 1,
      originSkillId: 'chr_0004_pelica_normal_skill',
      originSkillType: 'battleSkill',
      nonReturnedSpCost: 100,
    });
    first.runtime.operationContext.blackboard.assignDynamic('count', 3);
    first.runtime.end();
    first.runtime.tryStart();

    expect(first.runtime.operationContext.blackboard.getNumber('count')).toBeUndefined();
    expect(first.runtime.skillCastInfo.skillCastId).toBe(2);
  });

  it('applies frame-zero cost during the native initial tick', () => {
    const fixture = createBattleSkillRuntime(300);

    expect(fixture.runtime.tryStart()).toBe(true);
    expect(fixture.runtime.skillCastInfo.nonReturnedSpCost).toBe(100);

    expect(fixture.runtime.appliedCost).toBe(true);
    expect(fixture.resources.sp).toBe(200);
    expect(
      fixture.receipt.entries
        .filter(entry => ['SkillStarted', 'SpChanged', 'SkillCostApplied'].includes(entry.event))
        .map(entry => ({ event: entry.event, frame: entry.frame })),
    ).toEqual([
      { event: 'SkillStarted', frame: 0 },
      { event: 'SpChanged', frame: 0 },
      { event: 'SkillCostApplied', frame: 0 },
    ]);
  });

  it('原生延迟施法可跳过费用并完整继承来源施法身份', () => {
    const fixture = createBattleSkillRuntime(0);
    const inherited = {
      skillCastId: 41,
      originSkillId: 'ultimateSkill',
      originSkillTags: ['Skill/Source'],
      originSkillType: 'ultimate' as const,
      nonReturnedSpCost: 73,
    };

    fixture.runtime.prepareCastInput({
      skipApplyCost: true,
      inheritedSkillCastInfo: inherited,
    });

    expect(fixture.runtime.tryStart()).toBe(true);
    expect(fixture.resources.sp).toBe(0);
    expect(fixture.runtime.appliedCost).toBe(true);
    expect(fixture.runtime.skillCastInfo).toEqual(inherited);
    expect(fixture.receipt.entries.some(entry => entry.event === 'SpChanged')).toBe(false);
    expect(fixture.receipt.entries.some(entry => entry.event === 'SkillCostApplied')).toBe(false);
  });

  it.each([0, 3])('时间轴强制扣费在费用帧执行一次，余额不足仍记录完整消耗：%s', costFrame => {
    const fixture = createBattleSkillRuntime(0, costFrame);
    const ability = new AbilitySystemRuntime({ skills: [fixture.runtime] });
    expect(ability.tryStartTimelineSkill(fixture.runtime.skillId)).toBe(true);
    expect(fixture.resources.sp).toBe(costFrame === 0 ? -100 : 0);
    fixture.advanceFrames(costFrame + 1);
    const payments = fixture.receipt.entries.filter(e => e.event === 'SkillCostApplied');
    expect(payments).toHaveLength(1);
    expect(payments[0]).toMatchObject({
      frame: costFrame,
      data: { nonReturnedSpCost: 100 },
    });
    expect(
      fixture.receipt.entries.filter(e => e.event === 'SkillCostUnavailableAtPayment'),
    ).toMatchObject([{ frame: costFrame, data: { spCurrent: 0, spNeed: 100 } }]);
    expect(fixture.receipt.entries.some(e => e.event === 'SkillCostRejected')).toBe(false);
    expect(fixture.runtime.skillCastInfo.nonReturnedSpCost).toBe(100);
  });

  it.each([0, 20])('继承施法费用只被本次实际技力消耗覆盖：%s', cost => {
    const fixture = createBattleSkillRuntime(100, 0, undefined, {
      ...findPerlicaSkill('chr_0004_pelica_normal_skill'),
      costs: [{ resource: 'sp', value: cost }],
    });
    fixture.runtime.prepareCastInput({
      skipApplyCost: false,
      inheritedSkillCastInfo: {
        skillCastId: 41,
        originSkillId: 'origin',
        originSkillType: 'battleSkill',
        nonReturnedSpCost: 73,
      },
    });
    expect(fixture.runtime.tryStart()).toBe(true);
    expect(fixture.runtime.appliedCost).toBe(true);
    expect(fixture.resources.sp).toBe(100 - cost);
    expect(fixture.runtime.skillCastInfo.nonReturnedSpCost).toBe(cost || 73);
  });

  it('在费用成功应用后、同帧时间轴动作前同步发布费用事件', () => {
    const emitted = vi.fn();
    const fixture = createBattleSkillRuntime(
      300,
      0,
      undefined,
      defineSkillFixture({
        key: 'cost-event-order',
        costFrame: 0,
        costs: [{ resource: 'sp', value: 100 }],
        timelineBlockFrames: 1,
        scheduled: [
          {
            startFrame: 0,
            steps: [
              {
                kind: 'modifyActionValue',
                parameters: {
                  key: 'hit',
                  operation: 'assign',
                  value: { kind: 'constant', value: 1 },
                },
              },
            ],
          },
        ],
      }),
      undefined,
      payload => {
        expect(fixture.resources.sp).toBe(200);
        expect(fixture.operations.execute).not.toHaveBeenCalled();
        emitted(payload);
      },
    );

    fixture.runtime.tryStart();

    expect(emitted).toHaveBeenCalledOnce();
    expect(emitted).toHaveBeenCalledWith(
      expect.objectContaining({
        skillId: 'cost-event-order',
        skillCastId: 1,
      }),
    );
    expect(fixture.operations.execute).toHaveBeenCalledOnce();
  });

  it('费用失败时不发布费用事件', () => {
    const emitted = vi.fn();
    const fixture = createBattleSkillRuntime(
      99,
      0,
      undefined,
      findPerlicaSkill('chr_0004_pelica_normal_skill'),
      undefined,
      emitted,
    );

    fixture.runtime.tryStart();

    expect(emitted).not.toHaveBeenCalled();
  });

  it('updates the current skill-cast info only when delayed cost is actually paid', () => {
    const fixture = createBattleSkillRuntime(300, 3);

    fixture.runtime.tryStart();
    expect(fixture.runtime.skillCastInfo.nonReturnedSpCost).toBe(0);
    expect(fixture.resources.sp).toBe(300);

    fixture.advanceFrames(3);
    expect(fixture.runtime.skillCastInfo.nonReturnedSpCost).toBe(100);
    expect(fixture.resources.sp).toBe(200);
  });

  it('reports insufficient SP without preventing the scheduled skill simulation', () => {
    const fixture = createBattleSkillRuntime(99);

    expect(fixture.runtime.tryStart()).toBe(true);

    expect(fixture.runtime.state).toBe('casting');
    expect(fixture.resources.sp).toBe(99);
    expect(
      fixture.receipt.entries.find(entry => entry.event === 'SkillCostUnavailableAtStart')?.data,
    ).toMatchObject({ spNeed: 100, spCurrent: 99 });
    expect(
      fixture.receipt.entries.find(entry => entry.event === 'SkillCostRejected')?.data,
    ).toMatchObject({ spNeed: 100, spCurrent: 99 });
    expect(
      fixture.receipt.entries
        .filter(entry =>
          ['SkillCostUnavailableAtStart', 'SkillStarted', 'SkillCostRejected'].includes(
            entry.event,
          ),
        )
        .map(entry => entry.event),
    ).toEqual(['SkillCostUnavailableAtStart', 'SkillStarted', 'SkillCostRejected']);

    fixture.advanceFrames(13);
    expect(fixture.operations.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'dealDamage' }),
      expect.anything(),
      expect.anything(),
    );
    expect(
      fixture.receipt.entries.filter(entry => entry.event === 'SkillCostRejected'),
    ).toHaveLength(1);
  });

  it('continues the native timeline when shared resource is unavailable at the cost point', () => {
    const program = compileSkill({
      operatorId: 'perlica',
      skillGroupKey: 'battleSkill',
      skillType: 'battleSkill',
      skillLevel: 12,
      programs: skillPrograms,
      skill: { ...findPerlicaSkill('chr_0004_pelica_normal_skill'), costFrame: 3 },
    });
    const clock = new CombatClock();
    const resources = new CombatResources(
      createTestResources({
        sp: 100,
        spRecovery: { valuePerSecond: 10, pauseDuration: 1, pauseRemaining: 0 },
        normalSkillUltimateEnergy: { selfGainPerSp: 0.1, otherGainPerSp: 0.2 },
      }),
    );
    const receipt = new CombatReceiptCollector();
    const operations: CombatOperationExecutor = {
      execute: vi.fn(() => true),
      evaluate: vi.fn(() => true),
    };
    const runtime = new SkillRuntime(program, {
      clock,
      resources,
      receipt,
      createOperations: () => operations,
      allocateSkillCastId: () => 1,
    });
    expect(runtime.tryStart()).toBe(true);
    expect(resources.pay('other', [{ resource: 'sp', value: 100 }]).paid).toBe(true);

    advanceSkill(clock, runtime, 155);

    expect(runtime.appliedCost).toBe(false);
    // 扣费失败不阻止时间轴动作，技能仍在原生自然寿命结束。
    expect(runtime.state).toBe('ended');
    expect(operations.execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'dealDamage' }),
      expect.anything(),
      expect.anything(),
    );
    expect(receipt.entries.some(entry => entry.event === 'SkillCostRejected')).toBe(true);
    expect(receipt.entries.at(-1)?.event).toBe('SkillEnded');
  });

  it('refunds a reserved cooldown when interrupted before the recovered commit frame', () => {
    const fixture = createBattleSkillRuntime(300, 3, 10);

    fixture.runtime.tryStart();
    fixture.advanceFrames(2);
    fixture.runtime.interrupt('castNextSkill');

    expect(fixture.runtime.cooldown.ready).toBe(true);
    expect(fixture.receipt.entries.map(entry => entry.event)).toContain('SkillCooldownRefunded');
  });

  it('records an unavailable cooldown but still simulates the authored cast', () => {
    const fixture = createBattleSkillRuntime(300, 3, 10);

    fixture.runtime.tryStart();
    fixture.advanceFrames(3);
    fixture.runtime.interrupt('castNextSkill');
    expect(fixture.runtime.cooldown.remainingFrames).toBe(7);

    expect(fixture.runtime.tryStart()).toBe(true);
    expect(fixture.runtime.state).toBe('casting');
    expect(fixture.runtime.cooldown.remainingFrames).toBe(7);
    expect(fixture.receipt.entries.map(entry => entry.event)).toContain(
      'SkillCooldownUnavailableAtStart',
    );

    fixture.advanceFrames(7);
    expect(fixture.runtime.cooldown.ready).toBe(true);
    expect(fixture.receipt.entries.map(entry => entry.event)).toContain('SkillCooldownReady');
  });
});

it('技能定义标签经过编译进入施法事件和来源身份', () => {
  const definition = {
    ...defineSkillFixture({ key: 'tagged', timelineBlockFrames: 2, costFrame: 0, costs: [] }),
    skillTags: ['Skill/Test'],
  };
  const compiled = compileSkill({
    operatorId: 'operator',
    skillGroupKey: 'battleSkill',
    skillType: 'battleSkill',
    skill: definition,
    skillLevel: 1,
    programs: skillPrograms,
  });
  const emitted: AbilitySkillPayload[] = [];
  const runtime = new SkillRuntime(compiled, {
    clock: new CombatClock(),
    receipt: new CombatReceiptCollector(),
    resources: null,
    createOperations: () => ({ execute: () => true, evaluate: () => true }),
    allocateSkillCastId: () => 1,
    emitAfterSkillApplyCost: payload => emitted.push(payload),
  });
  expect(runtime.tryStart()).toBe(true);
  expect(runtime.skillCastInfo.originSkillTags).toEqual(['Skill/Test']);
  expect(emitted[0]?.skillTags).toEqual(['Skill/Test']);
});
