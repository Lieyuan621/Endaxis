import { createDamageActionEvent } from '../events/nativeEventTestFixture';
import { testCombatOperations } from '../../../test/combatOperations';
import { createTestResources } from '../resources/fixtures/resources';
import { singleTargetList } from '../../game-data/logicalAbilityEntity';
import { createActionGraphBuilder } from '../../../../tools/game-data-compiler/src/compiler/actions/actionGraphBuilder';
import type {
  ActionGraphDefinition,
  ActionGraphNode,
  ActionGraphStep,
} from '../../../../packages/game-data-contract/src/actionGraph';
import { extractResourceDataNodes } from '../../../../tools/game-data-compiler/src/compiler/extractGraphDataNodes';
import bedazzlingNightDebut from '../../../data/equipment/generated-weapons/lance/wpn_lance_0014.generated';
import { numberInput } from '../../../test/compiledGraphInputs';
import {
  mergeOverlappingBuffTimelineSegments,
  projectBuffTimelineViz,
} from '../../projection/buffTimelineViz';
import { TargetContextOperationExecutor } from '../abilities/targetContextOperationExecutor';
import type { BuffConsumedEvent } from '../buffs/buffOperationExecutor';
import { withAbilityEventResponseContext } from '../events/abilityEventResponseContext';
import type { CombatOperationContext } from '../skills/skillRuntime';
import type {
  BoundCombatBattleRuntimes,
  OperatorEffectContext,
  EquipmentEffectContext,
} from './combatRuntimeEnvironment';
import type { CombatEnemyProgram } from './combatRuntimeProgram';

import { AbilitySystemRuntime } from '../abilities/abilitySystemRuntime';
import { resolveAbilityEventActionContextBinding } from '../events/abilityEventActionContext';
import type { AbilityEventPayloadMap } from '../events/combatAbilityEvent';
import { buffEnhanceAbilityEvent } from '../events/combatAbilityEvent';
import { createEventBuff } from '../events/buffEventTestFixture';
import { SimulationRandomSource } from '../random/simulationRandom';
import { createSimulationRandomState } from '../state/environmentState';

function activeTimelineSegments(
  segments: Parameters<typeof mergeOverlappingBuffTimelineSegments>[0],
  frame: number,
) {
  return mergeOverlappingBuffTimelineSegments(segments).filter(
    segment => segment.startFrame <= frame && frame < segment.endFrame,
  );
}

it.each(['enemy', 'operator'] as const)('%s 的等级属性按场景初始化并参与属性修正', entityId => {
  const environment = createEnvironment();
  const context = createContext();
  if (context.panel === undefined) throw new Error('fixture panel');
  bindBattleWithoutProjectiles(environment, context);
  const target =
    entityId === 'enemy'
      ? environment.enemyInstance('enemy')!.buffRuntime
      : environment.runtimeOptions.createOperatorBuffRuntime!('operator', context.panel);
  if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const base = entityId === 'enemy' ? context.enemy.source.level : context.panel.level;
  const read = () =>
    environment.runtimeOptions.readSourceAttributeValue!(entityId, {
      attribute: { kind: 'specific', key: 'level' },
      stage: 'finalNonConverted',
    });
  expect(read()).toBe(base);
  const buff = target.container.add(
    {
      id: 'level-modifier',
      stackingType: 'unlimited',
      attributeModifiers: [
        {
          attribute: 'Level',
          timing: 'runtime',
          values: attributeModifierValues('baseAddition', 2),
        },
      ],
    },
    entityId,
  );
  expect(read()).toBe(base + 2);
  bindBattleWithoutProjectiles(environment, context);
  expect(read()).toBe(base + 2);
  buff!.finish('other');
  expect(read()).toBe(base);
});

it('帧末吸收只合并同帧同实例同施法，并将同步重入留给下一批', () => {
  const environment = createEnvironment();
  const context = createContext();
  const bound = bindBattleWithoutProjectiles(environment, context);
  const buff = createEventBuff();
  const emit = (layers: number, skillCastId = 1) =>
    environment.runtimeOptions.emitAbilityEvent!('enemy', 'buffAbsorbed', {
      sourceId: 'enemy',
      targetId: 'enemy',
      buff,
      buffId: 'test',
      buffTags: [],
      layers,
      skillCastInfo: { skillCastId, originSkillId: 'test', nonReturnedSpCost: 0 },
    });
  emit(99); // 注册前的事件不应被后来的监听者收到。
  const received: number[] = [];
  environment.eventsFor('enemy').registerCallback('buffAbsorbedFrameEnd', event => {
    received.push(event.payload.layerCount);
    if (received.length === 1) emit(5);
  });
  emit(1);
  emit(2);
  emit(4, 2);
  expect(received).toEqual([]);
  bound.frameEndEvents!.advanceFrame();
  expect(received).toEqual([3, 4]);
  bound.frameEndEvents!.advanceFrame();
  expect(received).toEqual([3, 4, 5]);
  bound.frameEndEvents!.advanceFrame();
  expect(received).toEqual([3, 4, 5]);
});

it('帧末队列恢复使用复制后的 Buff 黑板，清理宿主中止当前批次', () => {
  const original = createEnvironment();
  bindBattleWithoutProjectiles(original, createContext());
  original.eventsFor('enemy').registerCallback('buffConsumedFrameEnd', () => {});
  const buff = createEventBuff({ value: 9 });
  for (const skillCastId of [1, 2]) {
    original.runtimeOptions.emitAbilityEvent!('enemy', 'buffConsumed', {
      sourceId: 'enemy',
      targetId: 'enemy',
      buff,
      buffId: 'test',
      buffTags: [],
      layers: 1,
      skillCastInfo: { skillCastId, originSkillId: 'test', nonReturnedSpCost: 0 },
    });
  }
  const saved = structuredClone(original.runtimeState);
  buff.blackboard.assignDynamic('value', 20);
  const restored = new StandardPlayerDamageEnvironment({
    ...original.options,

    restoredState: saved,
  });
  const bound = bindBattleWithoutProjectiles(restored, createContext());
  const values: number[] = [];
  restored.eventsFor('enemy').registerCallback('buffConsumedFrameEnd', event => {
    values.push(event.payload.buff!.blackboard.getNumber('value')!);
    restored.runtimeOptions.clearPendingAbilityEvents!('enemy');
  });
  expect(values).toEqual([]);
  bound.frameEndEvents!.advanceFrame();
  expect(values).toEqual([9]);
  expect(original.runtimeState.shared.buffFrameEndEvents.get('enemy')!.pending.size).toBe(2);
});

it.each(['expected', 'sampled'] as const)('环境保存 %s 模式实际消费的随机位置', mode => {
  const state = createSimulationRandomState();
  const settings = { mode, globalSeed: 42 };
  const source = new SimulationRandomSource(settings, () => state);
  const environment = new StandardPlayerDamageEnvironment({
    ...createEnvironment().options,
    criticalSamples: source,
    probabilitySamples: source,
    randomState: state,
  });
  source.nextCriticalSample();
  source.nextProbabilitySample();
  expect(environment.runtimeState.shared.random).toBe(state);
  const saved = structuredClone(environment.runtimeState);
  const restored = new SimulationRandomSource(settings, () => saved.shared.random!);
  expect(restored.nextCriticalSample()).toBe(source.nextCriticalSample());
  expect(restored.nextProbabilitySample()).toBe(source.nextProbabilitySample());
  const before = structuredClone(saved.shared.random);
  source.nextCriticalSample();
  expect(saved.shared.random).toEqual(before);
  expect(createEnvironment().runtimeState.shared.random).toBeNull();
});

it('环境数据端口引用实际生命账本，保存后原分支受伤不改变切面', () => {
  const environment = createEnvironment();
  const bound = bindBattleWithoutProjectiles(environment, createContext());
  expect(bound.environmentState).toBe(environment.runtimeState.shared);
  expect(environment.runtimeState.enemies.get('enemy')!.vitals).toBe(
    environment.enemyVitals.runtimeState,
  );
  const saved = structuredClone(environment.runtimeState);
  const before = saved.enemies.get('enemy')!.vitals.health;
  environment.enemyVitals.takeDamage(10);
  expect(environment.runtimeState.enemies.get('enemy')!.vitals.health).toBe(before - 10);
  expect(saved.enemies.get('enemy')!.vitals.health).toBe(before);
});

it('生命变化事件在写入生命后送给对应实体，零伤害不触发', () => {
  const environment = createEnvironment();
  const observed: number[] = [];
  environment.eventsFor('enemy').registerAction('hpChanged', 0, event => {
    expect(event.payload).toEqual({ sourceId: 'enemy', targetId: 'enemy' });
    observed.push(environment.enemyVitals.health);
  });
  const before = environment.enemyVitals.health;
  environment.enemyVitals.takeDamage(10);
  environment.enemyVitals.takeDamage(0);
  expect(observed).toEqual([before - 10]);
});

it('恢复环境直接绑定账本和事件目录，不重新登记监听或改写原分支', () => {
  const original = createEnvironment();
  const received = vi.fn();
  const registration = original.eventsFor('enemy').registerCallback('afterAddedShield', received);
  const saved = structuredClone({
    environment: original.runtimeState,
    events: new Map([['enemy', original.eventsFor('enemy').runtimeState]]),
    subscription: registration.subscriptions[0]!,
  });
  const restored = new StandardPlayerDamageEnvironment({
    ...original.options,

    restoredState: saved.environment,
    restoredEventStates: saved.events,
  });

  expect(restored.runtimeState).toBe(saved.environment);
  expect(restored.eventsFor('enemy').runtimeState).toBe(saved.events.get('enemy'));
  expect(restored.runtimeState.shared.postSkillRequestListeners).toBe(
    saved.environment.shared.postSkillRequestListeners,
  );
  const restoredReceived = vi.fn();
  restored
    .eventsFor('enemy')
    .bindSubscriptionFor('afterAddedShield', saved.subscription, restoredReceived);
  restored.eventsFor('enemy').dispatch(
    {
      event: 'afterAddedShield',
      payload: {
        sourceId: 'enemy',
        targetId: 'enemy',
        gainedValue: 10,
        currentValue: 10,
      },
    },
    [],
  );
  expect(restoredReceived).toHaveBeenCalledOnce();
  expect(received).not.toHaveBeenCalled();
  const restoredEnemyVitals = restored.enemyVitals;
  restoredEnemyVitals.takeDamage(10);
  expect(original.enemyVitals.health).not.toBe(restoredEnemyVitals.health);
});

it('环境按保存的状态目录接回原生事件订阅，不重新分配编号', () => {
  const original = createEnvironment();
  const registration = original.eventsFor('enemy').registerCallback('afterAddedShield', () => {});
  const saved = structuredClone({
    environment: original.runtimeState,
    events: new Map([['enemy', original.eventsFor('enemy').runtimeState]]),
    subscription: registration.subscriptions[0]!,
  });
  const restored = new StandardPlayerDamageEnvironment({
    ...original.options,

    restoredState: saved.environment,
    restoredEventStates: saved.events,
  });
  bindBattleWithoutProjectiles(restored, createContext());
  const before = saved.events.get('enemy')!.nextRegistrationId;
  const received = vi.fn();

  const register = restored.runtimeOptions.registerCombatAbilityEvent!;
  const request = {
    ownerId: 'enemy',
    scope: 'operator',
    event: 'afterAddedShield',
    phase: 'callback',
    priority: 0,
    subscriptions: [saved.subscription],
  } as const;
  expect(() => register({ ...request, ownerId: 'different' }, received)).toThrow('does not belong');
  expect(() => register({ ...request, phase: 'action' }, received)).toThrow('phase');
  expect(() => register({ ...request, event: 'poiseZero' }, received)).toThrow('expected');
  expect(() => register({ ...request, subscriptions: [] }, received)).toThrow('count');
  expect(saved.events.has('different')).toBe(false);
  register(request, received);

  expect(saved.events.get('enemy')!.nextRegistrationId).toBe(before);
  restored.eventsFor('enemy').dispatch(
    {
      event: 'afterAddedShield',
      payload: {
        sourceId: 'enemy',
        targetId: 'enemy',
        gainedValue: 10,
        currentValue: 10,
      },
    },
    [],
  );
  expect(received).toHaveBeenCalledOnce();
  expect(received.mock.calls[0]![0].event).toBe('afterAddedShield');
});

it('恢复环境直接绑定敌人与干员 Buff 数据，不重建属性和实体黑板', () => {
  const original = createEnvironment();
  const originalOperator = original.runtimeOptions.createOperatorBuffRuntime!('operator');
  const saved = structuredClone({
    environment: original.runtimeState,
    events: new Map([['enemy', original.eventsFor('enemy').runtimeState]]),
    operatorBuffs: originalOperator.runtimeState!,
  });
  const restored = new StandardPlayerDamageEnvironment({
    ...original.options,

    restoredState: saved.environment,
    restoredEventStates: saved.events,
    restoredOperatorBuffs: new Map([['operator', saved.operatorBuffs]]),
  });
  const restoredOperator = restored.runtimeOptions.createOperatorBuffRuntime!('operator');

  expect(restored.enemyInstance('enemy')!.buffRuntime.runtimeState).toBe(
    saved.environment.enemies.get('enemy')!.buffs,
  );
  expect(restoredOperator.runtimeState).toBe(saved.operatorBuffs);
  expect(restoredOperator.entityBlackboard!.runtimeState).toBe(
    saved.operatorBuffs.entityBlackboard,
  );
  expect(restoredOperator.runtimeState!.attributes).toBe(saved.operatorBuffs.attributes);
});

it('恢复能力实体 Buff 目标时复用保存的属性与黑板，且不重复施加出生标签', () => {
  const original = createEnvironment();
  const originalBlackboard = new ActionBlackboard({ phase: 3 });
  const originalTarget = original.runtimeOptions.createAbilityEntityBuffRuntime!(
    'ability-entity:7',
    originalBlackboard,
    { kind: 'abilityEntity', instanceId: 7 },
    ['Test/Tag123'],
  );
  const saved = structuredClone({
    blackboard: originalBlackboard.runtimeState,
    buffs: originalTarget.runtimeState!,
  });
  const restoredBlackboard = ActionBlackboard.bindRuntimeState(saved.blackboard);
  const restored = createEnvironment().runtimeOptions.createAbilityEntityBuffRuntime!(
    'ability-entity:7',
    restoredBlackboard,
    { kind: 'abilityEntity', instanceId: 7 },
    ['Test/Tag123'],
    saved.buffs,
  );

  expect(saved.buffs.entityBlackboard).toBe(saved.blackboard);
  expect(restored.runtimeState).toBe(saved.buffs);
  expect(restored.runtimeState!.entityBlackboard).toBe(restoredBlackboard.runtimeState);
  expect(restored.runtimeState!.entityTagCounts.get('Test/Tag123')).toBe(1);
  expect(
    ActionBlackboard.bindRuntimeState(restored.runtimeState!.entityBlackboard!).getNumber('phase'),
  ).toBe(3);
});

it('队伍订阅保留每个实体的注册引用，注销只清除对应的注册', () => {
  const environment = createEnvironment();
  environment.runtimeOptions.createOperatorBuffRuntime!('first');
  environment.runtimeOptions.createOperatorBuffRuntime!('second');
  const first = environment.eventsFor('first');
  const second = environment.eventsFor('second');
  const persistent = first.registerAction('addedBuff', 0, () => {});
  const registration = environment.runtimeOptions.registerCombatAbilityEvent!(
    { ownerId: 'first', scope: 'team', event: 'addedBuff', phase: 'action', priority: 3 },
    () => {},
  );
  expect(registration.subscriptions).toHaveLength(2);
  expect(registration.subscriptions.map(reference => reference.state)).toEqual([
    first.runtimeState,
    second.runtimeState,
  ]);
  registration.dispose();
  expect(first.runtimeState.phases.action.get('addedBuff')!.map(entry => entry.id)).toEqual([
    persistent.subscriptions[0]!.id,
  ]);
  expect(second.runtimeState.phases.action.has('addedBuff')).toBe(false);
});

it('全队事件按发布者原有订阅恢复，调换干员顺序后仍只响应一次', () => {
  const original = createEnvironment();
  const request = {
    ownerId: 'first',
    scope: 'team',
    event: 'afterAddedShield',
    phase: 'action',
    priority: 3,
  } as const;
  for (const owner of ['first', 'second'])
    original.runtimeOptions.createOperatorBuffRuntime!(owner);
  const registered = original.runtimeOptions.registerCombatAbilityEvent!(request, vi.fn());
  const saved = structuredClone({
    events: new Map(
      ['first', 'second'].map(id => [id, original.eventsFor(id).runtimeState] as const),
    ),
    subscriptions: registered.subscriptions,
  });
  const restored = new StandardPlayerDamageEnvironment({
    ...original.options,
    restoredEventStates: saved.events,
  });
  for (const owner of ['second', 'first'])
    restored.runtimeOptions.createOperatorBuffRuntime!(owner);
  const receive = vi.fn();
  const binding = restored.runtimeOptions.registerCombatAbilityEvent!(
    { ...request, subscriptions: saved.subscriptions },
    receive,
  );
  expect(binding.subscriptions).toBe(saved.subscriptions);
  for (const id of ['first', 'second']) {
    expect(restored.eventsFor(id).runtimeState.nextRegistrationId).toBe(
      original.eventsFor(id).runtimeState.nextRegistrationId,
    );
    restored.eventsFor(id).dispatch(
      {
        event: 'afterAddedShield',
        payload: { sourceId: id, targetId: id, gainedValue: 1, currentValue: 1 },
      },
      [],
    );
  }
  expect(receive).toHaveBeenCalledTimes(2);
  binding.dispose();
  for (const id of ['first', 'second']) {
    expect(restored.eventsFor(id).hasListeners('afterAddedShield')).toBe(false);
    expect(original.eventsFor(id).hasListeners('afterAddedShield')).toBe(true);
  }
});

it('战斗事件目录包含绑定后新建的实体，复制后不受订阅注销影响', () => {
  const environment = createEnvironment();
  const bound = bindBattleWithoutProjectiles(environment, createContext());
  const states = bound.eventStates!;
  const dispatcher = environment.eventsFor('late-entity');
  expect(states.get('late-entity')).toBe(dispatcher.runtimeState);
  const registration = dispatcher.registerCallback('afterAddedShield', () => {});
  const saved = structuredClone(states);
  registration.dispose();
  expect(states.get('late-entity')!.phases.callback.has('afterAddedShield')).toBe(false);
  expect(saved.get('late-entity')!.phases.callback.get('afterAddedShield')).toHaveLength(1);
  environment.eventsFor('another-entity');
  expect(states.has('another-entity')).toBe(true);
  expect(saved.has('another-entity')).toBe(false);
});

it('延迟请求对象通知接到对应 Buff 宿主，注销不影响之后的新订阅', () => {
  const environment = createEnvironment();
  const target = environment.enemyInstance('enemy')!.buffRuntime;
  if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const received: unknown[] = [];
  const register = target.bindings.registerPostSkillCastRequest!;
  const first = register(info => received.push(info));
  expect(first.registrationId).toBe(0);
  expect(
    environment.runtimeState.shared.postSkillRequestListeners.registrationsByOwner.get('enemy'),
  ).toEqual([0]);
  environment.runtimeOptions.onPostSkillCastRequest?.('operator', null);
  expect(received).toEqual([]);
  const create = () =>
    new AbilitySystemRuntime({
      skills: [
        {
          skillId: 'next',
          skillType: 'battleSkill',
          state: 'ready',
          canStart: () => true,
          tryStart: () => true,
          interrupt: () => {},
          advanceFrame: () => {},
        },
      ],
      onPostSkillCastRequest: info =>
        environment.runtimeOptions.onPostSkillCastRequest?.('enemy', info),
    });
  create().requestPostSkillCast({ skillId: 'next' });
  expect(received).toEqual([null]);
  first.dispose();
  const second = register(info => received.push(info));
  expect(second.registrationId).toBe(1);
  first.dispose();
  create().requestPostSkillCast({ skillId: 'next' });
  expect(received).toEqual([null, null]);
  second.dispose();
  create().requestPostSkillCast({ skillId: 'next' });
  expect(received).toHaveLength(2);
});

