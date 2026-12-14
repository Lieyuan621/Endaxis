/** 图编译到战斗运行时的协议。等级与程序引用在编译时绑定，动态输入在执行时求值。 */
import type { ActionSwitchOptionDefinition } from '../../../packages/game-data-contract/src/actions';
import type { OperatorPassiveSkillDefinition } from '../../../packages/game-data-contract/src/operators';
import type { AbilityEntityPassiveSkillDefinition } from '../../../packages/game-data-contract/src/skills';
import type {
  AbilityEntityDefinition,
  CombatEventTrigger,
  CombatResource,
  CombatStepKind,
  ComboSkillConditionDefinition,
  DamageElement,
  ElementalReaction,
  NativeSkillType,
  PlayerSkillInput,
  SkillBuffAbilityEventResponse,
  SkillBuffDefinition,
  SkillBuffIgniteEventResponse,
  SkillBuffLifecycleSequences,
  SkillBuffSlotReplacement,
  SkillDefinition,
  SkillGlobalBuffDefinition,
  SkillType,
  StatusModifierDefinition,
  UpgradeEvent,
} from '../game-data/operatorDefinition';
import type { CompiledActionGraph } from './compileActionGraph';
import type {
  CompiledCondition,
  CompiledGraphStepForKind,
  CompiledInputs,
  CompiledStepParameters,
  CompiledValueInput,
} from './compiledGraphData';

export type ResolvedSkillBuffLifecycleSequences = {
  readonly [K in keyof SkillBuffLifecycleSequences]?: readonly ResolvedActionSequence[];
};

export type ResolvedSkillBuffAbilityEventResponse = Omit<
  SkillBuffAbilityEventResponse,
  'sequence'
> & {
  readonly sequence: ResolvedActionSequence;
};

export type ResolvedSkillBuffIgniteEventResponse = Omit<
  SkillBuffIgniteEventResponse,
  'sequences'
> & {
  readonly sequences: readonly ResolvedActionSequence[];
};

/** 技能等级已经展开、可用于创建 Buff 实例的内联定义。 */
export type ResolvedSkillBuffDefinition = Omit<
  SkillBuffDefinition,
  | 'scheduledSequences'
  | 'lifecycleSequences'
  | 'abilityEventResponses'
  | 'igniteEventResponses'
  | 'damageModifiers'
  | 'healModifiers'
  | 'poiseModifiers'
  | 'actionGraph'
> & {
  readonly damageModifiers?: readonly (Omit<
    NonNullable<SkillBuffDefinition['damageModifiers']>[number],
    'condition'
  > & { readonly condition?: ResolvedActionSequence })[];
  readonly healModifiers?: readonly (Omit<
    NonNullable<SkillBuffDefinition['healModifiers']>[number],
    'condition'
  > & { readonly condition?: ResolvedActionSequence })[];
  readonly poiseModifiers?: readonly (Omit<
    NonNullable<SkillBuffDefinition['poiseModifiers']>[number],
    'condition'
  > & { readonly condition?: ResolvedActionSequence })[];
  readonly scheduledSequences?: readonly CompiledTimelineAction[];
  readonly lifecycleSequences?: ResolvedSkillBuffLifecycleSequences;
  readonly abilityEventResponses?: readonly ResolvedSkillBuffAbilityEventResponse[];
  readonly igniteEventResponses?: readonly ResolvedSkillBuffIgniteEventResponse[];
};

/** 各宿主共用、等级已经展开的动作数据，不附带施法或对象身份。 */
export interface CompiledSkillActionProgram {
  readonly skillTags?: SkillDefinition['skillTags'];
  readonly element?: DamageElement;
  readonly initialBlackboard: Readonly<Record<string, number>>;
  readonly timelineActions: readonly CompiledTimelineAction[];
}

/** 按引用等级编译的实体技能，包括施放设置与动作程序。 */
export interface CompiledAbilityEntityChildSkillProgram extends CompiledSkillActionProgram {
  readonly skillId: string;
  readonly skillLevel?: number;
  readonly nativeSkillType: NativeSkillType;
  readonly normalSkillSubType?: SkillDefinition['normalSkillSubType'];
  readonly naturalDurationFrames: number;
  readonly castResource: {
    readonly costFrame: number;
    readonly cooldownSeconds: number;
    readonly maxChargeTime: number;
    readonly cost: CompiledSkillCost & { readonly availabilityThreshold: number };
  };
}

