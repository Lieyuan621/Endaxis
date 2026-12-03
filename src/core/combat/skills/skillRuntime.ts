import type { BuffFinishContext } from '../buffs/combatBuffs';
import type { ProjectileLaunchSchedule } from '../../../../packages/game-data-contract/src/projectileSchedule';
import type { ResolvedCombatStepForKind } from '../../compiler/combatProgram';

import type { CompiledTargetQuery } from '../../compiler/compiledGraphData';

import type { EnemyPartTransferInfo } from '../state/foundationState';
import type { CompiledAbilityEntityChildSkillProgram } from '../../compiler/combatProgram';
import type { CompiledCondition } from '../../compiler/compiledGraphData';
import type { CompiledStepParameters } from '../../compiler/compiledGraphData.ts';
import type { RuntimeTargetGroup } from '../../game-data/logicalAbilityEntity';
import type { DamageElement } from '../../game-data/operatorDefinition';
import type { CallbackSkillHostFactory } from '../abilities/callbackSkillHost';
import type { ProjectileCallbackRuntime } from '../abilities/projectileCallbackRuntime';
import type { ProjectileLifetimeReference } from '../abilities/projectileLifecycleRuntime';
import type { ActionExecutionTrace } from '../actions/actionExecutionTrace';
import type { AuraInfluenceOperations } from '../buffs/buffOperationExecutor';
import type { DamageModifierConditionInput } from '../damage/damageModifiers';
import type { PoiseModifierConditionInput } from '../damage/poiseModifiers';
import type { HealModifierConditionInput } from '../heal/healModifiers';
import type { CombatObjectRef } from '../receipt/combatReceipt';
import type {
  BoneAttachState,
  ActionBuffReferencesState,
  ActionRegistrationState,
  ActionEntityTagsState,
} from '../state/actionState';
import type { ActionBlackboardState } from '../state/foundationState';
import type { TimelineActionProcessor } from '../timeline/timelineActionProcessor';
import type { ComboWindowRuntime } from './comboWindowRuntime';

import {
  DamageCalculationSnapshots,
  type DamageCalculationSnapshotProgram,
} from '../damage/damageCalculationSnapshots';
import type { AbilityResponseEvent, AbilitySkillPayload } from '../events/combatAbilityEvent';
import {
  createSkillExecutionState,
  type RegisteredBasicAttackMapping,
  type RuntimeSkillState,
  type SkillCooldownSnapshot,
  type SkillRuntimeState,
} from '../state/abilityState';
import type {
  ActionValueCalculation,
  BuffReference,
  SkillCastStartPreparation,
} from '../state/foundationState';
import { applySkillCastStartPreparation } from './skillCastStartPreparation';
import {
  advanceSkillExecution,
  beginSkillCast,
  endSkillExecution,
  tickSkillExecution,
  type SkillAdvanceHost,
  type SkillTickHost,
} from './skillExecution';

/** 发射动作只提交一次请求；回调技能及其宿主都归该投射物持有。 */
export type LaunchProjectile = (request: {
  readonly projectileId: string;
  readonly faction?: ResolvedCombatStepForKind<'launchProjectile'>['parameters']['faction'];
  readonly schedule: ProjectileLaunchSchedule;

  readonly entityBlackboard: ActionBlackboardState;
  readonly syncTimeScale?: boolean;

  readonly recycleDelaySeconds: number;
  readonly callbacks: readonly {
    readonly runtime: ProjectileCallbackRuntime;
    readonly program: CompiledAbilityEntityChildSkillProgram;
  }[];
  readonly skillCastInfo?: CombatSkillCastInfo;
  readonly sourceId?: string;
  readonly producedBy?: CombatObjectRef;
  readonly hit?: ResolvedCombatStepForKind<'launchProjectile'>['parameters']['hit'];
  readonly hitTarget?: RuntimeTargetRef;
  readonly onlyHitTargets?: readonly RuntimeTargetRef[];
}) => ProjectileLifetimeReference;

export interface ProjectileRuntimeDependencies {
  readonly launchProjectile: LaunchProjectile;
  readonly createCallbackSkillHost: CallbackSkillHostFactory;
}
/**
 * 编译后技能程序在一次战斗中的有状态执行实例。
 * 每个放置块独立持有调度游标和黑板；同一技能的冷却由装配层显式共享。
 */
import type {
  CompiledSkillExecutionProgram,
  ResolvedCombatOperationStep,
} from '../../compiler/combatProgram';
import type {
  AbilityEntityTargetRef,
  RuntimeTargetRef,
} from '../../game-data/logicalAbilityEntity';
import { RuntimeTargetContext } from '../abilities/runtimeTargetContext';
import { ActionBlackboard } from '../actions/actionBlackboard';
import { CombatActionSequenceRuntime } from '../actions/combatActionSequenceRuntime';
import type { CombatOperationPrograms } from '../actions/combatOperationPrograms';
import type { CombatExecutionContext } from '../actions/combatStep';
import type { BuffApplicationHandle } from '../buffs/buffOperationExecutor';
import { buffReferenceKey } from '../buffs/buffReference';
import type {
  CombatSemanticEvent,
  CombatSemanticEventRuntime,
} from '../events/combatSemanticEventRuntime';
import type { CombatReceiptSink } from '../receipt/combatReceipt';
import type { CombatResources } from '../resources/combatResources';
import {
  createCombatOperationHostState,
  type CombatOperationHostState,
} from '../state/actionState';
import type { BuffFinishReason, CombatSkillCastInfo } from '../state/foundationState';
import { COMBAT_FRAME_INTERVAL, type CombatClock } from '../time/combatClock';

import { SkillCooldown } from './skillCooldown';
import { SkillTimelineJumpGate } from './skillTimelineJump';

/** 技能实例从可释放到结束的运行时生命周期状态。 */
/** 当前已闭环、会改变技能结束事实的中断来源。 */
export type RuntimeSkillInterruptReason = 'default' | 'enterFreeState' | 'dash' | 'castNextSkill';

/** CastEnd 在结束时间轴动作期间暴露的唯一技能转场输入。 */
export interface RuntimeSkillTransition {
  readonly nextSkillId: string;
  readonly nextCastId?: string;
  readonly attachBuffToNextSkill: (buff: BuffApplicationHandle) => void;
}

