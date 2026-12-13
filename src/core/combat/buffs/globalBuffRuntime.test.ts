import { CombatAttributeSet } from '../attributes/combatAttributes';
import { BuffDefinitionOperationTarget } from './buffDefinitionOperationTarget';
import { CombatBuffContainer } from './combatBuffs';
import { createOperationData, requireOperationState } from '../actions/operationStepData';
import { testCombatOperations } from '../../../test/combatOperations';
import { numberInput } from '../../../test/compiledGraphInputs';
import type { ActionGraphResourceDefinition } from '../../../../packages/game-data-contract/src/actionGraph';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import { describe, expect, it } from 'vitest';
import type {
  CompiledGlobalBuffDefinition,
  ResolvedSkillBuffDefinition,
} from '../../compiler/combatProgram';
import type { BuffApplicationRequest, BuffOperationTarget } from './buffOperationExecutor';
import { GlobalBuffOperationExecutor, GlobalBuffRuntime } from './globalBuffRuntime';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { createStateTestSession } from '../../../test/stateTestSession';
import {
  SharedSpGainModifierSet,
  SharedSpRecoveryModifierSet,
} from '../resources/sharedSpGainModifiers';

const childDefinition: ResolvedSkillBuffDefinition = { stackingType: 'unlimited' };
const definition: CompiledGlobalBuffDefinition = {
  stackingType: 'stack',
  maxStackCount: 2,
  durationSeconds: { blackboardKey: 'duration' },
  blackboard: { duration: 10, scale: 0 },
  children: [
    {
      buffId: 'child',
      blackboardAssignments: { imbue: numberInput({ kind: 'blackboard', key: 'scale' }) },
    },
  ],
};

function target(ownerId: string) {
  const requests: BuffApplicationRequest[] = [];
  const finished: string[] = [];
  const value = {
    ownerId,
    applyScoped(request: BuffApplicationRequest) {
      requests.push(request);
      return {
        isRecycled: false,
        reference: { ownerId, instanceId: requests.length },
        finish(reason: 'early' | 'absorbed' | 'other', source: unknown) {
          expect(source).toBeNull();
          finished.push(reason);
          return true;
        },
      };
    },
  } satisfies Pick<BuffOperationTarget, 'ownerId' | 'applyScoped'>;
  return { value, requests, finished };
}

