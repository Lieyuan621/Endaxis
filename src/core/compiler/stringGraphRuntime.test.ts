import { testCombatOperations } from '../../test/combatOperations';
import { describe, expect, it, vi } from 'vitest';
import type {
  ActionGraphDataNode,
  ActionGraphDefinition,
  ActionGraphResourceDefinition,
  ActionGraphStep,
} from '../../../packages/game-data-contract/src/actionGraph';
import type { ActionStringOperand } from '../../../packages/game-data-contract/src/primitives';
import { compileGraphData } from './compiledGraphData';
import { ActionBlackboard } from '../combat/actions/actionBlackboard';
import { CombatActionSequenceRuntime } from '../combat/actions/combatActionSequenceRuntime';
import { CombatAttributeSet } from '../combat/attributes/combatAttributes';
import {
  BuffOperationExecutor,
  type BuffApplicationRequest,
} from '../combat/buffs/buffOperationExecutor';
import { CombatBuffContainer } from '../combat/buffs/combatBuffs';
import { TargetContextOperationExecutor } from '../combat/abilities/targetContextOperationExecutor';
import { createStateTestSession } from '../../test/stateTestSession';
import {
  SkillCastOperationExecutor,
  type SkillCastOperationExecutorDependencies,
} from '../combat/skills/skillCastOperationExecutor';
import { TimedMarkerOperationExecutor } from '../combat/status/timedMarkerOperationExecutor';
import { TimedMarkerContainer } from '../combat/status/timedMarkers';
import { CombatClock } from '../combat/time/combatClock';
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
function execute(
  source: ActionGraphDefinition | ActionGraphResourceDefinition,
  board: ActionBlackboard,
) {
  const request = vi.fn();
  const executor = testCombatOperations({
    skillCasts: new SkillCastOperationExecutor({
      casterId: 'caster',
      request,
      queryTargets: () => [{ kind: 'enemy', enemyId: 'enemy:chosen' }],
    }),
  });
  const compilation = createActionGraphCompilation(source, 1);
  const entry = compilation.compileEntry({ $sequence: 'entry' }, 'test');
  new CombatActionSequenceRuntime(executor, { blackboard: board })
    .createSequence(entry)
    .executeInstant();
  return request.mock.calls.map(([request]) => request.nativeSkillId);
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
    const board = new ActionBlackboard({ id: 'result' });
    const request = execute(
      {
        nodes: {
          entry: { action: cast({ kind: 'stringNode', nodeId: 'constructor' }), next: null },
        },
        dataNodes: {
          constructor: { type: 'string', expression: { kind: 'stringNode', nodeId: '0' } } as const,
          ...aliases,
          ['__proto__']: read,
        },
      },
      board,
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
    const board = new ActionBlackboard({ id: 'first' });
    const getString = vi.spyOn(board, 'getString');
    const request = vi.fn<SkillCastOperationExecutorDependencies['request']>(() =>
      board.assign({ id: 'second' }),
    );
    const executor = testCombatOperations({
      skillCasts: new SkillCastOperationExecutor({
        casterId: 'caster',
        request,
        queryTargets: () => [{ kind: 'enemy', enemyId: 'enemy:chosen' }],
      }),
    });
    const entry = createActionGraphCompilation(source, 1).compileEntry(
      { $sequence: 'entry' },
      'test',
    );
    expect(getString).not.toHaveBeenCalled();
    new CombatActionSequenceRuntime(executor, { blackboard: board })
      .createSequence(entry)
      .executeInstant();
    expect(request.mock.calls.map(([request]) => request.nativeSkillId)).toEqual([
      'first',
      'second',
    ]);
    expect(getString).toHaveBeenCalledTimes(2);
  });

  it('同一表达式在父、局部和其他执行上下文分别读取当前字符串，不做转换或裁剪', () => {
    const source = graph();
    const parent = new ActionBlackboard({ id: 'parent' });
    const local = parent.createLocalScope({ id: ' local / 名称 ' }, false);
    expect(execute(source, parent)).toEqual(['parent']);
    expect(execute(source, local)).toEqual([' local / 名称 ']);
    parent.assign({ id: 'changed' });
    expect(execute(source, parent)).toEqual(['changed']);
    expect(execute(source, local)).toEqual([' local / 名称 ']);
    for (const value of [undefined, 7, '']) {
      expect(() =>
        execute(source, new ActionBlackboard(value === undefined ? {} : { id: value })),
      ).toThrow('is missing');
    }
  });

  it('主图、名为 main 的宏和独立资源的同名字符串节点各自绑定', () => {
    const child: ActionGraphResourceDefinition = {
      main: { ...graph(), dataNodes: { read: { type: 'string', expression: 'child' } } },
      macros: {},
    };
    const source: ActionGraphResourceDefinition = {
      main: {
        nodes: {
          entry: { action: cast(), next: 'macro' },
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
          graph: { ...graph(), dataNodes: { read: { type: 'string', expression: 'macro' } } },
        },
      },
    };
    expect(validateActionGraphActions(source, 'resource')).toEqual([]);
    expect(execute(source, new ActionBlackboard())).toEqual(['main', 'macro', 'child']);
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
  it('Buff 每次施加动态查目录；第一个应用修改黑板时后续次数读到新 ID', () => {
    const board = new ActionBlackboard({ id: 'first' });
    const apply = vi.fn((_request: BuffApplicationRequest) => {
      board.assign({ id: 'second' });
      return true;
    });
    const target = Object.assign(new CombatBuffContainer('caster', new CombatAttributeSet()), {
      apply,
    });
    const lookup = vi.fn((_id: string) => ({ stackingType: 'unique' as const }));
    const queries = new TargetContextOperationExecutor('caster');
    const executor = testCombatOperations({
      buffs: new BuffOperationExecutor({
        sourceId: 'caster',
        queryTargets: queries.queryTargets.bind(queries),
        resolveTarget: () => target,
        resolveEventTarget: () => target,
        resolveBuffDefinition: lookup,
      }),
    });
    const source = graph({
      kind: 'applyBuff',
      parameters: {
        buffs: [{ buffId: reference }],
        targets: { kind: 'fixed', target: 'caster' },
        count: { kind: 'constant', value: 2 },
      },
    });
    expect(validateActionGraphActions(source, 'graph')).toEqual([]);
    const entry = createActionGraphCompilation(source, 1).compileEntry(
      { $sequence: 'entry' },
      'buff',
    );
    new CombatActionSequenceRuntime(executor, { blackboard: board, actionSourceId: 'caster' })
      .createSequence(entry)
      .executeInstant();
    expect(lookup.mock.calls.map(([id]) => id)).toEqual(['first', 'second']);
    expect(apply).toHaveBeenCalledTimes(2);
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

  it('恢复后不重放已完成字符串消费，待执行动作读取恢复分支的新黑板', () => {
    const source: ActionGraphDefinition = {
      ...graph(),
      nodes: { entry: { action: cast(), next: null }, later: { action: cast(), next: null } },
    };
    const compiler = createActionGraphCompilation(source, 1, 'string-checkpoint');
    const actions = [
      {
        startFrame: 0,
        endFrame: 1,
        sequence: compiler.compileEntry({ $sequence: 'entry' }, 'early'),
      },
      {
        startFrame: 2,
        endFrame: 3,
        sequence: compiler.compileEntry({ $sequence: 'later' }, 'late'),
      },
    ];
    const board = new ActionBlackboard({ id: 'before' });
    const request = vi.fn();
    const executor = testCombatOperations({
      skillCasts: new SkillCastOperationExecutor({
        casterId: 'caster',
        request,
        queryTargets: () => [{ kind: 'enemy', enemyId: 'enemy:chosen' }],
      }),
    });
    const timeline = new CombatActionSequenceRuntime(executor, {
      blackboard: board,
    }).createTimeline(actions);
    timeline.reset();
    timeline.tick(0, 1 / 30);
    expect(request.mock.calls.map(([request]) => request.nativeSkillId)).toEqual(['before']);
    const saved = createStateTestSession(
      { board: board.runtimeState, timeline: timeline.runtimeState },
      () => undefined,
    ).read();
    const restoredBoard = ActionBlackboard.bindRuntimeState(saved.board);
    const restoredRequest = vi.fn();
    const restoredExecutor = testCombatOperations({
      skillCasts: new SkillCastOperationExecutor({
        queryTargets: () => [{ kind: 'enemy', enemyId: 'enemy' }],
        casterId: 'caster',
        request: restoredRequest,
      }),
    });
    const restored = new CombatActionSequenceRuntime(restoredExecutor, {
      blackboard: restoredBoard,
    }).createTimeline(actions, {}, saved.timeline);
    expect(restoredRequest).not.toHaveBeenCalled();
    restoredBoard.assign({ id: 'restored' });
    board.assign({ id: 'original' });
    restored.tick(2, 1 / 30);
    expect(restoredRequest.mock.calls.map(([request]) => request.nativeSkillId)).toEqual([
      'restored',
    ]);
    timeline.tick(2, 1 / 30);
    expect(request.mock.calls.map(([request]) => request.nativeSkillId)).toEqual([
      'before',
      'original',
    ]);
  });

  it('图创建的动态标记恢复并结束时按保存实例清理，不按修改后的字符串误删', () => {
    const source = graph({
      kind: 'createTimedMarker',
      parameters: {
        markerId: reference,
        targets: { kind: 'fixed', target: 'caster' },
        timeDomain: 'self',
        durationSeconds: { kind: 'constant', value: 10 },
        autoFinishByAction: true,
      },
    });
    const entry = createActionGraphCompilation(source, 1).compileEntry(
      { $sequence: 'entry' },
      'marker',
    );
    const clock = new CombatClock();
    const markers = new TimedMarkerContainer('caster', clock);
    const executor = new TimedMarkerOperationExecutor({
      resolveEventTarget: () => markers,
      queryTargets: () => [{ kind: 'operator', operatorId: 'caster' }],
      globalScaledClock: clock,
    });
    const board = new ActionBlackboard({ id: 'original-id' });
    const runtime = new CombatActionSequenceRuntime(
      testCombatOperations({ timedMarkers: executor }),
      { blackboard: board },
    );
    const running = runtime.createSequence(entry);
    running.tryExecute();
    expect(markers.has('original-id')).toBe(true);
    const saved = createStateTestSession(
      {
        clock: clock.runtimeState,
        markers: markers.runtimeState,
        board: board.runtimeState,
        execution: running.runtimeState,
      },
      () => undefined,
    ).read();
    const restoredClock = new CombatClock(saved.clock);
    const restoredMarkers = new TimedMarkerContainer('caster', restoredClock, {}, saved.markers);
    const restoredExecutor = new TimedMarkerOperationExecutor({
      resolveEventTarget: () => restoredMarkers,
      queryTargets: () => [{ kind: 'operator', operatorId: 'caster' }],
      globalScaledClock: restoredClock,
    });
    const restoredBoard = ActionBlackboard.bindRuntimeState(saved.board);
    restoredBoard.assign({ id: 'replacement-id' });
    restoredMarkers.add('replacement-id', 10);
    const restored = new CombatActionSequenceRuntime(
      testCombatOperations({ timedMarkers: restoredExecutor }),
      {
        blackboard: restoredBoard,
      },
    ).createSequence(entry, undefined, saved.execution);
    restored.end();
    expect(restoredMarkers.has('original-id')).toBe(false);
    expect(restoredMarkers.has('replacement-id')).toBe(true);
    expect(markers.has('original-id')).toBe(true);
  });
});