/** 已按引用技能等级展开、可供逻辑能力实体运行时创建实例的蓝图。 */
export interface ResolvedAbilityEntityDefinition {
  readonly faction?: AbilityEntityDefinition['faction'];
  readonly soul?: AbilityEntityDefinition['soul'];
  readonly bornTags?: AbilityEntityDefinition['bornTags'];
  readonly blackboard?: AbilityEntityDefinition['blackboard'];
  readonly lifetime: AbilityEntityDefinition['lifetime'];
  readonly deathReleaseDelaySeconds?: number;
  readonly maxStackingCount?: AbilityEntityDefinition['maxStackingCount'];
  readonly childSkill?: CompiledAbilityEntityChildSkillProgram;
  /** 同一实体模板由不同 Spawn 动作选择的具名子技能。 */
  readonly childSkills?: Readonly<Record<string, CompiledAbilityEntityChildSkillProgram>>;
  readonly passiveSkills?: readonly CompiledOperatorPassiveProgram[];
}

/** 编译后，等级表已绑定为当前等级的值，图输入仍在执行时求值。 */
type BoundLevelFields<T, Fields extends keyof T> = {
  [K in keyof T]: K extends Fields ? Exclude<T[K], readonly number[]> : T[K];
};

type RecoveryFormulaFields = 'multiplier' | 'addition' | 'amount';

/** 只列出需要绑定等级、回调或运行时定义的参数，其余参数沿用图输入类型。 */
interface ResolvedParameters {
  dealDamage: BoundLevelFields<
    CompiledStepParameters['dealDamage'],
    | 'attackScale'
    | 'calculationMultiplier'
    | 'calculationAddition'
    | 'calculationValue'
    | 'calculationValueScale'
    | 'stagger'
    | 'staggerMultiplier'
  >;
  dealStagger: BoundLevelFields<CompiledStepParameters['dealStagger'], 'value' | 'valueMultiplier'>;
  heal: BoundLevelFields<CompiledStepParameters['heal'], RecoveryFormulaFields>;
  recoverPoise: BoundLevelFields<CompiledStepParameters['recoverPoise'], RecoveryFormulaFields>;
  changeResource: BoundLevelFields<
    CompiledStepParameters['changeResource'],
    'amount' | 'coefficient'
  >;
  gainSquadUltimateEnergyFromSkillCost: BoundLevelFields<
    CompiledStepParameters['gainSquadUltimateEnergyFromSkillCost'],
    'coefficient'
  >;
  spawnAbilityEntity: Omit<CompiledStepParameters['spawnAbilityEntity'], 'definition'> & {
    readonly definition?: ResolvedAbilityEntityDefinition;
  };
  aura: Omit<CompiledStepParameters['aura'], 'buffs'> & {
    readonly buffs: ResolvedParameters['applyBuff']['buffs'];
  };
  applyBuff: Omit<CompiledStepParameters['applyBuff'], 'buffs'> & {
    readonly buffs: readonly (Omit<
      CompiledStepParameters['applyBuff']['buffs'][number],
      'blackboardAssignments'
    > & {
      readonly blackboardAssignments?: Readonly<Record<string, CompiledValueInput>>;
    })[];
  };
  launchProjectile: Omit<CompiledStepParameters['launchProjectile'], 'schedule'> & {
    schedule: NonNullable<CompiledStepParameters['launchProjectile']['schedule']>;
  };
  changeSkillSlot: CompiledStepParameters['changeSkillSlot'] &
    Pick<SkillBuffSlotReplacement, 'cacheTimeSeconds'>;
  listenForCombatEvents: {
    responses: readonly {
      readonly key: string;
      readonly event: CombatEventTrigger;
      readonly phase?: 'dataAction' | 'skill';
      readonly priority?: number;
      readonly condition?: CompiledCondition;
      readonly sequence: ResolvedActionSequence;
    }[];
  };
  listenForTagQuery: Omit<CompiledStepParameters['listenForTagQuery'], 'sequence'> & {
    sequence: ResolvedActionSequence;
  };
}

export type ResolvedCombatStepParameters = Omit<CompiledStepParameters, keyof ResolvedParameters> &
  ResolvedParameters;