describe('GlobalBuffRuntime', () => {
  it('子 Buff 提前回收后，父实例不把无效引用带入切面', () => {
    const party = new CombatBuffContainer('member', new CombatAttributeSet());
    const receiver = new BuffDefinitionOperationTarget(party, {
      get: () => undefined,
      compile: entry => ({ id: entry.id, stackingType: entry.stackingType }),
    });
    const runtime: GlobalBuffRuntime = new GlobalBuffRuntime(
      () => [receiver],
      () => childDefinition,
    );
    runtime.add({ id: 'global', definition, sourceId: 'member', blackboardValues: {} });
    const child = party.buffs[0]!;
    child.finish('lifetime', null);
    party.recycleFinishedBuffs();
    const saved = structuredClone(runtime.runtimeState);
    expect(saved.instances.get(1)!.children).toHaveLength(0);
    expect(runtime.getCount('global')).toBe(1);
  });
  it('子 Buff 启用时同步结束父实例，刚创建的子 Buff 不会遗留给下一帧', () => {
    const member = target('member');
    const next = target('next');
    const receiver: Pick<BuffOperationTarget, 'ownerId' | 'applyScoped'> = {
      ...member.value,
      applyScoped: request => {
        const handle = member.value.applyScoped(request);
        request.finishParentGlobalBuff!('early');
        return handle;
      },
    };
    const runtime = new GlobalBuffRuntime(
      () => [receiver, next.value],
      () => childDefinition,
    );
    runtime.add({ id: 'global', definition, sourceId: 'source', blackboardValues: {} });
    expect(runtime.getCount('global')).toBe(0);
    expect(member.finished).toEqual(['other']);
    expect(next.requests).toHaveLength(0);
  });
  it.each(['tick', 'finish'] as const)('同步创建的新全局层不参与本次%s', phase => {
    const member = target('member');
    const request = {
      id: 'global',
      definition,
      sourceId: 'source',
      blackboardValues: { duration: 1 },
    };
    const receiver = {
      ...member.value,
      applyScoped: (input: BuffApplicationRequest) => {
        const child = member.value.applyScoped(input)!;
        return {
          ...child,
          finish: (): boolean => {
            if (member.requests.length === 1) runtime.add(request);
            return child.finish('other', null);
          },
        };
      },
    };
    const runtime: GlobalBuffRuntime = new GlobalBuffRuntime(
      () => [receiver],
      () => childDefinition,
    );
    runtime.add(request);
    if (phase === 'tick') runtime.advance(1);
    else runtime.finishAllByIds(['global'], 'early');
    expect(runtime.getCount('global')).toBe(1);
    runtime.advance(1);
    expect(runtime.getCount('global')).toBe(0);
    expect(member.finished).toEqual(['other', 'other']);
  });
  it('enemy 来源通过目标查询绑定当前敌人，无目标时不创建全局 Buff', () => {
    const member = target('member');
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
    );
    let enemyId: string | undefined = 'enemy:second';
    const executor = new GlobalBuffOperationExecutor({
      sourceId: 'operator',
      runtime,
      queryTargets: query => {
        expect(query).toEqual({ kind: 'fixed', target: 'enemy' });
        return enemyId === undefined ? [] : [{ kind: 'enemy', enemyId }];
      },
    });
    const step = {
      kind: 'createGlobalBuff' as const,
      parameters: {
        globalBuffId: 'from-enemy',
        source: 'enemy' as const,
        definition,
      },
    };
    expect(executor.execute(step, { blackboard: new ActionBlackboard() })).toBe(true);
    expect(member.requests[0]).toMatchObject({ sourceId: 'enemy:second' });
    enemyId = undefined;
    expect(executor.execute(step, { blackboard: new ActionBlackboard() })).toBe(false);
    expect(member.requests).toHaveLength(1);
  });
  it('keeps the contextual entity source separate from the definition owner', () => {
    const member = target('member');
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
    );
    const executor = new GlobalBuffOperationExecutor({
      sourceId: 'operator',
      runtime,
    });
    executor.execute(
      {
        kind: 'createGlobalBuff',
        parameters: {
          globalBuffId: 'from-entity',
          source: 'currentAbilityEntity',
          definition,
        },
      },
      {
        blackboard: new ActionBlackboard(),
        currentTarget: { kind: 'abilityEntity', instanceId: 17 },
      },
    );
    expect(member.requests).toHaveLength(1);
    expect(member.requests[0]).toMatchObject({
      sourceId: 'ability-entity:17',
      definitionOwnerId: 'operator',
    });
  });

  it('keeps action-owned instances separate even when steps have the same key', () => {
    const member = target('member');
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
    );
    const executor = new GlobalBuffOperationExecutor({
      sourceId: 'source',
      runtime,
    });
    const first = {
      kind: 'createGlobalBuff' as const,
      key: 'same',
      parameters: {
        globalBuffId: 'global',
        finishByAction: true,
        definition: { ...definition, stackingType: 'unlimited' as const },
      },
    };
    const actionA = createOperationData(first),
      actionB = createOperationData(first);
    const context = { blackboard: new ActionBlackboard() };
    executor.execute(first, context, actionA);
    executor.execute(first, context, actionB);
    expect(() => executor.execute(first, context, actionA)).toThrow('already active');
    const session = createStateTestSession(
      { actionA, actionB, global: runtime.runtimeState },
      () => undefined,
    );
    const copied = session.read();
    const held = [copied.actionA, copied.actionB].map(
      data => requireOperationState(data, first.kind).active,
    );
    expect(held).toEqual([[1], [2]]);
    expect([...copied.global.instances.keys()]).toEqual([1, 2]);
    executor.end(first, context, actionA);
    expect(member.finished).toEqual(['other']);
    executor.end(first, context, actionB);
    expect(member.finished).toEqual(['other', 'other']);
    executor.end(first, context, actionB);
    expect(member.finished).toEqual(['other', 'other']);
  });
  it('keeps an exact parent layer and removes every squad mirror through one child', () => {
    const first = target('first');
    const second = target('second');
    const runtime = new GlobalBuffRuntime(
      () => [first.value, second.value],
      (_source, id) => (id === 'child' ? childDefinition : undefined),
    );
    runtime.add({
      id: 'global',
      definition,
      sourceId: 'akekuri',
      blackboardValues: { duration: 15, scale: 0.3 },
    });
    expect(first.requests[0]).toMatchObject({
      sourceId: 'akekuri',
      blackboardValues: { imbue: 0.3 },
    });
    expect(second.requests[0]).toMatchObject({ blackboardValues: { imbue: 0.3 } });
    expect(first.requests[0]!.finishParentGlobalBuff?.('early')).toBe(true);
    expect(first.finished).toEqual(['other']);
    expect(second.finished).toEqual(['other']);
    expect(second.requests[0]!.finishParentGlobalBuff?.('early')).toBe(false);
  });

  it('evicts the first unfinished parent instance at the confirmed stack maximum', () => {
    const member = target('member');
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
    );
    for (const scale of [0.1, 0.2, 0.3]) {
      runtime.add({
        id: 'global',
        definition,
        sourceId: 'akekuri',
        blackboardValues: { scale },
      });
    }
    expect(member.finished).toEqual(['other']);
    expect(member.requests.map(request => request.blackboardValues.imbue)).toEqual([0.1, 0.2, 0.3]);
  });

  it('registers native shared-SP modifiers for the exact parent lifetime', () => {
    const member = target('member');
    const gainModifiers = new SharedSpGainModifierSet({ baseGainEfficiency: 1 });
    const recoveryModifiers = new SharedSpRecoveryModifierSet();
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
      gainModifiers,
      recoveryModifiers,
    );
    runtime.add({
      id: 'global',
      definition: {
        ...definition,
        durationSeconds: 1 / 30,
        sharedSpModifiers: [
          {
            attribute: 'spRecovery',
            operation: 'multiplier',
            value: numberInput({ kind: 'blackboard', key: 'scale' }),
            applyToReturnSpGain: true,
          },
          {
            attribute: 'gainEfficiency',
            operation: 'addition',
            value: { kind: 'constant', value: 0.2 },
            applyToReturnSpGain: false,
          },
        ],
      },
      sourceId: 'akekuri',
      blackboardValues: { scale: -0.5 },
    });

    expect(recoveryModifiers.resolve(10)).toBe(5);
    expect(gainModifiers.resolve('skill', 'gain').totalEfficiency).toBe(1.2);
    runtime.advance(0);
    expect(recoveryModifiers.resolve(10)).toBe(5);
    runtime.advance(1 / 60);
    expect(recoveryModifiers.resolve(10)).toBe(5);
    runtime.advance(1 / 60);
    expect(recoveryModifiers.resolve(10)).toBe(10);
    expect(gainModifiers.resolve('skill', 'gain').totalEfficiency).toBe(1);
    expect(member.finished).toEqual(['other']);
  });

  it('恢复父实例时接回既有子 Buff 和共享技力修正而不重新施加', () => {
    const member = target('member');
    const gainModifiers = new SharedSpGainModifierSet({ baseGainEfficiency: 1 });
    const recoveryModifiers = new SharedSpRecoveryModifierSet();
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
      gainModifiers,
      recoveryModifiers,
    );
    const restorableDefinition: CompiledGlobalBuffDefinition = {
      ...definition,
      durationSeconds: 1 / 30,
      sharedSpModifiers: [
        {
          attribute: 'gainEfficiency',
          operation: 'addition',
          value: { kind: 'constant', value: 0.2 },
          applyToReturnSpGain: false,
        },
      ],
    };
    runtime.add({
      id: 'global',
      definition: restorableDefinition,
      sourceId: 'akekuri',
      blackboardValues: {},
    });
    const copied = createStateTestSession(
      {
        global: runtime.runtimeState,
        gain: gainModifiers.runtimeState,
        recovery: recoveryModifiers.runtimeState,
      },
      () => undefined,
    ).read();
    const restoredGain = new SharedSpGainModifierSet({ baseGainEfficiency: 1 }, copied.gain);
    const restoredRecovery = new SharedSpRecoveryModifierSet(copied.recovery);
    const childFinished: string[] = [];
    const restored = new GlobalBuffRuntime(
      () => {
        throw new Error('restoration must not apply child Buffs');
      },
      () => childDefinition,
      restoredGain,
      restoredRecovery,
      copied.global,
    );

    restored.bindRestoredInstances(reference => ({
      isRecycled: false,
      reference,
      finish: reason => {
        childFinished.push(reason);
        return true;
      },
    }));

    expect(restoredGain.resolve('skill', 'gain').totalEfficiency).toBe(1.2);
    restored.advanceFrame();
    expect(childFinished).toEqual(['other']);
    expect(restoredGain.resolve('skill', 'gain').totalEfficiency).toBe(1);
    expect(runtime.getCount('global')).toBe(1);
  });

  it('恢复动作宿主后只结束当前分支的父实例', () => {
    const originalTarget = target('member');
    const originalRuntime = new GlobalBuffRuntime(
      () => [originalTarget.value],
      () => childDefinition,
    );
    const dependencies = {
      sourceId: 'source',
      sourceActionId: 'skill',
      runtime: originalRuntime,
    };
    const originalExecutor = new GlobalBuffOperationExecutor(dependencies);
    const step = {
      kind: 'createGlobalBuff' as const,
      key: 'restorable',
      parameters: {
        globalBuffId: 'global',
        finishByAction: true,
        definition: { ...definition, stackingType: 'unlimited' as const },
      },
    };
    const context = { blackboard: new ActionBlackboard() };
    const actions = createOperationData(step);
    originalExecutor.execute(step, context, actions);
    const copied = createStateTestSession(
      { global: originalRuntime.runtimeState, actions },
      () => undefined,
    ).read();
    const restoredChildFinishes: string[] = [];
    const restoredRuntime = new GlobalBuffRuntime(
      () => [],
      () => childDefinition,
      null,
      null,
      copied.global,
    );
    restoredRuntime.bindRestoredInstances(reference => ({
      isRecycled: false,
      reference,
      finish: reason => {
        restoredChildFinishes.push(reason);
        return true;
      },
    }));
    const restoredExecutor = new GlobalBuffOperationExecutor({
      ...dependencies,
      runtime: restoredRuntime,
    });

    restoredExecutor.end(step, context, copied.actions);

    expect(restoredRuntime.getCount('global')).toBe(0);
    expect(restoredChildFinishes).toEqual(['other']);
    expect(originalRuntime.getCount('global')).toBe(1);
  });

  it('finishes every active parent instance for each explicitly named GlobalBuff ID', () => {
    const member = target('member');
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
    );
    for (const id of ['first', 'first', 'second']) {
      runtime.add({ id, definition, sourceId: 'akekuri', blackboardValues: {} });
    }

    expect(runtime.finishAllByIds(['first'], 'other')).toBe(true);
    expect(member.finished).toEqual(['other', 'other']);
    expect(runtime.finishAllByIds(['first'], 'other')).toBe(false);
    expect(runtime.finishAllByIds(['second'], 'early')).toBe(true);
    expect(member.finished).toEqual(['other', 'other', 'other']);
  });

  it('routes battle-owned create and named finish steps through the same runtime directory', () => {
    const member = target('member');
    const recoveryModifiers = new SharedSpRecoveryModifierSet();
    const definitionSources: string[] = [];
    const runtime = new GlobalBuffRuntime(
      () => [member.value],
      (sourceId, buffId) => {
        definitionSources.push(`${sourceId}:${buffId}`);
        return childDefinition;
      },
      null,
      recoveryModifiers,
    );
    const executor = new GlobalBuffOperationExecutor({
      sourceId: 'akekuri',
      runtime,
    });
    const context = { blackboard: new ActionBlackboard({ ratio: -1 }) };

    expect(
      executor.execute(
        {
          kind: 'createGlobalBuff',
          parameters: {
            globalBuffId: 'recovery-stop',
            source: 'battle',
            blackboardAssignments: {
              ratio: numberInput({ kind: 'blackboard', key: 'ratio' }),
            },
            definition: {
              stackingType: 'unlimited',
              blackboard: { ratio: -0.1 },
              sharedSpModifiers: [
                {
                  attribute: 'spRecovery',
                  operation: 'multiplier',
                  value: numberInput({ kind: 'blackboard', key: 'ratio' }),
                  applyToReturnSpGain: true,
                },
              ],
              children: [{ buffId: 'icon', blackboardAssignments: {} }],
            },
          },
        },
        context,
      ),
    ).toBe(true);
    expect(definitionSources).toEqual(['akekuri:icon']);
    expect(member.requests[0]!.sourceId).toBe('battle');
    expect(member.requests[0]!.definitionOwnerId).toBe('akekuri');
    expect(recoveryModifiers.resolve(10)).toBe(0);

    expect(
      executor.execute({
        kind: 'finishGlobalBuffsById',
        parameters: { globalBuffIds: ['recovery-stop'], reason: 'other' },
      }),
    ).toBe(true);
    expect(recoveryModifiers.resolve(10)).toBe(10);
  });
});

