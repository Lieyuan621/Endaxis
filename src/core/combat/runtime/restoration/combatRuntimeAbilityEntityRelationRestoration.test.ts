import { TestBuffTarget } from '../../buffs/buffTestFixtures';
import { expect, it, vi } from 'vitest';
import type {
  CompiledAbilityEntityChildSkillProgram,
  CompiledGraphEntry,
  ResolvedAbilityEntityDefinition,
} from '../../../compiler/combatProgram';
import { createActionGraphCompilation } from '../../../compiler/compileActionGraph';
import type { ActionGraphStep } from '../../../../../packages/game-data-contract/src/actionGraph';
import { ProgramIndex } from '../programIndex';
import type { CombatOperatorProgram } from '../combatRuntimeProgram';
import type { BuffOperationTarget } from '../../buffs/buffOperationExecutor';
import { buffReferenceKey } from '../../buffs/buffReference';
import { CombatAttributeSet } from '../../attributes/combatAttributes';
import { CallbackSkillPrograms } from '../../abilities/callbackSkillPrograms';
import { AbilityEntityChildSkillRuntime } from '../../abilities/abilityEntityChildSkillRuntime';
import { CombatSemanticEventRuntime } from '../../events/combatSemanticEventRuntime';
import {
  bindRestoredCombatRuntimeAbilityEntityRelations,
  resolveRestoredAbilityEntityDefinition,
} from './combatRuntimeAbilityEntityRelationRestoration';
import { LogicalAbilityEntityRuntime } from '../../abilities/logicalAbilityEntityRuntime';
import { CombatClock } from '../../time/combatClock';
import { CombatReceiptCollector } from '../../receipt/combatReceipt';
import { createCallbackSkillHostFactory } from '../../abilities/callbackSkillHost';

const stepEntry = (revision: string, action: ActionGraphStep): CompiledGraphEntry => ({
  graph: createActionGraphCompilation(
    { nodes: { 'step-0': { action, next: null } } },
    1,
    revision,
  ).compileAll(),
  entry: 'step-0',
  callSite: revision,
});

const childProgram = {
  skillId: 'pulse',
  nativeSkillType: 'normalSkill',
  naturalDurationFrames: 30,
  castResource: {
    costFrame: 0,
    cooldownSeconds: 0,
    maxChargeTime: 1,
    cost: { resource: 'ultimateEnergy', value: 0, availabilityThreshold: 0 },
  },
  initialBlackboard: {},
  timelineActions: [
    {
      startFrame: 1,
      sequence: stepEntry('pulse-count', {
        kind: 'modifyActionValue',
        parameters: {
          key: 'count',
          operation: 'add',
          value: { kind: 'constant', value: 1 },
        },
      }),
    },
  ],
} satisfies CompiledAbilityEntityChildSkillProgram;

it('不继承施法来源的实体仍恢复创建时的定义，不选同名的另一份定义', () => {
  const programs = new ProgramIndex<ResolvedAbilityEntityDefinition>('ability entity definition');
  const selected: ResolvedAbilityEntityDefinition = {
    lifetime: { kind: 'infinite' },
    childSkill: childProgram,
  };
  const other: ResolvedAbilityEntityDefinition = {
    lifetime: { kind: 'infinite' },
    childSkill: { ...childProgram, skillId: 'other' },
  };
  const runtime = new LogicalAbilityEntityRuntime({});
  const entity = runtime.spawn({
    abilityEntityId: 'arrow',
    ownerId: 'operator',
    source: { kind: 'operator', operatorId: 'operator' },
    skillCastInfo: null,
    definitionProgramId: programs.register(selected),
    definition: { lifetime: { kind: 'infinite' } },
  });
  const state = structuredClone(runtime.runtimeState).instances.get(entity.instanceId)!;
  const operator = {
    operatorId: 'operator',
    skills: [],
    abilityEntityDefinitions: { arrow: other },
  } as CombatOperatorProgram;
  expect(resolveRestoredAbilityEntityDefinition(operator, state, programs)).toBe(selected);
  expect(state.skillCastInfo).toBeNull();
  expect(() => resolveRestoredAbilityEntityDefinition(operator, state)).toThrow(
    'program directory',
  );
  expect(() =>
    resolveRestoredAbilityEntityDefinition(
      operator,
      state,
      new ProgramIndex<ResolvedAbilityEntityDefinition>('ability entity definition'),
    ),
  ).toThrow('missing ability entity definition');
});