interface ResolvedStepPorts {
  physicsCast: {
    readonly whenHit: ResolvedActionSequence;
    readonly whenMiss: ResolvedActionSequence;
  };
  playAnimation: { readonly onEnd: ResolvedActionSequence };
  showComboRingQte: { readonly triggeredAction: ResolvedActionSequence };
  aura: { readonly onEnter: ResolvedActionSequence; readonly onExit: ResolvedActionSequence };
  jumpTimeline: { readonly condition: CompiledCondition };
  anyCondition: { readonly conditions: readonly CompiledCondition[] };
  ifElse: {
    readonly condition: CompiledCondition;
    readonly whenTrue: ResolvedActionSequence;
    readonly whenFalse: ResolvedActionSequence;
  };
  conditional: {
    readonly whenTrue: ResolvedActionSequence;
    readonly whenFalse?: ResolvedActionSequence;
  };
  setHealthFloor: { readonly afterSet?: ResolvedActionSequence };
  once: { readonly body: ResolvedActionSequence };
  repeatEachTick: { readonly body: ResolvedActionSequence };
  forEachContextTarget: { readonly body: ResolvedActionSequence };
  switch: {
    readonly options: readonly (Omit<CompiledInputs<ActionSwitchOptionDefinition>, 'sequence'> & {
      readonly sequence: ResolvedActionSequence;
    })[];
  };
  launchProjectile: {
    readonly callbacks: readonly {
      readonly event: CompiledGraphStepForKind<'launchProjectile'>['callbacks'][number]['event'];
      readonly skill: CompiledAbilityEntityChildSkillProgram;
    }[];
  };
}

type ResolvedCombatStepNode<K extends CombatStepKind> = {
  readonly key?: string;
  /** 放置时分配的命中身份，供回执定位命中点。 */
  readonly hitId?: string;
  readonly kind: K;
  readonly parameters: Readonly<ResolvedCombatStepParameters[K]>;
} & (K extends keyof ResolvedStepPorts ? ResolvedStepPorts[K] : {});

/** 按成员逐一构造，联合kind仍保留parameters与子序列字段的判别关联。 */
export type ResolvedCombatStepForKind<K extends CombatStepKind> = {
  [Kind in K]: ResolvedCombatStepNode<Kind>;
}[K];

/** 运行时可直接执行、按 kind 区分类型的单个步骤。 */
export type ResolvedCombatStep = ResolvedCombatStepForKind<CombatStepKind>;