/** 技能运行时把普通操作和条件判断委托给战斗装配层的端口。 */
export interface CombatOperationContext {
  /** 仅 Buff 结束动作及其同步子调用读取，不是能力事件。 */
  readonly buffFinishContext?: BuffFinishContext;
  /** 当前 Buff 环境保存的部件转交信息；事件信息在求值时优先合并。 */
  readonly partTransferInfo?: EnemyPartTransferInfo;
  /** 执行动作的技能配置属性，不代表当前命中的属性。 */
  readonly executingSkillElement?: DamageElement;
  /** 当前执行程序/放置块；不能用继承的 originCastId 代替实际宿主。 */
  readonly executionActionId?: string;
  /** 仅在执行持有登记的步骤时挂接，实际数据由动作树持有。 */
  actionRegistrationState?: ActionRegistrationState;
  actionBuffReferencesState?: ActionBuffReferencesState;
  actionEntityTagsState?: ActionEntityTagsState;
  boneAttachState?: BoneAttachState;
  /** 三类结算互斥的临时上下文；不冒充能力事件，也不覆盖 Buff 的来源身份。 */
  readonly modifierContext?:
    | {
        readonly kind: 'damage';
        readonly input: DamageModifierConditionInput;
        readonly getBuffAffixSkillCastId?: () => number | null;
      }
    | {
        readonly kind: 'heal';
        readonly input: HealModifierConditionInput;
      }
    | {
        readonly kind: 'poise';
        readonly input: PoiseModifierConditionInput;
      };
  /** 当前动作环境独占的 direct 黑板；生命周期由技能、Buff 或连携条件宿主管理。 */
  readonly blackboard: ActionBlackboard;
  /** 仅当前技能宿主提供；随技能切面保存，不从Buff来源推断。 */
  readonly skillExecution?: Pick<SkillRuntimeState['execution'], 'hasOutputDamageBattle'>;
  /** 由宿主 Reset 准备、按动作实例保存的原生攻击计算快照。 */
  readonly damageCalculationSnapshots?: DamageCalculationSnapshots;
  /** 只有读取或写入原生 Context 目标组的步骤才要求存在。 */
  readonly targetContext?: RuntimeTargetContext;
  /** 原生 InputTarget 集合；技能保存施放目标，事件临时替换输入，首目标由集合读取。 */
  readonly actionInputTargets?: readonly RuntimeTargetRef[];
  /** 当前动作的单个目标，由目标遍历或修正器条件调用绑定；退出调用后恢复。 */
  readonly currentTarget?: RuntimeTargetRef;
  /** 能力实体子技能的稳定 ActionOwner；内层 forEach 不得覆盖。 */
  readonly actionOwnerAbilityEntity?: AbilityEntityTargetRef;
  /** 执行到当前步骤时的施法信息；扣费前后的未返还技力可能不同。 */
  readonly skillCastInfo?: CombatSkillCastInfo;
  /** 原生仅 Buff/Ability 可替换来源施法；写入同一宿主状态，不修改当前事件。 */
  readonly overrideEnvironmentSkillCastInfo?: (info: CombatSkillCastInfo) => void;
  /** 当前技能时间轴动作可把原生 AttachingSkill Buff 绑定到本次施法。 */
  readonly attachBuffToCurrentSkill?: (buff: BuffApplicationHandle) => void;
  /** InheritBuffAction 把已找到的同一实例从当前技能结束清理集合解除附着。 */
  readonly detachBuffFromCurrentSkill?: (buff: BuffApplicationHandle) => void;
  /** 只在由下一技能打断的 CastEnd 期间存在；值是下一技能的原生 skillId。 */
  readonly pendingNextSkillId?: string;
  /** 把已脱离当前动作寿命的同一 Buff 实例转交给下一技能。 */
  readonly attachBuffToNextSkill?: (buff: BuffApplicationHandle) => void;
  /**
   * 当前同步事件的来源施法；与拥有该响应的 Buff 自身来源施法严格分离。
   * null 明确表示原生事件载荷没有来源；undefined 表示生产端未提供该端口。
   */
  readonly eventSkillCastInfo?: CombatSkillCastInfo | null;
  /** 仅在同步事件响应期间存在；普通技能步骤不得假设它可用。 */
  readonly event?: CombatSemanticEvent | AbilityResponseEvent;
  /** 仅由 Buff 实例响应提供；用于保留原生 ActionSource 身份。 */
  readonly buffSourceId?: string;
  /** 仅由 Buff 实例响应提供；用于保留原生 ActionOwner 身份。 */
  readonly buffOwnerId?: string;
  /** 当前执行伤害的 Buff 实例；与攻击者和来源施法分开记录。 */
  readonly executingGlobalBuff?: { readonly instanceId: number };
  readonly executingBuff?: {
    readonly buffId: string;
    readonly buffOwnerId: string;
    readonly buffInstanceId: number;
  };
  /** 事件动作宿主；武器/装备是装备者，Buff 是当前 Buff owner。 */
  readonly actionOwnerId?: string;
  /** 已证明的动作来源；用于折叠为初始化后不再拥有事件载荷的 Ability 程序。 */
  readonly actionSourceId?: string;
  /** 仅由 Buff 生命周期与事件响应提供；Environment 查询精确指向当前实例。 */
  readonly finishCurrentBuff?: (
    reason: BuffFinishReason,
    sourceId: string | undefined,
    skillCastInfo: CombatSkillCastInfo | null,
  ) => boolean;
  /** 仅 Buff 环境提供；动作结束解除监听，不清除已记录的 affix 编号。 */
  readonly bindCurrentBuffSkillAffix?: (skillCastId: number) => number;
  /** 当前 Buff 由 SkillAffix 绑定的施放编号；0 表示未绑定，与普通来源编号分开读取。 */
  readonly getCurrentBuffAffixSkillCastId?: () => number;
  readonly finishCurrentBuffSkillAffix?: (affixId: number) => void;
  /** 只由 GlobalBuff 投影出的子 Buff 提供；不得按 ID 猜测父层。 */
  readonly finishParentGlobalBuff?: (reason: 'early' | 'other') => boolean;
  /** Environment BuffCount 查询读取正在执行的当前 Buff 增强层数。 */
  readonly getCurrentBuffEnhanceCount?: () => number;
  readonly hasCurrentBuffDamageSkillCastId?: (skillCastId: number) => boolean;
  readonly saveCurrentBuffDamageSkillCastId?: (skillCastId: number) => void;
  /** Environment SaveBuffLifeTime 读取当前实例的剩余秒数；无限时长返回 null。 */
  readonly getCurrentBuffRemainingDuration?: () => number | null;
  /** SetBuffDurationAction 修改当前有限时长实例。 */
  readonly setCurrentBuffRemainingDuration?: (duration: number) => void;
  /** 把本次创建的 Buff 绑定为当前生命周期 Buff 的子实例。 */
  readonly addCurrentBuffChild?: (child: BuffApplicationHandle) => void;
  /** 动作所有者为 Ability 时绑定到其自身寿命，不能绑定到当前事件的来源技能。 */
  readonly addAbilityChildBuff?: (child: BuffApplicationHandle) => void;
  /** 仅由 Buff 生命周期与事件响应提供；暂停只作用于当前实例。 */
  readonly setCurrentBuffTimePaused?: (paused: boolean) => void;
  /** Buff 黑板写入后重建依赖动态键的属性修正；普通技能上下文不提供。 */
  readonly refreshCurrentBuffAttributeModifiers?: () => void;
  /** 仅由宿主技能/能力实体子技能提供；普通操作不得缓存或跨宿主调用。 */
  readonly requestTimelineJump?: (destinationFrame: number) => void;
  /** 宿主的实时动作执行许可；与序列有效性、Tick/End 的清理许可不同。 */
  readonly canExecuteAction?: () => boolean;
  /** 原生 AllowNext 窗口实际进入活动分支时，通知技能宿主保存本帧候选。 */
  readonly reachSkillOperableBoundary?: (skillIds: readonly string[]) => void;
  readonly registerAllowedNextSkills?: (skillIds: readonly string[]) => number;
  readonly finishAllowedNextSkills?: (registrationId: number) => void;
  readonly registerSkillBasicAttackMapping?: (mapping: RegisteredBasicAttackMapping) => number;
  readonly finishSkillBasicAttackMapping?: (registrationId: number) => void;
  /** 原生 MarkCanDash 只标记当前技能的本次施放。 */
  readonly markCurrentSkillCanDash?: () => void;
  readonly markCurrentSkillCanInterrupt?: () => void;
  /** 仅由技能时间轴宿主提供；返回原生 StoreCurSkillExecuteFrame 使用的整数局部帧。 */
  readonly getCurrentTimelineFrame?: () => number;
  /** 已发射投射物的 duration-finish 注册端口；注册项不归当前技能寿命所有。 */
  readonly launchProjectile?: LaunchProjectile;
  readonly createCallbackSkillHost?: CallbackSkillHostFactory;
}

