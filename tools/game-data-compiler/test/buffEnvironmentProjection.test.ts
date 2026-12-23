import { rootActionSteps } from '../../../src/core/compiler/actionProgramInspection';
import { sequenceOutcome } from './support/projectedBattle.ts';

import { gameplayTagIdFromPath } from '../src/source/nativeGameplayTags.ts';
import { compileActionNode } from '../src/compiler/actions/combatActionLeafProjection.ts';
import type { CombatActionProjectionContextSource } from '../src/compiler/combatProjectionCommon.ts';
import { fixtureGameplayTagRegistry } from './gameplayTagFixtures.ts';
import { describe, expect, it } from 'vitest';
import { parseKnownNativeActionLeafSource } from '../src/source/actionLeaf.ts';
import { parseNativeSequenceSource } from '../src/source/controlFlow.ts';
import { compileCombatActionSequenceSource } from '../src/compiler/buffs/buffRuntimeProjection.ts';
import { scalarFixture, targetFixture } from './sourceFixtures.ts';
import {
  createActionGraphBuilder,
  readActionGraphChain,
} from '../src/compiler/actions/actionGraphBuilder.ts';
import type { CompiledBuffStepSource } from '../src/compiler/actions/combatActionProjectionTypes.ts';
import { compileGraphSequence } from './support/graphSequence.ts';