/** 每种节点必须明确执行归属；新增 kind 不得自动落入操作链。 */
export const COMBAT_STEP_EXECUTION_ROUTES = {
  physicsCast: 'targets',
  copyContextTargets: 'targets',
  findTargets: 'targets',
  mergeContextTargets: 'targets',
  findCharacterTeamTargets: 'targets',
  blowOffEnemy: 'targets',
  exitControlledState: 'knockDown',
  pushBack: 'targets',
  pull: 'targets',
  saveTargetDistance: 'targets',
  createSpatialPointTargets: 'targets',
  findOwnerSpawnedAbilityEntities: 'abilityEntities',
  pickContextTarget: 'targets',
  saveTransferredSource: 'targets',
  forEachContextTarget: 'sequence',
  setAbilityEntityRemainingDuration: 'abilityEntities',
  setAbilityEntityTarget: 'abilityEntities',
  finishOwner: 'abilityEntities',
  interruptCurrentSkill: 'skillCasts',
  startCurrentAbilityEntityChildSkillById: 'abilityEntities',
  spawnAbilityEntity: 'abilityEntities',
  triggerCharacterInflictionEvent: 'buffs',
  applyCharacterInfliction: 'buffs',
  applyElementalInfliction: 'infliction',
  triggerSpellBurst: 'infliction',
  triggerBuffConsumeEvent: 'buffs',
  triggerCustomAbilityEvent: 'customEvents',
  castSkillDuringAction: 'skillCasts',
  applyPhysicalInfliction: 'buffs',
  forceSpellStatus: 'buffs',
  dealDamage: 'damage',
  dealStagger: 'damage',
  heal: 'recovery',
  recoverPoise: 'recovery',
  aura: 'sequence',
  applyBuff: 'buffs',
  createGlobalBuff: 'globalBuffs',
  finishParentGlobalBuff: 'globalBuffs',
  finishGlobalBuffsById: 'globalBuffs',
  readSkillSettingData: 'blackboard',
  readBuffBlackboard: 'buffs',
  readEventBuffBlackboard: 'buffs',
  readBuffRemainingDuration: 'buffs',
  setBuffRemainingDuration: 'buffs',
  setCurrentBuffRemainingDuration: 'buffs',
  saveDamageSkillCastId: 'events',
  refreshCurrentBuffAttributeModifiers: 'buffs',
  skillAffix: 'buffs',
  readBuffStackCount: 'buffs',
  dispelBuffs: 'buffs',
  finishBuffsByTag: 'buffs',
  finishBuffsById: 'buffs',
  finishCurrentBuff: 'buffs',
  setCurrentBuffTimePaused: 'buffs',
  igniteBuffs: 'buffs',
  adjustSkillCooldown: 'cooldowns',
  holdBuffsById: 'buffs',
  inheritBuffById: 'buffs',
  disableNormalSkill: 'buffs',
  boneAttach: 'buffs',
  limitMovementGait: 'skillSlots',
  addEntityTags: 'entityTags',
  queueComboLock: 'comboWindows',
  restrictUltimateEnergyRecovery: 'resources',
  createTimedMarker: 'timedMarkers',
  setGlobalCooldown: 'timedMarkers',
  startTimeDilation: 'timeDilation',
  startUltimateTimeDilation: 'timeDilation',
  changeOriginSkillToEventContextSkill: 'events',
  terminateAddingBuff: 'events',
  storeCollectedBuffValue: 'events',
  modifyCollectedBuffValue: 'events',
  hideUi: 'hideUi',
  setIgnoreGlobalTimeScale: 'timeDilation',
  storeSquadSlot: 'blackboard',
  storeProfession: 'blackboard',
  storeCharacterTypeCode: 'blackboard',
  storeCharacterTypeId: 'blackboard',
  findNextAliveCharacterBySquadSlot: 'targets',
  findCharacterBySquadSlot: 'targets',
  storeCharacterTypeBySquadSlot: 'blackboard',
  storeCurrentTimelineFrame: 'blackboard',
  storeEventSpGainAmount: 'blackboard',
  storeEventHealValues: 'blackboard',
  storeEventDamageValue: 'blackboard',
  storeShieldValue: 'buffs',
  modifyActionValue: 'blackboard',
  storeRandomInteger: 'blackboard',
  calculateActionValue: 'blackboard',
  storeSourceAttributeValue: 'blackboard',
  storeEntityPropertyValue: 'blackboard',
  setHealthFloor: 'blackboard',
  overrideRawAttributes: 'blackboard',
  changeResource: 'resources',
  recoverDashEnergy: 'resources',
  recordPerfectDodge: 'resources',
  gainSquadUltimateEnergyFromSkillCost: 'resources',
  gainFinisherSp: 'resources',
  jumpTimeline: 'sequence',
  reachSkillOperableBoundary: 'sequence',
  markCurrentSkillCanDash: 'sequence',
  markCurrentSkillCanInterrupt: 'sequence',
  conditional: 'sequence',
  checkCondition: 'sequence',
  invertNextResult: 'sequence',
  ifElse: 'sequence',
  anyCondition: 'sequence',
  switch: 'sequence',
  once: 'sequence',
  repeatEachTick: 'sequence',
  launchProjectile: 'sequence',
  openComboWindow: 'comboWindows',
  playAnimation: 'sequence',
  showComboRingQte: 'sequence',
  changeSkillSlot: 'skillSlots',
  overrideBasicAttackMapping: 'skillSlots',
  overrideMultiDashLimit: 'skillSlots',
  changePlayerActionMode: 'skillSlots',
  changeNativeSkillType: 'skillSlots',
  setCountShieldUi: 'countShieldUi',
  setCharacterPassiveUiValue: 'passiveUi',
  inheritSkillCastInfoForBasicAttack: 'skillCastInheritance',
  startTyphoeaArchery: 'archery',
  listenForCombatEvents: 'sequence',
  listenForTagQuery: 'sequence',
} as const satisfies Record<CombatStepKind, string>;

