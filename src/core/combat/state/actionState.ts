/**
 * 动作执行层的可变数据。
 *
 * 本文件只定义黑板、动作作用域、动作进度和动作产生的句柄账本。动作程序、执行器和回调
 * 不属于切面数据，恢复时由运行时重新绑定。放在同一文件内可以直接看清一个动作宿主保存
 * 的完整数据，而不必在十个只有少量字段的文件之间跳转。
 */
import {
  type ActionValueCalculation,
  type AppliedDamageModifier,
  type ArtsIntensityFactor,
  type AttackReceiptSnapshot,
  type BuffReference,
  type AbilityEventSubscriptionReference,
} from './foundationState';
import { type RuntimeTargetRef } from '../../game-data/logicalAbilityEntity';
import type { GameplayTag } from '../../../../packages/game-data-contract/src/gameplayTags';
import { type SkillCastInheritanceRegistration } from './environmentState';

export const STEP_RESULT_MODE = {
  normal: 'normal',
  invertNextResult: 'invertNextResult',
} as const;

/** 同一原生动作环境内，各序列入口共享的返回值策略。 */
export interface SequenceExecutionState {
  resultMode: (typeof STEP_RESULT_MODE)[keyof typeof STEP_RESULT_MODE];
}

/** 一个技能或 Buff 动作宿主共享的调用编号和返回值策略。 */
export interface ActionSequenceHostState {
  nextGraphInvocationId: number;
  /** 原生动作环境共享的返回值策略，不随单次入口调用或 Reset 清空。 */
  readonly executionPolicy: SequenceExecutionState;
}

export function createActionSequenceHostState(): ActionSequenceHostState {
  return {
    nextGraphInvocationId: 1,
    executionPolicy: { resultMode: 'normal' },
  };
}

/** 重复动作的计时和触发次数。 */
export interface RepeatedActionState {
  inputTarget: RuntimeTargetRef | null;
  checkFrame: number;
  skipInitialTick: boolean;
  timerSeconds: number;
  scanCount: number;
  /** 周期动作持有的子序列；切面只保存数据，恢复后重新绑定执行器。 */
  body: ActionSequenceState | null;
}

export interface ChannelingActionState {
  timerSeconds: number;
  scanCount: number;
  checkFrame: number;
  inputTarget: RuntimeTargetRef | null;
  readonly targets: Map<string, { count: number; lastTriggerTime: number }>;
  body: ActionSequenceState | null;
}

export function createChannelingActionState(): ChannelingActionState {
  return {
    timerSeconds: 0,
    scanCount: 0,
    checkFrame: -1,
    inputTarget: null,
    targets: new Map(),
    body: null,
  };
}

export function createRepeatedActionState(): RepeatedActionState {
  return {
    inputTarget: null,
    checkFrame: -1,
    skipInitialTick: false,
    timerSeconds: 0,
    scanCount: 0,
    body: null,
  };
}

/** 时间轴跳转动作的执行进度。 */
export interface TimelineJumpState {
  jumped: boolean;
  skipInitialTick: boolean;
}

export function createTimelineJumpState(): TimelineJumpState {
  return { jumped: false, skipInitialTick: false };
}

export const COMBAT_STEP_STATE = {
  pending: 'pending',
  started: 'started',
  ticking: 'ticking',
  ended: 'ended',
} as const;

/** 步骤尚未开始、已经进入、正在持续执行或已经结束。 */
export type CombatStepState = (typeof COMBAT_STEP_STATE)[keyof typeof COMBAT_STEP_STATE];

/** 执行结果决定是否继续 Tick，进入时的许可决定是否调用 End。 */
export interface ActionStepState {
  state: CombatStepState;
  executeResult: boolean;
  executionPermitted: boolean;
}

export function createActionStepState(): ActionStepState {
  return { state: COMBAT_STEP_STATE.pending, executeResult: false, executionPermitted: false };
}

export interface ActionGraphNodeState extends ActionStepState {
  readonly id: string;
  readonly data: ActionGraphNodeData;
}

