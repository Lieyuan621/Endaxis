import { graphBattle } from '../../../../src/application/simulation/testSupport/skillGraphFixture';

import type * as Contract from '../../../../packages/game-data-contract/src/equipment.ts';
import { extractDefinitionDataNodes } from '../../src/compiler/extractGraphDataNodes.ts';
/** 用实际装备宿主、事件分发和动作执行器验证运行入口的黑板初值裁剪。 */
import { describe, expect, it } from 'vitest';

import { finalizeGearSetDefinition } from '../../src/compiler/finalizeDefinitions.ts';
import type {
  ActionGraphNode,
  ActionGraphReference,
  ActionGraphStep,
  CombatCondition,
  GearSetDefinition,
} from '../../src/compiler/intermediateDefinitions.ts';

const literal = (value: number) => ({ kind: 'constant' as const, value });
const board = (key: string) => ({ kind: 'blackboard' as const, key });
const spend = (key: string): ActionGraphStep => ({
  kind: 'changeResource',
  parameters: {
    resource: 'sp',
    source: { kind: 'owner' },
    targets: { kind: 'owner' },
    amount: board(key),
  },
});
const gate = (key: string): CombatCondition => ({
  kind: 'actionValueCompare',
  left: board(key),
  operator: 'greater',
  right: literal(0),
});
const hit = { kind: 'damageTagHit', tag: 'normalSkill', scope: 'operator' } as const;

/** 定义内的平铺动作串链；控制动作体内引用同一节点表。 */
function chain(
  nodes: Record<string, ActionGraphNode>,
  prefix: string,
  actions: readonly ActionGraphStep[],
): ActionGraphReference {
  actions.forEach((action, index) => {
    nodes[`${prefix}-${index}`] = {
      action,
      next: index + 1 < actions.length ? `${prefix}-${index + 1}` : null,
    };
  });
  return { $sequence: actions.length === 0 ? null : `${prefix}-0` };
}

function executeContribution(definition: GearSetDefinition) {
  const gearSet = extractDefinitionDataNodes<Contract.GearSetDefinition>(definition);
  const battle = graphBattle(
    {
      nodes: {
        entry: {
          action: {
            kind: 'dealDamage',
            parameters: { damageType: 'physical', attackScale: 1, tags: ['normalSkill'] },
          },
          next: null,
        },
      },
    },
    { gearSet },
  );
  return battle
    .run()
    .receiptHistory.toArray()
    .filter(e => e.event === 'SpChanged')
    .map(e => e.data?.baseValue);
}