it.each([false, true])(
  'macro GlobalBuff operands remain expressions on the local board; override=%s',
  override => {
    const member = target('member');
    const recovery = new SharedSpRecoveryModifierSet();
    const global = new GlobalBuffRuntime(
      () => [member.value],
      () => childDefinition,
      null,
      recovery,
    );
    const executor = testCombatOperations({
      globalBuffs: new GlobalBuffOperationExecutor({
        sourceId: 'owner',
        runtime: global,
      }),
    });
    const resource: ActionGraphResourceDefinition = {
      main: {
        nodes: {
          call: {
            action: {
              kind: 'callMacro',
              macroId: 'make',
              arguments: { amount: { kind: 'valueNode', nodeId: 'amount' } },
            },
            next: null,
          },
        },
        dataNodes: {
          shared: { type: 'boolean', expression: { kind: 'constant', value: true } },
          amount: { type: 'number', expression: { kind: 'blackboard', key: 'ratio' } },
        },
      },
      macros: {
        make: {
          parameters: ['amount'],
          entry: { $sequence: 'global' },
          graph: {
            nodes: {
              global: {
                action: {
                  kind: 'createGlobalBuff',
                  parameters: {
                    globalBuffId: 'global',
                    count: { kind: 'valueNode', nodeId: 'shared' },
                    ...(override
                      ? {
                          blackboardAssignments: {
                            ratio: { kind: 'valueNode' as const, nodeId: 'argument' },
                          },
                        }
                      : {}),
                    definition: {
                      stackingType: 'unlimited',
                      blackboard: { ratio: 3 },
                      durationSeconds: { blackboardKey: 'ratio' },
                      sharedSpModifiers: [
                        {
                          attribute: 'spRecovery',
                          operation: 'addition',
                          value: { kind: 'valueNode', nodeId: 'shared' },
                          applyToReturnSpGain: false,
                        },
                      ],
                      children: [
                        {
                          buffId: 'child',
                          blackboardAssignments: {
                            parameterValue: { kind: 'valueNode', nodeId: 'argument' },
                            sameNode: { kind: 'valueNode', nodeId: 'shared' },
                            fallback: { kind: 'valueNode', nodeId: 'fallback' },
                          },
                        },
                      ],
                    },
                  },
                },
                next: null,
              },
            },
            dataNodes: {
              shared: { type: 'number', expression: { kind: 'blackboard', key: 'ratio' } },
              argument: { type: 'number', expression: { kind: 'parameter', parameter: 'amount' } },
              fallback: {
                type: 'number',
                expression: { kind: 'blackboard', key: 'creatorOnly', fallback: 5 },
              },
            },
          },
        },
      },
    };
    const entry = createActionGraphCompilation(resource, 1, 'global-macro').compileEntry(
      { $sequence: 'call' },
      'start',
    );
    const creator = new ActionBlackboard(
      { ratio: 2, creatorOnly: 99 },
      new ActionBlackboard({ EntityBB_creator: 77 }),
    );
    const actions = new CombatActionSequenceRuntime(executor, { blackboard: creator });
    const running = actions.createSequence(entry);
    running.tryExecute();
    // count reads creator 2; each parameter/data-node expression reads local 3, or override 2.
    const local = override ? 2 : 3;
    expect(member.requests).toHaveLength(2);
    for (const request of member.requests)
      expect(request.blackboardValues).toEqual({
        parameterValue: local,
        sameNode: local,
        fallback: 5,
      });
    expect(global.getCount('global')).toBe(2);
    expect(recovery.resolve(10)).toBe(10 + local * 2);
    creator.assign({ ratio: 50, creatorOnly: 100 });
    const snapshot = structuredClone(running.runtimeState);
    actions.createSequence(entry, undefined, snapshot);
    expect(member.requests).toHaveLength(2);
    expect(recovery.resolve(10)).toBe(10 + local * 2);
  },
);