type CombatOperationKind = {
  [K in CombatStepKind]: (typeof COMBAT_STEP_EXECUTION_ROUTES)[K] extends 'sequence' ? never : K;
}[CombatStepKind];

export type CombatOperationDomain = (typeof COMBAT_STEP_EXECUTION_ROUTES)[CombatOperationKind];

/** 监听器与控制流程由序列运行时持有生命周期。 */
export type ResolvedCombatOperationStep = {
  [K in CombatOperationKind]: K extends 'physicsCast'
    ? Omit<ResolvedCombatStepForKind<K>, 'whenHit' | 'whenMiss'>
    : ResolvedCombatStepForKind<K>;
}[CombatOperationKind];

/** 每个处理器只能接收自己负责的动作。 */
export type OperationFor<D extends CombatOperationDomain> = Extract<
  ResolvedCombatOperationStep,
  {
    kind: {
      [K in CombatOperationKind]: (typeof COMBAT_STEP_EXECUTION_ROUTES)[K] extends D ? K : never;
    }[CombatOperationKind];
  }
>;

export function isCombatOperationStep(
  step: ResolvedCombatStep | ResolvedCombatOperationStep,
): step is ResolvedCombatOperationStep {
  return COMBAT_STEP_EXECUTION_ROUTES[step.kind] !== 'sequence';
}

/** 图入口与只读程序共享；宿主保存引用，不能在此展开或复制节点。 */
export interface CompiledGraphEntry {
  readonly graph: CompiledActionGraph;
  readonly entry: string | null;
  readonly callSite: string;
}

export type ResolvedActionSequence = CompiledGraphEntry;

/** 构筑编译出的常驻被动程序；由战斗装配层启用，不进入时间轴技能集合。 */
export interface CompiledOperatorPassiveProgram {
  readonly key: string;
  readonly initialBlackboard: Readonly<Record<string, number>>;
  readonly enableSequence: ResolvedActionSequence;
  readonly abilityEventResponses?: readonly (Omit<
    NonNullable<
      (
        OperatorPassiveSkillDefinition | AbilityEntityPassiveSkillDefinition
      )['abilityEventResponses']
    >[number],
    'sequence'
  > & { readonly sequence: ResolvedActionSequence })[];
}

/** 构筑启用的养成初始化程序；由战斗装配层执行一次，不伪装成被动技能。 */
export interface CompiledOperatorInitializationProgram {
  readonly sourceKind?: 'scenarioMechanic';
  readonly key: string;
  /** 本干员 equipmentContributions 内的实例索引（同定义装备也隔离）；直接养成初始化无此所有者。 */
  readonly equipmentContributionIndex?: number;
  /** 配装能力启用前程序；与 sequence 共用同一能力黑板，中间开放事件响应。 */
  readonly enableSequence?: ResolvedActionSequence;
  readonly initialBlackboard?: Readonly<Record<string, number>>;
  readonly sequence: ResolvedActionSequence;
}

/** 技能释放时刻相对帧上的一个已编译调度项。 */
export interface CompiledTimelineAction {
  readonly startFrame: number;
  readonly endFrame?: number;
  readonly sequence: ResolvedActionSequence;
}

/** 等级已经展开的一项技能资源费用。 */
export interface CompiledSkillCost {
  readonly resource: CombatResource;
  readonly value: number;
}

/** 构筑启用后注册到整场战斗语义事件中心的养成事件程序。 */
export interface CompiledOperatorUpgradeEventProgram {
  readonly key: string;
  readonly event: UpgradeEvent;
  readonly initialBlackboard: Readonly<Record<string, number>>;
  readonly sequence: ResolvedActionSequence;
}

/** 只在当前技能程序及其派生操作链中参与伤害快照的构筑期属性修正。 */
export interface CompiledSkillStatModifiers {
  readonly criticalRate?: number;
  readonly damageToStaggeredEnemyIncrease?: number;
}

/** 已解析等级的执行程序；非时间轴宿主不需要伪造分组、养成等级或块宽。 */
export interface CompiledSkillExecutionProgram extends CompiledSkillActionProgram {
  readonly operatorId: string;
  readonly skillId: string;
  readonly skillLevel?: number;
  /** 路由包装器的行为养成补丁按真实执行体身份匹配；费用和冷却仍使用槽位身份。 */