export type ActionSequenceState = ActionGraphExecutionState;

/** 一个图入口的执行数据；程序在切面外共享，节点数据只在到达或 Reset 时建立。 */
export interface ActionGraphExecutionState {
  readonly revision: string;
  readonly entry: string | null;
  /** 当前宿主内的调用实例身份；分配器随宿主切面保存，恢复复用此身份。 */
  readonly invocation: string;
  /** 静态调用位置，与逐目标等动态调用实例分开；缺省 once/父层黑板身份取此值。 */
  readonly callSite: string;
  closed: boolean;
  /** 按消费节点和数据节点隔离的即时行为调用；只保存实际建立的调用状态。 */
  evaluations?: Map<string, ActionGraphExecutionState>;
  /** 沿 next 访问过的节点，顺序与运行时绑定一致。 */
  readonly nodes: ActionGraphNodeState[];
}

/** 图控制状态中的子项是实际调用帧，不包含子程序定义或执行器。 */
export interface AuraInfluenceState {
  readonly target: RuntimeTargetRef;
  readonly buffs: BuffReference[];
  active: boolean;
  enter: ActionGraphExecutionState | null;
  exit: ActionGraphExecutionState | null;
}

/** 标签监听保存查询结果和子调用进度；订阅函数由恢复阶段重新绑定。 */
export interface TagQueryListenerState<State> {
  active: boolean;
  matched: boolean;
  body: State | null;
}

export type ActionGraphNodeData =
  | {
      readonly kind: 'graphAnimation';
      active: boolean;
      remainingSeconds: number;
      target: RuntimeTargetRef | null;
      body: ActionGraphExecutionState | null;
    }
  | {
      readonly kind: 'graphComboQte';
      registration: number | null;
      target: RuntimeTargetRef | null;
      body: ActionGraphExecutionState | null;
    }
  | { readonly kind: 'graphOnce'; executed: boolean; body: ActionGraphExecutionState | null }
  | { readonly kind: 'channeling'; readonly channeling: ChannelingActionState }
  | {
      readonly kind: 'graphAura';
      active: boolean;
      readonly influences: AuraInfluenceState[];
      readonly influenceCounts: { target: RuntimeTargetRef; count: number }[];
    }
  | { readonly kind: 'graphMacro'; body: ActionGraphExecutionState | null }
  | {
      readonly kind: 'graphListener';
      readonly listener: CombatEventListenerState<ActionGraphExecutionState>;
    }
  | { readonly kind: 'graphTargets'; body: ActionGraphExecutionState | null }
  | {
      readonly kind: 'graphTagListener';
      readonly target: RuntimeTargetRef | null;
      readonly listener: TagQueryListenerState<ActionGraphExecutionState>;
    }
  | {
      readonly kind: 'graphJump';
      readonly jump: TimelineJumpState;
    }
  | GraphLeafStepData
  | { readonly kind: 'repeat'; readonly repetition: RepeatedActionState }
  | {
      readonly kind: 'graphBranch';
      /** 当前分支的端口序号，尚未选择或未命中时为空。 */
      activeBranch: number | null;
      readonly branches: Map<number, ActionGraphExecutionState>;
    }
  | { readonly kind: 'graphGuard'; body: ActionGraphExecutionState | null };

/** 挂接控制绑定执行时的目标；结束时不重新查询目标。 */
export interface BoneAttachState {
  targetId: string | null;
}

export interface SingleActionRegistration {
  registrationId: number | null;
}

/** 当前动作按顺序持有的登记；结束时逐项解除，同一动作的多项登记共享寿命。 */
export interface ActionRegistrationState {
  registrationIds: number[];
}

/** 本次加标签动作实际命中的实体；结束时不重新查询，恢复时不重复加标签。 */
export interface ActionEntityTagsState {
  references: { target: RuntimeTargetRef; tag: GameplayTag }[];
}

