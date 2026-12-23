import { graphBattle } from '../../application/simulation/testSupport/skillGraphFixture';
import { restoreAndAdvance } from '../../application/simulation/testSupport/battleFixture';
import { describe, expect, it } from 'vitest';
import type {
  ActionGraphDataNode,
  ActionGraphDefinition,
  ActionGraphResourceDefinition,
  ActionGraphStep,
} from '../../../packages/game-data-contract/src/actionGraph';
import type { ActionStringOperand } from '../../../packages/game-data-contract/src/primitives';
import { compileGraphData } from './compiledGraphData';

import { validateActionGraphActions } from '../game-data/validation/actionPrograms';
import { createActionGraphCompilation } from './compileActionGraph';

const reference = { kind: 'stringNode', nodeId: 'read' } as const;
const read: ActionGraphDataNode = { type: 'string', expression: { blackboardKey: 'id' } };
function cast(skillId: ActionStringOperand = reference): ActionGraphStep {
  return {
    kind: 'castSkillDuringAction',
    parameters: {
      skillId,
      target: 'enemy',
      skipApplyCost: false,
      inheritSourceSkillCastInfo: false,
    },
  };
}
function graph(action: ActionGraphStep = cast()): ActionGraphDefinition {
  return { nodes: { entry: { action, next: null } }, dataNodes: { read } };
}
function grant(buffId: ActionStringOperand = reference): ActionGraphStep {
  return {
    kind: 'applyBuff',
    parameters: {
      buffs: [{ buffId }],
      targets: { kind: 'fixed', target: 'caster' },
      finishByAction: true,
    },
  };
}

function appliedBuffs(source: ActionGraphDefinition | ActionGraphResourceDefinition, id: string) {
  const buffs = Object.fromEntries(
    [id, 'main', 'macro', 'child'].map(name => [name, { stackingType: 'unique' as const }]),
  );
  return graphBattle(source, { entityBlackboard: { id }, buffs })
    .run()
    .receiptHistory.toArray()
    .filter(e => e.event === 'BuffApplied' && Object.hasOwn(buffs, String(e.data?.buffId)))
    .map(e => e.data?.buffId);
}

describe('字符串数据图绑定与契约边界', () => {
  it('节点名可与对象内置属性同名，长转接链的编译和读取不递归', () => {
    const aliases: Record<string, ActionGraphDataNode> = Object.create(null);
    for (let index = 0; index < 20000; index++) {
      aliases[String(index)] = {
        type: 'string',
        expression: {
          kind: 'stringNode',
          nodeId: index === 19999 ? '__proto__' : String(index + 1),
        },
      };
    }
    const request = appliedBuffs(
      {
        nodes: {
          entry: { action: grant({ kind: 'stringNode', nodeId: 'constructor' }), next: null },
        },
        dataNodes: {
          constructor: { type: 'string', expression: { kind: 'stringNode', nodeId: '0' } } as const,
          ...aliases,
          ['__proto__']: read,
        },
      },
      'result',
    );
    expect(request).toEqual(['result']);
  });

  it('字符串链只共享定义，编译前后不读取黑板或缓存结果', () => {
    const source: ActionGraphDefinition = {
      nodes: { entry: { action: cast(), next: 'second' }, second: { action: cast(), next: null } },
      dataNodes: {
        read: { type: 'string', expression: { kind: 'stringNode', nodeId: 'source' } },
        source: read,
      },
    };
    const bound = compileGraphData(source);
    const first = bound.nodes.entry!.action;
    const second = bound.nodes.second!.action;
    if (first.kind !== 'castSkillDuringAction' || second.kind !== 'castSkillDuringAction')
      throw new Error('fixture');
    if (
      typeof first.parameters.skillId === 'string' ||
      typeof second.parameters.skillId === 'string'
    )
      throw new Error('fixture');
    expect(first.parameters.skillId.node).toBe(second.parameters.skillId.node);
    expect(first.parameters.skillId).toMatchObject({
      kind: 'stringNode',
      node: { type: 'string' },
    });
  });

  it('同一表达式按当前黑板读取，不做转换或裁剪', () => {
    const source = graph(grant());
    for (const text of ['parent', ' local / 名称 ', 'changed']) {
      expect(appliedBuffs(source, text)).toEqual([text]);
    }
  });

  it('主图、名为 main 的宏和独立资源的同名字符串节点各自绑定', () => {
    const child: ActionGraphResourceDefinition = {
      main: { ...graph(grant()), dataNodes: { read: { type: 'string', expression: 'child' } } },
      macros: {},
    };
    const source: ActionGraphResourceDefinition = {
      main: {
        nodes: {
          entry: { action: grant(), next: 'macro' },
          macro: { action: { kind: 'callMacro', macroId: 'main' }, next: 'child' },
          child: {
            action: {
              kind: 'callResource',
              resource: { id: 'child', actionGraph: child, entry: { $sequence: 'entry' } },
            },
            next: null,
          },
        },
        dataNodes: { read: { type: 'string', expression: 'main' } },
      },
      macros: {
        main: {
          entry: { $sequence: 'entry' },
          graph: {
            ...graph(grant()),
            dataNodes: { read: { type: 'string', expression: 'macro' } },
          },
        },
      },
    };
    expect(validateActionGraphActions(source, 'resource')).toEqual([]);
    expect(appliedBuffs(source, 'other')).toEqual(['main', 'macro', 'child']);
    const missing: ActionGraphResourceDefinition = {
      ...source,
      macros: { main: { entry: { $sequence: 'entry' }, graph: { nodes: graph().nodes } } },
    };
    expect(() => createActionGraphCompilation(missing, 1)).toThrow('missing string data node');
    const missingChild = { ...child, main: { nodes: graph().nodes } };
    expect(() =>
      createActionGraphCompilation(
        {
          ...graph({
            kind: 'callResource',
            resource: { id: 'child', actionGraph: missingChild, entry: { $sequence: 'entry' } },
          }),
        },
        1,
      ),
    ).toThrow('missing string data node');
  });
});