  readonly executionSkillId?: string;
  /** 只有玩家操作、伤害分类或对应事件确实需要时才存在；原生实体技能不得伪造。 */
  readonly skillType?: SkillType;
  /** 原生技能实例的初始可变分类；不同于伤害/养成使用的 Endaxis skillType。 */
  readonly nativeSkillType?: NativeSkillType;
  readonly normalSkillSubType?: SkillDefinition['normalSkillSubType'];
  /** 默认施放的目标；省略时由调用方提供，不能回退到敌人。 */
  readonly defaultTarget?: 'enemy' | 'owner';
  readonly smartTarget?: 'enemy' | 'input' | 'trigger';
  /** 时间轴投影使用的技能块宽度，不参与技能生命周期和中断判断。 */
  readonly timelineBlockFrames?: number;
  readonly timelineBlockFollowUpSkillId?: string;
  /** 原生技能实例的自然结束周期；与块宽、可中断边界彼此独立。 */
  readonly naturalDurationFrames?: number;
  readonly exclusiveFrame?: number;
  /** 原生普攻连段身份提交点；到达后下一次 Dash 可保存该目标。 */
  readonly offsetRecordFrame?: number;
  readonly dontInterruptCombo?: boolean;
  readonly switchToCenterBeforeCast?: boolean;
  readonly cooldownFrames?: number;
  readonly costFrame?: number;
  readonly costs: readonly CompiledSkillCost[];
  readonly switchToBuffCast?: {
    readonly currentSkillTypes?: readonly SkillType[];
    readonly requiresCurrentSkillNotInterruptible?: boolean;
    readonly condition?: CompiledCondition;
    readonly asSkillCast: boolean;
    readonly sequence: ResolvedActionSequence;
  };
  readonly statModifiers?: CompiledSkillStatModifiers;
  /** 当前技能等级下实际引用到的能力实体闭包；支持子技能递归生成同一蓝图。 */
  readonly abilityEntityDefinitions?: Readonly<Record<string, ResolvedAbilityEntityDefinition>>;
}

/** 时间轴编译产物保留完整编辑身份；运行实例仅消费其执行程序部分。 */
export interface CompiledSkillProgram extends CompiledSkillExecutionProgram {
  readonly skillGroupKey: string;
  readonly skillLevel: number;
  readonly skillType: SkillType;
  readonly timelineBlockFrames: number;
}

/** 与放置实例无关的单等级冷却配置；不携带动作、命中或施放身份。 */
export type CompiledSkillCooldownProgram = Pick<
  CompiledSkillProgram,
  | 'operatorId'
  | 'skillGroupKey'
  | 'skillId'
  | 'executionSkillId'
  | 'nativeSkillType'
  | 'normalSkillSubType'
  | 'skillType'
  | 'cooldownFrames'
  | 'costFrame'
>;

/** 原生技能槽及成员关系，不是技能库展示组。换槽只影响后续输入选择。 */
export interface CompiledSkillSlotGroup {
  readonly skillSlotKey: string;
  readonly input?: PlayerSkillInput;
  /** 处决和下落同属普攻操作，但不是无条件默认映射。 */
  readonly defaultForInput?: boolean;
  /** 未发生槽位覆盖时保持各自时间轴存档身份的可放置入口；省略表示只有 baseSkillKey。 */
  readonly stableInputSkillKeys?: readonly string[];
  readonly baseSkillKey: string;
  readonly replacementSkillKeys: readonly string[];
}

/** 原生附着事件的常驻条件环境；不与旧语义事件连携规则混用。 */
export interface CompiledComboSkillConditionProgram {
  readonly key: string;
  /** 从原生 skillSlots 成员关系取得，与展示分组无关。 */
  readonly skillSlotKey: string;
  /** 角色模板注册条件时绑定的具体技能；不随槽位替换状态漂移。 */
  readonly skillKey: string;
  readonly event: ComboSkillConditionDefinition['event'];
  readonly immediately: boolean;
  /** null 为禁用，{} 为启用空板；字符串/空值不降格成数值。 */
  readonly initialValues: Readonly<Record<string, number | string | null>> | null;
  readonly sequence: ResolvedActionSequence;
}

export type { ElementalReaction, StatusModifierDefinition };

export type CompiledGlobalBuffDefinition = CompiledInputs<SkillGlobalBuffDefinition>;