it('恢复后的 Buff 目标按保存编号接回延迟请求监听，不消费新编号', () => {
  const original = createEnvironment();
  const originalTarget = original.enemyInstance('enemy')!.buffRuntime;
  if (!(originalTarget instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const originalRegistration = originalTarget.bindings.registerPostSkillCastRequest!(() => {});
  expect(originalRegistration.registrationId).toBe(0);
  const saved = structuredClone(original.runtimeState);
  const restored = new StandardPlayerDamageEnvironment({
    ...original.options,

    restoredState: saved,
  });
  const restoredTarget = restored.enemyInstance('enemy')!.buffRuntime;
  if (!(restoredTarget instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const restoredRegistration = restoredTarget.bindings.registerPostSkillCastRequest!(() => {}, 0);

  expect(restoredRegistration.registrationId).toBe(0);
  expect(saved.shared.postSkillRequestListeners.nextRegistrationId).toBe(1);
  expect(saved.shared.postSkillRequestListeners.registrationsByOwner.get('enemy')).toEqual([0]);
});

it.each([
  'enhance',
  'enhanceAndRefresh',
  'enhanceAndOverwriteDuration',
  'timedGrowingEnhance',
] as const)('%s 增强尝试在后置动作后发布本次来源，满层仍发布', stackingType => {
  const environment = createEnvironment();
  const context = createContext();
  environment.runtimeOptions.createOperatorEffects(context);
  const target = environment.enemyInstance('enemy')!.buffRuntime;
  if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const original = {
    skillCastId: 1,
    originSkillId: 'old',
    originSkillType: 'basicAttack' as const,
    nonReturnedSpCost: 0,
  };
  const incoming = {
    ...original,
    skillCastId: 2,
    originSkillId: 'incoming',
    originSkillType: 'comboSkill' as const,
  };
  let afterCount = 0;
  const definition = {
    id: 'enhance-attempt',
    stackingType,
    maxStackCount: 2,
    durationSeconds: 1,
    actions: {
      afterEnhance: () => {
        afterCount += 1;
      },
    },
  };
  const buff = target.container.add(definition, 'operator', { skillCastInfo: original })!;
  const initialAfterCount = stackingType === 'timedGrowingEnhance' ? 0 : 1;
  expect(afterCount).toBe(initialAfterCount);
  const seen: AbilityEventPayloadMap['buffEnhanceChanged'][] = [];
  environment.eventsFor('enemy').registerCallback('buffEnhanceChanged', event => {
    expect(afterCount).toBe(initialAfterCount + seen.length + 1);
    expect(event.payload.buff).toBe(buff);
    expect(event.payload.layerCount).toBe(1);
    expect(event.payload.reason).toBe('lifetime');
    seen.push(event.payload);
  });
  if (stackingType === 'timedGrowingEnhance') {
    target.container.tick(1);
    expect(buff.enhanceCount).toBe(2);
    expect(seen).toEqual([]);
  }
  const incomingProducer = {
    kind: 'action' as const,
    ownerId: 'operator',
    actionId: 'passive:incoming-talent',
  };
  target.container.add(definition, 'operator', {
    skillCastInfo: incoming,
    producedBy: incomingProducer,
  });
  target.container.add(definition, 'operator');
  expect(buff.enhanceCount).toBe(2);
  expect(seen.map(event => event.skillCastInfo)).toEqual([incoming, null]);
  const entries = (context.receipt as CombatReceiptCollector).entries;
  expect(entries.find(entry => entry.event === 'BuffStackChanged')?.producedBy).toEqual(
    stackingType === 'timedGrowingEnhance'
      ? { kind: 'buff', ownerId: 'enemy', instanceId: buff.instanceId }
      : incomingProducer,
  );
  expect(
    entries.filter(entry => entry.event === 'BuffStackChanged').map(entry => entry.data),
  ).toEqual([
    { buffId: definition.id, instanceId: buff.instanceId, previousLayers: 1, layers: 2, delta: 1 },
  ]);
  expect(
    entries
      .filter(entry => entry.event === 'BuffEnhanceAttempted')
      .map(entry => entry.data?.layers),
  ).toEqual(stackingType === 'timedGrowingEnhance' ? [2, 2] : [1, 2, 2]);
});

it.each(['early', 'absorbed'] as const)('结束通知和%s回调保持同一独立来源', reason => {
  const original = {
    skillCastId: 1,
    originSkillId: 'original',
    originSkillType: 'basicAttack' as const,
    nonReturnedSpCost: 0,
  };
  for (const source of [
    undefined,
    null,
    {
      ...original,
      skillCastId: 2,
      originSkillId: 'finish',
      originSkillType: 'comboSkill' as const,
    },
  ]) {
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(createContext());
    const target = environment.enemyInstance('enemy')!.buffRuntime;
    if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    const buff = target.container.add(
      { id: 'finish-source', stackingType: 'enhance', blackboard: { value: 7 } },
      'operator',
      { skillCastInfo: original },
    )!;
    const order: string[] = [];
    for (const eventName of ['finishedBuff', 'buffEndsEarly', 'buffEnhanceChanged'] as const) {
      environment.eventsFor('enemy').registerCallback(eventName, event => {
        order.push(event.event);
        expect(event.payload.skillCastInfo).toBe(source);
      });
    }
    const observer = (event: BuffConsumedEvent) => {
      order.push('source-notification');
      expect(event.skillCastInfo).toBe(source);
      expect(event).toMatchObject({
        sourceOperatorId: 'operator',
        targetId: 'enemy',
        buffId: buff.definition.id,
        layers: 1,
        blackboardValues: { value: 7 },
      });
      expect(buff.isFinished).toBe(true);
    };
    if (reason === 'early') target.configureBuffConsumedObserver(observer);
    else target.configureBuffAbsorbedObserver(observer);
    target.container.finishMatching(
      { kind: 'id', buffIds: [buff.definition.id] },
      { reason, sourceId: 'operator', skillCastInfo: source },
    );
    expect(order).toEqual(
      reason === 'early'
        ? ['finishedBuff', 'buffEndsEarly', 'buffEnhanceChanged', 'source-notification']
        : ['finishedBuff', 'buffEnhanceChanged', 'source-notification'],
    );
  }
});

it.each([
  [false, false],
  [false, true],
  [true, false],
  [true, true],
])('结束/减层事件保留实际 Buff 与独立来源，无来源=%s，按标签=%s', (noSource, byTags) => {
  for (const count of [undefined, 1]) {
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(createContext());
    const target = environment.enemyInstance('enemy')!.buffRuntime;
    if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    const original = {
      skillCastId: 1,
      originSkillId: 'original',
      originSkillType: 'basicAttack' as const,
      nonReturnedSpCost: 0,
    };
    const finishSource = noSource
      ? null
      : {
          ...original,
          skillCastId: 2,
          originSkillId: 'finisher',
          originSkillType: 'comboSkill' as const,
        };
    const definition = {
      id: 'layer-source',
      stackingType: 'enhanceAndRefresh' as const,
      maxStackCount: 3,
    };
    const buff = target.container.add(definition, 'operator', { skillCastInfo: original })!;
    target.container.add(definition, 'operator', { skillCastInfo: original });
    const received: AbilityEventPayloadMap['buffEnhanceChanged'][] = [];
    environment.eventsFor('enemy').registerCallback('buffEnhanceChanged', event => {
      received.push(event.payload);
      expect(event.payload.buff).toBe(buff);
      expect(event.payload.skillCastInfo).toBe(finishSource);
      expect(event.payload.buff.isFinished).toBe(count === undefined);
      expect(event.payload).not.toHaveProperty('targetId');
      const conditions = new EventContextConditionExecutor();
      const context = { blackboard: new ActionBlackboard(), event, skillCastInfo: original };
      expect(
        conditions.evaluate({ kind: 'eventBuffIdMatch', buffIds: [definition.id] }, context),
      ).toBe(true);
      expect(
        conditions.evaluate({ kind: 'eventBuffTagsMatch', buffTags: [], match: 'hasAll' }, context),
      ).toBe(true);
      expect(
        conditions.evaluate({ kind: 'originSkillTypeIn', skillTypes: ['comboSkill'] }, context),
      ).toBe(!noSource);
      expect(
        conditions.evaluate({ kind: 'originSkillTypeIn', skillTypes: ['basicAttack'] }, context),
      ).toBe(false);
    });
    const operations = new BuffOperationExecutor({
      sourceId: 'operator',
      resolveTarget: () => target,
      resolveEventTarget: () => target,
      queryTargets: (query, context) =>
        new TargetContextOperationExecutor('operator', {
          mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
          ownerSpawned: () => [],
        }).queryTargets(query, context),
    });
    const common = {
      targets: { kind: 'fixed', target: 'enemy' } as const,
      finishSource: { kind: 'source' } as const,
      reason: 'other' as const,
      ...(count === undefined ? {} : { count: { kind: 'constant' as const, value: count } }),
    };
    operations.execute(
      byTags
        ? {
            kind: 'finishBuffsByTag',
            parameters: { ...common, buffTags: [], tagQueryType: 'hasAll' },
          }
        : { kind: 'finishBuffsById', parameters: { ...common, buffIds: [definition.id] } },
      {
        blackboard: new ActionBlackboard(),
        ...(finishSource === null ? {} : { skillCastInfo: finishSource }),
        event: createDamageActionEvent(original),
      },
    );
    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      reason: 'other',
      layerCount: count === undefined ? -2 : -1,
    });
  }
});

it('Buff 层数变化在 owner 发布，载荷不伪造目标且消费同一原始对象', () => {
  const environment = createEnvironment();
  bindBattleWithoutProjectiles(environment, createContext());
  const target = environment.enemyInstance('enemy')!.buffRuntime;
  if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const received: number[] = [];
  environment.eventsFor('enemy').registerCallback('buffEnhanceChanged', event => {
    const published = buffEnhanceAbilityEvent(event);
    if (published === undefined) throw new Error('fixture event');
    expect(published).toBe(event);
    expect(published.payload.sourceId).toBe('enemy');
    expect('targetId' in published.payload).toBe(false);
    const context: CombatOperationContext = {
      blackboard: new ActionBlackboard(),
    };
    withAbilityEventResponseContext(context, event, undefined, () => {
      expect(context.event).toBe(event);
    });
    received.push(published.payload.layerCount);
  });
  const definition = {
    id: 'layer-test',
    stackingType: 'enhanceAndRefresh' as const,
    maxStackCount: 3,
  };
  target.container.add(definition, 'operator');
  target.container.add(definition, 'operator');
  expect(received).toContain(1);
});

import { describe, expect, it, vi } from 'vitest';
import type { CombatBuffDefinitionsDocument } from '../../../../packages/game-data-contract/src/buffs';
import { compileEventTargetSimpleDamageOperationSource } from '../../../../tools/game-data-compiler/src/compiler/actions/simpleDamageOperation.ts';
import { compilePendingComboConditionSource } from '../../../../tools/game-data-compiler/src/compiler/conditions/comboSkillConditions.ts';
import { parseDamageActionSource } from '../../../../tools/game-data-compiler/src/source/damageActions.ts';
import { parseUnityComboSkillConditionsSource } from '../../../../tools/game-data-compiler/src/source/unityComboSkillConditions.ts';
import { fixtureGameplayTagRegistry } from '../../../../tools/game-data-compiler/test/gameplayTagFixtures.ts';
import {
  scalarFixture,
  targetFixture,
} from '../../../../tools/game-data-compiler/test/sourceFixtures.ts';
import { unityComboConditionFixture } from '../../../../tools/game-data-compiler/test/unityComboConditionFixture.ts';
import { elementalAttachments } from '../../../data/buffs/elementalAttachments';
import { skillSettings } from '../../../data/combat/skillSettings';
import type {
  CompiledSkillProgram,
  ResolvedActionSequence,
  ResolvedCombatStepForKind,
  ResolvedSkillBuffDefinition,
} from '../../compiler/combatProgram';
import { createActionGraphCompilation } from '../../compiler/compileActionGraph';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { ActionBlackboardOperationExecutor } from '../actions/actionBlackboardOperationExecutor';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import {
  attributeModifierValues,
  createCombatAttributeModifier,
} from '../attributes/combatAttributes';
import { BuffDefinitionOperationTarget } from '../buffs/buffDefinitionOperationTarget';
import { BuffOperationExecutor } from '../buffs/buffOperationExecutor';
import { FINISHER_ELIGIBILITY_BUFF_ID, POISE_BREAK_BUFF_ID } from '../buffs/poiseBreakBuffRuntime';
import { CombatSemanticEventRuntime } from '../events/combatSemanticEventRuntime';
import { EventContextConditionExecutor } from '../events/eventContextConditionExecutor';
import { ELEMENTAL_INFLICTION_EVENTS } from '../infliction/elementalInflictionOperationExecutor';
import type { SkillSettingsDocument } from '../infliction/skillSettings';
import { CombatReceiptCollector } from '../receipt/combatReceipt';
import { CombatResources } from '../resources/combatResources';
import { CombatVitalsConditionExecutor } from '../resources/combatVitalsConditionExecutor';
import type { PendingComboCondition } from '../skills/comboSkillConditionRuntime';
import { ATTRIBUTE_MODIFIER_SOURCES } from '../state/foundationState';
import { CombatClock } from '../time/combatClock';
import { CombatRuntimeAssembly } from './combatRuntimeAssembly';
import { StandardPlayerDamageEnvironment } from './standardPlayerDamageEnvironment';

const compileGraphEntry = (
  revision: string,
  entry: string | null,
  nodes: Record<string, ActionGraphNode>,
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
): ResolvedActionSequence => ({
  graph: createActionGraphCompilation({ nodes, dataNodes }, 1, revision).compileAll(),
  entry,
  callSite: revision,
});

const chainEntry = (
  revision: string,
  actions: readonly ActionGraphStep[],
  dataNodes: ActionGraphDefinition['dataNodes'] = {},
): ResolvedActionSequence => {
  const nodes: Record<string, ActionGraphNode> = {};
  actions.forEach((action, index) => {
    nodes[`step-${index}`] = {
      action,
      next: index + 1 < actions.length ? `step-${index + 1}` : null,
    };
  });
  return compileGraphEntry(revision, actions.length === 0 ? null : 'step-0', nodes, dataNodes);
};

/** 工具编译器直接输出图定义和入口引用；测试编译同一资源图，不自写转换。 */
const compileDomainSequence = (
  revision: string,
  compiled: ReturnType<typeof compilePendingComboConditionSource>,
): ResolvedActionSequence => {
  const compilation = createActionGraphCompilation(
    extractResourceDataNodes(compiled.actionGraph),
    1,
    revision,
  );
  const entry = compilation.compileEntry(compiled.sequence, revision);
  compilation.compileAll();
  return entry;
};

it('发布链的连携准入不因完整事件收窄而放开增强/普通结束通知', () => {
  const environment = createEnvironment();
  environment.runtimeOptions.createOperatorEffects(createContext());
  const target = environment.enemyInstance('enemy')!.buffRuntime;
  if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const notifications: string[] = [];
  environment
    .eventsFor('enemy')
    .registerCallback('buffEnhanceChanged', () => notifications.push('enhance'));
  environment
    .eventsFor('enemy')
    .registerCallback('finishedBuff', () => notifications.push('finish'));
  const combo = vi.spyOn(environment.comboConditions, 'onAbilityEvent');
  const definition = { id: 'admission', stackingType: 'enhance' as const, maxStackCount: 2 };
  const buff = target.container.add(definition, 'operator')!;
  target.container.add(definition, 'operator');
  buff.finish('other', null);
  expect(notifications).toEqual(['enhance', 'enhance', 'finish', 'enhance']);
  expect(
    combo.mock.calls.some(([event]) =>
      ['buffEnhanceChanged', 'finishedBuff'].includes(event.event),
    ),
  ).toBe(false);
});

const damageStep: ResolvedCombatStepForKind<'dealDamage'> = {
  kind: 'dealDamage',
  parameters: { damageType: 'electric', attackScale: 1, tags: ['normalSkill'] },
};

it.each([
  ['heat', 'fire', 'Fire', 'fireBurst'],
  ['electric', 'pulse', 'Pulse', 'electricBurst'],
  ['cryo', 'cryst', 'Cryst', 'cryoBurst'],
  ['nature', 'natural', 'Natural', 'natureBurst'],
] as const)(
  '生成的%s爆发独占完整生命周期，重复施加仍各结算一次',
  (element, idPart, burstType, tag) => {
    const buffId = `buff_common_${idPart}_${idPart}_triggered`;
    const base = createContext();
    const context: OperatorEffectContext = {
      ...base,
      buffDefinitions: {
        [buffId]: {
          stackingType: 'unlimited',
          priority: 0,
          durationSeconds: 5,
          triggerIntervalSeconds: 1,
          waitFirstTriggerInterval: true,
          maxTriggerCount: 1,
          lifecycleSequences: {
            trigger: [
              chainEntry(`spell-burst-trigger-${idPart}`, [
                { kind: 'triggerSpellBurst', parameters: { burstType } },
                {
                  kind: 'dealDamage',
                  parameters: { damageType: element, attackScale: 1, tags: [tag] },
                },
              ]),
            ],
          },
        },
      },
    };
    // 故意不提供旧聚合入口的 SkillSetting：若误执行兼容回调，测试必须失败。
    const environment = new StandardPlayerDamageEnvironment({
      ...createEnvironment().options,
      elementalInflictionDocument: elementalAttachments,
    });
    bindBattleWithoutProjectiles(environment, context);
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const target = environment.enemyInstance('enemy')!.buffRuntime;
    if (!(target instanceof BuffDefinitionOperationTarget))
      throw new Error('missing enemy Buff runtime');
    const sources: string[] = [];
    target.configureLifecycleOperations(source => {
      sources.push(source.sourceId);
      return executor;
    });
    const events: string[] = [];
    environment
      .eventsFor('operator')
      .registerAction('beforeOutputSpellBurst', 0, () => events.push('source'));
    environment
      .eventsFor('enemy')
      .registerAction('beforeTakeSpellBurst', 0, () => events.push('target'));
    // 首次建立附着，随后两次同元素输入分别触发爆发，原有附着不会被同元素爆发消费。
    for (let index = 0; index < 3; index++) {
      executor.execute({
        kind: 'applyElementalInfliction',
        parameters: { element, isExtra: false },
      });
    }
    const receipt = context.receipt as CombatReceiptCollector;
    expect(receipt.entries.filter(entry => entry.event === 'DamageApplied')).toHaveLength(0);
    for (let frame = 0; frame < 61; frame++) target.advanceFrame();
    expect(events).toEqual(['source', 'target', 'source', 'target']);
    expect(sources.length).toBeGreaterThan(0);
    expect(new Set(sources)).toEqual(new Set(['operator']));
    expect(receipt.entries.filter(entry => entry.event === 'DamageApplied')).toHaveLength(2);
    expect(
      receipt.entries
        .filter(entry => entry.event === 'DamageApplied')
        .map(entry => entry.data?.spellBurstType),
    ).toEqual([burstType, burstType]);
    for (let frame = 0; frame < 300; frame++) target.advanceFrame();
    expect(receipt.entries.filter(entry => entry.event === 'DamageApplied')).toHaveLength(2);
  },
);

const testEnemy: CombatEnemyProgram = {
  source: { kind: 'custom', level: 90 },
  rank: 'mob',
  health: 10000,
  superArmor: 0,
  defenderAttributes: {
    defense: 200,
    shelterDamageMultiplier: 0,
    breakingAttackDamageTakenMultiplier: 1,
    resistances: {
      physical: { percent: 0, damageTakenMultiplier: 1 },
      heat: { percent: 0, damageTakenMultiplier: 1 },
      electric: { percent: 20, damageTakenMultiplier: 1 },
      cryo: { percent: 0, damageTakenMultiplier: 1 },
      nature: { percent: 0, damageTakenMultiplier: 1 },
      ether: { percent: 0, damageTakenMultiplier: 1 },
    },
  },
  stagger: {
    maximum: 300,
    knotThresholds: [0.5],
    knotBreakDurationFrames: 60,
    brokenDurationFrames: 300,
    finisherSpRecovery: 100,
  },
};

function healQueries(
  controlledId: string,
  casterId = 'operator',
): NonNullable<OperatorEffectContext['queryTargets']> {
  const queries = new TargetContextOperationExecutor(casterId, {
    mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
    ownerSpawned: () => [],
  });
  return (query, context) =>
    query.kind === 'mainCharacter'
      ? [{ kind: 'operator', operatorId: controlledId }]
      : queries.queryTargets(query, context);
}

function createContext(): OperatorEffectContext & { program: CompiledSkillProgram } {
  return {
    queryTargets: healQueries('operator'),
    program: {
      operatorId: 'operator',
      skillGroupKey: 'battleSkill',
      skillId: 'battleSkill',
      skillType: 'battleSkill',
      skillLevel: 1,
      initialBlackboard: {},
      timelineBlockFrames: 1,
      costs: [],
      timelineActions: [],
    },
    enemy: testEnemy,
    panel: {
      operatorId: 'operator',
      level: 1,
      attributes: { strength: 0, agility: 0, intellect: 0, will: 0 },
      attack: 700,
      attackBeforeAttributeScalar: 700,
      mainAttribute: 'intellect',
      secondaryAttribute: 'will',
      health: 5000,
      defense: 0,
      criticalRate: 0.15,
      criticalDamage: 0.6,
      artsIntensity: 0,
      ultimateEnergyGainEfficiency: 1,
      skillCooldownReduction: 0,
      staggerDamagePercent: 0,
      combatModifiers: [
        { kind: 'damageBonus', damageTypes: 'electric', skillTypes: 'battleSkill', value: 0.2 },
      ],
      receipt: [],
    },
    equipmentContributions: [],
    clock: new CombatClock(),
    resources: new CombatResources(createTestResources({ ultimateEnergySystemUnlocked: false })),
    receipt: new CombatReceiptCollector(),
    semanticEvents: new CombatSemanticEventRuntime(),
  };
}

/** 本组隔离用例不发射投射物；新增相关动作时必须换实际宿主，不能靠空回调漏执行。 */
function bindBattleWithoutProjectiles(
  environment: StandardPlayerDamageEnvironment,
  context: OperatorEffectContext,
): BoundCombatBattleRuntimes {
  return environment.runtimeOptions.bindBattleRuntime!({
    ...context,
    operators: [
      {
        operatorId: context.sourceOperatorId ?? context.program.operatorId,
        panel: context.panel,
        buffDefinitions: context.buffDefinitions,
      },
    ],
    resolveProjectileRuntimeDependencies: () => ({
      launchProjectile: () => {
        throw new Error('fixture does not support projectile launches');
      },
      createCallbackSkillHost: () => {
        throw new Error('fixture does not support callback skills');
      },
    }),
  })!;
}

function createEnvironment(
  enemy: CombatEnemyProgram = testEnemy,
  criticalSample = 1,
  randomMode?: 'expected' | 'sampled',
): StandardPlayerDamageEnvironment {
  return new StandardPlayerDamageEnvironment({
    enemyPrograms: new Map([['enemy', enemy]]),
    criticalSamples: { nextCriticalSample: () => criticalSample },
    ...(randomMode === undefined ? {} : { randomMode }),
    resolveNonRandomRuntimeSnapshot: () => ({
      runtimeExtensionMultiplier: 1,
      appliesIgniteDamageMultiplier: false,
      appliesPhysicalInflictionDamageMultiplier: false,
    }),
  });
}

it('拒绝程序和目录中身份不一致的敌人', () => {
  const { options } = createEnvironment();
  expect(
    () =>
      new StandardPlayerDamageEnvironment({
        ...options,
        enemyPrograms: new Map([['enemy:a', { ...testEnemy, id: 'enemy:b' }]]),
      }),
  ).toThrow('inconsistent program identity');
});

it('同一份编译结果可用于两场战斗，切面不能把两个敌人绑到同一份生命账本', () => {
  const options = {
    ...createEnvironment().options,
    enemyPrograms: new Map([
      ['enemy:a', testEnemy],
      ['enemy:b', testEnemy],
    ]),
  };
  const first = new StandardPlayerDamageEnvironment(options);
  const second = new StandardPlayerDamageEnvironment(options);
  first.enemyVitals.takeDamage(1);
  expect(second.enemyVitals.health).toBe(testEnemy.health);
  const saved = structuredClone(first.runtimeState);
  const a = saved.enemies.get('enemy:a')!;
  const b = saved.enemies.get('enemy:b')!;
  saved.enemies.set('enemy:b', { ...b, vitals: a.vitals });
  expect(() => new StandardPlayerDamageEnvironment({ ...options, restoredState: saved })).toThrow(
    'shares another',
  );
});

it('敌人实例独立持有生命和同名 Buff，切面恢复保留各自账本', () => {
  const base = createEnvironment();
  const { defenderAttributes } = testEnemy;
  const resistantEnemy = {
    ...testEnemy,
    defenderAttributes: {
      ...defenderAttributes,
      resistances: {
        ...defenderAttributes.resistances,
        electric: { percent: 45, damageTakenMultiplier: 1 },
      },
    },
  };
  const receipt = new CombatReceiptCollector();
  const environment = new StandardPlayerDamageEnvironment({
    ...base.options,
    enemyPrograms: new Map([
      ['enemy', testEnemy],
      ['enemy:a', resistantEnemy],
      ['enemy:b', testEnemy],
    ]),
  });
  const damageContext: OperatorEffectContext = {
    ...createContext(),
    receipt,
    queryTargets: (_query, context) =>
      context.actionInputTargets?.[0] === undefined ? [] : [context.actionInputTargets?.[0]],
  };
  bindBattleWithoutProjectiles(environment, damageContext);
  const a = environment.enemyInstance('enemy:a')!;
  const b = environment.enemyInstance('enemy:b')!;
  const originalMaximum = a.vitals.maxHealth;
  const executor = testCombatOperations(
    environment.runtimeOptions.createOperatorEffects(damageContext),
  );
  const primaryHealth = environment.enemyVitals.health;
  const bHealth = b.vitals.health;
  const aHealth = a.vitals.health;
  a.buffs.attributes.setRawValue('PulseResistance', 15);
  executor.execute(
    { ...damageStep, parameters: { ...damageStep.parameters, target: 'actionInputTarget' } },
    {
      blackboard: new ActionBlackboard(),
      actionInputTargets: singleTargetList({ kind: 'enemy', enemyId: 'enemy:a' }),
    },
  );
  expect(a.vitals.health).toBeLessThan(aHealth);
  expect(receipt.entries.find(entry => entry.event === 'DamageApplied')).toMatchObject({
    targetId: 'enemy:a',
    data: { enemyBaseResistancePercent: 45, enemyResistancePercent: 15 },
  });
  const primaryPoise = environment.enemyVitals.poise;
  const otherPoise = b.vitals.poise;
  const targetPoise = a.vitals.poise;
  executor.execute(
    { kind: 'dealStagger', parameters: { value: 10, target: 'actionInputTarget' } },
    {
      blackboard: new ActionBlackboard(),
      actionInputTargets: singleTargetList({ kind: 'enemy', enemyId: 'enemy:a' }),
    },
  );
  expect(a.vitals.poise).toBeLessThan(targetPoise);
  expect(b.vitals.poise).toBe(otherPoise);
  expect(environment.enemyVitals.poise).toBe(primaryPoise);
  expect(b.vitals.health).toBe(bHealth);
  expect(environment.enemyVitals.health).toBe(primaryHealth);
  const buff = (amount: number) => ({
    id: 'same-buff',
    stackingType: 'unlimited' as const,
    attributeModifiers: [
      {
        attribute: 'MaxHp',
        timing: 'runtime' as const,
        values: attributeModifierValues('baseAddition', amount),
      },
    ],
  });
  a.buffs.add(buff(100), 'enemy:a');
  b.buffs.add(buff(200), 'enemy:b');
  a.vitals.takeDamage(30);
  expect(a.vitals.maxHealth).toBe(originalMaximum + 100);
  expect(b.vitals.maxHealth).toBe(originalMaximum + 200);
  expect(
    environment.runtimeOptions.readSourceAttributeValue!('enemy:b', {
      attribute: { kind: 'specific', key: 'maxHealth' },
      stage: 'finalNonConverted',
    }),
  ).toBe(originalMaximum + 200);
  expect(environment.enemyVitals.maxHealth).toBe(originalMaximum);
  const saved = structuredClone(environment.runtimeState);
  const restored = new StandardPlayerDamageEnvironment({
    ...environment.options,

    restoredState: saved,
  });
  bindBattleWithoutProjectiles(restored, createContext());
  const restoredA = restored.enemyInstance('enemy:a')!;
  expect(restoredA.vitals.health).toBe(a.vitals.health);
  expect(restoredA.vitals.maxHealth).toBe(a.vitals.maxHealth);
  restoredA.vitals.takeDamage(50);
  expect(restoredA.vitals.health).toBe(a.vitals.health - 50);
  expect(restored.enemyInstance('enemy:b')!.vitals.health).toBe(b.vitals.health);
  expect(restored.enemyVitals.health).toBe(environment.enemyVitals.health);
  expect(restored.runtimeState.enemies.get('enemy:a')!.buffs).toBe(restoredA.buffs.runtimeState);
});

it('显式攻击者使用所选干员的面板和事件端口，保留原技能身份', () => {
  const context = createContext();
  const environment = createEnvironment();
  const executor = testCombatOperations(environment.runtimeOptions.createOperatorEffects(context));
  if (context.panel === undefined) throw new Error('fixture panel');
  environment.runtimeOptions.createOperatorBuffRuntime!('other', {
    ...context.panel,
    operatorId: 'other',
    attack: 1400,
    attackBeforeAttributeScalar: 1400,
    criticalRate: 0,
    staggerDamagePercent: 1,
    combatModifiers: [],
  });
  const originalPreparation = vi.fn();
  const selectedPreparation = vi.fn();
  environment.eventsFor('operator').registerAction('beforeDamageAction', 0, originalPreparation);
  environment.eventsFor('other').registerAction('beforeDamageAction', 0, selectedPreparation);
  const skillCastInfo = {
    skillCastId: 42,
    originSkillId: 'original-skill',
    originSkillType: 'battleSkill' as const,
    nonReturnedSpCost: 100,
  };
  const actionContext = {
    blackboard: new ActionBlackboard(),
    actionOwnerId: 'operator',
    actionSourceId: 'other',
    skillCastInfo,
  };
  const step = {
    kind: 'dealDamage' as const,
    parameters: {
      attacker: 'actionSource' as const,
      target: 'enemy' as const,
      damageType: 'physical' as const,
      attackScale: 1,
      tags: [],
    },
  };
  executor.execute(step, actionContext);
  const entries = (context.receipt as CombatReceiptCollector).entries;
  const hit = entries.find(entry => entry.event === 'DamageApplied');
  expect(hit?.sourceId).toBe('other');
  // 目标防御 200：1400 × 100 / (100 + 200)。
  expect(hit?.data?.actualDamage).toBeCloseTo(1400 / 3);
  expect(originalPreparation).not.toHaveBeenCalled();
  expect(selectedPreparation).toHaveBeenCalledOnce();
  expect(selectedPreparation.mock.calls[0]![0]).toMatchObject({
    payload: { sourceId: 'other', skillCastInfo },
  });
  const beforePoise = environment.enemyVitals.poise;
  const beforeHealth = environment.enemyVitals.health;
  executor.execute(
    {
      kind: 'dealStagger',
      parameters: { attacker: 'actionSource', target: { kind: 'owner' }, value: 10 },
    },
    { ...actionContext, actionOwnerId: 'enemy' },
  );
  expect(environment.enemyVitals.poise).toBe(beforePoise - 20);
  expect(environment.enemyVitals.health).toBe(beforeHealth);
  expect(
    (context.receipt as CombatReceiptCollector).entries.find(
      entry => entry.event === 'PoiseApplied',
    )?.sourceId,
  ).toBe('other');
  expect(originalPreparation).not.toHaveBeenCalled();
  expect(selectedPreparation).toHaveBeenCalledTimes(2);
  expect(() => executor.execute(step, { ...actionContext, actionSourceId: undefined })).toThrow(
    'damage attacker has no action identity',
  );
  expect(() => executor.execute(step, { ...actionContext, actionSourceId: 'missing' })).toThrow(
    'has no resolved panel',
  );
});

function createEquipmentContext(): EquipmentEffectContext {
  const { program: _program, equipmentContributions: _contributions, ...battle } = createContext();
  return {
    ...battle,
    operatorId: 'operator',
    source: { kind: 'weaponTrait', slug: 'fixture', traitKey: 'effect' },
    handlerKey: 'additional-hit',
  };
}

it('原生爆发事件不隐式造成伤害，后续 DamageAction 只结算一次', () => {
  const context = createContext();
  // 不提供 SkillSetting，事件动作本身不应依赖伤害倍率目录。
  const environment = new StandardPlayerDamageEnvironment({
    ...createEnvironment().options,
    elementalInflictionDocument: elementalAttachments,
  });
  const executor = testCombatOperations(environment.runtimeOptions.createOperatorEffects(context));
  const events: string[] = [];
  environment
    .eventsFor('operator')
    .registerAction('beforeOutputSpellBurst', 0, () => events.push('source'));
  environment
    .eventsFor('enemy')
    .registerAction('beforeTakeSpellBurst', 0, () => events.push('target'));
  const samples = vi.spyOn(environment.options.criticalSamples, 'nextCriticalSample');
  const initialHealth = environment.enemyVitals.health;
  expect(
    executor.execute({ kind: 'triggerSpellBurst', parameters: { burstType: 'Natural' } }),
  ).toBe(true);
  expect(events).toEqual(['source', 'target']);
  expect(samples).not.toHaveBeenCalled();
  expect(environment.enemyVitals.health).toBe(initialHealth);
  const receipt = context.receipt as CombatReceiptCollector;
  expect(
    receipt.entries.some(
      entry => entry.event === 'DamageApplied' || entry.event === 'SpellBurstApplied',
    ),
  ).toBe(false);
  executor.execute(damageStep);
  expect(receipt.entries.filter(entry => entry.event === 'DamageApplied')).toHaveLength(1);
});

it.each([
  ['buff', true],
  ['buff', false],
  ['burst', true],
] as const)('%s伤害共用双方乘区，canCritical=%s保留随机数边界', (route, canCritical) => {
  const environment = new StandardPlayerDamageEnvironment({
    ...createEnvironment().options,
    spellInflictionSettings: createSkillSettings(),
    elementalInflictionDocument: {
      schemaVersion: 1,
      revision: 'damage-pipeline-test',
      buffs: [
        {
          id: 'attachment.pipeline',
          stackingType: 'unlimited',
          role: { kind: 'elementalAttachment', element: 'electric' },
          spellBurst: {
            burstType: 'Pulse',
            damageType: 'electric',
            skillSettingDataKey: '法术爆发伤害倍率',
            skillSettingColumn: 1,
            atkScaleBase: 50,
          },
          actions: {
            start:
              route === 'burst'
                ? [{ kind: 'triggerSpellBurst', burstType: 'Pulse' }]
                : [
                    {
                      kind: 'dealAttackScaledDamage',
                      damageType: 'electric',
                      attackScale: 1,
                      tags: ['electricAbnormal'],
                      canCritical,
                    },
                  ],
          },
        },
      ],
    },
  });
  const context = createContext();
  const executor = testCombatOperations(environment.runtimeOptions.createOperatorEffects(context));
  const source = environment.runtimeOptions.createOperatorBuffRuntime!('operator', context.panel);
  if (!(source instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  source.container.add(
    {
      id: 'source-scale',
      stackingType: 'unlimited',
      attributeModifiers: [
        {
          attribute: 'electricDamageIncrease',
          timing: 'runtime',
          values: attributeModifierValues('baseAddition', 0.5),
        },
      ],
      damageModifiers: [
        {
          enabledSide: 'attacker',
          processors: [{ kind: 'damageScale', side: 'attacker', zone: 'normal', addition: 0.2 }],
        },
      ],
    },
    'operator',
  );
  const target = environment.enemyInstance('enemy')!.buffRuntime;
  if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  target.container.add(
    {
      id: 'target-scale',
      stackingType: 'unlimited',
      damageModifiers: [
        {
          enabledSide: 'defender',
          processors: [{ kind: 'damageScale', side: 'defender', zone: 'normal', addition: 0.3 }],
        },
      ],
    },
    'operator',
  );
  const samples = vi.spyOn(environment.options.criticalSamples, 'nextCriticalSample');
  const absorb = vi
    .spyOn(target.container, 'absorbDamage')
    .mockImplementation((_type, value) => value / 2);
  const initialHealth = environment.enemyVitals.health;
  const preparation = vi.fn();
  environment.eventsFor('operator').registerAction('beforeDamageAction', 0, preparation);
  const skillBlackboard = new ActionBlackboard();
  executor.execute(
    {
      kind: 'applyElementalInfliction',
      parameters: { element: 'electric', isExtra: false },
    },
    {
      blackboard: skillBlackboard,
      skillCastInfo: {
        skillCastId: 42,
        originSkillId: 'attachment-source',
        originSkillType: 'battleSkill',
        nonReturnedSpCost: 100,
      },
    },
  );
  const entries = (context.receipt as CombatReceiptCollector).entries;
  const hit = entries.find(e => e.event === 'DamageApplied')!;
  expect(hit.data?.damageScaleMultiplier).toBeCloseTo(2.21);
  expect(absorb).toHaveBeenCalledOnce();
  expect(absorb.mock.calls[0]![0]).toBe('electric');
  expect(hit.data?.actualDamage).toBeCloseTo(absorb.mock.calls[0]![1] / 2);
  expect(initialHealth - environment.enemyVitals.health).toBeCloseTo(
    Number(hit.data?.actualDamage),
  );
  if (route === 'buff') {
    expect(hit.data?.buffId).toBe('attachment.pipeline');
    expect(hit.data?.canCritical).toBe(canCritical);
  } else expect(hit.data?.spellBurstType).toBe('Pulse');
  expect(preparation).toHaveBeenCalledOnce();
  expect(preparation.mock.calls[0]![0].payload.skillCastInfo.skillCastId).toBe(42);
  expect(skillBlackboard.snapshot()).toEqual({});
  expect(samples).toHaveBeenCalledTimes(canCritical ? 1 : 0);
  expect(
    entries.find(e => e.event === (route === 'buff' ? 'BuffDamageApplied' : 'SpellBurstApplied'))
      ?.data?.actualDamage,
  ).toBe(hit.data?.actualDamage);
});

it('新Buff先接收侧收集再来源侧收集，寿命读取修改结果；刷新不重放', () => {
  const environment = createEnvironment();
  environment.runtimeOptions.createOperatorEffects(createContext());
  const target = environment.enemyInstance('enemy')!.buffRuntime;
  if (!(target instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
  const order: string[] = [];
  environment.eventsFor('enemy').registerCallback('collectAddedBuffBlackboard', event => {
    order.push(event.event);
    expect(event.payload).toMatchObject({
      sourceId: 'operator',
      targetId: 'enemy',
      buffId: 'collected',
    });
    event.payload.blackboard.assignDynamic(
      'duration',
      event.payload.blackboard.getNumber('duration')! + 5,
    );
    event.payload.modifiedKeys.add('duration');
  });
  environment.eventsFor('operator').registerCallback('collectOutputBuffBlackboard', event => {
    order.push(event.event);
    event.payload.blackboard.assignDynamic(
      'duration',
      event.payload.blackboard.getNumber('duration')! * 2,
    );
  });
  const definition = {
    stackingType: 'refresh' as const,
    blackboard: { duration: 3 },
    durationSeconds: { blackboardKey: 'duration' },
  };
  const request = { buffId: 'collected', sourceId: 'operator', definition, blackboardValues: {} };
  target.applyScoped(request);
  const first = target.container.buffs[0]!;
  expect(order).toEqual(['collectAddedBuffBlackboard', 'collectOutputBuffBlackboard']);
  expect(first.remainingDuration).toBe(16);
  const state = structuredClone(target.container.buffs[0]!.runtimeState);
  expect(state.modifiedBlackboardKeys).toEqual(new Set(['duration']));
  target.applyScoped(request);
  expect(order).toHaveLength(2);
});

it.each(['criticalRate', 'criticalDamageIncrease'] as const)(
  '即时 %s 最终乘法作用于完整面板，结束后下一击恢复',
  attribute => {
    const original = createContext();
    const context = {
      ...original,
      program: { ...original.program, statModifiers: { criticalRate: 0.3 } },
    };
    const environment = createEnvironment(testEnemy, 0.1);
    const samples = vi.spyOn(environment.options.criticalSamples, 'nextCriticalSample');
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const blackboard = new ActionBlackboard({ multiplier: 0, atk_scale_lance: 1 });
    const runtime = new CombatActionSequenceRuntime(executor, { blackboard });
    // 原生形状 → 公共投影 → 正式编译 → 实际环境；不用手写运行时修正绕过生成链。
    const raw = {
      $type: 'Beyond.Gameplay.Core.DamageAction+DamageActionData, Gameplay.Beyond',
      isEnable: true,
      priorityLevel: 'Default',
      priorityOffset: 0,
      serverActionIndex: 0,
      alwaysNext: true,
      attacker: 'ActionSource',
      targetSettings: targetFixture('Target'),
      effectSource: targetFixture('Source'),
      hitEnvironment: false,
      hitEnvData: {},
      damageUnits: [
        {
          damageType: 'Physical',
          damageAttributeType: 'Hp',
          simpleCalculation: true,
          atkScale: scalarFixture(0, 'atk_scale_lance'),
          takeAtkSnapshot: false,
          damageDecorateMask: 0,
          controlEffectRoll: true,
          onlyEnableForMainChar: false,
          damageProcessors: [],
          ignoreDamageImmuneLevel: 'None',
          ignorePoiseImmune: false,
          reduceDamageForGuard: false,
          reduceDamageForGuardRatio: 1,
          gainCost: false,
          costDataList: [],
          playDefaultHitEffect: false,
          playHitEffect: false,
          effectData: {},
          playHitSound: false,
          hitSoundData: {},
          playHitFlashEffect: false,
          hideMainCharHpScreenEffect: false,
          hidePoiseUIEffect: false,
          enablePoiseBreakTimeDilation: false,
          damageVisualImportance: 'Level0',
          enableDamageVisualCoalition: false,
          damageVisualCoalitionGroupKey: '',
          alwaysStartNewCoalition: false,
          alwaysEndCoalition: false,
          updatePositionOnCoalition: false,
        },
      ],
    };
    const projected = compileEventTargetSimpleDamageOperationSource(
      parseDamageActionSource(
        {
          ...raw,
          damageUnits: [
            {
              ...raw.damageUnits[0]!,
              damageProcessors: [
                {
                  $type: 'Beyond.Gameplay.Core.InstantModifyAttribute, Gameplay.Beyond',
                  modifyTargetSide: 'Attacker',
                  modifier: {
                    modifyAttributeType: 'Specific',
                    attributeType:
                      attribute === 'criticalRate' ? 'CriticalRate' : 'CriticalDamageIncrease',
                    formulaItem: 'FinalMultiplier',
                    param: scalarFixture(0, 'multiplier'),
                  },
                },
              ],
            },
          ],
        },
        'critical.damage',
        {},
      ),
      'critical.damage',
      {
        graph: createActionGraphBuilder(),
        actionOwnerTarget: 'caster',
        actionSourceTarget: 'caster',
        actionTargetTarget: 'enemy',
      },
    );
    const sequence = runtime.createSequence(
      chainEntry(`critical-projected-${attribute}`, [projected as ActionGraphStep]),
      {
        blackboard,
        actionOwnerId: 'operator',
        actionSourceId: 'operator',
        actionInputTargets: singleTargetList({ kind: 'enemy', enemyId: 'enemy' }),
      },
    );
    sequence.executeInstant();
    expect(samples).toHaveBeenCalledTimes(attribute === 'criticalRate' ? 0 : 1);
    executor.execute(damageStep);
    blackboard.assignDynamic('multiplier', 1);
    sequence.executeInstant();
    const hits = (context.receipt as CombatReceiptCollector).entries.filter(
      entry => entry.event === 'DamageApplied',
    );
    expect(hits).toHaveLength(3);
    expect(hits[0]!.data?.criticalMultiplier).toBe(1);
    expect(hits[0]!.data?.isCritical).toBe(attribute !== 'criticalRate');
    expect(hits[1]!.data?.criticalMultiplier).toBe(1.6);
    expect(hits[2]!.data?.criticalMultiplier).toBe(1.6);
    expect(samples).toHaveBeenCalledTimes(attribute === 'criticalRate' ? 2 : 3);
  },
);

it.each(['burst', 'buff'] as const)(
  '%s 旁路读取完整暴击属性，不重复加入面板或继承技能加成',
  route => {
    const run = (sample: number, finalMultiplier: number, canCritical = true) => {
      const nextCriticalSample = vi.fn(() => sample);
      const base = createContext();
      const context = {
        ...base,
        program: { ...base.program, statModifiers: { criticalRate: 0.8 } },
      };
      const environment = new StandardPlayerDamageEnvironment({
        enemyPrograms: new Map([['enemy', testEnemy]]),
        criticalSamples: { nextCriticalSample },
        resolveNonRandomRuntimeSnapshot: () => ({
          runtimeExtensionMultiplier: 1,
          appliesIgniteDamageMultiplier: false,
          appliesPhysicalInflictionDamageMultiplier: false,
        }),

        spellInflictionSettings: createSkillSettings(),
        elementalInflictionDocument: {
          schemaVersion: 1,
          revision: 'critical-test',
          buffs: [
            {
              id: 'attachment.electric',
              stackingType: 'enhanceAndRefresh',
              stackingKey: 'attachment.electric',
              maxStackCount: 4,
              durationSeconds: 10,
              role: { kind: 'elementalAttachment', element: 'electric' },
            },
            {
              id: 'burst.electric',
              stackingType: 'unlimited',
              durationSeconds: 5,
              triggerIntervalSeconds: 1,
              waitFirstTriggerInterval: true,
              maxTriggerCount: 1,
              role: { kind: 'elementalBurst', element: 'electric' },
              actions: {
                trigger:
                  route === 'burst'
                    ? [{ kind: 'triggerSpellBurst', burstType: 'Pulse' }]
                    : [
                        {
                          kind: 'dealAttackScaledDamage',
                          damageType: 'electric',
                          attackScale: 1,
                          tags: [],
                          canCritical,
                        },
                      ],
              },
              spellBurst: {
                burstType: 'Pulse',
                damageType: 'electric',
                skillSettingDataKey: '法术爆发伤害倍率',
                skillSettingColumn: 1,
                atkScaleBase: 50,
              },
            },
          ],
        },
      });
      const executor = testCombatOperations(
        environment.runtimeOptions.createOperatorEffects(context),
      );
      const owner = environment.runtimeOptions.createOperatorBuffRuntime!(
        'operator',
        context.panel,
      );
      if (!(owner instanceof BuffDefinitionOperationTarget))
        throw new Error('fixture Buff runtime');
      owner.container.attributes.addModifier(
        createCombatAttributeModifier(
          'criticalRate',
          attributeModifierValues('finalMultiplier', finalMultiplier),
          ATTRIBUTE_MODIFIER_SOURCES.buff,
          'runtime',
        ),
      );
      owner.container.attributes.addModifier(
        createCombatAttributeModifier(
          'criticalDamageIncrease',
          attributeModifierValues('finalMultiplier', 2),
          ATTRIBUTE_MODIFIER_SOURCES.buff,
          'runtime',
        ),
      );
      for (let i = 0; i < 2; i++)
        executor.execute({
          kind: 'applyElementalInfliction',
          parameters: { element: 'electric', isExtra: false },
        });
      for (let frame = 0; frame < 31; frame++)
        environment.enemyInstance('enemy')!.buffRuntime.advanceFrame();
      const hits = (context.receipt as CombatReceiptCollector).entries.filter(
        entry => entry.event === 'DamageApplied',
      );
      expect(hits).toHaveLength(1);
      if (route === 'buff') {
        expect(hits[0]).toMatchObject({
          sourceId: 'operator',
          targetId: 'enemy',
          data: {
            buffId: 'burst.electric',
            buffOwnerId: 'enemy',
            buffInstanceId: expect.any(Number),
            sourceActionId: expect.any(String),
          },
        });
        expect(hits[0]!.data).toMatchObject({
          attack: 700,
          baseDamage: 700,
          finalAttackValue: 700,
          standardCalculation: true,
          canCritical,
          skillMultiplierPercent: 100,
          enemyDefense: 200,
          enemyResistancePercent: 20,
          criticalDamageIncrease: 1.2,
        });
        const detail = hits[0]!.data!;
        expect(detail.nonCriticalDamage).toBeCloseTo((700 / 3) * 0.8);
        expect(detail.expectedDamage).toBeCloseTo(
          Number(detail.nonCriticalDamage) * Number(detail.criticalExpectationMultiplier),
        );
        if (!canCritical) {
          expect(nextCriticalSample).not.toHaveBeenCalled();
          expect(detail).toMatchObject({ criticalRate: 0, criticalExpectationMultiplier: 1 });
          expect(detail.expectedDamage).toBe(detail.nonCriticalDamage);
        }
        const audits = (context.receipt as CombatReceiptCollector).entries.filter(
          entry => entry.event === 'BuffDamageApplied',
        );
        expect(audits).toHaveLength(1);
        const applied = (context.receipt as CombatReceiptCollector).entries.find(
          entry => entry.event === 'BuffApplied' && entry.data?.buffId === 'burst.electric',
        );
        expect(applied).toBeDefined();
        expect(hits[0]!.data!.buffInstanceId).toBe(applied!.data!.instanceId);
        expect(hits[0]!.data!.buffOwnerId).toBe(applied!.targetId);
        expect(hits[0]!.data!.sourceActionId).toBe(applied!.data!.sourceActionId);
        for (const key of ['buffId', 'buffOwnerId', 'buffInstanceId', 'sourceActionId']) {
          expect(audits[0]!.data![key]).toBe(hits[0]!.data![key]);
        }
      } else {
        expect(hits[0]!.data).not.toHaveProperty('buffInstanceId');
      }
      if (finalMultiplier === 0) expect(nextCriticalSample).not.toHaveBeenCalled();
      return hits[0]!.data;
    };
    expect(run(0.2, 1)).toMatchObject({ isCritical: false, criticalMultiplier: 1 });
    expect(run(0.1, 1)).toMatchObject({ isCritical: true, criticalMultiplier: 2.2 });
    expect(run(0.1, 0)).toMatchObject({ isCritical: false, criticalMultiplier: 1 });
    if (route === 'buff')
      expect(run(0.1, 1, false)).toMatchObject({ isCritical: false, criticalMultiplier: 1 });
  },
);

it('技能编译保留即时 Atk 修正，只影响当前命中且每次读取当前黑板', () => {
  const context = createContext();
  const environment = createEnvironment();
  const executor = testCombatOperations(environment.runtimeOptions.createOperatorEffects(context));
  const blackboard = new ActionBlackboard({ bonus: 0.5 });
  const compiled = chainEntry(
    'instant-atk-modifier',
    [
      {
        kind: 'dealDamage',
        parameters: {
          ...damageStep.parameters,
          instantAttributeModifiers: [
            {
              targetSide: 'attacker',
              attribute: 'Atk',
              slot: 'baseMultiplier',
              value: { kind: 'valueNode', nodeId: 'input_1' },
              attributeTiming: 'runtime',
            },
          ],
        },
      },
    ],
    { input_1: { type: 'number', expression: { kind: 'blackboard', key: 'bonus' } } },
  );
  const runtime = new CombatActionSequenceRuntime(executor, { blackboard });
  const sequence = runtime.createSequence(compiled);
  sequence.executeInstant();
  executor.execute(damageStep);
  blackboard.assignDynamic('bonus', 1);
  sequence.executeInstant();
  executor.execute(damageStep);
  const hits = (context.receipt as CombatReceiptCollector).entries.filter(
    entry => entry.event === 'DamageApplied',
  );
  // 基础攻击 700、战技增伤 20%、防御除以 3、电抗 20%。即时攻击不残留到下一击。
  const base = ((700 * 1.2) / 3) * 0.8;
  expect(hits).toHaveLength(4);
  for (const [index, scale] of [1.5, 1, 2, 1].entries()) {
    expect(hits[index]!.data?.value).toBeCloseTo(base * scale);
  }
});

it('装备末端从真实配装上下文结算伤害，不继承触发技能或发送伪技能命中', () => {
  const environment = createEnvironment();
  const context = {
    ...createEquipmentContext(),
    semanticEvents: new CombatSemanticEventRuntime(
      environment.runtimeOptions.registerCombatAbilityEvent,
    ),
  };
  const events: unknown[] = [];
  environment
    .eventsFor('operator')
    .registerAction('outputDamage', 0, event => events.push(event.payload));
  let skillHits = 0;
  context.semanticEvents.register({
    ownerOperatorId: 'operator',
    trigger: { kind: 'skillHit', skillKey: 'battleSkill', scope: 'operator' },
    phase: 'dataAction',
    handle: () => {
      skillHits += 1;
    },
  });
  const effects = environment.runtimeOptions.createEquipmentEffects!(context);
  expect(() =>
    effects.infliction.execute({
      kind: 'applyElementalInfliction',
      parameters: { element: 'heat', isExtra: false },
    }),
  ).toThrow("does not support 'applyElementalInfliction'");
  effects.damage.execute(
    { ...damageStep, parameters: { ...damageStep.parameters, tags: [] } },
    {
      blackboard: new ActionBlackboard(),
      event: createDamageActionEvent({
        skillCastId: 42,
        originSkillId: 'trigger-skill',
        originSkillType: 'battleSkill',
        nonReturnedSpCost: 100,
      }),
    },
  );
  expect(events).toHaveLength(1);
  expect(events[0]).toMatchObject({ skillCastInfo: null });
  const hit = (context.receipt as CombatReceiptCollector).entries.find(
    entry => entry.event === 'DamageApplied',
  )!;
  expect(hit.data?.value).toBeCloseTo((700 / 3) * 0.8);
  expect(hit.data?.sourceActionId).toBe('equipment:weaponTrait:fixture:additional-hit');
  expect(hit.data?.castId).toBeUndefined();
  expect(hit.data?.skillType).toBeUndefined();
  expect(skillHits).toBe(0);
});

it('装备末端满血治疗仍按 output、receive 顺序发布事件，且不需要任何主动技能', () => {
  const context = createEquipmentContext();
  const environment = createEnvironment();
  const events: string[] = [];
  for (const event of ['outputHeal', 'receiveHeal'] as const) {
    environment.eventsFor('operator').registerAction(event, 0, current => {
      expect(current.payload).toMatchObject({
        requestedHealing: 100,
        actualHealing: 0,
        overhealing: 100,
      });
      events.push(event);
    });
  }
  const executor = testCombatOperations(
    environment.runtimeOptions.createEquipmentEffects!(context),
  );
  expect(
    executor.execute(
      {
        kind: 'heal',
        parameters: {
          target: { kind: 'fixed', target: 'caster' },
          healer: { kind: 'source' },
          amount: 100,
          tags: [],
        },
      },
      { blackboard: new ActionBlackboard(), actionSourceId: 'operator', actionOwnerId: 'operator' },
    ),
  ).toBe(true);
  expect(events).toEqual(['outputHeal', 'receiveHeal']);
});

it('按随机模式的暴击后效策略发布事件，并保留伤害动作的目标上下文', () => {
  const reached: string[] = [];
  const nonCritical = createEnvironment(testEnemy, 1);
  nonCritical
    .eventsFor('enemy')
    .registerAction('takeCriticalDamage', 0, () => reached.push('non-critical'));
  nonCritical
    .eventsFor('operator')
    .registerAction('outputCriticalDamage', 0, () => reached.push('non-critical-output'));
  expect(
    nonCritical.runtimeOptions.createOperatorEffects(createContext()).damage.execute(damageStep),
  ).toBe(true);

  const critical = createEnvironment(testEnemy, 0);
  critical.eventsFor('enemy').registerAction('takeCriticalDamage', 0, event => {
    const { payload } = event;
    const result = (payload as { result: { isCritical: boolean } }).result;
    expect(result.isCritical).toBe(true);
    expect(resolveAbilityEventActionContextBinding(event)).toEqual({
      inputTargetId: 'operator',
      triggerTargetId: 'enemy',
    });
    reached.push('critical');
  });
  critical.eventsFor('operator').registerAction('outputCriticalDamage', 0, event => {
    const { payload } = event;
    const result = (payload as { result: { isCritical: boolean } }).result;
    expect(result.isCritical).toBe(true);
    expect(resolveAbilityEventActionContextBinding(event)).toEqual({
      inputTargetId: 'enemy',
      triggerTargetId: 'operator',
    });
    reached.push('critical-output');
  });
  expect(
    critical.runtimeOptions.createOperatorEffects(createContext()).damage.execute(damageStep),
  ).toBe(true);

  const expected = createEnvironment(testEnemy, 1, 'expected');
  expected.eventsFor('enemy').registerAction('takeCriticalDamage', 0, event => {
    expect(event.payload.result.isCritical).toBe(false);
    expect(event.payload.triggersCriticalEffects).toBe(true);
    reached.push('expected');
  });
  expected.eventsFor('operator').registerAction('outputCriticalDamage', 0, event => {
    expect(event.payload.result.isCritical).toBe(false);
    expect(event.payload.triggersCriticalEffects).toBe(true);
    reached.push('expected-output');
  });
  expect(
    expected.runtimeOptions.createOperatorEffects(createContext()).damage.execute(damageStep),
  ).toBe(true);

  expect(reached).toEqual(['critical', 'critical-output', 'expected', 'expected-output']);
});

function createInflictionEnvironment(): StandardPlayerDamageEnvironment {
  const document: CombatBuffDefinitionsDocument = {
    schemaVersion: 1,
    revision: 'test',
    buffs: [
      {
        id: 'attachment.electric',
        applyTags: ['Skill/Character/Common/SpellInflict/PulseInflict'],
        stackingType: 'enhanceAndRefresh',
        stackingKey: 'attachment.electric',
        maxStackCount: 4,
        durationSeconds: 10,
        role: { kind: 'elementalAttachment', element: 'electric' },
        actions: { afterEnhance: [{ kind: 'emitElementalInflictionStarted' }] },
      },
      {
        id: 'burst.electric',
        stackingType: 'unlimited',
        role: { kind: 'elementalBurst', element: 'electric' },
      },
      {
        id: 'attachment.heat',
        applyTags: ['Skill/Character/Common/SpellInflict/FireInflict'],
        stackingType: 'enhanceAndRefresh',
        stackingKey: 'attachment.heat',
        maxStackCount: 4,
        durationSeconds: 10,
        role: { kind: 'elementalAttachment', element: 'heat' },
      },
      {
        id: 'status.electric.heat',
        stackingType: 'unlimited',
        role: {
          kind: 'compoundStatus',
          consumedElement: 'electric',
          incomingElement: 'heat',
        },
      },
    ],
  };
  return new StandardPlayerDamageEnvironment({
    enemyPrograms: new Map([['enemy', testEnemy]]),
    criticalSamples: { nextCriticalSample: () => 1 },
    resolveNonRandomRuntimeSnapshot: () => ({
      runtimeExtensionMultiplier: 1,
      appliesIgniteDamageMultiplier: false,
      appliesPhysicalInflictionDamageMultiplier: false,
    }),
    elementalInflictionDocument: document,
  });
}

/** 只有附着、没有爆发定义；重复施加时按严格定义失败。 */
function createAttachmentOnlyEnvironment(): StandardPlayerDamageEnvironment {
  const document: CombatBuffDefinitionsDocument = {
    schemaVersion: 1,
    revision: 'test',
    buffs: [
      {
        id: 'attachment.electric',
        stackingType: 'enhanceAndRefresh',
        stackingKey: 'attachment.electric',
        maxStackCount: 4,
        durationSeconds: 10,
        role: { kind: 'elementalAttachment', element: 'electric' },
      },
    ],
  };
  return new StandardPlayerDamageEnvironment({
    enemyPrograms: new Map([['enemy', testEnemy]]),
    criticalSamples: { nextCriticalSample: () => 1 },
    resolveNonRandomRuntimeSnapshot: () => ({
      runtimeExtensionMultiplier: 1,
      appliesIgniteDamageMultiplier: false,
      appliesPhysicalInflictionDamageMultiplier: false,
    }),
    elementalInflictionDocument: document,
  });
}

/** 假 SkillSetting：法术爆发伤害倍率第 1 列 = 1.5，无增强公式。 */
function createSkillSettings(): SkillSettingsDocument {
  return {
    schemaVersion: 1,
    revision: 'test',
    data: [
      {
        key: '法术爆发伤害倍率',
        values: [1.5, 2, 2.5, 3],
        enhanceFormulaKey: '',
      },
    ],
    enhanceFormulas: [],
  };
}

describe('StandardPlayerDamageEnvironment', () => {
  it.each(['heat', 'electric', 'cryo', 'nature'] as const)(
    '%s 五条真实条件由 assembly 自动注册，连续技能附着共享实体板且不重复安装',
    element => {
      for (const [deckGate, placeCombo] of [
        [0, true],
        [1, true],
        [0, false],
        [1, false],
      ] as const) {
        const context = createContext();
        const environment = new StandardPlayerDamageEnvironment({
          enemyPrograms: new Map([['enemy', testEnemy]]),
          criticalSamples: { nextCriticalSample: () => 1 },
          resolveNonRandomRuntimeSnapshot: () => ({
            runtimeExtensionMultiplier: 1,
            appliesIgniteDamageMultiplier: false,
            appliesPhysicalInflictionDamageMultiplier: false,
          }),

          elementalInflictionDocument: elementalAttachments,
          spellInflictionSettings: skillSettings,
        });
        const fixture = unityComboConditionFixture();
        const programs = parseUnityComboSkillConditionsSource(
          fixture.conditions,
          fixture.references,
          'fixture.combo',
        ).conditions.map((source, index) => {
          const compiled = compilePendingComboConditionSource(source, {
            gameplayTagRegistry: fixtureGameplayTagRegistry,
            actionOwnerTarget: 'caster',
            actionSourceTarget: 'caster',
            actionTargetTarget: 'eventTarget',
          });
          return {
            key: `${index}`,
            skillSlotKey: 'combo',
            skillKey: 'combo',
            event: compiled.event,
            immediately: source.immediately,
            initialValues: { consumed_type: 0, consumed_layer: 0 },
            sequence: compileDomainSequence(`combo-condition-${index}`, compiled),
          };
        });
        const pending: string[] = [];
        const combo = {
          ...context.program,
          operatorId: 'owner',
          skillGroupKey: 'combo',
          skillId: 'combo',
          skillType: 'comboSkill' as const,
          cooldownFrames: 300,
          costFrame: 0,
        };
        const assembly = new CombatRuntimeAssembly({
          comboSkillPendingInterval: 5,
          ...environment.runtimeOptions,
          enemyPrograms: environment.options.enemyPrograms,
          resources: context.resources.snapshot(),
          operators: [
            {
              operatorId: 'owner',
              panel: context.panel,
              // 零放置和重复放置拥有同一份常驻配置，均只安装五条条件。
              skillCooldownPrograms: [combo],
              skills: [combo],
              ...(placeCombo
                ? {
                    skillCasts: [
                      { castId: 'a', program: combo },
                      { castId: 'b', program: combo },
                    ],
                  }
                : {}),
              initialEntityBlackboard: {
                EntityBB_consumed_type: 0,
                EntityBB_wisd_greater_will: deckGate,
              },
              skillSlotGroups: [
                {
                  input: 'comboSkill' as const,
                  key: 'combo',
                  baseSkillKey: 'combo',
                  replacementSkillKeys: [],
                },
              ],
              comboConditionPrograms: programs,
            },
            {
              operatorId: 'operator',
              panel: context.panel,
              skills: [
                {
                  ...context.program,
                  timelineActions: [
                    {
                      startFrame: 0,
                      sequence: chainEntry(`combo-infliction-${element}`, [
                        {
                          kind: 'applyElementalInfliction',
                          parameters: { element, isExtra: false },
                        },
                      ]),
                    },
                  ],
                },
              ],
            },
          ],
          comboConditionEligibility: { isAlive: () => true, isSilenced: () => false },
          onPendingComboCondition: (ownerId, program, value) => {
            expect(ownerId).toBe('owner');
            expect(value).toMatchObject({
              inputTargets: [{ kind: 'operator', operatorId: 'operator' }],
              triggerTargets: [{ kind: 'enemy', enemyId: 'enemy' }],
              assignPairs: { consumed_type: 0, consumed_layer: 0 },
            });
            pending.push(program.key);
          },
        });
        expect(assembly.tryStartSkill('operator', 'battleSkill')).toBe(true);
        expect(pending).toEqual([
          ...(element === 'nature' ? ['0'] : []),
          ...(deckGate === 0 ? ['4'] : []),
        ]);
        pending.length = 0;
        assembly.advanceFrame();
        expect(assembly.tryStartSkill('operator', 'battleSkill')).toBe(true);
        expect(pending).toEqual([
          { nature: '0', heat: '1', electric: '2', cryo: '3' }[element],
          ...(deckGate === 0 ? ['4'] : []),
        ]);
        const entity =
          environment.runtimeOptions.createOperatorBuffRuntime!('owner')!.entityBlackboard!;
        expect(entity.getNumber('EntityBB_consumed_type')).toBe(
          deckGate === 0 ? { heat: 0, electric: 1, cryo: 2, nature: 3 }[element] : 0,
        );
        assembly.disposeComboSkillConditions();
        assembly.disposeComboSkillConditions();
        pending.length = 0;
        assembly.advanceFrame();
        assembly.tryStartSkill('operator', 'battleSkill');
        expect(pending).toEqual([]);
      }
    },
  );
  it('真实附着按 callback→action→combo 分派四阶段，前置检查先于 Buff 写入', () => {
    const element = 'heat';
    const context = createContext();
    const environment = new StandardPlayerDamageEnvironment({
      enemyPrograms: new Map([['enemy', testEnemy]]),
      criticalSamples: { nextCriticalSample: () => 1 },
      resolveNonRandomRuntimeSnapshot: () => ({
        runtimeExtensionMultiplier: 1,
        appliesIgniteDamageMultiplier: false,
        appliesPhysicalInflictionDamageMultiplier: false,
      }),

      elementalInflictionDocument: elementalAttachments,
      spellInflictionSettings: skillSettings,
    });
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const order: string[] = [];
    const pending: PendingComboCondition[] = [];
    const operations = testCombatOperations({ events: new EventContextConditionExecutor() });
    const entity = new ActionBlackboard({ EntityBB_type: -1 });
    for (const type of ELEMENTAL_INFLICTION_EVENTS) {
      const publisher = type.includes('Output') ? 'operator' : 'enemy';
      environment.eventsFor(publisher).registerCallback(type, () => order.push(`${type}:callback`));
      environment.eventsFor(publisher).registerAction(type, 0, () => order.push(`${type}:action`));
      environment.comboConditions.registerPendingCondition({
        event: type,
        ownerId: 'owner',
        sourceId: 'owner',
        entityBlackboard: entity,
        initialValues: {},
        operations,
        sequence: compileGraphEntry(
          'infliction-phase-combo',
          'step-0',
          {
            'step-0': {
              action: {
                kind: 'conditional',
                parameters: {
                  condition: { kind: 'conditionNode', nodeId: 'input_1' },
                },
                whenTrue: { $sequence: null },
              },
              next: null,
            },
          },
          {
            input_1: {
              type: 'boolean',
              expression: {
                kind: 'eventInflictionElementIn',
                elements: [element],
                outputKey: 'EntityBB_type',
              },
            },
          },
        ),
        isOwnerAlive: () => true,
        isOwnerSilenced: () => false,
        currentComboCooldown: () => ({ oneReady: true, maxPassedTime: 0, startCdFrame: 0 }),
        resolveTarget: id =>
          id === 'enemy'
            ? { kind: 'enemy', enemyId: 'enemy' }
            : { kind: 'operator', operatorId: id },
        onPending: p => {
          order.push(`${type}:combo`);
          pending.push(p);
          const applied = (context.receipt as CombatReceiptCollector).entries.some(
            entry => entry.event === 'BuffApplied',
          );
          expect(applied).toBe(type.startsWith('after'));
          expect(entity.getNumber('EntityBB_type')).toBe(
            { heat: 0, electric: 1, cryo: 2, nature: 3 }[element],
          );
        },
      });
    }
    expect(
      executor.execute({
        kind: 'applyElementalInfliction',
        parameters: { element, isExtra: false },
      }),
    ).toBe(true);
    expect(order).toEqual(
      ELEMENTAL_INFLICTION_EVENTS.flatMap(type => [
        `${type}:callback`,
        `${type}:action`,
        `${type}:combo`,
      ]),
    );
    expect(pending).toHaveLength(4);
    expect(pending[1]).toMatchObject({
      inputTargets: [{ kind: 'operator', operatorId: 'operator' }],
      triggerTargets: [{ kind: 'enemy', enemyId: 'enemy' }],
      assignPairs: {},
    });
  });

  it('reads MaxUltimateSp from the bound combat resource ledger', () => {
    const environment = createEnvironment();
    const baseContext = createContext();
    const context = {
      ...baseContext,
      resources: new CombatResources({
        ...baseContext.resources.snapshot(),
        ultimateEnergySystemUnlocked: true,
        squad: [
          {
            operatorId: 'operator',
            ultimateEnergy: 40,
            maxUltimateEnergy: 80,
            ultimateEnergyGainMultiplier: 1,
            allowedUltimateEnergyRecoveryTags: null,
          },
        ],
      }),
    };
    environment.runtimeOptions.createOperatorEffects(context);

    expect(
      environment.runtimeOptions.readSourceAttributeValue?.('operator', {
        attribute: { kind: 'specific', key: 'maxUltimateEnergy' },
        stage: 'armedNonConverted',
      }),
    ).toBe(80);
  });

  it('敌方来源读取敌方具体属性和最大生命值', () => {
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(createContext());
    const runtime = environment.enemyInstance('enemy')!.buffRuntime;
    if (!(runtime instanceof BuffDefinitionOperationTarget))
      throw new Error('fixture enemy Buff runtime');
    runtime.container.attributes.addModifier(
      createCombatAttributeModifier(
        'cryoAbnormalDamageIncrease',
        attributeModifierValues('addition', 0.25),
        ATTRIBUTE_MODIFIER_SOURCES.buff,
        'runtime',
      ),
    );
    const read = environment.runtimeOptions.readSourceAttributeValue!;
    const request = {
      attribute: { kind: 'specific', key: 'cryoAbnormalDamageIncrease' },
      stage: 'finalNonConverted',
      useFloor: false,
      divisor: { kind: 'constant', value: 1 },
      multiplier: { kind: 'constant', value: 1 },
      base: { kind: 'constant', value: 0 },
      targetKey: 'cryo_damage_increase',
    } as const;

    expect(read('enemy', request)).toBeCloseTo(0.25);
    expect(
      read('enemy', {
        ...request,
        attribute: { kind: 'specific', key: 'maxHealth' },
      }),
    ).toBe(10000);
  });

  it('首次施放前就能沿能力实体来源读取所属干员面板', () => {
    const environment = createEnvironment();
    bindBattleWithoutProjectiles(environment, {
      ...createContext(),
      resolveAbilitySystemSourceId: id => (id === 'ability-entity:1' ? 'operator' : id),
    });

    expect(
      environment.runtimeOptions.readSourceAttributeValue?.('ability-entity:1', {
        attribute: { kind: 'specific', key: 'maxHealth' },
        stage: 'finalNonConverted',
      }),
    ).toBe(5000);
  });

  it('副属性快照在执行时读取非转换阶段，并保留技能黑板乘加公式', () => {
    const environment = createEnvironment();
    const baseContext = createContext();
    if (baseContext.panel === undefined) throw new Error('fixture panel');
    const context = {
      ...baseContext,
      panel: {
        ...baseContext.panel,
        attributes: { ...baseContext.panel.attributes, will: 100 },
      },
    };
    environment.runtimeOptions.createOperatorEffects(context);
    const runtime = environment.runtimeOptions.createOperatorBuffRuntime?.(
      'operator',
      context.panel,
    );
    if (!(runtime instanceof BuffDefinitionOperationTarget))
      throw new Error('fixture Buff runtime');
    const read = environment.runtimeOptions.readSourceAttributeValue!;
    const blackboard = new ActionBlackboard({ sub_ratio: 0.02 });
    const executor = new ActionBlackboardOperationExecutor({
      casterId: 'operator',
      readSourceAttribute: read,
    });
    const parameters = {
      attribute: { kind: 'secondary' },
      stage: 'finalNonConverted',
      useFloor: false,
      divisor: numberInput({ kind: 'blackboard', key: 'unused-divisor' }),
      multiplier: numberInput({ kind: 'blackboard', key: 'sub_ratio' }),
      base: { kind: 'constant', value: 1 },
      targetKey: 'atb_up',
    } as const;
    const execute = () =>
      executor.execute({ kind: 'storeSourceAttributeValue', parameters }, { blackboard });
    expect(execute()).toBe(true);
    expect(blackboard.getNumber('atb_up')).toBeCloseTo(3);
    for (const [source, value] of [
      [ATTRIBUTE_MODIFIER_SOURCES.buff, 25],
      [ATTRIBUTE_MODIFIER_SOURCES.converted, 1000],
    ] as const) {
      runtime.container.attributes.addModifier(
        createCombatAttributeModifier(
          'will',
          attributeModifierValues('addition', value),
          source,
          'runtime',
        ),
      );
    }
    execute();
    expect(blackboard.getNumber('atb_up')).toBeCloseTo(3.5);
    expect(read('operator', { ...parameters, stage: 'armedNonConverted' })).toBe(100);
    blackboard.assignDynamic('sub_ratio', 0.04);
    execute();
    expect(blackboard.getNumber('atb_up')).toBeCloseTo(6);
  });

  it('applies a Buff blackboard damage bonus only while the target entity tag matches', () => {
    const environment = createEnvironment();
    const context = createContext();
    bindBattleWithoutProjectiles(environment, context);
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const operatorBuffs = environment.runtimeOptions.createOperatorBuffRuntime?.(
      'operator',
      context.panel,
    );
    if (!(operatorBuffs instanceof BuffDefinitionOperationTarget)) {
      throw new Error('operator Buff runtime is unavailable');
    }
    operatorBuffs.configureLifecycleOperations(() =>
      testCombatOperations(
        {
          buffs: new BuffOperationExecutor({
            sourceId: 'operator',
            resolveTarget: target =>
              target === 'enemy' ? environment.enemyInstance('enemy')!.buffRuntime : operatorBuffs,
            queryTargets: (query, context) =>
              new TargetContextOperationExecutor('operator', {
                mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
                ownerSpawned: () => [],
              }).queryTargets(query, context),
            resolveEventTarget: id =>
              id === 'enemy' ? environment.enemyInstance('enemy')!.buffRuntime : operatorBuffs,
          }),
        },
        executor,
      ),
    );
    operatorBuffs.apply({
      buffId: 'buff.fluorite.talent-1',
      sourceId: 'operator',
      blackboardValues: {},
      definition: {
        stackingType: 'unique',
        blackboard: { dmg_up: 0.2 },
        damageModifiers: [
          {
            enabledSide: 'attacker',
            condition: compileGraphEntry(
              'modifier-tag',
              'guard',
              {
                guard: {
                  action: {
                    kind: 'conditional',
                    parameters: { condition: { kind: 'conditionNode', nodeId: 'check' } },
                    whenTrue: { $sequence: null },
                  },
                  next: null,
                },
              },
              {
                check: {
                  type: 'boolean',
                  expression: {
                    kind: 'entityTagMatch',
                    target: { kind: 'fixed', target: 'enemy' },
                    tagQueryType: 'hasAny',
                    tags: ['Skill/Character/Common/Affixes/Slow'],
                  },
                },
              },
            ),
            processors: [
              {
                kind: 'damageScale',
                side: 'attacker',
                zone: 'normal',
                addition: { blackboardKey: 'dmg_up' },
              },
            ],
          },
        ],
      },
    });

    const healthBeforeNormalHit = environment.enemyVitals.health;
    expect(executor.execute(damageStep)).toBe(true);
    const normalDamage = healthBeforeNormalHit - environment.enemyVitals.health;

    const enemyBuffs = environment.enemyInstance('enemy')!.buffRuntime;
    if (!(enemyBuffs instanceof BuffDefinitionOperationTarget)) {
      throw new Error('enemy Buff runtime is unavailable');
    }
    enemyBuffs.container.addEntityTags(['Skill/Character/Common/Affixes/Slow']);
    const healthBeforeTaggedHit = environment.enemyVitals.health;
    expect(executor.execute(damageStep)).toBe(true);
    const taggedDamage = healthBeforeTaggedHit - environment.enemyVitals.health;

    expect(normalDamage).toBe(224);
    // 面板已有同区间 +20%，天赋再加 +20%，因此区间倍率从 1.2 变为 1.4。
    expect(taggedDamage).toBeCloseTo(normalDamage * (1.4 / 1.2));
  });

  it('runs an affixed Buff condition program against the current damage before processors', () => {
    const environment = createEnvironment();
    const context = createContext();
    bindBattleWithoutProjectiles(environment, context);
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const operatorBuffs = environment.runtimeOptions.createOperatorBuffRuntime?.(
      'operator',
      context.panel,
    );
    if (!(operatorBuffs instanceof BuffDefinitionOperationTarget))
      throw new Error('missing Buff runtime');
    const conditionOperations = testCombatOperations({
      blackboard: new ActionBlackboardOperationExecutor(),
      events: new EventContextConditionExecutor(),
    });
    operatorBuffs.configureLifecycleOperations(() => conditionOperations);
    const cast = {
      skillCastId: 42,
      originSkillId: 'battleSkill',
      originSkillType: 'battleSkill' as const,
      nonReturnedSpCost: 0,
    };
    operatorBuffs.apply({
      buffId: 'buff.effectful-modifier',
      sourceId: 'operator',
      blackboardValues: {},
      skillCastInfo: cast,
      definition: {
        stackingType: 'unique',
        affixSkillCastIdentity: 'sourceSkillCast',
        blackboard: { imbue_scale: 0.5, real_imbue_scale: 0 },
        damageModifiers: [
          {
            enabledSide: 'attacker',
            condition: compileGraphEntry(
              'affixed-modifier-condition',
              'step-0',
              {
                'step-0': {
                  action: {
                    kind: 'conditional',
                    parameters: { condition: { kind: 'conditionNode', nodeId: 'input_1' } },
                    whenTrue: { $sequence: 'scale-imbue' },
                  },
                  next: null,
                },
                'scale-imbue': {
                  action: {
                    kind: 'calculateActionValue',
                    parameters: {
                      key: 'real_imbue_scale',
                      operation: 'multiply',
                      left: { kind: 'valueNode', nodeId: 'input_2' },
                      right: { kind: 'constant', value: 1.5 },
                    },
                  },
                  next: null,
                },
              },
              {
                input_1: {
                  type: 'boolean',
                  expression: { kind: 'eventSkillCastMatchesBuffSource' },
                },
                input_2: { type: 'number', expression: { kind: 'blackboard', key: 'imbue_scale' } },
              },
            ),
            processors: [
              {
                kind: 'damageScale',
                side: 'attacker',
                zone: 'combo',
                addition: { blackboardKey: 'real_imbue_scale' },
              },
            ],
          },
        ],
      },
    });
    const before = environment.enemyVitals.health;
    expect(
      executor.execute(damageStep, { blackboard: new ActionBlackboard(), skillCastInfo: cast }),
    ).toBe(true);
    const matchingDamage = before - environment.enemyVitals.health;
    const beforeOther = environment.enemyVitals.health;
    expect(
      executor.execute(damageStep, {
        blackboard: new ActionBlackboard(),
        skillCastInfo: { ...cast, skillCastId: 43 },
      }),
    ).toBe(true);
    const otherDamage = beforeOther - environment.enemyVitals.health;
    expect(matchingDamage).toBeCloseTo(otherDamage * 1.75);
    expect(operatorBuffs.container.buffs[0]!.affixSkillCastId).toBe(42);
  });

  it('filters defender vulnerability by the current damage type', () => {
    const environment = createEnvironment();
    const context = createContext();
    bindBattleWithoutProjectiles(environment, context);
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const enemyBuffs = environment.enemyInstance('enemy')!.buffRuntime;
    if (!(enemyBuffs instanceof BuffDefinitionOperationTarget)) {
      throw new Error('enemy Buff runtime is unavailable');
    }
    enemyBuffs.configureLifecycleOperations(() =>
      testCombatOperations({ events: new EventContextConditionExecutor() }, executor),
    );
    enemyBuffs.apply({
      buffId: 'buff.spell-vulnerable',
      sourceId: 'operator',
      blackboardValues: {},
      definition: {
        stackingType: 'unique',
        damageModifiers: [
          {
            enabledSide: 'defender',
            condition: compileGraphEntry(
              'modifier-type',
              'guard',
              {
                guard: {
                  action: {
                    kind: 'conditional',
                    parameters: { condition: { kind: 'conditionNode', nodeId: 'check' } },
                    whenTrue: { $sequence: null },
                  },
                  next: null,
                },
              },
              {
                check: {
                  type: 'boolean',
                  expression: { kind: 'eventDamageTypeIn', damageTypes: ['electric'] },
                },
              },
            ),
            processors: [
              { kind: 'damageScale', side: 'defender', zone: 'vulnerable', addition: 0.3 },
            ],
          },
        ],
      },
    });

    const beforeElectric = environment.enemyVitals.health;
    expect(executor.execute(damageStep)).toBe(true);
    const electricDamage = beforeElectric - environment.enemyVitals.health;

    const physicalStep = {
      ...damageStep,
      parameters: { ...damageStep.parameters, damageType: 'physical' as const },
    };
    const beforePhysical = environment.enemyVitals.health;
    expect(executor.execute(physicalStep)).toBe(true);
    const physicalDamage = beforePhysical - environment.enemyVitals.health;

    const baseline = createEnvironment();
    const baselineExecutor = testCombatOperations(
      baseline.runtimeOptions.createOperatorEffects(createContext()),
    );
    const beforeBaseline = baseline.enemyVitals.health;
    expect(baselineExecutor.execute(physicalStep)).toBe(true);

    expect(electricDamage).toBeGreaterThan(224);
    expect(physicalDamage).toBeCloseTo(beforeBaseline - baseline.enemyVitals.health);
  });

  it('evaluates attached-Buff damage bonuses against the enemy current health ratio', () => {
    const environment = createEnvironment();
    const context = createContext();
    bindBattleWithoutProjectiles(environment, context);
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const operatorBuffs = environment.runtimeOptions.createOperatorBuffRuntime?.(
      'operator',
      context.panel,
    );
    if (!(operatorBuffs instanceof BuffDefinitionOperationTarget)) {
      throw new Error('operator Buff runtime is unavailable');
    }
    operatorBuffs.configureLifecycleOperations(() =>
      testCombatOperations(
        {
          vitals: new CombatVitalsConditionExecutor({
            queryTargets: (query, context) =>
              new TargetContextOperationExecutor('operator', {
                mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
                ownerSpawned: () => [],
              }).queryTargets(query, context),
            resolveVitals: target =>
              target.kind === 'enemy'
                ? environment.enemyInstance(target.enemyId)?.vitals
                : target.kind === 'operator'
                  ? environment.runtimeOptions.resolveOperatorVitals!(target.operatorId)
                  : undefined,
          }),
        },
        executor,
      ),
    );
    operatorBuffs.apply({
      buffId: 'buff.chen.potential-1',
      sourceId: 'operator',
      blackboardValues: { extra_dmg: 0.2, hp_remain: 0.5 },
      definition: {
        stackingType: 'unique',
        blackboard: { extra_dmg: 0, hp_remain: 0.5 },
        damageModifiers: [
          {
            enabledSide: 'attacker',
            condition: compileGraphEntry(
              'modifier-health',
              'guard',
              {
                guard: {
                  action: {
                    kind: 'conditional',
                    parameters: { condition: { kind: 'conditionNode', nodeId: 'check' } },
                    whenTrue: { $sequence: null },
                  },
                  next: null,
                },
              },
              {
                check: {
                  type: 'boolean',
                  expression: {
                    kind: 'healthCompare',
                    target: { kind: 'fixed', target: 'enemy' },
                    valueType: 'ratio',
                    operator: 'less',
                    value: { kind: 'valueNode', nodeId: 'threshold' },
                  },
                },
                threshold: { type: 'number', expression: { kind: 'blackboard', key: 'hp_remain' } },
              },
            ),
            processors: [
              {
                kind: 'damageScale',
                side: 'attacker',
                zone: 'normal',
                addition: { blackboardKey: 'extra_dmg' },
              },
            ],
          },
        ],
      },
    });

    const healthBeforeHigh = environment.enemyVitals.health;
    expect(executor.execute(damageStep)).toBe(true);
    const highHealthDamage = healthBeforeHigh - environment.enemyVitals.health;
    environment.enemyVitals.takeDamage(environment.enemyVitals.maxHealth);
    environment.enemyVitals.heal(environment.enemyVitals.maxHealth * 0.49);
    const healthBeforeLow = environment.enemyVitals.health;
    expect(executor.execute(damageStep)).toBe(true);
    const lowHealthDamage = healthBeforeLow - environment.enemyVitals.health;

    expect(highHealthDamage).toBe(224);
    expect(lowHealthDamage).toBeCloseTo(highHealthDamage * (1.4 / 1.2));
  });

  it('shares one vitals ledger across damage writes, conditions and poise', () => {
    const environment = new StandardPlayerDamageEnvironment({
      enemyPrograms: new Map([['enemy', testEnemy]]),
      criticalSamples: { nextCriticalSample: () => 1 },
      resolveNonRandomRuntimeSnapshot: () => ({
        runtimeExtensionMultiplier: 1,
        appliesIgniteDamageMultiplier: false,
        appliesPhysicalInflictionDamageMultiplier: false,
      }),
    });

    const vitals = environment.enemyInstance('enemy')!.vitals;
    expect(environment.enemyVitals).toBe(vitals);
    expect(environment.enemyInstance('enemy')?.vitals).toBe(vitals);

    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(createContext()),
    );
    expect(executor.execute(damageStep)).toBe(true);
    // 生命写入与失衡读取落在同一实例上：生命下降而失衡仍为满值，不存在两份镜像状态。
    expect(vitals.health).toBeLessThan(vitals.maxHealth);
    expect(vitals.poise).toBe(testEnemy.stagger.maximum);
    expect(environment.enemyVitals.health).toBe(vitals.health);
  });

  it('creates full-health operator ledgers and resolves the controlled heal target', () => {
    const environment = new StandardPlayerDamageEnvironment({
      enemyPrograms: new Map([['enemy', testEnemy]]),
      criticalSamples: { nextCriticalSample: () => 1 },
      resolveNonRandomRuntimeSnapshot: () => ({
        runtimeExtensionMultiplier: 1,
        appliesIgniteDamageMultiplier: false,
        appliesPhysicalInflictionDamageMultiplier: false,
      }),

      isOperatorControlled: operatorId => operatorId === 'operator:b',
    });
    const sourceBase = createContext();
    const sourceReceipt = new CombatReceiptCollector();
    const source: OperatorEffectContext = {
      ...sourceBase,
      receipt: sourceReceipt,
      program: { ...sourceBase.program, operatorId: 'operator:a' },
      panel: {
        ...sourceBase.panel!,
        operatorId: 'operator:a',
        attributes: { ...sourceBase.panel!.attributes, will: 100 },
      },
    };
    const targetBase = createContext();
    const target: OperatorEffectContext = {
      ...targetBase,
      program: { ...targetBase.program, operatorId: 'operator:b' },
      panel: { ...targetBase.panel!, operatorId: 'operator:b' },
    };
    const sourceExecutor = environment.runtimeOptions.createOperatorEffects({
      ...source,
      queryTargets: healQueries('operator:b', 'operator:a'),
    });
    environment.runtimeOptions.createOperatorEffects(target);
    const targetVitals = environment.runtimeOptions.resolveOperatorVitals!('operator:b');
    targetVitals.takeDamage(250);

    expect(
      sourceExecutor.recovery.execute(
        {
          kind: 'heal',
          parameters: {
            target: { kind: 'mainCharacter' },
            healer: { kind: 'source' },
            attribute: 'will',
            multiplier: 2,
            addition: 0,
            tags: [],
          },
        },
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator:a',
          actionOwnerId: 'operator:a',
        },
      ),
    ).toBe(true);
    expect(targetVitals.health).toBe(4950);
    expect(sourceReceipt.entries.at(-1)).toMatchObject({
      event: 'HealingApplied',
      sourceId: 'operator:a',
      targetId: 'operator:b',
      data: { requestedHealing: 200, actualHealing: 200, overhealing: 0 },
    });
  });

  it('completes healer subscriptions before receiver publication and shares each original event', () => {
    const environment = new StandardPlayerDamageEnvironment({
      enemyPrograms: new Map([['enemy', testEnemy]]),
      criticalSamples: { nextCriticalSample: () => 1 },
      resolveNonRandomRuntimeSnapshot: () => ({
        runtimeExtensionMultiplier: 1,
        appliesIgniteDamageMultiplier: false,
        appliesPhysicalInflictionDamageMultiplier: false,
      }),

      isOperatorControlled: operatorId => operatorId === 'operator:receiver',
    });
    const order: string[] = [];
    let outputPayload: unknown;
    environment.eventsFor('operator:healer').registerAction('outputHeal', 0, ({ payload }) => {
      outputPayload = payload;
      expect(payload).toMatchObject({
        sourceId: 'operator:healer',
        targetId: 'operator:receiver',
        actualHealing: 0,
      });
      order.push('output');
    });
    let receivedEvent: unknown;
    environment.eventsFor('operator:receiver').registerAction('receiveHeal', 0, event => {
      expect(event.payload).not.toBe(outputPayload);
      expect(event.payload).toEqual(outputPayload);
      receivedEvent = event;
      order.push('receive');
    });

    const context = createContext();
    const semanticEvents = new CombatSemanticEventRuntime(
      environment.runtimeOptions.registerCombatAbilityEvent,
    );
    semanticEvents.register({
      ownerOperatorId: 'operator:receiver',
      trigger: { kind: 'operatorHealed' },
      phase: 'skill',
      handle: ({ event }) => {
        expect(event).toBe(receivedEvent);
        order.push('receiverSkill');
      },
    });
    semanticEvents.register({
      ownerOperatorId: 'operator:healer',
      trigger: { kind: 'operatorHealed', role: 'source' },
      phase: 'skill',
      handle: () => order.push('healerSkill'),
    });
    const executor = environment.runtimeOptions.createOperatorEffects({
      ...context,
      queryTargets: healQueries('operator:receiver', 'operator:healer'),
      semanticEvents,
      program: { ...context.program, operatorId: 'operator:healer' },
      panel: {
        ...context.panel!,
        operatorId: 'operator:healer',
        attributes: { ...context.panel!.attributes, will: 100 },
      },
    });
    environment.runtimeOptions.createOperatorEffects({
      ...createContext(),
      program: { ...context.program, operatorId: 'operator:receiver' },
      panel: { ...context.panel!, operatorId: 'operator:receiver' },
      semanticEvents,
    });

    expect(
      executor.recovery.execute(
        {
          kind: 'heal',
          parameters: {
            target: { kind: 'mainCharacter' },
            healer: { kind: 'source' },
            attribute: 'will',
            multiplier: 1,
            addition: 0,
            tags: [],
          },
        },
        {
          blackboard: new ActionBlackboard(),
          actionSourceId: 'operator:healer',
          actionOwnerId: 'operator:healer',
        },
      ),
    ).toBe(true);
    expect(order).toEqual(['output', 'healerSkill', 'receive', 'receiverSkill']);
  });

  it('evaluates health conditions against the shared post-damage vitals', () => {
    const environment = createEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(createContext()),
    );
    expect(executor.execute(damageStep)).toBe(true);
    expect(environment.enemyVitals.health).toBeLessThan(testEnemy.health);

    const conditions = new CombatVitalsConditionExecutor({
      queryTargets: (query, context) =>
        new TargetContextOperationExecutor('operator', {
          mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
          ownerSpawned: () => [],
        }).queryTargets(query, context),
      resolveVitals: target =>
        target.kind === 'enemy'
          ? environment.enemyInstance(target.enemyId)?.vitals
          : target.kind === 'operator'
            ? environment.runtimeOptions.resolveOperatorVitals!(target.operatorId)
            : undefined,
    });
    // 生命比例已低于 1，证明条件读取的是伤害写入后的同一账本。
    expect(
      conditions.evaluate(
        {
          kind: 'healthCompare',
          target: { kind: 'fixed', target: 'enemy' },
          valueType: 'ratio',
          operator: 'less',
          value: { kind: 'constant', value: 1 },
        },
        { blackboard: new ActionBlackboard() },
      ),
    ).toBe(true);
  });

  it('executes the strict standard life-damage subset with compiled panel and enemy inputs', () => {
    const environment = createEnvironment();
    const context = {
      ...createContext(),
      semanticEvents: new CombatSemanticEventRuntime(
        environment.runtimeOptions.registerCombatAbilityEvent,
      ),
    };
    const events: string[] = [];
    context.semanticEvents.register({
      ownerOperatorId: 'operator',
      trigger: { kind: 'damageTagHit', tag: 'normalSkill', scope: 'operator' },
      phase: 'dataAction',
      handle: () => events.push(`semantic:${environment.enemyVitals.health}`),
    });
    context.semanticEvents.register({
      ownerOperatorId: 'operator',
      trigger: { kind: 'skillHit', skillKey: 'battleSkill', scope: 'operator' },
      phase: 'dataAction',
      handle: () => events.push('semantic:skill'),
    });
    for (const event of [
      'beforeDamageAction',
      'beforeCalculateDamage',
      'beforeOutputDamage',
      'outputDamage',
    ] as const) {
      environment
        .eventsFor('operator')
        .registerAction(event, 10, ({ event: current }) => events.push(current));
    }
    for (const event of ['beforeTakeDamage', 'takeDamage'] as const) {
      environment
        .eventsFor('enemy')
        .registerAction(event, 10, ({ event: current }) => events.push(current));
    }

    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );

    expect(executor.execute(damageStep)).toBe(true);
    expect(environment.enemyVitals.health).toBe(9776);
    expect(events).toEqual([
      'beforeDamageAction',
      'beforeCalculateDamage',
      'beforeTakeDamage',
      'beforeOutputDamage',
      'takeDamage',
      'outputDamage',
      'semantic:9776',
      'semantic:skill',
    ]);
  });

  it('击杀定义监听与原生监听按优先级共享同一事件', () => {
    const baseContext = createContext();
    const lowHealthEnemy = { ...testEnemy, health: 100 };
    const environment = createEnvironment(lowHealthEnemy);
    const context: OperatorEffectContext = {
      ...baseContext,
      enemy: lowHealthEnemy,
      semanticEvents: new CombatSemanticEventRuntime(
        environment.runtimeOptions.registerCombatAbilityEvent,
      ),
    };
    const events: string[] = [];
    let original: unknown;
    environment.eventsFor('operator').registerCallback('afterKillEntity', event => {
      original = event;
    });
    environment
      .eventsFor('operator')
      .registerAction('afterKillEntity', 10, () => events.push('internal:afterKillEntity'));
    context.semanticEvents.register({
      ownerOperatorId: 'operator',
      trigger: { kind: 'enemyDefeated', scope: 'operator' },
      phase: 'dataAction',
      handle: ({ event }) => {
        expect(event).toBe(original);
        expect('event' in event && event.event).toBe('afterKillEntity');
        if ('event' in event && event.event === 'afterKillEntity') {
          expect(event.payload.tags).toEqual(['canBreakWeakness']);
        }
        events.push(`defeated:${environment.enemyVitals.health}`);
      },
    });

    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    expect(
      executor.execute({
        ...damageStep,
        parameters: { ...damageStep.parameters, tags: ['canBreakWeakness'] },
      }),
    ).toBe(true);

    expect(events).toEqual(['internal:afterKillEntity', 'defeated:0']);
  });

  it('applies poise damage and recovers after the break duration', () => {
    const context = {
      ...createContext(),
      buffDefinitions: {
        [FINISHER_ELIGIBILITY_BUFF_ID]: {
          stackingType: 'unlimited' as const,
          applyTags: ['Status/CanBeBreakingAttacked'],
        },
        [POISE_BREAK_BUFF_ID]: {
          stackingType: 'unlimited' as const,
          blackboard: { dmg_up: 0.37 },
          damageModifiers: [
            {
              enabledSide: 'defender' as const,
              processors: [
                {
                  kind: 'damageScale' as const,
                  side: 'defender' as const,
                  zone: 'product' as const,
                  addition: { blackboardKey: 'dmg_up' },
                },
              ],
            },
          ],
        },
      },
    };
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );

    expect(
      executor.execute({
        ...damageStep,
        parameters: { ...damageStep.parameters, stagger: 10 },
      }),
    ).toBe(true);
    expect(environment.enemyVitals.poise).toBe(290);
    expect(receipt.entries.at(-1)).toMatchObject({
      event: 'PoiseApplied',
      data: { requestedDelta: -10, currentPoise: 290 },
    });

    expect(executor.execute({ kind: 'dealStagger', parameters: { value: 300 } })).toBe(true);
    expect(environment.enemyVitals.poise).toBe(0);
    expect(receipt.entries.at(-1)?.data?.brokePoise).toBe(true);
    const buffs = environment.enemyInstance('enemy')!
      .buffRuntime as BuffDefinitionOperationTarget<string>;
    expect(
      buffs.container.findFirstMatching({ kind: 'id', buffIds: [POISE_BREAK_BUFF_ID] })?.sourceId,
    ).toBe('operator');
    const damage = () => {
      executor.execute(damageStep);
      return receipt.entries.filter(e => e.event === 'DamageApplied').at(-1)!.data!.value as number;
    };
    const during = damage();
    expect(buffs.container.matchesEntityTags(['Status/CanBeBreakingAttacked'], 'hasAny')).toBe(
      true,
    );
    executor.execute({
      ...damageStep,
      parameters: { ...damageStep.parameters, tags: ['normalAttack', 'powerAttack'] },
    });
    expect(buffs.container.matchesEntityTags(['Status/CanBeBreakingAttacked'], 'hasAny')).toBe(
      false,
    );
    expect(buffs.container.getCountById(POISE_BREAK_BUFF_ID)).toBe(1);
    expect(environment.enemyVitals.poise).toBe(0);

    const vitalsRuntime = environment.enemyVitalsRuntime;
    expect(vitalsRuntime).not.toBeNull();
    for (let frame = 0; frame < 320; frame += 1) vitalsRuntime!.advanceFrame();
    expect(environment.enemyVitals.poise).toBe(300);
    expect(receipt.entries.some(entry => entry.event === 'PoiseRecovered')).toBe(true);
    expect(buffs.container.getCountById(POISE_BREAK_BUFF_ID)).toBe(0);
    expect(during / damage()).toBeCloseTo(1.37);
  });

  it('失衡归零缺少系统 Buff 定义时明确失败，不偷偷使用默认倍率', () => {
    const environment = createEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(createContext()),
    );
    expect(() => executor.execute({ kind: 'dealStagger', parameters: { value: 300 } })).toThrow(
      POISE_BREAK_BUFF_ID,
    );
  });

  it('applies the resolved equipment poise-output addition to every stagger hit', () => {
    const base = createContext();
    const context = {
      ...base,
      panel: { ...base.panel!, staggerDamagePercent: 0.2 },
    };
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );

    expect(
      executor.execute({
        ...damageStep,
        parameters: { ...damageStep.parameters, stagger: 10 },
      }),
    ).toBe(true);
    expect(environment.enemyVitals.poise).toBe(288);
    expect(receipt.entries.at(-1)).toMatchObject({
      event: 'PoiseApplied',
      data: { calculatedDamage: 12, requestedDelta: -12, currentPoise: 288 },
    });
  });

  it('executes index elemental infliction and consumes attachments on bursts', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createInflictionEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const step = {
      kind: 'applyElementalInfliction' as const,
      parameters: { element: 'electric' as const, isExtra: false },
    };

    expect(executor.execute(step)).toBe(true);
    expect(receipt.entries.at(-1)).toMatchObject({
      event: 'ElementalInflictionApplied',
      data: {
        requestedElement: 'electric',
        currentElement: 'electric',
        outcomeKind: 'attachmentOnly',
      },
    });

    expect(executor.execute(step)).toBe(true);
    expect(receipt.entries.at(-1)).toMatchObject({
      event: 'ElementalInflictionApplied',
      data: { outcomeKind: 'burst', currentLayers: 2 },
    });
  });

  it('publishes the actual attachment layers consumed by a different incoming element', () => {
    const environment = createInflictionEnvironment();
    const context = {
      ...createContext(),
      semanticEvents: new CombatSemanticEventRuntime(
        environment.runtimeOptions.registerCombatAbilityEvent,
      ),
    };
    environment.enemyInstance('enemy')!.buffRuntime.configureBuffConsumedObserver!(event =>
      environment.runtimeOptions.emitAbilityEvent!(event.sourceOperatorId, 'buffConsumed', {
        ...event,
        sourceId: event.sourceOperatorId,
      }),
    );
    const consumed: number[] = [];
    context.semanticEvents.register({
      ownerOperatorId: 'operator',
      trigger: { kind: 'elementalAttachmentConsumed' },
      phase: 'dataAction',
      handle: event => {
        if ('payload' in event.event && event.event.event === 'buffConsumed') {
          consumed.push(event.event.payload.layers);
        }
      },
    });
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );

    expect(
      executor.execute({
        kind: 'applyElementalInfliction',
        parameters: { element: 'electric', isExtra: false },
      }),
    ).toBe(true);
    expect(
      executor.execute({
        kind: 'applyElementalInfliction',
        parameters: { element: 'electric', isExtra: false },
      }),
    ).toBe(true);
    expect(
      executor.execute({
        kind: 'applyElementalInfliction',
        parameters: { element: 'heat', isExtra: false },
      }),
    ).toBe(true);

    expect(consumed).toEqual([2]);
  });

  it('records a burst without applying a missing burst buff definition', () => {
    const context = createContext();
    const environment = createAttachmentOnlyEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const step = {
      kind: 'applyElementalInfliction' as const,
      parameters: { element: 'electric' as const, isExtra: false },
    };

    expect(executor.execute(step)).toBe(true);
    // 定义中没有爆发条目，第二次同元素施加按严格定义失败，而不是静默跳过。
    expect(() => executor.execute(step)).toThrow(
      "buff definition is missing elemental burst 'electric'",
    );
  });

  it('executes a real spell burst with SkillSetting when the burst buff is triggered', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = new StandardPlayerDamageEnvironment({
      enemyPrograms: new Map([['enemy', testEnemy]]),
      criticalSamples: { nextCriticalSample: () => 1 },
      resolveNonRandomRuntimeSnapshot: () => ({
        runtimeExtensionMultiplier: 1,
        appliesIgniteDamageMultiplier: false,
        appliesPhysicalInflictionDamageMultiplier: false,
      }),

      elementalInflictionDocument: {
        schemaVersion: 1,
        revision: 'test',
        buffs: [
          {
            id: 'attachment.electric',
            stackingType: 'enhanceAndRefresh',
            stackingKey: 'attachment.electric',
            maxStackCount: 4,
            durationSeconds: 10,
            role: { kind: 'elementalAttachment', element: 'electric' },
          },
          {
            id: 'burst.electric',
            stackingType: 'unlimited',
            durationSeconds: 5,
            triggerIntervalSeconds: 1,
            waitFirstTriggerInterval: true,
            maxTriggerCount: 1,
            role: { kind: 'elementalBurst', element: 'electric' },
            actions: {
              trigger: [{ kind: 'triggerSpellBurst', burstType: 'Pulse' }],
            },
            spellBurst: {
              burstType: 'Pulse',
              damageType: 'electric',
              skillSettingDataKey: '法术爆发伤害倍率',
              skillSettingColumn: 1,
              atkScaleBase: 50,
            },
          },
        ],
      },
      spellInflictionSettings: createSkillSettings(),
    });
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const step = {
      kind: 'applyElementalInfliction' as const,
      parameters: { element: 'electric' as const, isExtra: false },
    };

    // 第一次施加附着；第二次触发爆发 Buff，等待 1 秒触发间隔后打出伤害。
    expect(executor.execute(step)).toBe(true);
    expect(executor.execute(step)).toBe(true);
    expect(receipt.entries.find(entry => entry.event === 'BuffApplied')).toMatchObject({
      sourceId: 'operator',
      targetId: 'enemy',
      data: {
        buffId: 'attachment.electric',
        instanceId: 1,
        layers: 1,
      },
    });
    const buffRuntime = environment.enemyInstance('enemy')!.buffRuntime;
    for (let frame = 0; frame < 31; frame += 1) buffRuntime.advanceFrame();
    const burst = receipt.entries.find(entry => entry.event === 'SpellBurstApplied');
    expect(burst).toMatchObject({
      sourceId: 'operator',
      data: { burstType: 'Pulse', skillScale: 1.5, enhanceFactor: 1 },
    });
    expect((burst?.data?.value ?? 0) as number).toBeGreaterThan(0);
    // 敌人实际掉了血（数值经过防御与抗性修正，不断言具体值）。
    expect(environment.enemyVitals.health).toBeLessThan(10000);
  });

  it('uses the resolved panel infliction-enhance attribute for spell bursts', () => {
    const baseContext = createContext();
    if (baseContext.panel === undefined) throw new Error('test fixture requires a resolved panel');
    const receipt = new CombatReceiptCollector();
    const context: OperatorEffectContext = {
      ...baseContext,
      panel: { ...baseContext.panel, artsIntensity: 2 },
      receipt,
    };
    const environment = new StandardPlayerDamageEnvironment({
      enemyPrograms: new Map([['enemy', testEnemy]]),
      criticalSamples: { nextCriticalSample: () => 1 },
      resolveNonRandomRuntimeSnapshot: () => ({
        runtimeExtensionMultiplier: 1,
        appliesIgniteDamageMultiplier: false,
        appliesPhysicalInflictionDamageMultiplier: false,
      }),

      elementalInflictionDocument: {
        schemaVersion: 1,
        revision: 'test',
        buffs: [
          {
            id: 'attachment.electric',
            stackingType: 'enhanceAndRefresh',
            stackingKey: 'attachment.electric',
            maxStackCount: 4,
            durationSeconds: 10,
            role: { kind: 'elementalAttachment', element: 'electric' },
          },
          {
            id: 'burst.electric',
            stackingType: 'unlimited',
            durationSeconds: 5,
            triggerIntervalSeconds: 1,
            waitFirstTriggerInterval: true,
            maxTriggerCount: 1,
            role: { kind: 'elementalBurst', element: 'electric' },
            actions: {
              trigger: [{ kind: 'triggerSpellBurst', burstType: 'Pulse' }],
            },
            spellBurst: {
              burstType: 'Pulse',
              damageType: 'electric',
              skillSettingDataKey: '法术爆发伤害倍率',
              skillSettingColumn: 1,
              atkScaleBase: 50,
            },
          },
        ],
      },
      spellInflictionSettings: {
        schemaVersion: 1,
        revision: 'test',
        data: [{ key: '法术爆发伤害倍率', values: [1.5, 2, 2.5, 3], enhanceFormulaKey: 'linear' }],
        enhanceFormulas: [{ key: 'linear', kind: 'linear', paramA: 0.5 }],
      },
    });
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const step = {
      kind: 'applyElementalInfliction' as const,
      parameters: { element: 'electric' as const, isExtra: false },
    };

    expect(executor.execute(step)).toBe(true);
    expect(executor.execute(step)).toBe(true);
    const buffRuntime = environment.enemyInstance('enemy')!.buffRuntime;
    for (let frame = 0; frame < 40; frame += 1) buffRuntime.advanceFrame();
    expect(receipt.entries.find(entry => entry.event === 'SpellBurstApplied')).toMatchObject({
      data: { enhanceFactor: 2 },
    });
  });

  it('fails explicitly when a burst triggers without SkillSetting data', () => {
    const context = createContext();
    const environment = new StandardPlayerDamageEnvironment({
      enemyPrograms: new Map([['enemy', testEnemy]]),
      criticalSamples: { nextCriticalSample: () => 1 },
      resolveNonRandomRuntimeSnapshot: () => ({
        runtimeExtensionMultiplier: 1,
        appliesIgniteDamageMultiplier: false,
        appliesPhysicalInflictionDamageMultiplier: false,
      }),

      elementalInflictionDocument: {
        schemaVersion: 1,
        revision: 'test',
        buffs: [
          {
            id: 'attachment.electric',
            stackingType: 'enhanceAndRefresh',
            stackingKey: 'attachment.electric',
            maxStackCount: 4,
            durationSeconds: 10,
            role: { kind: 'elementalAttachment', element: 'electric' },
          },
          {
            id: 'burst.electric',
            stackingType: 'unlimited',
            durationSeconds: 5,
            triggerIntervalSeconds: 1,
            waitFirstTriggerInterval: true,
            maxTriggerCount: 1,
            role: { kind: 'elementalBurst', element: 'electric' },
            actions: {
              trigger: [{ kind: 'triggerSpellBurst', burstType: 'Pulse' }],
            },
            spellBurst: {
              burstType: 'Pulse',
              damageType: 'electric',
              skillSettingDataKey: '法术爆发伤害倍率',
              skillSettingColumn: 1,
              atkScaleBase: 50,
            },
          },
        ],
      },
    });
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const step = {
      kind: 'applyElementalInfliction' as const,
      parameters: { element: 'electric' as const, isExtra: false },
    };

    expect(executor.execute(step)).toBe(true);
    // 第二次施加触发爆发 Buff，推进 1 秒触发间隔后因缺少 SkillSetting 明确失败。
    expect(executor.execute(step)).toBe(true);
    const buffRuntime = environment.enemyInstance('enemy')!.buffRuntime;
    expect(() => {
      for (let frame = 0; frame < 40; frame += 1) buffRuntime.advanceFrame();
    }).toThrow('requires SkillSetting data');
  });

  it('records entity buff release without publishing finish or layer events', () => {
    const context = createContext();
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(context);
    const runtime = environment.runtimeOptions.createAbilityEntityBuffRuntime!(
      'entity:test',
      new ActionBlackboard(),
      { kind: 'abilityEntity', instanceId: 1 },
      [],
    );
    if (!(runtime instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    const events: string[] = [];
    for (const name of ['finishedBuff', 'buffEndsEarly', 'buffEnhanceChanged'] as const)
      environment.eventsFor('entity:test').registerCallback(name, () => events.push(name));
    runtime.container.add({ id: 'release-test', stackingType: 'unlimited' }, 'operator');
    runtime.releaseAll();
    runtime.releaseAll();
    expect(events).toEqual([]);
    const entries = (context.receipt as CombatReceiptCollector).entries;
    expect(entries.filter(entry => entry.event === 'BuffReleased')).toHaveLength(1);
    expect(entries.filter(entry => entry.event === 'BuffFinished')).toHaveLength(0);
  });

  it('records attachment expiry as a BuffFinished fact for effect segments', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createInflictionEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const step = {
      kind: 'applyElementalInfliction' as const,
      parameters: { element: 'electric' as const, isExtra: false },
    };

    expect(executor.execute(step)).toBe(true);
    const buffRuntime = environment.enemyInstance('enemy')!.buffRuntime;
    for (let frame = 0; frame < 310; frame += 1) buffRuntime.advanceFrame();

    const finished = receipt.entries.filter(entry => entry.event === 'BuffFinished');
    expect(finished.length).toBe(1);
    expect(finished[0]).toMatchObject({
      targetId: 'enemy',
      data: {
        buffId: 'attachment.electric',
        instanceId: 1,
        reason: 'lifetime',
        layers: 1,
      },
    });
  });

  it('曜夜八个存活候选只显示实际四层，恢复后替补启用与伤害完全一致', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const runtime = environment.runtimeOptions.createOperatorBuffRuntime!(
      'operator',
      context.panel,
    );
    if (!(runtime instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    const buffId = 'buff_wpn_lance_0014_damageup';
    const definition = bedazzlingNightDebut.buffDefinitions[buffId];
    for (let index = 0; index < 8; index++) {
      runtime.apply({
        buffId,
        sourceId: index % 2 === 0 ? 'operator' : 'other-source',
        blackboardValues: {
          atk_up: 0.035 + index * 0.007,
          duration2: 20,
          // 上限在组首次施加时读取；后来候选的黑板不能改变组上限。
          max_stack: index === 0 ? 4 : 7,
        },
        definition,
      });
      context.clock.advanceFrame();
    }
    expect(runtime.container.buffs.filter(buff => !buff.isFinished)).toHaveLength(8);
    expect(
      runtime.container.buffs.filter(buff => buff.isEnabled).map(buff => buff.instanceId),
    ).toEqual([5, 6, 7, 8]);
    const segments = projectBuffTimelineViz(receipt.entries, 100);
    const phase = mergeOverlappingBuffTimelineSegments(segments).find(
      segment => segment.startFrame === 7,
    )!;
    expect(phase.layers).toBe(4);
    expect(phase.members.map(member => member.instanceId)).toEqual([5, 6, 7, 8]);
    expect(new Set(phase.windows.map(window => window.instanceId)).size).toBe(8);
    expect(activeTimelineSegments(segments, 7).map(indicator => indicator.layers)).toEqual([4]);

    const savedHistory = receipt.history.snapshot();
    const originalPrefix = savedHistory.toArray();
    const saved = structuredClone({
      environment: environment.runtimeState,
      events: new Map(
        ['enemy', 'operator', 'other-source'].map(id => [
          id,
          environment.eventsFor(id).runtimeState,
        ]),
      ),
      operatorBuffs: runtime.runtimeState,
    });
    const restored = new StandardPlayerDamageEnvironment({
      ...environment.options,

      restoredState: saved.environment,
      restoredEventStates: saved.events,
      restoredOperatorBuffs: new Map([['operator', saved.operatorBuffs]]),
    });
    const restoredReceipt = new CombatReceiptCollector(savedHistory);
    const restoredContext = { ...createContext(), receipt: restoredReceipt };
    for (let frame = 0; frame < context.clock.frame; frame++) restoredContext.clock.advanceFrame();
    const restoredExecutor = testCombatOperations(
      restored.runtimeOptions.createOperatorEffects(restoredContext),
    );
    const restoredRuntime = restored.runtimeOptions.createOperatorBuffRuntime!(
      'operator',
      restoredContext.panel,
    );
    if (!(restoredRuntime instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    restoredRuntime.bindRestoredDefinitionInstances(id => (id === buffId ? definition : undefined));
    expect(restoredReceipt.entries).toEqual(originalPrefix);
    expect(
      restoredRuntime.container.buffs.filter(buff => buff.isEnabled).map(buff => buff.instanceId),
    ).toEqual([5, 6, 7, 8]);

    for (const [currentRuntime, currentContext, currentExecutor, currentReceipt] of [
      [runtime, context, executor, receipt],
      [restoredRuntime, restoredContext, restoredExecutor, restoredReceipt],
    ] as const) {
      currentExecutor.execute(damageStep);
      const before = currentReceipt.entries.length;
      for (const buff of currentRuntime.container.buffs) {
        if (buff.isEnabled) buff.enable();
        else buff.disable();
      }
      expect(currentReceipt.entries).toHaveLength(before);
      for (const instanceId of [8, 7, 6, 5]) {
        currentRuntime.container.buffs
          .find(buff => buff.instanceId === instanceId)!
          .finish('lifetime');
        const active = currentRuntime.container.buffs.filter(buff => buff.isEnabled);
        expect(active).toHaveLength(4);
        expect(
          activeTimelineSegments(
            projectBuffTimelineViz(currentReceipt.entries, 100),
            currentContext.clock.frame,
          ).map(indicator => indicator.layers),
        ).toEqual([4]);
        currentContext.clock.advanceFrame();
      }
      expect(
        currentRuntime.container.buffs.filter(buff => buff.isEnabled).map(buff => buff.instanceId),
      ).toEqual([1, 2, 3, 4]);
      currentExecutor.execute(damageStep);
    }
    expect(restoredReceipt.entries).toEqual(receipt.entries);
    expect(savedHistory.toArray()).toEqual(originalPrefix);
    expect(restored.enemyVitals.health).toBe(environment.enemyVitals.health);
    const hits = receipt.entries.filter(entry => entry.event === 'DamageApplied');
    expect(hits).toHaveLength(2);
    expect(hits[0]!.data!.value).toBeGreaterThan(hits[1]!.data!.value as number);
  });

  it('共享组跨 Buff 身份竞争，独立组同名 Buff 可同时生效，零上限不制造图标', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(context);
    const runtime = environment.runtimeOptions.createOperatorBuffRuntime!('operator');
    if (!(runtime instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    const apply = (buffId: string, stackingKey: string, priority: number, maxStackCount = 1) =>
      runtime.apply({
        buffId,
        sourceId: 'operator',
        blackboardValues: {},
        definition: {
          stackingType: 'highPriorityWithMaxStack',
          stackingKey,
          priority,
          maxStackCount,
          durationSeconds: 5,
          presentation: { showInSquadIcon: true },
        },
      });
    apply('same-icon', 'first-group', 1);
    apply('same-icon', 'second-group', 1);
    apply('suppressed-icon', 'shared-group', 1);
    apply('winner-icon', 'shared-group', 2);
    apply('zero-icon', 'zero-group', 1, 0);
    expect(
      activeTimelineSegments(projectBuffTimelineViz(receipt.entries, 30), 0).map(indicator => [
        indicator.buffId,
        indicator.layers,
      ]),
    ).toEqual([
      ['same-icon', 2],
      ['winner-icon', 1],
    ]);
    context.clock.advanceFrame();
    runtime.container
      .findFirstMatching({ kind: 'id', buffIds: ['winner-icon'] })!
      .finish('lifetime');
    expect(
      activeTimelineSegments(projectBuffTimelineViz(receipt.entries, 30), 1).map(indicator => [
        indicator.buffId,
        indicator.layers,
      ]),
    ).toEqual([
      ['same-icon', 2],
      ['suppressed-icon', 1],
    ]);
    const zero = projectBuffTimelineViz(receipt.entries, 30).find(
      segment => segment.buffId === 'zero-icon',
    )!;
    expect(zero.enabled).toBe(false);
    expect(zero.endFrame).toBe(30);
  });

  it('自动增长和消费减层也刷新摘要，静止满层不重复追加状态事实', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(context);
    const runtime = environment.runtimeOptions.createOperatorBuffRuntime!(
      'operator',
      context.panel,
    );
    if (!(runtime instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    runtime.apply({
      buffId: 'growing',
      sourceId: 'operator',
      blackboardValues: {},
      definition: {
        stackingType: 'timedGrowingEnhance',
        maxStackCount: 2,
        durationSeconds: 1,
        attributeModifiers: [{ attribute: 'Atk', slot: 'baseMultiplier', value: 0.1 }],
        presentation: { showInSquadIcon: true },
      },
    });
    const buff = runtime.container.findFirstMatching({ kind: 'id', buffIds: ['growing'] })!;
    context.clock.advanceFrame();
    buff.tick(1);
    expect(buff.enhanceCount).toBe(2);
    const count = receipt.entries.length;
    for (let index = 0; index < 60; index++) buff.tick(1 / 30);
    expect(receipt.entries).toHaveLength(count);
    context.clock.advanceFrame();
    buff.decreaseEnhanceCount(1, 'early');
    expect(buff.enhanceCount).toBe(1);
    const segments = projectBuffTimelineViz(receipt.entries, 10);
    expect(
      [0, 1, 2].map(
        frame =>
          segments.filter(segment => segment.startFrame <= frame && segment.endFrame > frame).at(-1)
            ?.attributeEffects,
      ),
    ).toEqual([
      [{ attribute: 'Atk', slot: 'baseMultiplier', value: 0.1 }],
      [
        { attribute: 'Atk', slot: 'baseMultiplier', value: 0.1 },
        { attribute: 'Atk', slot: 'baseMultiplier', value: 0.1 },
      ],
      [{ attribute: 'Atk', slot: 'baseMultiplier', value: 0.1 }],
    ]);
    expect(
      [0, 1, 2].map(frame => {
        const indicator = activeTimelineSegments(segments, frame)[0]!;
        return [indicator.layers, indicator.simpleModifierValue];
      }),
    ).toEqual([
      [1, 0.1],
      [2, undefined],
      [1, 0.1],
    ]);
    expect(receipt.entries.filter(entry => entry.event === 'BuffApplied')).toHaveLength(1);
    expect(receipt.entries.filter(entry => entry.event === 'BuffModifierChanged')).toHaveLength(2);
  });

  it('普通 Buff 的 count 黑板不会覆盖实际叠层或展示子图标', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(context);
    const runtime = environment.runtimeOptions.createOperatorBuffRuntime!('operator');
    const apply = () =>
      runtime.apply!({
        buffId: 'ordinary-counter',
        sourceId: 'operator',
        blackboardValues: { count: 99 },
        definition: {
          stackingType: 'enhanceAndRefresh',
          maxStackCount: 3,
          durationSeconds: 5,
          presentation: { showInSquadIcon: true, iconStyleInSquad: 'LifeTime' },
          childPresentations: [
            {
              buffId: 'ordinary-counter-icon',
              presentation: { showInSquadIcon: true, iconStyleInSquad: 'LifeTime' },
            },
          ],
        },
      });
    apply();
    context.clock.advanceFrame();
    apply();
    const visible = receipt.entries.filter(
      entry => entry.event === 'BuffApplied' || entry.event === 'BuffPresentationStarted',
    );
    expect(visible.map(entry => entry.data?.layers)).toEqual([1, 1, 2, 2]);
    expect(visible.every(entry => entry.data?.displayCount === undefined)).toBe(true);
  });

  it('关键词数值变化更新历史和当前图标，恢复后不重施加且静态刷新不增长回执', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(context);
    const runtime = environment.runtimeOptions.createOperatorBuffRuntime!(
      'operator',
      context.panel,
    );
    if (!(runtime instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    const definition: ResolvedSkillBuffDefinition = {
      stackingType: 'unique',
      durationSeconds: 5,
      blackboard: { rate: 0.18 },
      keywordEnhancements: [
        {
          triggerBuffIds: ['marker'],
          operation: 'add',
          targetKey: 'rate',
          initialValue: { blackboardKey: 'rate' },
          value: 0.02,
        },
      ],
      damageModifiers: [
        {
          enabledSide: 'attacker',
          processors: [
            {
              kind: 'damageScale',
              side: 'attacker',
              zone: 'normal',
              addition: { blackboardKey: 'rate' },
            },
          ],
        },
      ],
      attributeModifiers: [
        {
          attribute: 'electricDamageIncrease',
          slot: 'baseAddition',
          value: { blackboardKey: 'rate' },
        },
      ],
      presentation: { showInSquadIcon: true },
      childPresentations: [{ buffId: 'carrier-icon', presentation: { showInSquadIcon: true } }],
    };
    runtime.apply({ buffId: 'carrier', sourceId: 'operator', blackboardValues: {}, definition });
    const carrier = runtime.container.findFirstMatching({ kind: 'id', buffIds: ['carrier'] })!;
    context.clock.advanceFrame();
    runtime.container.add({ id: 'marker', stackingType: 'stack' }, 'operator');
    expect(carrier.attributeModifiers[0]!.values.baseAddition).toBeCloseTo(0.2);
    const savedHistory = receipt.history.snapshot();
    const saved = structuredClone({
      environment: environment.runtimeState,
      events: new Map([
        ['enemy', environment.eventsFor('enemy').runtimeState],
        ['operator', environment.eventsFor('operator').runtimeState],
      ]),
      operatorBuffs: runtime.runtimeState,
    });
    const originalPrefix = savedHistory.toArray();
    const restored = new StandardPlayerDamageEnvironment({
      ...environment.options,

      restoredState: saved.environment,
      restoredEventStates: saved.events,
      restoredOperatorBuffs: new Map([['operator', saved.operatorBuffs]]),
    });
    const restoredReceipt = new CombatReceiptCollector(savedHistory);
    const restoredContext = { ...createContext(), receipt: restoredReceipt };
    restoredContext.clock.advanceFrame();
    bindBattleWithoutProjectiles(restored, restoredContext);
    const restoredRuntime = restored.runtimeOptions.createOperatorBuffRuntime!('operator');
    if (!(restoredRuntime instanceof BuffDefinitionOperationTarget)) throw new Error('fixture');
    restoredRuntime.bindRestoredDefinitionInstances(id =>
      id === 'carrier' ? definition : { stackingType: 'stack' },
    );
    // 恢复后的首次刷新仍是原值，不能重复发布伤害修正、挤占后续回执序号。
    const restoredCarrier = restoredRuntime.container.findFirstMatching({
      kind: 'id',
      buffIds: ['carrier'],
    })!;
    restoredCarrier.refreshAttributeModifierValues();
    expect(restoredReceipt.entries).toEqual(originalPrefix);
    restoredContext.clock.advanceFrame();
    restoredRuntime.container.add({ id: 'marker', stackingType: 'stack' }, 'operator');
    const count = restoredReceipt.entries.length;
    for (let index = 0; index < 60; index++) restoredCarrier.refreshAttributeModifierValues();
    expect(restoredReceipt.entries).toHaveLength(count);
    expect(restoredCarrier.attributeModifiers[0]!.values.baseAddition).toBeCloseTo(0.22);
    expect(carrier.attributeModifiers[0]!.values.baseAddition).toBeCloseTo(0.2);
    expect(savedHistory.toArray()).toEqual(originalPrefix);
    const changes = restoredReceipt.entries.filter(entry => entry.event === 'BuffModifierChanged');
    expect(changes).toHaveLength(2);
    expect(changes[0]!.data!.simpleModifierValue).toBeCloseTo(0.2);
    expect(changes[1]!.data!.simpleModifierValue).toBeCloseTo(0.22);
    expect(changes[1]!.buffDamageEffects?.[0]?.addition).toBeCloseTo(0.22);
    const segments = projectBuffTimelineViz(restoredReceipt.entries, 10);
    for (const buffId of ['carrier', 'carrier-icon']) {
      const values = segments.filter(segment => segment.buffId === buffId);
      expect(values.map(segment => [segment.startFrame, segment.endFrame, segment.layers])).toEqual(
        [
          [0, 1, 1],
          [1, 2, 1],
          [2, 10, 1],
        ],
      );
      expect(values[0]!.simpleModifierValue).toBeCloseTo(0.18);
      expect(values[1]!.simpleModifierValue).toBeCloseTo(0.2);
      expect(values[2]!.simpleModifierValue).toBeCloseTo(0.22);
      expect(values[1]!.startReason).toBe('modifierChanged');
    }
    for (const indicator of activeTimelineSegments(segments, 1))
      expect(indicator.simpleModifierValue).toBeCloseTo(0.2);
    // 归零后清除旧摘要；同帧第二次变化保留序号，不能继续显示上一时刻的 22%。
    restoredCarrier.blackboard.assignDynamic('rate', 0);
    restoredCarrier.refreshAttributeModifierValues();
    const cleared = projectBuffTimelineViz(restoredReceipt.entries, 10);
    const visible = mergeOverlappingBuffTimelineSegments(cleared);
    expect(visible.filter(segment => segment.startFrame === segment.endFrame)).toEqual([]);
    for (const buffId of ['carrier', 'carrier-icon']) {
      const phase = visible.find(segment => segment.buffId === buffId && segment.startFrame === 2)!;
      expect(phase.simpleModifierValue).toBeUndefined();
      expect(phase.windows).toHaveLength(2);
      expect(phase.windows[1]!.simpleModifierValue).toBeCloseTo(0.22);
      expect(phase.windows[1]!.startSequence).toBeLessThan(phase.startSequence!);
    }
    expect(
      activeTimelineSegments(cleared, 2).every(
        indicator => indicator.simpleModifierValue === undefined,
      ),
    ).toBe(true);
    restoredContext.clock.advanceFrame();
    restoredCarrier.finish('lifetime');
    expect(activeTimelineSegments(projectBuffTimelineViz(restoredReceipt.entries, 10), 3)).toEqual(
      [],
    );
    expect(
      restoredReceipt.entries.filter(
        entry => entry.event === 'BuffApplied' && entry.data?.buffId === 'carrier',
      ),
    ).toHaveLength(1);
  });

  it('records visible operator Buff instances with their native icon identity', () => {
    const context = createContext();
    const receipt = context.receipt as CombatReceiptCollector;
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(context);
    const runtime = environment.runtimeOptions.createOperatorBuffRuntime!('operator');

    expect(
      runtime.apply!({
        buffId: 'buff:operator-visible',
        sourceId: 'operator',
        blackboardValues: {},
        definition: {
          stackingType: 'unique',
          durationSeconds: 5,
          attributeModifiers: [{ attribute: 'Atk', slot: 'baseMultiplier', value: 0.1 }],
          presentation: {
            visible: true,
            icon: 'endaxis:icons/icon_battle_buff_atk_up',
            showInSquadIcon: true,
            iconStyleInSquad: 'LifeTime',
            abnormalColorType: 'Fire',
          },
          childPresentations: [
            {
              buffId: 'buff:operator-visible:child',
              presentation: {
                visible: true,
                icon: 'endaxis:icons/icon_battle_buff_child',
              },
            },
          ],
        },
      }),
    ).toBe(true);
    expect(receipt.entries.find(entry => entry.event === 'BuffApplied')).toMatchObject({
      event: 'BuffApplied',
      sourceId: 'operator',
      targetId: 'operator',
      data: {
        buffId: 'buff:operator-visible',
        instanceId: 1,
        layers: 1,
        sourceActionId: 'buff:operator-visible',
        simpleModifierAttribute: 'Atk',
        simpleModifierSlot: 'baseMultiplier',
        simpleModifierValue: 0.1,
        visible: true,
        icon: 'endaxis:icons/icon_battle_buff_atk_up',
        showInSquadIcon: true,
        iconStyleInSquad: 'LifeTime',
        abnormalColorType: 'Fire',
      },
    });
    expect(receipt.entries.find(entry => entry.event === 'BuffPresentationStarted')).toMatchObject({
      targetId: 'operator',
      data: {
        buffId: 'buff:operator-visible:child',
        parentBuffId: 'buff:operator-visible',
        instanceId: 1,
        sourceActionId: 'buff:operator-visible',
        icon: 'endaxis:icons/icon_battle_buff_child',
      },
    });
    for (let frame = 0; frame < 3; frame += 1) {
      context.clock.advanceFrame();
      runtime.advanceFrame!();
    }
  });

  it('真实伤害事件通过公共分派器进入 OnTakeDamage 连携条件', () => {
    const context = createContext();
    const environment = createEnvironment();
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const pending = vi.fn();
    environment.comboConditions.registerPendingCondition({
      event: 'takeDamage',
      ownerId: 'operator',
      sourceId: 'operator',
      entityBlackboard: new ActionBlackboard(),
      initialValues: null,
      sequence: compileGraphEntry(
        'take-damage-combo',
        'step-0',
        {
          'step-0': {
            action: {
              kind: 'conditional',
              parameters: {
                condition: { kind: 'conditionNode', nodeId: 'input_1' },
              },
              whenTrue: { $sequence: null },
            },
            next: null,
          },
        },
        {
          input_1: {
            type: 'boolean',
            expression: {
              kind: 'eventDamageTagsMatch',
              match: 'hasAny',
              tags: ['cryoBurst'],
            },
          },
        },
      ),
      operations: testCombatOperations({ events: new EventContextConditionExecutor() }),
      isOwnerAlive: () => true,
      isOwnerSilenced: () => false,
      currentComboCooldown: () => ({ oneReady: true, maxPassedTime: 0, startCdFrame: 0 }),
      resolveTarget: id =>
        id === 'enemy' ? { kind: 'enemy', enemyId: 'enemy' } : { kind: 'operator', operatorId: id },
      onPending: pending,
    });

    expect(
      executor.execute({
        kind: 'dealDamage',
        parameters: { damageType: 'cryo', attackScale: 1, tags: ['cryoBurst'] },
      }),
    ).toBe(true);
    expect(pending).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        inputTargets: [{ kind: 'operator', operatorId: 'operator' }],
        triggerTargets: [{ kind: 'enemy', enemyId: 'enemy' }],
      }),
    );
  });

  it('真实伤害在扣血前事件中按原生 input/trigger 身份触发主控来源连携条件', () => {
    const context = createContext();
    const environment = createEnvironment();
    const pending = vi.fn();
    environment.comboConditions.registerPendingCondition({
      event: 'beforeTakeDamage',
      ownerId: 'operator',
      sourceId: 'operator',
      entityBlackboard: new ActionBlackboard(),
      initialValues: null,
      sequence: compileGraphEntry(
        'before-take-damage-combo',
        'step-0',
        {
          'step-0': {
            action: {
              kind: 'conditional',
              parameters: { condition: { kind: 'conditionNode', nodeId: 'input_1' } },
              whenTrue: { $sequence: null },
            },
            next: null,
          },
        },
        {
          input_1: {
            type: 'boolean',
            expression: {
              kind: 'targetsEqual',
              first: { kind: 'inputTarget' },
              second: { kind: 'fixed', target: 'caster' },
            },
          },
        },
      ),
      operations: testCombatOperations({
        targets: new TargetContextOperationExecutor('operator', {
          mainTarget: () => ({ kind: 'enemy', enemyId: 'enemy' }),
          ownerSpawned: () => [],
        }),
      }),
      isOwnerAlive: () => true,
      isOwnerSilenced: () => false,
      currentComboCooldown: () => ({ oneReady: true, maxPassedTime: 0, startCdFrame: 0 }),
      resolveTarget: id =>
        id === 'enemy' ? { kind: 'enemy', enemyId: 'enemy' } : { kind: 'operator', operatorId: id },
      onPending: pending,
    });

    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    expect(
      executor.execute({
        kind: 'dealDamage',
        parameters: {
          damageType: 'physical',
          attackScale: 1,
          tags: ['normalAttackLastCombo'],
        },
      }),
    ).toBe(true);

    expect(pending).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        inputTargets: [{ kind: 'operator', operatorId: 'operator' }],
        triggerTargets: [{ kind: 'enemy', enemyId: 'enemy' }],
      }),
    );
  });

  it('真实 Buff 成功事件通过公共分派器进入 OnAddedBuff 连携条件', () => {
    const context = createContext();
    const environment = createEnvironment();
    environment.runtimeOptions.createOperatorEffects(context);
    const pending = vi.fn();
    environment.comboConditions.registerPendingCondition({
      event: 'addedBuff',
      ownerId: 'operator',
      sourceId: 'operator',
      entityBlackboard: new ActionBlackboard(),
      initialValues: null,
      sequence: compileGraphEntry(
        'added-buff-combo',
        'step-0',
        {
          'step-0': {
            action: {
              kind: 'conditional',
              parameters: {
                condition: { kind: 'conditionNode', nodeId: 'input_1' },
              },
              whenTrue: { $sequence: null },
            },
            next: null,
          },
        },
        {
          input_1: {
            type: 'boolean',
            expression: {
              kind: 'eventBuffTagsMatch',
              match: 'hasAny',
              buffTags: ['Skill/Character/Common/SpellBurst'],
            },
          },
        },
      ),
      operations: testCombatOperations({ events: new EventContextConditionExecutor() }),
      isOwnerAlive: () => true,
      isOwnerSilenced: () => false,
      currentComboCooldown: () => ({ oneReady: true, maxPassedTime: 0, startCdFrame: 0 }),
      resolveTarget: id =>
        id === 'enemy' ? { kind: 'enemy', enemyId: 'enemy' } : { kind: 'operator', operatorId: id },
      onPending: pending,
    });

    const enemyBuffs = environment.enemyInstance('enemy')!.buffRuntime;
    if (!(enemyBuffs instanceof BuffDefinitionOperationTarget)) {
      throw new Error('enemy Buff runtime is unavailable');
    }
    expect(
      enemyBuffs.apply({
        buffId: 'buff.fixture.spell-burst',
        sourceId: 'operator',
        blackboardValues: {},
        definition: {
          stackingType: 'unique',
          applyTags: ['Skill/Character/Common/SpellBurst'],
        },
      }),
    ).toBe(true);
    expect(pending).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        inputTargets: [{ kind: 'operator', operatorId: 'operator' }],
        triggerTargets: [{ kind: 'enemy', enemyId: 'enemy' }],
      }),
    );
  });
});

