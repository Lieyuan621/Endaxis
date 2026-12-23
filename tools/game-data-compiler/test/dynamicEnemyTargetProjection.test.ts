import {
  extractGraphDataNodes,
  extractResourceDataNodes,
} from '../src/compiler/extractGraphDataNodes.ts';
import { graphBattle } from '../../../src/application/simulation/testSupport/skillGraphFixture';

/** 验证目标组读写保留：动态查询可为空，分支内静态查询不能丢失后续读取需要的写入。 */
import { describe, expect, it } from 'vitest';
import { compileCombatActionSequenceSource } from '../src/compiler/buffs/buffRuntimeProjection.ts';
import { compileActiveSkillRuntimeProjectionSource } from '../src/compiler/skills/activeSkillRuntimeProjection.ts';
import { collectCompiledBuffApplications } from '../src/compiler/references/compiledReferences.ts';
import type { CombatActionProjectionContextSource } from '../src/compiler/combatProjectionCommon.ts';
import { parseKnownNativeActionSequenceSource } from '../src/source/actionLeaf.ts';
import {
  createActionGraphBuilder,
  readActionGraphChain,
} from '../src/compiler/actions/actionGraphBuilder.ts';
import type { CompiledBuffStepSource } from '../src/compiler/actions/combatActionProjectionTypes.ts';
import { compileGraphSequence } from './support/graphSequence.ts';

import { fixtureGameplayTagRegistry } from './gameplayTagFixtures.ts';
import {
  ownerSpawnedAbilityEntityFindTargetActionFixture,
  activeSkillFixture,
  scalarFixture,
  targetFixture,
} from './sourceFixtures.ts';

const meta = {
  isEnable: true,
  priorityLevel: 'Default',
  priorityOffset: 0,
  serverActionIndex: 1,
};

function sequence(actionData: unknown[]) {
  return {
    onlyExecuteWhenSourceIsMainChar: false,
    onlyExecuteWhenSourceIsGuard: false,
    actionData,
  };
}

function applyBuff(targetSource: string, targetGroupKey = '') {
  return {
    ...meta,
    $type: 'Example.CreateBuffAction+Data, Example',
    buffs: [
      {
        buffId: 'test_buff',
        assignBlackboard: false,
        assignItems: [],
        readIdFromBlackboard: false,
        buffIdKey: '',
      },
    ],
    count: scalarFixture(1),
    targetSettings: targetFixture(targetSource, undefined, targetGroupKey),
    buffSource: 'ActionSource',
    contextKey: '',
    autoFinishByAction: false,
    inheritSkillIdList: [],
    finishWithNextSkillIfNotInherited: true,
    asChildBuff: false,
    inheritSourceSkillCastId: true,
    inheritSourceSkillCastInfo: true,
    isExtra: false,
    passTargetGroupsToBuff: false,
    overrideBuffIconDuration: false,
    buffIconDurationSource: { durationSourceType: 'AbilityEntity', timedMarkerId: '' },
  };
}

function project(
  kind: 'forEach' | 'applyBuff',
  group: string,
  abilityEntityEvent: boolean,
  intervalSeconds?: number,
) {
  const query = {
    ...ownerSpawnedAbilityEntityFindTargetActionFixture(),
    ...(intervalSeconds === undefined
      ? {}
      : {
          $type: 'Example.ContinuousFindTargetAction+Data, Example',
          findInterval: intervalSeconds,
        }),
    targetGroupKey: group,
    selectorData: {
      finderData: { $type: 'Example.Selector+InFightEnemyFinder+Data, Example' },
      validatorData: [
        {
          $type: 'Example.Selector+TagValidator+Data, Example',
          query: { queryType: 'HasAny', tags: [{ tagId: -1369794537 }] },
        },
      ],
      postProcessorData: [],
    },
  };
  const consumer =
    kind === 'forEach'
      ? {
          ...meta,
          $type: 'Example.ForEachAction+Data, Example',
          target: targetFixture('Context', undefined, group),
          action: sequence([applyBuff('Target')]),
        }
      : applyBuff('Context', group);
  const context: Omit<CombatActionProjectionContextSource, 'graph'> = {
    gameplayTagRegistry: fixtureGameplayTagRegistry,
    actionOwnerTarget: abilityEntityEvent ? 'currentAbilityEntity' : 'caster',
    actionSourceTarget: 'caster',
    actionTargetTarget: abilityEntityEvent ? 'eventSource' : 'enemy',
  };
  const builder = createActionGraphBuilder<CompiledBuffStepSource>();
  const entry = compileCombatActionSequenceSource(
    parseKnownNativeActionSequenceSource(sequence([query, consumer]), 'test.sequence', {}),
    { ...context, graph: builder },
  );
  const graph = builder.finish();
  return {
    entry,
    graph,
    steps: readActionGraphChain(graph, entry),
  };
}

