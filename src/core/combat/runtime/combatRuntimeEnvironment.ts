/** 当前战斗分支的对象和查询。切面恢复时从新分支重建这些绑定。 */
import type { AbilityEvent } from '../../../../packages/game-data-contract/src/abilityEvents';
import type { CompiledSkillEffectSource } from '../../compiler/combatProgram';
import type { CompiledEquipmentContribution } from '../../compiler/compileEquipment';
import type { ReadSourceAttribute } from '../attributes/combatAttributes';
import type { ResolvedOperatorPanel } from '../../compiler/resolveOperatorPanel';
import type { RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import type { EquipmentEventExecutionContext } from '../abilities/equipmentEventRuntime';
import type { ActionBlackboard } from '../actions/actionBlackboard';
import type { ActionExecutionTrace } from '../actions/actionExecutionTrace';
import type { CombatEffectHandlers } from '../actions/combatOperationDispatch';
import type { BuffOperationTarget } from '../buffs/buffOperationExecutor';
import type { SharedDamageTransfer } from '../damage/playerDamageOperationExecutor';
import type { EnemyLifecycle } from '../enemies/enemyLifecycle';
import type { AbilityEventPayloadMap } from '../events/combatAbilityEvent';
import type {
  CombatSemanticEventRuntime,
  RegisterCombatAbilityEvent,
} from '../events/combatSemanticEventRuntime';
import type { ProbabilitySampleSource } from '../random/probabilitySampleSource';
import type { CombatReceiptCollector, CombatReceiptSink } from '../receipt/combatReceipt';
import type { CombatResources } from '../resources/combatResources';
import type { CombatVitals } from '../resources/combatVitals';
import type { CombatSkillPrograms } from '../skills/combatSkillPrograms';
import type { QueryCombatTargets, ProjectileRuntimeDependencies } from '../skills/skillRuntime';
import type { CombatStateGraph } from '../state/combatState';
import type { CombatSkillCastInfo, SkillSimulationInputs } from '../state/foundationState';
import type { BuffContainerState } from '../state/instanceState';
import type { GameplayTag } from '../tags/gameplayTags';
import type { CombatClock } from '../time/combatClock';
import type { AbilityTickDeltas } from '../time/timeDilationRuntime';
import type { EnemyFrameRuntimes, FrameRuntime } from './combatFramePipeline';
import type {
  CombatOperatorProgram,
  CombatEnemyProgram,
  CombatRuntimeInputRules,
  CombatRuntimeProgram,
} from './combatRuntimeProgram';
import type { ComboConditionEnvironment } from './operatorComboConditions';
import type { RegisterAbilityEventAction } from '../events/abilityEventResponseContext';

/** 同一干员在一场战斗中唯一的 Buff 状态与实体黑板所有者。 */
export type OperatorBuffRuntime = FrameRuntime &
  BuffOperationTarget & {
    readonly entityBlackboard?: ActionBlackboard;
    advanceWithDeltas?(deltas: AbilityTickDeltas): void;
  };

export interface CombatOperatorRuntimeBindings {
  /** 同一实例既参与原生帧阶段，也承载该干员可被技能查询的 Buff。 */
  readonly buffRuntime?: OperatorBuffRuntime;
  /** 通用语义状态与 Buff 分属两个显式所有者；容器只在本次模拟中使用。 */
  readonly actionRuntime?: FrameRuntime;
}

/** 仅在当前分支内使用，跨分支保留 CombatOperatorProgram。 */
export interface CombatRuntimeOperator
  extends CombatOperatorProgram, CombatOperatorRuntimeBindings {}

/** 敌方 Buff 既是技能查询目标，也是必须随战斗时钟推进的实体运行时。 */
export interface EnemyBuffRuntime extends FrameRuntime, BuffOperationTarget {
  releaseAll(): void;
  advanceWithDeltas?(deltas: AbilityTickDeltas): void;
  recycleFinishedBuffs?(): void;
}

export interface CombatEnemyBinding extends EnemyFrameRuntimes {
  readonly buffRuntime: EnemyBuffRuntime;
  readonly program?: CombatEnemyProgram;
  readonly vitals?: CombatVitals;
  readonly lifecycle?: EnemyLifecycle;
}

/** 动态能力实体独占的 Buff 所有者；生命周期使用该实体的四路时间增量。 */
export interface AbilityEntityBuffRuntime extends BuffOperationTarget {
  advanceWithDeltas(deltas: AbilityTickDeltas): void;
  recycleFinishedBuffs?(): void;
  releaseAll(): void;
}

/** 与动作来源无关，始终查询当前战斗分支。 */
interface CombatTargetQueries {
  /** 把能力实体 AbilitySystem 身份沿来源链解析到实际干员/敌人。 */
  readonly resolveAbilitySystemSourceId?: (entityId: string) => string;
  readonly targetExists?: (target: RuntimeTargetRef) => boolean;
  /** 查询本次战斗分支的部位身份和账本；不能捕获另一切面的实体目录。 */
  readonly resolveSharedDamageTransfer?: (
    target: RuntimeTargetRef,
  ) => SharedDamageTransfer | undefined;
}

export interface CombatEffectBindings extends CombatTargetQueries {
  /** 当前定义宿主的已解析 Buff 闭包，供具有隐式 Buff 依赖的原生根动作复用。 */
  readonly buffDefinitions?: CombatOperatorProgram['buffDefinitions'];
  readonly enemy: CombatEnemyProgram;
  readonly panel?: ResolvedOperatorPanel;
  readonly clock: CombatClock;
  readonly resources: CombatResources;
  readonly receipt: CombatReceiptSink;
  /** 全场唯一的语义事件中心；执行器只报告已完成的战斗事实。 */
  readonly semanticEvents: CombatSemanticEventRuntime;
  readonly resolveInflictionTarget?: (target: RuntimeTargetRef) => RuntimeTargetRef;
  readonly queryTargets?: QueryCombatTargets;
  readonly resolveDefaultDamageTarget?: () => RuntimeTargetRef | undefined;
}

export interface OperatorEffectContext extends CombatEffectBindings {
  readonly readSimulationInputs?: () => SkillSimulationInputs | undefined;
  /** 当前时间轴施放身份；固定定义和非技能宿主不提供。 */
  readonly castId?: string;
  /** 动作的来源与伤害修正。常驻事件只有自身身份，不继承任一主动技能的分类和加成。 */
  readonly program: CompiledSkillEffectSource;
  /** 伤害、治疗和属性读取归属的干员；能力实体作为动作宿主时仍指向其定义宿主。 */
  readonly sourceOperatorId?: string;
  readonly equipmentContributions: readonly CompiledEquipmentContribution[];
}

export interface CombatBattleDirectory extends CombatTargetQueries {
  readonly resolveProjectileRuntimeDependencies: (
    definitionOperatorId: string,
  ) => ProjectileRuntimeDependencies;
}

/** 开局和切面恢复先注册全队，再按需绑定各次施放的动作。 */
export interface CombatBattleRuntimeContext extends CombatBattleDirectory {
  readonly operators: Iterable<
    Pick<CombatOperatorProgram, 'operatorId' | 'buffDefinitions' | 'panel'>
  >;
  readonly resolveCombatSemanticEvents?: () => CombatSemanticEventRuntime;
  /** 当前已生效的主控身份；不查询未来排程。 */
  readonly isOperatorControlled?: (operatorId: string) => boolean;
  readonly enemy: CombatEnemyProgram;
  readonly clock: CombatClock;
  readonly resources: CombatResources;
  readonly receipt: CombatReceiptSink;
}

/** 外部环境完成绑定后才可创建、需要由装配根逐帧推进的运行时。 */
export interface BoundCombatBattleRuntimes {
  readonly frameEndEvents?: FrameRuntime;
  readonly enemyStates?: CombatStateGraph['enemies'];
  readonly environmentState?: NonNullable<CombatStateGraph['environment']>;
  /** 活的订阅目录：随后创建的实体事件中心也必须登记在同一 Map 中。 */
  readonly eventStates?: NonNullable<CombatStateGraph['events']['native']>;
}

/** 配装事件中未被通用执行器消费的操作，由环境按明确来源决定是否支持。 */
export type EquipmentEffectContext = EquipmentEventExecutionContext & CombatEffectBindings;

/** HP 伤害共用末端，但配装来源不能冒充主动技能程序。 */
export type CombatEffectContext = OperatorEffectContext | EquipmentEffectContext;

export interface CombatRuntimeEnvironmentOptions
  extends CombatRuntimeInputRules, CombatRuntimeBindings {
  readonly resolveDashControllerState?: (operatorId: string) => {
    readonly playerActionEnabled: boolean;
    readonly movementGaitAllowsDash: boolean;
    readonly isInAir: boolean;
  };
  readonly executionTrace?: ActionExecutionTrace;
  /** 同一切面树共享的普通技能程序目录，恢复分支必须沿用原目录。 */
  readonly combatSkillPrograms?: CombatSkillPrograms;
  /** 逐帧驱动在初始化之后、起始帧输入之前交还控制权。 */
  readonly deferInitialInput?: boolean;
  /** 原生立即连携入口；普通窗口连携不依赖此端口。 */
  readonly castComboSkillImmediately?: (operatorId: string, skillKey: string) => void;
  readonly receipt?: CombatReceiptCollector;
}

/** 当前模拟分支提供的实体、事件和运行能力，由标准环境或独立装配方实现。 */
export interface CombatRuntimeBindings extends ComboConditionEnvironment {
  readonly submitCastRandomSeed?: (castId: string, seed?: number) => void;
  /** RandomUtil.Dice 使用的独立样本源；只有实际执行概率条件时才要求存在。 */
  readonly probabilitySamples?: ProbabilitySampleSource;
  /** StoreAttributeValue 的动态来源属性读取端口；只有技能实际使用时才要求提供。 */
  readonly readSourceAttributeValue?: ReadSourceAttribute;
  /** 必须先于养成初始化和常驻被动执行，使帧 0 行为拥有同一时钟、回执和资源账本。 */
  readonly bindBattleRuntime?: (
    context: CombatBattleRuntimeContext,
  ) => BoundCombatBattleRuntimes | void;
  readonly registerCombatAbilityEvent?: RegisterCombatAbilityEvent;
  /** 查询和帧推进共享按关卡顺序排列的实例。 */
  readonly enemyInstances: ReadonlyMap<string, CombatEnemyBinding>;
  /**
   * 为没有显式 `buffRuntime` 绑定的干员创建本场战斗唯一的 Buff runtime。
   * 伤害环境与技能操作必须共享该实例，不能各自维护同一干员的 Buff 状态。
   */
  readonly createOperatorBuffRuntime?: (
    operatorId: string,
    panel?: ResolvedOperatorPanel,
    /** 恢复分支的容器数据；提供时必须直接绑定，不能重新初始化面板属性或实体黑板。 */
    restoredState?: BuffContainerState<string>,
  ) => OperatorBuffRuntime;
  /** 按每次回能时的 Buff 属性状态解析 UltimateSpGainScalar。 */
  readonly resolveMaxUltimateEnergy?: (operatorId: string) => number;
  readonly resolveUltimateEnergyGainMultiplier?: (operatorId: string) => number;
  /** 仅在能力实体首次成为 Buff 目标时创建，返回值必须由该实例独占。 */
  readonly createAbilityEntityBuffRuntime?: (
    entityId: string,
    entityBlackboard: ActionBlackboard,
    target: RuntimeTargetRef,
    bornTags: readonly GameplayTag[],
    /** 恢复分支中的实体容器数据；提供时不得重新添加出生标签或初始化属性。 */
    restoredState?: BuffContainerState<string>,
  ) => AbilityEntityBuffRuntime;
  /** 按干员 ID 读取生命账本。敌人账本由 enemyInstances 直接提供。 */
  readonly resolveOperatorVitals?: (operatorId: string) => CombatVitals;
  /** 绑定当前分支的生命归零观察，不覆盖已有生命变化事件出口。 */
  readonly bindEnemyHealthChanged?: (
    targetId: string,
    listener: () => void,
    lifecycle: EnemyLifecycle,
  ) => void;
  /** 由战斗环境按当前宿主绑定伤害、附着和恢复所需的属性与事件。 */
  readonly createOperatorEffects: (context: OperatorEffectContext) => CombatEffectHandlers;
  /** 无技能宿主的出生事件复用生命账本操作，不伪造干员技能。 */
  readonly createBirthRecovery?: (
    context: Pick<OperatorEffectContext, 'clock' | 'receipt' | 'semanticEvents' | 'queryTargets'>,
  ) => CombatEffectHandlers['recovery'];
  /** 发布端使用公共事件载荷；具体生产能力由安装的运行时端口决定。 */
  readonly onPostSkillCastRequest?: (ownerId: string, info: CombatSkillCastInfo | null) => void;
  readonly emitAbilityEvent?: <Event extends AbilityEvent>(
    entityId: string,
    event: Event,
    payload: AbilityEventPayloadMap[Event],
  ) => void;
  /** 宿主释放后取消尚未发送的事件，也使正在发送的旧批次停止。 */
  readonly clearPendingAbilityEvents?: (entityId: string) => void;
  /** 配装事件保留自身来源，不继承技能分类。 */
  readonly createEquipmentEffects?: (context: EquipmentEffectContext) => CombatEffectHandlers;
  readonly registerAbilityEventAction?: RegisterAbilityEventAction;
}

/** 逐项选取可跨分支保存的输入。新增输入规则必须在这里显式处理。 */
export function getCombatRuntimeProgram(options: CombatRuntimeProgram): CombatRuntimeProgram {
  return {
    initialFrame: options.initialFrame,
    squadSlotCount: options.squadSlotCount,
    resources: options.resources,
    enemyPrograms: options.enemyPrograms,
    sceneInitialization: options.sceneInitialization,
    automaticPickup: options.automaticPickup,
    enemyAutomaticDeath: options.enemyAutomaticDeath,
    enemyTargeting: options.enemyTargeting,
    operatorControl: options.operatorControl,
    consumables: options.consumables,
    consumableUses: options.consumableUses,
    dodgeInputs: options.dodgeInputs,
    inputs: options.inputs,
    skillInputGroups: options.skillInputGroups,
    externalEvents: options.externalEvents,
    continuationPlan: options.continuationPlan,
    comboSkillPendingInterval: options.comboSkillPendingInterval,
    attackCacheSeconds: options.attackCacheSeconds,
    controlSwitchCooldownSeconds: options.controlSwitchCooldownSeconds,
    skillButtonTiming: options.skillButtonTiming,
    normalSkillCacheSeconds: options.normalSkillCacheSeconds,
    comboSkillOrder: options.comboSkillOrder,
    dashTiming: options.dashTiming,
    plungingAttackMotion: options.plungingAttackMotion,
    skillAvailabilityTags: options.skillAvailabilityTags,
    operators: options.operators.map(
      ({ buffRuntime: _buffs, actionRuntime: _actions, ...program }: CombatRuntimeOperator) =>
        program,
    ),
    timeDilation: options.timeDilation && { config: options.timeDilation.config },
  } satisfies Record<keyof CombatRuntimeProgram, unknown>;
}
