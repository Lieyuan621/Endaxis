import type { AbilityEvent } from '../../../../packages/game-data-contract/src/abilityEvents';
import type { ProjectileCallbackEvent } from '../../../../packages/game-data-contract/src/projectileSchedule';
import type { ProjectileHitParameters } from '../../../../packages/game-data-contract/src/actions';
import type { CombatFaction } from '../../../../packages/game-data-contract/src/primitives';
/**
 * 战斗中动态创建的实例数据。
 *
 * 这里集中保存 Buff 动作宿主、全局 Buff、能力实体、投射物和 SkillAffix 的身份与寿命。
 * 所有跨实例关系都使用稳定编号、目标引用或共享数据节点；回调和运行对象由恢复阶段重新绑定。
 */
import type {
  BuffKeywordEnhancementDefinition,
  BuffStackingType,
} from '../../../../packages/game-data-contract/src/buffs';
import type { GameplayTag } from '../../../../packages/game-data-contract/src/gameplayTags';

import type { ProjectileScheduleState } from './projectileScheduleState';
import type {
  AbilityEntityTargetRef,
  LogicalAbilityEntityDefinition,
  EnemyTargetRef,
  RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import type { DamageType } from '../../game-data/operatorDefinition';
import type {
  AbilityEntityChildSkillState,
  CallbackSkillHostState,
  PassiveAbilityEventState,
  RuntimeTargetContextState,
} from './abilityState';
import type {
  ActionSequenceHostState,
  ActionSequenceState,
  TimelineRuntimeState,
} from './actionState';
import type { CombatVitalsState, TimedMarkerState } from './environmentState';
import type { EnemyPartTransferInfo } from './foundationState';
import {
  createActionBlackboardState,
  createCombatAttributeState,
  type AbilityEventSubscriptionReference,
  type ActionBlackboardState,
  type BuffFinishReason,
  type BuffReference,
  type CombatAttributeModifier,
  type CombatAttributeState,
  type CombatSkillCastInfo,
  type DamageModifierState,
  type GlobalBuffInstanceState,
  type HealModifierState,
  type LogicalAbilityEntityFinishReason,
  type PoiseModifierState,
  type SharedSpGainModifier,
  type SharedSpGainModifierState,
} from './foundationState';

export type SkillAffixObjectReference =
  | {
      readonly kind: 'entity';
      readonly target: AbilityEntityTargetRef;
      readonly resetRegistrationId: number;
    }
  | {
      readonly kind: 'buff';
      readonly reference: BuffReference;
      readonly recycleRegistrationId: number;
    };

/** SkillAffix 等待技能及衍生对象结束的引用计数数据。 */
export interface SkillAffixState {
  readonly instanceId: number;
  readonly objectReferences: Map<number, SkillAffixObjectReference>;
  readonly eventSubscriptions: Map<AbilityEvent, AbilityEventSubscriptionReference[]>;
  postSkillRequestRegistrationId: number | null;
  nextObjectReferenceId: number;
  readonly skillCastId: number;
  references: number;
  pendingRequest: boolean;
  disposed: boolean;
}

export function createSkillAffixState(instanceId: number, skillCastId: number): SkillAffixState {
  return {
    instanceId,
    objectReferences: new Map(),
    eventSubscriptions: new Map(),
    postSkillRequestRegistrationId: null,
    nextObjectReferenceId: 1,
    skillCastId,
    references: 1,
    pendingRequest: false,
    disposed: false,
  };
}

export interface BuffScheduledActionState {
  passedFrames: number;
  timeline: TimelineRuntimeState | null;
}

export interface BuffEventResponseState {
  readonly sequence: ActionSequenceState;
  readonly subscriptions: AbilityEventSubscriptionReference[];
}

/** 一个 Buff 生命周期的动作进度和共享执行数据。 */
export interface BuffActionHostState {
  readonly affixes: SkillAffixState[];
  nextAffixId: number;
  readonly eventResponses: BuffEventResponseState[];
  readonly sequenceHost: ActionSequenceHostState;
  readonly targets: RuntimeTargetContextState;
  duringEnable: ActionSequenceState[] | null;
  trigger: ActionSequenceState[] | null;
  readonly instantSequences: Map<string, ActionSequenceState[]>;
  scheduled: BuffScheduledActionState | null;
  skillSlotsReplaced: boolean;
}

export interface GlobalBuffState {
  nextInstanceId: number;
  readonly instances: Map<number, GlobalBuffInstanceState>;
}

export function createGlobalBuffState(): GlobalBuffState {
  return { nextInstanceId: 1, instances: new Map() };
}

/** Soul 的主体绑定与独立生命账本；主体不是施法来源，也不随控制器重设目标改变。 */
export interface AbilityEntitySoulState {
  readonly canBeHitIndividually: boolean;
  readonly onlyHitByNormalAttack: boolean;
  readonly halfBlockAngle: number;
  readonly canBeDirectlyBuffed: boolean;
  readonly asIndividualInExcludeTargetProcessor: boolean;
  readonly damageTransferType: 'sharedDamage';
  readonly useMainBodyPoise: boolean;
  readonly mainBody: EnemyTargetRef;
  readonly vitals: CombatVitalsState;
  damageRatio: number;
  poiseRatio: number;
}

/** 能力实体的身份、寿命、标记、子技能与黑板数据。 */
export interface LogicalAbilityEntityState {
  /** 创建时实际使用的固定定义槽位；与是否继承伤害施法来源无关。 */
  readonly definitionProgramId?: number;
  buffContainerCreated: boolean;
  buffs: BuffContainerState | null;
  readonly childSkills: AbilityEntityChildSkillState[];
  readonly passiveAbilities: Map<string, PassiveAbilityEventState>;
  readonly childBuffs: BuffReference[];
  readonly resetCallbackIds: number[];
  nextResetCallbackId: number;
  readonly timedMarkers: TimedMarkerState;
  readonly skillCastInfo?: CombatSkillCastInfo | null;
  readonly instanceId: number;
  readonly abilityEntityId: string;
  readonly definition: LogicalAbilityEntityDefinition;
  readonly soul?: AbilityEntitySoulState;
  readonly ownerId: string;
  readonly source: RuntimeTargetRef;
  readonly sourceSkillCastId?: number;
  target?: RuntimeTargetRef;
  targets?: readonly RuntimeTargetRef[];
  allowMultiInputTarget?: boolean;
  readonly dieWhenSourceDies: boolean;
  /** 出生时登记死亡监听的首个目标，独立于之后可变的 target/targets。 */
  readonly deathBoundTarget?: RuntimeTargetRef;
  readonly blackboard: ActionBlackboardState;
  /** 出生时实际采用的计时器周期，包含时长覆盖；null 表示无限寿命。赋值不改变周期。 */
  readonly durationPeriodSeconds: number | null;
  remainingDurationSeconds: number | null;
  elapsedDurationSeconds: number;
  isAlive: boolean;
  pendingRelease: boolean;
  pendingReleaseElapsedSeconds: number;
  pendingReleaseReason?: LogicalAbilityEntityFinishReason;
}

export interface LogicalAbilityEntityDirectoryState {
  readonly instances: Map<number, LogicalAbilityEntityState>;
  readonly deadSources: RuntimeTargetRef[];
  /** 原生主体 soulPart 槽；死亡不清空，释放才清空，恢复不能由存活实例重建。 */
  readonly soulParts: Map<string, RuntimeTargetRef>;
}

/** 发射时确定的投射物回调输入，以及命中后创建的技能宿主数据。 */
/** 发射动作的绑定。回调技能自己的程序和继承的施法身份都不能替代发射来源。 */
export interface ProjectileActionSource {
  readonly ownerId: string;
  readonly sourceActionId: string;
  /** 非施法来源按宿主和动作 ID 重新绑定。独立实体技能没有干员的技能程序。 */
  readonly skill?: {
    readonly definitionOwnerId: string;
    readonly castId?: string;
    readonly program: { readonly key: string } | { readonly childSkillId: string };
  };
}

export interface ProjectileCallbackState {
  readonly launchSource?: ProjectileActionSource;
  /** 回调输入目标；launch 为投射物自身，hit 不得在执行时重新选择主控。 */
  inputTarget?: RuntimeTargetRef;
  /** 启动本程序的原生事件；恢复沿用该字段，不根据是否已有宿主猜测。 */
  readonly event: ProjectileCallbackEvent;
  programId: number | null;
  readonly definitionOperatorId: string;
  readonly skillId: string;
  readonly blackboard: ActionBlackboardState;
  readonly skillCastInfo: CombatSkillCastInfo | null;
  host: CallbackSkillHostState | null;
}

export interface ProjectileHitTargets {
  /** 省略时在碰撞帧选目标。显式列表固定发射时的身份，空列表也不得重新选取。 */
  readonly targets?: readonly RuntimeTargetRef[];
  readonly onlyHitTargets?: readonly RuntimeTargetRef[];
  readonly hitTagFilter?: ProjectileHitParameters['hitTagFilter'];
  readonly blockOnMiss?: boolean;
}

export interface ProjectileLifetimeState {
  readonly faction?: CombatFaction;
  readonly schedule: ProjectileScheduleState;
  /** 回调和时延覆盖沿用发射动作的施法身份。 */
  readonly originCastId?: string;

  readonly entityBlackboard: ActionBlackboardState;
  buffs: BuffContainerState | null;
  readonly callbacks: readonly ProjectileCallbackState[];
  readonly hitTargets?: ProjectileHitTargets;
  readonly instanceId: number;
  source?: RuntimeTargetRef;
  phase: 'active' | 'finished' | 'marked' | 'reset';
  remainingSeconds: number;

  readonly recycleDelaySeconds: number;
  readonly resetListeners: Map<number, number>;
}

/** 活动投射物和回池后仍承载 Buff 的宿主；回池宿主不再步进。 */
export interface ProjectileLifecycleState {
  readonly instances: Map<number, ProjectileLifetimeState>;
  admittedAbilities: number[] | null;
  nextResetRegistrationId: number;
}

export function createProjectileLifecycleState(): ProjectileLifecycleState {
  return { instances: new Map(), admittedAbilities: null, nextResetRegistrationId: 0 };
}

/**
 * Buff 周期触发器的全部计时数据。负触发次数沿用原生无限触发表示，不归一化成另一种规则。
 * 本状态只覆盖周期触发；Buff 的属性、叠层、生命周期和子对象仍由各自的完整状态负责。
 */
export interface BuffTriggerState {
  intervalSeconds: number | null;
  remainingSeconds: number;
  remainingCount: number;
}

export function createBuffTriggerState(): BuffTriggerState {
  return { intervalSeconds: null, remainingSeconds: 0, remainingCount: 0 };
}

/** 同一目标内一个叠层组的成员与计数。成员只保存该目标容器内的 Buff 实例编号。 */
export interface BuffStackingState {
  /** 空组仍保留类型约束；切面恢复不能从已回收的成员推断。 */
  readonly stackingType: BuffStackingType;
  readonly members: number[];
  currentStackCount: number;
  maxStackCount: number;
}

export function createBuffStackingState(stackingType: BuffStackingType): BuffStackingState {
  return { stackingType, members: [], currentStackCount: 0, maxStackCount: 0 };
}

export interface BuffShieldState {
  readonly maxValue: number;
  readonly maxAbsorbCount: number;
  readonly absorptions: Map<DamageType, readonly [number, number]>;
  remainingValue: number;
  remainingAbsorbCount: number;
  consumed: boolean;
}

export interface BuffLifecycleState {
  affixSkillCastId: number;
  passedTime: number;
  remainingDuration: number | null;
  timedGrowthPeriod: number | null;
  timedGrowthRemaining: number;
  started: boolean;
  enabled: boolean;
  finished: boolean;
  finishing: boolean;
  timePaused: boolean;
  finishable: boolean;
  appliedTags: boolean;
  appliedExtendTags: boolean;
  finishReason: BuffFinishReason | null;
  released: boolean;
  recycled: boolean;
  enhanceCount: number;
}

export function createBuffLifecycleState(): BuffLifecycleState {
  return {
    affixSkillCastId: 0,
    passedTime: 0,
    remainingDuration: null,
    timedGrowthPeriod: null,
    timedGrowthRemaining: 0,
    started: false,
    enabled: false,
    finished: false,
    finishing: false,
    timePaused: false,
    finishable: true,
    appliedTags: false,
    appliedExtendTags: false,
    finishReason: null,
    released: false,
    recycled: false,
    enhanceCount: 1,
  };
}

export interface BuffInstanceIdentity {
  readonly ownerId: string;
  readonly instanceId: number;
  readonly definitionId: string;
  readonly sourceId: string;
}

export interface BuffInstanceState<Key extends string> {
  readonly recordedDamageSkillCastIds: Set<number>;
  readonly modifiedBlackboardKeys: Set<string>;
  actionHost: BuffActionHostState | null;
  /** onRecycled 回调的稳定登记顺序；函数由恢复后的宿主按编号重绑。 */
  readonly recycleCallbackIds: number[];
  nextRecycleCallbackId: number;
  sharedSpGainModifiers: readonly SharedSpGainModifier[];
  /** 创建动作注入的关键词规则属于实例；按公共 Buff 定义恢复会丢失本次施法的参数。 */
  keywordEnhancements: readonly BuffKeywordEnhancementDefinition[];
  readonly identity: BuffInstanceIdentity;
  sourceActionId: string;
  definitionOwnerId: string;
  partTransferInfo: EnemyPartTransferInfo | null;
  inheritedTargetGroups: RuntimeTargetContextState | null;
  /** null 表示创建时没有显式的来源属性读取目标；否则恢复时必须按实体身份接回读取端口。 */
  sourceAttributeOwnerId: string | null;
  skillCastInfo: CombatSkillCastInfo | null;
  priority: number;
  /** 上次已发布的伤害修正。恢复后首次刷新也只记录真实变化。 */
  lastDamageEffectSignature?: string;
  damageModifiers: readonly DamageModifierState[];
  healModifiers: readonly HealModifierState[];
  poiseModifiers: readonly PoiseModifierState[];
  readonly shields: BuffShieldState[];
  readonly blackboard: ActionBlackboardState;
  readonly lifecycle: BuffLifecycleState;
  readonly trigger: BuffTriggerState;
  readonly attributes: BuffAttributeState<Key>;
  readonly children: BuffReference[];
}

export function createBuffInstanceState<Key extends string>(
  identity: BuffInstanceIdentity,
  blackboard: ActionBlackboardState = createActionBlackboardState(),
): BuffInstanceState<Key> {
  return {
    recordedDamageSkillCastIds: new Set(),
    modifiedBlackboardKeys: new Set(),
    actionHost: null,
    recycleCallbackIds: [],
    nextRecycleCallbackId: 0,
    sharedSpGainModifiers: [],
    keywordEnhancements: [],
    identity,
    sourceActionId: identity.definitionId,
    definitionOwnerId: identity.sourceId,
    partTransferInfo: null,
    inheritedTargetGroups: null,
    sourceAttributeOwnerId: null,
    skillCastInfo: null,
    priority: 0,
    damageModifiers: [],
    healModifiers: [],
    poiseModifiers: [],
    shields: [],
    blackboard,
    lifecycle: createBuffLifecycleState(),
    trigger: createBuffTriggerState(),
    attributes: createBuffAttributeState<Key>(),
    children: [],
  };
}

export interface BuffContainerState<Key extends string = string> {
  readonly sharedSpGainModifiers: SharedSpGainModifierState | null;
  readonly damageModifiers: DamageModifierState[];
  readonly healModifiers: HealModifierState[];
  readonly poiseModifiers: PoiseModifierState[];
  readonly activeShields: BuffShieldState[];
  readonly sustainedProtections: Map<BuffInstanceState<Key>, readonly [number, number]>;
  readonly attributes: CombatAttributeState<Key>;
  readonly entityBlackboard: ActionBlackboardState;
  /** 已完成创建的实例数据；尚在 Start 中的实例可能还未进入发布列表。 */
  readonly instances: Map<number, BuffInstanceState<Key>>;
  readonly stackingGroups: Map<string, BuffStackingState>;
  /** 发布顺序，区别于分配顺序；Start 中新建的子实例可能先发布。 */
  readonly memberIds: number[];
  nextInstanceId: number;
  releasing: boolean;
  readonly entityTagCounts: Map<GameplayTag, number>;
  readonly addingCooldowns: Map<string, number[]>;
}

export function createBuffContainerState<Key extends string = string>(
  attributes: CombatAttributeState<Key> = createCombatAttributeState<Key>(),
  entityBlackboard: ActionBlackboardState = createActionBlackboardState(),
  sharedSpGainModifiers: SharedSpGainModifierState | null = null,
): BuffContainerState<Key> {
  return {
    sharedSpGainModifiers,
    damageModifiers: [],
    healModifiers: [],
    poiseModifiers: [],
    activeShields: [],
    sustainedProtections: new Map(),
    attributes,
    entityBlackboard,
    instances: new Map(),
    stackingGroups: new Map(),
    memberIds: [],
    nextInstanceId: 1,
    releasing: false,
    entityTagCounts: new Map(),
    addingCooldowns: new Map(),
  };
}

export interface BuffAttributeState<Key extends string> {
  modifiers: readonly CombatAttributeModifier<Key>[];
}

export function createBuffAttributeState<Key extends string>(): BuffAttributeState<Key> {
  return { modifiers: [] };
}