it.each(['beforeDamageAction', 'beforeCalculateDamage'] as const)(
  '%s 响应沿用发布的元数据对象',
  event => {
    const environment = createEnvironment();
    const operationContext = { blackboard: new ActionBlackboard() };
    let calls = 0;
    environment.eventsFor('operator').registerAction(event, 0, published => {
      withAbilityEventResponseContext(operationContext, published, undefined, () => {
        expect(operationContext).toHaveProperty('event', published);
        // toHaveProperty 是深相等；此处另验证原始对象身份。
        expect(Reflect.get(operationContext, 'event')).toBe(published);
        calls++;
      });
    });
    environment.runtimeOptions.createOperatorEffects(createContext()).damage.execute(damageStep);
    expect(calls).toBe(1);
  },
);

it.each([
  ['actionOwner', false],
  ['actionSource', false],
  ['actionOwner', true],
  ['actionSource', true],
] as const)(
  'LifeDrain 攻击者=%s、读取目标属性=%s，正确扣实际 Owner 生命且不消费暴击随机数',
  (attacker, readTarget) => {
    const environment = createEnvironment();
    const receipt = new CombatReceiptCollector();
    const context = { ...createContext(), receipt };
    const executor = testCombatOperations(
      environment.runtimeOptions.createOperatorEffects(context),
    );
    const otherContext = createContext();
    environment.runtimeOptions.createOperatorEffects({
      ...otherContext,
      program: { ...otherContext.program, operatorId: 'other' },
      panel: { ...otherContext.panel!, operatorId: 'other', health: 8000 },
    });
    const vitals = environment.runtimeOptions.resolveOperatorVitals!('other');
    const operatorVitals = environment.runtimeOptions.resolveOperatorVitals!('operator');
    const enemyHealth = environment.enemyVitals.health;
    const random = vi.spyOn(environment.options.criticalSamples, 'nextCriticalSample');
    const events: string[] = [];
    const sourceId = attacker === 'actionOwner' ? 'other' : 'operator';
    let packet: AbilityEventPayloadMap['beforeDamageAction'] | undefined;
    environment.eventsFor(sourceId).registerAction('beforeDamageAction', 0, event => {
      packet = event.payload;
      expect(packet).not.toHaveProperty('multiplyCalculationValue');
      events.push(event.event);
    });
    environment.eventsFor(sourceId).registerAction('beforeCalculateDamage', 0, event => {
      expect(event.payload).not.toBe(packet);
      expect(event.payload).not.toHaveProperty('skillCastInfo');
      events.push(event.event);
    });
    environment.eventsFor('other').registerAction('takeDamage', 0, event => {
      expect(event.payload.sourceId).toBe(sourceId);
      expect(event.payload.targetId).toBe('other');
      events.push(event.event);
    });
    const actionContext = {
      blackboard: new ActionBlackboard({ drain: 0.1 }),
      actionOwnerId: 'other',
      actionSourceId: 'operator',
    };
    const step = {
      kind: 'dealDamage' as const,
      parameters: {
        damageType: 'lifeDrain' as const,
        attacker,
        target: { kind: 'owner' as const },
        calculation: 'attribute' as const,
        calculationAttribute: 'MaxHp',
        ...(readTarget ? { attributeSource: 'target' as const } : {}),
        calculationAddition: 0,
        attackScale: numberInput({ kind: 'blackboard', key: 'drain' }),
        tags: ['dot' as const],
      },
    };
    expect(executor.execute(step, actionContext)).toBe(true);
    const expected = (readTarget || attacker === 'actionOwner' ? 8000 : 5000) * 0.1;
    expect(vitals.health).toBeCloseTo(8000 - expected);
    expect(operatorVitals.health).toBe(5000);
    expect(environment.enemyVitals.health).toBe(enemyHealth);
    expect(random).not.toHaveBeenCalled();
    expect(events).toEqual(['beforeDamageAction', 'beforeCalculateDamage', 'takeDamage']);
    expect(receipt.entries.find(entry => entry.event === 'DamageApplied')).toMatchObject({
      sourceId,
      targetId: 'other',
      data: { damageType: 'lifeDrain', value: expected, actualDamage: expected },
    });
    actionContext.blackboard.assignDynamic('drain', 0.05);
    executor.execute(step, actionContext);
    expect(vitals.health).toBeCloseTo(8000 - expected * 1.5);
    // 空间目标无法锁定为能力系统；即使没有倍率变量，也不应进入属性或伤害计算。
    expect(() =>
      executor.execute(
        { ...step, parameters: { ...step.parameters, target: 'actionInputTarget' } },
        {
          ...actionContext,
          blackboard: new ActionBlackboard(),
          actionInputTargets: singleTargetList({ kind: 'spatialPoint', pointId: 1 }),
        },
      ),
    ).not.toThrow();
    expect(vitals.health).toBeCloseTo(8000 - expected * 1.5);
  },
);

