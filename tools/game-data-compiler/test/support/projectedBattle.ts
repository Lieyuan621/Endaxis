import type { OperatorBuffDefinitions } from '../../../../src/core/game-data/operatorDefinition';
import { graphBattle } from '../../../../src/application/simulation/testSupport/skillGraphFixture';
import {
  extractGraphDataNodes,
  extractResourceDataNodes,
} from '../../src/compiler/extractGraphDataNodes.ts';
import type {
  ActionGraphDefinition,
  ActionGraphReference,
  SkillDefinition,
} from '../../src/compiler/intermediateDefinitions.ts';

interface ProjectedChain {
  graph: ActionGraphDefinition;
  entry: ActionGraphReference;
}

/** 用一次有条件的命中观察编译出的序列返回值。条件执行与数值读取全部交给战斗内核。 */
export function sequenceOutcome(
  { graph, entry }: ProjectedChain,
  blackboard: Record<string, number>,
  outputKey?: string,
  buffs: OperatorBuffDefinitions = {},
) {
  const result = graphBattle(
    extractGraphDataNodes({
      ...graph,
      nodes: {
        ...graph.nodes,
        setupBuffs: {
          action: {
            kind: 'applyBuff',
            parameters: {
              buffs: Object.keys(buffs).map(buffId => ({ buffId })),
              targets: { kind: 'owner' },
            },
          },
          next: 'testEntry',
        },
        testEntry: {
          action: {
            kind: 'ifElse',
            parameters: { alwaysNext: true },
            condition: { kind: 'checkActionResult', action: entry },
            whenTrue: { $sequence: 'testHit' },
            whenFalse: { $sequence: null },
          },
          next: null,
        },
        testHit: {
          action: {
            kind: 'dealDamage',
            parameters: {
              damageType: 'physical',
              attackScale: outputKey ? { kind: 'blackboard', key: outputKey } : 1,
              tags: [],
            },
          },
          next: null,
        },
      },
    }),
    {
      entry: Object.keys(buffs).length ? 'setupBuffs' : 'testEntry',
      blackboard,
      buffs,
      endFrame: 2,
    },
  ).run();
  const hit = result.receiptHistory.toArray().find(e => e.event === 'DamageApplied');
  return hit?.data?.skillMultiplierPercent;
}

/** 使用技力回执的基础值，避免上限截断掩盖动作参数的区别。 */
export function skillSpChanges(
  input: Pick<SkillDefinition, 'actionGraph' | 'scheduledSequences' | 'blackboard'>,
  controlled = true,
) {
  const result = graphBattle(extractResourceDataNodes(input.actionGraph), {
    blackboard: input.blackboard,
    scheduledSequences: input.scheduledSequences,
    controlled,
    endFrame: Math.max(60, ...input.scheduledSequences.map(item => item.startFrame + 2)),
  }).run();
  return result.receiptHistory
    .toArray()
    .filter(e => e.event === 'SpChanged')
    .map(e => e.data?.baseValue);
}

/** 通过后续调度读取变量，即便被测序列以 false 结束也能观察已发生的写入。 */
export function readAfter(
  { graph, entry }: ProjectedChain,
  keys: string[],
  controlled = true,
  blackboard: SkillDefinition['blackboard'] = Object.fromEntries(keys.map(k => [k, 0])),
  startFrame = 0,
) {
  const nodes = { ...graph.nodes };
  const scheduledSequences = [{ startFrame, sequence: entry }];
  for (const key of keys) {
    const id = `probe/${key}`;
    nodes[id] = {
      action: {
        kind: 'changeResource',
        parameters: {
          resource: 'sp',
          source: { kind: 'owner' },
          targets: { kind: 'owner' },
          amount: { kind: 'blackboard', key },
        },
      },
      next: null,
    };
    scheduledSequences.push({ startFrame: startFrame + 1, sequence: { $sequence: id } });
  }
  return skillSpChanges(
    { actionGraph: { main: { ...graph, nodes }, macros: {} }, scheduledSequences, blackboard },
    controlled,
  );
}
