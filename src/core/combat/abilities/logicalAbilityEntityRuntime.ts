import type { CombatObjectRef } from '../receipt/combatReceipt';
import type { CombatFaction } from '../../../../packages/game-data-contract/src/primitives';
import { CombatVitals, type CombatVitalsSnapshot } from '../resources/combatVitals';
import type { LogicalAbilityEntityFinishReason } from '../state/foundationState';
/**
 * 单敌人模型中的逻辑能力实体目录，保存出生位置但不模拟实体移动和碰撞体。
 * 目标筛选仍使用宿主、实体身份和存活状态。
 */
import type {
  AbilityEntityTargetRef,
  LogicalAbilityEntityDefinition,
  OwnerSpawnedAbilityEntityQuery,
  EntityTargetRef,
  EnemyTargetRef,
  RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import {
  logicalAbilityEntityRuntimeId,
  runtimeTargetEntityId,
} from '../../game-data/logicalAbilityEntity';
import { ActionBlackboard, type ActionBlackboardValue } from '../actions/actionBlackboard';
import type { BuffApplicationHandle } from '../buffs/combatBuffs';
import { BuffChildren } from '../buffs/buffChildren';
import type { FrameRuntime } from '../runtime/combatFramePipeline';
import { createTimedMarkerState, type TimedMarkerSnapshot } from '../state/environmentState';
import type { ActionValueCalculation, CombatSkillCastInfo } from '../state/foundationState';
import type {
  LogicalAbilityEntityDirectoryState,
  LogicalAbilityEntityState,
} from '../state/instanceState';
import {
  TimedMarkerContainer,
  type TimedMarkerClock,
  type TimedMarkerFinishReason,
} from '../status/timedMarkers';
import type { GameplayTag } from '../tags/gameplayTags';
import { COMBAT_FRAME_INTERVAL } from '../time/combatClock';
import { AbilityEntityInstanceIdAllocator } from './abilityEntityInstanceIdAllocator';
import { EntitySkillHostGroup } from './callbackSkillHost';
import { includesRuntimeTarget, sameRuntimeTarget } from './runtimeTargetContext';
import {
  advanceAbilityEntityLifetime,
  advanceAbilityEntityRelease,
  killLogicalAbilityEntity,
} from './logicalAbilityEntityExecution';

export interface LogicalAbilityEntitySpawnRequest {
  /** 已按原生 OnStart 初始化的生命属性；目录不猜测 HP 默认值或再次求值黑板。 */
  readonly soul?: {
    readonly canBeHitIndividually?: boolean;
    readonly onlyHitByNormalAttack?: boolean;
    readonly halfBlockAngle?: number;
    readonly canBeDirectlyBuffed: boolean;
    readonly asIndividualInExcludeTargetProcessor?: boolean;
    readonly damageTransferType: 'sharedDamage';
    readonly useMainBodyPoise?: boolean;
    readonly mainBody: RuntimeTargetRef;
    readonly vitals: CombatVitalsSnapshot;
    readonly damageRatio: number;
    readonly poiseRatio: number;
  };
  /** 固定程序目录中的实体定义；独立使用实体目录时可不提供。 */
  readonly definitionProgramId?: number;
  readonly producedBy?: CombatObjectRef;
  /** 出生时传入控制器的完整来源；null 为明确不继承，undefined 为未提供。 */
  readonly skillCastInfo?: CombatSkillCastInfo | null;
  readonly abilityEntityId: string;
  readonly definition: LogicalAbilityEntityDefinition;
  readonly ownerId: string;
  readonly source: RuntimeTargetRef;
  readonly target?: RuntimeTargetRef;
  readonly targets?: readonly RuntimeTargetRef[];
  readonly allowMultiInputTarget?: boolean;
  readonly overrideDurationSeconds?: number;
  readonly dieWhenSourceDies?: boolean;
  readonly dieWhenTargetDies?: boolean;
  readonly blackboardAssignments?: Readonly<Record<string, ActionBlackboardValue>>;
  readonly blackboardValueCalculations?: Readonly<Record<string, ActionValueCalculation>>;
  readonly sourceSkillCastId?: number;
  /** 实例登记后、控制器子技能施放前完成能力系统初始化；恢复不会调用。 */
  readonly initialize?: (entity: AbilityEntityTargetRef, blackboard: ActionBlackboard) => void;
  /** 由操作解释链创建；目录只负责用实体局部时间推进和对称结束。 */
  readonly createChildRuntime?: (
    entity: RuntimeTargetRef,
    blackboard: ActionBlackboard,
  ) => LogicalAbilityEntityChildRuntime;
}

export interface LogicalAbilityEntityChildRuntime {
  readonly skillId?: string;
  start(): void;
  advance(deltaSeconds: number): void;
  finish(): void;
}

/** 控制器的当前值。子技能在实际施放时才读取目标，不能锁定创建时的那一批。 */
export type AbilityEntityController = Readonly<
  Pick<LogicalAbilityEntityState, 'source' | 'target' | 'targets' | 'allowMultiInputTarget'>
>;

type AbilityEntityView = Readonly<
  AbilityEntityController &
    Pick<
      LogicalAbilityEntityState,
      | 'instanceId'
      | 'abilityEntityId'
      | 'ownerId'
      | 'skillCastInfo'
      | 'sourceSkillCastId'
      | 'remainingDurationSeconds'
      | 'elapsedDurationSeconds'
      | 'dieWhenSourceDies'
      | 'deathBoundTarget'
      | 'isAlive'
    >
>;

export interface LogicalAbilityEntitySnapshot extends AbilityEntityView {
  readonly bornTags: readonly GameplayTag[];
  readonly childSkillId?: string;
  readonly blackboard: Readonly<Record<string, ActionBlackboardValue>>;
}

/** 每帧推进只需要稳定实体身份；不会为时间倍率或 Buff 阶段复制完整黑板。 */
export interface LogicalAbilityEntityIdentity {
  readonly instanceId: number;
  readonly abilityEntityId: string;
}

export interface LogicalAbilityEntityRuntimeHooks {
  /** 宿主阶段：Buff → 子技能时间轴 → 普通Buff回收。不是公共能力事件。 */
  tickBuffs?(entity: LogicalAbilityEntityIdentity): void;
  recycleBuffs?(entity: LogicalAbilityEntityIdentity): void;
  spawned?(snapshot: LogicalAbilityEntitySnapshot, producedBy?: CombatObjectRef): void;
  childSkillRequested?(snapshot: LogicalAbilityEntitySnapshot, skillId: string): void;
  killed?(snapshot: LogicalAbilityEntitySnapshot, reason: LogicalAbilityEntityFinishReason): void;
  soulDisabled?(entity: AbilityEntityTargetRef, mainBody: EnemyTargetRef): void;
  finished?(snapshot: LogicalAbilityEntitySnapshot, reason: LogicalAbilityEntityFinishReason): void;
  timedMarkerCreated?(snapshot: TimedMarkerSnapshot): void;
  timedMarkerFinished?(snapshot: TimedMarkerSnapshot, reason: TimedMarkerFinishReason): void;
}

interface LogicalAbilityEntityInstance {
  readonly soulVitals?: CombatVitals;
  readonly skillHosts: EntitySkillHostGroup;
  readonly state: LogicalAbilityEntityState;
  readonly identity: LogicalAbilityEntityIdentity;
  readonly blackboard: ActionBlackboard;
  readonly timedMarkers: TimedMarkerContainer;
  readonly childRuntimes: LogicalAbilityEntityChildRuntime[];
  childBuffs?: BuffChildren;
  /** 结束通知可同步触发同一宿主的清理。只在当前调用栈内有效。 */
  finishing: boolean;
  readonly resetCallbacks: Map<number, () => void>;
}

function requireDuration(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative finite number`);
  }
  return value;
}

/** 一场战斗唯一的能力实体实例目录。 */
export class LogicalAbilityEntityRuntime implements FrameRuntime {
  readonly #instances = new Map<number, LogicalAbilityEntityInstance>();
  readonly runtimeState: LogicalAbilityEntityDirectoryState;
  readonly #hooks: LogicalAbilityEntityRuntimeHooks;
  readonly #resolveDeltaSeconds: (entity: LogicalAbilityEntityIdentity) => number;
  readonly #allocateInstanceId: () => number;
  readonly #timedMarkerClocks: Partial<Record<'globalScaled', TimedMarkerClock>>;

  constructor(options: {
    readonly hooks?: LogicalAbilityEntityRuntimeHooks;
    /** 后续时间膨胀接线点；省略时使用一帧的普通实体时间。 */
    readonly resolveDeltaSeconds?: (entity: LogicalAbilityEntityIdentity) => number;
    readonly allocateInstanceId?: () => number;
    readonly timedMarkerClocks?: Partial<Record<'globalScaled', TimedMarkerClock>>;
    /** 已复制的目录数据；绑定过程不触发生成、子技能或公共事件。 */
    readonly restoredState?: LogicalAbilityEntityDirectoryState;
  }) {
    this.#hooks = options.hooks ?? {};
    this.#resolveDeltaSeconds = options.resolveDeltaSeconds ?? (() => COMBAT_FRAME_INTERVAL);
    const instanceIds = new AbilityEntityInstanceIdAllocator();
    this.#allocateInstanceId = options.allocateInstanceId ?? (() => instanceIds.allocate());
    this.#timedMarkerClocks = options.timedMarkerClocks ?? {};
    this.runtimeState = options.restoredState ?? {
      instances: new Map(),
      deadSources: [],
      soulParts: new Map(),
    };
    for (const [instanceId, state] of this.runtimeState.instances) {
      if (instanceId !== state.instanceId) {
        throw new Error(
          `AbilityEntity directory key '${instanceId}' does not match instance '${state.instanceId}'`,
        );
      }
      if (this.#instances.has(instanceId)) {
        throw new Error(`duplicate restored AbilityEntity instance id '${instanceId}'`);
      }
      this.#instances.set(instanceId, this.#bindInstance(state));
    }
  }

  /**
   * 所有实体和 Buff 容器建立后，再接回子技能与子 Buff。恢复不会调用 start 或生成事件。
   * reset 回调由持有该登记的宿主通过 bindResetCallback 单独接回。
   */
  bindRestoredRelations(options: {
    readonly createChildRuntime?: (
      entity: RuntimeTargetRef,
      blackboard: ActionBlackboard,
      state: LogicalAbilityEntityState['childSkills'][number],
    ) => LogicalAbilityEntityChildRuntime;
    readonly resolveChildBuff?: (
      reference: LogicalAbilityEntityState['childBuffs'][number],
    ) => BuffApplicationHandle | undefined;
  }): void {
    const prepared: Array<{
      readonly instance: LogicalAbilityEntityInstance;
      readonly childRuntimes: LogicalAbilityEntityChildRuntime[];
      readonly bindChildren?: () => BuffChildren;
    }> = [];
    for (const instance of this.#instances.values()) {
      if (instance.childRuntimes.length > 0 || instance.childBuffs) {
        throw new Error(`AbilityEntity '${instance.state.instanceId}' relations are already bound`);
      }
      const entity = { kind: 'abilityEntity' as const, instanceId: instance.state.instanceId };
      if (instance.state.childSkills.length > 0 && options.createChildRuntime === undefined) {
        throw new Error(
          `AbilityEntity '${instance.state.instanceId}' child skill binder is missing`,
        );
      }
      if (instance.state.childBuffs.length > 0 && options.resolveChildBuff === undefined) {
        throw new Error(
          `AbilityEntity '${instance.state.instanceId}' child Buff resolver is missing`,
        );
      }
      const childRuntimes = instance.state.childSkills.map(state =>
        options.createChildRuntime!(entity, instance.blackboard, state),
      );
      const bindChildren = instance.state.childBuffs.length
        ? BuffChildren.prepareRestore(instance.state.childBuffs, options.resolveChildBuff!)
        : undefined;
      prepared.push({ instance, childRuntimes, bindChildren });
    }
    for (const { instance, childRuntimes, bindChildren } of prepared) {
      instance.childRuntimes.push(...childRuntimes);
      instance.childBuffs = bindChildren?.();
    }
  }

  get activeCount(): number {
    return this.#instances.size;
  }

  isActive(target: RuntimeTargetRef): boolean {
    return target.kind === 'abilityEntity' && this.#instances.has(target.instanceId);
  }

  /** 未回收实体的原生存活标记；不存在与已标记死亡分开返回。 */
  isAlive(target: RuntimeTargetRef): boolean | undefined {
    return target.kind === 'abilityEntity'
      ? this.#instances.get(target.instanceId)?.state.isAlive
      : undefined;
  }

  spawn(request: LogicalAbilityEntitySpawnRequest): AbilityEntityTargetRef {
    const soulMainBody =
      request.soul === undefined ? undefined : this.mainBody(request.soul.mainBody);
    if (soulMainBody !== undefined && soulMainBody.kind !== 'enemy')
      throw new Error('Soul requires an enemy main body');
    if (
      request.soul !== undefined &&
      (!Number.isFinite(request.soul.damageRatio) || !Number.isFinite(request.soul.poiseRatio))
    )
      throw new Error('Soul transfer ratios must be finite');
    // 验证和创建独立账本先于叠层替换；失败不能回收已有实例。
    const soulVitals =
      request.soul === undefined ? undefined : new CombatVitals(request.soul.vitals);
    if (request.abilityEntityId.length === 0) throw new Error('AbilityEntity id must not be empty');
    if (
      request.sourceSkillCastId !== undefined &&
      (!Number.isInteger(request.sourceSkillCastId) || request.sourceSkillCastId <= 0)
    ) {
      throw new RangeError('AbilityEntity source skill-cast id must be a positive integer');
    }
    if (request.definition.lifetime.kind === 'limited') {
      requireDuration(request.definition.lifetime.durationSeconds, 'AbilityEntity duration');
    }
    const deathReleaseDelaySeconds = requireDuration(
      request.definition.deathReleaseDelaySeconds ?? 0,
      'AbilityEntity death release delay',
    );
    if (deathReleaseDelaySeconds >= 300) {
      throw new RangeError('AbilityEntity death release delay must be less than 300 seconds');
    }
    const maxStackingCount = request.definition.maxStackingCount;
    if (
      maxStackingCount !== undefined &&
      (!Number.isInteger(maxStackingCount) || maxStackingCount <= 0)
    ) {
      throw new RangeError('AbilityEntity max stacking count must be a positive integer');
    }
    if (request.ownerId.length === 0) throw new Error('AbilityEntity owner id must not be empty');
    if (maxStackingCount !== undefined) {
      const matching = [...this.#instances.values()].filter(
        instance =>
          !instance.finishing && instance.state.abilityEntityId === request.abilityEntityId,
      );
      while (matching.length >= maxStackingCount) {
        this.finish(
          { kind: 'abilityEntity', instanceId: matching.shift()!.state.instanceId },
          'stackingLimit',
        );
      }
    }
    // 原生先检查 lifeType；无限寿命不使用出生时长覆盖，也不启动寿命计时器。
    const remainingDurationSeconds =
      request.definition.lifetime.kind === 'infinite'
        ? null
        : request.overrideDurationSeconds === undefined
          ? request.definition.lifetime.durationSeconds
          : requireDuration(Math.max(0, request.overrideDurationSeconds), 'override duration');
    const deathBoundTarget = request.dieWhenTargetDies
      ? request.targets === undefined
        ? request.target
        : request.targets[0]
      : undefined;
    const instanceId = this.#allocateInstanceId();
    if (!Number.isSafeInteger(instanceId) || instanceId <= 0) {
      throw new RangeError('AbilityEntity instance id must be a positive safe integer');
    }
    if (this.#instances.has(instanceId)) {
      throw new Error(`duplicate AbilityEntity instance id '${instanceId}'`);
    }
    const blackboard = new ActionBlackboard({
      ...request.definition.blackboard,
      ...request.blackboardAssignments,
    });
    if (request.blackboardValueCalculations !== undefined)
      blackboard.assign(undefined, undefined, request.blackboardValueCalculations);
    const instance = this.#bindInstance(
      {
        ...(request.soul === undefined
          ? {}
          : {
              soul: {
                canBeHitIndividually: request.soul.canBeHitIndividually ?? false,
                onlyHitByNormalAttack: request.soul.onlyHitByNormalAttack ?? false,
                halfBlockAngle: request.soul.halfBlockAngle ?? 0,
                canBeDirectlyBuffed: request.soul.canBeDirectlyBuffed,
                asIndividualInExcludeTargetProcessor:
                  request.soul.asIndividualInExcludeTargetProcessor ?? false,
                damageTransferType: request.soul.damageTransferType,
                useMainBodyPoise: request.soul.useMainBodyPoise ?? false,
                mainBody: soulMainBody!,
                vitals: soulVitals!.runtimeState,
                damageRatio: request.soul.damageRatio,
                poiseRatio: request.soul.poiseRatio,
              },
            }),
        ...(request.definitionProgramId === undefined
          ? {}
          : { definitionProgramId: request.definitionProgramId }),
        childBuffs: [],
        childSkills: [],
        passiveAbilities: new Map(),
        buffContainerCreated: false,
        buffs: null,
        resetCallbackIds: [],
        nextResetCallbackId: 0,
        timedMarkers: createTimedMarkerState(),
        ...(request.skillCastInfo === undefined ? {} : { skillCastInfo: request.skillCastInfo }),
        instanceId,
        abilityEntityId: request.abilityEntityId,
        definition: request.definition,
        ownerId: request.ownerId,
        source: request.source,
        ...(request.sourceSkillCastId === undefined
          ? {}
          : { sourceSkillCastId: request.sourceSkillCastId }),
        ...(request.target === undefined ? {} : { target: request.target }),
        ...(request.targets === undefined
          ? {}
          : { targets: request.targets.map(target => ({ ...target })) }),
        ...(request.allowMultiInputTarget === undefined
          ? {}
          : { allowMultiInputTarget: request.allowMultiInputTarget }),
        dieWhenSourceDies: request.dieWhenSourceDies ?? false,
        ...(deathBoundTarget === undefined ? {} : { deathBoundTarget: { ...deathBoundTarget } }),
        blackboard: blackboard.runtimeState,
        durationPeriodSeconds: remainingDurationSeconds,
        remainingDurationSeconds,
        elapsedDurationSeconds: 0,
        isAlive: true,
        pendingRelease: false,
        pendingReleaseElapsedSeconds: 0,
      },
      blackboard,
      soulVitals,
    );
    this.#instances.set(instance.state.instanceId, instance);
    this.runtimeState.instances.set(instance.state.instanceId, instance.state);
    if (soulMainBody !== undefined) {
      this.runtimeState.soulParts.set(runtimeTargetEntityId(soulMainBody), {
        kind: 'abilityEntity',
        instanceId,
      });
    }
    const target = { kind: 'abilityEntity' as const, instanceId };
    try {
      this.#hooks.spawned?.(this.#snapshot(instance), request.producedBy);
      if (!this.isActive(target)) return target;
      request.initialize?.(target, instance.blackboard);
      if (!this.isActive(target)) return target;
      if (request.createChildRuntime !== undefined) {
        this.startChildSkill(
          target,
          instance.state.definition.childSkill?.skillId ?? '<spawn-child>',
          request.createChildRuntime,
        );
      } else if (instance.state.definition.childSkill !== undefined) {
        this.#hooks.childSkillRequested?.(
          this.#snapshot(instance),
          instance.state.definition.childSkill.skillId,
        );
      }
    } catch (error) {
      try {
        if (this.isActive(target)) this.finish(target, 'explicit');
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          `AbilityEntity '${request.abilityEntityId}' startup and cleanup failed`,
        );
      }
      throw error;
    }
    return target;
  }

  /** 在既有实例上启动额外子时间轴；调用者负责提供已经编译的隐藏技能。 */
  startChildSkill(
    entity: RuntimeTargetRef,
    skillId: string,
    createRuntime: (
      entity: RuntimeTargetRef,
      blackboard: ActionBlackboard,
    ) => LogicalAbilityEntityChildRuntime,
  ): void {
    this.#hooks.childSkillRequested?.(this.#snapshot(this.#requireInstance(entity)), skillId);
    if (this.isActive(entity)) this.ensureChildSkill(entity, skillId, createRuntime).start();
  }

  /** 仅登记子技能宿主；延迟施法和恢复不得借登记执行 Start。 */
  ensureChildSkill(
    entity: RuntimeTargetRef,
    skillId: string,
    createRuntime: (
      entity: RuntimeTargetRef,
      blackboard: ActionBlackboard,
    ) => LogicalAbilityEntityChildRuntime,
  ): LogicalAbilityEntityChildRuntime {
    if (skillId.length === 0) throw new Error('AbilityEntity child skill id must not be empty');
    const instance = this.#requireInstance(entity);
    let runtime = instance.childRuntimes.find(child => child.skillId === skillId);
    if (runtime === undefined) {
      runtime = createRuntime(entity, instance.blackboard);
      instance.childRuntimes.push(runtime);
    }
    return runtime;
  }

  childSkillHosts(entity: RuntimeTargetRef): EntitySkillHostGroup {
    return this.#requireInstance(entity).skillHosts;
  }

  /** 原生 asChildBuff：子 Buff 的寿命归当前能力实体所有。 */
  addChildBuff(entity: RuntimeTargetRef, child: BuffApplicationHandle): void {
    const instance = this.#requireInstance(entity);
    (instance.childBuffs ??= new BuffChildren(instance.state.childBuffs)).attach(child);
  }

  /** 零空间范围查找：返回全部活动实例，不应用距离、半径或形状裁剪。 */
  findAll(): readonly AbilityEntityTargetRef[] {
    return [...this.#instances.keys()].map(instanceId => ({ kind: 'abilityEntity', instanceId }));
  }

  findOwnerSpawned(query: OwnerSpawnedAbilityEntityQuery): readonly RuntimeTargetRef[] {
    if (
      query.sourceSkillCastId !== undefined &&
      (!Number.isInteger(query.sourceSkillCastId) || query.sourceSkillCastId <= 0)
    ) {
      throw new RangeError('AbilityEntity query skill-cast id must be a positive integer');
    }
    const result: RuntimeTargetRef[] = [];
    for (const instance of this.#instances.values()) {
      // children 属于直接来源；ownerId 只标识负责属性和资源结算的干员。
      if (runtimeTargetEntityId(instance.state.source) !== query.ownerId) continue;
      if (
        query.sourceSkillCastId !== undefined &&
        instance.state.sourceSkillCastId !== query.sourceSkillCastId
      ) {
        continue;
      }
      result.push({ kind: 'abilityEntity', instanceId: instance.state.instanceId });
    }
    return result;
  }

  /** 同步查询只读实例，不为读取身份、目标或时长复制黑板。 */
  read(
    target: RuntimeTargetRef,
  ): AbilityEntityView & Pick<LogicalAbilityEntityState, 'definition' | 'definitionProgramId'> {
    return this.#requireInstance(target).state;
  }

  snapshot(target: RuntimeTargetRef): LogicalAbilityEntitySnapshot {
    return this.#snapshot(this.#requireInstance(target));
  }

  /** 同一实例的子技能与 Buff 共用这一持久黑板；不对场景外暴露实例对象。 */
  entityBlackboard(target: RuntimeTargetRef): ActionBlackboard {
    return this.#requireInstance(target).blackboard;
  }

  /** 能力实体标记使用已经过实体时间膨胀结算的局部 elapsed time。 */
  timedMarkers(target: RuntimeTargetRef): TimedMarkerContainer {
    return this.#requireInstance(target).timedMarkers;
  }

  setTarget(entity: RuntimeTargetRef, target: RuntimeTargetRef): void {
    this.setTargets(entity, [target]);
  }

  setTargets(entity: RuntimeTargetRef, targets: readonly RuntimeTargetRef[]): void {
    const state = this.#requireInstance(entity).state;
    state.targets = targets.map(target => ({ ...target }));
    state.target = state.targets[0];
  }

  targets(entity: RuntimeTargetRef): readonly RuntimeTargetRef[] {
    const state = this.#requireInstance(entity).state;
    return (state.targets ?? (state.target === undefined ? [] : [state.target])).map(target => ({
      ...target,
    }));
  }

  isMarkedDead(target: RuntimeTargetRef): boolean {
    return includesRuntimeTarget(this.runtimeState.deadSources, target);
  }

  /** SetAbilityEntityDuration.Assign 限制到出生周期；不改变独立的实体局部时钟。 */
  setRemainingDuration(entity: RuntimeTargetRef, seconds: number): void {
    if (!Number.isFinite(seconds)) throw new RangeError('remaining duration must be finite');
    const state = this.#requireInstance(entity).state;
    if (state.durationPeriodSeconds === null) return;
    const remaining = Math.min(state.durationPeriodSeconds, Math.max(0, seconds));
    // 原生在差值不超过 1e-5 秒时跳过更新。
    if (Math.abs(state.remainingDurationSeconds! - remaining) <= 0.00001) return;
    state.remainingDurationSeconds = remaining;
  }

  finish(entity: RuntimeTargetRef, reason: LogicalAbilityEntityFinishReason = 'explicit'): void {
    const instance = this.#requireInstance(entity);
    if (instance.finishing) return;
    const resetCallbacks = instance.state.resetCallbackIds.map(id => {
      const callback = instance.resetCallbacks.get(id);
      if (callback === undefined) {
        throw new Error(`AbilityEntity reset callback '${id}' is not bound`);
      }
      return callback;
    });
    instance.finishing = true;
    try {
      for (const runtime of instance.childRuntimes) runtime.finish();
      instance.childBuffs?.finish();
      instance.timedMarkers.finishAll();
      // Soul.OnRelease 无条件清空主体槽；不是按存活实例回退到另一只灵体。
      if (instance.state.soul !== undefined)
        this.runtimeState.soulParts.delete(runtimeTargetEntityId(instance.state.soul.mainBody));
      this.#hooks.finished?.(this.#snapshot(instance), reason);
    } finally {
      instance.finishing = false;
    }
    this.#instances.delete(instance.state.instanceId);
    this.runtimeState.instances.delete(instance.state.instanceId);
    try {
      for (const callback of resetCallbacks) callback();
    } finally {
      instance.resetCallbacks.clear();
      instance.state.resetCallbackIds.length = 0;
    }
  }

  /** 原生onResetAction对应的对象端口；在宿主清理后通知，不是公共战斗事件。 */
  onReset(
    entity: RuntimeTargetRef,
    callback: () => void,
  ): {
    readonly registrationId: number;
    dispose(): void;
  } {
    const instance = this.#requireInstance(entity);
    // 每次订阅保留独立身份，重复传入同一个函数也可分别注销。
    const registrationId = instance.state.nextResetCallbackId++;
    instance.state.resetCallbackIds.push(registrationId);
    return this.bindResetCallback(entity, registrationId, callback);
  }

  /** 给保存的 onReset 登记接回函数，不申请新编号或改变回调顺序。 */
  bindResetCallback(
    entity: RuntimeTargetRef,
    registrationId: number,
    callback: () => void,
  ): { readonly registrationId: number; dispose(): void } {
    const instance = this.#requireInstance(entity);
    if (!instance.state.resetCallbackIds.includes(registrationId)) {
      throw new Error(`AbilityEntity reset callback '${registrationId}' is missing`);
    }
    if (instance.resetCallbacks.has(registrationId)) {
      throw new Error(`AbilityEntity reset callback '${registrationId}' is already bound`);
    }
    instance.resetCallbacks.set(registrationId, callback);
    return {
      registrationId,
      dispose: () => {
        if (!instance.resetCallbacks.delete(registrationId)) return;
        const index = instance.state.resetCallbackIds.indexOf(registrationId);
        if (index >= 0) instance.state.resetCallbackIds.splice(index, 1);
      },
    };
  }

  /**
   * FinishOwner 的死亡分支。死亡不立即脱离实例目录；零回收延迟在下一次 runtime advance
   * 执行 Release，从而保留同一同步帧内 finder 对 dead 实例的可见性。
   */
  kill(entity: RuntimeTargetRef, reason: LogicalAbilityEntityFinishReason = 'explicit'): void {
    const instance = this.#requireInstance(entity);
    if (!killLogicalAbilityEntity(instance.state, reason)) return;
    if (instance.state.soul !== undefined)
      this.#hooks.soulDisabled?.(
        { kind: 'abilityEntity', instanceId: instance.state.instanceId },
        instance.state.soul.mainBody,
      );
    this.#hooks.killed?.(this.#snapshot(instance), reason);
    // 能力实体同样可以作为来源；原生 OnDie 会触发其子实体登记的来源死亡回调。
    this.notifyEntityDied(entity);
  }

  notifyEntityDied(source: RuntimeTargetRef): number {
    if (!includesRuntimeTarget(this.runtimeState.deadSources, source)) {
      this.runtimeState.deadSources.push(source);
    }
    const targets = [...this.#instances.values()]
      .filter(
        instance =>
          instance.state.isAlive &&
          ((instance.state.soul !== undefined &&
            sameRuntimeTarget(instance.state.soul.mainBody, source)) ||
            (instance.state.dieWhenSourceDies &&
              sameRuntimeTarget(instance.state.source, source)) ||
            (instance.state.deathBoundTarget !== undefined &&
              sameRuntimeTarget(instance.state.deathBoundTarget, source))),
      )
      .map(instance => ({
        target: { kind: 'abilityEntity' as const, instanceId: instance.state.instanceId },
        reason:
          instance.state.soul !== undefined &&
          sameRuntimeTarget(instance.state.soul.mainBody, source)
            ? ('soulMainBodyDied' as const)
            : instance.state.dieWhenSourceDies && sameRuntimeTarget(instance.state.source, source)
              ? ('sourceDied' as const)
              : ('targetDied' as const),
      }));
    // 死亡回调可同步回收其他实例；快照不保证轮到时它仍存在。
    for (const { target, reason } of targets) if (this.isActive(target)) this.kill(target, reason);
    return targets.length;
  }

  advanceFrame(): void {
    if (!this.#instances.size) return;
    for (const instance of [...this.#instances.values()]) {
      // 前一个宿主的Buff/技能回调可能已释放此实例；快照不延长宿主生命期。
      if (!this.#instances.has(instance.state.instanceId)) continue;
      if (instance.state.pendingRelease) {
        if (
          advanceAbilityEntityRelease(instance.state, this.#resolveDeltaSeconds(instance.identity))
        ) {
          this.finish(
            { kind: 'abilityEntity', instanceId: instance.state.instanceId },
            instance.state.pendingReleaseReason ?? 'explicit',
          );
        }
        continue;
      }
      const delta = this.#resolveDeltaSeconds(instance.identity);
      const expired = advanceAbilityEntityLifetime(instance.state, delta, instance.timedMarkers);
      if (!this.#instances.has(instance.state.instanceId) || instance.state.pendingRelease)
        continue;
      if (expired) {
        this.finish(
          { kind: 'abilityEntity', instanceId: instance.state.instanceId },
          'durationExpired',
        );
        continue;
      }
      this.#hooks.tickBuffs?.(instance.identity);
      if (!this.#instances.has(instance.state.instanceId) || instance.state.pendingRelease)
        continue;
      if (instance.skillHosts.hasSkills) instance.skillHosts.advance(delta);
      else
        for (const runtime of instance.childRuntimes) {
          runtime.advance(delta);
          if (!this.#instances.has(instance.state.instanceId) || instance.state.pendingRelease)
            break;
        }
      if (this.#instances.has(instance.state.instanceId) && !instance.state.pendingRelease)
        this.#hooks.recycleBuffs?.(instance.identity);
    }
  }

  /** 读取实例定义中的阵营；不沿来源或主体关系推断，恢复时直接复用定义。 */
  faction(target: RuntimeTargetRef): CombatFaction | undefined {
    return target.kind === 'abilityEntity'
      ? this.#instances.get(target.instanceId)?.state.definition.faction
      : undefined;
  }

  /** 原生部位主体解析；普通能力实体保持自身身份，不能退化为施法者或敌人。 */
  mainBody(target: RuntimeTargetRef): RuntimeTargetRef {
    return target.kind === 'abilityEntity'
      ? (this.#instances.get(target.instanceId)?.state.soul?.mainBody ?? target)
      : target;
  }

  /**
   * FilterEnemyPartBlockAngle 的木桩投影：范围查询已假定目标处于有效范围内，
   * 不模拟方位，主体与部位同点（方向夹角为零）。独立受击部位不参与互斥。
   * 同组优先保留显式输入目标，默认选择主体；只有部位候选时仍保留部位。
   */
  filterHitBoxParts(
    targets: readonly RuntimeTargetRef[],
    inputTarget: RuntimeTargetRef | undefined,
    normalAttack: boolean,
  ): readonly RuntimeTargetRef[] {
    const groups = new Map<string, RuntimeTargetRef[]>();
    for (const target of targets) {
      if (target.kind !== 'abilityEntity') continue;
      const instance = this.#instances.get(target.instanceId);
      if (!instance?.state.soul || instance.state.soul.canBeHitIndividually) continue;
      const body = instance.state.soul.mainBody;
      const key = runtimeTargetEntityId(body);
      let group = groups.get(key);
      if (!group) groups.set(key, (group = []));
      group.push(target);
      if (!group.some(item => sameRuntimeTarget(item, body))) {
        const candidate = targets.find(item => sameRuntimeTarget(item, body));
        if (candidate) group.push(candidate);
      }
    }
    const removed: RuntimeTargetRef[] = [];
    for (const group of groups.values()) {
      const blocking = group.filter(target => {
        if (target.kind !== 'abilityEntity') return false;
        const soul = this.#instances.get(target.instanceId)?.state.soul;
        return (
          soul !== undefined &&
          (soul.halfBlockAngle ?? 0) >= 0 &&
          (!soul.onlyHitByNormalAttack || normalAttack)
        );
      });
      // 原生倒序扫描阻挡部位；输入目标优先终止扫描。
      const selected =
        group.find(
          target =>
            inputTarget !== undefined &&
            sameRuntimeTarget(target, inputTarget) &&
            (target.kind !== 'abilityEntity' ||
              blocking.some(part => sameRuntimeTarget(part, target))),
        ) ??
        group.find(target => sameRuntimeTarget(target, this.mainBody(group[0]!))) ??
        (blocking.length === 1 ? blocking[0]! : group[0]!);
      removed.push(...group.filter(target => !sameRuntimeTarget(target, selected)));
    }
    return targets.filter(target => !includesRuntimeTarget(removed, target));
  }

  /** ChannelingAction.OnTick 对非独立部位使用主体记录次数，但不替换子动作输入。 */
  channelingCountTarget(target: EntityTargetRef): EntityTargetRef {
    if (target.kind !== 'abilityEntity') return target;
    const soul = this.#instances.get(target.instanceId)?.state.soul;
    return soul && !soul.canBeHitIndividually ? soul.mainBody : target;
  }

  /** ResolvePartBuffSource 查询实际实例的原生配置，不从来源干员或模板名称推断。 */
  resolvePartBuffSource(target: RuntimeTargetRef): RuntimeTargetRef {
    const soul =
      target.kind === 'abilityEntity'
        ? this.#instances.get(target.instanceId)?.state.soul
        : undefined;
    return soul?.canBeDirectlyBuffed === false ? soul.mainBody : target;
  }

  /** ExcludeTarget 只替换比较用的身份，保留最终选中的部位句柄。 */
  exclusionTarget(target: RuntimeTargetRef): RuntimeTargetRef {
    if (target.kind !== 'abilityEntity') return target;
    const soul = this.#instances.get(target.instanceId)?.state.soul;
    return soul && !soul.canBeDirectlyBuffed && !soul.asIndividualInExcludeTargetProcessor
      ? soul.mainBody
      : target;
  }

  /** OwnerSoulFinder 读取主体当前关联；停用但尚未释放的灵体仍保留身份。 */
  ownerSoul(target: RuntimeTargetRef): RuntimeTargetRef | undefined {
    const bodyId = runtimeTargetEntityId(this.mainBody(target));
    return bodyId === undefined ? undefined : this.runtimeState.soulParts.get(bodyId);
  }

  /** 木桩默认攻击选择本体，避免灵体提前结束丢失延迟命中；显式灵体查询不受影响。 */
  preferredAttackTarget(mainBody: RuntimeTargetRef): RuntimeTargetRef {
    return this.mainBody(mainBody);
  }

  /** 独立生命账本；失衡是否转给主体由伤害路由决定，不能在此替换整个账本。 */
  soulVitals(target: RuntimeTargetRef): CombatVitals | undefined {
    return target.kind === 'abilityEntity' ? this.#requireInstance(target).soulVitals : undefined;
  }

  /** SharedDamage 只提供主体公式所需的部位身份和账本，结算仍由公共伤害执行器负责。 */
  sharedDamageTransfer(target: RuntimeTargetRef) {
    if (target.kind !== 'abilityEntity') return undefined;
    const instance = this.#instances.get(target.instanceId);
    const soul = instance?.state.soul;
    if (soul === undefined || instance?.soulVitals === undefined) return undefined;
    const mainBodyId = runtimeTargetEntityId(soul.mainBody);
    if (mainBodyId === undefined) throw new Error('Soul main body must be an entity');
    return {
      partId: logicalAbilityEntityRuntimeId(target.instanceId),
      mainBodyId,
      damageRatio: soul.damageRatio,
      poiseRatio: soul.poiseRatio,
      vitals: instance.soulVitals,
      isAlive: () => this.isAlive(target) === true,
    };
  }

  #bindSoulHealth(instance: LogicalAbilityEntityInstance): void {
    instance.soulVitals?.bindHealthChangeObserver(() => {
      if (instance.soulVitals!.health <= 0 && this.#instances.has(instance.state.instanceId))
        this.kill({ kind: 'abilityEntity', instanceId: instance.state.instanceId });
    });
  }

  #requireInstance(target: RuntimeTargetRef): LogicalAbilityEntityInstance {
    if (target.kind !== 'abilityEntity') {
      throw new Error(`target '${target.kind}' is not an AbilityEntity`);
    }
    const instance = this.#instances.get(target.instanceId);
    if (instance === undefined) {
      throw new Error(`unknown or finished AbilityEntity instance '${target.instanceId}'`);
    }
    return instance;
  }

  #bindInstance(
    state: LogicalAbilityEntityState,
    blackboard = ActionBlackboard.bindRuntimeState(state.blackboard),
    soulVitals = state.soul && CombatVitals.bindRuntimeState(state.soul.vitals),
  ): LogicalAbilityEntityInstance {
    const instance: LogicalAbilityEntityInstance = {
      finishing: false,
      soulVitals,
      identity: Object.freeze({
        instanceId: state.instanceId,
        abilityEntityId: state.abilityEntityId,
      }),
      state,
      blackboard,
      timedMarkers: new TimedMarkerContainer(
        logicalAbilityEntityRuntimeId(state.instanceId),
        {
          get time() {
            return state.elapsedDurationSeconds;
          },
        },
        {
          created: marker => this.#hooks.timedMarkerCreated?.(marker),
          finished: (marker, reason) => this.#hooks.timedMarkerFinished?.(marker, reason),
        },
        state.timedMarkers,
        this.#timedMarkerClocks,
      ),
      childRuntimes: [],
      skillHosts: new EntitySkillHostGroup(),
      resetCallbacks: new Map(),
    };
    this.#bindSoulHealth(instance);
    return instance;
  }

  #snapshot(instance: LogicalAbilityEntityInstance): LogicalAbilityEntitySnapshot {
    return Object.freeze({
      instanceId: instance.state.instanceId,
      abilityEntityId: instance.state.abilityEntityId,
      bornTags: instance.state.definition.bornTags ?? [],
      ownerId: instance.state.ownerId,
      source: instance.state.source,
      ...(instance.state.skillCastInfo === undefined
        ? {}
        : { skillCastInfo: instance.state.skillCastInfo }),
      ...(instance.state.sourceSkillCastId === undefined
        ? {}
        : { sourceSkillCastId: instance.state.sourceSkillCastId }),
      ...(instance.state.target === undefined ? {} : { target: instance.state.target }),
      ...(instance.state.targets === undefined
        ? {}
        : { targets: instance.state.targets.map(target => ({ ...target })) }),
      ...(instance.state.allowMultiInputTarget === undefined
        ? {}
        : { allowMultiInputTarget: instance.state.allowMultiInputTarget }),
      ...(instance.state.definition.childSkill === undefined
        ? {}
        : { childSkillId: instance.state.definition.childSkill.skillId }),
      remainingDurationSeconds: instance.state.remainingDurationSeconds,
      elapsedDurationSeconds: instance.state.elapsedDurationSeconds,
      dieWhenSourceDies: instance.state.dieWhenSourceDies,
      ...(instance.state.deathBoundTarget === undefined
        ? {}
        : { deathBoundTarget: { ...instance.state.deathBoundTarget } }),
      isAlive: instance.state.isAlive,
      blackboard: instance.blackboard.snapshot(),
    });
  }
}
