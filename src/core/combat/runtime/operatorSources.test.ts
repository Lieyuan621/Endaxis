import { expect, it, vi } from 'vitest';
import { chainEntry } from '../../../test/compiledGraphEntry';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { ActionBlackboardOperationExecutor } from '../actions/actionBlackboardOperationExecutor';
import { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import { OperatorSources, type OperatorSourceBindings } from './operatorSources';

const increase = chainEntry('increase', [
  {
    kind: 'modifyActionValue',
    parameters: { key: 'value', operation: 'add', value: { kind: 'constant', value: 1 } },
  },
]);

function bindings(operatorBlackboard = new ActionBlackboard()): OperatorSourceBindings {
  const blackboard = new ActionBlackboardOperationExecutor();
  return {
    operator: {
      operatorId: 'operator',
      entityBlackboard: operatorBlackboard,
      skills: [],
      equipmentContributions: [
        {
          source: { kind: 'weaponTrait', slug: 'weapon', traitKey: 'trait' },
          selectedLevel: 1,
          modifiers: [],
          eventHandlers: [],
          blackboard: { value: 3 },
          enableSequence: increase,
        },
      ],
      initializationPrograms: [
        { key: 'potential', initialBlackboard: { value: 1 }, sequence: increase },
        {
          key: 'equipment',
          equipmentContributionIndex: 0,
          enableSequence: increase,
          sequence: increase,
        },
      ],
      passivePrograms: [
        { key: 'passive', initialBlackboard: { value: 6 }, enableSequence: increase },
      ],
    },
    semanticEvents: new CombatSemanticEventRuntime(),
    createOperations: () => ({
      execute: (step, context, data) => {
        if (step.kind !== 'modifyActionValue') throw new Error('unexpected action');
        return blackboard.execute(step, context, data);
      },
      evaluate: () => true,
    }),
  };
}

function start() {
  const entry = bindings();
  const sources = new OperatorSources();
  const initialized = vi.fn(),
    enabled = vi.fn();
  sources.registerEvents([entry]);
  sources.start(initialized, enabled);
  const saved = structuredClone({
    blackboard: entry.operator.entityBlackboard.runtimeState,
    state: sources.stateFor('operator'),
  });
  sources.disposePassives();
  sources.disposeEquipment();
  return { ...saved, initialized, enabled };
}

it('直接养成、装备启用和常驻被动只在开局运行，恢复时绑定同一份装备黑板和序列状态', () => {
  const { state, blackboard, initialized, enabled } = start();
  expect(initialized.mock.calls).toEqual([
    ['operator', 'potential'],
    ['operator', 'equipment'],
  ]);
  expect(enabled.mock.calls).toEqual([['operator', 'passive']]);
  const restored = new OperatorSources();
  restored.restore(
    [bindings(ActionBlackboard.bindRuntimeState(blackboard))],
    new Map([['operator', state]]),
    () => undefined,
  );
  const after = restored.stateFor('operator');
  expect(after.initializations).toBe(state.initializations);
  expect(after.initializations.get('potential')!.blackboard.values.get('value')).toBe(2);
  const equipment = after.initializations.get('equipment')!;
  expect(equipment.blackboard).toBe(after.equipment!.contributions.get(0)!.blackboard);
  expect(equipment.blackboard.values.get('value')).toBe(5);
  expect(after.passives.get('passive')!.blackboard.values.get('value')).toBe(7);
  expect(after.passives.get('passive')!.blackboard.entity).toBe(blackboard);
  restored.disposePassives();
  restored.disposeEquipment();
});

it('恢复后只在所属被动停用时清理子 Buff，重复释放不会重复结束', () => {
  const { state, blackboard } = start();
  const child = { ownerId: 'operator', instanceId: 2 };
  state.passives.get('passive')!.host.childBuffs.push(child);
  const finish = vi.fn(() => true);
  const resolve = vi.fn((reference: typeof child) => ({ isRecycled: false, reference, finish }));
  const restored = new OperatorSources();
  restored.restore(
    [bindings(ActionBlackboard.bindRuntimeState(blackboard))],
    new Map([['operator', state]]),
    resolve,
  );
  expect(resolve).toHaveBeenCalledExactlyOnceWith(child);
  restored.disposeEquipment();
  expect(finish).not.toHaveBeenCalled();
  restored.disposePassives();
  restored.disposePassives();
  expect(finish).toHaveBeenCalledExactlyOnceWith('other', null);
});

it('装备子 Buff 绑定失败时，撤销已绑定的被动监听并释放该分支的宿主', () => {
  const { state, blackboard } = start();
  const passive = state.passives.get('passive')!.host;
  const equipment = state.equipment!.contributions.get(0)!.host;
  passive.childBuffs.push({ ownerId: 'operator', instanceId: 2 });
  equipment.childBuffs.push({ ownerId: 'operator', instanceId: 3 });
  const dispose = vi.fn();
  const finish = vi.fn(() => true);
  const restored = new OperatorSources();
  expect(() =>
    restored.restore(
      [bindings(ActionBlackboard.bindRuntimeState(blackboard))],
      new Map([['operator', state]]),
      reference =>
        reference.instanceId === 2
          ? { reference, isRecycled: false, finish, bindFinishedCallback: () => ({ dispose }) }
          : undefined,
    ),
  ).toThrow(/restored child Buff .* is missing/);
  expect(passive.disposed).toBe(true);
  expect(equipment.disposed).toBe(true);
  expect(dispose).toHaveBeenCalledOnce();
  expect(finish).toHaveBeenCalledExactlyOnceWith('other', null);
});