describe('有运行入口的装备贡献按键裁剪初值', () => {
  it('汇总启用、初始化及每个事件条件和序列；未触发入口仍保留所用键', () => {
    const nodes: Record<string, ActionGraphNode> = {};
    const input: GearSetDefinition = {
      slug: 'runtime_fixture',
      blackboard: {
        enable: 2,
        initialize: 3,
        firstGate: 1,
        firstValue: 4,
        secondGate: 0,
        secondValue: 5,
        unused: 99,
      },
      enableSequence: chain(nodes, 'enable', [spend('enable')]),
      initializationSequence: chain(nodes, 'initialize', [spend('initialize')]),
      eventHandlers: [
        {
          key: 'first',
          event: hit,
          condition: gate('firstGate'),
          sequence: chain(nodes, 'first', [spend('firstValue')]),
        },
        {
          key: 'second',
          event: hit,
          condition: gate('secondGate'),
          sequence: chain(nodes, 'second', [spend('secondValue')]),
        },
      ],
      actionGraph: { main: { nodes }, macros: {} },
    };
    const applied = finalizeGearSetDefinition(input);
    expect(Object.keys(applied.definition)).toEqual(Object.keys(input));
    expect(applied.report.equipmentValues[0]).toMatchObject({
      removedInitialKeys: ['unused'],
      retainedReason: 'runtime-value-access',
    });
    expect(Object.keys(applied.definition.blackboard ?? {})).toEqual([
      'enable',
      'initialize',
      'firstGate',
      'firstValue',
      'secondGate',
      'secondValue',
    ]);
    expect(executeContribution(input)).toEqual([2, 3, 4]);
    expect(executeContribution(applied.definition)).toEqual(executeContribution(input));
    const report = finalizeGearSetDefinition(input, 'report');
    expect(report.definition).toEqual(extractDefinitionDataNodes(input));
    expect(report.report.equipmentValues).toEqual(applied.report.equipmentValues);
    expect(finalizeGearSetDefinition(input, 'off').definition).toEqual(
      extractDefinitionDataNodes(input),
    );
  });

  it('先删除不可达分支，再删除只有该分支使用的初值；行为入口仍保留', () => {
    const nodes: Record<string, ActionGraphNode> = {};
    const body = chain(nodes, 'body', [
      {
        kind: 'modifyActionValue',
        parameters: { key: 'destination', operation: 'assign', value: board('source') },
      },
    ]);
    const input: GearSetDefinition = {
      slug: 'unreachable_fixture',
      blackboard: { source: 2, destination: 0 },
      initializationSequence: chain(nodes, 'init', [
        {
          kind: 'conditional',
          parameters: { condition: { kind: 'constant', value: false } },
          whenTrue: body,
        },
      ]),
      actionGraph: { main: { nodes }, macros: {} },
    };
    const result = finalizeGearSetDefinition(input);
    expect(result.definition.initializationSequence).toBeDefined();
    expect(result.report.after.steps).toBeLessThan(result.report.before.steps);
    expect(result.report.equipmentValues[0]?.removedInitialKeys).toEqual(['source', 'destination']);
    // 当前因 prune 把删除的 blackboard 以 undefined 重写回定义而失败（已记录为生产缺陷）。
    expect(Object.hasOwn(result.definition, 'blackboard')).toBe(false);
  });

  it('只有写入而没有显式后续读取的键也保留旧值，维持 epsilon 赋值结果', () => {
    const nodes: Record<string, ActionGraphNode> = {};
    const input: GearSetDefinition = {
      slug: 'epsilon_fixture',
      blackboard: { written: 3.000001, unused: 99 },
      initializationSequence: chain(nodes, 'init', [
        {
          kind: 'modifyActionValue',
          parameters: { key: 'written', operation: 'assign', value: literal(3) },
        },
      ]),
      actionGraph: { main: { nodes }, macros: {} },
    };
    const result = finalizeGearSetDefinition(input);
    expect(result.definition.blackboard).toEqual({ written: 3.000001 });
    const observe = (source: GearSetDefinition) =>
      executeContribution({
        ...source,
        eventHandlers: [{ key: 'read', event: hit, sequence: { $sequence: 'read' } }],
        actionGraph: {
          main: { nodes: { ...nodes, read: { action: spend('written'), next: null } } },
          macros: {},
        },
      });
    expect(observe(input)).toEqual([Math.fround(3.000001)]);
    expect(observe(result.definition)).toEqual(observe(input));
    expect(result.definition.initializationSequence).toEqual(input.initializationSequence);
  });

  it('Buff 同名初值属于独立实例，只保留施加时从装备板读取的赋值来源', () => {
    const nodes: Record<string, ActionGraphNode> = {};
    const input: GearSetDefinition = {
      slug: 'buff_fixture',
      blackboard: { duration: 99, transfer: 2 },
      buffDefinitions: {
        independent_buff: {
          stackingType: 'unlimited',
          blackboard: { duration: 7, received: 0 },
          durationSeconds: { blackboardKey: 'duration' },
        },
      },
      enableSequence: chain(nodes, 'enable', [
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'independent_buff',
                blackboardAssignments: { received: board('transfer') },
              },
            ],
            targets: { kind: 'fixed', target: 'caster' },
          },
        },
      ]),
      actionGraph: { main: { nodes }, macros: {} },
    };
    const result = finalizeGearSetDefinition(input);
    expect(result.definition.blackboard).toEqual({ transfer: 2 });
    expect(result.definition.buffDefinitions).toEqual(input.buffDefinitions);
    expect(result.definition.enableSequence).toEqual(input.enableSequence);
  });

  it('不删除现有写入或缺键读取，缺失输入的错误保持可见', () => {
    const nodes: Record<string, ActionGraphNode> = {};
    const input: GearSetDefinition = {
      slug: 'missing_fixture',
      blackboard: { destination: 0, unused: 99 },
      initializationSequence: chain(nodes, 'init', [
        {
          kind: 'modifyActionValue',
          parameters: { key: 'destination', operation: 'assign', value: board('missing') },
        },
      ]),
      actionGraph: { main: { nodes }, macros: {} },
    };
    const result = finalizeGearSetDefinition(input);
    expect(result.definition.blackboard).toEqual({ destination: 0 });
    expect(() => executeContribution(input)).toThrow(
      "action blackboard value 'missing' is missing",
    );
    expect(() => executeContribution(result.definition)).toThrow(
      "action blackboard value 'missing' is missing",
    );
  });
});
