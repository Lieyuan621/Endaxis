import { createDamageActionEvent } from '../events/nativeEventTestFixture';
import type { BuffLookupQuery } from '../../../../packages/game-data-contract/src/conditions';
import { CombatBuffContainer } from './combatBuffs';
import { createOperationData } from '../actions/operationStepData';
import { testCombatOperations } from '../../../test/combatOperations';
import { singleTargetList, runtimeTargetFromEntityId } from '../../game-data/logicalAbilityEntity';
import { GameplayTagPredefine } from '../tags/gameplayTagPredefine';
import { GAMEPLAY_TAG_PREDEFINE } from '../../../data/combat/gameplayTagPredefine.generated';
import { describe, expect, it, vi } from 'vitest';
import type { ActionGraphStep } from '../../../../packages/game-data-contract/src/actionGraph';
import type { GameplayTag } from '../../../../packages/game-data-contract/src/gameplayTags';
import { chainEntry } from '../../../test/compiledGraphEntry';
import { numberInput, stringInput } from '../../../test/compiledGraphInputs';
import { rootActionSteps } from '../../compiler/actionProgramInspection';
import type { ResolvedSkillBuffDefinition } from '../../compiler/combatProgram';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import { validateSkillDefinition } from '../../game-data/validateSkillDefinition';
import { RuntimeTargetContext } from '../abilities/runtimeTargetContext';
import {
  TargetContextOperationExecutor,
  resolveDirectActionTargets,
} from '../abilities/targetContextOperationExecutor';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import { CombatAttributeSet } from '../attributes/combatAttributes';
import { createEventBuff } from '../events/buffEventTestFixture';
import type { AbilityPhysicalInflictionPayload } from '../events/combatAbilityEvent';
import { BuffDefinitionOperationTarget } from './buffDefinitionOperationTarget';
import {
  BuffOperationExecutor,
  type BuffApplicationRequest,
  type BuffOperationDependencies,
} from './buffOperationExecutor';
import { emptyBuffContainer, createTestBuffReference, TestBuffTarget } from './buffTestFixtures';

const emptyBuffQueries = {
  container: emptyBuffContainer,
};

/** 单容器测试使用同一容器接收查询结果；涉及多个对象的测试显式提供实例解析器。 */
function createExecutor(dependencies: BuffOperationDependencies): BuffOperationExecutor {
  const queries = new TargetContextOperationExecutor(dependencies.sourceId, {
    mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
    ownerSpawned: () => [],
  });
  return new BuffOperationExecutor({
    physicalTagPredefine: new GameplayTagPredefine(GAMEPLAY_TAG_PREDEFINE),
    queryTargets: queries.queryTargets.bind(queries),
    resolveEventTarget: id => dependencies.resolveTarget(id === 'enemy' ? 'enemy' : 'caster'),
    ...dependencies,
  });
}