describe('动态敌人集合的投影', () => {
  it.each(['Normal', 'NoInteractive'])(
    '命中盒 %s 的包含与排除查询不受固定首敌推断影响',
    targetObjectType => {
      for (const contains of [true, false]) {
        const builder = createActionGraphBuilder<CompiledBuffStepSource>();
        const query = {
          ...ownerSpawnedAbilityEntityFindTargetActionFixture(),
          targetGroupKey: 'selected',
          selectorData: {
            finderData: {
              $type: 'Example.Selector+HitBoxFinder+Data, Example',
              factionTarget: 'Anti',
              targetObjectType,
              checkAlive: true,
              containsUnMarkable: false,
              autoSetTargetFaction: true,
              targetFactionType: 0,
            },
            validatorData: contains
              ? [
                  {
                    $type: 'Example.Selector+TargetContainsValidator+Data, Example',
                    parentTargetSettings: targetFixture('Context', undefined, 'parents'),
                  },
                ]
              : [],
            postProcessorData: contains
              ? []
              : [
                  {
                    $type: 'Example.Selector+ExcludeTarget+Data, Example',
                    excludedTargetSettings: targetFixture('Target'),
                  },
                ],
          },
        };
        const entry = compileCombatActionSequenceSource(
          parseKnownNativeActionSequenceSource(sequence([query]), 'hitbox', {}),
          {
            graph: builder,
            actionOwnerTarget: 'caster',
            actionSourceTarget: 'caster',
            actionTargetTarget: 'enemy',
            staticEnemyTargetGroupKeys: new Set(['selected']),
            materializedTargetGroupKeys: new Set(['selected']),
          },
        );
        const graph = builder.finish();
        expect(readActionGraphChain(graph, entry)[0]).toMatchObject({
          kind: 'findTargets',
          parameters: { query: { kind: contains ? 'intersection' : 'exclude' } },
        });
        expect(compileGraphSequence(entry, graph).entry).toBe(entry.$sequence);
      }
    },
  );
  it('持续查询保留原生间隔和动态筛选', () => {
    expect(project('applyBuff', 'filtered', false, 0.5).steps[0]).toMatchObject({
      kind: 'findTargets',
      parameters: {
        continuousIntervalSeconds: 0.5,
        query: { kind: 'enemyByTags' },
      },
    });
  });

  it('按 Buff 智能选择以动作来源为宿主，交给运行时决策回退', () => {
    const builder = createActionGraphBuilder<CompiledBuffStepSource>();
    const query = {
      ...ownerSpawnedAbilityEntityFindTargetActionFixture(),
      targetGroupKey: 'selected',
      selectorOwner: 'ActionSource',
      selectorData: {
        finderData: {
          $type: 'Example.Selector+SmartTargetFinder+Data, Example',
          selectSetting: {
            smartTargetSelectStrategy: 'SelectByBuff',
            smartTargetBuffIds: [{ buffId: 'absent_buff' }],
            smartTargetTagQuery: { queryType: 'HasAny', tags: [] },
            smartTargetBuffFindSettings: {
              checkType: 'Id',
              buffIdList: [],
              tagQuery: { queryType: 'HasAny', tags: [] },
            },
          },
          useCustomRange: false,
          range: scalarFixture(0),
          limitFallbackRange: false,
        },
        validatorData: [],
        postProcessorData: [],
      },
    };
    const entry = compileCombatActionSequenceSource(
      parseKnownNativeActionSequenceSource(sequence([query]), 'smartTarget', {}),
      {
        graph: builder,
        actionOwnerTarget: 'caster',
        actionSourceTarget: 'caster',
        actionTargetTarget: 'enemy',
      },
    );
    const graph = builder.finish();
    expect(readActionGraphChain(graph, entry)).toMatchObject([
      {
        kind: 'findTargets',
        parameters: {
          owner: { kind: 'source' },
          query: { kind: 'smartTargetByBuff', buffIds: ['absent_buff'] },
        },
      },
    ]);
  });

  it.each([
    ['forEach', 'filtered', false],
    ['forEach', 'another_group', true],
    ['applyBuff', 'filtered', false],
    ['applyBuff', 'another_group', true],
  ] as const)('%s 通过 %s 的查询结果选取接收者（实体事件=%s）', (kind, group, entityEvent) => {
    const projected = project(kind, group, entityEvent);
    expect(projected.steps[0]).toMatchObject({
      kind: 'findTargets',
      parameters: { query: { kind: 'enemyByTags' }, saveToContextKey: group },
    });
    const loopStep = projected.steps[1]!;
    expect(loopStep).toMatchObject({
      kind: kind === 'forEach' ? 'forEachContextTarget' : 'applyBuff',
      parameters: { targets: { kind: 'context', key: group } },
    });
    // 生命周期闭包保留宿主种类；原生显式循环与 CreateBuff 内部遍历共用目标查询。
    expect(collectCompiledBuffApplications(projected.graph)).toEqual([
      { buffId: 'test_buff', target: 'enemy' },
    ]);

    const resultReceipts = graphBattle(extractGraphDataNodes(projected.graph), {
      entry: projected.entry.$sequence!,
      buffs: { test_buff: { stackingType: 'unique' } },
    })
      .run()
      .receiptHistory.toArray();
    expect(resultReceipts.some(e => e.data?.buffId === 'test_buff')).toBe(false);
  });
});

