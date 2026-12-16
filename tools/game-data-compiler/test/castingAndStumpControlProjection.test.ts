import { fixtureGameplayTagRegistry } from './gameplayTagFixtures.ts';
import { parseTargetReferenceSource } from '../src/source/target.ts';
import { gameplayTagIdFromPath } from '../src/source/nativeGameplayTags.ts';
import { describe, expect, it } from 'vitest';

import { compileBuffLeafNode } from '../src/compiler/actions/combatEntityAndTimeProjection.ts';
import { compileActionNode } from '../src/compiler/actions/combatActionLeafProjection.ts';
import { compileEventCondition } from '../src/compiler/conditions/combatConditionProjection.ts';
import { canOmitUnusedNativeCondition } from '../src/compiler/optimization/nativeConditionUsage.ts';
import {
  isDynamicSingleEnemyTagTargetGroup,
  isStaticSingleEnemyTargetGroup,
  type CombatActionProjectionContextSource,
} from '../src/compiler/combatProjectionCommon.ts';
import {
  parseKnownNativeActionLeafSource,
  parseKnownNativeActionSequenceSource,
} from '../src/source/actionLeaf.ts';
import { compileCombatActionSequenceSource } from '../src/compiler/buffs/buffRuntimeProjection.ts';
import {
  createActionGraphBuilder,
  readActionGraphChain,
} from '../src/compiler/actions/actionGraphBuilder.ts';
import type { CompiledBuffStepSource } from '../src/compiler/actions/combatActionProjectionTypes.ts';

/** 图编译包装：返回入口同层动作数组，保持旧断言的扁平比较形状。 */
function projectSequence(
  source: Parameters<typeof compileCombatActionSequenceSource>[0],
  context: Omit<CombatActionProjectionContextSource, 'graph'>,
) {
  const builder = createActionGraphBuilder<CompiledBuffStepSource>();
  const entry = compileCombatActionSequenceSource(source, { ...context, graph: builder });
  return { steps: readActionGraphChain(builder.finish(), entry) };
}
import { scalarFixture, targetFixture } from './sourceFixtures.ts';
import { withProjectionGraph } from './support/projectionContext.ts';

const META = {
  isEnable: true,
  priorityLevel: 'Default',
  priorityOffset: 0,
  serverActionIndex: 1,
} as const;

function createActiveSkillContext(): CombatActionProjectionContextSource {
  return withProjectionGraph({
    gameplayTagRegistry: fixtureGameplayTagRegistry,
    actionOwnerTarget: 'caster',
    actionSourceTarget: 'caster',
    actionTargetTarget: 'enemy',
    staticEnemyTargetGroupKeys: new Set(['tar']),
  });
}

/** 每次叶子编译使用独立图构建器；结果中的分支引用在该图内解析。 */
const leafContext = createActiveSkillContext;

it('实体标签动作保留运行时目标查询，不能作为输入表现裁剪', () => {
  const leaf = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.AddTagAction+Data, Gameplay.Beyond',
      tagOwner: targetFixture('Owner'),
      useBlackboard: false,
      tags: [{ tagId: -496376350 }],
      tag: { useBlackboardKey: false, value: '', blackboardKey: '' },
    },
    'fixture.AddTagAction',
    {},
  );
  expect(compileActionNode(node(leaf), new Set(), new Map(), leafContext())).toEqual([
    {
      kind: 'addEntityTags',
      parameters: { targets: { kind: 'owner' }, tags: ['Status/DisableCastComboSkill'] },
    },
  ]);
});

it.each([
  ['仅过滤', ['Status/DisableRootMotionRotate'], []],
  [
    '混合标签',
    ['Status/DisableRootMotionRotate', 'Status/DisableDash'],
    [
      {
        kind: 'addEntityTags',
        parameters: { targets: { kind: 'owner' }, tags: ['Status/DisableDash'] },
      },
    ],
  ],
] as const)('实体标签审查后再投影：%s', (_name, tags, expected) => {
  const leaf = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.AddTagAction+Data, Gameplay.Beyond',
      tagOwner: targetFixture('Owner'),
      useBlackboard: false,
      tags: tags.map(tag => ({ tagId: gameplayTagIdFromPath(tag) })),
      tag: { useBlackboardKey: false, value: '', blackboardKey: '' },
    },
    'fixture.AddTagAction',
    {},
  );
  expect(compileActionNode(node(leaf), new Set(), new Map(), leafContext())).toEqual(expected);
});

it('来源目录中已知但未审查的实体标签仍阻止编译', () => {
  const leaf = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.AddTagAction+Data, Gameplay.Beyond',
      tagOwner: targetFixture('Owner'),
      useBlackboard: false,
      tags: [{ tagId: gameplayTagIdFromPath('Status/Immobilized') }],
      tag: { useBlackboardKey: false, value: '', blackboardKey: '' },
    },
    'fixture.AddTagAction',
    {},
  );
  expect(() => compileActionNode(node(leaf), new Set(), new Map(), leafContext())).toThrow(
    'unreviewed entity tag "Status/Immobilized"',
  );
});

it('专属 HUD 通知保留 Context 查询，不限制为 Owner/Source 或静态单干员', () => {
  const action = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.NotifyCharPassiveUIAction+Data, Gameplay.Beyond',
      target: { ...targetFixture('Context'), targetGroupKey: 'recipients' },
      value: scalarFixture(3),
    },
    'fixture.passiveUi',
    {},
  );
  expect(compileActionNode(node(action), new Set(), new Map(), leafContext())).toMatchObject([
    {
      kind: 'setCharacterPassiveUiValue',
      parameters: {
        target: { kind: 'context', key: 'recipients' },
        value: { kind: 'constant', value: 3 },
      },
    },
  ]);
});

it('能力实体目标写入保留实际查询，不因敌人别名或静态空组省略动作', () => {
  const action = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.SetAbilityEntityTarget+Data, Gameplay.Beyond',
      targetSettings: { ...targetFixture('Context'), targetGroupKey: 'body' },
    },
    'fixture.setEntityTarget',
    {},
  );
  const context = withProjectionGraph({
    actionOwnerTarget: 'currentAbilityEntity',
    actionSourceTarget: 'caster',
    actionTargetTarget: 'enemy',
  });
  const replace = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.TargetPostProcessorAction+Data, Gameplay.Beyond',
      target: targetFixture('Target'),
      source: targetFixture('Source'),
      centerPos: targetFixture('Target'),
      direction: {
        directionType: 'SourceForward',
        sourceMountPoint: 'None',
        targetMountPoint: 'None',
        customSourceAndTarget: false,
        clampToXZ: true,
        invertDirection: false,
      },
      validatorData: [],
      postProcessorData: [
        { $type: 'Beyond.Gameplay.Core.Selector+ReplacePartWithMainBody+Data, Gameplay.Beyond' },
      ],
      targetGroupKey: 'body',
    },
    'fixture.replacePart',
    {},
  );
  const replaced = compileBuffLeafNode(node(replace), new Set(), new Map(), {
    ...context,
    actionTargetTarget: 'enemy',
  });
  for (const state of [
    replaced.state,
    new Map([['body', 'dynamicEnemy'] as const]),
    new Map([['body', 'empty'] as const]),
  ]) {
    expect(compileBuffLeafNode(node(action), new Set(), state, context).steps).toEqual([
      { kind: 'setAbilityEntityTarget', parameters: { targets: { kind: 'context', key: 'body' } } },
    ]);
  }
});

it('MoveGaitAction 保留干员闪避所需约束，敌人步态不进入木桩运行时', () => {
  const sequence = parseKnownNativeActionSequenceSource(
    {
      actionData: [
        {
          ...META,
          $type: 'Beyond.Gameplay.Core.MoveGaitAction+Data, Gameplay.Beyond',
          minGait: 'Walk',
          maxGait: 'Run',
        },
      ],
      onlyExecuteWhenSourceIsMainChar: false,
      onlyExecuteWhenSourceIsGuard: false,
    },
    'fixture.gait',
    {},
  );
  const node = sequence.actions[0]!;
  expect(compileBuffLeafNode(node, new Set(), new Map(), leafContext()).steps).toEqual([
    { kind: 'limitMovementGait', parameters: { min: 'Walk', max: 'Run' } },
  ]);
  expect(
    compileBuffLeafNode(node, new Set(), new Map(), {
      ...leafContext(),
      actionOwnerTarget: 'buffOwner',
      fixedBuffOwnerTarget: 'enemy',
    }).steps,
  ).toEqual([]);
});

it.each([
  ...(['ActionOwner', 'ActionSource'] as const).flatMap(selectorOwner =>
    (['ActionOwner', 'ContextTarget', 'InputTarget'] as const).map(center => ({
      selectorOwner,
      center,
      explicitFaction: false,
    })),
  ),
  { selectorOwner: 'ActionOwner' as const, center: 'InputTarget' as const, explicitFaction: true },
  { selectorOwner: 'ActionSource' as const, center: 'ActionOwner' as const, explicitFaction: true },
])(
  '能力实体友方命中盒保留宿主查询与后续按身份排除：%s',
  ({ selectorOwner, center, explicitFaction }) => {
    const action = parseKnownNativeActionLeafSource(
      {
        $type: 'Beyond.Gameplay.Core.FindTargetAction+FindTargetActionData, Gameplay.Beyond',
        isEnable: true,
        priorityLevel: 'Default',
        priorityOffset: 0,
        serverActionIndex: 1,
        targetGroupKey: 'tar',
        center,
        centerContextKey: 'inactive-center-key',
        useCenterEntityMountPoint: false,
        centerMountPoint: 'None',
        centerToGround: false,
        selectorOwner,
        selectorOwnerContextKey: 'inactive-owner-key',
        selectorData: {
          finderData: {
            $type: 'Beyond.Gameplay.Core.Selector+HitBoxFinder+Data, Gameplay.Beyond',
            checkAlive: true,
            autoSetTargetFaction: !explicitFaction,
            containsUnMarkable: false,
            factionTarget: 'Ally',
            targetFactionType: explicitFaction ? 'Bad' : 0,
            targetObjectType: 'Normal',
            checkIntUnSelectableTag: true,
          },
          validatorData: [],
          postProcessorData: [],
        },
        selectorDirection: 'SourceForward',
        target: 'ActionSource',
        contextKey: '',
        useAdvancedDirectionSetting: false,
        advancedSelectorDirection: {
          directionType: 'SourceForward',
          sourceMountPoint: 'None',
          targetMountPoint: 'None',
          customSourceAndTarget: false,
          clampToXZ: true,
          invertDirection: false,
        },
      },
      'fixture.action',
      {},
    );
    const result = compileBuffLeafNode(
      node(action),
      new Set(),
      new Map(),
      withProjectionGraph({
        actionOwnerTarget: 'currentAbilityEntity',
        actionSourceTarget: 'caster',
        actionTargetTarget: 'actionInputTarget',
      }),
    );
    expect(result.steps).toEqual([
      {
        kind: 'findTargets',
        parameters: {
          owner: { kind: selectorOwner === 'ActionSource' ? 'source' : 'owner' },
          ...(center === 'InputTarget' ? { center: { kind: 'inputTarget' } } : {}),
          ...(center === 'ContextTarget'
            ? { center: { kind: 'context', key: 'inactive-center-key' } }
            : {}),
          saveToContextKey: 'tar',
          query: {
            kind: 'factionHitBox',
            ...(explicitFaction ? { targetFactions: ['bad'] } : {}),
            factionTarget: 'ally',
            owner: { kind: selectorOwner === 'ActionSource' ? 'source' : 'owner' },
            checkAlive: true,
            containsUnmarkable: false,
            replacePartsWithMainBodies: false,
          },
        },
      },
    ]);
    expect(result.state.get('tar')).toBe(explicitFaction ? 'dynamicEnemy' : 'runtimeTargets');
    const exclusion = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.TargetPostProcessorAction+Data, Gameplay.Beyond',
        target: targetFixture('Context', undefined, 'tar'),
        centerPos: targetFixture('Target'),
        source: targetFixture('Source'),
        direction: {
          directionType: 'SourceForward',
          sourceMountPoint: 'None',
          targetMountPoint: 'None',
          customSourceAndTarget: false,
          clampToXZ: true,
          invertDirection: false,
        },
        validatorData: [],
        postProcessorData: [
          {
            $type: 'Beyond.Gameplay.Core.Selector+ExcludeTarget+Data, Gameplay.Beyond',
            excludedTargetSettings: targetFixture('Target'),
            processTargetType: 'Targets',
          },
        ],
        targetGroupKey: 'tar',
      },
      'fixture.exclusion',
      {},
    );
    const excluded = compileBuffLeafNode(
      node(exclusion),
      new Set(),
      result.state,
      withProjectionGraph({
        actionOwnerTarget: 'currentAbilityEntity',
        actionSourceTarget: 'caster',
        actionTargetTarget: 'actionInputTarget',
      }),
    );
    expect(excluded.steps).toEqual([
      {
        kind: 'copyContextTargets',
        parameters: {
          source: { kind: 'context', key: 'tar' },
          excludeTargets: { kind: 'inputTarget' },
          saveToContextKey: 'tar',
        },
      },
    ]);
    expect(excluded.state.get('tar')).toBe('runtimeTargets');
  },
);