export interface CombatOperationExecutor {
  /** Channeling 的计数身份；执行子动作仍使用实际命中目标。 */
  readonly channelingCountTarget?: (target: RuntimeTargetRef) => RuntimeTargetRef;
  readonly ownerTagQuery?: (context: CombatOperationContext) => {
    observe(changed: () => void): () => void;
    matches(
      parameters: Pick<CompiledStepParameters['listenForTagQuery'], 'tags' | 'tagQueryType'>,
    ): boolean;
  };
  readonly comboWindows?: ComboWindowRuntime;
  readonly queryTargets?: (
    query: CompiledTargetQuery,
    context: CombatOperationContext,
  ) => RuntimeTargetGroup;
  readonly frame?: () => number;
  /** 图光环复用 Buff 实例管线；接口只处理影响，不创建子动作或生命周期。 */
  readonly aura?: AuraInfluenceOperations;
  readonly executionTrace?: {
    readonly recorder: ActionExecutionTrace;
    readonly frame: () => number;
    readonly receiptCount: () => number;
  };
  /** 当前执行链使用的动作数据和固定槽目录；回调子技能据此共享同一宿主。 */
  readonly operationHost?: {
    readonly state: CombatOperationHostState;
    readonly programs: CombatOperationPrograms;
  };
  prepare?(step: ResolvedCombatOperationStep, context: CombatOperationContext): void;
  execute(step: ResolvedCombatOperationStep, context?: CombatOperationContext): boolean;
  end?(step: ResolvedCombatOperationStep, context?: CombatOperationContext): void;
  evaluate(condition: CompiledCondition, context?: CombatOperationContext): boolean;
}

/**
 * 技能程序不携带运行时对象身份。普通干员技能默认仍由 program.operatorId 承担这些职责；
 * 能力实体技能必须显式提供自身身份，不能把发射者或继承的 SkillCastInfo 冒充为 Owner。
 */
export interface SkillRuntimeHostIdentity {
  /** 动作树中 Owner/Source 的真实 AbilitySystem 实体身份。 */
  readonly actionOwnerId: string;
  readonly actionSourceId: string;
  /** 能力实体宿主的稳定句柄；普通干员技能不提供。 */
  readonly actionOwnerAbilityEntity?: AbilityEntityTargetRef;
  /** 回执与技能生命周期事件的发布主体。 */
  readonly eventSourceId: string;
  /** 语义事件注册仍只接受干员；非干员宿主在契约扩展前不得伪造一个。 */
  readonly semanticEventOwnerOperatorId?: string;
}

type SkillRuntimeDependencies = {
  /** 实体子技能的初始动作目标及直属 Buff 寿命归属。 */
  readonly currentTarget?: RuntimeTargetRef;
  readonly addAbilityChildBuff?: (child: BuffApplicationHandle) => void;
  /** 显式施放实例身份；null 或缺失表示固定技能定义。 */
  readonly castId?: string | null;
  readonly clock: CombatClock;
  /** 原生费用属性在开始门禁和实际扣费时分别重新求值。 */
  readonly resolveCosts?: (
    costs: readonly CompiledSkillExecutionProgram['costs'][number][],
  ) => readonly CompiledSkillExecutionProgram['costs'][number][];
  readonly receipt: CombatReceiptSink;
  readonly operations: CombatOperationExecutor;
  readonly allocateSkillCastId: () => number;
  readonly semanticEvents?: CombatSemanticEventRuntime;
  /** 干员实体级黑板由同一能力系统下的所有技能共享，技能 direct blackboard 仅回退读取它。 */
  readonly entityBlackboard?: ActionBlackboard;
  readonly actionBlackboard?: ActionBlackboard;
  /** 同一干员同一技能的多个时间轴块共用冷却账本。 */
  readonly cooldown?: SkillCooldown;
  /** 共享账本只能由一个运行实例逐帧推进。 */
  readonly advancesCooldown?: boolean;
  /** 原生 CastEnd 清理完成后向所有者 AbilitySystem 同步发布 OnSkillEnd。 */
  readonly emitSkillEnd?: (payload: AbilitySkillPayload) => void;
  readonly onSkillExclusiveTimeExecuted?: (skillId: string) => void;
  readonly emitSkillInterrupted?: (
    payload: AbilitySkillPayload & { reason: RuntimeSkillInterruptReason },
  ) => void;
  /** 原生费用实际应用成功后、同帧时间轴动作前同步发布 OnAfterSkillApplyCost。 */
  readonly emitAfterSkillApplyCost?: (payload: AbilitySkillPayload) => void;
  readonly launchProjectile?: LaunchProjectile;
  readonly createCallbackSkillHost?: CallbackSkillHostFactory;
  readonly hostIdentity?: SkillRuntimeHostIdentity;
  readonly damageSnapshotProgram?: DamageCalculationSnapshotProgram;
  /** 干员技能使用战斗账本；零费用实体技能传null，不拥有资源状态。 */
  readonly resources: CombatResources | null;
  /** 必须与构造 operations 执行链时注入的状态是同一对象。 */
  readonly operationState?: CombatOperationHostState;
};

/** 一次编译后技能的有状态实例；创建后只用于一场战斗。 */
export class SkillRuntime {
  readonly runtimeState: SkillRuntimeState;
  readonly #program: CompiledSkillExecutionProgram;
  readonly #dependencies: SkillRuntimeDependencies;
  readonly #context: CombatExecutionContext = {};
  readonly #blackboard: ActionBlackboard;
  readonly #initialBlackboard: ReturnType<ActionBlackboard['snapshot']>;
  readonly #initialBlackboardCalculations: Readonly<Record<string, ActionValueCalculation>>;
  readonly #execution: ReturnType<typeof createSkillExecutionState>;
  readonly #targetContext: RuntimeTargetContext;
  readonly #operationContext: CombatOperationContext;
  readonly #sequenceRuntime: CombatActionSequenceRuntime;
  readonly #cooldown: SkillCooldown;
  readonly #advancesCooldown: boolean;
  #timeline: TimelineActionProcessor | null = null;
  readonly #timelineJump = new SkillTimelineJumpGate();
  // null 表示原实例已回收；保留引用身份，直到正常的技能清理阶段移除。
  readonly #attachedBuffBindings = new Map<string, BuffApplicationHandle | null>();
  readonly #hostIdentity: SkillRuntimeHostIdentity;
  #pendingTransition: RuntimeSkillTransition | null = null;

