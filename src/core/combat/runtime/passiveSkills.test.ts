import { expect, it, vi } from 'vitest';
import type { CompiledOperatorPassiveProgram } from '../../compiler/combatProgram';
import { AbilityEventDispatcher } from '../events/abilityEventDispatcher';
import type { AbilityEventPayloadMap } from '../events/combatAbilityEvent';
import type { AbilityEvent } from '../../../../packages/game-data-contract/src/abilityEvents';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import { PassiveSkills, type PassiveSkillBindings } from './passiveSkills';
import type { CombatOperationContext } from '../skills/skillRuntime';
import { chainEntry } from '../../../test/compiledGraphEntry';

const program: CompiledOperatorPassiveProgram = {
  key: 'passive',
  initialBlackboard: { count: 0 },
  enableSequence: chainEntry('passive-enable', [
    {
      kind: 'modifyActionValue',
      parameters: { key: 'count', operation: 'add', value: { kind: 'constant', value: 2 } },
    },
  ]),
  abilityEventResponses: [
    {
      event: 'abilityEntityFinished',
      priority: 0,
      sequence: chainEntry('passive-count', [
        {
          kind: 'modifyActionValue',
          parameters: {
            key: 'count',
            operation: 'add',
            value: { kind: 'constant', value: 1 },
          },
        },
      ]),
    },
  ],
};

function start(entityOwner = false) {
  const owner = entityOwner
    ? { entity: { kind: 'abilityEntity' as const, instanceId: 7 } }
    : { operatorId: 'operator' };
  const entityBlackboard = new ActionBlackboard({ shared: 1 });
  const dispatcher = new AbilityEventDispatcher<AbilityEvent, AbilityEventPayloadMap>();
  const skills = new PassiveSkills();
  const actions: CombatOperationContext[] = [];
  const options: PassiveSkillBindings = {
    owner,
    entityBlackboard,
    programs: [program],
    semanticEvents: new CombatSemanticEventRuntime(),
    createOperations: () => ({
      execute: (_step, context) => {
        actions.push({ ...context! });
        if (actions.length === 1)
          context?.addAbilityChildBuff?.({
            isRecycled: false,
            reference: { ownerId: 'enemy', instanceId: 4 },
            finish: () => true,
          });
        return true;
      },
      evaluate: () => true,
    }),
    register: (_id, event, priority, handle) =>
      dispatcher.registerAction(event, priority, published => handle(published)),
  };
  skills.start(options, () => {});
  const saved = structuredClone({
    blackboard: entityBlackboard.runtimeState,
    passives: skills.runtimeState,
    events: dispatcher.runtimeState,
  });
  const restoredEvents = new AbilityEventDispatcher<AbilityEvent, AbilityEventPayloadMap>(
    saved.events,
  );
  const bindings: PassiveSkillBindings = {
    ...options,
    entityBlackboard: ActionBlackboard.bindRuntimeState(saved.blackboard),
    register: (_id, event, _priority, handle, subscriptions) =>
      restoredEvents.bindSubscriptionFor(event, subscriptions![0]!, published => handle(published)),
  };
  return { skills, saved, actions, dispatcher, restoredEvents, bindings };
}

it.each([false, true])(
  '恢复被动时只接回事件、子 Buff 和黑板，不重放启用动作（能力实体 %s）',
  entityOwner => {
    const { skills, saved, actions, dispatcher, restoredEvents, bindings } = start(entityOwner);
    const restored = PassiveSkills.restore(bindings, saved.passives);
    const finish = vi.fn(() => true);
    restored.bindRestoredChildren(reference => ({ reference, isRecycled: false, finish }));
    expect(actions).toHaveLength(1);
    const id = entityOwner ? 'ability-entity:7' : 'operator';
    restoredEvents.dispatch(
      {
        event: 'abilityEntityFinished',
        payload: { sourceId: id, targetId: 'enemy', finishReason: 'other' },
      },
      [],
    );
    expect(actions).toHaveLength(2);
    const context = actions[1]!;
    expect(context.actionOwnerId).toBe(id);
    expect(context.actionSourceId).toBe(id);
    if ('entity' in bindings.owner) {
      expect(context.actionOwnerAbilityEntity).toEqual(bindings.owner.entity);
      expect(context.currentTarget).toEqual(bindings.owner.entity);
    }
    expect(context.blackboard.runtimeState).toBe(saved.passives.get(program.key)!.blackboard);
    expect(context.blackboard.runtimeState.entity).toBe(saved.blackboard);
    expect(saved.events.nextRegistrationId).toBe(dispatcher.runtimeState.nextRegistrationId);
    restored.dispose();
    expect(finish).toHaveBeenCalledExactlyOnceWith('other', null);
    skills.dispose();
  },
);

it('恢复启用序列失败时撤销本次已经绑定的订阅', () => {
  const { skills, saved, bindings } = start();
  const passive = saved.passives.get(program.key)!;
  passive.enableSequence = { ...passive.enableSequence!, entry: 'missing' };
  const dispose = vi.fn();
  expect(() =>
    PassiveSkills.restore(
      {
        ...bindings,
        register: (_id, _event, _priority, _handler, subscriptions) => ({
          subscriptions: subscriptions!,
          dispose,
        }),
      },
      saved.passives,
    ),
  ).toThrow(/checkpoint/);
  expect(dispose).toHaveBeenCalledOnce();
  skills.dispose();
});

it('被动的响应记录丢失时拒绝恢复，不重新注册一个新监听', () => {
  const { skills, saved, bindings } = start();
  saved.passives.get(program.key)!.responses.length = 0;
  const register = vi.fn(() => ({ dispose: vi.fn() }));
  expect(() => PassiveSkills.restore({ ...bindings, register }, saved.passives)).toThrow(
    /response state/,
  );
  expect(register).not.toHaveBeenCalled();
  skills.dispose();
});