/** 动作负责结束或转交的 Buff；对象句柄由当前分支按引用重新解析。 */
export interface ActionBuffReferencesState {
  active: boolean;
  readonly references: BuffReference[];
}

/** 首次 Reset 时读取的攻击和倍率，随伤害动作实例恢复。 */
export interface DamageCalculationSnapshot {
  readonly attackModifiers?: readonly AppliedDamageModifier[];
  readonly attackDetail?: AttackReceiptSnapshot;
  readonly attack: number;
  readonly attackScale: number;
  readonly attackScaleSourceKey?: string;
  readonly attackScaleCalculation?: ActionValueCalculation;
  readonly skillSettingFactor?: ArtsIntensityFactor;
  readonly baseValue: number;
}

/** 只有跨调用持有数据的动作需要登记。每个节点实例独立保存，不以共享程序为键。 */
export interface OperationStateByKind {
  dealDamage: { snapshot?: DamageCalculationSnapshot };
  addEntityTags: ActionEntityTagsState;
  boneAttach: BoneAttachState;
  changePlayerActionMode: SingleActionRegistration;
  overrideBasicAttackMapping: ActionRegistrationState;
  overrideMultiDashLimit: { active: boolean };
  changeSkillSlot: SingleActionRegistration;
  disableNormalSkill: { applications: number };
  limitMovementGait: { applications: number };
  skillAffix: SingleActionRegistration;
  startTyphoeaArchery: SingleActionRegistration;
  applyBuff: ActionBuffReferencesState;
  inheritBuffById: ActionBuffReferencesState;
  holdBuffsById: ActionBuffReferencesState;
  spawnAbilityEntity: { entities: RuntimeTargetRef[] };
  restrictUltimateEnergyRecovery: { handles: number[] };
  createTimedMarker: { markers: { ownerId: string; sourceTargetId: string }[] };
  setHealthFloor: {
    floor?: { entityId: string; handle: number };
    body: ActionGraphExecutionState | null;
  };
  overrideRawAttributes: { overrides: { entityId: string; attribute: string; token: number }[] };
  inheritSkillCastInfoForBasicAttack: { registration?: SkillCastInheritanceRegistration };
  startTimeDilation: { instanceIds: number[] };
  startUltimateTimeDilation: { instanceIds: number[] };
  setIgnoreGlobalTimeScale: { entityIds: readonly string[] };
  createGlobalBuff: { active?: readonly number[] };
}

export type OperationStepData =
  | { readonly kind: 'stateless' }
  | {
      [K in keyof OperationStateByKind]: { readonly kind: K } & OperationStateByKind[K];
    }[keyof OperationStateByKind];

export type GraphLeafStepData =
  | OperationStepData
  | { readonly kind: 'allowedNextSkills'; readonly activation: ActionRegistrationState }
  | {
      readonly kind: 'continuousTargetQuery';
      timer: number;
      lastFindTime: number;
      inputTarget: RuntimeTargetRef | null;
    };

export const STATELESS_ACTION_DATA = Object.freeze({ kind: 'stateless' } as const);

/**
 * 时间轴调度进度。活动项与进入中的项只保存程序数组下标，不保存动作对象。
 */
export interface TimelineActionState {
  readonly active: number[];
  nextPendingIndex: number;
  ended: boolean;
}

export function createTimelineActionState(): TimelineActionState {
  return {
    active: [],
    nextPendingIndex: 0,
    ended: false,
  };
}

/** 调度器和按开始帧排序的序列数据；未迁移步骤仍会拒绝恢复绑定。 */
export interface TimelineRuntimeState<Execution = ActionSequenceState> {
  readonly scheduling: ReturnType<typeof createTimelineActionState>;
  readonly sequences: readonly Execution[];
}

/** 监听动作已安装的响应序列和稳定订阅引用。 */
export interface CombatEventListenerState<Execution = ActionSequenceState> {
  readonly responses: {
    readonly sequence: Execution;
    readonly subscriptions: readonly AbilityEventSubscriptionReference[];
  }[];
}