  constructor(
    program: CompiledSkillExecutionProgram,
    dependencies: SkillRuntimeDependencies,
    restored?: {
      readonly state: SkillRuntimeState;
      readonly damageSnapshotProgram: DamageCalculationSnapshotProgram;
      readonly resolveAttachedBuff: (reference: BuffReference) => BuffApplicationHandle | undefined;
    },
  ) {
    this.#program = program;
    this.#dependencies = dependencies;
    const castId = dependencies.castId ?? null;
    if (restored !== undefined && restored.state.castId !== castId) {
      throw new Error('restored skill cast identity does not match its instance');
    }
    if (
      restored !== undefined &&
      dependencies.actionBlackboard !== undefined &&
      dependencies.actionBlackboard.runtimeState !== restored.state.blackboard
    )
      throw new Error('restored skill must use the restored action blackboard');
    this.#execution = restored?.state.execution ?? createSkillExecutionState();
    this.#targetContext = new RuntimeTargetContext(this.#execution.targetContext);
    this.#hostIdentity =
      dependencies.hostIdentity ??
      Object.freeze({
        actionOwnerId: program.operatorId,
        actionSourceId: program.operatorId,
        eventSourceId: program.operatorId,
        semanticEventOwnerOperatorId: program.operatorId,
      });
    this.#blackboard =
      (restored === undefined
        ? dependencies.actionBlackboard
        : ActionBlackboard.bindRuntimeState(restored.state.blackboard)) ??
      new ActionBlackboard(undefined, dependencies.entityBlackboard);
    const suppliedBlackboard = restored === undefined ? this.#blackboard.snapshot() : {};
    this.#initialBlackboard = restored?.state.initialBlackboard ?? {
      ...program.initialBlackboard,
      ...suppliedBlackboard,
    };
    this.#initialBlackboardCalculations =
      restored?.state.initialBlackboardCalculations ??
      Object.fromEntries(
        Object.entries(this.#initialBlackboard).flatMap(([key, value]) => {
          if (typeof value !== 'number') return [];
          const inherited = Object.hasOwn(suppliedBlackboard, key)
            ? this.#blackboard.getValueCalculation(key)
            : undefined;
          if (inherited !== undefined && inherited.result === value) return [[key, inherited]];
          if (
            Object.hasOwn(suppliedBlackboard, key) ||
            !Object.hasOwn(program.initialBlackboard, key) ||
            program.initialBlackboard[key] !== value
          )
            return [];
          return [
            [
              key,
              {
                operation: 'assign',
                left: 0,
                right: value,
                result: value,
                sourceKind: 'skillBlackboard',
                sourceSkillId: program.skillId,
                ...(program.skillLevel === undefined
                  ? {}
                  : { sourceSkillLevel: program.skillLevel }),
                sourceKey: key,
              } satisfies ActionValueCalculation,
            ],
          ];
        }),
      );
    if (
      dependencies.resources !== null &&
      this.#hostIdentity.actionOwnerAbilityEntity !== undefined
    )
      throw new Error('ability entity skill cannot own an operator resource ledger');
    if (dependencies.resources === null) this.#requireNoResourceCost(program.costs);
    this.#cooldown =
      dependencies.cooldown ??
      new SkillCooldown(
        program.cooldownFrames,
        program.costFrame,
        undefined,
        restored?.state.cooldown,
      );
    if (restored !== undefined && this.#cooldown.runtimeState !== restored.state.cooldown)
      throw new Error('restored skill must use the restored shared cooldown');
    this.#advancesCooldown = dependencies.advancesCooldown ?? true;
    const runtime = this;
    this.#operationContext = {
      executingSkillElement: program.element,
      skillExecution: this.#execution,
      currentTarget: dependencies.currentTarget,
      addAbilityChildBuff: dependencies.addAbilityChildBuff,
      blackboard: this.#blackboard,
      damageCalculationSnapshots: new DamageCalculationSnapshots(
        restored?.damageSnapshotProgram ?? dependencies.damageSnapshotProgram,
        restored?.state.damageSnapshots,
      ),
      targetContext: this.#targetContext,
      get actionInputTargets() {
        return runtime.#execution.inputTargets;
      },
      actionOwnerId: this.#hostIdentity.actionOwnerId,
      actionSourceId: this.#hostIdentity.actionSourceId,
      executionActionId: castId ?? this.#program.skillId,
      ...(this.#hostIdentity.actionOwnerAbilityEntity === undefined
        ? {}
        : { actionOwnerAbilityEntity: this.#hostIdentity.actionOwnerAbilityEntity }),
      ...(dependencies.createCallbackSkillHost === undefined
        ? {}
        : { createCallbackSkillHost: dependencies.createCallbackSkillHost }),
      requestTimelineJump: destinationFrame => this.#requestTimelineJump(destinationFrame),
      reachSkillOperableBoundary: skillIds => this.#reachSkillOperableBoundary(skillIds),
      registerAllowedNextSkills: skillIds => {
        const id = this.#execution.nextInputRegistrationId++;
        this.#execution.allowedNextSkillPacks.set(id, [...skillIds]);
        return id;
      },
      finishAllowedNextSkills: id => {
        this.#execution.allowedNextSkillPacks.delete(id);
      },
      registerSkillBasicAttackMapping: mapping => {
        const id = this.#execution.nextInputRegistrationId++;
        this.#execution.basicAttackMappings.set(id, mapping);
        return id;
      },
      finishSkillBasicAttackMapping: id => {
        this.#execution.basicAttackMappings.delete(id);
      },
      markCurrentSkillCanDash: () => {
        this.runtimeState.markedCanDash = true;
      },
      markCurrentSkillCanInterrupt: () => {
        this.runtimeState.markedCanInterrupt = true;
      },
      getCurrentTimelineFrame: () => roundToEven(this.#execution.passedFrames),
      ...(dependencies.launchProjectile === undefined
        ? {}
        : { launchProjectile: dependencies.launchProjectile }),
      get skillCastInfo() {
        // Reset 在施放正式开始前执行，只能读取本次准备的来源，不能读取上一轮施放。
        if (
          runtime.#execution.state !== 'casting' &&
          runtime.#execution.preparedSkillCastInfo !== undefined
        )
          return runtime.#execution.preparedSkillCastInfo;
        return runtime.#execution.skillCastId === 0 ? undefined : runtime.skillCastInfo;
      },
      overrideEnvironmentSkillCastInfo: info => {
        runtime.#execution.skillCastId = info.skillCastId;
        runtime.#execution.inheritedSkillCastInfo = { ...info };
        runtime.#execution.nonReturnedSpCost = info.nonReturnedSpCost;
      },
      attachBuffToCurrentSkill: buff =>
        runtime.attachBuffToCast(runtime.#execution.skillCastId, buff),
      detachBuffFromCurrentSkill: buff => {
        const key = buffReferenceKey(buff.reference);
        runtime.#execution.attachedBuffs.delete(key);
        runtime.#attachedBuffBindings.delete(key);
      },
      get pendingNextSkillId() {
        return runtime.#pendingTransition?.nextSkillId;
      },
      attachBuffToNextSkill: buff => {
        const transition = runtime.#pendingTransition;
        if (transition === null) throw new Error('no pending next skill during CastEnd');
        transition.attachBuffToNextSkill(buff);
      },
    };
    this.#sequenceRuntime = new CombatActionSequenceRuntime(
      dependencies.operations,
      this.#operationContext,
      {
        stepReached: step => this.record('CombatStepReached', { kind: step.kind }),
        conditionEvaluated: (condition, passed) =>
          this.record('CombatConditionEvaluated', { kind: condition.kind, passed }),
      },
      dependencies.semanticEvents,
      this.#hostIdentity.semanticEventOwnerOperatorId,
      restored?.state.sequenceHost,
    );
    const operationState =
      restored?.state.operations ?? dependencies.operationState ?? createCombatOperationHostState();
    if (
      restored !== undefined &&
      dependencies.operationState !== undefined &&
      dependencies.operationState !== restored.state.operations
    ) {
      throw new Error('restored skill must use the restored operation host state');
    }
    this.runtimeState = restored?.state ?? {
      castId,
      markedCanDash: false,
      markedCanInterrupt: false,
      execution: this.#execution,
      blackboard: this.#blackboard.runtimeState,
      initialBlackboard: this.#initialBlackboard,
      initialBlackboardCalculations: this.#initialBlackboardCalculations,
      cooldown: this.#cooldown.runtimeState,
      sequenceHost: this.#sequenceRuntime.sequenceHostState,
      damageSnapshots: this.#operationContext.damageCalculationSnapshots!.runtimeState,
      operations: operationState,
      timeline: null,
    };
    if (restored !== undefined) {
      for (const [key, reference] of this.#execution.attachedBuffs) {
        const binding = restored.resolveAttachedBuff(reference);
        if (
          buffReferenceKey(reference) !== key ||
          (binding !== undefined && buffReferenceKey(binding.reference) !== key)
        )
          throw new Error(`restored attached Buff ${key} has a different identity`);
        this.#attachedBuffBindings.set(key, binding ?? null);
      }
      if (restored.state.timeline !== null)
        this.#timeline = this.#createTimeline(restored.state.timeline);
    }
  }

  /** 固定动作到快照槽位的映射由分支共用，不能跟随状态复制后重新编号。 */
  get damageSnapshotProgram(): DamageCalculationSnapshotProgram {
    return this.#operationContext.damageCalculationSnapshots!.program;
  }

  get state(): RuntimeSkillState {
    return this.#execution.state;
  }

  get skillId(): string {
    return this.#program.skillId;
  }

  /** 路由包装器用实际执行技能 ID，其余技能用自身 ID。 */
  get transitionSkillId(): string {
    return this.#program.executionSkillId ?? this.#program.skillId;
  }

  /** 文档中的技能释放身份；单元测试程序可能缺失。 */
  get castId(): string | undefined {
    return this.runtimeState.castId ?? undefined;
  }

  get skillType(): CompiledSkillExecutionProgram['skillType'] {
    return this.#program.skillType;
  }

  /** 普攻执行到此帧后，连段接续目标才更新为下一段。 */
  get offsetRecordFrame(): number | undefined {
    return this.#program.offsetRecordFrame;
  }

  get dontInterruptCombo(): boolean {
    return this.#program.dontInterruptCombo === true;
  }

  get nativeSkillType(): CompiledSkillExecutionProgram['nativeSkillType'] {
    return this.#program.nativeSkillType;
  }

  get normalSkillSubType(): CompiledSkillExecutionProgram['normalSkillSubType'] {
    return this.#program.normalSkillSubType;
  }

  get timelineBlockFrames(): number | undefined {
    return this.#program.timelineBlockFrames;
  }

  /** 玩家技能的正式块宽由实际 AllowNext 分支或 canInterrupt 决定；静态块宽只供预览。 */
  get usesRuntimeOperableBoundary(): boolean {
    return this.#program.exclusiveFrame !== undefined;
  }

  get timelineBlockFollowUpSkillId(): string | undefined {
    return this.#program.timelineBlockFollowUpSkillId;
  }

  get reachedOperableBoundaryFrame(): number | undefined {
    return this.#execution.reachedOperableBoundaryFrame;
  }

  get operableBoundaryCandidateFrame(): number | undefined {
    return this.#execution.operableBoundaryCandidateFrame;
  }

  get operableBoundaryCandidateSkillIds(): readonly string[] {
    return this.#execution.operableBoundaryCandidateSkillIds;
  }

  takeOperableBoundaryCandidate():
    { readonly frame: number; readonly skillIds: readonly string[] } | undefined {
    const frame = this.#execution.operableBoundaryCandidateFrame;
    if (frame === undefined || this.#execution.operableBoundaryCandidateSkillIds.length === 0)
      return undefined;
    const skillIds = [...this.#execution.operableBoundaryCandidateSkillIds];
    this.#execution.operableBoundaryCandidateFrame = undefined;
    this.#execution.operableBoundaryCandidateSkillIds.length = 0;
    return { frame, skillIds };
  }

  markOperableBoundaryReached(frame = this.currentTimelineFrame): void {
    if (this.#execution.reachedOperableBoundaryFrame !== undefined) return;
    this.#execution.reachedOperableBoundaryFrame = frame;
  }

  get passedFrames(): number {
    return this.#execution.passedFrames;
  }

  /** 原生比较 Unity frameCount；固定宿主一次更新映射一帧，不使用技能局部帧。 */
  get startedInCurrentFrame(): boolean {
    return this.#execution.castStartFrame === this.#dependencies.clock.frame;
  }

  /** 原生 canInterrupt：保护时间已过，或本次施放执行了 MarkCanInterrupt。 */
  get canInterrupt(): boolean | undefined {
    if (this.runtimeState.markedCanInterrupt) return true;
    if (this.#program.exclusiveFrame === undefined) return undefined;
    // 原生按秒比较 passedTime > exclusiveFrame / 30 + 0.00001。
    return this.#execution.passedFrames > this.#program.exclusiveFrame + 0.0003;
  }

  /** 原生 Skill.canDash：先复用 canInterrupt，再读取本次施放的 MarkCanDash 标记。 */
  get canDash(): boolean | undefined {
    return this.runtimeState.markedCanDash ? true : this.canInterrupt;
  }

  get activeAllowedNextSkillIds(): readonly string[] {
    return [...this.#execution.allowedNextSkillPacks.values()].flat();
  }

  get basicAttackMappings(): ReadonlyMap<number, RegisteredBasicAttackMapping> {
    return this.#execution.basicAttackMappings;
  }

  get currentTimelineFrame(): number {
    return roundToEven(this.#execution.passedFrames);
  }

  get appliedCost(): boolean {
    return this.#execution.appliedCost;
  }

  get nonReturnedSpCost(): number {
    return this.#execution.nonReturnedSpCost;
  }

  get cooldown(): SkillCooldownSnapshot {
    return this.#cooldown.snapshot;
  }

  get skillCastInfo(): CombatSkillCastInfo {
    if (this.#execution.skillCastId === 0)
      throw new Error(`skill '${this.#program.skillId}' has not started`);
    const origin = this.#execution.inheritedSkillCastInfo;
    return {
      skillCastId: this.#execution.skillCastId,
      originSkillId: origin?.originSkillId ?? this.#program.skillId,
      originSkillTags: origin === undefined ? this.#program.skillTags : origin.originSkillTags,
      originSkillType: origin?.originSkillType ?? this.#program.skillType,
      ...(origin?.originCastId !== undefined
        ? { originCastId: origin.originCastId }
        : this.castId === undefined
          ? {}
          : { originCastId: this.castId }),
      nonReturnedSpCost: this.#execution.nonReturnedSpCost,
    };
  }

  get processingSkillCastId(): number | undefined {
    return this.#execution.preparedSkillCastId || this.#execution.skillCastId || undefined;
  }

  get operations(): CombatOperationExecutor {
    return this.#dependencies.operations;
  }

  get operationContext(): CombatOperationContext {
    return this.#operationContext;
  }

  canStart(): boolean {
    return this.#execution.state !== 'casting';
  }

  prepareStartBlackboard(values: Readonly<Record<string, number>>): void {
    if (this.#execution.state === 'casting') {
      throw new Error(`skill '${this.#program.skillId}' is already casting`);
    }
    this.#execution.preparedStartBlackboard = Object.freeze({ ...values });
  }

  prepareAfterCastStart(preparation: SkillCastStartPreparation): void {
    if (!this.canStart()) throw new Error(`skill '${this.skillId}' is already casting`);
    this.#execution.preparedCastStart = structuredClone(preparation);
  }

  prepareSkillCastId(skillCastId: number): void {
    if (this.#execution.state === 'casting') {
      throw new Error(`skill '${this.#program.skillId}' is already casting`);
    }
    if (!Number.isSafeInteger(skillCastId) || skillCastId <= 0) {
      throw new RangeError('prepared skill cast id must be a positive safe integer');
    }
    this.#execution.preparedSkillCastId = skillCastId;
  }

  prepareCastInput(input: {
    readonly skipApplyCost: boolean;
    readonly inputTarget?: RuntimeTargetRef | null;
    readonly inputTargets?: readonly RuntimeTargetRef[];
    readonly allowMultiInputTarget?: boolean;
    readonly inheritedSkillCastInfo?: CombatSkillCastInfo;
    readonly producedBy?: CombatObjectRef;
  }): void {
    if (this.#execution.state === 'casting') {
      throw new Error(`skill '${this.#program.skillId}' is already casting`);
    }
    const inherited = input.inheritedSkillCastInfo;
    if (inherited !== undefined) {
      if (!Number.isSafeInteger(inherited.skillCastId) || inherited.skillCastId <= 0) {
        throw new RangeError('inherited skill cast id must be a positive safe integer');
      }
      this.#execution.preparedSkillCastInfo = { ...inherited };
      this.#execution.preparedSkillCastId = inherited.skillCastId;
    }
    this.#execution.preparedSkipApplyCost = input.skipApplyCost;
    const targets = input.inputTargets ?? (input.inputTarget == null ? [] : [input.inputTarget]);
    this.#execution.preparedInputTargets = (
      input.allowMultiInputTarget ? targets : targets.slice(0, 1)
    ).map(target => ({ ...target }));
    this.#execution.preparedProducer = input.producedBy;
  }

  /** 时间轴声明的玩家操作即使原生门槛不满足也继续执行，并按旧版展示规则扣费。 */
  prepareForcedTimelineCast(): void {
    if (this.#execution.state === 'casting') {
      throw new Error(`skill '${this.#program.skillId}' is already casting`);
    }
    this.#execution.preparedForceTimelinePayment = true;
  }

  attachBuffToCast(skillCastId: number, buff: BuffApplicationHandle): void {
    const currentCastId = this.#execution.preparedSkillCastId || this.#execution.skillCastId;
    if (skillCastId <= 0 || skillCastId !== currentCastId) {
      throw new Error('cannot attach a Buff using a stale skill cast context');
    }
    // 原生 Skill.AttachBuff 按实例去重，并保留首次附着顺序。
    this.attachInheritedBuff(buff);
  }

  attachInheritedBuff(buff: BuffApplicationHandle): void {
    const reference = buff.reference;
    const key = buffReferenceKey(reference);
    this.#execution.attachedBuffs.set(key, { ...reference });
    this.#attachedBuffBindings.set(key, buff);
  }

  trySwitchToBuffCast(
    currentSkill?: {
      readonly skillType: CompiledSkillExecutionProgram['skillType'];
      readonly skillCastInfo: CombatSkillCastInfo;
      readonly canInterrupt: boolean;
    },
    beforeCastStart?: () => void,
    withProcessingSkill: (execute: () => void) => void = execute => execute(),
  ): boolean {
    const route = this.#program.switchToBuffCast;
    if (
      route?.currentSkillTypes !== undefined &&
      currentSkill !== undefined &&
      currentSkill.skillType === undefined
    ) {
      throw new Error(
        'SwitchToBuffCast player-type condition requires the current skill player type',
      );
    }
    if (
      route === undefined ||
      (route.currentSkillTypes !== undefined &&
        (currentSkill === undefined ||
          currentSkill.skillType === undefined ||
          !route.currentSkillTypes.includes(currentSkill.skillType))) ||
      (route.requiresCurrentSkillNotInterruptible === true &&
        (currentSkill === undefined || currentSkill.canInterrupt))
    ) {
      return false;
    }
    this.#blackboard.restore(
      this.#initialBlackboard,
      undefined,
      this.#initialBlackboardCalculations,
    );
    this.#blackboard.assign(this.#execution.preparedStartBlackboard);
    this.#targetContext.clear();
    this.#operationContext.damageCalculationSnapshots!.clear();
    if (route.asSkillCast) {
      this.#execution.skillCastId =
        this.#execution.preparedSkillCastId === 0
          ? this.#dependencies.allocateSkillCastId()
          : this.#execution.preparedSkillCastId;
      if (!Number.isSafeInteger(this.#execution.skillCastId) || this.#execution.skillCastId <= 0)
        throw new RangeError('allocated skill cast id must be a positive safe integer');
      this.#execution.nonReturnedSpCost = 0;
    }
    const skillCastInfo = route.asSkillCast ? this.skillCastInfo : currentSkill?.skillCastInfo;
    if (skillCastInfo === undefined) return false;
    // 旁路不启动候选技能；为这次同步执行固定快照施法身份，不能把一个事后会
    // 回落到候选技能的 getter 泄漏给操作执行器。
    const routeContext: CombatOperationContext = {
      ...this.#operationContext,
      skillCastInfo,
    };
    if (route.condition !== undefined) {
      const passed = this.#dependencies.operations.evaluate(route.condition, routeContext);
      this.record('CombatConditionEvaluated', { kind: route.condition.kind, passed });
      if (!passed) return false;
    }
    const cooldownReserved = this.#cooldown.tryReserve();
    if (this.#cooldown.snapshot.configured) {
      this.record(cooldownReserved ? 'SkillCooldownReserved' : 'SkillCooldownUnavailableAtStart', {
        remainingFrames: this.#cooldown.snapshot.remainingFrames,
      });
    }
    const executeRoute = () => {
      if (route.asSkillCast) {
        beforeCastStart?.();
        // 旁路不调用 beginSkillCast，扣费策略必须读取本次输入，不能沿用上次施法状态。
        this.#applyCost(true, {
          preparationCast: this.#dependencies.clock.frame < 0,
          forceTimelinePayment: this.#execution.preparedForceTimelinePayment,
        });
      }
      // 施法旁路的 Buff 必须继承扣费后的施法快照；条件检查时尚未支付费用。
      // 非施法旁路仍沿用当前技能的身份与消耗，不能换成候选技能。
      const executionContext = route.asSkillCast
        ? { ...routeContext, skillCastInfo: this.skillCastInfo }
        : routeContext;
      this.#sequenceRuntime
        .createSequence(route.sequence, executionContext)
        .executeInstant(this.#context);
      this.record('SkillSwitchedToBuff', { asSkillCast: route.asSkillCast });
      if (route.asSkillCast) this.#emitSkillEnd();
    };
    // 非施法旁路仍处理当前技能；只有 AsSkillCast 临时覆盖至自身，包含结束事件。
    if (route.asSkillCast) withProcessingSkill(executeRoute);
    else executeRoute();
    this.#execution.preparedStartBlackboard = {};
    this.#execution.preparedSkillCastId = 0;
    this.#execution.preparedCastStart = undefined;
    this.#execution.preparedForceTimelinePayment = false;
    return true;
  }

  tryStart(): boolean {
    if (this.#execution.state === 'casting')
      throw new Error(`skill '${this.#program.skillId}' is casting`);
    const cooldownReserved = this.#cooldown.tryReserve();
    if (this.#cooldown.snapshot.configured) {
      this.record(cooldownReserved ? 'SkillCooldownReserved' : 'SkillCooldownUnavailableAtStart', {
        remainingFrames: this.#cooldown.snapshot.remainingFrames,
      });
    }
    if (!this.#execution.preparedSkipApplyCost) {
      const startCosts = this.#resolvedCosts();
      if (!this.#canPay(startCosts))
        this.#recordCostUnavailable('SkillCostUnavailableAtStart', startCosts);
    }

    this.runtimeState.markedCanDash = false;
    this.runtimeState.markedCanInterrupt = false;
    this.#timeline = this.#createTimeline();
    this.#blackboard.restore(
      this.#initialBlackboard,
      undefined,
      this.#initialBlackboardCalculations,
    );
    this.#targetContext.clear();
    this.#blackboard.assign(this.#execution.preparedStartBlackboard);
    this.#execution.preparedStartBlackboard = {};
    this.runtimeState.timeline = this.#timeline.runtimeState;
    // Reset 也可能读取动作输入；旧技能已结束，此处才切换到新请求的目标。
    this.#execution.inputTargets = this.#execution.preparedInputTargets;
    this.#operationContext.damageCalculationSnapshots!.clear();
    this.#timeline.reset(this.#context);
    beginSkillCast(this.#execution, this.#dependencies.clock.frame, () =>
      this.#dependencies.allocateSkillCastId(),
    );
    this.record('SkillStarted', undefined, undefined, this.#execution.preparedProducer);
    this.#execution.preparedProducer = undefined;
    const afterCastStart = this.#execution.preparedCastStart;
    this.#execution.preparedCastStart = undefined;
    if (afterCastStart !== undefined)
      applySkillCastStartPreparation(afterCastStart, this.#operationContext);
    // 原生 `TryCastSkill` 会立即执行一次 `OnTick(0, 0)`。
    this.#tick(0);
    return true;
  }

  advanceFrame(): void {
    this.advance(COMBAT_FRAME_INTERVAL, COMBAT_FRAME_INTERVAL);
  }

  #createTimeline(state?: SkillRuntimeState['timeline']) {
    return this.#sequenceRuntime.createTimeline(
      this.#program.timelineActions,
      {
        started: action => this.record('TimelineActionStarted', { startFrame: action.startFrame }),
        ended: action => this.record('TimelineActionEnded', { startFrame: action.startFrame }),
      },
      state ?? undefined,
    );
  }

  readonly #executionHost: SkillAdvanceHost & SkillTickHost = {
    applyCost: () => this.#applyCost(true),
    tickTimeline: (frame, delta) => {
      // 原生在扣费之后、时间轴之前通知一次可中断边界；与显示块尾无关。
      if (
        !this.#execution.executedExclusiveCallback &&
        this.#program.exclusiveFrame !== undefined &&
        this.canInterrupt
      ) {
        this.#execution.executedExclusiveCallback = true;
        this.#dependencies.onSkillExclusiveTimeExecuted?.(this.transitionSkillId);
      }
      this.#timeline?.tick(frame, delta, this.#context);
    },
    advanceCooldown: delta => this.#cooldown.advance(delta),
    cooldownReady: () => this.record('SkillCooldownReady'),
    tick: delta => this.#tick(delta),
    timelineComplete: () => this.#timeline?.isComplete === true,
    end: () => this.end(),
  };

  /** 低层显式增量入口，单位秒；AbilitySystem 分派负责施放当帧保护及共享冷却。 */
  advance(timelineDeltaSeconds: number, cooldownDeltaSeconds: number): void {
    advanceSkillExecution(
      this.#execution,
      this.#program.naturalDurationFrames,
      this.#advancesCooldown,
      timelineDeltaSeconds,
      cooldownDeltaSeconds,
      this.#executionHost,
    );
  }

  end(): void {
    if (this.#execution.state !== 'casting') return;
    const attachedAtEnd = this.#captureAttachedBuffs();
    endSkillExecution(this.#execution, {
      endTimeline: frame => this.#timeline?.end(frame, this.#context),
      finishAttached: () => this.#finishAttachedBuffs(attachedAtEnd),
      finishCooldown: () => this.#cooldown.finishCast(),
      cooldownRefunded: () => this.record('SkillCooldownRefunded'),
      recordEnded: () => this.record('SkillEnded'),
      emitEnded: () => this.#emitSkillEnd(),
    });
  }

  interrupt(reason: RuntimeSkillInterruptReason, transition?: RuntimeSkillTransition): void {
    if (this.#execution.state !== 'casting') return;
    this.#pendingTransition = transition ?? null;
    const attachedAtEnd = this.#captureAttachedBuffs();
    try {
      endSkillExecution(this.#execution, {
        endTimeline: frame => this.#timeline?.end(frame, this.#context),
        finishAttached: () => this.#finishAttachedBuffs(attachedAtEnd),
        finishCooldown: () => this.#cooldown.finishCast(),
        cooldownRefunded: () => this.record('SkillCooldownRefunded'),
        recordEnded: () =>
          this.record('SkillInterrupted', {
            reason,
            ...(transition?.nextCastId === undefined ? {} : { nextCastId: transition.nextCastId }),
          }),
        emitEnded: () => {
          this.#dependencies.emitSkillInterrupted?.({ ...this.#skillEventPayload(), reason });
          this.#emitSkillEnd();
        },
      });
    } finally {
      this.#pendingTransition = null;
    }
  }

  record(
    event: string,
    data?: Readonly<Record<string, boolean | number | string | null>>,
    targetId?: string,
    producedBy?: CombatObjectRef,
  ): void {
    this.#dependencies.receipt.record({
      frame: this.#dependencies.clock.frame,
      time: this.#dependencies.clock.time,
      event,
      sourceId: this.#hostIdentity.eventSourceId,
      ...(producedBy === undefined ? {} : { producedBy }),
      ...(targetId === undefined ? {} : { targetId }),
      data: {
        skillId: this.#program.skillId,
        ...(this.castId === undefined ? {} : { castId: this.castId }),
        ...data,
      },
    });
  }

  #tick(deltaTime: number): void {
    tickSkillExecution(this.#execution, this.#program.costFrame, deltaTime, this.#executionHost);
  }

  #resolvedCosts(
    preparation = this.#dependencies.clock.frame < 0,
  ): readonly CompiledSkillExecutionProgram['costs'][number][] {
    const costs = this.#dependencies.resolveCosts?.(this.#program.costs) ?? this.#program.costs;
    // Endaxis 准备期技能免技力费用；终结技能量与技能自身资源效果仍按定义执行。
    return preparation ? costs.filter(cost => cost.resource !== 'sp') : costs;
  }

  #requireNoResourceCost(costs: CompiledSkillExecutionProgram['costs']): void {
    if (costs.some(cost => cost.value !== 0))
      throw new Error(`skill '${this.skillId}' has a nonzero cost but no resource account`);
  }

  #canPay(costs: CompiledSkillExecutionProgram['costs']): boolean {
    if (this.#dependencies.resources !== null)
      return this.#dependencies.resources.canPay(this.#hostIdentity.actionOwnerId, costs);
    this.#requireNoResourceCost(costs);
    return true;
  }

  /** 在失败发生时记录余额与已解析费用，展示端不重新计算支付条件。 */
  #recordCostUnavailable(event: string, costs: CompiledSkillExecutionProgram['costs']): void {
    const resources = this.#dependencies.resources;
    const detail: Record<string, number> = {};
    if (resources !== null) {
      for (const cost of costs) {
        if (resources.canPay(this.#hostIdentity.actionOwnerId, [cost])) continue;
        detail[`${cost.resource}Need`] = cost.value;
        detail[`${cost.resource}Current`] =
          cost.resource === 'sp'
            ? resources.sp
            : resources.getUltimateEnergy(this.#hostIdentity.actionOwnerId);
      }
    }
    this.record(event, detail);
  }

  #applyCost(
    emitSkillEvent: boolean,
    paymentContext = {
      preparationCast: this.#execution.preparationCast,
      forceTimelinePayment: this.#execution.forceTimelinePayment,
    },
  ): boolean {
    const costs = this.#resolvedCosts(paymentContext.preparationCast);
    if (this.#dependencies.resources === null) this.#requireNoResourceCost(costs);
    const payment =
      this.#dependencies.resources === null
        ? { paid: true, nonReturnedSpCost: 0, changes: [] }
        : this.#dependencies.resources.pay(this.#hostIdentity.actionOwnerId, costs, {
            forceTimelinePayment: paymentContext.forceTimelinePayment,
          });
    if (!payment.paid) {
      this.#recordCostUnavailable('SkillCostRejected', costs);
      return false;
    }
    this.#execution.appliedCost = true;
    // 无新增消耗时保留继承的施法费用，供后续回能动作读取。
    if (payment.nonReturnedSpCost > Math.fround(0.00001))
      this.#execution.nonReturnedSpCost = payment.nonReturnedSpCost;
    for (const change of payment.changes) {
      if (change.resource === 'sp') {
        this.record('SpChanged', {
          recipient: 'team',
          baseValue: change.baseValue,
          requestedValue: change.requestedValue,
          actualValue: change.actualValue,
          previousValue: change.previousValue,
          currentValue: change.currentValue,
        });
      } else {
        this.record(
          'UltimateEnergyChanged',
          {
            recipient: 'operator',
            baseValue: change.baseValue,
            requestedValue: change.requestedValue,
            applied: change.applied,
            actualValue: change.actualValue,
            previousValue: change.previousValue,
            currentValue: change.currentValue,
          },
          change.operatorId,
        );
      }
    }
    this.record('SkillCostApplied', {
      nonReturnedSpCost: payment.nonReturnedSpCost,
      ...(this.#dependencies.resources === null
        ? {}
        : {
            remainingSp: this.#dependencies.resources.sp,
            remainingUltimateEnergy: this.#dependencies.resources.getUltimateEnergy(
              this.#hostIdentity.actionOwnerId,
            ),
          }),
    });
    if (emitSkillEvent) this.#dependencies.emitAfterSkillApplyCost?.(this.#skillEventPayload());
    return true;
  }

  #requestTimelineJump(destinationFrame: number): void {
    if (this.#timelineJump.isExecuting) return;
    const timeline = this.#timeline;
    if (timeline === null || this.#execution.state !== 'casting') {
      throw new Error(`skill '${this.#program.skillId}' cannot jump outside an active cast`);
    }
    this.#timelineJump.execute(
      destinationFrame,
      this.#execution.passedFrames,
      this.#program.naturalDurationFrames,
      () => {
        // 原生允许 epsilon 内的微小回拨；它不会重新执行已过的调度项。
        timeline.jumpTo(
          destinationFrame,
          Math.min(destinationFrame, this.#execution.passedFrames),
          this.#context,
        );
        this.#execution.passedFrames = destinationFrame;
        this.record('SkillTimelineJumped', { destinationFrame });
      },
      () => this.end(),
    );
  }

  #reachSkillOperableBoundary(skillIds: readonly string[]): void {
    if (this.#execution.reachedOperableBoundaryFrame !== undefined) return;
    const frame = this.currentTimelineFrame;
    if (this.#execution.operableBoundaryCandidateFrame !== frame) {
      this.#execution.operableBoundaryCandidateFrame = frame;
      this.#execution.operableBoundaryCandidateSkillIds.length = 0;
    }
    for (const skillId of skillIds) {
      if (!this.#execution.operableBoundaryCandidateSkillIds.includes(skillId)) {
        this.#execution.operableBoundaryCandidateSkillIds.push(skillId);
      }
    }
  }

  #emitSkillEnd(): void {
    this.#dependencies.emitSkillEnd?.(this.#skillEventPayload());
  }

  #finishAttachedBuffs(
    attachedAtEnd: readonly (readonly [string, BuffApplicationHandle | null])[],
  ): void {
    // CastEnd 在 OnSkillEnd 之前正序 MarkFinish(Other)，不传入结束来源/施法信息。
    for (const [, buff] of attachedAtEnd) {
      if (buff !== null && !buff.isRecycled) buff.finish('other', null);
    }
    // CastEnd 在时间轴清理前取快照；清理中新增的实例不属于本次移除集合。
    for (const [key] of attachedAtEnd) {
      this.#execution.attachedBuffs.delete(key);
      this.#attachedBuffBindings.delete(key);
    }
  }

  #captureAttachedBuffs(): readonly (readonly [string, BuffApplicationHandle | null])[] {
    return [...this.#execution.attachedBuffs.keys()].map(key => {
      const buff = this.#attachedBuffBindings.get(key);
      if (buff === undefined) throw new Error(`attached Buff binding ${key} is missing`);
      return [key, buff] as const;
    });
  }

  #skillEventPayload(): AbilitySkillPayload {
    return {
      sourceId: this.#hostIdentity.eventSourceId,
      targetId: this.#hostIdentity.eventSourceId,
      element: this.#program.element,
      skillTags: this.#program.skillTags,
      skillType: this.#program.skillType,
      skillId: this.#program.executionSkillId ?? this.#program.skillId,
      skillCastId: this.#execution.skillCastId,
      skillCastInfo: this.skillCastInfo,
    };
  }
}

function roundToEven(value: number): number {
  const lower = Math.floor(value);
  const fraction = value - lower;
  if (fraction < 0.5) return lower;
  if (fraction > 0.5) return lower + 1;
  return lower % 2 === 0 ? lower : lower + 1;
}
