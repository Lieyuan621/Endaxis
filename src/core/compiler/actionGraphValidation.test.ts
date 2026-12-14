import { describe, expect, it } from 'vitest';
import type {
  ActionGraphDefinition,
  ActionGraphNode,
  ActionGraphResourceCall,
  ActionGraphResourceDefinition,
} from '../../../packages/game-data-contract/src/actionGraph';
import {
  validateActionGraph,
  validateActionGraphOwner,
} from '../action-graph/actionGraphValidation';

describe('公共图结构校验', () => {
  it('沿消费方向检查跨数据和行为的调用，并将间接行为纳入编译依赖', () => {
    const expression = { kind: 'checkActionResult' as const, action: { $sequence: 'end' } };
    const graph: ActionGraphDefinition = {
      nodes: {
        start: {
          action: {
            kind: 'checkCondition',
            parameters: { condition: { kind: 'conditionNode', nodeId: 'result' } },
          },
          next: null,
        },
        end: { action: { kind: 'markCurrentSkillCanInterrupt', parameters: {} }, next: null },
      },
      dataNodes: { result: { type: 'boolean', expression } },
    };
    expect(validateActionGraph(graph).dependencies.get('start')).toContain('end');
    expression.action.$sequence = 'start';
    expect(() => validateActionGraph(graph)).toThrow('recursive action graph');
    expression.action.$sequence = 'missing';
    expect(() => validateActionGraph(graph)).toThrow('missing action graph node: missing');
  });

  it('允许共享尾部、空入口以及显式循环体', () => {
    const graph: ActionGraphDefinition = {
      nodes: {
        loop: {
          action: { kind: 'repeatEachTick', parameters: {}, body: { $sequence: 'end' } },
          next: 'end',
        },
        end: { action: { kind: 'markCurrentSkillCanInterrupt', parameters: {} }, next: null },
      },
    };
    expect(() =>
      validateActionGraph(graph, [{ $sequence: null }, { $sequence: 'loop' }]),
    ).not.toThrow();
  });

  it('拒绝动作内嵌 Buff 定义', () => {
    const parameters = {
      buffs: [{ buffId: 'test' }],
      targets: { kind: 'fixed', target: 'caster' } as const,
      definition: { stackingType: 'refresh' },
    };
    const graph: ActionGraphDefinition = {
      nodes: {
        apply: { action: { kind: 'applyBuff', parameters }, next: null },
      },
    };
    expect(() => validateActionGraph(graph)).toThrow(
      'applyBuff must reference an owner Buff definition',
    );
  });

  it('验证未使用节点和外部入口，不只验证已知执行分支', () => {
    const graph: ActionGraphDefinition = {
      nodes: {
        orphan: {
          action: { kind: 'markCurrentSkillCanInterrupt', parameters: {} },
          next: 'orphan',
        },
      },
    };
    expect(() => validateActionGraph(graph)).toThrow('recursive action graph: orphan');
    expect(() => validateActionGraph({ nodes: {} }, [{ $sequence: 'missing' }])).toThrow(
      'entries[0]',
    );
  });

  it('长顺序链校验不占用递归调用栈', () => {
    const graph: ActionGraphDefinition = {
      nodes: Object.fromEntries(
        Array.from({ length: 20000 }, (_, index) => [
          String(index),
          {
            action: { kind: 'markCurrentSkillCanInterrupt', parameters: {} },
            next: index === 19999 ? null : String(index + 1),
          },
        ]),
      ),
    };
    expect(() => validateActionGraph(graph)).not.toThrow();
  });
});

describe('动作图宿主与入口', () => {
  const leaf: ActionGraphResourceDefinition = {
    main: {
      nodes: {
        end: { action: { kind: 'markCurrentSkillCanInterrupt', parameters: {} }, next: null },
      },
    },
    macros: {},
  };
  function call(resource: ActionGraphResourceCall['resource']): ActionGraphNode {
    return { action: { kind: 'callResource', resource }, next: null };
  }

  it('主图与宏共享的子资源每次只校验一次，下一次校验仍检查修改后的入口', () => {
    let reads = 0;
    const entry = { $sequence: 'end' };
    const shared = {
      id: 'child',
      actionGraph: leaf,
      get entry() {
        reads++;
        return entry;
      },
    };
    const owner = {
      actionGraph: {
        main: { nodes: { first: call(shared), second: call(shared) } },
        macros: {
          helper: { graph: { nodes: { again: call(shared) } }, entry: { $sequence: 'again' } },
        },
      },
    };
    validateActionGraphOwner(owner, 'skill');
    expect(reads).toBe(1);
    entry.$sequence = 'missing';
    expect(() => validateActionGraphOwner(owner, 'skill')).toThrow(
      'skill: main.first.action.resource.entry: missing action graph node: missing',
    );
  });

  it('共享一张图的不同宿主各自校验入口', () => {
    const valid = { id: 'one', actionGraph: leaf, entry: { $sequence: 'end' } };
    const invalid = { id: 'two', actionGraph: leaf, entry: { $sequence: 'unknown' } };
    const owner = { actionGraph: { nodes: { first: call(valid), second: call(invalid) } } };
    expect(() => validateActionGraphOwner(owner, 'skill')).toThrow(
      'skill: graph.second.action.resource.entry: missing action graph node: unknown',
    );
  });

  it('拒绝子资源循环调用并报告调用路径', () => {
    const nodes: Record<string, ActionGraphNode> = {};
    const root = {
      id: 'root',
      actionGraph: { main: { nodes }, macros: {} },
      entry: { $sequence: 'child' },
    };
    nodes.child = call({
      id: 'child',
      actionGraph: { main: { nodes: { back: call(root) } }, macros: {} },
      entry: { $sequence: 'back' },
    });
    expect(() => validateActionGraphOwner(root, 'skill')).toThrow(
      'skill: main.child.action.resource: main.back.action.resource: recursive action graph owner',
    );
  });

  it('宏入口不借用主图的节点或宿主入口的错误路径', () => {
    const owner = {
      actionGraph: {
        main: leaf.main,
        macros: { helper: { graph: { nodes: {} }, entry: { $sequence: 'end' } } },
      },
      initializationSequence: { $sequence: 'end' },
    };
    expect(() => validateActionGraphOwner(owner, 'skill')).toThrow(
      'skill: macro.helper.entry: missing action graph node: end',
    );
  });

  it.each([leaf, leaf.main])('宿主的非法入口保留具体字段路径', actionGraph => {
    const owner = { actionGraph, handlers: [{ sequence: { $sequence: 'unknown' } }] };
    expect(() => validateActionGraphOwner(owner, 'skill')).toThrow(
      'skill.handlers.0.sequence: missing action graph node: unknown',
    );
  });
});