it('输出事件携带实际技能身份而不是展示组，承伤方不携带此归属', () => {
  const environment = createEnvironment();
  const context = createContext();
  const outputs: unknown[] = [];
  const targets: unknown[] = [];
  environment
    .eventsFor('operator')
    .registerAction('outputDamage', 0, event => outputs.push(event.payload));
  environment
    .eventsFor('enemy')
    .registerAction('takeDamage', 0, event => targets.push(event.payload));
  const program = { ...context.program, skillId: 'unrelated-id', skillGroupKey: 'custom-group' };
  environment.runtimeOptions
    .createOperatorEffects({ ...context, program })
    .damage.execute(damageStep);
  expect(outputs).toHaveLength(1);
  expect(outputs[0]).toHaveProperty('executingSkillId', 'unrelated-id');
  expect(targets).toHaveLength(1);
  expect(targets[0]).not.toHaveProperty('executingSkillId');
});

it('公共附着定义在额外敌人身上发布附着开始事件，不串到主敌人', () => {
  const environment = new StandardPlayerDamageEnvironment({
    ...createEnvironment().options,
    enemyPrograms: new Map([
      ['enemy', testEnemy],
      ['enemy:other', testEnemy],
    ]),
    elementalInflictionDocument: {
      schemaVersion: 1,
      revision: 'target-event',
      buffs: [
        {
          id: 'attachment.electric',
          stackingType: 'enhanceAndRefresh',
          maxStackCount: 4,
          actions: { afterEnhance: [{ kind: 'emitElementalInflictionStarted' }] },
          role: { kind: 'elementalAttachment', element: 'electric' },
        },
      ],
    },
  });
  bindBattleWithoutProjectiles(environment, createContext());
  const recipients: string[] = [];
  for (const id of ['enemy', 'enemy:other']) {
    environment.eventsFor(id).registerAction('elementalInflictionStarted', 0, () => {
      recipients.push(id);
    });
  }
  environment.enemyInstance('enemy:other')!.buffRuntime.applyScoped({
    buffId: 'attachment.electric',
    sourceId: 'operator',
    blackboardValues: {},
  });
  expect(recipients).toEqual(['enemy:other']);
});