describe('跨时间段的目标组读写', () => {
  it.each([true, false])(
    '保留非主控分支的静态查询，后续数量读取有对应写入（主控=%s）',
    controlled => {
      const group = 'secondary_targets';
      const branch = (condition: unknown, whenTrue: unknown[], whenFalse: unknown[]) => ({
        ...meta,
        $type: 'Example.IfElseAction+IfElseActionData, Example',
        conditionAction: sequence([condition]),
        succeedActions: sequence(whenTrue),
        failActions: sequence(whenFalse),
        alwaysNext: true,
      });
      const mainCharacter = {
        ...meta,
        $type: 'Example.Conditions.CheckMainCharacterCondition+Data, Example',
        checkTarget: targetFixture('Owner'),
      };
      const count = (source: string, key = '') => ({
        ...meta,
        $type: 'Example.Conditions.CheckEntityNum+Data, Example',
        checkTarget: targetFixture(source, undefined, key),
        minNum: 1,
        containsHittableTarget: false,
        compareType: 'GE',
        excludeDeadEntity: false,
        storeKey: '',
      });
      const query = (finder: Record<string, unknown>) => ({
        ...ownerSpawnedAbilityEntityFindTargetActionFixture(),
        targetGroupKey: group,
        selectorData: { finderData: finder, validatorData: [], postProcessorData: [] },
      });
      const writer = branch(
        mainCharacter,
        [],
        [
          branch(
            count('Target'),
            [query({ $type: 'Example.Selector+AllEnemyFinder+Data, Example' })],
            [
              query({
                $type: 'Example.Selector+FixedPointFinder+Data, Example',
                positionOffset: { x: 0, y: 0, z: 8 },
                rotationOffset: { x: 0, y: 0, z: 0, w: 1 },
                snapToNavmesh: false,
                sampleRadius: scalarFixture(0),
              }),
            ],
          ),
        ],
      );
      const reader = branch(
        mainCharacter,
        [applyBuff('Owner')],
        [branch(count('Context', group), [applyBuff('Target')], [])],
      );
      const skill = activeSkillFixture('test_cross_timeline');
      skill.actionGroupData = {
        passiveEventActions: [],
        timelineActions: [writer, reader].map((action, index) => ({
          _startFrame: index * 2,
          _endFrame: index * 2 + 1,
          _sequenceActionData: sequence([action]),
          forceSyncAnimData: {
            forceSync: false,
            montageName: '',
            targetFrame: 0,
            playbackSpeed: 1,
          },
        })),
      };
      const projected = compileActiveSkillRuntimeProjectionSource({
        value: skill,
        sourcePath: 'test.crossTimeline',
        patch: null,
        context: {
          gameplayTagRegistry: fixtureGameplayTagRegistry,
          actionOwnerTarget: 'caster',
          actionSourceTarget: 'caster',
          actionTargetTarget: 'enemy',
        },
      });
      expect(projected.scheduledSequences).toHaveLength(2);
      const receiptEntries = graphBattle(extractResourceDataNodes(projected.actionGraph), {
        scheduledSequences: projected.scheduledSequences,
        controlled,
        buffs: { test_buff: { stackingType: 'unique' } },
      })
        .run()
        .receiptHistory.toArray();
      expect(
        receiptEntries
          .filter(e => e.event === 'BuffApplied' && e.data?.buffId === 'test_buff')
          .map(e => e.targetId),
      ).toEqual([controlled ? 'owner' : 'enemy']);
    },
  );
});

