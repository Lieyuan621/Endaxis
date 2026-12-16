import { testCombatOperations } from '../../../../src/test/combatOperations';
import { TargetContextOperationExecutor } from '../../../../src/core/combat/abilities/targetContextOperationExecutor';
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
import { compileGraphSequence } from '../support/graphSequence.ts';
import { BuffDefinitionOperationTarget } from '../../../../src/core/combat/buffs/buffDefinitionOperationTarget';
import { BuffOperationExecutor } from '../../../../src/core/combat/buffs/buffOperationExecutor';
import { CombatBuffContainer } from '../../../../src/core/combat/buffs/combatBuffs';
import { CombatAttributeSet } from '../../../../src/core/combat/attributes/combatAttributes';
import { CombatActionSequenceRuntime } from '../../../../src/core/combat/actions/combatActionSequenceRuntime';
import { ActionBlackboard } from '../../../../src/core/combat/actions/actionBlackboard';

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
    compiled: () => compileGraphSequence(entry, graph),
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

  it('来源到正式运行时保留施法信息；没有匹配响应仍是成功动作', () => {
    const source = new CombatBuffContainer('caster', new CombatAttributeSet());
    const owner = new CombatBuffContainer('enemy', new CombatAttributeSet());
    const cast = {
      skillCastId: 31,
      originSkillId: 'battle',
      originSkillType: 'battleSkill' as const,
      nonReturnedSpCost: 0,
    };
    const calls: unknown[] = [];
    owner.add(
      {
        id: 'listener',
        stackingType: 'unique',
        actions: {
          ignite: (_buff, type, sourceId, skillCastInfo) => {
            calls.push({ type, sourceId, skillCastInfo });
            return false;
          },
        },
      },
      'other',
    );
    const caster = new BuffDefinitionOperationTarget(source, { get: () => undefined });
    const enemy = new BuffDefinitionOperationTarget(owner, { get: () => undefined });
    const executor = testCombatOperations({
      buffs: new BuffOperationExecutor({
        sourceId: 'caster',
        queryTargets: (query, ctx) =>
          new TargetContextOperationExecutor('caster').queryTargets(query, ctx),
        resolveTarget: () => caster,
        resolveEventTarget: id => {
          expect(id).toBe('enemy');
          return enemy;
        },
      }),
    });
    const runtime = new CombatActionSequenceRuntime(executor, {
      blackboard: new ActionBlackboard(),
      buffOwnerId: 'enemy',
      actionOwnerId: 'enemy',
      actionSourceId: 'caster',
      buffSourceId: 'caster',
      skillCastInfo: cast,
    });
    expect(runtime.createSequence(project([rawIgnite()]).compiled()).executeInstant()).toBe(true);
    expect(calls).toEqual([{ type: 'PhysicalStatus', sourceId: 'caster', skillCastInfo: cast }]);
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