it('统一恢复能力实体子技能和直属子 Buff，且不重放子技能开始', () => {
  const clock = new CombatClock();
  const createCallbackSkillHost = vi.fn(
    createCallbackSkillHostFactory({
      clock,
      receipt: new CombatReceiptCollector(),
      definitionOperatorId: 'operator',
      allocateSkillCastId: () => 1,
    }),
  );
  const programs = new CallbackSkillPrograms();
  const programId = programs.register(childProgram);
  const original = new LogicalAbilityEntityRuntime({});
  const entity = original.spawn({
    abilityEntityId: 'orb',
    ownerId: 'operator',
    source: { kind: 'operator', operatorId: 'operator' },
    skillCastInfo: { skillCastId: 99, originSkillId: 'parent', nonReturnedSpCost: 0 },
    definition: {
      lifetime: { kind: 'infinite' },
      childSkill: { skillId: childProgram.skillId },
    },
  });
  const originalChild = new AbilityEntityChildSkillRuntime(childProgram, {
    createCallbackSkillHost,
    entity,
    entityBlackboard: original.entityBlackboard(entity),
    operations: { execute: () => true, evaluate: () => true },
    controller: original.read(entity),
    programId,
  });
  originalChild.start();
  original.runtimeState.instances
    .get(entity.instanceId)!
    .childSkills.push(originalChild.runtimeState);
  const reference = { ownerId: 'ability-entity:1', instanceId: 4 };
  original.addChildBuff(entity, { isRecycled: false, reference, finish: () => true });

  // 挂到施放上的 Buff 在子技能结束时回收，不属于实体的直属子 Buff。
  const attached = { ownerId: reference.ownerId, instanceId: 5 };
  originalChild.runtimeState.host.skill.execution.attachedBuffs.set(
    buffReferenceKey(attached),
    attached,
  );

  const restoredRuntime = new LogicalAbilityEntityRuntime({
    restoredState: structuredClone(original.runtimeState),
  });
  const finish = vi.fn(() => true);
  const finishAttached = vi.fn(() => true);
  const execute = vi.fn(() => true);
  const target = Object.assign(
    new TestBuffTarget(reference.ownerId, new CombatAttributeSet<string>()),
    {
      resolveHandle: (ref: typeof reference) => ({
        isRecycled: false,
        reference: ref,
        finish: ref.instanceId === attached.instanceId ? finishAttached : finish,
      }),
    },
  ) satisfies BuffOperationTarget;
  const entities = {
    runtime: restoredRuntime,
    targets: new Map([[reference.ownerId, target]]),
  };
  const relations = bindRestoredCombatRuntimeAbilityEntityRelations({
    foundation: { semanticEvents: new CombatSemanticEventRuntime() },
    entities,
    operators: new Map([
      [
        'operator',
        {
          operatorId: 'operator',
          skills: [],
          abilityEntityDefinitions: {
            orb: {
              lifetime: { kind: 'infinite' },
              childSkill: childProgram,
            },
          },
        },
      ],
    ]),
    childSkillPrograms: programs,
    createPassiveOperations: () => {
      throw new Error('fixture has no passives');
    },
    registerPassive: () => {
      throw new Error('fixture has no passive subscriptions');
    },
    createChildSkillBindings: ({ ownerId, entityId, program, origin }) => {
      expect(ownerId).toBe('operator');
      expect(entityId).toBe('orb');
      expect(program).toBe(childProgram);
      expect(origin).toBeUndefined();
      return { createCallbackSkillHost, operations: { execute, evaluate: () => true } };
    },
  });

  expect(execute).not.toHaveBeenCalled();
  // 实体继承了父技能，但这个独立子技能没有继承；恢复不能补上父来源。
  expect(createCallbackSkillHost.mock.lastCall?.[1].skillCastInfo).toBeUndefined();
  clock.advanceFrame();
  restoredRuntime.advanceFrame();
  expect(execute).toHaveBeenCalledOnce();
  // 切面中的施放沿用保存的输入。再次施放应读取控制器现在的目标。
  for (let frame = 1; frame <= childProgram.naturalDurationFrames; frame++) {
    clock.advanceFrame();
    restoredRuntime.advanceFrame();
  }
  expect(finishAttached).toHaveBeenCalledExactlyOnceWith('other', null);
  expect(finish).not.toHaveBeenCalled();
  const nextTarget = { kind: 'enemy', enemyId: 'second' } as const;
  restoredRuntime.setTarget(entity, nextTarget);
  restoredRuntime.startChildSkill(entity, childProgram.skillId, () => {
    throw new Error('restored child was not rebound');
  });
  const child = restoredRuntime.runtimeState.instances.get(entity.instanceId)!.childSkills[0]!;
  expect(child.host.skill.execution.inputTargets).toEqual([nextTarget]);
  restoredRuntime.finish(entity);
  expect(finish).toHaveBeenCalledExactlyOnceWith('other', null);
  relations.disposePassives();
});