describe('字符串数据图实际消费与切面恢复', () => {
  it('从黑板读取 Buff ID 并在当前目录解析', () => {
    const source = graph({
      kind: 'applyBuff',
      parameters: {
        buffs: [{ buffId: reference }],
        targets: { kind: 'fixed', target: 'caster' },
        count: { kind: 'constant', value: 2 },
      },
    });
    expect(validateActionGraphActions(source, 'graph')).toEqual([]);
    for (const id of ['first', 'second']) {
      const resultReceipts = graphBattle(source, {
        entityBlackboard: { id },
        buffs: { first: { stackingType: 'unique' }, second: { stackingType: 'unique' } },
      })
        .run()
        .receiptHistory.toArray();
      expect(
        resultReceipts.filter(e => e.event === 'BuffApplied' && e.data?.buffId === id),
      ).toHaveLength(1);
    }
    const bad = graph({
      kind: 'applyBuff',
      parameters: { buffs: [{ buffId: reference }], targets: { kind: 'fixed', target: 'caster' } },
    });
    const badAction = bad.nodes.entry!.action;
    if (badAction.kind !== 'applyBuff') throw new Error('expected applyBuff');
    Object.assign(badAction.parameters, { durationSeconds: 1 });
    expect(
      validateActionGraphActions(bad, 'graph').some(issue =>
        issue.path.endsWith('.durationSeconds'),
      ),
    ).toBe(true);
  });

  it('普通和实体标记条件在 boolean 数据节点内部绑定字符串输入', () => {
    const source = graph({
      kind: 'conditional',
      parameters: { condition: { kind: 'conditionNode', nodeId: 'condition' } },
      whenTrue: { $sequence: null },
      whenFalse: { $sequence: null },
    });
    for (const target of [{ kind: 'owner' }, { kind: 'inputTarget' }] as const) {
      const configured: ActionGraphDefinition = {
        ...source,
        dataNodes: {
          ...source.dataNodes,
          condition: {
            type: 'boolean',
            expression: {
              kind: 'timedMarkerPresent',
              markerId: reference,
              target,
              returnTrueIfNotExists: false,
            },
          },
        },
      };
      expect(validateActionGraphActions(configured, 'graph')).toEqual([]);
      const action = compileGraphData(configured).nodes.entry!.action;
      expect(action).toMatchObject({
        parameters: {
          condition: {
            node: { expression: { markerId: { node: { expression: { blackboardKey: 'id' } } } } },
          },
        },
      });
    }
  });

  it('恢复后不重放已施加的 Buff，动作结束时按原实例清理', () => {
    const battle = graphBattle(graph(grant()), {
      entityBlackboard: { id: 'original-id' },
      buffs: { 'original-id': { stackingType: 'unique' } },
      endFrame: 40,
    });
    battle.advance(2);
    const result = restoreAndAdvance(battle, 40);
    expect(battle.collectResult()).toEqual(result);
    const events = result.receiptHistory
      .toArray()
      .filter(
        e =>
          e.data?.buffId === 'original-id' &&
          (e.event === 'BuffApplied' || e.event === 'BuffFinished'),
      );
    expect(events.map(e => e.event)).toEqual(['BuffApplied', 'BuffFinished']);
    expect(events[0]!.targetId).toBe(events[1]!.targetId);
  });
});