describe('目标转换保留运行时写入', () => {
  it('目标组被静态证明为敌人时，复制仍读取本次动作输入', () => {
    const builder = createActionGraphBuilder<CompiledBuffStepSource>();
    const entry = compileCombatActionSequenceSource(
      parseKnownNativeActionSequenceSource(
        sequence([
          {
            ...meta,
            $type: 'Beyond.Gameplay.Core.ConvertToTargetContext+Data, Gameplay.Beyond',
            convertFrom: targetFixture('Target'),
            targetGroupKey: 'selected',
            operationType: 'None',
            translateOperation: 'Rotate180DegAroundRef',
            translationRef: 'ActionSource',
            translationDeg: 0,
            excludeTarget: 'InputTarget',
            blackboardVector3: { x: scalarFixture(0), y: scalarFixture(0), z: scalarFixture(0) },
          },
        ]),
        'convert',
        {},
      ),
      {
        graph: builder,
        actionOwnerTarget: 'caster',
        actionSourceTarget: 'caster',
        actionTargetTarget: 'enemy',
        staticEnemyTargetGroupKeys: new Set(['selected']),
        materializedTargetGroupKeys: new Set(['selected']),
      },
    );
    const graph = builder.finish();
    expect(readActionGraphChain(graph, entry)).toMatchObject([
      {
        kind: 'copyContextTargets',
        parameters: { source: { kind: 'inputTarget' }, saveToContextKey: 'selected' },
      },
    ]);
  });
});

it('未知成员种类的 Context 保留完整循环和输入组引用', () => {
  const builder = createActionGraphBuilder<CompiledBuffStepSource>();
  const entry = compileCombatActionSequenceSource(
    parseKnownNativeActionSequenceSource(
      sequence([
        {
          ...meta,
          $type: 'Example.ForEachAction+Data, Example',
          target: targetFixture('Context', undefined, 'external'),
          action: sequence([applyBuff('Target')]),
        },
      ]),
      'test.externalContextLoop',
      {},
    ),
    {
      graph: builder,
      gameplayTagRegistry: fixtureGameplayTagRegistry,
      actionOwnerTarget: 'caster',
      actionSourceTarget: 'caster',
      actionTargetTarget: 'enemy',
    },
  );
  expect(readActionGraphChain(builder.finish(), entry)).toMatchObject([
    { kind: 'forEachContextTarget', parameters: { targets: { kind: 'context', key: 'external' } } },
  ]);
});