it('全局层数按父实例跨来源统计，叠层替换和恢复后仍从同一目录读取', () => {
  const a = target('a'),
    b = target('b');
  const runtime = new GlobalBuffRuntime(
    () => [a.value, b.value],
    () => childDefinition,
  );
  const executor = new GlobalBuffOperationExecutor({
    runtime,
    sourceId: 'source',
  });
  const board = new ActionBlackboard({ minimum: 2 });
  const condition = {
    kind: 'globalBuffCountCompare',
    globalBuffId: 'global',
    operator: 'greaterOrEqual',
    value: numberInput({ kind: 'blackboard', key: 'minimum' }),
  } as const;
  const context = { blackboard: board };
  expect(executor.evaluate(condition, context)).toBe(false);
  for (const sourceId of ['first', 'second', 'third'])
    runtime.add({ id: 'global', sourceId, definition, blackboardValues: {} });
  expect(runtime.getCount('global')).toBe(2);
  expect(a.requests.length + b.requests.length).toBe(6);
  expect(executor.evaluate(condition, context)).toBe(true);
  board.assign({ minimum: 3 });
  expect(executor.evaluate(condition, context)).toBe(false);
  const saved = createStateTestSession(runtime.runtimeState, () => undefined).read();
  const restored = new GlobalBuffRuntime(
    () => [],
    () => childDefinition,
    null,
    null,
    saved,
  );
  runtime.finishAllByIds(['global'], 'other');
  expect(runtime.getCount('global')).toBe(0);
  expect(restored.getCount('global')).toBe(2);
});
