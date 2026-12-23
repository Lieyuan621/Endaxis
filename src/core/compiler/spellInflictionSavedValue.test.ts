import { extractGraphDataNodes } from '../../../tools/game-data-compiler/src/compiler/extractGraphDataNodes';
import { describe, expect, it } from 'vitest';
import { parseConditionLeafSource } from '../../../tools/game-data-compiler/src/source/condition.ts';
import { parseKnownNativeActionSequenceSource } from '../../../tools/game-data-compiler/src/source/actionLeaf.ts';
import { compileCombatActionSequenceSource } from '../../../tools/game-data-compiler/src/compiler/buffs/buffRuntimeProjection.ts';
import { validateSkillDefinition } from '../game-data/validateSkillDefinition';
import { createActionGraphBuilder } from '../../../tools/game-data-compiler/src/compiler/actions/actionGraphBuilder.ts';
import type { CompiledBuffStepSource } from '../../../tools/game-data-compiler/src/compiler/actions/combatActionProjectionTypes.ts';
import { ActionGraphDefinitionRepository } from './actionGraphDefinitionRepository';
import type { ResolvedActionSequence } from './combatProgram';

import { scalarFixture } from '../../../tools/game-data-compiler/test/sourceFixtures.ts';

const key = 'EntityBB_consumed_type';
const meta = {
  isEnable: true,
  priorityLevel: 'Default',
  priorityOffset: 0,
  serverActionIndex: 1013,
};
function action(name: string, fields: Record<string, unknown> = {}) {
  return { $type: `Beyond.Gameplay.Core.${name}+Data, Gameplay.Beyond`, ...meta, ...fields };
}
const check = (mask: unknown = 15, savedKey = key) =>
  action('Conditions.CheckSpellInflictionType', { mask, savedKey });
const guard = () =>
  action('CompareFloat', {
    serverActionIndex: 1012,
    compare: 'LT',
    valueA: scalarFixture(0, 'EntityBB_wisd_greater_will'),
    valueB: scalarFixture(1),
  });
function compile(actions: unknown[]) {
  const builder = createActionGraphBuilder<CompiledBuffStepSource>();
  const sequence = compileCombatActionSequenceSource(
    parseKnownNativeActionSequenceSource(
      {
        onlyExecuteWhenSourceIsMainChar: false,
        onlyExecuteWhenSourceIsGuard: false,
        actionData: actions,
      },
      'character.combo.condition',
      {},
    ),
    {
      graph: builder,
      actionOwnerTarget: 'caster',
      actionSourceTarget: 'caster',
      actionTargetTarget: 'eventTarget',
    },
  );
  return { sequence, graph: builder.finish() };
}
function compileProjected(projected: ReturnType<typeof compile>): ResolvedActionSequence {
  return new ActionGraphDefinitionRepository()
    .compile(extractGraphDataNodes(projected.graph), 1)
    .compileEntry(projected.sequence, 'spell-infliction-saved-value');
}

describe('原生附着条件的输出键与元素掩码', () => {
  it('嵌套 OR/AND 正确保留两个条件的独立写入地址及短路顺序', () => {
    const group = (actionData: unknown[]) => ({
      actionData,
      onlyExecuteWhenSourceIsMainChar: false,
      onlyExecuteWhenSourceIsGuard: false,
    });
    const any = action('OrConditionAction', {
      conditionList: [group([guard(), check()]), group([check(15, 'other')])],
    });
    const { graph, entry } = compileProjected(compile([any]));
    const root = graph.nodes.get(entry!)!.action;
    if (root.kind !== 'anyCondition') throw new Error('expected OR');
    expect(root.conditions).toHaveLength(2);
    const keys = root.conditions.map(condition => {
      if (
        condition.kind !== 'conditionNode' ||
        condition.node.expression.kind !== 'checkActionResult'
      )
        throw new Error('expected condition entry');
      let step = graph.nodes.get(condition.node.expression.action.$sequence!)!;
      while (step.next) step = graph.nodes.get(step.next)!;
      const { action } = step;
      if (action.kind !== 'checkCondition' || action.parameters.condition.kind !== 'conditionNode')
        throw new Error('expected terminal condition');
      return action.parameters.condition.node.expression;
    });
    expect(keys).toMatchObject(
      [key, 'other'].map(outputKey => ({ kind: 'eventInflictionElementIn', outputKey })),
    );
  });

  it.each(['', 1, null])('正式条件拒绝无效输出键 %j', outputKey => {
    const issues = validateSkillDefinition({
      skillType: 'basicAttack',
      levelSource: 'basicAttack',
      nativeSkillType: 'attack',
      naturalDurationFrames: 30,
      exclusiveFrame: 0,
      offsetRecordFrame: 0,
      key: 'test',
      timelineBlockFrames: 1,
      scheduledSequences: [
        {
          startFrame: 0,
          sequence: { $sequence: 'step-0' },
        },
      ],
      actionGraph: {
        main: {
          nodes: {
            'step-0': {
              action: {
                kind: 'conditional',
                parameters: {
                  condition: { kind: 'conditionNode', nodeId: 'test_data_1' },
                },
                whenTrue: { $sequence: null },
              },
              next: null,
            },
          },

          dataNodes: {
            test_data_1: {
              type: 'boolean',
              expression: {
                kind: 'eventInflictionElementIn',
                elements: ['nature'],
                outputKey,
              },
            },
          },
        },
        macros: {},
      },
    });
    expect(issues).toContainEqual(
      expect.objectContaining({ path: expect.stringContaining('.outputKey') }),
    );
  });

  it.each([
    [15, ['heat', 'electric', 'cryo', 'nature']],
    ['All', ['heat', 'electric', 'cryo', 'nature']],
    ['Fire, Cryst', ['heat', 'cryo']],
    ['3', ['heat', 'electric']],
    [0, []],
    ['0', []],
  ] as const)('接受同版本位集 %j', (mask, elements) => {
    expect(parseConditionLeafSource(check(mask), 'source', {})).toMatchObject({
      kind: 'inflictionType',
      elements,
      savedKey: key,
    });
  });
  it.each([16, -1, 1.5, true, null, '', 'Fire,', 'Unknown', 'Physical'])(
    '拒绝非法 mask %j',
    mask => {
      expect(() => parseConditionLeafSource(check(mask), 'source', {})).toThrow('source.mask');
    },
  );
});