it.each(['enemy', 'party', 'runtimeTargets', 'abilityEntity', 'spatialPoint'] as const)(
  'PickTarget 按索引读取 %s 目标组，不先补写或覆盖输入组',
  sourceKind => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.PickTargetAction+Data, Gameplay.Beyond',
        target: targetFixture('Context', undefined, 'tar'),
        index: scalarFixture(0),
        contextKey: 'picked',
      },
      'fixture.action',
      {},
    );
    const result = compileBuffLeafNode(
      node(action),
      new Set(),
      new Map([['tar', sourceKind]]),
      leafContext(),
    );
    expect(result.steps).toEqual([
      {
        kind: 'pickContextTarget',
        parameters: {
          sourceContextKey: 'tar',
          saveToContextKey: 'picked',
          index: { kind: 'constant', value: 0 },
        },
      },
    ]);
    expect(result.state.get('picked')).toBe('runtimeTargets');
  },
);

function node(value: ReturnType<typeof parseKnownNativeActionLeafSource>) {
  return {
    sourcePath: 'fixture.action',
    metadata: {
      nativeType: 'Example.fixture+Data, Example',
      nativeName: 'fixture',
      enabled: true,
      priorityLevel: 'Default',
      priorityOffset: 0,
      serverActionIndex: 1,
    },
    body: { kind: 'leaf' as const, value },
  };
}

function blowOff(deadOption: string | number) {
  return parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.BlowOffEnemyAction+Data, Gameplay.Beyond',
      attackerTargetSettings: targetFixture('Owner'),
      targetSettings: targetFixture('Context', undefined, 'tar'),
      blowOffDistance: scalarFixture(3.2),
      distanceRandomRange: scalarFixture(0.2),
      overwriteHeight: false,
      blowOffHeight: scalarFixture(0),
      directionSettings: {
        directionType: 'SourceToTarget',
        sourceMountPoint: 'None',
        targetMountPoint: 'None',
        customSourceAndTarget: false,
        clampToXZ: true,
        invertDirection: false,
      },
      totalTime: scalarFixture(0),
      isExtra: false,
      deadOption,
    },
    'fixture.action',
    {},
  );
}

it('木桩控制动作使用与物理异常相同的原生死活枚举读取器', () => {
  expect(blowOff(0)).toEqual(blowOff('AllValid'));
  expect(blowOff(2)).toEqual(blowOff('OnlyDead'));
  expect(() => blowOff(3)).toThrow('deadOption');
});