const meta = { isEnable: true, priorityLevel: 'Default', priorityOffset: 0, serverActionIndex: 0 };
const context = {
  gameplayTagRegistry: fixtureGameplayTagRegistry,
  actionOwnerTarget: 'buffOwner',
  actionSourceTarget: 'caster',
  actionTargetTarget: 'buffOwner',
} as const;
const tagPath = 'buff/test/crystal';
const tag = gameplayTagIdFromPath(tagPath);
const rawCount = () => ({
  ...meta,
  $type: 'Beyond.Gameplay.Core.CheckBuffStackNumAdvanced+Data, Gameplay.Beyond',
  // Environment 不读目标，即使这里残留了未保存的 Context 也应读取当前实例。
  checkTarget: targetFixture('Context', undefined, 'unused'),
  buffSettings: {
    checkType: 'Environment',
    buffIdList: [],
    tagQuery: { queryType: 'HasAny', tags: [] },
  },
  buffStackNumType: 'BuffCount',
  compareType: 'GE',
  value: scalarFixture(999, 'required'),
  limitSkillCastId: false,
});
const rawRead = (target = 'Owner') => ({
  ...meta,
  $type: 'Beyond.Gameplay.Core.GetTargetBuffBBAdvanced+Data, Gameplay.Beyond',
  targetSettings: targetFixture(target),
  buffSettings: {
    checkType: 'Tag',
    buffIdList: [],
    tagQuery: { queryType: 'HasAny', tags: [{ tagId: tag }] },
  },
  desiredKey: 'count',
  blackboardKey: 'copied',
});
function project(
  actions: unknown[],
  projectionContext: Omit<CombatActionProjectionContextSource, 'graph'> = context,
) {
  const builder = createActionGraphBuilder<CompiledBuffStepSource>();
  const entry = compileCombatActionSequenceSource(
    parseNativeSequenceSource(
      {
        actionData: actions,
        onlyExecuteWhenSourceIsMainChar: false,
        onlyExecuteWhenSourceIsGuard: false,
      },
      'Buff.actions',
      {},
      (value, path) => parseKnownNativeActionLeafSource(value, path, {}),
    ),
    { ...projectionContext, graph: builder },
  );
  const graph = builder.finish();
  return {
    entry,
    graph,
    steps: readActionGraphChain(graph, entry),
    compiled: () => compileGraphSequence(entry, graph),
  };
}
describe('公共 Buff 环境读取', () => {
  it('按 ID 读取，找不到时返回失败', () => {
    const projected = project([
      {
        ...meta,
        $type: 'Beyond.Gameplay.Core.GetTargetBuffBBAction+Data, Gameplay.Beyond',
        targetSettings: targetFixture('Owner'),
        buffId: 'buff.last-type',
        desiredKey: 'combotype',
        blackboardKey: 'lastType',
      },
    ]);
    expect(projected.steps).toEqual([
      {
        kind: 'readBuffBlackboard',
        parameters: {
          target: { kind: 'owner' },
          query: { kind: 'id', buffIds: ['buff.last-type'] },
          desiredKey: 'combotype',
          outputKey: 'lastType',
        },
      },
    ]);
    expect(sequenceOutcome(projected, { lastType: 7 }, 'lastType')).toBeUndefined();
    expect(
      sequenceOutcome(projected, { lastType: 7 }, 'lastType', {
        'buff.last-type': { stackingType: 'unlimited', blackboard: { combotype: 2 } },
      }),
    ).toBe(200);
  });

  it('从已证明为唯一敌人的命名 Context 读取 Buff 黑板', () => {
    const parsed = parseKnownNativeActionLeafSource(
      {
        ...rawRead('Context'),
        targetSettings: targetFixture('Context', undefined, 'smart_target'),
      },
      'Skill.readConduct',
      {},
    );
    expect(
      compileActionNode(
        {
          sourcePath: 'Skill.readConduct',
          metadata: {
            enabled: true,
            nativeType: 'Beyond.Gameplay.Core.GetTargetBuffBBAdvanced+Data, Gameplay.Beyond',
            nativeName: 'GetTargetBuffBBAdvanced',
            priorityLevel: 'Default',
            priorityOffset: 0,
            serverActionIndex: 0,
          },
          body: { kind: 'leaf', value: parsed },
        },
        new Set(),
        new Map(),
        {
          ...context,
          actionOwnerTarget: 'caster',
          actionTargetTarget: 'enemy',
          staticEnemyTargetGroupKeys: new Set(['smart_target']),
          graph: createActionGraphBuilder<CompiledBuffStepSource>(),
        },
      ),
    ).toEqual([
      {
        kind: 'readBuffBlackboard',
        parameters: {
          target: { kind: 'context', key: 'smart_target' },
          query: { kind: 'tag', tagQueryType: 'hasAny', buffTags: [tagPath] },
          desiredKey: 'count',
          outputKey: 'copied',
        },
      },
    ]);
  });

  it('Environment 保留当前 Buff 实例的动态阈值，并在读取前判定', () => {
    const projected = project([rawCount(), rawRead()]);
    expect(projected.steps[0]).toMatchObject({
      parameters: {
        condition: {
          kind: 'currentBuffStackCompare',
          operator: 'greaterOrEqual',
          value: { kind: 'blackboard', key: 'required' },
        },
      },
    });
    expect(rootActionSteps(projected.compiled()).map(e => e.kind)).toEqual([
      'checkCondition',
      'readBuffBlackboard',
    ]);
  });

  it.each([
    { buffStackNumType: 'BuffIdCount' },
    { limitSkillCastId: true },
    { buffSettings: { ...rawCount().buffSettings, buffIdList: ['other'] } },
    {
      buffSettings: {
        ...rawCount().buffSettings,
        tagQuery: { queryType: 'HasAny', tags: [{ tagId: tag }] },
      },
    },
  ])('未证明的 Environment 组合仍失败关闭：%j', patch => {
    expect(() => project([{ ...rawCount(), ...patch }])).toThrow('unsupported Environment');
  });

  it.each(['Owner', 'Source'])('按标签读取 %s 首个匹配的 Buff', target => {
    const projected = project([rawRead(target)]);
    const first = {
      stackingType: 'unlimited',
      applyTags: [tagPath],
      blackboard: { count: 2 },
    } as const;
    const second = { ...first, blackboard: { count: 4 } };
    expect(sequenceOutcome(projected, { copied: -1 }, 'copied', { first, second })).toBe(200);
    expect(sequenceOutcome(projected, { copied: -1 }, 'copied', { second, first })).toBe(400);
  });

  it('Tag 无匹配时截断整个序列，不执行后续行为；未知字段和空查询不放行', () => {
    expect(sequenceOutcome(project([rawRead()]), { copied: 4 })).toBeUndefined();
    expect(() => project([{ ...rawRead(), guessed: true }])).toThrow('guessed');
    expect(() =>
      project([
        {
          ...rawRead(),
          buffSettings: { ...rawRead().buffSettings, tagQuery: { queryType: 'HasAny', tags: [] } },
        },
      ]),
    ).toThrow('unsupported');
  });
});

describe('当前 Buff 时间暂停投影', () => {
  const rawPause = (isPaused: boolean) => ({
    ...meta,
    $type: 'Beyond.Gameplay.Core.PauseBuffTime+Data, Gameplay.Beyond',
    isPaused,
  });

  it('保留 PauseBuffTime 的暂停与恢复状态', () => {
    expect(project([rawPause(true), rawPause(false)]).steps).toEqual([
      { kind: 'setCurrentBuffTimePaused', parameters: { paused: true } },
      { kind: 'setCurrentBuffTimePaused', parameters: { paused: false } },
    ]);
  });

  it('拒绝在没有当前 Buff 实例的主动技能上下文执行', () => {
    expect(() =>
      project([rawPause(true)], {
        ...context,
        actionOwnerTarget: 'caster',
        actionTargetTarget: 'caster',
      }),
    ).toThrow('PauseBuffTime requires a current Buff action owner');
  });
});