it('跨时间段的限数敌人查询保留宿主类型，但不把集合折叠成唯一敌人', () => {
  const query = {
    ...ownerSpawnedAbilityEntityFindTargetActionFixture(),
    targetGroupKey: 'enemies',
    selectorData: {
      finderData: { $type: 'Example.Selector+AllEnemyFinder+Data, Example' },
      validatorData: [],
      postProcessorData: [
        {
          $type: 'Example.Selector+PriorityFilter+Data, Example',
          filterType: 'DistanceFromCenterDes',
          onlyReserveMaxPriorityTargets: false,
          limitMaxNum: true,
          maxNum: 2,
          processTargetType: 'Targets',
          buffFilterSettings: {
            buffSettings: {
              checkType: 'Id',
              buffIdList: [],
              tagQuery: { queryType: 'HasAny', tags: [] },
            },
            buffStackNumType: 'BuffCount',
          },
        },
      ],
    },
  };
  const loop = {
    ...meta,
    $type: 'Example.ForEachAction+Data, Example',
    target: targetFixture('Context', undefined, 'enemies'),
    action: sequence([applyBuff('Target')]),
  };
  const skill = activeSkillFixture('test_enemy_members');
  skill.actionGroupData = {
    passiveEventActions: [],
    timelineActions: [query, loop].map((action, index) => ({
      _startFrame: index * 2,
      _endFrame: index * 2 + 1,
      _sequenceActionData: sequence([action]),
      forceSyncAnimData: { forceSync: false, montageName: '', targetFrame: 0, playbackSpeed: 1 },
    })),
  };
  const projected = compileActiveSkillRuntimeProjectionSource({
    value: skill,
    sourcePath: 'test.enemyMembers',
    patch: null,
    context: {
      gameplayTagRegistry: fixtureGameplayTagRegistry,
      actionOwnerTarget: 'caster',
      actionSourceTarget: 'caster',
      actionTargetTarget: 'enemy',
    },
  });
  expect(collectCompiledBuffApplications(projected.actionGraph.main)).toEqual([
    { buffId: 'test_buff', target: 'enemy' },
  ]);
  const receiptEntries = graphBattle(extractResourceDataNodes(projected.actionGraph), {
    scheduledSequences: projected.scheduledSequences,
    enemyCount: 3,
    buffs: { test_buff: { stackingType: 'unique' } },
  })
    .run()
    .receiptHistory.toArray();
  expect(
    receiptEntries
      .filter(e => e.event === 'BuffApplied' && e.data?.buffId === 'test_buff')
      .map(e => e.targetId),
  ).toEqual(['enemy:2', 'enemy:1']);
});

it.each(['Target', 'Context'] as const)('敌人 ForEach 保留 %s 对应的输入来源', targetSource => {
  const builder = createActionGraphBuilder<CompiledBuffStepSource>();
  const entry = compileCombatActionSequenceSource(
    parseKnownNativeActionSequenceSource(
      sequence([
        {
          ...meta,
          $type: 'Example.ForEachAction+Data, Example',
          target: targetFixture(
            targetSource,
            undefined,
            targetSource === 'Context' ? 'enemies' : '',
          ),
          action: sequence([applyBuff('Target')]),
        },
      ]),
      'test.enemyLoop',
      {},
    ),
    {
      graph: builder,
      actionOwnerTarget: 'caster',
      actionSourceTarget: 'caster',
      actionTargetTarget: 'enemy',
      staticEnemyTargetGroupKeys: new Set(['enemies']),
    },
  );
  const graph = builder.finish();
  expect(readActionGraphChain(graph, entry)).toMatchObject([
    {
      kind: 'forEachContextTarget',
      parameters: {
        targets:
          targetSource === 'Target' ? { kind: 'inputTarget' } : { kind: 'context', key: 'enemies' },
      },
    },
  ]);
});