describe('施法输入限制与木桩物理控制投影', () => {
  const pull = {
    ...META,
    $type: 'Beyond.Gameplay.Core.PullAction+Data, Gameplay.Beyond',
    targetSettings: targetFixture('Context', undefined, 'tar'),
    destination: targetFixture('Owner'),
    pullSpeedUseBb: false,
    pullSpeed: 1,
    pullSpeedBb: '',
    isInfinity: false,
    pullDuration: 1,
    stopTolerance: 0,
    unmovable: false,
    finishPullByAction: false,
    pullTargetType: 'Enemy',
    fixedDistanceMode: false,
    attenuationBySuperArmor: false,
    attenuationValues: [],
  };

  it.each(['Enemy', 'Character'])('Pull 来源保留原生目标类型 %s', pullTargetType => {
    expect(
      parseKnownNativeActionLeafSource({ ...pull, pullTargetType }, 'fixture.action', {}),
    ).toMatchObject({ action: { kind: 'pull', targetType: pullTargetType } });
  });
  it('Pull 拒绝并不存在的 All 目标类型', () => {
    expect(() =>
      parseKnownNativeActionLeafSource({ ...pull, pullTargetType: 'All' }, 'fixture.action', {}),
    ).toThrow('pullTargetType');
  });
  it('Pull 缺省继续策略保留为 false，不删除执行结果', () => {
    const old = parseKnownNativeActionLeafSource(pull, 'fixture.action', {});
    const current = parseKnownNativeActionLeafSource(
      { ...pull, alwaysNext: false },
      'fixture.action',
      {},
    );
    expect(current).toEqual(old);
    expect(compileBuffLeafNode(node(current), new Set(), new Map(), leafContext())).toMatchObject({
      steps: [{ kind: 'pull', parameters: { targetType: 'Enemy', alwaysNext: false } }],
    });
  });

  it.each([0, 'false', null, undefined])('Pull 非法返回策略继续阻断 %j', alwaysNext => {
    expect(() =>
      parseKnownNativeActionLeafSource({ ...pull, alwaysNext }, 'fixture.action', {}),
    ).toThrow('alwaysNext');
  });

  it.each([false, true])('Pull 保留 Owner 查询和继续策略，alwaysNext=%s', alwaysNext => {
    const source = parseKnownNativeActionLeafSource(
      { ...pull, alwaysNext, targetSettings: targetFixture('Owner') },
      'fixture.action',
      {},
    );
    expect(compileBuffLeafNode(node(source), new Set(), new Map(), leafContext())).toMatchObject({
      steps: [{ kind: 'pull', parameters: { targets: { kind: 'owner' }, alwaysNext } }],
    });
  });

  it('Pull 来源保留继续策略，省略位移后保留前后有效动作的顺序', () => {
    const parse = (actionData: unknown[]) =>
      parseKnownNativeActionSequenceSource(
        {
          actionData,
          onlyExecuteWhenSourceIsMainChar: false,
          onlyExecuteWhenSourceIsGuard: false,
        },
        'sequence',
        {},
      );
    const write = (key: string) => ({
      ...META,
      $type: 'Beyond.Gameplay.Core.SimpleCalcBBAction+Data, Gameplay.Beyond',
      key,
      operation: 'Add',
      value1: scalarFixture(1),
      value2: scalarFixture(2),
    });
    const current = {
      ...pull,
      alwaysNext: true,
      destination: targetFixture('Context', undefined, 'mainPos'),
    };
    expect(parseKnownNativeActionLeafSource(current, 'pull', {})).toMatchObject({
      family: 'stumpControl',
      action: { kind: 'pull', alwaysNext: true },
    });
    const result = projectSequence(
      parse([write('before'), current, write('after')]),
      createActiveSkillContext(),
    );
    expect(result.steps[1]).toMatchObject({
      kind: 'pull',
      parameters: {
        destination: { kind: 'context', key: 'mainPos' },
        alwaysNext: true,
      },
    });
    expect({ steps: result.steps.filter(step => step.kind !== 'pull') }).toEqual(
      projectSequence(parse([write('before'), write('after')]), createActiveSkillContext()),
    );
  });

  it('Pull 保留运行时目标组和原生条件动作序列', () => {
    const parse = (actionData: unknown[]) =>
      parseKnownNativeActionSequenceSource(
        {
          actionData,
          onlyExecuteWhenSourceIsMainChar: false,
          onlyExecuteWhenSourceIsGuard: false,
        },
        'sequence',
        {},
      );
    expect(
      projectSequence(
        parse([
          {
            ...pull,
            alwaysNext: true,
            targetSettings: targetFixture('Context', undefined, 'unknown'),
          },
        ]),
        createActiveSkillContext(),
      ),
    ).toMatchObject({
      steps: [
        {
          kind: 'pull',
          parameters: {
            targets: { kind: 'context', key: 'unknown' },
          },
        },
      ],
    });
    const source = parse([
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.IfElseAction+IfElseActionData, Gameplay.Beyond',
        conditionAction: {
          actionData: [{ ...pull, alwaysNext: true }],
          onlyExecuteWhenSourceIsMainChar: false,
          onlyExecuteWhenSourceIsGuard: false,
        },
        succeedActions: {
          actionData: [],
          onlyExecuteWhenSourceIsMainChar: false,
          onlyExecuteWhenSourceIsGuard: false,
        },
        failActions: {
          actionData: [],
          onlyExecuteWhenSourceIsMainChar: false,
          onlyExecuteWhenSourceIsGuard: false,
        },
        alwaysNext: true,
      },
    ]);
    const context = createActiveSkillContext();
    const entry = compileCombatActionSequenceSource(source, context);
    const graph = context.graph.finish();
    const [branch] = readActionGraphChain(graph, entry);
    expect(branch?.kind).toBe('ifElse');
    if (branch?.kind !== 'ifElse') throw new Error('expected native IfElse');
    expect(branch.condition.kind).toBe('checkActionResult');
    if (branch.condition.kind !== 'checkActionResult') throw new Error('expected action result');
    expect(readActionGraphChain(graph, branch.condition.action)).toMatchObject([
      { kind: 'pull', parameters: { alwaysNext: true } },
    ]);
  });

  it('只把已证明的 Buff Owner 职业筛选投影为干员定位条件', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckProfession+Data, Gameplay.Beyond',
        checkTarget: targetFixture('Owner'),
        professionCategories: 'Guard, Supporter, Caster',
      },
      'fixture.action',
      {},
    );
    expect(
      compileEventCondition(
        node(action),
        withProjectionGraph({
          actionOwnerTarget: 'buffOwner',
          actionSourceTarget: 'caster',
          actionTargetTarget: 'eventTarget',
        }),
      ),
    ).toEqual({
      kind: 'operatorRoleIn',
      target: { kind: 'owner' },
      roles: ['guard', 'supporter', 'caster'],
    });
  });

  it('能力实体 Buff 的 Source 生命条件读取已证明的施法干员', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckHp+Data, Gameplay.Beyond',
        hpOwner: targetFixture('Source'),
        compare: 'LE',
        isRatio: true,
        value: scalarFixture(0),
      },
      'fixture.action',
      {},
    );
    expect(
      compileEventCondition(
        node(action),
        withProjectionGraph({
          actionOwnerTarget: 'buffOwner',
          actionSourceTarget: 'caster',
          actionTargetTarget: 'currentAbilityEntity',
          fixedBuffOwnerTarget: 'currentAbilityEntity',
          fixedBuffSourceTarget: 'caster',
        }),
      ),
    ).toEqual({
      kind: 'healthCompare',
      target: { kind: 'source' },
      valueType: 'ratio',
      operator: 'lessOrEqual',
      value: { kind: 'constant', value: 0 },
    });
  });

  it('仅在动作环境来源施法已闭环时保留 Buff 查询的施法实例限制', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.CheckBuffStackNumAdvanced+Data, Gameplay.Beyond',
        checkTarget: targetFixture('Target'),
        buffSettings: {
          checkType: 'Id',
          buffIdList: ['buff_test_same_cast'],
          tagQuery: { queryType: 'HasAny', tags: [] },
        },
        buffStackNumType: 'BuffCount',
        compareType: 'LT',
        value: scalarFixture(2),
        limitSkillCastId: true,
      },
      'fixture.action',
      {},
    );
    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        actionEnvironmentSkillCastInfoIsSourceCast: true,
      }),
    ).toEqual({
      kind: 'buffIdStackCompare',
      target: { kind: 'inputTarget' },
      compareZeroWhenTargetMissing: true,
      buffIds: ['buff_test_same_cast'],
      operator: 'less',
      value: { kind: 'constant', value: 2 },
      sameSourceSkillCast: true,
    });
    expect(() => compileEventCondition(node(action), createActiveSkillContext())).toThrow(
      'Buff count requires source skill cast identity',
    );
  });

  it('主控到能力实体 Context 的零距离条件仍保留空组失败语义', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.CheckDistanceCondition+Data, Gameplay.Beyond',
        source: targetFixture('MainCharacter'),
        target: targetFixture('Context', undefined, 'center_entity'),
        distance: 8,
        lessThan: true,
        includeTargetRadius: false,
        containsHittableObj: false,
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'targetDistance',
      source: { kind: 'mainCharacter' },
      target: { kind: 'context', key: 'center_entity' },
      distance: 8,
      lessThan: true,
      includeTargetRadius: false,
      containsHittableObject: false,
    });
  });

  it('能力实体子技能可在 Owner 自身创建实体时钟定时标记', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.CreateTimedMarker+Data, Gameplay.Beyond',
        targetSettings: targetFixture('Owner'),
        markerId: { useBlackboardKey: false, value: 'self_marker', blackboardKey: '' },
        duration: scalarFixture(4),
        autoFinishByAction: true,
        useTimeDilationDt: true,
      },
      'fixture.action',
      {},
    );
    expect(
      compileBuffLeafNode(node(action), new Set(), new Map(), {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'currentAbilityEntity',
        actionTargetTarget: 'currentAbilityEntity',
      }),
    ).toEqual({
      steps: [
        {
          kind: 'createTimedMarker',
          parameters: {
            targets: { kind: 'owner' },
            markerId: 'self_marker',
            durationSeconds: { kind: 'constant', value: 4 },
            autoFinishByAction: true,
            timeDomain: 'self',
          },
        },
      ],
      state: new Map(),
    });
  });

  it('把主动技能 CheckSkillHasHit 投影为本次技能实例的命中状态', () => {
    const action = {
      family: 'condition' as const,
      action: { kind: 'skillHasHit' as const, sourceType: 'CheckSkillHasHit' },
    } as unknown as ReturnType<typeof parseKnownNativeActionLeafSource>;
    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        timelineRange: { startFrame: 12, endFrame: 13 },
      }),
    ).toEqual({ kind: 'skillHasHit' });
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'skillHasHit',
    });
  });

  it('允许在已证明的唯一木桩 Context 上读取超级护甲', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckSuperArmor+Data, Gameplay.Beyond',
        checkTarget: targetFixture('Context', undefined, 'tar'),
        compareType: 'GT',
        value: scalarFixture(10),
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'enemySuperArmorCompare',
      target: { kind: 'context', key: 'tar' },
      operator: 'greater',
      value: { kind: 'constant', value: 10 },
    });
  });

  it('允许主动技能在已证明的唯一敌人 Target 上读取敌人等级', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckEnemyRank+Data, Gameplay.Beyond',
        target: targetFixture('Target'),
        enemyRankSet: 'Elite, Boss',
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'enemyRankIn',
      target: { kind: 'inputTarget' },
      ranks: ['elite', 'boss'],
    });
    const contextAction = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckEnemyRank+Data, Gameplay.Beyond',
        target: targetFixture('Context', undefined, 'smart_target'),
        enemyRankSet: 'Elite',
      },
      'fixture.contextAction',
      {},
    );
    expect(
      compileEventCondition(node(contextAction), {
        ...createActiveSkillContext(),
        staticEnemyTargetGroupKeys: new Set(['smart_target']),
      }),
    ).toEqual({
      kind: 'enemyRankIn',
      target: { kind: 'context', key: 'smart_target' },
      ranks: ['elite'],
    });
    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        actionTargetTarget: 'caster',
      }),
    ).toEqual({
      kind: 'enemyRankIn',
      target: { kind: 'inputTarget' },
      ranks: ['elite', 'boss'],
    });
  });

  it('敌人动作 Target 不会污染 Owner 上的全局冷却条件宿主', () => {
    const action = {
      family: 'condition' as const,
      action: {
        kind: 'globalCooldown' as const,
        sourceType: 'CheckGlobalCDTimerAction',
        target: {
          ...parseTargetReferenceSource(targetFixture('Owner'), 'fixture.target'),
          targetGroupKey: '',
        },
        buffId: 'buff_chr_0031_mifu_shield',
      },
    } as unknown as ReturnType<typeof parseKnownNativeActionLeafSource>;
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'globalCooldownPresent',
      target: { kind: 'owner' },
      returnTrueIfNotExists: true,
      markerId: 'buff_chr_0031_mifu_shield',
    });

    const application = {
      family: 'globalCooldown' as const,
      action: {
        kind: 'globalCooldownApplication' as const,
        target: { targetSource: 'Owner', targetGroupKey: '' },
        buffId: 'buff_chr_0031_mifu_shield',
        duration: { value: 1, blackboardKey: null, levelValues: null },
      },
    } as unknown as ReturnType<typeof parseKnownNativeActionLeafSource>;
    expect(compileBuffLeafNode(node(application), new Set(), new Map(), leafContext())).toEqual({
      steps: [
        {
          kind: 'setGlobalCooldown',
          parameters: {
            target: { kind: 'owner' },
            markerId: 'buff_chr_0031_mifu_shield',
            durationSeconds: { kind: 'constant', value: 1 },
          },
        },
      ],
      state: new Map(),
    });
  });

  it('在已执行的 OwnerSpawned 查询 Context 上读取能力实体 TimedMarker', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTimedMarkerCondition+Data, Gameplay.Beyond',
        checkTarget: targetFixture('Context', undefined, 'water_group'),
        id: 'tangtang_waterabilityentity01',
        blackboardKey: '',
        useBlackboardKey: false,
        returnTrueIfNotExists: true,
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'timedMarkerPresent',
      returnTrueIfNotExists: true,
      target: { kind: 'context', key: 'water_group' },
      markerId: 'tangtang_waterabilityentity01',
    });
    expect(compileEventCondition(node(action), createActiveSkillContext())).toMatchObject({
      kind: 'timedMarkerPresent',
      target: { kind: 'context', key: 'water_group' },
    });
  });

  it('只消去已证明唯一敌人且 Always 返回的 LaunchUpwardAction', () => {
    const source = {
      family: 'stumpControl' as const,
      action: {
        kind: 'launchUpward' as const,
        source: { targetSource: 'Owner', targetGroupKey: '' },
        target: { targetSource: 'Context', targetGroupKey: 'tar' },
        teammateBigStagger: false,
        floatingDuration: { value: 0.8, blackboardKey: null },
        floatingHeight: { value: 1.6, blackboardKey: null },
        speedFactorMultiplier: 5,
        faceDirection: {
          directionType: 'TargetToSource',
          sourceMountPoint: 'None',
          targetMountPoint: 'None',
          customSourceAndTarget: true,
          clampToXZ: true,
          invertDirection: false,
          source: { targetSource: 'Context', targetGroupKey: 'pos' },
          target: { targetSource: 'Context', targetGroupKey: 'tar' },
        },
        airborneEffect: {},
        immobilizedTime: 0,
        deadOption: 'AllValid',
        returnTrueWhen: 'Always',
      },
    } as Extract<ReturnType<typeof parseKnownNativeActionLeafSource>, { family: 'stumpControl' }>;

    expect(compileBuffLeafNode(node(source), new Set(), new Map(), leafContext())).toEqual({
      steps: [],
      state: new Map(),
    });
    expect(() =>
      compileBuffLeafNode(
        node({
          ...source,
          action: { ...source.action, returnTrueWhen: 'OnlySuccess' },
        } as unknown as ReturnType<typeof parseKnownNativeActionLeafSource>),
        new Set(),
        new Map(),
        createActiveSkillContext(),
      ),
    ).toThrow('unsupported LaunchUpward stump projection');
  });

  it('唯一木桩模型允许 HitBox 显式包含死亡普通敌人，但不接受未解析存活字段', () => {
    const hitBox = {
      producerType: 'FindTargetAction',
      finderType: 'HitBoxFinder',
      finderFactionTarget: 'Anti',
      finderTargetObjectType: 'Normal',
      finderCheckAlive: false,
      validatorTypes: [],
      postProcessorTypes: [],
      priorityFilters: [],
    };
    expect(isStaticSingleEnemyTargetGroup(hitBox as never)).toBe(true);
    expect(isStaticSingleEnemyTargetGroup({ ...hitBox, finderCheckAlive: null } as never)).toBe(
      false,
    );
    expect(
      isStaticSingleEnemyTargetGroup({
        ...hitBox,
        finderTargetObjectType: 'NoInteractive',
      } as never),
    ).toBe(true);
    expect(
      isStaticSingleEnemyTargetGroup({ ...hitBox, finderTargetObjectType: 'Interactive' } as never),
    ).toBe(false);
  });

  it('PriorityFilter 不能再用于把多敌人查询证明为单元素常量', () => {
    const hitBox = {
      producerType: 'FindTargetAction',
      finderType: 'HitBoxFinder',
      finderFactionTarget: 'Anti',
      finderTargetObjectType: 'Normal',
      finderCheckAlive: true,
      validatorTypes: [],
      postProcessorTypes: ['PriorityFilter'],
      priorityFilters: [
        {
          filterType: 'DistanceFromCenterAsc',
          onlyReserveMaxPriorityTargets: false,
          limitMaxNum: true,
          maxNum: 1,
          buffFilter: {
            checkType: 'Id',
            buffIds: [],
            tagQuery: { queryType: 'hasAny', tagIds: [] },
            stackCountType: 'BuffCount',
          },
        },
      ],
    };
    expect(isStaticSingleEnemyTargetGroup(hitBox as never)).toBe(false);
    expect(
      isStaticSingleEnemyTargetGroup({
        ...hitBox,
        priorityFilters: [{ ...hitBox.priorityFilters[0], maxNum: 0 }],
      } as never),
    ).toBe(false);
  });

  it('已选 Typhoea 列表不能套用普通敌人目录的静态证明', () => {
    const base = {
      producerType: 'FindTargetAction',
      validatorTypes: [],
      postProcessorTypes: [],
      priorityFilters: [],
    };
    expect(isStaticSingleEnemyTargetGroup({ ...base, finderType: 'AllEnemyFinder' } as never)).toBe(
      true,
    );
    expect(
      isStaticSingleEnemyTargetGroup({
        ...base,
        finderType: 'TyphoeaArcherySelectedFinder',
      } as never),
    ).toBe(false);
  });

  it('屏幕可见性与非负距离上限在固定零空间模型下不排除木桩', () => {
    const write = {
      producerType: 'FindTargetAction',
      finderType: 'AllEnemyFinder',
      validatorTypes: ['InScreenValidator', 'DistanceValidator'],
      distanceValidators: [
        {
          compareType: 'LE',
          threshold: { value: 30, blackboardKey: null, levelValues: null },
        },
      ],
      postProcessorTypes: [],
      priorityFilters: [],
    };
    expect(isStaticSingleEnemyTargetGroup(write as never)).toBe(true);
    expect(
      isStaticSingleEnemyTargetGroup({
        ...write,
        distanceValidators: [
          {
            compareType: 'LT',
            threshold: { value: 0.01, blackboardKey: null, levelValues: null },
          },
        ],
      } as never),
    ).toBe(true);
    expect(
      isStaticSingleEnemyTargetGroup({
        ...write,
        distanceValidators: [
          {
            compareType: 'LT',
            threshold: { value: 0, blackboardKey: null, levelValues: null },
          },
        ],
      } as never),
    ).toBe(false);
    expect(
      isStaticSingleEnemyTargetGroup({
        ...write,
        distanceValidators: [
          {
            compareType: 'GE',
            threshold: { value: 30, blackboardKey: null, levelValues: null },
          },
        ],
      } as never),
    ).toBe(false);
  });

  it('唯一木桩上的 TagValidator 保留为运行时动态目标组筛选', () => {
    const base = {
      producerType: 'FindTargetAction' as const,
      targetGroupKey: 'fire_inflicted',
      finderType: 'HitBoxFinder',
      finderFactionTarget: 'Anti',
      finderTargetObjectType: 'Normal',
      finderCheckAlive: true,
      finderShape: null,
      finderOwnerPartsQuery: null,
      validatorTypes: ['TagValidator'],
      postProcessorTypes: [],
      inputTargets: [],
      intervalSeconds: null,
      finderSpawnedObjectType: null,
      validatorTagQueries: [['HasAny', [-1369794537]]] as const,
      finderFixedPointSnapToNavmesh: null,
      center: 'ActionSource',
      centerContextKey: '',
      selectorOwner: 'ActionOwner',
      selectorOwnerContextKey: '',
      directionTarget: 'ActionSource',
      directionContextKey: '',
      characterTeamSelection: null,
      excludesCurrentTarget: false,
      excludesOwner: false,
      smartTargetFallsBackToMainTarget: false,
      distanceValidatorsPassAtZero: true,
      priorityFilterMaxTargets: null,
      priorityFilters: [],
      shuffleTargets: [],
      distanceValidators: [],
      circularOrderIndexKey: null,
      circularOrderDesiredCount: null,
      circularOrderReverseFlag: null,
      circularOrderHeightOffset: null,
      circularOrderRangeThreshold: null,
      circularOrderRangeCheckTarget: null,
      pickIndexValue: null,
      pickIndexBlackboardKey: null,
    };
    expect(isStaticSingleEnemyTargetGroup(base as never)).toBe(false);
    expect(isDynamicSingleEnemyTagTargetGroup(base as never)).toBe(true);
    const aimed = {
      ...base,
      finderType: 'TyphoeaArcherySelectedFinder',
      validatorTagQueries: [['HasAny', [-980923073]]],
    };
    expect(isStaticSingleEnemyTargetGroup(aimed as never)).toBe(false);
    expect(isDynamicSingleEnemyTagTargetGroup(aimed as never)).toBe(false);
    // 同一选敌器上的其他战斗标签仍须动态检查。
    const filtered = { ...aimed, validatorTagQueries: base.validatorTagQueries };
    expect(isStaticSingleEnemyTargetGroup(filtered as never)).toBe(false);
    expect(isDynamicSingleEnemyTagTargetGroup(filtered as never)).toBe(false);
    const action = { family: 'targetGroup' as const, action: base } as ReturnType<
      typeof parseKnownNativeActionLeafSource
    >;

    const builder = createActionGraphBuilder<CompiledBuffStepSource>();
    const result = compileBuffLeafNode(node(action), new Set(), new Map(), {
      ...createActiveSkillContext(),
      graph: builder,
    });
    expect(result.state).toEqual(new Map([['fire_inflicted', 'dynamicEnemy']]));
    // 全敌人目录与 Buff 宿主无关；实体上的 Buff 也应只得到经标签筛选的敌人。
    if (action.family !== 'targetGroup') throw new Error('expected target-group fixture');
    const selected = compileBuffLeafNode(
      node({ ...action, action: { ...action.action, finderType: 'TyphoeaArcherySelectedFinder' } }),
      new Set(),
      new Map(),
      createActiveSkillContext(),
    );
    expect(selected.steps[0]).toMatchObject({
      kind: 'findTargets',
      parameters: {
        query: { kind: 'tagFilter', targets: { kind: 'typhoeaArcherySelected' } },
        saveToContextKey: 'fire_inflicted',
      },
    });

    const fromEntityBuff = compileBuffLeafNode(
      node({ ...action, action: { ...action.action, finderType: 'AllEnemyFinder' } }),
      new Set(),
      new Map(),
      {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'buffOwner',
        actionTargetTarget: 'buffOwner',
        fixedBuffOwnerTarget: 'currentAbilityEntity',
      },
    );
    expect(fromEntityBuff.steps).toMatchObject(result.steps);
    expect(fromEntityBuff.state).toEqual(result.state);
    for (const finderType of ['AllEnemyFinder', 'InFightEnemyFinder']) {
      const excluded = compileBuffLeafNode(
        node({
          ...action,
          action: {
            ...action.action,
            finderType,
            validatorTypes: [],
            validatorTagQueries: [],
            postProcessorTypes: ['ExcludeTarget'],
            excludeTargets: [
              parseTargetReferenceSource(
                targetFixture('Context', undefined, 'excluded'),
                'fixture.exclude',
              ),
            ],
          },
        }),
        new Set(),
        new Map(),
        createActiveSkillContext(),
      );
      expect(excluded.steps).toMatchObject([
        {
          kind: 'findTargets',
          parameters: {
            query: {
              kind: 'exclude',
              targets: {
                kind: 'enemyByTags',
                scope: 'global',
                reverse: true,
                tagQueryType: 'hasAll',
                tags: [],
              },
              excludeTargets: { kind: 'context', key: 'excluded' },
            },
          },
        },
      ]);

      const enemyQuery = {
        ...action.action,
        finderType,
        validatorTypes: ['TagValidator', 'CurHpRatioValidator'],
        hpRatioValidators: [
          { comparison: 'GT', value: { value: 0, blackboardKey: null, levelValues: null } },
        ],
      };
      expect(isDynamicSingleEnemyTagTargetGroup(enemyQuery)).toBe(true);
      expect(
        compileBuffLeafNode(node({ ...action, action: enemyQuery }), new Set(), new Map(), {
          ...createActiveSkillContext(),
          actionOwnerTarget: 'buffOwner',
          actionTargetTarget: 'buffOwner',
          fixedBuffOwnerTarget: 'currentAbilityEntity',
        }).steps,
      ).toMatchObject(result.steps);
      expect(
        isDynamicSingleEnemyTagTargetGroup({
          ...enemyQuery,
          hpRatioValidators: [
            { comparison: 'GT', value: { value: 0.5, blackboardKey: null, levelValues: null } },
          ],
        }),
      ).toBe(false);
    }
    const soul = compileBuffLeafNode(
      node({
        ...action,
        action: {
          ...action.action,
          finderType: 'OwnerSoulFinder',
          targetGroupKey: 'soul',
          selectorOwner: 'ContextTarget',
          selectorOwnerContextKey: 'fire_inflicted',
          center: 'ContextTarget',
          centerContextKey: 'fire_inflicted',
          validatorTypes: [],
          validatorTagQueries: [],
        },
      }),
      new Set(),
      fromEntityBuff.state,
      {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'buffOwner',
        actionTargetTarget: 'buffOwner',
      },
    );
    expect(soul.steps).toEqual([
      {
        kind: 'findTargets',
        parameters: {
          owner: { kind: 'context', key: 'fire_inflicted' },
          query: { kind: 'ownerSoul', owner: { kind: 'context', key: 'fire_inflicted' } },
          saveToContextKey: 'soul',
        },
      },
    ]);
    const unusedContext = {
      ...createActiveSkillContext(),
      unconsumedTargetGroupKeys: new Set(['fire_inflicted']),
    };
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), unusedContext).steps).toEqual(
      [],
    );
    // 查询结果无人使用也不能抹去洗牌；尚未支持的处理器必须阻止生成。
    if (action.family !== 'targetGroup') throw new Error('expected target-group fixture');
    expect(() =>
      compileBuffLeafNode(
        node({ ...action, action: { ...action.action, postProcessorTypes: ['ShuffleTarget'] } }),
        new Set(),
        new Map(),
        unusedContext,
      ),
    ).toThrow('unaudited single-enemy action target group');
    expect(result.steps).toEqual([
      {
        kind: 'findTargets',
        parameters: {
          owner: { kind: 'owner' },
          query: {
            kind: 'enemyByTags',
            tagQueryType: 'hasAny',
            tags: ['Test/Tag123'],
          },
          saveToContextKey: 'fire_inflicted',
        },
      },
    ]);
  });

  it('技能动作 Owner 已证明为施术者时，可作为元素附着来源', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.SpellInfliction+Data, Gameplay.Beyond',
        source: targetFixture('Owner'),
        target: targetFixture('Target', undefined, 'stale_targets'),
        inflictionType: 'Fire',
        isExtra: false,
      },
      'fixture.action',
      {},
    );
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [
        {
          kind: 'applyElementalInfliction',
          parameters: { element: 'heat', isExtra: false, target: { kind: 'inputTarget' } },
        },
      ],
      state: new Map(),
    });
  });

  it('唯一木桩输入 Target 与无过滤 MainTargetFinder 恒指向同一敌人', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetsEqual+Data, Gameplay.Beyond',
        firstTargetSettings: targetFixture('Target'),
        secondTargetSettings: targetFixture('InstantSearch', {
          finderData: { $type: 'Example.Selector+MainTargetFinder+Data, Example' },
          validatorData: [],
          postProcessorData: [],
        }),
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'targetsEqual',
      first: { kind: 'inputTarget' },
      second: { kind: 'mainTarget', owner: { kind: 'owner' } },
    });
  });

  it('唯一木桩输入 Target 与直接 MainTarget 来源恒指向同一敌人', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetsEqual+Data, Gameplay.Beyond',
        firstTargetSettings: targetFixture('Target'),
        secondTargetSettings: targetFixture('MainTarget'),
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'targetsEqual',
      first: { kind: 'inputTarget' },
      second: { kind: 'battleMainTarget' },
    });
  });

  it('干员持有的 Buff 比较 Owner 与 MainCharacter 时保留动态主控判断', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetsEqual+Data, Gameplay.Beyond',
        firstTargetSettings: targetFixture('Owner'),
        secondTargetSettings: targetFixture('MainCharacter'),
      },
      'fixture.action',
      {},
    );
    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'buffOwner',
        fixedBuffOwnerTarget: 'caster',
      }),
    ).toEqual({
      kind: 'targetsEqual',
      first: { kind: 'owner' },
      second: { kind: 'mainCharacter' },
    });
  });

  it('SourceFinder(ActionSource) 保留单层来源查询，不降为直接 Buff 来源比较', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetsEqual+Data, Gameplay.Beyond',
        firstTargetSettings: {
          ...targetFixture('InstantSearch', {
            finderData: { $type: 'Example.Selector+SourceFinder+Data, Example' },
            validatorData: [],
            postProcessorData: [],
          }),
          selectorOwner: 'ActionSource',
        },
        secondTargetSettings: targetFixture('Target'),
      },
      'fixture.action',
      {},
    );
    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        actionTargetTarget: 'eventSource',
        actionSourceTarget: 'buffSource',
      }),
    ).toEqual({
      kind: 'targetsEqual',
      first: { kind: 'abilitySystemSource', owner: { kind: 'source' } },
      second: { kind: 'inputTarget' },
    });
  });

  it('Channeling 当前 Target 与已证明敌人 Context 保持同一木桩身份', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetsEqual+Data, Gameplay.Beyond',
        firstTargetSettings: targetFixture('Target', undefined, 'stale_tar'),
        secondTargetSettings: targetFixture('Context', undefined, 'smart_target'),
      },
      'fixture.action',
      {},
    );
    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        staticEnemyTargetGroupKeys: new Set(['smart_target']),
      }),
    ).toEqual({
      kind: 'targetsEqual',
      first: { kind: 'inputTarget' },
      second: { kind: 'context', key: 'smart_target' },
    });
  });

  it('目标包含条件没有写回副作用，可随纯表现空分支一同省略', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetContains+Data, Gameplay.Beyond',
        parentTargetSettings: targetFixture('Context', undefined, 'targets'),
        childTargetSettings: targetFixture('Target'),
      },
      'fixture.action',
      {},
    );
    expect(canOmitUnusedNativeCondition(node(action))).toBe(true);
  });

  it('目标包含保留原生父子查询，不限制为 Context 与敌人 Target 的组合', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetContains+Data, Gameplay.Beyond',
        parentTargetSettings: targetFixture('Context', undefined, 'receivers'),
        childTargetSettings: targetFixture('Owner', undefined, 'ignored'),
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'targetContains',
      parent: { kind: 'context', key: 'receivers' },
      child: { kind: 'owner' },
    });
  });

  it('伤害转移来源检查只有不写目标组时才能随无用途分支省略', () => {
    for (const contextKey of ['', 'part']) {
      const action = parseKnownNativeActionLeafSource(
        {
          ...META,
          $type: 'Beyond.Gameplay.Core.CheckDamageTransferredSource+Data, Gameplay.Beyond',
          tagQuery: { queryType: 'HasAny', tags: [{ tagId: 123 }] },
          contextKey,
        },
        'fixture.condition',
        {},
      );
      expect(canOmitUnusedNativeCondition(node(action))).toBe(contextKey === '');
    }
  });

  it('屏幕内条件只保留相机查询目标且可随空间表现分支省略', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetInScreen+Data, Gameplay.Beyond',
        targetSettings: targetFixture('Owner'),
      },
      'fixture.action',
      {},
    );
    expect(action).toMatchObject({
      family: 'condition',
      action: { kind: 'targetInScreen', target: { targetSource: 'Owner' } },
    });
    expect(canOmitUnusedNativeCondition(node(action))).toBe(true);
  });

  it('跨调度段保留的唯一木桩 Context 仍包含主动技能输入 Target', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetContains+Data, Gameplay.Beyond',
        parentTargetSettings: targetFixture('Context', undefined, 'tar'),
        childTargetSettings: targetFixture('Target'),
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'targetContains',
      parent: { kind: 'context', key: 'tar' },
      child: { kind: 'inputTarget' },
    });
  });

  it('Channeling 当前唯一木桩 Target 包含同 tick MainTarget Context', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckTargetContains+Data, Gameplay.Beyond',
        parentTargetSettings: targetFixture('Target', undefined, 'stale_tar'),
        childTargetSettings: targetFixture('Context', undefined, 'MainTar'),
      },
      'fixture.action',
      {},
    );
    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        staticEnemyTargetGroupKeys: new Set(['MainTar']),
      }),
    ).toEqual({
      kind: 'targetContains',
      parent: { kind: 'inputTarget' },
      child: { kind: 'context', key: 'MainTar' },
    });
  });

  it('实体计数保留输入目标查询与原生死亡过滤，不静态假定数量为一', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckEntityNum+Data, Gameplay.Beyond',
        checkTarget: targetFixture('Target'),
        minNum: 1,
        containsHittableTarget: false,
        compareType: 'GE',
        excludeDeadEntity: true,
        storeKey: '',
      },
      'fixture.action',
      {},
    );
    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'entityCountCompare',
      target: { kind: 'inputTarget' },
      containsHittableTarget: false,
      excludeDeadEntity: true,
      operator: 'greaterOrEqual',
      value: 1,
    });
  });

  it.each([
    ['当前主目标', targetFixture('MainTarget'), new Map(), { kind: 'battleMainTarget' }],
    [
      '输入目标的序列化残留组名',
      targetFixture('Target', undefined, 'stale_target'),
      new Map(),
      { kind: 'inputTarget' },
    ],
    [
      '已解析空间点',
      targetFixture('Context', undefined, 'target_position'),
      new Map([['target_position', 'spatialPoint' as const]]),
      { kind: 'context', key: 'target_position' },
    ],
  ])('保存距离保留%s的查询身份', (_name, target, groups, query) => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.SaveTargetDistanceAction+Data, Gameplay.Beyond',
        source: targetFixture('Owner'),
        target,
        bbKey: 'effect_z_scale',
      },
      'fixture.action',
      {},
    );
    expect(
      compileBuffLeafNode(node(action), new Set(), groups, createActiveSkillContext()),
    ).toEqual({
      steps: [
        {
          kind: 'saveTargetDistance',
          parameters: {
            source: { kind: 'owner' },
            target: query,
            outputKey: 'effect_z_scale',
          },
        },
      ],
      state: groups,
    });
  });

  it('保存距离仍读取 smart_target 当前内容，不用静态敌人证明替代查询', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.SaveTargetDistanceAction+Data, Gameplay.Beyond',
        source: targetFixture('Owner'),
        target: targetFixture('Context', undefined, 'smart_target'),
        bbKey: 'distance',
      },
      'fixture.action',
      {},
    );
    expect(
      compileBuffLeafNode(node(action), new Set(), new Map(), {
        ...createActiveSkillContext(),
        staticEnemyTargetGroupKeys: new Set(['smart_target']),
      }),
    ).toEqual({
      steps: [
        {
          kind: 'saveTargetDistance',
          parameters: {
            source: { kind: 'owner' },
            target: { kind: 'context', key: 'smart_target' },
            outputKey: 'distance',
          },
        },
      ],
      state: new Map(),
    });
  });

  it('无 DamageUnit 且始终继续的环境命中特效不进入木桩数值模拟', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.DamageAction+Data, Gameplay.Beyond',
        alwaysNext: true,
        attacker: 'ActionSource',
        targetSettings: targetFixture('Target'),
        effectSource: targetFixture('Owner'),
        hitEnvironment: true,
        hitEnvData: {},
        damageUnits: [],
      },
      'fixture.environmentHit',
      {},
    );
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [],
      state: new Map(),
    });
  });

  it('当前技能可中断标记进入技能施放的输入互斥与可操作边界', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.MarkCanInterrupt+Data, Gameplay.Beyond',
      },
      'fixture.action',
      {},
    );
    expect(action).toEqual({ family: 'inputControl', action: { kind: 'markCanInterrupt' } });
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [{ kind: 'markCurrentSkillCanInterrupt', parameters: {} }],
      state: new Map(),
    });
  });

  it('根技能敌人上下文不遮蔽动作自身的施术者冷却目标', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.SetSkillCdAtOnce+Data, Gameplay.Beyond',
        target: targetFixture('Owner'),
        useSkillType: true,
        skillTypeMask: 'ComboSkill',
        skillId: '',
        functionType: 'Set',
        isPercentage: false,
        value: scalarFixture(0),
      },
      'fixture.action',
      {},
    );
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [
        {
          kind: 'adjustSkillCooldown',
          parameters: {
            target: { kind: 'owner' },
            skill: { kind: 'type', skillType: 'comboSkill' },
            operation: 'set',
            basis: 'absoluteSeconds',
            value: { kind: 'constant', value: 0 },
          },
        },
      ],
      state: new Map(),
    });
  });

  it('已证明为施术者的 ActionSource 可作为全队选择器所有者', () => {
    const action = {
      family: 'targetGroup' as const,
      action: {
        producerType: 'FindTargetAction' as const,
        targetGroupKey: 'party',
        finderType: 'CharacterTeamFinder' as const,
        finderFactionTarget: null,
        finderTargetObjectType: null,
        finderCheckAlive: null,
        finderShape: null,
        finderOwnerPartsQuery: null,
        validatorTypes: [],
        postProcessorTypes: [],
        inputTargets: [],
        intervalSeconds: null,
        finderSpawnedObjectType: null,
        validatorTagQueries: [],
        finderFixedPointSnapToNavmesh: null,
        center: 'ActionSource',
        centerContextKey: '',
        selectorOwner: 'ActionSource',
        selectorOwnerContextKey: '',
        directionTarget: 'ActionSource',
        directionContextKey: '',
        characterTeamSelection: null,
        excludesCurrentTarget: false,
        excludesOwner: false,
        smartTargetFallsBackToMainTarget: false,
        distanceValidatorsPassAtZero: true,
        priorityFilterMaxTargets: null,
        priorityFilters: [],
        shuffleTargets: [],
        distanceValidators: [],
        circularOrderIndexKey: null,
        circularOrderDesiredCount: null,
        circularOrderReverseFlag: null,
        circularOrderHeightOffset: null,
        circularOrderRangeThreshold: null,
        circularOrderRangeCheckTarget: null,
        pickIndexValue: null,
        pickIndexBlackboardKey: null,
      },
    } as ReturnType<typeof parseKnownNativeActionLeafSource>;

    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [
        {
          kind: 'findTargets',
          parameters: {
            owner: { kind: 'source' },
            query: { kind: 'characterTeam', owner: { kind: 'source' }, excludeOwner: false },
            saveToContextKey: 'party',
          },
        },
      ],
      state: new Map([['party', 'party']]),
    });
  });

  it.each(['CheckTagMatch', 'CheckPartTagMatch'])(
    '%s 保留上下文目标和部位标签读取语义',
    nativeType => {
      const action = parseKnownNativeActionLeafSource(
        {
          ...META,
          $type: `Beyond.Gameplay.Core.Conditions.${nativeType}+Data, Gameplay.Beyond`,
          checkTarget: targetFixture('Context', undefined, 'smart_target'),
          query: { queryType: 'HasAny', tags: [{ tagId: -1369794537 }] },
        },
        'fixture.action',
        {},
      );

      expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
        kind: 'entityTagMatch',
        ...(nativeType === 'CheckPartTagMatch' ? { checkPartTags: true } : {}),
        target: { kind: 'context', key: 'smart_target' },
        tagQueryType: 'hasAny',
        tags: ['Test/Tag123'],
      });
    },
  );

  it('生命条件读取已保存的队伍目标，而不重新运行最低生命选择器', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckHp+Data, Gameplay.Beyond',
        hpOwner: targetFixture('Context', undefined, 'CureTarget'),
        compare: 'LT',
        isRatio: true,
        value: scalarFixture(0.99),
      },
      'fixture.action',
      {},
    );

    expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
      kind: 'healthCompare',
      target: { kind: 'context', key: 'CureTarget' },
      valueType: 'ratio',
      operator: 'less',
      value: { kind: 'constant', value: 0.99 },
    });
  });

  it('生命条件保留命名目标，静态证明不替换运行时查询', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.Conditions.CheckHp+Data, Gameplay.Beyond',
        hpOwner: targetFixture('Context', undefined, 'maintar'),
        compare: 'GT',
        isRatio: true,
        value: scalarFixture(0),
      },
      'fixture.action',
      {},
    );

    expect(
      compileEventCondition(node(action), {
        ...createActiveSkillContext(),
        staticEnemyTargetGroupKeys: new Set(['maintar']),
      }),
    ).toEqual({
      kind: 'healthCompare',
      target: { kind: 'context', key: 'maintar' },
      valueType: 'ratio',
      operator: 'greater',
      value: { kind: 'constant', value: 0 },
    });
  });

  it.each(['enemy', 'runtimeTargets'] as const)(
    '能力实体子技能的 Owner 受击表现不改写 %s 目标组',
    targetKind => {
      const action = {
        family: 'stumpControl' as const,
        action: {
          kind: 'enemyHurtAnimation' as const,
          source: { targetSource: 'Owner', targetGroupKey: '' },
          target: { targetSource: 'Context', targetGroupKey: 'tar' },
        },
      } as ReturnType<typeof parseKnownNativeActionLeafSource>;
      const context = {
        gameplayTagRegistry: fixtureGameplayTagRegistry,
        ...createActiveSkillContext(),
        actionOwnerTarget: 'currentAbilityEntity' as const,
      };

      expect(
        compileBuffLeafNode(node(action), new Set(), new Map([['tar', targetKind]]), context),
      ).toEqual({ steps: [], state: new Map([['tar', targetKind]]) });
    },
  );

  it('拉拽保留逻辑位置组，不把目的地替换为敌人', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...pull,
        targetSettings: targetFixture('Context', undefined, 'tar'),
        destination: targetFixture('Context', undefined, 'spatial_destination'),
      },
      'fixture.pull',
      {},
    );
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toMatchObject({
      steps: [
        {
          kind: 'pull',
          parameters: {
            targets: { kind: 'context', key: 'tar' },
            destination: { kind: 'context', key: 'spatial_destination' },
            targetType: 'Enemy',
            alwaysNext: false,
          },
        },
      ],
    });
  });

  it('Both HitStop 保留动态目标查询和施放者，不把动态目标替换为敌人', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.HitStopAction+Data, Gameplay.Beyond',
        affectType: 'Both',
        curveKey: 'char_hard_stop',
        useDirectCurve: false,
        directCurve: [],
        duration: 0.15,
        timeDilationPriority: { tagId: -2059842104 },
        attacker: targetFixture('Source'),
        target: targetFixture('Context', undefined, 'tar'),
      },
      'fixture.hitStop',
      {},
    );
    const result = compileBuffLeafNode(
      node(action),
      new Set(),
      new Map([['tar', 'runtimeTargets']]),
      { ...createActiveSkillContext(), staticEnemyTargetGroupKeys: new Set() },
      { resolveTimeDilationPriority: () => 10 },
    );
    expect(result.steps).toMatchObject([
      {
        kind: 'startTimeDilation',
        parameters: {
          scope: 'hitStop',
          attacker: { kind: 'source' },
          targets: { kind: 'context', key: 'tar' },
          affectType: 'Both',
        },
      },
    ]);
  });

  it('普通战技公共 Buff 按已解析 ratio 恢复全队终结技回能', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.ObtainUspInNormalSkill+Data, Gameplay.Beyond',
        source: targetFixture('Source'),
        coefficient: { useBlackboardKey: true, value: 1, blackboardKey: 'ratio' },
      },
      'fixture.action',
      { ratio: 1 },
    );
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [{ kind: 'gainSquadUltimateEnergyFromSkillCost', parameters: { coefficient: 1 } }],
      state: new Map(),
    });
    const direct = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.ObtainUspInNormalSkill+Data, Gameplay.Beyond',
        source: targetFixture('Source'),
        coefficient: { useBlackboardKey: false, value: 0.75, blackboardKey: '' },
      },
      'fixture.direct',
      {},
    );
    expect(compileBuffLeafNode(node(direct), new Set(), new Map(), leafContext())).toEqual({
      steps: [{ kind: 'gainSquadUltimateEnergyFromSkillCost', parameters: { coefficient: 0.75 } }],
      state: new Map(),
    });
    const owner = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.ObtainUspInNormalSkill+Data, Gameplay.Beyond',
        source: targetFixture('Owner'),
        coefficient: { useBlackboardKey: false, value: 1, blackboardKey: '' },
      },
      'fixture.owner',
      {},
    );
    expect(compileBuffLeafNode(node(owner), new Set(), new Map(), leafContext())).toEqual({
      steps: [{ kind: 'gainSquadUltimateEnergyFromSkillCost', parameters: { coefficient: 1 } }],
      state: new Map(),
    });
    expect(() =>
      compileBuffLeafNode(node(owner), new Set(), new Map(), {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'currentAbilityEntity',
      }),
    ).toThrow('unsupported ObtainUspInNormalSkill projection');
    const unresolved = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.ObtainUspInNormalSkill+Data, Gameplay.Beyond',
        source: targetFixture('Source'),
        coefficient: { useBlackboardKey: true, value: 1, blackboardKey: 'runtime_ratio' },
      },
      'fixture.unresolved',
      {},
    );
    expect(() =>
      compileBuffLeafNode(node(unresolved), new Set(), new Map(), leafContext()),
    ).toThrow('unsupported ObtainUspInNormalSkill projection');
  });

  it('HealAction 的直接 ActionSource 目标治疗施法者并忽略未选中的 finder 残值', () => {
    const action = {
      family: 'heal' as const,
      action: {
        kind: 'heal' as const,
        alwaysNext: true,
        healType: 'Normal',
        healer: 'ActionSource',
        contextKey: '',
        target: {
          targetSource: 'Source',
          targetGroupKey: '',
          finderType: 'CharacterTeamFinder',
          validatorTypes: ['MainCharacterValidator'],
          postProcessorTypes: [],
        },
        calculation: {
          kind: 'attribute' as const,
          valueSource: 'AttackerOrHealer',
          attributeType: 'Wisd',
          multiplier: { value: 1, blackboardKey: 'heal_sub_multi', levelValues: null },
          addition: { value: 0, blackboardKey: 'heal_base', levelValues: null },
        },
        useHealTags: false,
        healTagIds: [],
      },
    } as unknown as ReturnType<typeof parseKnownNativeActionLeafSource>;

    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [
        {
          kind: 'heal',
          parameters: {
            target: { kind: 'source' },
            healer: { kind: 'source' },
            alwaysNext: true,
            tags: [],
            attribute: 'intellect',
            multiplier: { kind: 'blackboard', key: 'heal_sub_multi' },
            addition: { kind: 'blackboard', key: 'heal_base' },
          },
        },
      ],
      state: new Map(),
    });
  });

  it('Buff 宿主通过 InFightEnemyFinder 按敌人 MaxHp 治疗唯一敌人', () => {
    const action = {
      family: 'heal' as const,
      action: {
        kind: 'heal' as const,
        alwaysNext: true,
        healType: 'Normal',
        healer: 'ActionOwner',
        contextKey: '',
        target: {
          targetSource: 'Owner',
          targetGroupKey: '',
          finderType: 'InFightEnemyFinder',
          validatorTypes: [],
          postProcessorTypes: [],
          priorityFilters: [],
          shuffleTargets: [],
          distanceValidators: [],
          finderSpawnedObjectType: null,
          validatorTagQueries: [],
        },
        calculation: {
          kind: 'attribute' as const,
          valueSource: 'Target',
          attributeType: 'MaxHp',
          multiplier: { value: 1, blackboardKey: 'eny_heal_ratio', levelValues: null },
          addition: { value: 0, blackboardKey: null, levelValues: [0] },
        },
        useHealTags: false,
        healTagIds: [],
      },
    } as unknown as ReturnType<typeof parseKnownNativeActionLeafSource>;

    expect(
      compileBuffLeafNode(node(action), new Set(), new Map(), {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'buffOwner',
        fixedBuffOwnerTarget: 'enemy',
      }),
    ).toEqual({
      steps: [
        {
          kind: 'heal',
          parameters: {
            target: { kind: 'owner' },
            healer: { kind: 'owner' },
            alwaysNext: true,
            tags: [],
            attribute: 'maxHealth',
            multiplier: { kind: 'blackboard', key: 'eny_heal_ratio' },
            addition: { kind: 'constant', value: 0 },
            attributeSource: 'target',
          },
        },
      ],
      state: new Map(),
    });
  });

  it('Buff 生命周期中的 Owner 治疗实际 Buff 宿主', () => {
    const action = {
      family: 'heal' as const,
      action: {
        kind: 'heal' as const,
        alwaysNext: true,
        healType: 'Normal',
        healer: 'ActionSource',
        contextKey: '',
        target: {
          targetSource: 'Owner',
          targetGroupKey: '',
          finderType: null,
          validatorTypes: [],
          postProcessorTypes: [],
        },
        calculation: {
          kind: 'attribute' as const,
          valueSource: 'AttackerOrHealer',
          attributeType: 'Wisd',
          multiplier: { value: 1, blackboardKey: 'heal_sub_multi', levelValues: null },
          addition: { value: 0, blackboardKey: 'heal_base', levelValues: null },
        },
        useHealTags: false,
        healTagIds: [],
      },
    } as unknown as ReturnType<typeof parseKnownNativeActionLeafSource>;

    expect(
      compileBuffLeafNode(node(action), new Set(), new Map(), {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'buffOwner',
      }),
    ).toEqual({
      steps: [
        {
          kind: 'heal',
          parameters: {
            target: { kind: 'owner' },
            healer: { kind: 'source' },
            alwaysNext: true,
            tags: [],
            attribute: 'intellect',
            multiplier: { kind: 'blackboard', key: 'heal_sub_multi' },
            addition: { kind: 'blackboard', key: 'heal_base' },
          },
        },
      ],
      state: new Map(),
    });
  });

  it('驱散保留来源、目标组和标签；关闭查询时不读取残留标签', () => {
    const raw = {
      ...META,
      $type: 'Beyond.Gameplay.Core.DispelAction+Data, Gameplay.Beyond',
      dispelSource: targetFixture('Source'),
      dispelTargets: targetFixture('Context', undefined, 'squad'),
      dispelLevel: 'Default',
      checkTag: true,
      tagQuery: {
        queryType: 'HasAny',
        tags: [{ tagId: 82629473 }, { tagId: 548732882 }],
      },
    };
    const action = parseKnownNativeActionLeafSource(raw, 'fixture.action', {});

    expect(
      compileBuffLeafNode(
        node(action),
        new Set(),
        new Map([['squad', 'party']]),
        createActiveSkillContext(),
      ),
    ).toMatchObject({
      steps: [
        {
          kind: 'dispelBuffs',
          parameters: {
            source: { kind: 'source' },
            targets: { kind: 'context', key: 'squad' },
            level: 0,
            query: {
              tagQueryType: 'hasAny',
              buffTags: [
                'Skill/Enemy/Common/SpellInflictOnChar/CrystInflictOnChar',
                'Skill/Enemy/Common/SpellStatusOnChar/FrozenOnChar',
              ],
            },
          },
        },
      ],
    });
    const noQuery = parseKnownNativeActionLeafSource(
      { ...raw, checkTag: false },
      'fixture.noQuery',
      {},
    );
    const projected = compileBuffLeafNode(
      node(noQuery),
      new Set(),
      new Map([['squad', 'party']]),
      createActiveSkillContext(),
    );
    expect(projected.steps[0]).toEqual({
      kind: 'dispelBuffs',
      parameters: {
        source: { kind: 'source' },
        targets: { kind: 'context', key: 'squad' },
        level: 0,
      },
    });
  });

  it.each(['caster', 'buffSource'] as const)(
    'InterruptAction 对敌人的省略不依赖来源 %s',
    actionSourceTarget => {
      const action = parseKnownNativeActionLeafSource(
        {
          ...META,
          $type: 'Beyond.Gameplay.Core.InterruptAction+Data, Gameplay.Beyond',
          attacker: targetFixture('Source'),
          defender: targetFixture('Target', undefined, 'residual-enemy-key'),
          overrideSuperArmorLimit: -1,
          immobilizedTime: 1,
        },
        'fixture.action',
        {},
      );

      expect(
        compileBuffLeafNode(node(action), new Set(), new Map(), {
          ...leafContext(),
          actionSourceTarget,
        }),
      ).toEqual({
        steps: [],
        state: new Map(),
      });
    },
  );

  it.each([undefined, false, true])(
    '能力实体出生于直接 Source，单目标下多输入配置 %s 不改变结果',
    allowMultiInputTarget => {
      const action = parseKnownNativeActionLeafSource(
        {
          ...META,
          $type: 'Beyond.Gameplay.Core.SpawnAbilityEntity+Data, Gameplay.Beyond',
          abilityEntityId: 'abilityentity_fixture',
          setAbilityEntitySource: true,
          abilityEntitySource: 'ActionOwner',
          abilityEntitySourceContextKey: '',
          setAbilityEntityTarget: false,
          abilityEntityTarget: targetFixture('Target'),
          bornAt: {
            ...targetFixture('Source'),
            selectorData: {
              finderData: {
                $type: 'Beyond.Gameplay.Core.Selector+CharacterTeamFinder+Data, Gameplay.Beyond',
              },
              validatorData: [
                {
                  $type:
                    'Beyond.Gameplay.Core.Selector+MainCharacterValidator+Data, Gameplay.Beyond',
                },
              ],
              postProcessorData: [],
            },
          },
          bornMountPoint: 'None',
          bornPosOffset: { x: -1, y: 0.5, z: 0 },
          checkNavmeshAreaName: false,
          forbiddenAreaNames: [],
          attachToClosestMeshPoint: false,
          yRotateFromBoneToCurPos: false,
          bornRotation: 'SourceForward',
          bornRotationContextTarget: '',
          useAdvancedDirectionSetting: false,
          advancedDirectionSetting: {
            directionType: 'SourceForward',
            sourceMountPoint: 'None',
            targetMountPoint: 'None',
            customSourceAndTarget: false,
            clampToXZ: true,
            invertDirection: false,
          },
          clampToXZPlane: false,
          applyBornRotationOffset: false,
          bornRotationOffset: { x: 0, y: 0, z: 0, w: 1 },
          assignEntityBlackboard: false,
          assignPairs: [],
          assignBlackboard: true,
          abilityEntitySkillId: 'fixture_skill',
          ...(allowMultiInputTarget === undefined ? {} : { allowMultiInputTarget }),
          overrideDuration: false,
          duration: scalarFixture(0),
          saveToContext: false,
          contextKey: '',
          pauseEffectOnEnd: false,
          inheritSourceSkillCastId: true,
          dieWhenSourceDie: false,
          forceSyncInit: false,
          dieOnEnd: false,
        },
        'fixture.action',
        {},
      );

      expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
        steps: [
          {
            kind: 'spawnAbilityEntity',
            parameters: {
              bornAt: { kind: 'source' },
              source: { kind: 'owner' },
              abilityEntityId: 'abilityentity_fixture',
              childSkillId: 'fixture_skill',
              ...(allowMultiInputTarget ? { allowMultiInputTarget: true } : {}),
              inheritActionBlackboard: true,
              dieWhenSourceDies: false,
            },
          },
        ],
        state: new Map(),
      });
      if (action.family !== 'abilityEntity') throw new Error('expected AbilityEntity action');
      expect(
        compileBuffLeafNode(
          node({ ...action, action: { ...action.action, dieWhenTargetDies: true } }),
          new Set(),
          new Map(),
          leafContext(),
        ),
      ).toMatchObject({
        steps: [{ kind: 'spawnAbilityEntity', parameters: { dieWhenTargetDies: true } }],
      });
      const enemyTargetAction = {
        ...action,
        action: { ...action.action, setTarget: true },
      };
      expect(
        compileBuffLeafNode(
          node(enemyTargetAction),
          new Set(),
          new Map(),
          createActiveSkillContext(),
        ),
      ).toMatchObject({
        steps: [{ kind: 'spawnAbilityEntity', parameters: { target: { kind: 'inputTarget' } } }],
      });
      const spatialTargets = {
        ...enemyTargetAction,
        action: {
          ...enemyTargetAction.action,
          target: { ...action.action.target, targetSource: 'Context', targetGroupKey: 'points' },
        },
      };
      {
        expect(
          compileBuffLeafNode(
            node(spatialTargets),
            new Set(),
            new Map([['points', 'spatialPoint']]),
            createActiveSkillContext(),
          ),
        ).toMatchObject({
          steps: [
            {
              kind: 'spawnAbilityEntity',
              parameters: {
                target: { kind: 'context', key: 'points' },
                ...(allowMultiInputTarget ? { allowMultiInputTarget: true } : {}),
              },
            },
          ],
        });
      }
      const casterTargetAction = {
        ...action,
        action: {
          ...action.action,
          setTarget: true,
          target: { ...action.action.target, targetSource: 'Source', targetGroupKey: '' },
        },
      };
      expect(
        compileBuffLeafNode(
          node(casterTargetAction),
          new Set(),
          new Map(),
          createActiveSkillContext(),
        ),
      ).toMatchObject({
        steps: [{ kind: 'spawnAbilityEntity', parameters: { target: { kind: 'source' } } }],
      });
      const sourceBoundAction = {
        ...action,
        action: { ...action.action, dieWhenSourceDies: true, dieOnEnd: true },
      };
      expect(
        compileBuffLeafNode(
          node(sourceBoundAction),
          new Set(),
          new Map(),
          createActiveSkillContext(),
        ),
      ).toMatchObject({
        steps: [
          {
            kind: 'spawnAbilityEntity',
            parameters: { dieWhenSourceDies: true, finishByAction: true },
          },
        ],
      });
      const projectileOwnedAction = {
        ...action,
        action: {
          ...action.action,
          bornAt: {
            ...action.action.bornAt,
            targetSource: 'Context' as const,
            targetGroupKey: 'projectile_hit_position',
            finderType: null,
            validatorTypes: [],
            postProcessorTypes: [],
          },
        },
      };
      expect(
        compileBuffLeafNode(
          node({
            ...action,
            action: {
              ...action.action,
              setTarget: true,
              allowMultiInputTarget: false,
              target: {
                ...action.action.target,
                targetSource: 'Context',
                targetGroupKey: 'selected_enemy',
                finderType: 'AllEnemyFinder',
              },
            },
          }),
          new Set(),
          new Map([['selected_enemy', 'dynamicEnemy']]),
          createActiveSkillContext(),
        ),
      ).toMatchObject({
        steps: [
          {
            kind: 'spawnAbilityEntity',
            parameters: { target: { kind: 'context', key: 'selected_enemy' } },
          },
        ],
      });
      expect(
        compileBuffLeafNode(
          node(projectileOwnedAction),
          new Set(),
          new Map([['projectile_hit_position', 'spatialPoint']]),
          { ...createActiveSkillContext(), actionOwnerTarget: 'currentAbilityEntity' },
        ),
      ).toMatchObject({
        steps: [
          {
            kind: 'spawnAbilityEntity',
            parameters: { source: { kind: 'owner' }, dieWhenSourceDies: false },
          },
        ],
      });
      expect(
        compileBuffLeafNode(node(action), new Set(), new Map(), {
          ...createActiveSkillContext(),
          actionSourceTarget: 'buffSource',
        }),
      ).toMatchObject({
        steps: [
          {
            kind: 'spawnAbilityEntity',
            parameters: {
              bornAt: { kind: 'source' },
            },
          },
        ],
      });
    },
  );

  it('敌方监听 Buff 可按已证明的创建来源减少干员绝对冷却', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.SetSkillCdAtOnce+Data, Gameplay.Beyond',
        target: targetFixture('Source'),
        useSkillType: false,
        skillTypeMask: 'None',
        skillId: 'chr_0022_bounda_combo_skill',
        functionType: 'Reduce',
        isPercentage: false,
        value: scalarFixture(0, 'reduce'),
      },
      'fixture.action',
      { reduce: [1] },
    );
    const context: CombatActionProjectionContextSource = {
      ...createActiveSkillContext(),
      actionOwnerTarget: 'buffOwner',
      fixedBuffOwnerTarget: 'enemy',
      fixedBuffSourceTarget: 'caster',
    };
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), context)).toEqual({
      steps: [
        {
          kind: 'adjustSkillCooldown',
          parameters: {
            target: { kind: 'source' },
            skill: { kind: 'id', skillId: 'chr_0022_bounda_combo_skill' },
            operation: 'reduce',
            basis: 'absoluteSeconds',
            value: { kind: 'blackboard', key: 'reduce' },
          },
        },
      ],
      state: new Map(),
    });
  });

  it('能力实体出生于已证明的施术者 Owner 时投影为同一零空间锚点', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.SpawnAbilityEntity+Data, Gameplay.Beyond',
        abilityEntityId: 'abilityentity_fixture_owner',
        setAbilityEntitySource: true,
        abilityEntitySource: 'ActionSource',
        abilityEntitySourceContextKey: '',
        setAbilityEntityTarget: false,
        abilityEntityTarget: targetFixture('Target'),
        bornAt: targetFixture('Owner'),
        bornMountPoint: 'None',
        bornPosOffset: { x: 0, y: 0, z: 0 },
        checkNavmeshAreaName: false,
        forbiddenAreaNames: [],
        attachToClosestMeshPoint: false,
        yRotateFromBoneToCurPos: false,
        bornRotation: 'SourceForward',
        bornRotationContextTarget: '',
        useAdvancedDirectionSetting: false,
        advancedDirectionSetting: {
          directionType: 'SourceForward',
          sourceMountPoint: 'None',
          targetMountPoint: 'None',
          customSourceAndTarget: false,
          clampToXZ: true,
          invertDirection: false,
        },
        clampToXZPlane: false,
        applyBornRotationOffset: false,
        bornRotationOffset: { x: 0, y: 0, z: 0, w: 1 },
        assignEntityBlackboard: false,
        assignPairs: [],
        assignBlackboard: true,
        abilityEntitySkillId: 'fixture_skill',
        overrideDuration: false,
        duration: scalarFixture(0),
        saveToContext: false,
        contextKey: '',
        pauseEffectOnEnd: false,
        inheritSourceSkillCastId: true,
        dieWhenSourceDie: false,
        forceSyncInit: false,
        dieOnEnd: false,
      },
      'fixture.action',
      {},
    );

    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'owner' },
            abilityEntityId: 'abilityentity_fixture_owner',
            childSkillId: 'fixture_skill',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
          },
        },
      ],
      state: new Map(),
    });
    if (action.family !== 'abilityEntity') throw new Error('expected AbilityEntity action');
    expect(
      compileBuffLeafNode(
        node({
          ...action,
          action: { ...action.action, sourceType: 'CurrentTarget' },
        }),
        new Set(),
        new Map(),
        leafContext(),
      ).steps,
    ).toEqual([
      expect.objectContaining({
        kind: 'spawnAbilityEntity',
        parameters: expect.objectContaining({ source: { kind: 'inputTarget' } }),
      }),
    ]);
    const pauseVisualOnEnd = {
      ...action,
      action: { ...action.action, pauseEffectOnEnd: true },
    };
    expect(
      compileBuffLeafNode(node(pauseVisualOnEnd), new Set(), new Map(), createActiveSkillContext()),
    ).toEqual({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'owner' },
            abilityEntityId: 'abilityentity_fixture_owner',
            childSkillId: 'fixture_skill',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
          },
        },
      ],
      state: new Map(),
    });
    const dieOnEnd = {
      ...action,
      action: { ...action.action, dieOnEnd: true },
    };
    expect(
      compileBuffLeafNode(node(dieOnEnd), new Set(), new Map(), createActiveSkillContext()),
    ).toEqual({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'owner' },
            abilityEntityId: 'abilityentity_fixture_owner',
            childSkillId: 'fixture_skill',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
            finishByAction: true,
          },
        },
      ],
      state: new Map(),
    });
    const enemyAnchor = structuredClone(action);
    if (enemyAnchor?.family !== 'abilityEntity') throw new Error('expected AbilityEntity action');
    (enemyAnchor.action as { bornAt: { targetSource: string; targetGroupKey: string } }).bornAt = {
      ...enemyAnchor.action.bornAt,
      targetSource: 'Context',
      targetGroupKey: 'enemy_anchor',
    };
    expect(
      compileBuffLeafNode(
        node(enemyAnchor),
        new Set(),
        new Map([['enemy_anchor', 'enemy']]),
        createActiveSkillContext(),
      ),
    ).toEqual({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'context', key: 'enemy_anchor' },
            abilityEntityId: 'abilityentity_fixture_owner',
            childSkillId: 'fixture_skill',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
          },
        },
      ],
      state: new Map([['enemy_anchor', 'enemy']]),
    });
    const entityAnchor = structuredClone(enemyAnchor);
    expect(
      compileBuffLeafNode(
        node(entityAnchor),
        new Set(),
        new Map([['enemy_anchor', 'abilityEntity']]),
        createActiveSkillContext(),
      ),
    ).toMatchObject({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'context', key: 'enemy_anchor' },
          },
        },
      ],
    });
    const noInheritance = structuredClone(action);
    if (noInheritance?.family !== 'abilityEntity') throw new Error('expected AbilityEntity action');
    (noInheritance.action as { assignBlackboard: boolean }).assignBlackboard = false;
    expect(
      compileBuffLeafNode(node(noInheritance), new Set(), new Map(), leafContext()),
    ).toMatchObject({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            inheritActionBlackboard: false,
          },
        },
      ],
    });
    const inputAnchor = structuredClone(action);
    if (inputAnchor?.family !== 'abilityEntity') throw new Error('expected AbilityEntity action');
    (inputAnchor.action as { bornAt: { targetSource: string; targetGroupKey: string } }).bornAt = {
      ...inputAnchor.action.bornAt,
      targetSource: 'Target',
      targetGroupKey: 'residual_key',
    };
    expect(
      compileBuffLeafNode(node(inputAnchor), new Set(), new Map(), createActiveSkillContext()),
    ).toMatchObject({ steps: [{ kind: 'spawnAbilityEntity' }] });
    const targeted = structuredClone(action);
    if (targeted?.family !== 'abilityEntity') throw new Error('expected AbilityEntity action');
    (targeted.action as { setTarget: boolean }).setTarget = true;
    expect(compileBuffLeafNode(node(targeted), new Set(), new Map(), leafContext())).toEqual({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'owner' },
            abilityEntityId: 'abilityentity_fixture_owner',
            childSkillId: 'fixture_skill',
            source: { kind: 'source' },
            inheritActionBlackboard: true,
            dieWhenSourceDies: false,
            target: { kind: 'inputTarget' },
          },
        },
      ],
      state: new Map(),
    });
    expect(
      compileBuffLeafNode(node(action), new Set(), new Map(), {
        ...createActiveSkillContext(),
        actionOwnerTarget: 'buffOwner',
      }),
    ).toMatchObject({
      steps: [
        {
          kind: 'spawnAbilityEntity',
          parameters: {
            bornAt: { kind: 'owner' },
          },
        },
      ],
    });
  });

  it('OnlyDead 吹飞保留查询与返回，活目标吹飞仍阻断', () => {
    expect(
      compileBuffLeafNode(
        node(blowOff('OnlyDead')),
        new Set(),
        new Map(),
        createActiveSkillContext(),
      ),
    ).toEqual({
      steps: [
        {
          kind: 'blowOffEnemy',
          parameters: {
            source: { kind: 'owner' },
            targets: { kind: 'context', key: 'tar' },
            deadOption: 'OnlyDead',
          },
        },
      ],
      state: new Map(),
    });
    expect(() =>
      compileBuffLeafNode(
        node(blowOff('OnlyAlive')),
        new Set(),
        new Map(),
        createActiveSkillContext(),
      ),
    ).toThrow('live-target BlowOffEnemy processing');
  });

  it('自身 ChannelingCasting 只限制同一施法区间，不产生战斗步骤', () => {
    const action = parseKnownNativeActionLeafSource(
      {
        ...META,
        $type: 'Beyond.Gameplay.Core.ChannelingCastingAction+Data, Gameplay.Beyond',
        cantSwitchPosition: true,
        cantSwitchToCenter: false,
        duration: scalarFixture(3.7),
        cantCastSkill: true,
      },
      'fixture.action',
      {},
    );
    expect(compileBuffLeafNode(node(action), new Set(), new Map(), leafContext())).toEqual({
      steps: [],
      state: new Map(),
    });
    expect(() =>
      compileBuffLeafNode(node(action), new Set(), new Map(), {
        ...createActiveSkillContext(),
        actionSourceTarget: 'buffSource',
      }),
    ).toThrow('unsupported ChannelingCastingAction owner');
  });
});