describe('BuffOperationExecutor', () => {
  it('缺少事件目标时指出实际发布的事件名，不回退到来源或主目标', () => {
    const resolveTarget = vi.fn(() => ({ ownerId: 'caster', ...emptyBuffQueries }));
    const executor = createExecutor({ sourceId: 'caster', resolveTarget });
    expect(() =>
      executor.execute(
        {
          kind: 'readBuffStackCount',
          parameters: {
            target: 'eventTarget',
            outputKey: 'count',
            query: { kind: 'id', buffIds: ['buff'] },
          },
        },
        { blackboard: new ActionBlackboard(), event: createDamageActionEvent(null) },
      ),
    ).toThrow("event 'beforeDamageAction' does not expose a Buff target");
    expect(resolveTarget).not.toHaveBeenCalled();
  });

  it('读取主控身上的 Buff 时只查询该单体，施法者可以是另一名干员', () => {
    const resolveTarget = vi.fn(() => ({ ownerId: 'operator-b', ...emptyBuffQueries }));
    const blackboard = new ActionBlackboard();
    const executor = new BuffOperationExecutor({ sourceId: 'operator-a', resolveTarget });
    expect(
      executor.execute(
        {
          kind: 'readBuffStackCount',
          parameters: {
            target: 'controlledOperator',
            outputKey: 'count',
            query: { kind: 'id', buffIds: ['buff'] },
          },
        },
        { blackboard },
      ),
    ).toBe(true);
    expect(resolveTarget).toHaveBeenCalledExactlyOnceWith('controlledOperator');
    expect(blackboard.getNumber('count')).toBe(0);
  });

  it('转发干员附着事件时沿用已回收的来源身份，不重新查找其 Buff 容器', () => {
    const emit = vi.fn();
    const executor = createExecutor({
      sourceId: 'caster',
      resolveTarget: () => {
        throw new Error('source was recycled');
      },
      triggerCharacterInflictionEvent: emit,
    });
    const context = {
      blackboard: new ActionBlackboard(),
      buffOwnerId: 'owner',
      buffSourceId: 'ability-entity:11',
      actionSourceId: 'ability-entity:12',
    };
    for (const eventSource of ['buffSource', 'buffOwner', 'eventSource'] as const) {
      executor.execute(
        {
          kind: 'triggerCharacterInflictionEvent',
          parameters: { eventSource, event: 'afterTakeSpellInfliction', element: 'electric' },
        },
        context,
      );
    }
    expect(emit.mock.calls).toEqual(
      ['ability-entity:11', 'owner', 'ability-entity:12'].map(id => [
        'owner',
        id,
        'afterTakeSpellInfliction',
        'electric',
      ]),
    );
  });
  it('抓取持有首次查询的目标，切换主目标和恢复切面后仍成对释放标签', () => {
    const containers = new Map(
      ['enemy:first', 'enemy:second'].map(id => [
        id,
        new TestBuffTarget(id, new CombatAttributeSet()),
      ]),
    );
    let selected = 'enemy:first';
    let hasAnchor = true;
    const executor = createExecutor({
      sourceId: 'caster',

      resolveTarget: () => containers.get(selected)!,
      resolveEventTarget: id => containers.get(id)!,
      queryTargets: query =>
        query.kind === 'source'
          ? hasAnchor
            ? [{ kind: 'operator', operatorId: 'caster' }]
            : []
          : [{ kind: 'enemy', enemyId: selected }],
    });
    const step = {
      kind: 'boneAttach',
      parameters: { target: { kind: 'inputTarget' }, anchor: { kind: 'source' } },
    } as const;
    const context = { blackboard: new ActionBlackboard() };
    const first = createOperationData(step);
    const second = createOperationData(step);
    hasAnchor = false;
    expect(executor.execute(step, context, first)).toBe(false);
    hasAnchor = true;
    executor.execute(step, context, first);
    executor.execute(step, context, second);
    const restored = structuredClone(first);
    selected = 'enemy:second';
    executor.end(step, context, restored);
    executor.end(step, context, restored);
    expect(containers.get('enemy:first')!.matchesEntityTags(['Status/Immobilized'], 'hasAny')).toBe(
      true,
    );
    executor.end(step, context, second);
    for (const container of containers.values())
      expect(container.matchesEntityTags(['Status/Immobilized'], 'hasAny')).toBe(false);
  });

  it('驱散跳过来源位置点，逐个处理接收者且不替换来源身份', () => {
    const first = new TestBuffTarget('enemy:first', new CombatAttributeSet());
    const second = new TestBuffTarget('enemy:second', new CombatAttributeSet());
    const calls = [vi.spyOn(first, 'dispel'), vi.spyOn(second, 'dispel')];
    const targetContext = new RuntimeTargetContext();
    targetContext.set('source', [
      { kind: 'spatialPoint', pointId: 1 },
      { kind: 'operator', operatorId: 'actual-source' },
      { kind: 'operator', operatorId: 'ignored-source' },
    ]);
    targetContext.set('receivers', [
      { kind: 'enemy', enemyId: 'enemy:first' },
      { kind: 'enemy', enemyId: 'enemy:second' },
    ]);
    const executor = createExecutor({
      sourceId: 'caster',
      resolveTarget: () => first,
      resolveEventTarget: id => (id === 'enemy:first' ? first : second),
    });
    const action = {
      kind: 'dispelBuffs',
      parameters: {
        source: { kind: 'context', key: 'source' },
        targets: { kind: 'context', key: 'receivers' },
        level: 1,
      },
    } as const;
    const context = { blackboard: new ActionBlackboard(), targetContext };
    expect(executor.execute(action, context)).toBe(true);
    for (const call of calls)
      expect(call).toHaveBeenCalledExactlyOnceWith('actual-source', 1, undefined);
    targetContext.set('source', [{ kind: 'spatialPoint', pointId: 1 }]);
    expect(executor.execute(action, context)).toBe(true);
    for (const call of calls) expect(call).toHaveBeenCalledTimes(1);
  });

  it('点燃遍历多个目标并在结束时替换成功组，保留部位上下文', () => {
    const first = new TestBuffTarget('enemy:first', new CombatAttributeSet());
    const second = new TestBuffTarget('enemy:second', new CombatAttributeSet());
    const calls: string[] = [];
    let successful = true;
    first.add(
      {
        id: 'first-listener',
        stackingType: 'unique',
        actions: {
          ignite: (_buff, _type, _source, _cast, transfer) => {
            calls.push('first');
            expect(transfer?.mainBodyToPart.get('enemy:first')).toBe('enemy:part');
            return successful;
          },
        },
      },
      'caster',
    );
    second.add(
      {
        id: 'second-listener',
        stackingType: 'unique',
        actions: {
          ignite: () => {
            calls.push('second');
            return false;
          },
        },
      },
      'caster',
    );
    const targets = new RuntimeTargetContext();
    targets.set('targets', [
      runtimeTargetFromEntityId('enemy:part'),
      runtimeTargetFromEntityId('enemy:second'),
    ]);
    targets.setSingle('success', runtimeTargetFromEntityId('enemy:second'));
    const executor = createExecutor({
      sourceId: 'caster',

      resolveTarget: () => first,
      resolveEventTarget: id => {
        if (id === 'enemy:first') return first;
        if (id === 'enemy:second') return second;
        throw new Error(`unexpected target ${id}`);
      },
      resolvePartBuffSource: target =>
        target.kind === 'enemy' && target.enemyId === 'enemy:part'
          ? runtimeTargetFromEntityId('enemy:first')
          : target,
    });
    const step = {
      kind: 'igniteBuffs',
      parameters: {
        source: { kind: 'source' },
        target: { kind: 'context', key: 'targets' },
        igniteType: 'PhysicalStatus',
        successTargetContextKey: 'success',
      },
    } as const;
    const context = {
      blackboard: new ActionBlackboard(),
      actionSourceId: 'caster',
      targetContext: targets,
    };
    expect(executor.execute(step, context)).toBe(true);
    expect(calls).toEqual(['first', 'second']);
    expect(targets.get('success')).toEqual([runtimeTargetFromEntityId('enemy:first')]);
    successful = false;
    expect(executor.execute(step, context)).toBe(true);
    expect(targets.get('success')).toEqual([]);
    targets.setSingle('success', runtimeTargetFromEntityId('enemy:second'));
    targets.set('targets', []);
    expect(executor.execute(step, context)).toBe(false);
    expect(targets.get('success')).toEqual([runtimeTargetFromEntityId('enemy:second')]);
  });

  it('战技禁用标签随动作结束移除，重叠动作互不清除对方的标签', () => {
    const container = new CombatBuffContainer('caster', new CombatAttributeSet());
    const target = new BuffDefinitionOperationTarget(container, { get: () => undefined });
    const executor = createExecutor({ sourceId: 'caster', resolveTarget: () => target });
    const step = { kind: 'disableNormalSkill' as const, parameters: { normalOnly: true } };
    const context = { blackboard: new ActionBlackboard(), actionOwnerId: 'caster' };
    const first = createOperationData(step);
    const second = createOperationData(step);
    const tags = ['Status/DisableNormalSkillExceptForAdditional/WithUI'];
    executor.execute(step, context, first);
    executor.execute(step, context, first);
    executor.execute(step, context, second);
    const restored = structuredClone(first);
    expect(restored).toEqual({ kind: 'disableNormalSkill', applications: 2 });
    executor.end(step, context, restored);
    executor.end(step, context, restored);
    expect(container.matchesEntityTags(tags, 'hasAny')).toBe(true);
    executor.end(step, context, second);
    expect(container.matchesEntityTags(tags, 'hasAny')).toBe(false);
  });
  it.each(['finishBuffsById', 'finishBuffsByTag'] as const)(
    '%s 按施加者结束同名 Buff，查询为空时不扩大范围',
    kind => {
      const container = new CombatBuffContainer('enemy', new CombatAttributeSet());
      const target = new BuffDefinitionOperationTarget(container, {
        get: id => ({ id, stackingType: 'unlimited' as const, applyTags: ['buff/status/fire'] }),
      });
      for (const sourceId of ['ally', 'caster'])
        target.apply({ buffId: 'effect', sourceId, blackboardValues: {} });
      let hasSource = false;
      const executor = createExecutor({
        sourceId: 'operator',
        resolveTarget: () => target,
        resolveEventTarget: () => target,
        queryTargets: query =>
          query.kind === 'source'
            ? hasSource
              ? [{ kind: 'operator', operatorId: 'caster' }]
              : []
            : [{ kind: 'enemy', enemyId: 'enemy' }],
      });
      const parameters = {
        targets: { kind: 'owner' as const },
        finishSource: { kind: 'owner' as const },
        buffSource: { kind: 'source' as const },
        reason: 'early' as const,
        count: numberInput({ kind: 'constant', value: 1 }),
      };
      const finish = () =>
        executor.execute(
          kind === 'finishBuffsById'
            ? { kind, parameters: { ...parameters, buffIds: ['effect'] } }
            : {
                kind,
                parameters: {
                  ...parameters,
                  buffTags: ['buff/status/fire'],
                  tagQueryType: 'hasAny',
                },
              },
          { blackboard: new ActionBlackboard() },
        );
      const remaining = () =>
        Array.from(
          container.findMatching({ kind: 'id', buffIds: ['effect'] }),
          buff => buff.sourceId,
        );
      finish();
      expect(remaining()).toEqual(['ally', 'caster']);
      hasSource = true;
      finish();
      expect(remaining()).toEqual(['ally']);
    },
  );

  it.each(['finishBuffsById', 'finishBuffsByTag'] as const)(
    '%s snapshots the truncated count before synchronous finish callbacks',
    kind => {
      for (const reason of ['other', 'early', 'absorbed'] as const) {
        const blackboard = new ActionBlackboard();
        blackboard.assignDynamic('layers', 2.8);
        const counts: number[] = [];
        const sources: (string | undefined)[] = [];
        const sourceGroup = [{ kind: 'operator' as const, operatorId: 'finish-source' }];
        const targets = ['first', 'second'].map(ownerId => {
          const target = new BuffDefinitionOperationTarget(
            new TestBuffTarget(ownerId, new CombatAttributeSet()),
            {
              get: id => ({ id, stackingType: 'unlimited' as const }),
            },
          );
          const finish = (count: number, sourceId?: string) => {
            counts.push(count);
            sources.push(sourceId);
            blackboard.assignDynamic('layers', 9);
            sourceGroup[0] = { kind: 'operator', operatorId: 'changed-source' };
            return count;
          };
          vi.spyOn(target.container, 'finishMatching').mockImplementation(
            (_query, { count, sourceId }) => {
              if (count === undefined) throw new Error('expected a limited finish');
              return finish(count, sourceId);
            },
          );
          return target;
        });
        const executor = createExecutor({
          sourceId: 'operator',
          resolveTarget: () => targets[0]!,
          queryTargets: query => {
            if (query.kind === 'source') {
              if (reason === 'other') throw new Error('Other must not query finishSource');
              blackboard.assignDynamic('layers', 3.8);
              return [{ kind: 'spatialPoint', pointId: 1 }, ...sourceGroup];
            }
            return targets.map(target => ({ kind: 'operator', operatorId: target.ownerId }));
          },
          resolveEventTarget: id => targets.find(target => target.ownerId === id)!,
        });
        const parameters = {
          targets: { kind: 'characterTeam' as const, excludeOwner: false },
          finishSource: { kind: 'source' as const },
          reason,
          count: numberInput({ kind: 'blackboard', key: 'layers' }),
        };
        executor.execute(
          kind === 'finishBuffsById'
            ? { kind, parameters: { ...parameters, buffIds: ['effect', 'effect'] } }
            : {
                kind,
                parameters: {
                  ...parameters,
                  tagQueryType: 'hasAny',
                  buffTags: ['buff/status/fire'],
                },
              },
          { blackboard },
        );
        const calls = kind === 'finishBuffsById' ? 4 : 2;
        expect(counts).toEqual(Array(calls).fill(reason === 'other' ? 2 : 3));
        expect(sources).toEqual(
          Array(calls).fill(reason === 'other' ? undefined : 'finish-source'),
        );
      }
    },
  );

  it('强制反应先快照参数再消费，零消费直接施加，层数不足不截断后续动作', () => {
    const attachment = 'test-cryo';
    const status = 'buff_common_fire_fire_burning_triggered';
    const tag = 'Skill/Character/Common/SpellInflict/CrystInflict';
    const container = new CombatBuffContainer('enemy', new CombatAttributeSet());
    const target = new BuffDefinitionOperationTarget(container, {
      get: id => ({
        id,
        stackingType: 'unlimited' as const,
        applyTags: id === attachment ? [tag] : [],
      }),
    });
    target.apply({ buffId: attachment, sourceId: 'caster', blackboardValues: {} });
    const blackboard = new ActionBlackboard();
    blackboard.assignDynamic('count', 2);
    const countCalculation = {
      operation: 'assign' as const,
      left: 0,
      right: 2,
      result: 2,
      sourceKind: 'buffTagStackCount' as const,
      rightKey: tag,
    };
    blackboard.setValueCalculation('count', countCalculation);
    const finish = target.container.finishMatching.bind(target.container);
    const consume = vi.spyOn(target.container, 'finishMatching');
    consume.mockImplementation((...args) => {
      const result = finish(...args);
      blackboard.assignDynamic('count', 99);
      return result;
    });
    const apply = vi.spyOn(target, 'apply');
    const executor = new BuffOperationExecutor({
      sourceId: 'caster',
      resolveTarget: () => target,
      resolveBuffDefinition: () => ({ stackingType: 'unlimited' }),
    });
    const parameters = {
      target: 'enemy' as const,
      element: 'heat' as const,
      consumedElement: 'cryo' as const,
      consumedLayers: numberInput({ kind: 'constant', value: 1 }),
      count: numberInput({ kind: 'blackboard', key: 'count' }),
      isExtra: true,
    };
    expect(executor.execute({ kind: 'forceSpellStatus', parameters }, { blackboard })).toBe(true);
    expect(container.getCountById(attachment)).toBe(0);
    expect(apply).toHaveBeenLastCalledWith(
      expect.objectContaining({
        buffId: status,
        isExtra: true,
        blackboardValues: { consumed_type: 2, consumed_layer: 1, count: 2 },
        blackboardValueCalculations: { count: countCalculation },
      }),
    );
    apply.mockClear();
    expect(executor.execute({ kind: 'forceSpellStatus', parameters }, { blackboard })).toBe(true);
    expect(apply).not.toHaveBeenCalled();
    executor.execute(
      {
        kind: 'forceSpellStatus',
        parameters: {
          ...parameters,
          consumedLayers: numberInput({ kind: 'constant', value: 0 }),
        },
      },
      { blackboard },
    );
    expect(consume).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it('强制反应逐目标检查附着，首目标不足不跳过后续目标，来源和数值只求值一次', () => {
    const blackboard = new ActionBlackboard({ count: 2 });
    const targets = ['enemy', 'enemy:second', 'enemy:third'].map(id => {
      const target = new BuffDefinitionOperationTarget(
        new CombatBuffContainer(id, new CombatAttributeSet()),
        {
          get: buffId => ({
            id: buffId,
            stackingType: 'unlimited',
            applyTags:
              buffId === 'attachment' ? ['Skill/Character/Common/SpellInflict/CrystInflict'] : [],
          }),
        },
      );
      if (id !== 'enemy')
        target.apply({ buffId: 'attachment', sourceId: 'caster', blackboardValues: {} });
      const finish = target.container.finishMatching.bind(target.container);
      vi.spyOn(target.container, 'finishMatching').mockImplementation((...args) => {
        const result = finish(...args);
        blackboard.assignDynamic('count', 99);
        return result;
      });
      return { target, apply: vi.spyOn(target, 'apply') };
    });
    const query = new TargetContextOperationExecutor('caster', {
      mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
      ownerSpawned: () => [],
    });
    const context = { blackboard, targetContext: new RuntimeTargetContext() };
    context.targetContext.set('sources', [
      { kind: 'spatialPoint', pointId: 1 },
      { kind: 'operator', operatorId: 'actual-source' },
    ]);
    context.targetContext.set('targets', [
      { kind: 'enemy', enemyId: 'enemy' },
      { kind: 'enemy', enemyId: 'enemy:second' },
      { kind: 'enemy', enemyId: 'enemy:third' },
    ]);
    const executor = new BuffOperationExecutor({
      sourceId: 'legacy-source',
      resolveTarget: () => {
        throw new Error('legacy target must not be used');
      },
      resolveEventTarget: id => {
        const target = targets.find(entry => entry.target.ownerId === id)?.target;
        if (!target) throw new Error(`unexpected target ${id}`);
        return target;
      },
      queryTargets: (targets, context) => query.queryTargets(targets, context),
      resolveBuffDefinition: () => ({ stackingType: 'unlimited' }),
    });
    const step = {
      kind: 'forceSpellStatus',
      parameters: {
        source: { kind: 'context', key: 'sources' },
        target: { kind: 'context', key: 'targets' },
        element: 'heat',
        consumedElement: 'cryo',
        consumedLayers: numberInput({ kind: 'constant', value: 1 }),
        count: numberInput({ kind: 'blackboard', key: 'count' }),
        isExtra: true,
      },
    } as const;
    expect(executor.execute(step, context)).toBe(true);
    expect(targets[0]!.apply).not.toHaveBeenCalled();
    for (const entry of targets.slice(1))
      expect(entry.apply).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceId: 'actual-source',
          blackboardValues: { count: 2, consumed_type: 2, consumed_layer: 1 },
        }),
      );
    context.targetContext.set('sources', []);
    expect(executor.execute(step, context)).toBe(false);
    for (const entry of targets.slice(1)) expect(entry.apply).toHaveBeenCalledTimes(1);
  });

  it('干员附着在多层循环外检查冷却，直接异常消费附着而不派发普通 Before 事件', () => {
    const attached = 'buff_common_enemy_spell_cryst_attached';
    const triggered = 'buff_common_enemy_spell_cryst_triggered_frozen';
    const definition = {
      stackingType: 'unlimited' as const,
      addingCooldownSeconds: 1,
      ignoreAddingCooldown: true,
    };
    const container = new CombatBuffContainer('receiver', new CombatAttributeSet());
    const target = new BuffDefinitionOperationTarget(container, {
      get: id => ({ ...definition, id }),
    });
    const before = vi.fn();
    const executor = new BuffOperationExecutor({
      sourceId: 'source',
      resolveTarget: () => target,
      resolveBuffDefinition: id => (id === attached ? definition : { stackingType: 'unique' }),
      isCharacterTarget: id => id === 'receiver',
      triggerCharacterInflictionEvent: before,
      queryTargets: () => [{ kind: 'operator', operatorId: 'receiver' }],
      resolveEventTarget: () => target,
    });
    const parameters = {
      element: 'cryo' as const,
      source: { kind: 'owner' } as const,
      target: { kind: 'owner' } as const,
      count: numberInput({ kind: 'constant', value: 3 }),
      directToTriggered: false,
      ignoreWeakImmune: true,
      ignoreAddingCooldown: false,
    };
    const context = { blackboard: new ActionBlackboard() };
    executor.execute({ kind: 'applyCharacterInfliction', parameters }, context);
    expect(container.getCountById(attached)).toBe(3);
    executor.execute({ kind: 'applyCharacterInfliction', parameters }, context);
    expect(container.getCountById(attached)).toBe(3);
    expect(before).toHaveBeenCalledTimes(2);
    executor.execute(
      { kind: 'applyCharacterInfliction', parameters: { ...parameters, directToTriggered: true } },
      context,
    );
    expect(container.getCountById(attached)).toBe(0);
    expect(container.getCountById(triggered)).toBe(1);
    expect(before).toHaveBeenCalledTimes(2);
  });

  it('角色附着使用全队查询并保留 GodEntity 来源，跳过非角色且不回退到动作宿主', () => {
    const attached = 'buff_common_enemy_spell_pulse_attached';
    const definition = { stackingType: 'unlimited' as const };
    const targets = ['a', 'b'].map(
      id =>
        new BuffDefinitionOperationTarget(new CombatBuffContainer(id, new CombatAttributeSet()), {
          get: buffId => ({ ...definition, id: buffId }),
        }),
    );
    const before = vi.fn();
    let hasSource = true;
    const executor = new BuffOperationExecutor({
      sourceId: 'unrelated-host',
      resolveTarget: () => {
        throw new Error('legacy target resolver must not run');
      },
      queryTargets: query =>
        query.kind === 'godEntity'
          ? hasSource
            ? [{ kind: 'godEntity' }]
            : []
          : [
              { kind: 'enemy', enemyId: 'enemy' },
              { kind: 'operator', operatorId: 'a' },
              { kind: 'operator', operatorId: 'b' },
            ],
      resolveEventTarget: id => {
        const target = targets.find(target => target.ownerId === id);
        if (!target) throw new Error(`unexpected target ${id}`);
        return target;
      },
      resolveBuffDefinition: () => definition,
      isCharacterTarget: id => id === 'a' || id === 'b',
      triggerCharacterInflictionEvent: before,
    });
    const step = {
      kind: 'applyCharacterInfliction' as const,
      parameters: {
        element: 'electric' as const,
        source: { kind: 'godEntity' } as const,
        target: { kind: 'characterTeam', excludeOwner: false } as const,
        count: numberInput({ kind: 'constant', value: 1 }),
        directToTriggered: false,
        ignoreWeakImmune: true,
        ignoreAddingCooldown: true,
      },
    };
    const context = { blackboard: new ActionBlackboard() };
    expect(executor.execute(step, context)).toBe(true);
    for (const target of targets) {
      expect(target.container.getCountById(attached)).toBe(1);
      expect(before).toHaveBeenCalledWith(
        target.ownerId,
        'god-entity',
        'beforeTakeSpellInfliction',
        'electric',
      );
    }
    hasSource = false;
    expect(executor.execute(step, context)).toBe(false);
    expect(before).toHaveBeenCalledTimes(2);
  });

  it('拒绝旧内嵌蓝图，不忽略它或改用目录中的同名定义', () => {
    const parameters = {
      buffs: [{ buffId: 'owned' }],
      targets: { kind: 'fixed', target: 'caster' } as const,
      definition: { stackingType: 'unlimited' as const },
    };
    const step = { kind: 'applyBuff' as const, parameters };
    expect(() => chainEntry('owned-buff', [step])).toThrow(
      'applyBuff must reference an owner Buff definition',
    );
    expect(
      validateSkillDefinition({
        key: 'invalid',
        timelineBlockFrames: 1,
        scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'step-0' } }],
        actionGraph: { main: { nodes: { 'step-0': { action: step, next: null } } }, macros: {} },
      }),
    ).toContainEqual({
      path: '$.actionGraph.main.nodes."step-0".action.parameters.definition',
      message: 'applyBuff must reference an owner Buff definition',
    });
    const target = Object.assign(new TestBuffTarget('target', new CombatAttributeSet()), {
      apply: vi.fn(() => true),
    });
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveBuffDefinition: () => ({ stackingType: 'unique' }),
    });
    expect(() => executor.execute(step)).toThrow(
      'applyBuff must reference an owner Buff definition',
    );
    expect(target.apply).not.toHaveBeenCalled();
  });
  it.each(['enemy', 'enemy:second'])('Buff 黑板查询与施加保留输入目标 %s 的实例身份', entityId => {
    const recipient = Object.assign(new TestBuffTarget(entityId, new CombatAttributeSet()), {
      apply: vi.fn(() => true),
    });
    recipient.add(
      { id: 'input-value', stackingType: 'unique', blackboard: { value: 8 } },
      'creator',
    );
    const executor = createExecutor({
      sourceId: 'creator',
      resolveTarget: () => {
        throw new Error('不得回退固定施法者');
      },
      resolveEventTarget: id => {
        expect(id).toBe(entityId);
        return recipient;
      },
    });
    const definition: readonly ActionGraphStep[] = [
      {
        kind: 'readBuffBlackboard',
        parameters: {
          target: 'actionInputTarget',
          query: { kind: 'id', buffIds: ['input-value'] },
          desiredKey: 'value',
          outputKey: 'read-value',
        },
      },
      {
        kind: 'applyBuff',
        parameters: { buffs: [{ buffId: 'bonus' }], targets: { kind: 'inputTarget' } },
      },
    ];
    const blackboard = new ActionBlackboard();
    const context = {
      blackboard,
      buffSourceId: 'creator',
      actionSourceId: 'creator',
      buffOwnerId: 'holder',
      currentTarget: { kind: 'operator' as const, operatorId: 'other' },
      actionInputTargets: singleTargetList(runtimeTargetFromEntityId(entityId)),
    };
    expect(
      new CombatActionSequenceRuntime(testCombatOperations({ buffs: executor }), context)
        .createSequence(chainEntry('buff-input-target', definition))
        .executeInstant(),
    ).toBe(true);
    expect(blackboard.getNumber('read-value')).toBe(8);
    expect(recipient.apply).toHaveBeenCalledOnce();
  });
  it.each([false, true])('目录定义仅在护盾读取来源属性时保留属性端口：%s', shield => {
    const definition: ResolvedSkillBuffDefinition = {
      stackingType: 'unlimited',
      ...(shield
        ? {
            shields: [
              {
                infinityValue: false,
                value: {
                  attributeSource: 'buffSource',
                  attribute: 'attack',
                  multiplier: 1,
                  addition: 0,
                },
                absorbCount: -1,
                absorbAllDamageWhenConsumed: false,
                removeBuffWhenConsumed: true,
                priority: 'normal',
                replaceHitEffect: false,
                damageAbsorptions: [],
              },
            ],
          }
        : {}),
    };
    const apply = vi.fn((_request: BuffApplicationRequest) => true);
    const target = Object.assign(new TestBuffTarget('target', new CombatAttributeSet()), {
      apply,
    });
    const source = Object.assign(new TestBuffTarget('ability-entity:1', new CombatAttributeSet()), {
      getAttributeValue: vi.fn(() => 400),
    });
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveEventTarget: id => {
        if (id === 'operator') return target;
        if (!shield) throw new Error('来源已经回收，不能索取活动 Buff 容器');
        return source;
      },
      resolveBuffDefinition: () => definition,
    });
    executor.execute(
      {
        kind: 'applyBuff',
        parameters: {
          buffs: [{ buffId: 'counter-or-shield' }],
          targets: { kind: 'fixed', target: 'caster' },
          source: { kind: 'source' },
        },
      },
      { blackboard: new ActionBlackboard(), actionSourceId: source.ownerId },
    );
    const request = apply.mock.calls[0]![0];
    expect(request.sourceId).toBe(source.ownerId);
    if (shield) {
      expect(request.sourceAttributeOwnerId).toBe(source.ownerId);
      expect(request.getSourceAttributeValue!('attack')).toBe(400);
    } else {
      expect(request).not.toHaveProperty('sourceAttributeOwnerId');
      expect(request).not.toHaveProperty('getSourceAttributeValue');
      expect(source.getAttributeValue).not.toHaveBeenCalled();
    }
  });
  it.each(['owner', 'source', 'inputTarget'] as const)(
    '标签结束目标 %s 通过定义校验、编译并结束绑定对象的 Buff',
    target => {
      const container = new TestBuffTarget('recipient', new CombatAttributeSet());
      const applied = container.add(
        { id: 'tagged', stackingType: 'unlimited', applyTags: ['Test/Tag'] },
        'source',
      );
      const unrelated = container.add(
        { id: 'unrelated', stackingType: 'unlimited', applyTags: ['Test/Other'] },
        'source',
      );
      const step: ActionGraphStep = {
        kind: 'finishBuffsByTag',
        parameters: {
          targets: { kind: target },
          finishSource: { kind: 'source' },
          buffTags: ['Test/Tag'],
          tagQueryType: 'hasAny',
          reason: 'early',
        },
      };
      expect(
        validateSkillDefinition({
          key: 'finish',
          skillType: 'basicAttack',
          levelSource: 'basicAttack',
          nativeSkillType: 'attack',
          naturalDurationFrames: 1,
          exclusiveFrame: 0,
          offsetRecordFrame: 0,
          timelineBlockFrames: 1,
          scheduledSequences: [{ startFrame: 0, sequence: { $sequence: 'step-0' } }],
          actionGraph: { main: { nodes: { 'step-0': { action: step, next: null } } }, macros: {} },
        }),
      ).toEqual([]);
      const compiledStep = rootActionSteps(chainEntry('finish-by-tag', [step]))[0]!;
      if (compiledStep.kind !== 'finishBuffsByTag') throw new Error('unexpected compiled step');
      const executor = createExecutor({
        sourceId: 'caster',

        resolveTarget: () => {
          throw new Error('must use bound identity');
        },
        resolveEventTarget: id => {
          expect(id).toBe('recipient');
          return container;
        },
      });
      expect(
        executor.execute(compiledStep, {
          blackboard: new ActionBlackboard(),
          actionOwnerId: 'recipient',
          actionSourceId: 'recipient',
          actionInputTargets: singleTargetList({ kind: 'operator', operatorId: 'recipient' }),
        }),
      ).toBe(true);
      expect(applied?.finishReason).toBe('early');
      expect(unrelated?.isFinished).toBe(false);
    },
  );

  it('护盾当前值读取动作目标实时容器，而新增值读取事件且保留双精度', () => {
    let liveValue = 90.123456789;
    const container = new CombatBuffContainer('owner', new CombatAttributeSet());
    const target = new BuffDefinitionOperationTarget(container, { get: () => undefined });
    // Preserve the container methods while overriding only the live reader.
    Object.defineProperty(container, 'currentFiniteShieldValue', { get: () => liveValue });
    const queryExecutor = new TargetContextOperationExecutor('source', {
      mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
      ownerSpawned: () => [],
    });
    const executor = new BuffOperationExecutor({
      sourceId: 'source',
      queryTargets: queryExecutor.queryTargets.bind(queryExecutor),
      resolveTarget: () => target,
      resolveEventTarget: id => {
        expect(id).toBe('owner');
        return target;
      },
    });
    const blackboard = new ActionBlackboard({ shield: 7 });
    const context = {
      blackboard,
      actionOwnerId: 'owner',
      event: {
        event: 'afterAddedShield' as const,
        payload: {
          sourceId: 'other',
          targetId: 'other',
          gainedValue: 33.123456789,
          currentValue: 999,
        },
      },
    };
    const step = (value: 'gained' | 'current') => ({
      kind: 'storeShieldValue' as const,
      parameters: { target: { kind: 'owner' as const }, value, outputKey: 'shield' },
    });
    expect(executor.execute(step('current'), context)).toBe(true);
    expect(blackboard.getNumber('shield')).toBe(liveValue);
    liveValue = 80.123456789;
    executor.execute(step('current'), { blackboard, actionOwnerId: 'owner' });
    expect(blackboard.getNumber('shield')).toBe(liveValue);
    executor.execute(step('gained'), context);
    expect(blackboard.getNumber('shield')).toBe(33.123456789);
    expect(executor.execute(step('gained'), { blackboard, actionOwnerId: 'owner' })).toBe(true);
    expect(executor.execute(step('gained'), { blackboard, event: context.event })).toBe(true);
    expect(blackboard.getNumber('shield')).toBe(33.123456789);
    const targetContext = new RuntimeTargetContext();
    const selected = {
      ...step('current'),
      parameters: {
        ...step('current').parameters,
        target: { kind: 'context' as const, key: 'selected' },
      },
    };
    targetContext.set('selected', [
      { kind: 'operator', operatorId: 'owner' },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);
    executor.execute(selected, { ...context, actionOwnerId: 'other', targetContext });
    expect(blackboard.getNumber('shield')).toBe(liveValue);
    liveValue = 1;
    targetContext.set('selected', [
      { kind: 'spatialPoint', pointId: 1 },
      { kind: 'operator', operatorId: 'owner' },
    ]);
    expect(executor.execute(selected, { ...context, targetContext })).toBe(true);
    expect(blackboard.getNumber('shield')).toBe(liveValue);
  });
  it.each([false, true])('结束动作传递自身施法而非事件施法，存在来源=%s', hasSource => {
    const target = new TestBuffTarget<string>('caster', new CombatAttributeSet());
    const finish = vi.spyOn(target, 'finishMatching');
    const executor = createExecutor({
      sourceId: 'caster',
      resolveTarget: () => target,
    });
    const source = {
      skillCastId: 1,
      originSkillId: 'host',
      originSkillType: 'battleSkill' as const,
      nonReturnedSpCost: 100,
    };
    executor.execute(
      {
        kind: 'finishBuffsById',
        parameters: {
          targets: { kind: 'fixed', target: 'caster' },
          finishSource: { kind: 'source' },
          buffIds: ['buff'],
          reason: 'other',
        },
      },
      {
        blackboard: new ActionBlackboard(),
        ...(hasSource ? { skillCastInfo: source } : {}),
        event: createDamageActionEvent({ ...source, skillCastId: 2, originSkillId: 'event' }),
      },
    );
    expect(finish).toHaveBeenCalledWith(
      { kind: 'id', buffIds: ['buff'] },
      {
        reason: 'other',
        sourceId: undefined,
        count: undefined,
        skillCastInfo: hasSource ? source : null,
      },
    );
  });
  it.each([false, true])('CreateBuff继承动作环境而非触发事件，宿主来源存在=%s', hasHost => {
    const apply = vi.fn((_request: unknown) => true);
    const target = Object.assign(new TestBuffTarget('caster', new CombatAttributeSet()), {
      apply,
    });
    const executor = createExecutor({
      sourceId: 'caster',
      resolveTarget: () => target,
    });
    const host = {
      skillCastId: 7,
      originSkillId: 'battle',
      originSkillType: 'battleSkill' as const,
      nonReturnedSpCost: 100,
    };
    const event = {
      skillCastId: 9,
      originSkillId: 'a4',
      originSkillType: 'basicAttack' as const,
      nonReturnedSpCost: 0,
    };
    for (const origin of [undefined, null, event]) {
      for (const inheritSourceSkillCastInfo of [false, true]) {
        apply.mockClear();
        executor.execute(
          {
            kind: 'applyBuff',
            parameters: {
              buffs: [{ buffId: 'phantom' }],
              targets: { kind: 'fixed', target: 'caster' },
              inheritSourceSkillCastInfo,
            },
          },
          {
            blackboard: new ActionBlackboard(),
            actionSourceId: 'caster',
            ...(hasHost ? { skillCastInfo: host } : {}),
            event: origin === undefined ? undefined : createDamageActionEvent(origin),
          },
        );
        expect(apply).toHaveBeenCalledOnce();
        expect(apply.mock.calls[0]![0]).toMatchObject({ sourceId: 'caster' });
        expect((apply.mock.calls[0]![0] as { skillCastInfo?: unknown }).skillCastInfo).toEqual(
          hasHost && inheritSourceSkillCastInfo ? host : undefined,
        );
      }
    }
  });
  it('按 ID 结束未存在的实例不要求装载该 Buff 定义', () => {
    const target = new TestBuffTarget('caster', new CombatAttributeSet());
    const finish = vi.spyOn(target, 'finishMatching');
    const executor = createExecutor({
      sourceId: 'caster',
      resolveTarget: () => target,
    });
    expect(
      executor.execute(
        {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'fixed', target: 'caster' },
            finishSource: { kind: 'source' },
            buffIds: ['missing'],
            reason: 'other',
          },
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
    expect(finish).toHaveReturnedWith(0);
  });
  it.each([
    [{ kind: 'operator', operatorId: 'recipient' }, 'recipient'],
    [{ kind: 'enemy', enemyId: 'enemy' }, 'enemy'],
    [{ kind: 'abilityEntity', instanceId: 7 }, 'ability-entity:7'],
  ] as const)('Context 接收者 %j 与 Context 来源保持独立', (currentTarget, targetId) => {
    const apply = vi.fn(() => true);
    const recipient = Object.assign(new TestBuffTarget(targetId, new CombatAttributeSet()), {
      apply,
    });
    const source = new TestBuffTarget('source', new CombatAttributeSet());
    const targetContext = new RuntimeTargetContext();
    targetContext.set('source', [{ kind: 'operator', operatorId: 'source' }]);
    const executor = createExecutor({
      sourceId: 'definition-owner',
      resolveTarget: () => {
        throw new Error('must not substitute caster or enemy');
      },
      resolveEventTarget: id =>
        id === 'source'
          ? source
          : id === targetId
            ? recipient
            : (() => {
                throw new Error(`unexpected target ${id}`);
              })(),
    });
    executor.execute(
      {
        kind: 'applyBuff',
        parameters: {
          buffs: [{ buffId: 'child' }],
          targets: { kind: 'inputTarget' },
          source: { kind: 'context', key: 'source' },
        },
      },
      {
        blackboard: new ActionBlackboard(),
        targetContext,
        currentTarget,
        actionInputTargets: singleTargetList(currentTarget),
        buffSourceId: 'original-source',
      },
    );
    expect(apply).toHaveBeenCalledOnce();
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({ sourceId: 'source', definitionOwnerId: 'definition-owner' }),
    );
  });
  it.each([
    [{ kind: 'operator', operatorId: 'queried' }, 'queried'],
    [{ kind: 'enemy', enemyId: 'enemy' }, 'enemy'],
    [{ kind: 'abilityEntity', instanceId: 7 }, 'ability-entity:7'],
  ] as const)('结束 Buff 使用 Context 当前实例：%j', (currentTarget, expectedId) => {
    const target = new TestBuffTarget(expectedId, new CombatAttributeSet());
    const finish = vi.spyOn(target, 'finishMatching');
    const resolve = vi.fn(() => target);
    const executor = createExecutor({
      sourceId: 'original',
      resolveTarget: () => {
        throw new Error('must not resolve original source');
      },
      resolveEventTarget: resolve,
    });
    executor.execute(
      {
        kind: 'finishBuffsById',
        parameters: {
          targets: { kind: 'inputTarget' },
          finishSource: { kind: 'source' },
          buffIds: ['buff.fixture'],
          reason: 'other',
        },
      },
      {
        blackboard: new ActionBlackboard(),
        actionInputTargets: singleTargetList(currentTarget),
        buffSourceId: 'original',
      },
    );
    expect(resolve).toHaveBeenCalledWith(expectedId);
    expect(finish).toHaveBeenCalledWith(
      { kind: 'id', buffIds: ['buff.fixture'] },
      { reason: 'other', sourceId: undefined, count: undefined, skillCastInfo: null },
    );
  });
  it('Context 来源使用已查询身份，不取原 Buff 来源或受益干员', () => {
    const apply = vi.fn(() => true);
    const receiver = Object.assign(new TestBuffTarget('receiver', new CombatAttributeSet()), {
      apply,
    });
    const targetContext = new RuntimeTargetContext();
    targetContext.set('seraph', [{ kind: 'operator', operatorId: 'xaihi' }]);
    const executor = createExecutor({
      sourceId: 'receiver',
      resolveTarget: () => receiver,
      resolveEventTarget: id => {
        expect(id).toBe('receiver');
        return receiver;
      },
    });
    const step = {
      kind: 'applyBuff' as const,
      parameters: {
        buffs: [{ buffId: 'child' }],
        targets: { kind: 'fixed', target: 'caster' } as const,
        source: { kind: 'context' as const, key: 'seraph' },
      },
    };
    const context = {
      blackboard: new ActionBlackboard(),
      targetContext,
      buffSourceId: 'ability-entity:3',
    };
    executor.execute(step, context);
    expect(apply).toHaveBeenCalledWith(expect.objectContaining({ sourceId: 'xaihi' }));
    targetContext.set('seraph', [
      { kind: 'spatialPoint', pointId: 1 },
      { kind: 'operator', operatorId: 'xaihi' },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);
    expect(executor.execute(step, context)).toBe(true);
    expect(apply).toHaveBeenLastCalledWith(expect.objectContaining({ sourceId: 'xaihi' }));
    const skipped = {
      ...step,
      parameters: {
        ...step.parameters,
        buffs: [{ buffId: stringInput('unread') }],
      },
    };
    for (const group of [[], [{ kind: 'spatialPoint' as const, pointId: 1 }]]) {
      targetContext.set('seraph', group);
      expect(executor.execute(skipped, context)).toBe(true);
    }
    expect(
      executor.execute(
        {
          ...skipped,
          parameters: { ...skipped.parameters, source: { kind: 'context', key: 'missing' } },
        },
        context,
      ),
    ).toBe(true);
    expect(apply).toHaveBeenCalledTimes(2);
  });
  it.each([
    [undefined, undefined, undefined],
    ['ability-entity:3', undefined, undefined],
    ['ability-entity:3', 'enhancer', 'enhancer'],
  ] as const)(
    '默认来源使用动作上下文而非宿主：%s / %s',
    (buffSourceId, actionSourceId, expected) => {
      const apply = vi.fn(() => true);
      const receiver = Object.assign(new TestBuffTarget('receiver', new CombatAttributeSet()), {
        apply,
      });
      const executor = createExecutor({
        sourceId: 'receiver',
        resolveTarget: () => receiver,
      });
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'child' }],
            targets: { kind: 'fixed', target: 'caster' },
          },
        },
        {
          blackboard: new ActionBlackboard(),
          buffOwnerId: 'receiver',
          buffSourceId,
          actionSourceId,
        },
      );
      if (expected === undefined) expect(apply).not.toHaveBeenCalled();
      else expect(apply).toHaveBeenCalledWith(expect.objectContaining({ sourceId: expected }));
    },
  );

  it('把能力实体 ActionOwner 解析为只读图标倒计时来源', () => {
    const apply = vi.fn(() => true);
    const receiver = Object.assign(new TestBuffTarget('enemy', new CombatAttributeSet()), {
      apply,
    });
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => receiver,
    });
    const step = {
      kind: 'applyBuff' as const,
      parameters: {
        buffs: [{ buffId: 'weakness' }],
        targets: { kind: 'fixed', target: 'enemy' } as const,
        iconDurationSource: { kind: 'actionOwnerAbilityEntity' as const },
      },
    };

    expect(() =>
      executor.execute(step, { blackboard: new ActionBlackboard(), actionSourceId: 'operator' }),
    ).toThrow('requires an AbilityEntity action owner');
    executor.execute(step, {
      blackboard: new ActionBlackboard(),
      actionSourceId: 'operator',
      actionOwnerAbilityEntity: { kind: 'abilityEntity', instanceId: 7 },
    });
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({ iconDurationSourceTargetId: 'ability-entity:7' }),
    );
  });

  it('把能力实体上的同名 TimedMarker 解析为具体实例的展示时钟', () => {
    const apply = vi.fn(() => true);
    const receiver = Object.assign(new TestBuffTarget('enemy', new CombatAttributeSet()), {
      apply,
    });
    const resolveAbilityEntityTimedMarkerSource = vi.fn(() => 'abilityEntity:7:timed-marker:3');
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => receiver,
      resolveAbilityEntityTimedMarkerSource,
    });
    const step = {
      kind: 'applyBuff' as const,
      parameters: {
        buffs: [{ buffId: 'weakness' }],
        targets: { kind: 'fixed', target: 'enemy' } as const,
        iconDurationSource: {
          kind: 'actionOwnerTimedMarker' as const,
          markerId: 'ultimate-window',
        },
      },
    };
    const actionOwnerAbilityEntity = { kind: 'abilityEntity' as const, instanceId: 7 };

    executor.execute(step, {
      blackboard: new ActionBlackboard(),
      actionSourceId: 'operator',
      actionOwnerAbilityEntity,
    });

    expect(resolveAbilityEntityTimedMarkerSource).toHaveBeenCalledWith(
      actionOwnerAbilityEntity,
      'ultimate-window',
    );
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({
        iconDurationSourceTargetId: 'abilityEntity:7:timed-marker:3',
      }),
    );
  });

  it('缺少同名 TimedMarker 时不伪造展示时长', () => {
    const receiver = Object.assign(new TestBuffTarget('enemy', new CombatAttributeSet()), {
      apply: vi.fn(() => true),
    });
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => receiver,
      resolveAbilityEntityTimedMarkerSource: () => undefined,
    });

    expect(() =>
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'weakness' }],
            targets: { kind: 'fixed', target: 'enemy' },
            iconDurationSource: {
              kind: 'actionOwnerTimedMarker',
              markerId: 'missing',
            },
          },
        },
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator',
          actionOwnerAbilityEntity: { kind: 'abilityEntity', instanceId: 7 },
        },
      ),
    ).toThrow("AbilityEntity TimedMarker 'missing' is not active");
  });

  it('关键词增强只合入本次创建的载体实例并在父动作黑板求值', () => {
    const apply = vi.fn(() => true);
    const receiver = Object.assign(new TestBuffTarget('operator', new CombatAttributeSet()), {
      apply,
    });
    const baseDefinition = { stackingType: 'unlimited' as const };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => receiver,
      resolveBuffDefinition: id => (id === 'carrier' ? baseDefinition : undefined),
    });
    executor.execute(
      {
        kind: 'applyBuff',
        parameters: {
          buffs: [
            {
              buffId: 'carrier',
              blackboardAssignments: {
                rate: numberInput({ kind: 'blackboard', key: 'base_rate' }),
              },
              keywordEnhancements: [
                {
                  triggerBuffIds: ['trigger'],
                  operation: 'add',
                  value: numberInput({ kind: 'blackboard', key: 'bonus' }),
                },
              ],
            },
          ],
          targets: { kind: 'fixed', target: 'caster' },
        },
      },
      {
        blackboard: new ActionBlackboard({ base_rate: 0.2, bonus: 0.05 }),
        actionSourceId: 'operator',
      },
    );
    expect(apply).toHaveBeenCalledWith(
      expect.objectContaining({
        blackboardValues: { rate: 0.2 },
        definition: {
          stackingType: 'unlimited',
          keywordEnhancements: [
            {
              triggerBuffIds: ['trigger'],
              operation: 'add',
              targetKey: 'rate',
              initialValue: { blackboardKey: 'rate' },
              value: 0.05,
            },
          ],
        },
      }),
    );
    expect(baseDefinition).toEqual({ stackingType: 'unlimited' });
  });

  it.each(['tag', 'id', 'repeated-id'] as const)(
    '原生默认 %s 读增强层数，排除结束实例并保留重复 ID 求和',
    kind => {
      const path = 'buff/test/enhanced';
      const tag = path;
      const target = new TestBuffTarget('enemy', new CombatAttributeSet());
      const definition = { id: 'layer', stackingType: 'enhance' as const, applyTags: [tag] };
      for (let index = 0; index < 3; index++) target.add(definition, 'operator');
      target
        .add({ id: 'ended', stackingType: 'unlimited', applyTags: [tag] }, 'operator')!
        .finish('other');
      const blackboard = new ActionBlackboard({ count: -1 });
      const executor = new BuffOperationExecutor({
        sourceId: 'operator',
        resolveTarget: () => target,
      });
      expect(
        executor.execute(
          {
            kind: 'readBuffStackCount',
            parameters: {
              target: 'enemy',
              outputKey: 'count',
              query:
                kind === 'tag'
                  ? { kind: 'tag', tagQueryType: 'hasAny', buffTags: [tag] }
                  : {
                      kind: 'id',
                      buffIds: kind === 'id' ? ['layer', 'ended'] : ['layer', 'layer', 'ended'],
                    },
            },
          },
          { blackboard },
        ),
      ).toBe(true);
      expect(blackboard.getNumber('count')).toBe(kind === 'repeated-id' ? 6 : 3);
    },
  );

  it.each(['source', 'owner'] as const)(
    '显式 %s 来源不被当前事件施加者覆盖，缺身份跳过创建',
    sourceKind => {
      const owner = new TestBuffTarget('enemy', new CombatAttributeSet());
      const source = new TestBuffTarget('weapon-holder', new CombatAttributeSet());
      const apply = vi.fn(() => true);
      const receiver = Object.assign(new TestBuffTarget('receiver', new CombatAttributeSet()), {
        apply,
      });
      const executor = createExecutor({
        sourceId: 'wrong-default',
        resolveTarget: () => receiver,
        resolveEventTarget: id => {
          if (id === 'wrong-default') return receiver;
          if (id === owner.ownerId) return owner;
          if (id === source.ownerId) return source;
          throw new Error(`unexpected entity ${id}`);
        },
      });
      const step = {
        kind: 'applyBuff' as const,
        parameters: {
          buffs: [{ buffId: 'child' }],
          targets: { kind: 'fixed', target: 'caster' } as const,
          source: { kind: sourceKind },
        },
      };
      const context = {
        blackboard: new ActionBlackboard(),
        buffOwnerId: owner.ownerId,
        buffSourceId: source.ownerId,
        actionOwnerId: owner.ownerId,
        actionSourceId: source.ownerId,
        event: {
          event: 'addedBuff' as const,
          payload: {
            sourceId: 'teammate',
            targetId: 'enemy',
            buffId: 'corrosion',
            buffTags: [],
          },
        },
      };
      expect(executor.execute(step, context)).toBe(true);
      expect(apply).toHaveBeenCalledWith(
        expect.objectContaining({
          sourceId: sourceKind === 'source' ? 'weapon-holder' : 'enemy',
        }),
      );
      apply.mockClear();
      executor.execute(step, { blackboard: context.blackboard, event: context.event });
      expect(apply).not.toHaveBeenCalled();
    },
  );

  it('rejects a target without a scoped application port for cast attachment', () => {
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => new TestBuffTarget('operator', new CombatAttributeSet()),
    });
    expect(() =>
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'attached' }],
            targets: { kind: 'fixed', target: 'caster' },
            lifetimeOwner: 'currentCastSkill',
          },
        },
        { blackboard: new ActionBlackboard(), actionSourceId: 'operator' },
      ),
    ).toThrow('scoped Buff application port');
  });

  it('applies the first no-guard layer before executing the fracture Buff chain', () => {
    let noGuardCount = 0;
    const applied: string[] = [];
    const sources: string[] = [];
    const beforeOutput: Array<AbilityPhysicalInflictionPayload> = [];
    const target = {
      ownerId: 'enemy',
      apply: (request: { buffId: string; sourceId: string }) => {
        applied.push(request.buffId);
        sources.push(request.sourceId);
        if (request.buffId === 'buff_physical_no_guard') noGuardCount += 1;
        if (request.buffId === 'buff_physical_fracture') noGuardCount = 0;
        return true;
      },
      container: {
        ...emptyBuffContainer,
        countMatching: (query: BuffLookupQuery) =>
          query.kind === 'id' && query.buffIds.includes('buff_physical_no_guard')
            ? noGuardCount
            : 0,
      },
    };
    const executor = createExecutor({
      sourceId: 'antal',
      sourceActionId: 'comboSkill',
      resolveTarget: () => target,
      onBeforeOutputPhysicalInfliction: event => beforeOutput.push(event),
      resolveBuffDefinition: () => ({ stackingType: 'refresh' }),
    });
    const step = {
      kind: 'applyPhysicalInfliction' as const,
      parameters: {
        type: 'fracture' as const,
        target: { kind: 'fixed' as const, target: 'enemy' as const },
        source: { kind: 'fixed' as const, target: 'caster' as const },
        isExtra: false,
      },
    };
    const attachBuffToCurrentSkill = vi.fn();
    const context = {
      blackboard: new ActionBlackboard(),
      attachBuffToCurrentSkill,
      skillCastInfo: {
        skillCastId: 1,
        originSkillId: 'comboSkill',
        originSkillType: 'comboSkill' as const,
        nonReturnedSpCost: 0,
      },
    };

    expect(executor.execute(step, context)).toBe(true);
    expect(executor.execute(step, context)).toBe(true);
    expect(beforeOutput).toEqual([
      {
        sourceId: 'antal',
        targetId: 'enemy',
        type: 'fracture',
        isExtra: false,
        skillCastInfo: context.skillCastInfo,
        attachBuffToCurrentSkill,
      },
    ]);
    expect(applied).toEqual(['buff_physical_no_guard', 'buff_physical_fracture']);
    const queries = new TargetContextOperationExecutor('antal', {
      mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
      ownerSpawned: () => [],
    });
    const targetContext = new RuntimeTargetContext();
    const queried = new BuffOperationExecutor({
      ...executor.dependencies,
      queryTargets: queries.queryTargets.bind(queries),
    });
    const dynamic = {
      ...step,
      parameters: {
        ...step.parameters,
        source: { kind: 'context' as const, key: 'sources' },
        target: { kind: 'context' as const, key: 'receivers' },
        isExtra: true,
      },
    };
    targetContext.set('sources', [{ kind: 'spatialPoint', pointId: 1 }]);
    targetContext.set('receivers', [
      { kind: 'enemy', enemyId: 'enemy' },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);
    expect(queried.execute(dynamic, { ...context, targetContext })).toBe(false);
    expect(applied).toHaveLength(2);
    targetContext.set('sources', [
      { kind: 'spatialPoint', pointId: 1 },
      { kind: 'operator', operatorId: 'selected-source' },
      { kind: 'operator', operatorId: 'ignored-source' },
    ]);
    targetContext.set('receivers', []);
    expect(queried.execute(dynamic, { ...context, targetContext })).toBe(false);
    targetContext.set('receivers', [
      { kind: 'enemy', enemyId: 'enemy' },
      { kind: 'spatialPoint', pointId: 2 },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);
    expect(queried.execute(dynamic, { ...context, targetContext })).toBe(true);
    expect(applied).toEqual([
      'buff_physical_no_guard',
      'buff_physical_fracture',
      'buff_physical_no_guard',
      'buff_physical_fracture',
    ]);
    expect(sources).toEqual(['antal', 'antal', 'selected-source', 'selected-source']);
    expect(beforeOutput.at(-1)).toMatchObject({ sourceId: 'selected-source', isExtra: true });
    // 此处是只模拟层数的目标；消费事件由真实 Buff 容器负责，不能在此反推。
  });

  it('applies Airborne through its force/no-guard gate without pretending stump control success', () => {
    let noGuardCount = 0;
    const applied: string[] = [];
    const beforeOutput: Array<string | undefined> = [];
    const target = {
      ownerId: 'enemy',
      apply: (request: { buffId: string }) => {
        applied.push(request.buffId);
        if (request.buffId === 'buff_physical_no_guard') noGuardCount += 1;
        return true;
      },
      container: {
        ...emptyBuffContainer,
        countMatching: (query: BuffLookupQuery) =>
          query.kind === 'id' && query.buffIds.includes('buff_physical_no_guard')
            ? noGuardCount
            : 0,
      },
    };
    const executor = createExecutor({
      sourceId: 'antal',
      resolveTarget: () => target,
      onBeforeOutputPhysicalInfliction: event => beforeOutput.push(event.type),
      resolveBuffDefinition: () => ({ stackingType: 'refresh' }),
    });
    const parameters = {
      type: 'airborne' as const,
      target: { kind: 'fixed' as const, target: 'enemy' as const },
      source: { kind: 'fixed' as const, target: 'caster' as const },
      isExtra: false,
      duration: { kind: 'constant' as const, value: 1.5 },
      height: { kind: 'constant' as const, value: 2 },
      speedFactorMultiplier: 3,
      force: false,
      targetFilter: 'aliveOnly' as const,
      returnWhen: 'always' as const,
    };
    const context = {
      blackboard: new ActionBlackboard(),
      skillCastInfo: {
        skillCastId: 1,
        originSkillId: 'comboSkill',
        originSkillType: 'comboSkill' as const,
        nonReturnedSpCost: 0,
      },
    };

    expect(executor.execute({ kind: 'applyPhysicalInfliction', parameters }, context)).toBe(true);
    expect(beforeOutput).toEqual([]);
    expect(executor.execute({ kind: 'applyPhysicalInfliction', parameters }, context)).toBe(true);
    expect(beforeOutput).toEqual(['airborne']);
    expect(applied).toEqual(['buff_physical_no_guard', 'buff_physical_airborne']);

    expect(
      executor.execute(
        {
          kind: 'applyPhysicalInfliction',
          parameters: { ...parameters, force: true, returnWhen: 'success' },
        },
        context,
      ),
    ).toBe(false);
    expect(applied.at(-1)).toBe('buff_physical_airborne');
  });

  it('resolves Crush assignments only when the existing no-guard layer is consumed', () => {
    let noGuardCount = 1;
    let immune = false;
    let accepted = true;
    const events: string[] = [];
    const applied: BuffApplicationRequest[] = [];
    const target = {
      ownerId: 'enemy',
      apply: (request: BuffApplicationRequest) => {
        applied.push(request);
        if (request.buffId === 'buff_physical_crushed') noGuardCount = 0;
        return accepted;
      },
      container: {
        ...emptyBuffContainer,
        countMatching: (query: BuffLookupQuery) =>
          query.kind === 'id' && query.buffIds.includes('buff_physical_no_guard')
            ? noGuardCount
            : 0,
        matchesEntityTags: () => immune,
      },
    };
    const crushBlackboard = new ActionBlackboard({ crush_multi: 1.75 });
    const executor = createExecutor({
      sourceId: 'dapan',
      resolveTarget: () => target,
      resolveBuffDefinition: () => ({ stackingType: 'refresh' }),
      physicalTagPredefine: new GameplayTagPredefine({
        tags: {},
        queries: {},
        immunityQueries: [
          {
            tag: 'Skill/Character/Common/PhysicalStatus/CrushStatus',
            query: { tags: ['Test/BlockCrush'], queryType: 'hasAny' },
          },
        ],
      }),
      onBeforeOutputPhysicalInfliction: () => {
        events.push('before');
        crushBlackboard.assign({ crush_multi: 9 });
      },
      onPhysicalInflictionApplied: () => events.push('after'),
    });

    expect(
      executor.execute(
        {
          kind: 'applyPhysicalInfliction',
          parameters: {
            type: 'crush',
            target: { kind: 'fixed' as const, target: 'enemy' as const },
            source: { kind: 'fixed' as const, target: 'caster' as const },
            isExtra: false,
            damageMultiplier: numberInput({ kind: 'blackboard', key: 'crush_multi' }),
            ignoreHitEffect: true,
          },
        },
        {
          blackboard: crushBlackboard,
          skillCastInfo: {
            skillCastId: 1,
            originSkillId: 'combo',
            originSkillType: 'comboSkill',
            nonReturnedSpCost: 0,
          },
        },
      ),
    ).toBe(true);
    expect(applied).toEqual([
      expect.objectContaining({
        buffId: 'buff_physical_crushed',
        blackboardValues: { dmg_multiplier: 1.75, ignore_hit_effect: 1 },
      }),
    ]);
    noGuardCount = 1;
    accepted = false;
    const step = {
      kind: 'applyPhysicalInfliction' as const,
      parameters: {
        type: 'crush' as const,
        source: { kind: 'fixed' as const, target: 'caster' as const },
        target: { kind: 'fixed' as const, target: 'enemy' as const },
        isExtra: false,
        damageMultiplier: numberInput({ kind: 'blackboard', key: 'multiplier' }),
        ignoreHitEffect: false,
      },
    };
    expect(executor.execute(step, { blackboard: new ActionBlackboard({ multiplier: 1 }) })).toBe(
      true,
    );
    expect(events).toEqual(['before', 'after', 'before', 'after']);
    noGuardCount = 1;
    immune = true;
    expect(() => executor.execute(step, { blackboard: new ActionBlackboard() })).toThrow(
      "action blackboard value 'multiplier' is missing",
    );
    expect(executor.execute(step, { blackboard: new ActionBlackboard({ multiplier: 1 }) })).toBe(
      true,
    );
    expect(applied).toHaveLength(2);
    expect(events).toHaveLength(4);
  });

  it('finishes only Buff instances created for the active action interval', () => {
    const finished: string[] = [];
    const handle = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: (reason: string) => {
        finished.push(reason);
        return true;
      },
    };
    const target = { ...emptyBuffQueries, ownerId: 'enemy', applyScoped: () => handle };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveBuffReference: reference => (reference === handle.reference ? handle : undefined),
    });
    const step = {
      kind: 'applyBuff' as const,
      parameters: {
        buffs: [{ buffId: 'aura-buff' }],
        targets: { kind: 'fixed', target: 'enemy' } as const,
        finishByAction: true,
      },
    };
    const actionBuffReferencesState = createOperationData(step);

    expect(
      executor.execute(
        step,
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator',
        },
        actionBuffReferencesState,
      ),
    ).toBe(true);
    expect(finished).toEqual([]);

    executor.end(
      step,
      {
        blackboard: new ActionBlackboard(),
        actionSourceId: 'operator',
      },
      actionBuffReferencesState,
    );
    expect(finished).toEqual(['other']);
  });

  it('Aura 结束先回收创建的实例，再清理指定 Owner，而不是对离场目标查同名 Buff', () => {
    const calls: string[] = [];
    const sources: string[] = [];
    const handle = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: () => {
        calls.push('instance');
        return true;
      },
    };
    const target = {
      ...emptyBuffQueries,
      ownerId: 'enemy',
      applyScoped: (request: BuffApplicationRequest) => {
        sources.push(request.sourceId);
        return handle;
      },
      container: {
        ...emptyBuffQueries.container,
        finishMatching: () => {
          calls.push('target');
          return 0;
        },
      },
    };
    const owner = {
      ...target,
      ownerId: 'operator',
      container: {
        ...target.container,
        finishMatching: () => {
          calls.push('owner');
          return 0;
        },
      },
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: recipient => (recipient === 'caster' ? owner : target),
      resolveBuffReference: reference => (reference === handle.reference ? handle : undefined),
      resolveEventTarget: id => (id === 'enemy' ? target : owner),
    });
    const program = createActionGraphCompilation(
      {
        nodes: {
          aura: {
            action: {
              kind: 'aura',
              parameters: {
                targets: { kind: 'fixed', target: 'enemy' },
                source: { kind: 'owner' },
                buffs: [{ buffId: 'aura' }],
              },
              onEnter: { $sequence: null },
              onExit: { $sequence: 'cleanup' },
            },
            next: null,
          },
          cleanup: {
            action: {
              kind: 'finishBuffsById',
              parameters: {
                targets: { kind: 'fixed', target: 'caster' },
                finishSource: { kind: 'source' },
                buffIds: ['aura'],
                reason: 'other',
              },
            },
            next: null,
          },
        },
      },
      1,
    ).compileAll();
    const runtime = new CombatActionSequenceRuntime(
      { ...testCombatOperations({ buffs: executor }), aura: executor.aura },
      {
        blackboard: new ActionBlackboard(),
        actionOwnerId: 'operator',
        actionSourceId: 'teammate',
      },
    );
    const action = runtime.createGraphSequence(program, 'aura', 'root');
    action.tryExecute();
    expect(sources).toEqual(['operator']);
    expect(calls).toEqual([]);
    action.end();
    expect(calls).toEqual(['instance', 'owner']);
  });

  it('transfers the same action-duration Buff handle only to an allowed next native skill', () => {
    const finish = vi.fn(() => true);
    const handle = { isRecycled: false, reference: createTestBuffReference(), finish };
    const target = {
      ownerId: 'ability-entity',
      applyScoped: () => handle,
      ...emptyBuffQueries,
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveBuffReference: reference => (reference === handle.reference ? handle : undefined),
    });
    const step = {
      kind: 'applyBuff' as const,
      parameters: {
        buffs: [{ buffId: 'cancel-entity' }],
        targets: { kind: 'fixed', target: 'caster' } as const,
        finishByAction: true,
        inheritToNextSkillIds: ['native.attack1'],
      },
    };
    const detachBuffFromCurrentSkill = vi.fn();
    const attachBuffToNextSkill = vi.fn();
    const actionBuffReferencesState = createOperationData(step);

    executor.execute(
      step,
      {
        blackboard: new ActionBlackboard(),
        actionSourceId: 'operator',
      },
      actionBuffReferencesState,
    );
    executor.end(
      step,
      {
        blackboard: new ActionBlackboard(),
        actionSourceId: 'operator',
        pendingNextSkillId: 'native.attack1',
        detachBuffFromCurrentSkill,
        attachBuffToNextSkill,
      },
      actionBuffReferencesState,
    );

    expect(detachBuffFromCurrentSkill).toHaveBeenCalledExactlyOnceWith(handle);
    expect(attachBuffToNextSkill).toHaveBeenCalledExactlyOnceWith(handle);
    expect(finish).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'restores an action-duration Buff reference, already recycled=%s',
    recycled => {
      const reference = createTestBuffReference();
      const oldFinish = vi.fn(() => true);
      const oldHandle = { isRecycled: false, reference, finish: oldFinish, isFinished: false };
      const step = {
        kind: 'applyBuff' as const,
        parameters: {
          buffs: [{ buffId: 'branch-aura' }],
          targets: { kind: 'fixed', target: 'enemy' } as const,
          finishByAction: true,
        },
      };
      const originalState = createOperationData(step);
      const original = createExecutor({
        sourceId: 'operator',
        resolveBuffReference: saved => {
          expect(saved).toEqual(reference);
          return recycled ? undefined : oldHandle;
        },
        resolveTarget: () => ({
          ownerId: reference.ownerId,
          applyScoped: () => oldHandle,
          ...emptyBuffQueries,
        }),
      });
      original.execute(
        step,
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator',
        },
        originalState,
      );

      const restoredState = structuredClone(originalState);
      oldHandle.isFinished = recycled;
      oldHandle.isRecycled = recycled;
      const newFinish = vi.fn(() => true);
      const newHandle = { isRecycled: false, reference, finish: newFinish };
      const restored = createExecutor({
        sourceId: 'operator',
        resolveTarget: () => {
          throw new Error('restored End must resolve the saved owner identity');
        },
        resolveEventTarget: () => {
          throw new Error('old references must not require a live owner target');
        },
        resolveBuffReference: saved => {
          expect(saved).toEqual(reference);
          return recycled ? undefined : newHandle;
        },
      });

      restored.end(
        step,
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator',
        },
        restoredState,
      );

      if (recycled) expect(newFinish).not.toHaveBeenCalled();
      else expect(newFinish).toHaveBeenCalledExactlyOnceWith('other');
      expect(oldFinish).not.toHaveBeenCalled();
      expect(restoredState).toMatchObject({ active: false, references: [] });
      expect(originalState).toMatchObject({ active: true, references: [reference] });
      original.end(
        step,
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator',
        },
        originalState,
      );
      expect(originalState).toEqual(restoredState);
      expect(oldFinish).toHaveBeenCalledTimes(recycled ? 0 : 1);
    },
  );

  it('detaches and transfers the same existing Buff instance during an allowed skill transition', () => {
    const finish = vi.fn(() => true);
    const handle = {
      blackboard: new ActionBlackboard(),
      isRecycled: false,
      reference: createTestBuffReference(),
      finish,
    };
    const target = {
      ownerId: 'operator',
      ...emptyBuffQueries,
      container: {
        ...emptyBuffQueries.container,
        findFirstMatching: () => handle,
      },
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveBuffReference: reference => (reference === handle.reference ? handle : undefined),
    });
    const step = {
      kind: 'inheritBuffById' as const,
      parameters: {
        target: 'caster' as const,
        buffId: 'music-vfx',
        inheritToNextSkillIds: ['native.followup'],
        finishByAction: true,
        finishWithNextSkillIfNotInherited: true,
      },
    };
    const detachBuffFromCurrentSkill = vi.fn();
    const attachBuffToNextSkill = vi.fn();
    const actionBuffReferencesState = createOperationData(step);

    executor.execute(
      step,
      {
        blackboard: new ActionBlackboard(),
        detachBuffFromCurrentSkill,
      },
      actionBuffReferencesState,
    );
    executor.end(
      step,
      {
        blackboard: new ActionBlackboard(),
        pendingNextSkillId: 'native.followup',
        attachBuffToNextSkill,
      },
      actionBuffReferencesState,
    );

    expect(detachBuffFromCurrentSkill).toHaveBeenCalledExactlyOnceWith(handle);
    expect(attachBuffToNextSkill).toHaveBeenCalledExactlyOnceWith(handle);
    expect(finish).not.toHaveBeenCalled();
  });

  it.each([
    { nextSkillId: undefined, finishByAction: true, attach: true, finishes: true },
    { nextSkillId: 'native.other', finishByAction: true, attach: true, finishes: true },
    { nextSkillId: 'native.other', finishByAction: true, attach: false, finishes: true },
    { nextSkillId: 'native.followup', finishByAction: true, attach: false, finishes: false },
    { nextSkillId: 'native.followup', finishByAction: false, attach: true, finishes: false },
    { nextSkillId: 'native.other', finishByAction: false, attach: true, finishes: false },
  ])(
    'respects inheritance policy without attaching: %j',
    ({ nextSkillId, finishByAction, attach, finishes }) => {
      const finish = vi.fn(() => true);
      const handle = {
        blackboard: new ActionBlackboard(),
        isRecycled: false,
        reference: createTestBuffReference(),
        finish,
      };
      const target = {
        ownerId: 'operator',
        ...emptyBuffQueries,
        container: {
          ...emptyBuffQueries.container,
          findFirstMatching: () => handle,
        },
      };
      const executor = new BuffOperationExecutor({
        sourceId: 'operator',
        resolveTarget: () => target,
        resolveBuffReference: reference => (reference === handle.reference ? handle : undefined),
      });
      const step = {
        kind: 'inheritBuffById' as const,
        parameters: {
          target: 'caster' as const,
          buffId: 'music-vfx',
          inheritToNextSkillIds: ['native.followup'],
          finishByAction,
          finishWithNextSkillIfNotInherited: attach,
        },
      };
      const actionBuffReferencesState = createOperationData(step);

      executor.execute(
        step,
        {
          blackboard: new ActionBlackboard(),
          detachBuffFromCurrentSkill: () => undefined,
        },
        actionBuffReferencesState,
      );
      const attachBuffToNextSkill = vi.fn();
      executor.end(
        step,
        {
          blackboard: new ActionBlackboard(),
          ...(nextSkillId === undefined ? {} : { pendingNextSkillId: nextSkillId }),
          attachBuffToNextSkill,
        },
        actionBuffReferencesState,
      );

      expect(attachBuffToNextSkill).not.toHaveBeenCalled();
      expect(finish).toHaveBeenCalledTimes(finishes ? 1 : 0);
      if (finishes) expect(finish).toHaveBeenCalledWith('other');
      expect(actionBuffReferencesState).toMatchObject({ active: false, references: [] });
    },
  );

  it.each([
    'buff',
    'ability',
    'skillActionChild',
    'castSkill',
    'physicalCastSkill',
    'rejectedCastSkill',
    'missingCastSkill',
  ] as const)('attaches scoped Buff handles to the current %s owner', owner => {
    const child = {
      isRecycled: false,
      reference: createTestBuffReference(),
      finish: vi.fn(() => true),
    };
    const addCurrentBuffChild = vi.fn();
    const usesAttachingSkillLifetime = [
      'castSkill',
      'physicalCastSkill',
      'rejectedCastSkill',
      'missingCastSkill',
    ].includes(owner);
    const target = {
      ownerId: 'operator',
      applyScoped: () => (owner === 'rejectedCastSkill' ? null : child),
      ...emptyBuffQueries,
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });

    const execute = () =>
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'child' }],
            targets: { kind: 'fixed', target: 'caster' },
            ...(usesAttachingSkillLifetime
              ? { lifetimeOwner: 'currentCastSkill' as const }
              : { asChildBuff: true }),
          },
        },
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator',
          ...(owner === 'skillActionChild'
            ? { attachBuffToCurrentSkill: addCurrentBuffChild }
            : owner === 'castSkill'
              ? {
                  event: {
                    event: 'beforeCastSkill' as const,
                    payload: {
                      sourceId: 'operator',
                      targetId: 'operator',
                      skillId: 'current',
                      skillType: 'battleSkill' as const,
                      skillCastId: 7,
                      attachBuffToCurrentSkill: addCurrentBuffChild,
                    },
                  },
                }
              : owner === 'physicalCastSkill'
                ? {
                    event: {
                      event: 'beforeOutputPhysicalInfliction' as const,
                      payload: {
                        sourceId: 'operator',
                        targetId: 'enemy',
                        type: 'airborne' as const,
                        attachBuffToCurrentSkill: addCurrentBuffChild,
                      },
                    },
                  }
                : owner === 'buff'
                  ? { addCurrentBuffChild }
                  : { addAbilityChildBuff: addCurrentBuffChild }),
        },
      );
    if (owner === 'missingCastSkill') {
      expect(execute).toThrow(
        'currentCastSkill Buff lifetime requires a native CastSkillContext attachment port',
      );
    } else {
      expect(execute()).toBe(true);
    }
    if (owner === 'rejectedCastSkill' || owner === 'missingCastSkill') {
      expect(addCurrentBuffChild).not.toHaveBeenCalled();
    } else {
      expect(addCurrentBuffChild).toHaveBeenCalledWith(child);
    }
    expect(child.finish).not.toHaveBeenCalled();
  });

  it.each(['actionSource', 'actionOwner', 'none'] as const)(
    '当前实例结束来源独立于触发事件：%s',
    finishSource => {
      const blackboard = new ActionBlackboard();
      const reasons: string[] = [];
      const executor = new BuffOperationExecutor({
        sourceId: 'operator',
        resolveTarget: () => {
          throw new Error('finishCurrentBuff must not resolve an entity Buff container');
        },
      });

      expect(
        executor.execute(
          { kind: 'finishCurrentBuff', parameters: { reason: 'early', finishSource } },
          {
            blackboard,
            buffSourceId: 'operator',
            actionSourceId: 'action-source',
            buffOwnerId: 'buff-owner',
            ...(finishSource === 'none'
              ? {
                  skillCastInfo: {
                    skillCastId: 42,
                    originSkillId: 'own',
                    originSkillType: 'battleSkill' as const,
                    nonReturnedSpCost: 0,
                  },
                }
              : {}),
            event: createDamageActionEvent({
              skillCastId: 99,
              originSkillId: 'event',
              originSkillType: 'comboSkill',
              nonReturnedSpCost: 10,
            }),
            finishCurrentBuff: (reason, sourceId, cast) => {
              expect(sourceId).toBe(
                finishSource === 'none'
                  ? undefined
                  : finishSource === 'actionSource'
                    ? 'action-source'
                    : 'buff-owner',
              );
              expect(cast).toBeNull();
              reasons.push(reason);
              return true;
            },
          },
        ),
      ).toBe(true);
      expect(reasons).toEqual(['early']);
    },
  );

  it('finishes Buffs on the current ability entity without aliasing it to the caster', () => {
    const finished: string[][] = [];
    const entityTarget = {
      ownerId: 'abilityEntity:7',
      container: {
        ...emptyBuffContainer,
        finishMatching: (query: BuffLookupQuery) => {
          if (query.kind !== 'id') throw new Error('expected an ID match');
          finished.push([...query.buffIds]);
          return query.buffIds.length;
        },
      },
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => {
        throw new Error('current ability entity must not resolve through CombatTarget');
      },
      resolveEventTarget: () => entityTarget,
    });

    expect(
      executor.execute(
        {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'inputTarget' },
            finishSource: { kind: 'source' },
            buffIds: ['effect', 'effect-line'],
            reason: 'other',
          },
        },
        {
          blackboard: new ActionBlackboard(),
          actionInputTargets: singleTargetList({ kind: 'abilityEntity', instanceId: 7 }),
        },
      ),
    ).toBe(true);
    expect(finished).toEqual([['effect'], ['effect-line']]);
  });

  it('resolves a partial Buff finish count from the current action blackboard', () => {
    const calls: { ids: readonly string[]; count: number; reason: string }[] = [];
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => ({
        ownerId: 'operator',
        container: {
          ...emptyBuffContainer,
          finishMatching: (query, { count, reason }) => {
            if (query.kind !== 'id' || count === undefined)
              throw new Error('expected a limited id finish');
            calls.push({ ids: query.buffIds, count, reason });
            return count;
          },
        },
      }),
    });
    const blackboard = new ActionBlackboard({ layers: 1 });

    expect(
      executor.execute(
        {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'fixed', target: 'caster' },
            finishSource: { kind: 'source' },
            buffIds: ['preparation'],
            reason: 'other',
            count: numberInput({ kind: 'blackboard', key: 'layers' }),
          },
        },
        { blackboard },
      ),
    ).toBe(true);
    expect(calls).toEqual([{ ids: ['preparation'], count: 1, reason: 'other' }]);
  });

  it('resolves a partial tag Buff finish count from the current action blackboard', () => {
    const calls: { tags: readonly GameplayTag[]; count: number; reason: string }[] = [];
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => ({
        ownerId: 'enemy',
        container: {
          ...emptyBuffContainer,
          finishMatching: (query, { count, reason }) => {
            if (query.kind !== 'tag' || count === undefined)
              throw new Error('expected a limited tag finish');
            calls.push({ tags: query.buffTags, count, reason });
            return count;
          },
        },
      }),
    });
    const tag = 'buff/status/fire';

    expect(
      executor.execute(
        {
          kind: 'finishBuffsByTag',
          parameters: {
            targets: { kind: 'fixed', target: 'enemy' },
            finishSource: { kind: 'source' },
            tagQueryType: 'hasAny',
            buffTags: [tag],
            reason: 'early',
            count: { kind: 'constant', value: 1 },
          },
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
    expect(calls).toEqual([{ tags: [tag], count: 1, reason: 'early' }]);
  });

  it('writes a matching Buff stack count to the action blackboard', () => {
    const blackboard = new ActionBlackboard();
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => ({
        ownerId: 'enemy',
        container: {
          ...emptyBuffContainer,
          countMatching: query => (query.kind === 'id' ? 3 : 2),
        },
      }),
    });

    expect(
      executor.execute(
        {
          kind: 'readBuffStackCount',
          parameters: {
            target: 'enemy',
            outputKey: 'inflictCnt',
            query: {
              kind: 'tag',
              tagQueryType: 'hasAny',
              buffTags: ['buff/status/conduct'],
            },
          },
        },
        { blackboard },
      ),
    ).toBe(true);
    expect(blackboard.getNumber('inflictCnt')).toBe(2);
  });

  it('writes the executing Buff enhance count for an environment query', () => {
    const blackboard = new ActionBlackboard({ count: 0 });
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => {
        throw new Error('environment query must not resolve a target container');
      },
    });

    expect(
      executor.execute(
        {
          kind: 'readBuffStackCount',
          parameters: {
            target: 'caster',
            outputKey: 'count',
            query: { kind: 'environment' },
          },
        },
        { blackboard, getCurrentBuffEnhanceCount: () => 4 },
      ),
    ).toBe(true);
    expect(blackboard.getNumber('count')).toBe(4);
  });

  it('时长修改只查询首个目标；空查询不修改任何 Buff', () => {
    const first = new CombatBuffContainer('first', new CombatAttributeSet());
    const second = new CombatBuffContainer('second', new CombatAttributeSet());
    const one = first.add(
      { id: 'timed', stackingType: 'unlimited', durationSeconds: 9 },
      'source',
    )!;
    const two = second.add(
      { id: 'timed', stackingType: 'unlimited', durationSeconds: 9 },
      'source',
    )!;
    const targets = new Map(
      [first, second].map(container => [
        container.ownerId,
        new BuffDefinitionOperationTarget(container, { get: () => undefined }),
      ]),
    );
    let empty = false;
    let spatialFirst = false;
    const executor = new BuffOperationExecutor({
      sourceId: 'first',
      queryTargets: () =>
        empty
          ? []
          : spatialFirst
            ? [
                { kind: 'spatialPoint', pointId: 1 },
                { kind: 'operator', operatorId: 'second' },
              ]
            : [
                { kind: 'operator', operatorId: 'first' },
                { kind: 'operator', operatorId: 'second' },
              ],
      resolveEventTarget: id => targets.get(id)!,
      resolveTarget: () => {
        throw new Error('unexpected fixed target');
      },
    });
    const step = {
      kind: 'setBuffRemainingDuration' as const,
      parameters: {
        target: { kind: 'characterTeam' as const, excludeOwner: false },
        query: { kind: 'id' as const, buffIds: ['timed'] },
        operation: 'assign' as const,
        value: { kind: 'constant' as const, value: 3 },
      },
    };
    executor.execute(step, { blackboard: new ActionBlackboard() });
    expect(one.remainingDuration).toBe(3);
    expect(two.remainingDuration).toBe(9);
    empty = true;
    expect(executor.execute(step, { blackboard: new ActionBlackboard() })).toBe(true);
    empty = false;
    spatialFirst = true;
    expect(() =>
      executor.execute(
        {
          ...step,
          parameters: {
            ...step.parameters,
            value: numberInput({ kind: 'blackboard', key: 'missing' }),
          },
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toThrow("action blackboard value 'missing' is missing");
    expect(two.remainingDuration).toBe(9);
    executor.execute(
      { ...step, parameters: { ...step.parameters, value: { kind: 'constant', value: 7 } } },
      { blackboard: new ActionBlackboard() },
    );
    expect(one.remainingDuration).toBe(3);
    expect(two.remainingDuration).toBe(7);
  });

  it('uses container order for lifetime reads and preserves the native write tolerance', () => {
    const container = new CombatBuffContainer('operator', new CombatAttributeSet());
    const target = new BuffDefinitionOperationTarget(container, {
      get: () => undefined,
    });
    for (const [id, durationSeconds] of [
      ['first', 9],
      ['second', 3],
      ['infinite', undefined],
    ] as const)
      container.add({ id, stackingType: 'unlimited', durationSeconds }, 'source');
    const blackboard = new ActionBlackboard();
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      queryTargets: () => [
        { kind: 'spatialPoint', pointId: 1 },
        { kind: 'operator', operatorId: 'operator' },
      ],
      resolveEventTarget: () => target,
      resolveTarget: () => target,
    });
    const step = {
      kind: 'readBuffRemainingDuration' as const,
      parameters: {
        target: { kind: 'context' as const, key: 'src' },
        query: { kind: 'id' as const, buffIds: ['second', 'first', 'infinite'] },
        outputKey: 'remaining',
      },
    };
    expect(executor.execute(step, { blackboard })).toBe(true);
    expect(blackboard.getNumber('remaining')).toBe(3);
    blackboard.assignDynamicUnconditionally('remaining', 3.000001);
    executor.execute(step, { blackboard });
    expect(blackboard.getNumber('remaining')).toBe(3.000001);
    expect(
      executor.execute(
        {
          ...step,
          parameters: { ...step.parameters, query: { kind: 'id', buffIds: ['missing'] } },
        },
        { blackboard },
      ),
    ).toBe(true);
    expect(blackboard.getNumber('remaining')).toBe(0);
  });

  it('reads the selected environment Buff and clears a previous finite result for infinity', () => {
    const blackboard = new ActionBlackboard();
    const target = new BuffDefinitionOperationTarget(
      new CombatBuffContainer('operator', new CombatAttributeSet()),
      {
        get: () => undefined,
      },
    );
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      queryTargets: () => [{ kind: 'operator', operatorId: 'operator' }],
      resolveEventTarget: () => target,
      resolveTarget: () => {
        throw new Error('unexpected fixed target');
      },
    });
    const step = {
      kind: 'readBuffRemainingDuration' as const,
      parameters: {
        target: { kind: 'owner' as const },
        query: { kind: 'environment' as const },
        outputKey: 'duration_dynamic',
      },
    };
    const context = { blackboard, buffOwnerId: 'operator' };
    expect(executor.execute(step, { ...context, getCurrentBuffRemainingDuration: () => 7.5 })).toBe(
      true,
    );
    expect(blackboard.getNumber('duration_dynamic')).toBe(7.5);
    executor.execute(step, { ...context, getCurrentBuffRemainingDuration: () => null });
    expect(blackboard.getNumber('duration_dynamic')).toBe(0);
  });

  it('assigns, adds, and multiplies the executing finite Buff remaining duration', () => {
    const blackboard = new ActionBlackboard({ duration_dynamic: 6 });
    let remaining: number | null = 10;
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => {
        throw new Error('current Buff duration mutation must not resolve a target container');
      },
    });
    const execute = (operation: 'assign' | 'add' | 'multiply', value: number) =>
      executor.execute(
        {
          kind: 'setCurrentBuffRemainingDuration',
          parameters: { operation, value: { kind: 'constant', value } },
        },
        {
          blackboard,
          getCurrentBuffRemainingDuration: () => remaining,
          setCurrentBuffRemainingDuration: value => {
            remaining = value;
          },
        },
      );

    expect(execute('assign', 6)).toBe(true);
    expect(remaining).toBe(6);
    execute('add', 2);
    expect(remaining).toBe(8);
    execute('multiply', 0.5);
    expect(remaining).toBe(4);
    execute('assign', -1);
    expect(remaining).toBe(0);
  });

  it('按 ID 和标签修改所有匹配有限寿命 Buff，不改无限寿命和其他 Buff', () => {
    const container = new TestBuffTarget('operator', new CombatAttributeSet());
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      queryTargets: () => [{ kind: 'operator', operatorId: 'operator' }],
      resolveEventTarget: () => container,
      resolveTarget: () => container,
    });
    function setRemainingDuration(
      query: BuffLookupQuery,
      operation: 'assign' | 'multiply',
      value: number,
    ) {
      executor.execute(
        {
          kind: 'setBuffRemainingDuration',
          parameters: {
            target: { kind: 'characterTeam', excludeOwner: false },
            query,
            operation,
            value: { kind: 'constant', value },
          },
        },
        { blackboard: new ActionBlackboard() },
      );
    }
    const first = container.add(
      { id: 'cold', stackingType: 'unlimited', durationSeconds: 10, applyTags: ['cold'] },
      'source',
    )!;
    const second = container.add(
      { id: 'cold', stackingType: 'unlimited', durationSeconds: 5, applyTags: ['cold'] },
      'source',
    )!;
    const infinite = container.add(
      { id: 'cold', stackingType: 'unlimited', applyTags: ['cold'] },
      'source',
    )!;
    const other = container.add(
      { id: 'other', stackingType: 'unique', durationSeconds: 4 },
      'source',
    )!;
    setRemainingDuration({ kind: 'id', buffIds: ['cold'] }, 'assign', 20);
    expect([
      first.remainingDuration,
      second.remainingDuration,
      infinite.remainingDuration,
      other.remainingDuration,
    ]).toEqual([20, 20, null, 4]);
    setRemainingDuration(
      { kind: 'tag', buffTags: ['cold'], tagQueryType: 'hasAny' },
      'multiply',
      0.5,
    );
    expect([
      first.remainingDuration,
      second.remainingDuration,
      infinite.remainingDuration,
      other.remainingDuration,
    ]).toEqual([10, 10, null, 4]);
  });
  it.each(['enhance', 'instance'] as const)(
    '逐个读取重复的 Buff ID 写入 %s 数量，条件判断只匹配同一实例一次',
    countType => {
      const blackboard = new ActionBlackboard();
      const target = new TestBuffTarget<never>('enemy', new CombatAttributeSet<never>());
      target.add({ id: 'enhanced', stackingType: 'enhance', maxStackCount: 3 }, 'operator');
      const executor = new BuffOperationExecutor({
        sourceId: 'operator',
        resolveTarget: () => target,
      });
      const query = { kind: 'id', buffIds: ['enhanced', 'enhanced'] } as const;
      expect(target.countMatching(query, countType)).toBe(1);
      expect(
        executor.execute(
          {
            kind: 'readBuffStackCount',
            parameters: { target: 'enemy', outputKey: 'n', query, countType },
          },
          { blackboard },
        ),
      ).toBe(true);
      expect(blackboard.getNumber('n')).toBe(2);
    },
  );

  it.each(['tag', 'id'] as const)(
    'writes %s Buff instance count only for the explicit DSL instance mode (not native BuffCount)',
    queryKind => {
      const blackboard = new ActionBlackboard();
      const executor = new BuffOperationExecutor({
        sourceId: 'operator',
        resolveTarget: () => ({
          ownerId: 'enemy',
          container: {
            ...emptyBuffContainer,
            countMatching: (_, mode) => (mode === 'instance' ? 2 : 4),
          },
        }),
      });

      expect(
        executor.execute(
          {
            kind: 'readBuffStackCount',
            parameters: {
              target: 'enemy',
              outputKey: 'buffCnt',
              countType: 'instance',
              query:
                queryKind === 'id'
                  ? { kind: 'id', buffIds: ['buff:sample'] }
                  : {
                      kind: 'tag',
                      tagQueryType: 'hasAny',
                      buffTags: ['buff/status/fracture'],
                    },
            },
          },
          { blackboard },
        ),
      ).toBe(true);
      expect(blackboard.getNumber('buffCnt')).toBe(2);
    },
  );

  it('resolves action-blackboard assignments before applying a index buff', () => {
    const applied: unknown[] = [];
    const target = {
      ownerId: 'caster',
      apply: (request: unknown) => {
        applied.push(request);
        return true;
      },
      ...emptyBuffQueries,
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });
    const blackboard = new ActionBlackboard({ rate: 4 });
    blackboard.setArtsIntensityFactor('rate', { multiplier: 2 });

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [
              {
                buffId: 'ultimate-base',
                blackboardAssignments: {
                  duration: { kind: 'constant', value: 25 },
                  comboRate: numberInput({ kind: 'blackboard', key: 'rate' }),
                },
                stringBlackboardAssignments: {
                  child_buff_id: 'buff:icon',
                },
              },
            ],
            targets: { kind: 'fixed', target: 'caster' },
          },
        },
        { blackboard, actionSourceId: 'operator' },
      ),
    ).toBe(true);
    expect(applied).toEqual([
      {
        buffId: 'ultimate-base',
        definitionOwnerId: 'operator',
        sourceId: 'operator',
        blackboardValues: { duration: 25, comboRate: 4, child_buff_id: 'buff:icon' },
        blackboardArtsIntensityFactors: { comboRate: { multiplier: 2 } },
      },
    ]);

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'external-event-buff' }],
            targets: { kind: 'fixed', target: 'caster' },
            inheritSourceSkillCastInfo: true,
          },
        },
        { blackboard: new ActionBlackboard(), actionSourceId: 'operator' },
      ),
    ).toBe(true);
    expect(applied[1]).toEqual({
      buffId: 'external-event-buff',
      definitionOwnerId: 'operator',
      sourceId: 'operator',
      blackboardValues: {},
    });
  });

  it('resolves an id-only application from the operator Buff blueprint table', () => {
    const applied: unknown[] = [];
    const definition = {
      stackingType: 'refresh' as const,
      priority: 0,
      maxStackCount: 1,
    };
    const target = {
      ownerId: 'caster',
      apply: (request: unknown) => {
        applied.push(request);
        return true;
      },
      ...emptyBuffQueries,
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveBuffDefinition: buffId => (buffId === 'operator-mark' ? definition : undefined),
    });

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'operator-mark' }],
            targets: { kind: 'fixed', target: 'caster' },
          },
        },
        { blackboard: new ActionBlackboard(), actionSourceId: 'operator' },
      ),
    ).toBe(true);
    expect(applied).toEqual([
      {
        buffId: 'operator-mark',
        definition,
        definitionOwnerId: 'operator',
        sourceId: 'operator',
        blackboardValues: {},
      },
    ]);
  });

  it('resolves a lifecycle child Buff and query against the current Buff owner', () => {
    const applied: unknown[] = [];
    const owner = {
      ownerId: 'operator-b',
      apply: (request: unknown) => {
        applied.push(request);
        return true;
      },
      container: { ...emptyBuffContainer, countMatching: () => 3 },
    };
    const executor = createExecutor({
      sourceId: 'operator-a',
      resolveTarget: () => owner,
      resolveEventTarget: targetId => {
        expect(targetId).toBe('operator-b');
        return owner;
      },
    });
    const context = {
      blackboard: new ActionBlackboard({ count: 0 }),
      buffOwnerId: 'operator-b',
      actionOwnerId: 'operator-b',
      actionSourceId: 'operator-a',
    };

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: { buffs: [{ buffId: 'owner-child' }], targets: { kind: 'owner' } },
        },
        context,
      ),
    ).toBe(true);
    expect(
      executor.execute(
        {
          kind: 'readBuffStackCount',
          parameters: {
            target: 'buffOwner',
            outputKey: 'count',
            query: { kind: 'id', buffIds: ['owner-child'] },
          },
        },
        context,
      ),
    ).toBe(true);
    expect(applied).toEqual([
      expect.objectContaining({ buffId: 'owner-child', sourceId: 'operator-a' }),
    ]);
    expect(context.blackboard.getNumber('count')).toBe(3);
  });

  it('resolves an operator-healed semantic event target for Buff application', () => {
    const applied: unknown[] = [];
    const target = {
      ownerId: 'operator-b',
      apply: (request: unknown) => {
        applied.push(request);
        return true;
      },
      ...emptyBuffQueries,
    };
    const executor = createExecutor({
      sourceId: 'operator-a',
      resolveTarget: () => target,
      resolveEventTarget: targetId => {
        expect(targetId).toBe('operator-b');
        return target;
      },
    });

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'healing-trigger-buff' }],
            targets: { kind: 'inputTarget' },
          },
        },
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator-a',
          actionInputTargets: singleTargetList({ kind: 'operator', operatorId: 'operator-b' }),
          event: {
            event: 'receiveHeal' as const,
            payload: {
              sourceId: 'operator-a',
              targetId: 'operator-b',
              requestedHealing: 100,
              actualHealing: 0,
              overhealing: 100,
              tags: ['Test/Tag1'],
            },
          },
        },
      ),
    ).toBe(true);
    expect(applied).toEqual([
      expect.objectContaining({ buffId: 'healing-trigger-buff', sourceId: 'operator-a' }),
    ]);
  });

  it.each([false, true])(
    'uses explicit ActionSource independently of a live event (%s)',
    liveEvent => {
      const applied: unknown[] = [];
      const source = {
        ownerId: 'operator-b',
        apply: (request: unknown) => {
          applied.push(request);
          return true;
        },
        ...emptyBuffQueries,
      };
      const executor = createExecutor({
        sourceId: 'operator-a',
        resolveTarget: () => source,
        resolveEventTarget: id => {
          expect(id).toBe('operator-b');
          return source;
        },
      });

      expect(
        executor.execute(
          {
            kind: 'applyBuff',
            parameters: {
              buffs: [{ buffId: 'event-source-buff' }],
              targets: { kind: 'source' },
              source: { kind: 'source' },
            },
          },
          {
            blackboard: new ActionBlackboard(),
            actionSourceId: 'operator-b',
            ...(liveEvent
              ? {
                  event: {
                    event: 'beforeCastSkill' as const,
                    payload: {
                      sourceId: 'event-source',
                      targetId: 'event-target',
                      skillType: 'battleSkill' as const,
                      skillId: 'skill',
                      skillCastId: 7,
                    },
                  },
                }
              : {}),
          },
        ),
      ).toBe(true);
      expect(applied).toEqual([
        expect.objectContaining({ buffId: 'event-source-buff', sourceId: 'operator-b' }),
      ]);
    },
  );

  it('uses the current Buff source for ActionSource during lifecycle sequences without an event', () => {
    const applied: unknown[] = [];
    const owner = {
      ownerId: 'operator-owner',
      apply: (request: unknown) => {
        applied.push(request);
        return true;
      },
      ...emptyBuffQueries,
    };
    const source = { ...owner, ownerId: 'operator-source' };
    const executor = createExecutor({
      sourceId: 'operator-owner',
      resolveTarget: () => owner,
      resolveEventTarget: id => (id === source.ownerId ? source : owner),
    });

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'lifecycle-child' }],
            targets: { kind: 'owner' },
            source: { kind: 'source' },
          },
        },
        {
          blackboard: new ActionBlackboard(),
          buffOwnerId: owner.ownerId,
          buffSourceId: source.ownerId,
          actionOwnerId: owner.ownerId,
          actionSourceId: source.ownerId,
        },
      ),
    ).toBe(true);
    expect(applied).toEqual([
      expect.objectContaining({ buffId: 'lifecycle-child', sourceId: source.ownerId }),
    ]);
  });

  it('reads a numeric value from the consumed Buff instance', () => {
    const target = {
      ownerId: 'operator',
      ...emptyBuffQueries,
    };
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });
    const blackboard = new ActionBlackboard({ addstack: 1 });
    const buff = createEventBuff({ count: 3 });
    const factor = { multiplier: 3, intensity: 200, baseValue: 1, unitEnhancementFactor: true };
    buff.blackboard.setArtsIntensityFactor('count', factor);
    expect(
      executor.execute(
        {
          kind: 'readEventBuffBlackboard',
          parameters: { desiredKey: 'count', outputKey: 'addstack' },
        },
        {
          blackboard,
          actionInputTargets: singleTargetList({ kind: 'enemy', enemyId: 'enemy' }),
          event: {
            event: 'buffConsumed' as const,
            payload: {
              buff,
              sourceId: 'operator',
              targetId: 'enemy',
              buffId: 'buff:conduct',
              layers: 3,
              buffTags: ['Skill/Character/Common/SpellStatus/Conduct'],
              blackboardValues: { count: 3 },
            },
          },
        },
      ),
    ).toBe(true);
    expect(blackboard.getArtsIntensityFactor('addstack')).toEqual(factor);
    expect(blackboard.getNumber('addstack')).toBe(3);
  });

  it('uses an explicitly selected entity as the Buff source', () => {
    const applied: unknown[] = [];
    const targets = {
      caster: {
        ownerId: 'operator',
        ...emptyBuffQueries,
      },
      enemy: {
        ownerId: 'enemy',
        apply: (request: unknown) => {
          applied.push(request);
          return true;
        },
        ...emptyBuffQueries,
      },
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: target => {
        if (target === 'controlledOperator') throw new Error('unexpected control query');
        return targets[target];
      },
    });

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'mark' }],
            targets: { kind: 'fixed', target: 'enemy' },
            source: { kind: 'fixed', target: 'enemy' },
          },
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
    expect(applied).toEqual([
      {
        buffId: 'mark',
        definitionOwnerId: 'operator',
        sourceId: 'enemy',
        blackboardValues: {},
      },
    ]);
  });

  it('uses the current ability entity handle as the Buff source', () => {
    const applied: unknown[] = [];
    const target = {
      ownerId: 'enemy-1',
      apply: (request: unknown) => {
        applied.push(request);
        return true;
      },
      ...emptyBuffQueries,
    };
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });

    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            buffs: [{ buffId: 'entity-sourced-mark' }],
            targets: { kind: 'fixed', target: 'enemy' },
            source: { kind: 'inputTarget' },
          },
        },
        {
          blackboard: new ActionBlackboard(),
          actionInputTargets: singleTargetList({ kind: 'abilityEntity', instanceId: 7 }),
        },
      ),
    ).toBe(true);
    expect(applied).toEqual([expect.objectContaining({ sourceId: 'ability-entity:7' })]);
  });

  it('延时 Buff 保存发起动作的黑板，显式赋值覆盖同名快照', () => {
    const captured: BuffApplicationRequest[] = [];
    const target = Object.assign(new TestBuffTarget('operator', new CombatAttributeSet()), {
      apply: (request: BuffApplicationRequest) => {
        captured.push(request);
        return true;
      },
    });
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });
    const blackboard = new ActionBlackboard({ atk_scale: 2, label: 'skill' });
    blackboard.setArtsIntensityFactor('atk_scale', { multiplier: 1.5 });
    executor.execute(
      {
        kind: 'applyBuff',
        parameters: {
          targets: { kind: 'fixed', target: 'enemy' },
          source: { kind: 'fixed', target: 'enemy' },
          buffs: [{ buffId: 'delayed', stringBlackboardAssignments: { label: 'override' } }],
          delayedTriggerInputKey: 'delayed_input',
        },
      },
      { blackboard, actionInputTargets: singleTargetList({ kind: 'enemy', enemyId: 'original' }) },
    );
    blackboard.assignDynamic('atk_scale', 0);
    expect(captured[0]).toMatchObject({
      blackboardValues: { atk_scale: 2, label: 'override' },
      blackboardArtsIntensityFactors: { atk_scale: { multiplier: 1.5 } },
    });
    expect(captured[0]?.inheritedTargetGroups?.groups.get('delayed_input')).toEqual([
      { kind: 'enemy', enemyId: 'original' },
    ]);
  });

  it('按目标、次数、Buff 条目顺序施加，每项动态读取而次数只读取一次', () => {
    const blackboard = new ActionBlackboard({ count: 1.5, value: 0 });
    const targetContext = new RuntimeTargetContext();
    targetContext.set('source', [{ kind: 'operator', operatorId: 'original' }]);
    const sources: string[] = [];
    const captured: BuffApplicationRequest[] = [];
    const applied: { target: string; id: string; value: number }[] = [];
    const makeTarget = (id: string) =>
      Object.assign(new TestBuffTarget(id, new CombatAttributeSet()), {
        apply: (request: BuffApplicationRequest) => {
          sources.push(request.sourceId);
          captured.push(request);
          applied.push({
            target: id,
            id: request.buffId,
            value: request.blackboardValues.value as number,
          });
          blackboard.assignDynamic('value', applied.length);
          blackboard.assignDynamic('count', 0);
          targetContext.set('source', [{ kind: 'operator', operatorId: 'changed' }]);
          return false; // 单项添加失败不截断其余条目或次数。
        },
      });
    const first = makeTarget('first'),
      second = makeTarget('second');
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => first,
      queryTargets: (query, context) =>
        query.kind === 'context'
          ? (context.targetContext!.getOptional(query.key) ?? [])
          : [
              { kind: 'operator', operatorId: 'first' },
              { kind: 'operator', operatorId: 'second' },
            ],
      resolveEventTarget: id => (id === 'first' ? first : second),
    });
    expect(
      executor.execute(
        {
          kind: 'applyBuff',
          parameters: {
            targets: { kind: 'characterTeam', excludeOwner: false },
            source: { kind: 'context', key: 'source' },
            passTargetGroupsToBuff: true,
            count: numberInput({ kind: 'blackboard', key: 'count' }),
            buffs: ['a', 'b'].map(buffId => ({
              buffId,
              blackboardAssignments: { value: numberInput({ kind: 'blackboard', key: 'value' }) },
            })),
          },
        },
        { blackboard, targetContext },
      ),
    ).toBe(true);
    expect(applied).toEqual([
      { target: 'first', id: 'a', value: 0 },
      { target: 'first', id: 'b', value: 1 },
      { target: 'first', id: 'a', value: 2 },
      { target: 'first', id: 'b', value: 3 },
      { target: 'second', id: 'a', value: 4 },
      { target: 'second', id: 'b', value: 5 },
      { target: 'second', id: 'a', value: 6 },
      { target: 'second', id: 'b', value: 7 },
    ]);
    expect(sources).toEqual([
      'original',
      'original',
      'original',
      'original',
      'changed',
      'changed',
      'changed',
      'changed',
    ]);
    // 动作传递环境，由 Buff 创建边沿复制，不能提前冻结后续同步回调的写入。
    expect(
      captured.every(request => request.inheritedTargetGroups === targetContext.runtimeState),
    ).toBe(true);
  });

  it('compares matching buff enhance stacks with the native tolerance', () => {
    const path = 'buff/status/conduct';
    const target = new TestBuffTarget('enemy', new CombatAttributeSet());
    const definition = {
      id: 'conduct',
      stackingType: 'enhance' as const,
      maxStackCount: 4,
      applyTags: [path],
    };
    target.add(definition, 'operator');
    target.add(definition, 'operator');
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveEventTarget: id => {
        expect(id).toBe('enemy');
        return target;
      },
    });
    const condition = {
      kind: 'buffStackCompare' as const,
      target: { kind: 'owner' as const },
      compareZeroWhenTargetMissing: false,
      tagQueryType: 'hasAny' as const,
      buffTags: [path],
      operator: 'greaterOrEqual' as const,
      value: { kind: 'constant' as const, value: 2.000009 },
    };
    const context = {
      blackboard: new ActionBlackboard({ threshold: 2.000011 }),
      buffOwnerId: 'enemy',
      actionOwnerId: 'enemy',
    };

    expect(executor.evaluate(condition, context)).toBe(true);
    expect(
      executor.evaluate(
        { ...condition, value: numberInput({ kind: 'blackboard', key: 'threshold' }) },
        context,
      ),
    ).toBe(false);
  });

  it('routes Buff counts and tag consumption through the native part Buff source', () => {
    const body = new TestBuffTarget('enemy', new CombatAttributeSet());
    const part = new TestBuffTarget('ability-entity:7', new CombatAttributeSet());
    body.add(
      { id: 'infliction', stackingType: 'enhance', maxStackCount: 4, applyTags: ['natural'] },
      'operator',
    );
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => body,
      queryTargets: () => [
        { kind: 'spatialPoint', pointId: 1 },
        { kind: 'abilityEntity', instanceId: 7 },
      ],
      resolvePartBuffSource: selected => {
        expect(selected).toEqual({ kind: 'abilityEntity', instanceId: 7 });
        return { kind: 'enemy', enemyId: 'enemy' };
      },
      resolveCurrentAbilityEntityTarget: () => part,
      resolveEventTarget: () => body,
    });
    const context = { blackboard: new ActionBlackboard() };
    const comparison = {
      target: { kind: 'inputTarget' as const },
      compareZeroWhenTargetMissing: false,
      operator: 'equal' as const,
      value: { kind: 'constant' as const, value: 1 },
    };
    expect(
      executor.evaluate(
        { ...comparison, kind: 'buffStackCompare', buffTags: ['natural'], tagQueryType: 'hasAny' },
        context,
      ),
    ).toBe(true);
    expect(
      executor.evaluate(
        {
          ...comparison,
          kind: 'buffTagIdCountCompare',
          buffTags: ['natural'],
          tagQueryType: 'hasAny',
        },
        context,
      ),
    ).toBe(true);
    expect(
      executor.evaluate(
        { ...comparison, kind: 'buffIdStackCompare', buffIds: ['infliction'] },
        context,
      ),
    ).toBe(true);
    expect(
      executor.execute(
        {
          kind: 'finishBuffsByTag',
          parameters: {
            targets: { kind: 'inputTarget' },
            finishSource: { kind: 'source' },
            buffTags: ['natural'],
            tagQueryType: 'hasAny',
            reason: 'early',
            count: { kind: 'constant', value: 1 },
          },
        },
        context,
      ),
    ).toBe(true);
    expect(
      executor.evaluate(
        { ...comparison, kind: 'buffStackCompare', buffTags: ['natural'], tagQueryType: 'hasAny' },
        context,
      ),
    ).toBe(false);
  });

  it('counts distinct matching Buff definition IDs instead of instances or enhance stacks', () => {
    const path = 'buff/status/corrosion';
    const target = new TestBuffTarget('enemy', new CombatAttributeSet());
    const enhanced = {
      id: 'corrosion-a',
      stackingType: 'enhance' as const,
      maxStackCount: 4,
      applyTags: [path],
    };
    const duplicate = {
      id: 'corrosion-b',
      stackingType: 'unlimited' as const,
      applyTags: [path],
    };
    target.add(enhanced, 'operator');
    target.add(enhanced, 'operator');
    target.add(duplicate, 'operator');
    target.add(duplicate, 'operator');
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveEventTarget: () => target,
    });
    const context = {
      blackboard: new ActionBlackboard(),
      buffOwnerId: 'enemy',
      actionOwnerId: 'enemy',
    };

    expect(target.countMatching({ kind: 'tag', buffTags: [path], tagQueryType: 'hasAny' })).toBe(4);
    expect(
      target.countMatching({ kind: 'tag', buffTags: [path], tagQueryType: 'hasAny' }, 'instance'),
    ).toBe(3);
    expect(
      executor.evaluate(
        {
          kind: 'buffTagIdCountCompare',
          target: { kind: 'owner' },
          compareZeroWhenTargetMissing: false,
          tagQueryType: 'hasAny',
          buffTags: [path],
          operator: 'equal',
          value: { kind: 'constant', value: 2 },
        },
        context,
      ),
    ).toBe(true);
  });

  it('queries entity tags, including applyTags registered by enabled Buffs', () => {
    const parentPath = 'combat/state/special';
    const childPath = 'combat/state/special/enhanced';
    const classificationPath = 'buff/classification/enhancement';
    const target = new TestBuffTarget('operator', new CombatAttributeSet());
    target.add(
      {
        id: 'enhanced-state',
        stackingType: 'unlimited',
        applyTags: [classificationPath],
      },
      'operator',
    );
    target.addEntityTags([childPath]);
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      queryTargets: (query, context) =>
        resolveDirectActionTargets(query, context, 'operator') ?? [],
      resolveEventTarget: () => target,
    });
    const condition = {
      kind: 'entityTagMatch' as const,
      target: { kind: 'owner' as const },
      tagQueryType: 'hasAny' as const,
      tags: [parentPath],
    };

    expect(
      executor.evaluate(condition, {
        blackboard: new ActionBlackboard(),
        actionOwnerId: 'operator',
      }),
    ).toBe(true);
    expect(
      executor.evaluate(
        {
          ...condition,
          tags: [classificationPath],
        },
        { blackboard: new ActionBlackboard(), actionOwnerId: 'operator' },
      ),
    ).toBe(true);
    const targetContext = new RuntimeTargetContext();
    const groupCondition = {
      kind: 'entityTagMatch' as const,
      target: { kind: 'context' as const, key: 'group' },
      tagQueryType: 'hasAny' as const,
      tags: [parentPath],
    };
    const context = { blackboard: new ActionBlackboard(), targetContext };
    expect(executor.evaluate(groupCondition, context)).toBe(false);
    targetContext.set('group', [{ kind: 'operator', operatorId: 'operator' }]);
    expect(executor.evaluate(groupCondition, context)).toBe(true);
    const untagged = new TestBuffTarget('enemy', new CombatAttributeSet());
    const grouped = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      queryTargets: (query, context) =>
        resolveDirectActionTargets(query, context, 'operator') ?? [],
      resolveEventTarget: id => (id === 'enemy' ? untagged : target),
    });
    targetContext.set('group', [
      { kind: 'operator', operatorId: 'operator' },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);
    expect(grouped.evaluate(groupCondition, context)).toBe(false);
    untagged.addEntityTags([childPath]);
    expect(grouped.evaluate(groupCondition, context)).toBe(true);
    target.removeEntityTags([childPath]);
    expect(
      executor.evaluate(condition, {
        blackboard: new ActionBlackboard(),
        actionOwnerId: 'operator',
      }),
    ).toBe(false);
  });

  it('普通标签条件读取部位的 Buff 归属，CheckPartTagMatch 仍只检查部位', () => {
    const tag = 'Test/BatTarget';
    const body = new TestBuffTarget('enemy', new CombatAttributeSet());
    const part = new TestBuffTarget('ability-entity:1', new CombatAttributeSet());
    body.addEntityTags([tag]);
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => body,
      queryTargets: () => [{ kind: 'abilityEntity', instanceId: 1 }],
      resolvePartBuffSource: () => ({ kind: 'enemy', enemyId: 'enemy' }),
      resolveEventTarget: () => body,
      resolveCurrentAbilityEntityTarget: () => part,
    });
    const condition = {
      kind: 'entityTagMatch' as const,
      target: { kind: 'inputTarget' as const },
      tagQueryType: 'hasAny' as const,
      tags: [tag],
    };
    const context = { blackboard: new ActionBlackboard() };
    expect(executor.evaluate(condition, context)).toBe(true);
    expect(executor.evaluate({ ...condition, checkPartTags: true }, context)).toBe(false);
    part.addEntityTags([tag]);
    expect(executor.evaluate({ ...condition, checkPartTags: true }, context)).toBe(true);
  });

  it('延迟目标组里的能力实体已回收时，标签条件不再读取它的 Buff 容器', () => {
    const tag = 'Test/ActiveEntity';
    const target = new TestBuffTarget('ability-entity:18', new CombatAttributeSet());
    target.addEntityTags([tag]);
    let active = false;
    let mixed = false;
    const resolve = vi.fn(() => target);
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      queryTargets: () => [
        ...(mixed ? [{ kind: 'abilityEntity' as const, instanceId: 19 }] : []),
        { kind: 'abilityEntity', instanceId: 18 },
      ],
      isEntityAvailable: ref => active || (ref.kind === 'abilityEntity' && ref.instanceId === 19),
      resolveCurrentAbilityEntityTarget: resolve,
    });
    const condition = {
      kind: 'entityTagMatch' as const,
      target: { kind: 'inputTarget' as const },
      tagQueryType: 'hasAny' as const,
      tags: [tag],
    };
    const context = { blackboard: new ActionBlackboard() };

    expect(executor.evaluate(condition, context)).toBe(false);
    expect(resolve).not.toHaveBeenCalled();
    active = true;
    expect(executor.evaluate(condition, context)).toBe(true);
    expect(resolve).toHaveBeenCalledOnce();
    active = false;
    mixed = true;
    expect(executor.evaluate(condition, context)).toBe(true);
  });

  it('reads the first matching active buff and writes its value to the action blackboard', () => {
    const path = 'buff/status/conduct';
    const target = new TestBuffTarget('enemy', new CombatAttributeSet());
    target.add(
      {
        id: 'first',
        stackingType: 'unlimited',
        applyTags: [path],
        blackboard: { count: 4 },
      },
      'operator',
    );
    target.add(
      {
        id: 'second',
        stackingType: 'unlimited',
        applyTags: [path],
        blackboard: { count: 9 },
      },
      'operator',
    );
    const blackboard = new ActionBlackboard();
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });

    expect(
      executor.execute(
        {
          kind: 'readBuffBlackboard',
          parameters: {
            target: 'enemy',
            query: {
              kind: 'tag',
              tagQueryType: 'hasAny',
              buffTags: [path],
            },
            desiredKey: 'count',
            outputKey: 'conductCount',
          },
        },
        { blackboard },
      ),
    ).toBe(true);
    expect(blackboard.getNumber('conductCount')).toBe(4);
  });

  it('读取 Buff 黑板跟随查询的首个实际目标，部位回到主体，空查询不回退首敌', () => {
    const target = new TestBuffTarget('enemy:secondary', new CombatAttributeSet());
    target.add({ id: 'wanted', stackingType: 'unlimited', blackboard: { value: 8 } }, 'operator');
    const query = new TargetContextOperationExecutor('operator', {
      mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
      ownerSpawned: () => [],
    });
    const resolveTarget = vi.fn(() => {
      throw new Error('must not read the legacy primary enemy');
    });
    const resolveEventTarget = vi.fn((id: string) => {
      expect(id).toBe('enemy:secondary');
      return target;
    });
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget,
      resolveEventTarget,
      queryTargets: (targets, context) => query.queryTargets(targets, context),
      resolvePartBuffSource: selected =>
        selected.kind === 'abilityEntity'
          ? { kind: 'enemy', enemyId: 'enemy:secondary' }
          : selected,
    });
    const context = {
      blackboard: new ActionBlackboard({ output: 3 }),
      targetContext: new RuntimeTargetContext(),
    };
    const step = {
      kind: 'readBuffBlackboard',
      parameters: {
        target: { kind: 'context', key: 'selected' },
        query: { kind: 'id', buffIds: ['wanted'] },
        desiredKey: 'value',
        outputKey: 'output',
      },
    } as const;
    context.targetContext.set('selected', [
      { kind: 'spatialPoint', pointId: 1 },
      { kind: 'abilityEntity', instanceId: 7 },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);
    expect(executor.execute(step, context)).toBe(true);
    expect(context.blackboard.getNumber('output')).toBe(8);
    expect(resolveEventTarget).toHaveBeenCalledTimes(1);
    context.targetContext.set('selected', []);
    expect(executor.execute(step, context)).toBe(false);
    expect(context.blackboard.getNumber('output')).toBe(8);
    expect(resolveTarget).not.toHaveBeenCalled();
    const stackStep = {
      kind: 'readBuffStackCount',
      parameters: {
        target: step.parameters.target,
        query: step.parameters.query,
        outputKey: 'count',
      },
    } as const;
    context.targetContext.set('selected', [
      { kind: 'abilityEntity', instanceId: 7 },
      { kind: 'enemy', enemyId: 'enemy' },
    ]);
    expect(executor.execute(stackStep, context)).toBe(true);
    expect(context.blackboard.getNumber('count')).toBe(1);
    context.targetContext.set('selected', []);
    expect(executor.execute(stackStep, context)).toBe(true);
    expect(context.blackboard.getNumber('count')).toBe(0);
    context.targetContext.set('selected', [{ kind: 'spatialPoint', pointId: 1 }]);
    expect(executor.execute(step, context)).toBe(false);
    expect(executor.execute(stackStep, context)).toBe(true);
    expect(context.blackboard.getNumber('count')).toBe(0);
  });

  it('reads the first Buff matching an ID query', () => {
    const target = new TestBuffTarget('caster', new CombatAttributeSet());
    target.add(
      {
        id: 'other',
        stackingType: 'unlimited',
        blackboard: { value: 3 },
      },
      'operator',
    );
    target.add(
      {
        id: 'wanted',
        stackingType: 'unlimited',
        blackboard: { value: 8 },
      },
      'operator',
    );
    const blackboard = new ActionBlackboard();
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });

    expect(
      executor.execute(
        {
          kind: 'readBuffBlackboard',
          parameters: {
            target: 'caster',
            query: { kind: 'id', buffIds: ['wanted'] },
            desiredKey: 'value',
            outputKey: 'result',
          },
        },
        { blackboard },
      ),
    ).toBe(true);
    expect(blackboard.getNumber('result')).toBe(8);
  });

  it('writes zero for a missing key but fails when no buff matches', () => {
    const matchedPath = 'buff/status/conduct';
    const missingPath = 'buff/status/missing';
    const target = new TestBuffTarget('enemy', new CombatAttributeSet());
    target.add(
      {
        id: 'matched',
        stackingType: 'unlimited',
        applyTags: [matchedPath],
      },
      'operator',
    );
    const blackboard = new ActionBlackboard({ output: 7 });
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });
    const createStep = (path: string) => ({
      kind: 'readBuffBlackboard' as const,
      parameters: {
        target: 'enemy' as const,
        query: {
          kind: 'tag' as const,
          tagQueryType: 'hasAny' as const,
          buffTags: [path],
        },
        desiredKey: 'count',
        outputKey: 'output',
      },
    });

    expect(executor.execute(createStep(matchedPath), { blackboard })).toBe(true);
    expect(blackboard.getNumber('output')).toBe(0);
    blackboard.assignDynamic('output', 7);
    expect(executor.execute(createStep(missingPath), { blackboard })).toBe(false);
    expect(blackboard.getNumber('output')).toBe(7);
  });

  it('finishes every matching active buff with the configured reason', () => {
    const path = 'buff/status/conduct';
    const otherPath = 'buff/status/other';
    const target = new TestBuffTarget('enemy', new CombatAttributeSet());
    const first = target.add(
      {
        id: 'first',
        stackingType: 'unlimited',
        applyTags: [path],
      },
      'operator',
    );
    const second = target.add(
      {
        id: 'second',
        stackingType: 'unlimited',
        applyTags: [path],
      },
      'operator',
    );
    const unrelated = target.add(
      {
        id: 'unrelated',
        stackingType: 'unlimited',
        applyTags: [otherPath],
      },
      'operator',
    );
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
    });

    expect(
      executor.execute(
        {
          kind: 'finishBuffsByTag',
          parameters: {
            targets: { kind: 'fixed', target: 'enemy' },
            finishSource: { kind: 'source' },
            tagQueryType: 'hasAny',
            buffTags: [path],
            reason: 'early',
          },
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
    expect(first?.finishReason).toBe('early');
    expect(second?.finishReason).toBe('early');
    expect(unrelated?.isFinished).toBe(false);
  });

  it('按标签清除全队状态，各目标保留不匹配的 Buff', () => {
    const members = ['a', 'b'].map(id => new TestBuffTarget(id, new CombatAttributeSet()));
    const frozen = members.map(member =>
      member.add({ id: 'frozen', stackingType: 'unlimited', applyTags: ['Frozen'] }, 'a'),
    );
    const other = members[1]!.add(
      { id: 'other', stackingType: 'unlimited', applyTags: ['Other'] },
      'a',
    );
    const executor = createExecutor({
      sourceId: 'a',

      resolveTarget: () => members[0]!,
      queryTargets: () => members.map(member => ({ kind: 'operator', operatorId: member.ownerId })),
      resolveEventTarget: id => members.find(member => member.ownerId === id)!,
    });
    executor.execute(
      {
        kind: 'finishBuffsByTag',
        parameters: {
          targets: { kind: 'characterTeam', excludeOwner: false },
          finishSource: { kind: 'source' },
          tagQueryType: 'hasAny',
          buffTags: ['Frozen'],
          reason: 'other',
        },
      },
      { blackboard: new ActionBlackboard() },
    );
    expect(frozen.map(buff => buff?.isFinished)).toEqual([true, true]);
    expect(other?.isFinished).toBe(false);
  });

  it('queries and finishes caster buffs by stable Buff identity', () => {
    const caster = new TestBuffTarget('operator', new CombatAttributeSet());
    const active = caster.add(
      { id: 'sword-trigger', stackingType: 'stack', maxStackCount: 3 },
      'operator',
    );
    caster.add({ id: 'sword-trigger', stackingType: 'stack', maxStackCount: 3 }, 'operator');
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => caster,
    });

    expect(
      executor.evaluate(
        {
          kind: 'buffIdStackCompare',
          target: { kind: 'fixed', target: 'caster' },
          compareZeroWhenTargetMissing: false,
          buffIds: ['sword-trigger'],
          operator: 'greaterOrEqual',
          value: 2,
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
    expect(
      executor.evaluate(
        {
          kind: 'buffIdStackCompare',
          target: { kind: 'fixed', target: 'caster' },
          compareZeroWhenTargetMissing: false,
          buffIds: ['sword-trigger'],
          operator: 'equal',
          value: numberInput({ kind: 'blackboard', key: 'expectedStacks' }),
        },
        { blackboard: new ActionBlackboard({ expectedStacks: 2 }) },
      ),
    ).toBe(true);
    expect(
      executor.execute(
        {
          kind: 'finishBuffsById',
          parameters: {
            targets: { kind: 'fixed', target: 'caster' },
            finishSource: { kind: 'source' },
            buffIds: ['sword-trigger'],
            reason: 'other',
          },
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
    expect(active?.finishReason).toBe('other');
    expect(caster.getCountById('sword-trigger')).toBe(0);
  });

  it('limits Buff stack queries to the current inherited skill cast', () => {
    const caster = new TestBuffTarget('operator', new CombatAttributeSet());
    const skillCastInfo = {
      skillCastId: 7,
      originSkillId: 'normal',
      originSkillType: 'basicAttack' as const,
      nonReturnedSpCost: 0,
    };
    caster.add({ id: 'infliction', stackingType: 'unlimited' }, 'operator', { skillCastInfo });
    caster.add({ id: 'infliction', stackingType: 'unlimited' }, 'operator', {
      skillCastInfo: { ...skillCastInfo, skillCastId: 8 },
    });
    const executor = createExecutor({
      sourceId: 'operator',
      resolveTarget: () => caster,
    });
    const context = { blackboard: new ActionBlackboard(), skillCastInfo };

    expect(
      executor.evaluate(
        {
          kind: 'buffIdStackCompare',
          target: { kind: 'fixed', target: 'caster' },
          compareZeroWhenTargetMissing: false,
          buffIds: ['infliction'],
          sameSourceSkillCast: true,
          operator: 'equal',
          value: 1,
        },
        context,
      ),
    ).toBe(true);
    expect(
      executor.execute(
        {
          kind: 'readBuffStackCount',
          parameters: {
            target: 'caster',
            outputKey: 'count',
            query: { kind: 'id', buffIds: ['infliction'] },
            sameSourceSkillCast: true,
          },
        },
        context,
      ),
    ).toBe(true);
    expect(context.blackboard.getNumber('count')).toBe(1);
  });

  it('releases the exact Buff hold when the ranged operation ends', () => {
    const caster = new TestBuffTarget('operator', new CombatAttributeSet());
    const buff = caster.add(
      { id: 'ultimate-base', stackingType: 'unlimited', durationSeconds: 1 },
      'operator',
    )!;
    const executor = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => caster,
    });
    const operation = {
      kind: 'holdBuffsById' as const,
      parameters: { target: 'caster' as const, buffIds: ['ultimate-base'] },
    };
    const actionBuffReferencesState = createOperationData(operation);

    expect(
      executor.execute(
        operation,
        {
          blackboard: new ActionBlackboard(),
        },
        actionBuffReferencesState,
      ),
    ).toBe(true);
    expect(buff.isFinishable).toBe(false);

    executor.end(
      operation,
      {
        blackboard: new ActionBlackboard(),
      },
      actionBuffReferencesState,
    );

    expect(buff.isFinishable).toBe(true);
  });

  it('releases a restored Buff hold by saved instance references', () => {
    const reference = createTestBuffReference();
    const operation = {
      kind: 'holdBuffsById' as const,
      parameters: { target: 'caster' as const, buffIds: ['ultimate-base'] },
    };
    const originalState = createOperationData(operation);
    const original = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => ({
        ownerId: reference.ownerId,
        container: {
          ...emptyBuffContainer,
          holdByIds: () => ({ references: [reference], release: () => undefined }),
        },
      }),
    });
    original.execute(
      operation,
      {
        blackboard: new ActionBlackboard(),
      },
      originalState,
    );

    const restoredState = structuredClone(originalState);
    const released: unknown[] = [];
    const restored = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => ({
        ownerId: reference.ownerId,
        container: {
          ...emptyBuffContainer,
          holdByIds: () => ({ references: [], release: () => undefined }),
          releaseHeld: references => released.push(...references),
        },
      }),
    });
    restored.end(
      operation,
      {
        blackboard: new ActionBlackboard(),
      },
      restoredState,
    );

    expect(released).toEqual([reference]);
    expect(restoredState).toMatchObject({ active: false, references: [] });
    expect(originalState).toMatchObject({ active: true, references: [reference] });
  });
});
