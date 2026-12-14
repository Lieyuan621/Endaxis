import { testCombatOperations } from '../../../../src/test/combatOperations';
import { expect, it, vi } from 'vitest';
import type { ActionGraphDefinition } from '../../src/compiler/intermediateDefinitions';
import { extractGraphDataNodes } from '../../src/compiler/extractGraphDataNodes';
import { finalizeDefinitionResources } from '../../src/compiler/finalizeDefinitions';
import type { ActionGraphResourceDefinition } from '../../../../packages/game-data-contract/src/actionGraph';
import { createActionGraphCompilation } from '../../../../src/core/compiler/compileActionGraph';
import { ActionBlackboard } from '../../../../src/core/combat/actions/actionBlackboard';
import { ActionBlackboardOperationExecutor } from '../../../../src/core/combat/actions/actionBlackboardOperationExecutor';
import { ExplicitProbabilitySampleSource } from '../../../../src/core/combat/random/probabilitySampleSource';

it('原生条件中的行为保留为求值时调用，IfElse 只消费布尔输入', () => {
  const graph = extractGraphDataNodes({
    nodes: {
      branch: {
        action: {
          kind: 'ifElse',
          parameters: { alwaysNext: true },
          condition: { kind: 'checkActionResult', action: { $sequence: 'effect' } },
          whenTrue: { $sequence: null },
          whenFalse: { $sequence: null },
        },
        next: null,
      },
      effect: {
        action: {
          kind: 'modifyActionValue',
          parameters: {
            key: 'count',
            operation: 'add',
            value: { kind: 'constant', value: 1 },
          },
        },
        next: null,
      },
    },
  });
  const entry = createActionGraphCompilation(graph, 1).compileEntry(
    { $sequence: 'branch' },
    'test',
  );
  const branch = entry.graph.nodes.get('branch')!.action;
  if (branch.kind !== 'ifElse' || branch.condition.kind !== 'conditionNode')
    throw new Error('expected IfElse boolean input');
  expect(branch.condition.node.expression).toEqual({
    kind: 'checkActionResult',
    action: { $sequence: 'effect' },
  });
  expect(entry.graph.nodes.has('effect')).toBe(true);
});

it.each(['off', 'report'] as const)(
  '%s 模式仍生成数据节点；短路不抽样，多次消费读取各自当前状态',
  mode => {
    const source: ActionGraphDefinition = {
      nodes: {
        branch: {
          action: {
            kind: 'conditional',
            parameters: {
              condition: {
                kind: 'all',
                conditions: [
                  {
                    kind: 'actionValueCompare',
                    left: { kind: 'blackboard', key: 'count' },
                    operator: 'greater',
                    right: { kind: 'constant', value: 0 },
                  },
                  { kind: 'probability', probability: { kind: 'constant', value: 0.5 } },
                ],
              },
            },
            whenTrue: { $sequence: null },
          },
          next: null,
        },
      },
    };
    const repeatedSource = {
      ...source,
      nodes: { ...source.nodes, second: structuredClone(source.nodes.branch!) },
    };
    const graph = finalizeDefinitionResources<{ actionGraph: ActionGraphResourceDefinition }>(
      { actionGraph: { main: repeatedSource, macros: {} } },
      mode,
    ).value.actionGraph.main;
    const compilation = createActionGraphCompilation(graph, 1);
    const program = compilation.compileAll();
    const action = program.nodes.get('branch')!.action;
    if (action.kind !== 'conditional' || action.parameters.condition.kind !== 'conditionNode')
      throw new Error('expected a compiled condition reference');
    const condition = action.parameters.condition;
    const second = program.nodes.get('second')!.action;
    if (second.kind !== 'conditional') throw new Error('expected second condition');
    expect(
      Object.values(graph.dataNodes!).filter(
        node => node.type === 'number' && node.expression.kind === 'blackboard',
      ),
    ).toHaveLength(1);
    expect(condition.node).toBe(program.dataNodes[condition.nodeId]);
    expect(condition.node.expression.kind).toBe('all');
    if (condition.node.expression.kind !== 'all') throw new Error('expected all');
    expect(condition.node.expression.conditions.map(input => input.kind)).toEqual([
      'conditionNode',
      'conditionNode',
    ]);
    const samples = new ExplicitProbabilitySampleSource([0.25, 0.75]);
    const sample = vi.spyOn(samples, 'nextProbabilitySample');
    const executor = testCombatOperations({
      blackboard: new ActionBlackboardOperationExecutor({ probabilitySamples: samples }),
    });
    const blackboard = new ActionBlackboard({ count: 0 });
    expect(executor.evaluate(condition, { blackboard })).toBe(false);
    expect(sample).not.toHaveBeenCalled();
    blackboard.assignDynamic('count', 1);
    expect(executor.evaluate(second.parameters.condition, { blackboard })).toBe(true);
    expect(executor.evaluate(condition, { blackboard })).toBe(false);
    expect(sample).toHaveBeenCalledTimes(2);
    expect(source.nodes.branch!.action).not.toEqual(graph.nodes.branch!.action);
  },
);

it('只把字符串输入中的变量读取提取成字符串节点，不改写独立的数值配置', () => {
  const source: ActionGraphDefinition = {
    nodes: {
      cast: {
        action: {
          kind: 'castSkillDuringAction',
          parameters: {
            skillId: { blackboardKey: 'skill' },
            target: 'caster',
            skipApplyCost: false,
            inheritSourceSkillCastInfo: false,
          },
        },
        next: null,
      },
    },
  };
  const graph = extractGraphDataNodes(source);
  const action = graph.nodes.cast!.action;
  if (action.kind !== 'castSkillDuringAction') throw new Error('expected cast');
  expect(action.parameters.skillId).toEqual({ kind: 'stringNode', nodeId: 'data_1' });
  expect(graph.dataNodes!.data_1).toEqual({
    type: 'string',
    expression: { blackboardKey: 'skill' },
  });
  expect(extractGraphDataNodes(graph)).toEqual(graph);
});

it('共享变量读取时保留缺省值差异，不把负零或无穷值误合并', () => {
  const fallbacks = [undefined, 0, -0, Infinity, Infinity, undefined];
  const source: ActionGraphDefinition = {
    nodes: Object.fromEntries(
      fallbacks.map((fallback, index) => [
        String(index),
        {
          action: {
            kind: 'modifyActionValue',
            parameters: {
              key: 'output',
              operation: 'assign',
              value: {
                kind: 'blackboard',
                key: 'input',
                ...(fallback === undefined ? {} : { fallback }),
              },
            },
          },
          next: null,
        },
      ]),
    ),
  };
  const graph = extractGraphDataNodes(source);
  expect(Object.keys(graph.dataNodes!)).toHaveLength(4);
  const inputs = Object.values(graph.nodes).map(node => {
    if (node.action.kind !== 'modifyActionValue') throw new Error('expected assignment');
    return node.action.parameters.value;
  });
  expect(inputs[0]).toEqual(inputs[5]);
  expect(inputs[3]).toEqual(inputs[4]);
  expect(inputs[1]).not.toEqual(inputs[2]);
  expect(extractGraphDataNodes(graph)).toEqual(graph);
});