it('反弹原生排除与限数保留顺序，已有 tar 静态证明不能覆盖新查询', () => {
  const action = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.FindTargetAction+FindTargetActionData, Gameplay.Beyond',
      targetGroupKey: 'tar',
      center: 'ActionSource',
      centerContextKey: '',
      useCenterEntityMountPoint: false,
      centerMountPoint: 'None',
      centerToGround: false,
      selectorOwner: 'ActionOwner',
      selectorOwnerContextKey: '',
      selectorData: {
        finderData: {
          $type: 'Beyond.Gameplay.Core.Selector+HitBoxFinder+Data, Gameplay.Beyond',
          checkAlive: true,
          autoSetTargetFaction: true,
          containsUnMarkable: false,
          factionTarget: 'Anti',
          targetFactionType: 0,
          targetObjectType: 'Normal',
          checkIntUnSelectableTag: true,
        },
        validatorData: [],
        postProcessorData: [
          {
            $type: 'Beyond.Gameplay.Core.Selector+ExcludeTarget+Data, Gameplay.Beyond',
            excludedTargetSettings: targetFixture('Target'),
            processTargetType: 'Targets',
          },
          {
            $type: 'Beyond.Gameplay.Core.Selector+PriorityFilter+Data, Gameplay.Beyond',
            filterType: 'DistanceFromCenterAsc',
            onlyReserveMaxPriorityTargets: false,
            limitMaxNum: true,
            maxNum: 1,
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
      selectorDirection: 'SourceForward',
      target: 'ActionSource',
      contextKey: '',
      useAdvancedDirectionSetting: false,
      advancedSelectorDirection: {
        directionType: 'SourceForward',
        sourceMountPoint: 'None',
        targetMountPoint: 'None',
        customSourceAndTarget: false,
        clampToXZ: true,
        invertDirection: false,
      },
    },
    'fixture.ricochet',
    {},
  );
  const result = compileBuffLeafNode(
    node(action),
    new Set(),
    new Map([['tar', 'enemy']]),
    createActiveSkillContext(),
  );
  expect(result.state.get('tar')).toBe('dynamicEnemy');
  expect(result.steps).toEqual([
    {
      kind: 'findTargets',
      parameters: {
        owner: { kind: 'owner' },
        center: { kind: 'source' },
        saveToContextKey: 'tar',
        query: {
          kind: 'limit',
          count: 1,
          targets: {
            kind: 'exclude',
            excludeTargets: { kind: 'inputTarget' },
            targets: {
              kind: 'factionHitBox',
              owner: { kind: 'owner' },
              factionTarget: 'anti',
              checkAlive: true,
              containsUnmarkable: false,
              replacePartsWithMainBodies: false,
            },
          },
        },
      },
    },
  ]);
  if (action.family !== 'targetGroup') throw new Error('expected target group');
  for (const finderType of ['AllEnemyFinder', 'InFightEnemyFinder']) {
    const limited = compileBuffLeafNode(
      node({
        ...action,
        action: {
          ...action.action,
          finderType,
          excludesCurrentTarget: false,
          excludeTargets: [
            parseTargetReferenceSource(
              targetFixture('Context', undefined, 'excluded'),
              'fixture.exclude',
            ),
          ],
        },
      }),
      new Set(),
      new Map(),
      createActiveSkillContext(),
    );
    expect(limited.steps).toMatchObject([
      {
        kind: 'findTargets',
        parameters: {
          query: {
            kind: 'limit',
            count: 1,
            targets: {
              kind: 'exclude',
              targets: { kind: 'enemyByTags', tagQueryType: 'hasAll', tags: [] },
              excludeTargets: { kind: 'context', key: 'excluded' },
            },
          },
        },
      },
    ]);
  }
  for (const [limitMaxNum, maxNum, count] of [
    [true, 0, 0],
    [true, 1, 1],
    [true, 2, 2],
    [false, 0, 128],
    [false, 999, 128],
  ] as const) {
    const limited = compileBuffLeafNode(
      node({
        ...action,
        action: {
          ...action.action,
          excludesCurrentTarget: false,
          excludeTargets: [],
          postProcessorTypes: ['PriorityFilter'],
          priorityFilters: [{ ...action.action.priorityFilters[0]!, limitMaxNum, maxNum }],
        },
      }),
      new Set(),
      new Map(),
      createActiveSkillContext(),
    );
    expect(limited.steps).toMatchObject([
      {
        kind: 'findTargets',
        parameters: {
          query: {
            kind: 'limit',
            count,
            targets: { kind: 'factionHitBox', replacePartsWithMainBodies: false },
          },
        },
      },
    ]);
  }
  const mainCharacterQuery = compileBuffLeafNode(
    node({
      ...action,
      action: {
        ...action.action,
        finderType: 'InFightEnemyFinder',
        selectorOwner: 'MainCharacter',
        center: 'MainCharacter',
        excludesCurrentTarget: false,
        excludeTargets: [],
        postProcessorTypes: ['PriorityFilter'],
      },
    }),
    new Set(),
    new Map(),
    createActiveSkillContext(),
  );
  expect(mainCharacterQuery.steps).toMatchObject([
    {
      kind: 'findTargets',
      parameters: {
        owner: { kind: 'mainCharacter' },
        center: { kind: 'mainCharacter' },
        query: { kind: 'limit', count: 1, targets: { kind: 'enemyByTags' } },
      },
    },
  ]);
});

it.each(['Always', 'BothSuccessAndInterrupted', 'OnlySuccess', 'OnlyInterrupted'] as const)(
  'TakeDown 只在返回策略为 Always 时允许省略控制表现：%s',
  returnTrueWhen => {
    const source = parseTargetReferenceSource(targetFixture('Source'), 'source');
    const target = parseTargetReferenceSource(targetFixture('Context', undefined, 'tar'), 'target');
    const compile = () =>
      compileBuffLeafNode(
        node({
          family: 'stumpControl',
          action: {
            kind: 'takeDown',
            source,
            target,
            deadOption: 'AllValid',
            returnTrueWhen,
          },
        }),
        new Set(),
        new Map(),
        leafContext(),
      );
    if (returnTrueWhen === 'Always') expect(compile()).toMatchObject({ steps: [] });
    else expect(compile).toThrow('unsupported TakeDown stump projection');
  },
);

it('PushBack 保留来源点查询及失败结果，不因已知空目标组而裁剪', () => {
  const action = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.PushBackAction+Data, Gameplay.Beyond',
      attackerTargetSettings: targetFixture('Source'),
      sourcePointSettings: targetFixture('Context', undefined, 'origin'),
      targetSettings: targetFixture('Context', undefined, 'emptyTargets'),
      pushBackDirection: 'FromSourcePoint',
      pushBackDistance: scalarFixture(1),
      distanceCurveEnabled: false,
      curveOriginUseSourcePoint: false,
      distanceCurve: [],
      distanceUseScale: false,
      timeUseScale: false,
      unmovableUseScale: false,
      pushBackTime: scalarFixture(1),
      unmovableTime: scalarFixture(0),
      useCustomCurve: false,
      customCurve: [],
      curveTemplate: '',
    },
    'fixture.pushBack',
    {},
  );
  expect(action).toMatchObject({
    family: 'stumpControl',
    action: {
      kind: 'pushBack',
      sourcePoint: { targetSource: 'Context', targetGroupKey: 'origin' },
    },
  });
  if (!action) throw new Error('expected PushBack source');
  const compiled = compileBuffLeafNode(
    node(action),
    new Set(),
    new Map([['emptyTargets', 'empty']]),
    leafContext(),
  );
  expect(compiled.steps).toMatchObject([
    {
      kind: 'pushBack',
      parameters: {
        targets: { kind: 'context', key: 'emptyTargets' },
        sourcePoint: { kind: 'context', key: 'origin' },
      },
    },
  ]);
});

it.each([
  [16384, 'crush'],
  [32768, 'airborne'],
  [65536, 'knockDown'],
  [1073741824, 'fracture'],
] as const)('物理伤害位 %s 的条件只检查对应特征 %s', (mask, feature) => {
  const action = parseKnownNativeActionLeafSource(
    {
      ...META,
      $type: 'Beyond.Gameplay.Core.Conditions.CheckDamageDecorateMask+Data, Gameplay.Beyond',
      checkType: 'HasAny',
      mask,
    },
    'fixture.damageMask',
    {},
  );
  expect(compileEventCondition(node(action), createActiveSkillContext())).toEqual({
    kind: 'eventDamageTagsMatch',
    match: 'hasAny',
    tags: [feature],
  });
});
