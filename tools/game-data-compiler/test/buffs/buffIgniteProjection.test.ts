import { sequenceOutcome } from '../support/projectedBattle.ts';

import { fixtureGameplayTagRegistry } from '../gameplayTagFixtures.ts';
import { describe, expect, it } from 'vitest';
import { parseKnownNativeActionLeafSource } from '../../src/source/actionLeaf.ts';
import { parseNativeSequenceSource } from '../../src/source/controlFlow.ts';
import { compileCombatActionSequenceSource } from '../../src/compiler/buffs/buffRuntimeProjection.ts';
import { targetFixture } from '../sourceFixtures.ts';
import {
  createActionGraphBuilder,
  readActionGraphChain,
} from '../../src/compiler/actions/actionGraphBuilder.ts';
import type { CompiledBuffStepSource } from '../../src/compiler/actions/combatActionProjectionTypes.ts';

const meta = { isEnable: true, priorityLevel: 'Default', priorityOffset: 0, serverActionIndex: 0 };
const rawIgnite = () => ({
  ...meta,
  $type: 'Beyond.Gameplay.Core.IgniteAction+Data, Gameplay.Beyond',
  igniteSource: targetFixture('Source'),
  targetSettings: targetFixture('Owner'),
  igniteType: 'PhysicalStatus',
  successTargetContextKey: '',
});
const context = {
  gameplayTagRegistry: fixtureGameplayTagRegistry,
  actionOwnerTarget: 'buffOwner',
  actionSourceTarget: 'caster',
  actionTargetTarget: 'buffOwner',
} as const;
function project(
  actions: unknown[],
  projectionContext: Omit<
    Parameters<typeof compileCombatActionSequenceSource>[1],
    'graph'
  > = context,
) {
  const source = parseNativeSequenceSource(
    {
      actionData: actions,
      onlyExecuteWhenSourceIsMainChar: false,
      onlyExecuteWhenSourceIsGuard: false,
    },
    'Buff.actions',
    {},
    (value, path) => parseKnownNativeActionLeafSource(value, path, {}),
  );
  const builder = createActionGraphBuilder<CompiledBuffStepSource>();
  const entry = compileCombatActionSequenceSource(source, { ...projectionContext, graph: builder });
  const graph = builder.finish();
  return {
    entry,
    graph,
    steps: readActionGraphChain(graph, entry),
  };
}

describe('公共 Buff 点燃投影', () => {
  it('保留点燃而只省略关卡统计通知；Owner/Target 都绑定当前 Buff 持有者', () => {
    const result = project([
      { ...meta, $type: 'Beyond.Gameplay.Core.OnPhysicalNoGuardStart+Data, Gameplay.Beyond' },
      { ...rawIgnite(), igniteSource: targetFixture('Target'), igniteType: 'NoGuard' },
    ]);
    expect(result.steps).toEqual([
      {
        kind: 'igniteBuffs',
        parameters: {
          target: { kind: 'owner' },
          source: { kind: 'inputTarget' },
          igniteType: 'NoGuard',
        },
      },
    ]);
  });

  it('没有匹配的点燃响应时仍能继续执行后续动作', () => {
    expect(sequenceOutcome(project([rawIgnite()]), {})).toBe(100);
  });

  it('Target 复用当前动作输入目标，忽略不参与原生解析的序列化组名', () => {
    const result = project(
      [
        {
          ...rawIgnite(),
          targetSettings: targetFixture('Target', undefined, 'stale_targets'),
        },
      ],
      { ...context, actionTargetTarget: 'enemy' },
    );
    expect(result.steps).toEqual([
      {
        kind: 'igniteBuffs',
        parameters: {
          target: { kind: 'inputTarget' },
          source: { kind: 'source' },
          igniteType: 'PhysicalStatus',
        },
      },
    ]);
  });

  it('保留成功组与动态 Context 查询；未知字段仍报错', () => {
    expect(() => project([{ ...rawIgnite(), guessed: true }])).toThrow('guessed');
    const result = project([
      {
        ...rawIgnite(),
        successTargetContextKey: 'success',
        targetSettings: targetFixture('Context', undefined, 'targets'),
      },
    ]);
    expect(result.steps[0]).toEqual({
      kind: 'igniteBuffs',
      parameters: {
        source: { kind: 'source' },
        target: { kind: 'context', key: 'targets' },
        igniteType: 'PhysicalStatus',
        successTargetContextKey: 'success',
      },
    });
  });
});
