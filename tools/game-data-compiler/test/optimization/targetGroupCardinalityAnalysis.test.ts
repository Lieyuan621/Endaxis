import { expect, it } from 'vitest';
import { isStaticSingleEnemyTargetGroup } from '../../src/compiler/combatProjectionCommon.ts';
import { singletonTargetsBeforeTimeline } from '../../src/compiler/optimization/targetGroupCardinalityAnalysis.ts';
import { parseKnownNativeActionSequenceSource } from '../../src/source/actionLeaf.ts';
import {
  ownerSpawnedAbilityEntityFindTargetActionFixture,
  scalarFixture,
  targetFixture,
} from '../sourceFixtures.ts';

const meta = { isEnable: true, priorityLevel: 'Default', priorityOffset: 0, serverActionIndex: 1 };
const sequence = (...actionData: unknown[]) => ({
  actionData,
  onlyExecuteWhenSourceIsMainChar: false,
  onlyExecuteWhenSourceIsGuard: false,
});

function timeline(startFrame: number, ...actions: unknown[]) {
  return {
    startFrame,
    sequence: parseKnownNativeActionSequenceSource(sequence(...actions), 'timeline', {}),
  };
}

function fixedPoint(center: string, centerContextKey = '') {
  return {
    ...ownerSpawnedAbilityEntityFindTargetActionFixture(),
    targetGroupKey: 'point',
    center,
    centerContextKey,
    selectorOwner: 'ActionOwner',
    selectorData: {
      finderData: {
        $type: 'Beyond.Gameplay.Core.Selector+FixedPointFinder+Data, Gameplay.Beyond',
        positionOffset: { x: 0, y: 0, z: 0 },
        rotationOffset: { x: 0, y: 0, z: 0, w: 1 },
        snapToNavmesh: false,
        sampleRadius: scalarFixture(0),
      },
      validatorData: [],
      postProcessorData: [],
    },
  };
}

const options = {
  atMostOneZeroSpaceKeys: new Set(['candidate']),
  isSingleEnemyWrite: isStaticSingleEnemyTargetGroup,
};

it('Pick 只在数量守卫成立后保证非空，分支合流和同帧后续段保留该结论', () => {
  const pick = {
    ...meta,
    $type: 'Beyond.Gameplay.Core.PickTargetAction+Data, Gameplay.Beyond',
    target: targetFixture('Context', undefined, 'candidate'),
    index: scalarFixture(0),
    contextKey: 'point',
  };
  const guarded = {
    ...meta,
    $type: 'Beyond.Gameplay.Core.IfElseAction+IfElseActionData, Gameplay.Beyond',
    conditionAction: sequence({
      ...meta,
      $type: 'Beyond.Gameplay.Core.Conditions.CheckEntityNum+Data, Gameplay.Beyond',
      checkTarget: targetFixture('Context', undefined, 'candidate'),
      minNum: 1,
      compareType: 'GE',
      containsHittableTarget: false,
      excludeDeadEntity: false,
      storeKey: '',
    }),
    succeedActions: sequence(pick),
    failActions: sequence(fixedPoint('ActionOwner')),
    alwaysNext: true,
  };
  const before = singletonTargetsBeforeTimeline(
    [timeline(12, guarded), timeline(0, pick), timeline(12)],
    [],
    options,
  );
  expect(before[0]?.has('point')).toBe(false);
  expect(before[2]?.has('point')).toBe(true);
});

it('固定点仅在中心可解析时建立非空事实，失败的重写保留原有位置', () => {
  const absent = fixedPoint('ContextTarget', 'missing');
  const before = singletonTargetsBeforeTimeline(
    [timeline(0, absent), timeline(1, fixedPoint('ActionOwner')), timeline(2, absent), timeline(3)],
    [],
    options,
  );
  expect(before.map(state => state.has('point'))).toEqual([false, false, true, true]);
});
