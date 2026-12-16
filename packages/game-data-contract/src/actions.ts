import type { GameplayTagQueryDefinition } from './gameplayTags.ts';
import type { ProjectileLaunchSchedule, ProjectileCallbackEvent } from './projectileSchedule.ts';
import type { CombatFaction } from './primitives.ts';
import type { ActionEntitySelection, ActionTargetQuery, BuffLookupQuery } from './conditions.ts';
import type { NativeSkillType } from './skills.ts';
/**
 * 定义战斗模拟器能够执行的全部动作步骤、动作序列和战斗事件响应。
 *
 * 技能、Buff、装备与养成效果都用同一套步骤描述伤害、治疗、资源变化、状态、目标查询、
 * 时间控制和流程控制。模拟器按步骤顺序执行，并用动作黑板和上下文目标组传递中间结果。
 */
import type { AbilityEvent } from './abilityEvents.ts';
import type { ActionGraphReference } from './actionGraph.ts';
import type { GameplayTag, GameplayTagQueryType } from './gameplayTags.ts';

import type { SkillGlobalBuffDefinition } from './buffs.ts';
import type {
  ActionValueCalculationOperation,
  ActionValueOperand,
  ActionValueOperation,
  CombatCondition,
  TimeScaleCurveDefinition,
} from './conditions.ts';
import type {
  AttributeModifierSlot,
  AttributeModifierTiming,
  DamageModifierSide,
  DamageScaleSide,
  DamageScaleZone,
} from './modifiers.ts';
import type {
  ActionStringOperand,
  BuffApplicationSource,
  BuffSingleTarget,
  CombatResource,
  CombatTarget,
  DamageCalculation,
  DamageElement,
  DamageTag,
  DamageType,
  MultiplyAttributeCalculationAttribute,
  InflictionElement,
  LevelValues,
  OperatorAttribute,
  PhysicalInflictionType,
  SkillType,
  SpGainKind,
  SpGainSource,
  TimeDilationEntityTarget,
  TimeDilationIgnoreTarget,
} from './primitives.ts';
import type {
  AbilityEntityChildSkillDefinition,
  AbilityEntityDefinition,
  AbilityEntityTargetQuery,
  SkillTriggerScope,
} from './skills.ts';

/** 一条 CreateBuffAction 输入；不持有独立目标或生命周期。 */
export interface BuffApplicationEntry {
  /** 动态身份在执行时从字符串黑板读取；不携带可被误用的字面回退 ID。 */
  buffId: ActionStringOperand;
  /**
   * 在施加时覆盖 Buff 定义黑板的同名默认值。动作操作数从当前动作黑板求值；
   * 等级值在技能或养成初始化程序编译时解析。
   */
  blackboardAssignments?: Readonly<Record<string, LevelValues | ActionValueOperand>>;
  /** 原生字符串输入的字面覆盖；与数值赋值分开，避免把字符串伪装成计算操作数。 */
  stringBlackboardAssignments?: Readonly<Record<string, string>>;
  /**
   * 原生 useDirectValue=false：从当前动作黑板按实际值类型复制到新 Buff。
   * 键是目标 Buff 黑板键，值是当前动作黑板来源键。
   */
  copiedBlackboardAssignments?: Readonly<Record<string, string>>;
  /**
   * 原生 KeywordAction.enhancingList：只附着到本次创建的关键词载体实例，不能改写共享模板。
   * value 在创建边沿从当前动作黑板求值，随后由载体自身监听普通 Buff 的加入边沿。
   */
  keywordEnhancements?: readonly {
    /** 任一加入时触发强化的普通 Buff ID。 */
    triggerBuffIds: readonly string[];
    /** 对关键词值执行赋值、加算或乘算。 */
    operation: 'assign' | 'add' | 'multiply';
    /** 从当前动作黑板或常量读取的运算值。 */
    value: ActionValueOperand;
  }[];
}

/** 一次伤害步骤的完整声明；倍率使用小数，失衡与生命伤害同属该命中。 */
export interface DealDamageParameters {
  /** 缺省继续执行；false 时保留原生空目标或全部应用失败的序列短路。 */
  alwaysNext?: boolean;
  /** 缺省为转换时已证明的敌人；动态目标显式读取动作输入，不以动作宿主代替。 */
  target?: 'enemy' | 'actionInputTarget' | ActionTargetQuery;
  /** 原生 DamageAction.attacker 的动作身份；缺省沿用已经证明的施术干员。 */
  attacker?: 'actionOwner' | 'actionSource';
  /** 本次生命伤害的类型。 */
  damageType: DamageType;
  /** 生成基础伤害所用的公式；标准攻击倍率路径可省略。 */
  calculation?: DamageCalculation;
  /** 单次命中的攻击倍率；原生允许在命中前通过动作黑板动态计算。 */
  attackScale: LevelValues | ActionValueOperand;
  /** 原生动作 Reset 时冻结本伤害单元的攻击计算结果，后续执行复用该值。 */
  takeAttackSnapshot?: boolean;
  /** 破防攻击计算中的逐命中倍率；标准伤害不得设置。 */
  calculationMultiplier?: LevelValues;
  /** MultiplyAttributeCalculation 读取的原生属性键。 */
  calculationAttribute?: string;
  /** 缺省读取伤害来源；原生 valueSource=Target 时读取本次受伤目标。 */
  attributeSource?: 'target';
  /** MultiplyAttributeCalculation 在属性乘算后追加的固定或黑板值。 */
  calculationAddition?: LevelValues | ActionValueOperand;
  /** DefiniteValueCalculation 的基础数值；启用该计算时必填。 */
  calculationValue?: LevelValues | ActionValueOperand;
  /** 定值计算的可选倍率；缺省时不读取倍率。 */
  calculationValueScale?: LevelValues | ActionValueOperand;
  /** 本次伤害携带的技能和爆发分类标签。 */
  tags: readonly DamageTag[];
  /** DamageUnit.damageTags 携带的原生 GameplayTag；与 damageDecorateMask 分类位分开。 */
  gameplayTags?: readonly GameplayTag[];
  /** 同一次命中的失衡伤害，支持从动作黑板读取。 */
  stagger?: LevelValues | ActionValueOperand;
  /** DefiniteValueCalculation.applyScale 启用时在失衡基础值之后乘用的倍率。 */
  staggerMultiplier?: LevelValues | ActionValueOperand;
  /** 原生 Poise 单元排在 Hp 之前时先结算失衡。缺省先结算生命伤害。 */
  staggerBeforeDamage?: boolean;
  /** 原生 Poise 单元 onlyEnableForMainChar；生命伤害仍正常结算。 */
  staggerOnlyWhenCasterControlled?: boolean;
  /** 原生 DamageUnit.damageProcessors 中只对当前伤害包生效的属性修正。 */
  instantAttributeModifiers?: readonly {
    /** 修改攻击方还是目标方。 */
    targetSide: DamageModifierSide;
    /** 要修改的原生属性。 */
    attribute: string;
    /** 写入的属性公式槽。 */
    slot: AttributeModifierSlot;
    /** 写入的数值。 */
    value: ActionValueOperand;
    /** 读取构筑属性还是当前运行时属性。 */
    attributeTiming: AttributeModifierTiming;
  }[];
  /** 原生 DamageUnit.damageProcessors 中只对当前伤害包生效的命名伤害倍率区修正。 */
  instantDamageScaleModifiers?: readonly {
    /** 修改攻击方还是目标方。 */
    side: DamageScaleSide;
    /** 写入的伤害倍率区间。 */
    zone: DamageScaleZone;
    /** 加入该区间的数值。 */
    addition: ActionValueOperand;
  }[];
}

/**
 * 语义战斗状态每层能够贡献的修正。
 * 这些定义由编译器展开，不能携带运行时回调或直接引用 UI 状态。
 */
export interface StatusModifierDefinitionMap {
  /** 每层增加攻击力百分比。 */
  attackPercent: {
    /** 修正种类判别值。 */
    kind: 'attackPercent';
    /** 每层增加的攻击力比例。 */
    value: LevelValues;
  };
  /** 每层增加受到指定类型伤害的倍率。 */
  susceptibility: {
    /** 修正种类判别值。 */
    kind: 'susceptibility';
    /** 此易伤覆盖的伤害类型。 */
    damageTypes: readonly DamageType[];
    /** 每层基础易伤值。 */
    value: LevelValues;
    /** 可选的属性换算额外易伤。 */
    attributeScaling?: {
      /** 用于换算额外易伤的干员属性。 */
      attribute: OperatorAttribute;
      /** 每点属性提供的易伤系数。 */
      coefficient: LevelValues;
    };
    /** 易伤总值上限。 */
    cap?: LevelValues;
  };
  /** 标记目标处于减速状态。 */
  slowed: {
    /** 修正种类判别值。 */
    kind: 'slowed';
  };
  /** 阻止指定资源增加。 */
  blockResourceGain: {
    /** 修正种类判别值。 */
    kind: 'blockResourceGain';
    /** 被阻止增加的资源。 */
    resource: CombatResource;
  };
  /** 乘算指定资源的消耗量。 */
  resourceCostMultiplier: {
    /** 修正种类判别值。 */
    kind: 'resourceCostMultiplier';
    /** 要修改费用的资源。 */
    resource: CombatResource;
    /** 费用乘数。 */
    value: number;
  };
  /** 乘算指定技能的冷却时间。 */
  skillCooldownMultiplier: {
    /** 修正种类判别值。 */
    kind: 'skillCooldownMultiplier';
    /** 目标技能。 */
    skillKey: string;
    /** 冷却时间乘数。 */
    value: number;
  };
}

/** 一种语义战斗状态可以提供的修正。 */
export type StatusModifierDefinition =
  StatusModifierDefinitionMap[keyof StatusModifierDefinitionMap];

/** `StatusModifierDefinition` 中全部修正种类。 */
export const STATUS_MODIFIER_KINDS = [
  'attackPercent',
  'susceptibility',
  'slowed',
  'blockResourceGain',
  'resourceCostMultiplier',
  'skillCooldownMultiplier',
] as const satisfies readonly StatusModifierDefinition['kind'][];

/**
 * 所有战斗步骤与参数结构的集中映射。
 * 增加步骤时必须同时提供编译、运行时执行和严格校验，不能只扩展此类型。
 */
export interface CombatStepParameters {
  /** PhysicsCastAction 的单次向下射线投影；模拟世界只有 y=0 地面，命中点不是敌人。 */
  physicsCast: {
    source: ActionTargetQuery;
    startHeightOffset: number;
    maxDistance: number;
    saveToContextKey: string;
  };
  /** 原生 ConvertToTargetContext(None)：复制目标句柄，保持顺序与重复项。 */
  copyContextTargets: {
    source: ActionTargetQuery;
    saveToContextKey: string;
    /** 原生 ConvertEntityToPosition：每个实体转换成独立位置，已有位置原样保留。 */
    convertEntitiesToPositions?: boolean;
    /** 原生 ReplacePartWithMainBody：逐项替换部位，保留顺序和重复主体。 */
    replacePartsWithMainBodies?: boolean;
    /** 原生普通目标排除；仅比较时归一化部位身份，保留未排除项的原始句柄。 */
    excludeTargets?: ActionTargetQuery;
  };
  /** 查找目标并覆盖目标组；宿主不存在时失败且不改写旧组。 */
  findTargets: {
    owner: ActionEntitySelection;
    /** 持续查询间隔；省略时仅查询一次。严格超过间隔后再查询，不补跑漏过的周期。 */
    continuousIntervalSeconds?: number;
    /** 显式搜索中心；无法解析时失败且保留旧目标组。省略时沿用宿主中心。 */
    center?: ActionTargetQuery;
    query: ActionTargetQuery;
    saveToContextKey: string;
  };
  /** 合并稳定目标身份并覆盖写入 Context 目标组；空 sources 用于初始化空组。 */
  mergeContextTargets: {
    /** 保存合并结果的动作环境键。 */
    saveToContextKey: string;
    /** 按原生顺序查询各输入，合并时按目标身份去重。 */
    sources: readonly ActionTargetQuery[];
  };
  /** 查询当前队伍并把当时的实例身份快照覆盖写入 Context；后续消费者不得重新选人。 */
  findCharacterTeamTargets: {
    /** 保存查询结果的动作环境键。 */
    saveToContextKey: string;
    /** 从队伍中选择全部、主控或生命比例最低的干员。 */
    selection:
      /** 选择全队干员。 */
      | {
          /** 队伍选择种类判别值。 */
          readonly kind: 'allOperators';
        }
      /** 选择当前主控干员。 */
      | {
          /** 队伍选择种类判别值。 */
          readonly kind: 'controlledOperator';
        }
      | {
          /** 选择生命比例最低的干员。 */
          readonly kind: 'lowestHealthRatioOperator';
          /** 在优先级筛选之前排除既有 Context 中保存的稳定身份。 */
          readonly excludedContextKey?: string;
          /** 在优先级筛选之前排除当前技能施术者。 */
          readonly excludeCaster?: true;
          /** 在 forEach Context 内排除当前迭代的干员目标。 */
          readonly excludeCurrentTarget?: true;
        };
  };
  /** 原生吹飞敌人动作；当前支持不处理实体的 OnlyDead 分支，仍保留查询及返回。 */
  blowOffEnemy: {
    source: ActionTargetQuery;
    targets: ActionTargetQuery;
    deadOption: 'OnlyDead';
  };
  /** 退出动作宿主的受控组件状态；不结束物理异常 Buff。 */
  exitControlledState: Record<string, never>;
  /** 保留击退的查询顺序和成功条件；不模拟空间位移。 */
  pushBack: {
    source: ActionTargetQuery;
    targets: ActionTargetQuery;
    sourcePoint: ActionTargetQuery;
  };
  /** 保留拉拽的目标筛选与执行结果；简化模型不产生位移。 */
  pull: {
    targets: ActionTargetQuery;
    destination: ActionTargetQuery;
    targetType: 'Enemy' | 'Character';
    alwaysNext: boolean;
  };
  /** 保存双方首目标的距离；简化模型距离为零，任一目标缺失时保留原值。 */
  saveTargetDistance: {
    source: ActionTargetQuery;
    target: ActionTargetQuery;
    outputKey: string;
  };
  /** 生成带独立身份的逻辑点，不计算空间位置。 */
  createSpatialPointTargets: {
    /** 来源不存在时不生成点；省略时直接生成。 */
    origin?: ActionTargetQuery;
    /** 保存逻辑点目标的动作环境键。 */
    saveToContextKey: string;
    /** 原生按整数索引逐个生成：正数向上取整，非正数不生成。 */
    count: ActionValueOperand;
  };
  /** 按 owner 与运行时筛选条件查询，并保存为本次释放的 Context 目标组。 */
  findOwnerSpawnedAbilityEntities: {
    /** 原生对象类型筛选；省略时查询能力实体，none 表示不匹配任何对象。 */
    objectType?: 'abilityEntity' | 'none';
    /** 保存查询结果的动作环境键。 */
    saveToContextKey: string;
    /** 按实例执行标签筛选，按声明顺序取交集。 */
    tagFilters?: readonly GameplayTagQueryDefinition[];
    /** 原生选择器的查询所有者，不等同于技能定义所属干员。 */
    owner: ActionTargetQuery;
    /** 原生查询后处理保留的目标数量；零空间模型会消去距离排序，但不能消去截断。 */
    maxTargets?: number;
    /** 使用当前技能或 Buff 继承的施法序号执行 SkillCastIdValidator。 */
    sameSourceSkillCast?: boolean;
    /** 原生 CircularOrderSort 在项目零空间投影下以槽位 0 为起点执行的环排序。 */
    circularOrder?: {
      /** 从每个候选实体的变量中读取槽位索引所用的键。 */
      indexBlackboardKey: string;
      /** 排序后希望保留的目标数。 */
      desiredCount: number;
      /** 保留原生符号语义：非负递减，负值递增。 */
      reverseFlag: number;
    };
  };
  /** 从既有 Context 目标组按运行时索引选出一个稳定句柄，覆盖写入新组。 */
  pickContextTarget: {
    /** 已有目标组的动作环境键。 */
    sourceContextKey: string;
    /** 保存单个选中目标的新动作环境键。 */
    saveToContextKey: string;
    /** 要选取的数组下标。 */
    index: ActionValueOperand;
  };
  /** 保存首个来源目标对应的转移部位；没有转移记录时保留原目标。 */
  saveTransferredSource: {
    source: ActionTargetQuery;
    saveToContextKey: string;
  };
  /**
   * 捕获目标列表后，用同一子序列逐目标即时执行；子序列失败不终止遍历。
   */
  forEachContextTarget: { targets: ActionTargetQuery };
  /** 将单个目标的能力实体剩余时长赋值；对应原生单目标模式，不遍历目标组。 */
  setAbilityEntityRemainingDuration: {
    /** 读取目标组的首个实体；空目标或非能力实体不执行赋值。 */
    target: ActionTargetQuery;
    /** 新的剩余秒数。 */
    value: ActionValueOperand;
  };
  /** 替换动作宿主的能力实体控制器目标；空查询清除旧目标，非能力实体宿主返回 false。 */
  setAbilityEntityTarget: { targets: ActionTargetQuery };
  /** 解析原生 Owner 目标：能力实体死亡，投射物停止飞行并等待回收。 */
  finishOwner: { targets: ActionTargetQuery };
  interruptCurrentSkill: { targets: ActionTargetQuery };
  /** 在当前 Context 能力实体自己的模板中按原生 Skill ID 启动具名子技能。 */
  startCurrentAbilityEntityChildSkillById: {
    /** 能力实体模板中登记的原生子技能 ID。 */
    childSkillId: string;
  };
  /** 按出生目标生成有独立身份、生命周期和实体变量的逻辑能力实体。 */
  spawnAbilityEntity: {
    /** 每个出生目标各生成一个实体；空目标组不生成。 */
    bornAt: ActionTargetQuery;
    /** 要生成的能力实体模板 ID。 */
    abilityEntityId: string;
    /** 手写定义可暂时内联；生成定义从干员或只读公共定义表按 ID 解析。 */
    definition?: AbilityEntityDefinition;
    /** 原生 assignBlackboard：生成时把当前动作黑板复制为实体黑板初值。 */
    inheritActionBlackboard?: boolean;
    /** 原生 inheritSourceSkillCastId=false 时，实体及其子技能不继承当前施法身份。省略表示继承。 */
    inheritSourceSkillCastInfo?: boolean;
    /** 从实体模板的具名子技能集合选择本次 Spawn 绑定的原生子技能。 */
    childSkillId?: string;
    /**
     * 原生 setAbilityEntitySource 的来源身份。省略表示施术者；投射物/能力实体子技能中的
     * ActionOwner 必须显式保留为当前能力实体，不能在生成期压平成施术者。
     */
    source?: 'caster' | 'currentAbilityEntity' | ActionTargetQuery;
    /** 传给生成实体及其子技能的输入目标，与出生位置查询分开。 */
    target?: CombatTarget | 'currentAbilityEntity' | 'actionInputTarget' | ActionTargetQuery;
    /** 原生控制器施法选项：子技能保存全部输入目标；省略或 false 时只保存首项。 */
    allowMultiInputTarget?: boolean;
    /** 用动作数值覆盖模板持续时间。 */
    overrideDurationSeconds?: ActionValueOperand;
    /** 保存新实体的动作环境键。 */
    saveToContextKey?: string;
    /** 来源结束时是否同步结束实体。 */
    dieWhenSourceDies: boolean;
    /** 出生时绑定首个输入目标的死亡；后续替换目标不会重绑。 */
    dieWhenTargetDies?: boolean;
    /** 原生 dieOnEnd：生成动作结束时同步结束本动作创建的实体。 */
    finishByAction?: boolean;
    /** 从当前动作黑板计算并覆盖实体黑板的数值。 */
    blackboardAssignments?: Readonly<Record<string, ActionValueOperand>>;
    /** 原生 SpawnAbilityEntity 的直接字符串赋值；与数值操作数分开保存。 */
    stringBlackboardAssignments?: Readonly<Record<string, string>>;
  };
  /** 向动作持有者发布承术事件；异常生效后还通知全队。 */
  triggerCharacterInflictionEvent: {
    event: 'afterTakeSpellInfliction' | 'beforeTakeSpellAbnormal' | 'afterTakeSpellAbnormal';
    eventSource: BuffApplicationSource;
    element: InflictionElement;
  };
  /** 给干员施加元素附着；异常转化由附着 Buff 的动作图处理。 */
  applyCharacterInfliction: {
    element: InflictionElement;
    source: ActionTargetQuery;
    target: ActionTargetQuery;
    count: ActionValueOperand;
    directToTriggered: boolean;
    ignoreWeakImmune: boolean;
    ignoreAddingCooldown: boolean;
  };
  /** 为目标增加一层元素附着并触发相应事件。 */
  applyElementalInfliction: {
    /** 只交换复合状态的选表顺序，不改变实际消耗的附着与事件元素。 */
    inverseReaction?: boolean;
    /** 要施加的元素。 */
    element: InflictionElement;
    /** 是否作为额外附着传播到事件上下文。 */
    isExtra: boolean;
    /** 省略时沿用技能的固定敌人；Buff Owner 必须按生命周期身份校验，不能无条件视为敌人。 */
    target?: 'enemy' | 'buffOwner' | ActionTargetQuery;
    /** 原生附着来源独立于技能定义宿主；省略时使用定义所属干员。 */
    source?: ActionTargetQuery;
  };
  /** Buff 触发周期中的原生 TriggerSpellBurstEventAction。 */
  triggerSpellBurst: {
    /** 要触发的原生法术爆发类型。 */
    burstType: 'Fire' | 'Pulse' | 'Cryst' | 'Natural';
  };
  /** 发布指定 Buff 的消费事件；宿主上无需存在或移除该 Buff。 */
  triggerBuffConsumeEvent: {
    /** 接收消费事件的动作来源。 */
    source: ActionTargetQuery;
    /** 被消费的 Buff 所属的目标。 */
    owner: ActionTargetQuery;
    buffId: string;
    /** 由技能在伤害前记录的层数。 */
    layers: ActionValueOperand;
  };
  /** 在目标 AbilitySystem 上同步发布一个已命名的原生自定义事件。 */
  triggerCustomAbilityEvent: {
    /** 发布的自定义事件名称。 */
    eventName: string;
    /** 随事件发送的浮点参数。 */
    eventParam: number | ActionValueOperand;
    /** 逐个接收事件的目标；空集合不发布事件。 */
    target: 'caster' | ActionTargetQuery;
    /** 事件来源取查询的第一个目标；省略时使用施放者。 */
    source?: 'caster' | 'currentAbilityEntity' | ActionTargetQuery;
  };
  /** 原生 CastSkill：动作栈返回后覆盖写入 AbilitySystem 的单槽延迟施放请求。 */
  castSkillDuringAction: {
    /** 实际接受延迟施法请求的宿主；省略时沿用定义所属干员。 */
    caster?: ActionTargetQuery;
    /** 原生表内 Skill ID；直接给定或读取当前动作黑板，由实际施法宿主解析自己的技能。 */
    skillId: ActionStringOperand;
    /** 延迟请求的目标；actionInputTarget 读取当前动作输入，事件回调中由事件绑定。 */
    target: 'caster' | 'enemy' | 'actionInputTarget' | 'context' | ActionTargetQuery;
    /** target=context 时读取保存的目标组；当前技能输入支持空组或单个实体。 */
    targetContextKey?: string;
    /** 是否跳过目标技能自己的资源消耗。 */
    skipApplyCost: boolean;
    /** 是否把当前施法身份传给目标技能。 */
    inheritSourceSkillCastInfo: boolean;
    /** 目标技能不可施放时保留当前技能；省略表示旧版无条件消费延迟请求。 */
    interruptCurrentSkillOnlyWhenTargetCastable?: boolean;
  };
  /**
   * 对固定敌人执行物理异常入口，按当前层数选择首次破防或后续异常链。
   * Buff 身份按异常类型固定选择；完整定义由公共 Buff 目录提供。
   */
  applyPhysicalInfliction: {
    /** 取首目标作为本次物理异常的来源。 */
    source: ActionTargetQuery;
    /** 在动作内部依次处理查询得到的接收目标。 */
    target: ActionTargetQuery;
    /** 是否作为额外物理异常传播到事件上下文。 */
    isExtra: boolean;
  } & (
    | {
        /** 倒地；运行时保留独立的控制状态、免疫与返回结果处理。 */
        type: 'knockDown';
        duration: ActionValueOperand;
        force: boolean;
        targetFilter: 'aliveOnly' | 'skipAll';
        returnWhen: 'always' | 'successAndInterrupted' | 'success' | 'interrupted';
      }
    | {
        /** 碎甲。 */
        type: 'fracture';
      }
    | {
        /** 猛击。 */
        type: 'crush';
        /** 猛击伤害倍率。 */
        damageMultiplier: ActionValueOperand;
        /** 是否跳过命中特效。 */
        ignoreHitEffect: boolean;
      }
    | {
        /** 击飞。 */
        type: 'airborne';
        /** 击飞持续秒数。 */
        duration: ActionValueOperand;
        /** 原生击飞高度。 */
        height: ActionValueOperand;
        /** 原生移动速度系数。 */
        speedFactorMultiplier: number;
        /** 是否强制覆盖目标当前控制状态。 */
        force: boolean;
        /** 原生 AllValid/OnlyAlive 都只选存活目标；OnlyDead 实际跳过全部目标。 */
        targetFilter: 'aliveOnly' | 'skipAll';
        /** 动作根据成功和打断结果返回的时机。 */
        returnWhen: 'always' | 'successAndInterrupted' | 'success' | 'interrupted';
      }
  );
  /** 原生 ForceSpellStatusAction：检查并消费附着，再创建指定法术反应；整个过程是一次动作。 */
  forceSpellStatus: {
    /** 原生施加来源，取查询的第一个实体。旧定义省略时沿用动作来源。 */
    source?: ActionTargetQuery;
    /** 接收反应的目标。 */
    target: ActionTargetQuery | 'enemy';
    /** 指定反应的元素：燃烧、导电、冻结或腐蚀。 */
    element: InflictionElement;
    /** 被消费的附着元素；与反应元素独立。 */
    consumedElement: InflictionElement;
    /** 消费层数；不大于零时不检查或消费附着。 */
    consumedLayers: ActionValueOperand;
    /** 传入反应 Buff 的 count，不是消费层数。 */
    count: ActionValueOperand;
    /** 原生 AddBuffContext 的额外施加标记。 */
    isExtra: boolean;
  };
  /** 造成一次按攻击力或属性计算的伤害。 */
  dealDamage: DealDamageParameters;
  /** 不伴随生命伤害的独立失衡单元；数值仍会经过来源与目标的失衡倍率。 */
  dealStagger: {
    /** 原生 DamageAction 的实际攻击者，与生命伤害使用相同身份语义。 */
    attacker?: DealDamageParameters['attacker'];
    /** 缺省继续执行；false 时没有有效目标会截断后续序列。 */
    alwaysNext?: boolean;
    /** 与生命伤害相同的目标绑定，缺省为已证明的敌人。 */
    target?: 'enemy' | 'actionInputTarget' | ActionTargetQuery;
    /** 基础失衡伤害。 */
    value: LevelValues | ActionValueOperand;
    /** DefiniteValueCalculation.applyScale 启用时乘用的倍率。 */
    valueMultiplier?: LevelValues | ActionValueOperand;
    /** 保留原生 PoisePack 的装饰位；当前木桩没有弱点窗口，但不能从数据中丢弃。 */
    tags?: readonly DamageTag[];
  };
  /** 按施法者属性计算，并写入干员生命账本的普通治疗。 */
  heal: {
    /** 按原生目标查询顺序逐个治疗。 */
    target: ActionTargetQuery;
    /** 原生独立 ActionTarget 选择；currentTarget 指本次循环的被治疗者。 */
    healer: ActionEntitySelection | { readonly kind: 'currentTarget' };
    /** 原生 AbilityAction.alwaysNext；false 时保留治疗应用失败的序列短路。 */
    alwaysNext?: boolean;
    /** 原生 useHealTags 开启时的 GameplayTag 整数身份。 */
    tags: readonly GameplayTag[];
  } & (
    | {
        /** 按原生指定一侧的属性乘区与固定加区计算。 */
        /** 用于计算治疗的属性。 */
        attribute: OperatorAttribute | 'maxHealth';
        /** 省略时读取治疗来源；原生 valueSource=Target 时读取治疗目标。 */
        attributeSource?: 'target';
        /** 属性乘数。 */
        multiplier: LevelValues | ActionValueOperand;
        /** 乘算后加入的固定治疗值。 */
        addition: LevelValues | ActionValueOperand;
        /** 属性公式分支不能同时填写固定治疗值。 */
        amount?: never;
      }
    | {
        /** 原生 DefiniteValueCalculation：直接使用动作值，不读取施法者属性。 */
        /** 直接使用的基础治疗值。 */
        amount: LevelValues | ActionValueOperand;
        /** 固定值分支不能同时填写治疗属性。 */
        attribute?: never;
        /** 固定值分支不能同时填写属性乘数。 */
        multiplier?: never;
        /** 固定值分支不能同时填写固定加值。 */
        addition?: never;
      }
  );
  /** 原生 RecoverPoiseAction：恢复失衡值，不执行生命治疗修正与事件。 */
  recoverPoise: {
    /** 按原生目标查询顺序逐个失衡恢复。 */
    target: ActionTargetQuery;
    /** 原生独立 ActionTarget 选择；currentTarget 指本次循环的被失衡恢复者。 */
    healer: ActionEntitySelection | { readonly kind: 'currentTarget' };
    /** 原生 AbilityAction.alwaysNext；false 时保留失衡恢复应用失败的序列短路。 */
    alwaysNext?: boolean;
  } & (
    | {
        /** 按原生指定一侧的属性乘区与固定加区计算。 */
        /** 用于计算失衡恢复的属性。 */
        attribute: MultiplyAttributeCalculationAttribute;
        /** 省略时读取失衡恢复来源；原生 valueSource=Target 时读取失衡恢复目标。 */
        attributeSource?: 'target';
        /** 属性乘数。 */
        multiplier: LevelValues | ActionValueOperand;
        /** 乘算后加入的固定失衡恢复值。 */
        addition: LevelValues | ActionValueOperand;
        /** 属性公式分支不能同时填写固定失衡恢复值。 */
        amount?: never;
      }
    | {
        /** 原生 DefiniteValueCalculation：直接使用动作值，不读取施法者属性。 */
        /** 直接使用的基础失衡恢复值。 */
        amount: LevelValues | ActionValueOperand;
        /** 固定值分支不能同时填写失衡恢复属性。 */
        attribute?: never;
        /** 固定值分支不能同时填写属性乘数。 */
        multiplier?: never;
        /** 固定值分支不能同时填写固定加值。 */
        addition?: never;
      }
  );
  /** 按目标、来源和黑板赋值创建一个或多个 Buff 实例。 */
  /** 原生 Aura：每个进入目标分别施加区域 Buff，并执行进入/退出回调。 */
  aura: {
    /** 每个目标的累计影响次数上限；省略为不限。原生无记录时允许首次进入。 */
    maxInfluenceCountPerTarget?: number;
    /** 零空间下的候选集合；排除的是动作 Owner。 */
    targets: ActionTargetQuery;
    /** 按原生顺序施加到每个进入目标。 */
    buffs: readonly BuffApplicationEntry[];
    /** 区域 Buff 的来源，不改写回调环境的 Owner/Source。 */
    source?: ActionTargetQuery;
    /** 将当前施法身份传给区域 Buff。 */
    inheritSourceSkillCastInfo?: boolean;
    /** 仅覆盖显示倒计时，不改变实例寿命。 */
    iconDurationSource?:
      | { readonly kind: 'actionOwnerAbilityEntity' }
      | { readonly kind: 'actionOwnerTimedMarker'; readonly markerId: string };
  };
  applyBuff: {
    /** 每次循环按顺序施加；ID 与赋值在轮到该项时求值。 */
    buffs: readonly BuffApplicationEntry[];
    /** 原生接收者查询；动作内部按查询顺序处理全部实体，跳过位置目标。 */
    targets: ActionTargetQuery;
    /** 原生 CreateBuffAction 的循环次数；省略时执行一次，正小数按 `int < float` 语义向上取整。 */
    count?: ActionValueOperand;
    /**
     * 每个接收者处理前读取查询首项作为 Buff 来源；省略时读取动作 Source。
     * 空结果或首项为位置目标时跳过该接收者，不读取 Buff ID 和赋值。
     */
    source?: ActionTargetQuery;
    /**
     * 原生 Buff 图标的倒计时来源。它只改变可视倒计时，不改变 Buff 自身生命周期；
     * 来源在施加边沿解析成稳定实例身份，同名 TimedMarker 重建不会串线。
     */
    iconDurationSource?:
      /** 使用动作宿主能力实体的剩余寿命。 */
      | {
          /** 图标时长来源判别值。 */
          readonly kind: 'actionOwnerAbilityEntity';
        }
      | {
          /** 使用动作宿主上的一个定时标记。 */
          readonly kind: 'actionOwnerTimedMarker';
          /** 定时标记 ID。 */
          readonly markerId: string;
        };
    /** 原生动作要求把当前施法身份复制到新 Buff 时为 true。 */
    inheritSourceSkillCastInfo?: boolean;
    /** 原生 passTargetGroupsToBuff：创建时复制动作环境的全部命名目标组。 */
    passTargetGroupsToBuff?: boolean;
    /** 延时触发时使用创建动作的黑板快照，原输入目标保存在此命名组中。 */
    delayedTriggerInputKey?: string;
    /** 原生 AddBuffContext.isExtra；仅作为 Buff 添加事件事实传播，不自行产生数值效果。 */
    isExtra?: boolean;
    /** 原生区域/动作生命周期结束时，只结束本步骤实际创建的 Buff 实例。 */
    finishByAction?: boolean;
    /**
     * 当前技能由白名单中的下一原生技能打断时，把本步骤创建的同一 Buff 实例转交给下一技能；
     * 不刷新层数、持续时间、来源或黑板。当前只与 finishByAction=true 的原生组合一起使用。
     */
    inheritToNextSkillIds?: readonly string[];
    /** 原生 asChildBuff：当前动作由 Buff 持有时，父 Buff 结束会同步结束该实例。 */
    asChildBuff?: boolean;
    /** CreateBuffAttachingSkill：绑定事件当前技能而非动作 owner 的寿命。 */
    lifetimeOwner?: 'currentCastSkill';
  };
  /** 创建一个独立的战斗级 GlobalBuff 实例，并把其子 Buff 投影到当前固定队伍。 */
  createGlobalBuff: {
    /** 全局 Buff ID。 */
    globalBuffId: string;
    /** 全局 Buff 的完整定义。 */
    definition: SkillGlobalBuffDefinition;
    /** 本步骤重复创建实例的次数。 */
    count?: ActionValueOperand;
    /** GodEntity 持有的原生全局实例保留 battle 来源，不伪装成某名干员。 */
    source?: BuffApplicationSource | 'battle';
    /** 覆盖全局 Buff 初始黑板的数值。 */
    blackboardAssignments?: Readonly<Record<string, ActionValueOperand>>;
    /** 所在动作结束时只清理本步骤创建的 GlobalBuff 实例。 */
    finishByAction?: boolean;
  };
  /** 只结束当前子 Buff 精确关联的那个父 GlobalBuff 实例。 */
  finishParentGlobalBuff: {
    /** 记录到结束事件中的原因。 */
    reason: 'early' | 'other';
  };
  /** 按原生 GlobalBuffId 结束当前战斗中所有同名父实例。 */
  finishGlobalBuffsById: {
    /** 要结束的全局 Buff ID。 */
    globalBuffIds: readonly string[];
    /** 记录到结束事件中的原因。 */
    reason: 'early' | 'other';
  };
  /** 从版本化 SkillSetting 的四列值按运行时列号读取，并写入当前动作黑板。 */
  readSkillSettingData: {
    /** 按顺序读取并写入动作黑板的数据项。 */
    items: readonly {
      /** SkillSetting 中固定四列数值。 */
      values: readonly number[];
      /** 从 1 开始的列号。 */
      column: ActionValueOperand;
      /** 保存结果的动作黑板键。 */
      storeKey: string;
      /** 根据目标对象的强化层数进一步修正读取结果。 */
      enhance?: {
        /** 读取强化层数的对象。 */
        target: 'caster' | 'buffOwner' | 'buffSource';
        /** 按层数应用的线性或饱和公式。 */
        formula:
          | {
              /** 每层按固定系数线性增加。 */
              readonly kind: 'linear';
              /** 线性公式系数。 */
              readonly paramA: number;
            }
          | {
              /** 增幅随层数逐渐趋近上限。 */
              readonly kind: 'saturating';
              /** 饱和公式的强度系数。 */
              readonly paramA: number;
              /** 饱和公式的衰减系数。 */
              readonly paramB: number;
            };
      };
    }[];
  };
  /** 按原生 ID 或标签查询目标的首个有效 Buff，并把其数值黑板写入当前动作黑板。 */
  readBuffBlackboard: {
    /** 要查找 Buff 的对象。 */
    target: ActionTargetQuery | BuffSingleTarget;
    /** 按 ID 或标签选择 Buff。 */
    query:
      | {
          /** 按 Buff ID 查找。 */
          kind: 'id';
          /** 任一匹配即可选中的 Buff ID。 */
          buffIds: readonly string[];
        }
      | {
          /** 按 Buff 标签查找。 */
          kind: 'tag';
          /** 标签集合匹配方式。 */
          tagQueryType: GameplayTagQueryType;
          /** 参与匹配的 Buff 标签。 */
          buffTags: readonly GameplayTag[];
        };
    /** 从目标 Buff 黑板读取的键。 */
    desiredKey: string;
    /** 保存到当前动作黑板的键。 */
    outputKey: string;
  };
  /** 读取当前收集事件中的新 Buff 黑板，失败时不写输出。 */
  storeCollectedBuffValue: { key: string; outputKey: string };
  /** 在新 Buff 解析寿命等参数前修改其黑板；键不存在时失败，不创建键。 */
  modifyCollectedBuffValue: {
    key: string;
    useDirectValue: boolean;
    multiplier: ActionValueOperand;
    addition: ActionValueOperand;
    directValue: ActionValueOperand;
  };
  /** 原生 Target + Context 查询：先要求动作输入目标存在，再读取事件 Buff 的实时黑板。 */
  readEventBuffBlackboard: {
    /** 从事件 Buff 黑板读取的键。 */
    desiredKey: string;
    /** 保存到当前动作黑板的键。 */
    outputKey: string;
  };
  /** 保存最后一个匹配的有限时长 Buff 的剩余秒数；无匹配时写入 0。 */
  readBuffRemainingDuration: {
    target: ActionTargetQuery;
    query: BuffLookupQuery | { kind: 'environment' };
    outputKey: string;
  };
  /** 修改目标上匹配的有限时长 Buff；无限寿命 Buff 不受影响。 */
  setBuffRemainingDuration: {
    /** 原生只查询首个目标上的 Buff。 */
    target: ActionTargetQuery;
    query: BuffLookupQuery;
    operation: 'assign' | 'add' | 'multiply';
    value: ActionValueOperand;
  };
  /** 直接修改当前生命周期环境中有限时长 Buff 的剩余秒数。 */
  setCurrentBuffRemainingDuration: {
    /** 指定时只修改该对象拥有的当前 Buff；省略时使用当前 Buff 自身的拥有者。 */
    target?: BuffSingleTarget;
    /** 对当前剩余时间执行赋值、加算或乘算。 */
    operation: 'assign' | 'add' | 'multiply';
    /** 参与运算的秒数或倍率。 */
    value: ActionValueOperand;
  };
  /** 按当前 Buff 黑板重新解析并替换已注册的属性修正值。 */
  refreshCurrentBuffAttributeModifiers: Record<string, never>;
  /** 将当前伤害的施法编号记入当前 Buff 实例，用于按施法去重。 */
  saveDamageSkillCastId: Record<string, never>;
  /** 记录当前处理技能的附着编号并监听其直接结束；不改变 Buff 普通来源。尚不包含派生对象引用延寿。 */
  skillAffix: Record<string, never>;
  /** 查询匹配 Buff 的累计强化层数或实例数，并写入当前技能实例的动作黑板。 */
  readBuffStackCount: {
    /** 要统计 Buff 的对象。 */
    target: ActionTargetQuery | BuffSingleTarget;
    /** 保存统计结果的动作黑板键。 */
    outputKey: string;
    /** 按 ID、当前生命周期环境或标签选择 Buff。 */
    query: BuffLookupQuery | { /** 当前生命周期 Buff。 */ kind: 'environment' };
    /** 是否只统计与当前来源属于同一次技能施放的实例。 */
    sameSourceSkillCast?: boolean;
    /** 缺省保持历史的累计强化层数；原生 BuffCount 必须显式使用 instance。 */
    countType?: 'enhance' | 'instance';
  };
  /** 驱散允许被驱散的 Buff；先执行驱散回调，再执行普通结束。 */
  dispelBuffs: {
    source: ActionTargetQuery;
    targets: ActionTargetQuery;
    level: number;
    query?: { buffTags: readonly GameplayTag[]; tagQueryType: GameplayTagQueryType };
  };
  /** 按原生标签查询结束目标身上的匹配 Buff；count 缺省时结束全部。 */
  finishBuffsByTag: {
    /** 按原生查询顺序逐个结束 Buff 的接收者；不另建遍历动作。 */
    targets: ActionTargetQuery;
    /** 仅结束由该查询首个实体施加的 Buff。省略时不限施加者。 */
    buffSource?: ActionTargetQuery;
    /** Early/Absorbed 读取此查询的第一个对象；Other 不求值。 */
    finishSource: ActionTargetQuery;
    /** 标签集合匹配方式。 */
    tagQueryType: GameplayTagQueryType;
    /** 用于查找 Buff 的标签。 */
    buffTags: readonly GameplayTag[];
    /** 记录到结束事件中的原因。 */
    reason: 'early' | 'absorbed' | 'other';
    /** 原生结束层数，执行时向零取整；由 Buff 叠层类型决定扣增强层还是结束实例。省略时结束全部。 */
    count?: ActionValueOperand;
  };
  /** 按 Buff 定义身份结束目标身上的匹配实例；count 缺省时结束全部。 */
  finishBuffsById: {
    /** 按原生查询顺序逐个结束 Buff 的接收者；不另建遍历动作。 */
    targets: ActionTargetQuery;
    /** 仅结束由该查询首个实体施加的 Buff。省略时不限施加者。 */
    buffSource?: ActionTargetQuery;
    /** Early/Absorbed 读取此查询的第一个对象；Other 不求值。 */
    finishSource: ActionTargetQuery;
    /** 每个接收者按列表顺序处理，不排序或去重。 */
    buffIds: readonly string[];
    /** 记录到结束事件中的原因。 */
    reason: 'early' | 'absorbed' | 'other';
    /** 每个 ID 独立使用的原生结束层数，执行时向零取整；省略时结束全部。 */
    count?: ActionValueOperand;
  };
  /** 结束当前正在执行生命周期或事件响应的 Buff 实例。 */
  finishCurrentBuff: {
    /** 记录到结束事件中的原因。 */
    reason: 'early' | 'absorbed' | 'other';
    /** 原生 FinishSource；none 同时清空结束施法信息，不以动作或事件来源补齐。 */
    finishSource: 'actionSource' | 'actionOwner' | 'none';
  };
  /** 设置当前正在执行事件响应的 Buff 实例是否暂停计时。 */
  setCurrentBuffTimePaused: {
    /** `true` 暂停，`false` 恢复。 */
    paused: boolean;
  };
  /** 以原生点燃类型同步触发目标身上所有匹配响应；来源与接收目标保持独立。 */
  igniteBuffs: {
    /** 要查找点燃响应的对象。 */
    target: BuffSingleTarget | ActionTargetQuery;
    /** 点燃事件记录的来源对象。 */
    source: BuffSingleTarget | 'currentBuffSource' | ActionTargetQuery;
    /** 与 Buff 点燃响应匹配的类型名称。 */
    igniteType: string;
    /** 执行结束后替换为实际触发成功的主体列表；空输入提前返回时不改写。 */
    successTargetContextKey?: string;
  };
  /** 按原生技能筛选立即修改当前冷却；比例基数是配置的基础冷却时长，绝对值单位为秒。 */
  adjustSkillCooldown: {
    /** 施法者或在执行点解析的目标集合。 */
    target: 'caster' | ActionTargetQuery;
    /** 按技能类型或原生技能 ID 选择技能。 */
    skill:
      | {
          /** 按技能分类选择。 */
          readonly kind: 'type';
          /** 目标技能分类。 */
          readonly skillType: SkillType;
        }
      | {
          /** 按原生技能 ID 选择。 */
          readonly kind: 'id';
          /** 目标技能 ID。 */
          readonly skillId: string;
        };
    /** 减少当前冷却或直接设置剩余冷却。 */
    operation: 'reduce' | 'set';
    /** 数值按基础冷却比例还是绝对秒数解释。 */
    basis: 'baseDurationRatio' | 'absoluteSeconds';
    /** 要减少或设置的比例或秒数。 */
    value: ActionValueOperand;
  };
  /** 在当前调度区间存续期间禁止施法者身上已匹配的 Buff 结束。 */
  holdBuffsById: {
    /** 当前只保持施法者身上的 Buff。 */
    target: 'caster';
    /** 要阻止结束的 Buff ID。 */
    buffIds: readonly string[];
  };
  /**
   * 从当前技能的结束清理集合摘下目标身上的首个同 ID Buff，并在技能转场时转交同一实例。
   * 该步骤不创建、刷新或复制 Buff；白名单使用原生 Skill ID。
   */
  inheritBuffById: {
    /** 当前只从施法者身上转交 Buff。 */
    target: 'caster';
    /** 要转交的 Buff ID。 */
    buffId: string;
    /** 可以接收此 Buff 的下一技能原生 ID。 */
    inheritToNextSkillIds: readonly string[];
    /** 此 Buff 原本是否由当前动作托管寿命。 */
    finishByAction: boolean;
    /** 没有成功转交时是否随下一技能结束。 */
    finishWithNextSkillIfNotInherited: boolean;
  };
  /** 在动作存续期间只允许带指定标签的正向终结技能量回复；多个实例按原生语义取并集。 */
  queueComboLock: {
    /** 在连携队列尾部插入锁，计时从创建时开始。 */
    durationSeconds: ActionValueOperand;
  };
  /** 原生 DisableNormalSkillWithUI；标签随动作结束撤销。 */
  disableNormalSkill: { normalOnly: boolean };
  /** 骨骼挂接的控制寿命；固定空间模型不计算挂点运动。 */
  boneAttach: { target: ActionTargetQuery; anchor: ActionTargetQuery };
  /** 原生 MoveGaitAction；动作存续期间约束宿主步态，当前模型用最大步态检查闪避输入。 */
  limitMovementGait: { min: 'Walk' | 'Run' | 'Sprint'; max: 'Walk' | 'Run' | 'Sprint' };
  restrictUltimateEnergyRecovery: {
    /** 需要限制回能的原生查询目标。 */
    target: ActionTargetQuery;
    /** 允许通过的终结技能量回复标签。 */
    allowedRecoveryTags: readonly GameplayTag[];
    /** 动作结束时是否清空终结技能量。 */
    clearUltimateEnergyOnEnd: boolean;
  };
  /** 设置实体的战斗级冷却：同实体/ID 刷新剩余秒数，不受实体时间膨胀或动作结束影响。 */
  setGlobalCooldown: {
    /** 取首目标的实体身份；没有有效首目标时成功返回，不写入。 */
    target: ActionTargetQuery;
    /** 冷却标记 ID。 */
    markerId: string;
    /** 冷却持续秒数。 */
    durationSeconds: ActionValueOperand;
  };
  /** 在目标能力系统上创建定时标记；同 ID 标记不会互相覆盖。 */
  createTimedMarker: {
    /** 逐目标创建标记；空目标组返回失败。 */
    targets: ActionTargetQuery;
    /** 标记 ID。 */
    markerId: ActionStringOperand;
    /** 标记持续秒数。 */
    durationSeconds: ActionValueOperand;
    /** 是否随当前动作结束。 */
    autoFinishByAction: boolean;
    /** 原生 useTimeDilationDt=true 使用目标实体时钟，false 使用全局缩放时钟。 */
    timeDomain: 'globalScaled' | 'self';
  };
  /** 创建全局、实体时缓或原生命中停顿；不同模式保留各自的查询及生命周期规则。 */
  startTimeDilation:
    | {
        /** 原生命中停顿：攻击者取首项，空攻击者直接成功结束。 */
        scope: 'hitStop';
        attacker: ActionTargetQuery;
        /** 受击目标逐项处理，不能直接承载 Buff 的部位转交主体。 */
        targets: ActionTargetQuery;
        affectType: 'OnlyAttacker' | 'OnlyTarget' | 'Both';
        durationSeconds: ActionValueOperand;
        priority: number;
        curve: TimeScaleCurveDefinition;
      }
    | {
        /** 对整场战斗的全局时钟生效。 */
        scope: 'global';
        /** 时间膨胀持续秒数。 */
        durationSeconds: ActionValueOperand;
        /** 参与同类实例覆盖判断的 GameplayTag 槽。 */
        slot: GameplayTag;
        /** 同槽实例竞争时的优先级。 */
        priority: number;
        /** 随经过时间采样的倍率曲线。 */
        curve: TimeScaleCurveDefinition;
        /** 是否随当前动作结束。 */
        finishByAction: boolean;
        /** 不受此次全局倍率影响的角色目标。 */
        ignoredTargets: readonly (TimeDilationIgnoreTarget | ActionTargetQuery)[];
        /** 不受此次全局倍率影响的能力实体。 */
        ignoredAbilityEntityTargets?: readonly AbilityEntityTargetQuery[];
        /** 时间膨胀期间额外影响的技能冷却秒数。 */
        influenceSkillCooldownSeconds?: ActionValueOperand;
      }
    | {
        /** 只对选定实体的自身时钟生效。 */
        scope: 'entity';
        /** 时间膨胀持续秒数。 */
        durationSeconds: ActionValueOperand;
        /** 参与同类实例覆盖判断的 GameplayTag 槽。 */
        slot: GameplayTag;
        /** 同槽实例竞争时的优先级。 */
        priority: number;
        /** 随经过时间采样的倍率曲线。 */
        curve: TimeScaleCurveDefinition;
        /** 是否随当前动作结束。 */
        finishByAction: boolean;
        /** 要影响的实体；每项查询遍历全部实体结果，非实体位置跳过。 */
        targets: readonly (TimeDilationEntityTarget | ActionTargetQuery)[];
        /** 要影响的能力实体。 */
        abilityEntityTargets?: readonly AbilityEntityTargetQuery[];
        /** 是否跳过同槽优先级检查并直接应用。 */
        ignoreSlotCheck?: boolean;
      };
  /** 终结技专用恒定全局时间倍率；实例随承载动作结束，施法者自动忽略。 */
  startUltimateTimeDilation: {
    /** 与其他终结技时间膨胀竞争时的优先级。 */
    priority: number;
    /** 固定全局时间倍率。 */
    targetScale: ActionValueOperand;
    /** 除施法者外还要排除的角色目标。 */
    ignoredTargets: readonly (TimeDilationIgnoreTarget | ActionTargetQuery)[];
    /** 不受此次倍率影响的能力实体。 */
    ignoredAbilityEntityTargets?: readonly AbilityEntityTargetQuery[];
  };
  /** 将当前动作环境的来源施法替换为当前技能事件的来源施法。 */
  changeOriginSkillToEventContextSkill: Record<string, never>;
  /** 取消当前可取消的施加事件；不删除已有Buff，也不截断动作序列。 */
  terminateAddingBuff: Record<string, never>;
  /** 原生 HideUIAction；区间生命周期独立于时间膨胀，不代表全部操作不可用。 */
  hideUi: {
    /** `true` 时只屏蔽输入，不隐藏界面。 */
    onlyBlockInput: boolean;
  };
  /** 在动作区间内切换目标能力实体是否忽略全局时间倍率。 */
  setIgnoreGlobalTimeScale: {
    /** 原生通用查询；与旧版 abilityEntityTargets 二选一。 */
    targets?: ActionTargetQuery;
    /** 旧定义的能力实体查询。 */
    abilityEntityTargets?: readonly AbilityEntityTargetQuery[];
    /** `true` 忽略全局倍率，`false` 恢复接受全局倍率。 */
    ignore: boolean;
    /** 当前动作结束时是否向本次目标写入 ignore 的反值，不恢复历史值。 */
    revertOnEnd: boolean;
  };
  /** 从指定槽位之后循环查找首位存活队员，包含最终回到原槽位。 */
  findNextAliveCharacterBySquadSlot: {
    slotIndex: ActionValueOperand;
    saveToContextKey: string;
  };
  /** 原生固定队伍槽位查询；空槽返回失败且保留原目标组。 */
  findCharacterBySquadSlot: {
    slotIndex: ActionValueOperand;
    saveToContextKey: string;
  };
  /** 原生元素编号写入黑板：热、电、寒冷、自然、物理依次为 0..4。 */
  storeCharacterTypeBySquadSlot: {
    slotIndex: ActionValueOperand;
    defaultValue: number;
    outputKey: string;
  };
  /** 读取首个角色目标的原生队伍槽位（从0开始），非队员返回失败。 */
  storeSquadSlot: {
    target: ActionTargetQuery;
    outputKey: string;
  };
  /** 读取首个角色目标的原生职业枚举编号并写入黑板。 */
  storeProfession: {
    target: ActionTargetQuery;
    outputKey: string;
  };
  /** 读取首个角色目标的原生属性编号（热、电、寒冷、自然、物理为0..4）。 */
  storeCharacterTypeCode: {
    target: ActionTargetQuery;
    outputKey: string;
  };
  storeCharacterTypeId: {
    /** 读取首个角色目标的原生类型字符串。 */
    target: 'caster' | 'buffOwner' | 'buffSource' | 'currentTarget' | 'enemy';
    outputKey: string;
  };
  storeCurrentTimelineFrame: {
    /** 把 Owner AbilitySystem 当前技能的局部整数执行帧写入动作黑板。 */
    outputKey: string;
  };
  /** 读取当前 spGained 语义事件，分别保存原生 Value 与 RealDelta。 */
  storeEventSpGainAmount: {
    /** 效率结算后、共享技力上限截断前的 OnObtainAtb.Value。 */
    outputKey?: string;
    /** 共享技力实际变化量 OnObtainAtb.RealDelta。 */
    realDeltaOutputKey?: string;
  };
  /** 从当前成功治疗事件保存修正后请求值和生命账本实际变化值。 */
  storeEventHealValues: {
    /** 保存修正后请求治疗值的动作黑板键。 */
    finalHealOutputKey?: string;
    /** 保存生命账本实际增加值的动作黑板键。 */
    realHealOutputKey?: string;
  };
  /** SaveDamageContext：读取当前伤害事件；没有对应上下文时写入零。 */
  storeEventDamageValue: {
    value: 'final' | 'real' | 'overflow';
    outputKey: string;
  };
  /** 先解析目标；新增值读取147事件，当前值读取目标实时有限护盾。缺目标/事件成功不写。 */
  storeShieldValue: {
    /** 按原生通用查询取得首个目标；空目标成功且不写入。 */
    target: ActionTargetQuery;
    /** 读取本次新增护盾值或当前剩余护盾值。 */
    value: 'gained' | 'current';
    /** 保存结果的动作黑板键。 */
    outputKey: string;
  };
  /** 修改当前动作黑板中的一个数值。 */
  modifyActionValue: {
    /** 要修改的动作黑板键。 */
    key: string;
    /** 对旧值执行的运算。 */
    operation: ActionValueOperation;
    /** 运算输入值。 */
    value: ActionValueOperand;
  };
  /** 执行时从左闭右开的整数范围取样并写入动作黑板；端点按原生容差向上取整。 */
  storeRandomInteger: {
    /** 保存随机结果的动作黑板键。 */
    key: string;
    /** 包含的下界。 */
    minimum: ActionValueOperand;
    /** 不包含的上界。 */
    maximum: ActionValueOperand;
  };
  /** 计算两个动作黑板操作数，并将单精度结果写入当前技能实例。 */
  calculateActionValue: {
    /** 保存结果的动作黑板键。 */
    key: string;
    /** 对左右值执行的运算。 */
    operation: ActionValueCalculationOperation;
    /** 左操作数。 */
    left: ActionValueOperand;
    /** 右操作数。 */
    right: ActionValueOperand;
  };
  /** 按原生 StoreAttributeValue 语义读取首目标的动态非转化属性。 */
  storeSourceAttributeValue: {
    /** 查询首目标；旧定义省略时沿用 Buff 来源或施术干员。空查询不写入。 */
    target?: ActionTargetQuery;
    /** 读取指定属性、主属性、副属性或全部四维。 */
    attribute:
      | {
          /** 读取指定名称的属性。 */
          kind: 'specific';
          /** 原生属性名称。 */
          key: string;
        }
      | {
          /** 读取来源对象的主属性、副属性或全部四维。 */
          kind: 'main' | 'secondary' | 'all';
        };
    /** 读取装备后阶段还是最终阶段的非换算属性。 */
    stage: 'armedNonConverted' | 'finalNonConverted';
    /** 是否先对属性值向下取整。 */
    useFloor: boolean;
    /** 属性值先除以此数。 */
    divisor: ActionValueOperand;
    /** 除法后乘以此数。 */
    multiplier: ActionValueOperand;
    /** 最后加入的基础值。 */
    base: ActionValueOperand;
    /** 保存结果的动作黑板键。 */
    targetKey: string;
  };
  /** 按原生 StoreEntityProperty 读取当前动作所有者的战斗生命/失衡账本。 */
  storeEntityPropertyValue: {
    /** 读取动作所有者，或查询结果的首个目标；空查询不写入。 */
    target: 'actionOwner' | ActionTargetQuery;
    /** 要读取的生命或失衡账本字段。 */
    property: 'currentHealth' | 'maxHealth' | 'currentPoise';
    /** 是否先对读取值向下取整。 */
    useFloor: boolean;
    /** 读取值先除以此数。 */
    divisor: ActionValueOperand;
    /** 除法后乘以此数。 */
    multiplier: ActionValueOperand;
    /** 最后加入的基础值。 */
    base: ActionValueOperand;
    /** 保存结果的动作黑板键。 */
    targetKey: string;
  };
  /** 在动作寿命内为当前动作所有者注册生命下限；动作结束时移除同一原生句柄。 */
  setHealthFloor: {
    /** 当前只为动作所有者设置生命下限。 */
    target: 'actionOwner';
    /** 使用绝对生命值或最大生命比例。 */
    mode: 'absolute' | 'maxHealthRatio';
    /** 生命下限数值或比例。 */
    value: ActionValueOperand;
  };
  /** 在动作寿命内覆盖目标的原生 Raw 属性；结束时按句柄撤销，仍应用属性修正器。 */
  overrideRawAttributes: {
    /** 采用原生通用目标查询。 */
    targets: ActionTargetQuery;
    /** 按原生条目顺序注册的属性覆盖。 */
    attributes: readonly {
      /** 原生 AttributeType 名称。 */
      attribute: string;
      /** 执行时读取的覆盖值。 */
      value: ActionValueOperand;
    }[];
  };
  /** 原生 ObtainCostAction：在执行点读取数值并增减战斗资源。 */
  changeResource: {
    /** 要增减的资源。 */
    resource: CombatResource;
    /** 正数增加、负数减少的资源量。 */
    amount: LevelValues | ActionValueOperand;
    /** 原生 ObtainCostAction 在资源效率链之前乘到 amount 上；省略时为 1。 */
    coefficient?: LevelValues | ActionValueOperand;
    /** 取首个对象作为资源获取来源。 */
    source: ActionTargetQuery;
    /** 每个接收对象分别执行一次资源获取。 */
    targets: ActionTargetQuery;
    /** 仅对正向技力变化有效；省略时按普通获得处理。 */
    spGainKind?: SpGainKind;
    /** 正向技力变化来自普攻、重击、技能或默认来源。 */
    spGainSource?: SpGainSource;
    /** 终结技能量专用：按最大能量的比例解释倍率链结果。 */
    isPercentValue?: boolean;
    /** 终结技能量专用：正向回复携带的许可标签。 */
    ultimateRecoveryTag?: GameplayTag;
    /** 终结技能量专用：跳过目标自身的回能效率。 */
    ignoreUltimateEnergyGainMultiplier?: boolean;
    /** 原生 atbOnlyMainChar；仅限制技力获取，终结技能量不受此开关影响。 */
    onlyMainOperator?: boolean;
  };
  /** 返还 PlayerController 持有的全队共享闪避体力。 */
  recoverDashEnergy: {
    /** 返还的闪避份数；原生极限闪避公共监听器当前配置为 0.5。 */
    amount: ActionValueOperand;
    /** 已进入透支时，是否允许本次返还同时解除透支。 */
    canRecoverWhenOverdraft: boolean;
  };
  /** 记录一次极限闪避成功，并发布原生 OnPerfectDodge 能力事件。 */
  recordPerfectDodge: Record<string, never>;
  /** 按本次技能费用为全队生成终结技能量。 */
  gainSquadUltimateEnergyFromSkillCost: {
    /** 技能费用换算为全队终结技能量的系数。 */
    coefficient: LevelValues;
  };
  /** 读取被处决目标配置，以动作倍率生成共享技力。 */
  gainFinisherSp: {
    /** 取查询首项作为来源；没有有效实体时失败。 */
    source: ActionTargetQuery;
    /** 只读取首目标的敌人属性模板；无模板时失败，不读取倍率。 */
    target: ActionTargetQuery;
    /** 处决技力获取系数。 */
    factor: ActionValueOperand;
  };
  /** 在所在调度区间内持续检查条件，首次通过时把宿主局部时间轴推进到目的帧。 */
  jumpTimeline: {
    /** 条件成立时跳到的宿主局部帧。 */
    destinationFrame: number;
  };
  /**
   * 原生 AllowNextSkillAction 到达当前有序连段的下一技能窗口。
   * 生成器保留此事实，使条件分支实际执行时决定技能块边界。
   */
  reachSkillOperableBoundary: {
    /** 此窗口允许接续的原生 Skill ID。 */
    skillIds: readonly string[];
  };
  /** 把当前技能的本次施放标为可由 Dash 输入打断。 */
  markCurrentSkillCanDash: Record<string, never>;
  /** 标记执行该动作的技能施放可中断，对应原生 MarkCanInterrupt。 */
  markCurrentSkillCanInterrupt: Record<string, never>;
  /** 执行条件检查；失败时由所属序列停止后续动作。 */
  checkCondition: { condition: CombatCondition };
  /** 原生 NotNextCheckAction：反转下一个动作的返回值。 */
  invertNextResult: Record<string, never>;
  /** 原生 IfElseAction；条件是即时执行的动作序列。 */
  ifElse: { alwaysNext: boolean };
  /** 原生 OrConditionAction，依次即时执行条件序列，首个成功时停止。 */
  anyCondition: Record<string, never>;
  /** 按条件选择真假分支。 */
  conditional: {
    /** 决定执行哪个分支的条件。 */
    condition: CombatCondition;
    /** 原生条件动作通过时无论分支结果如何都允许外层序列继续。 */
    alwaysNext?: boolean;
  };
  /** 原生 Switch：choice 求值一次，与各候选按 float32 差值容差 1e-5f 顺序匹配。 */
  switch: {
    /** 只求值一次的候选匹配值。 */
    choice: ActionValueOperand;
    /** 只覆盖本步骤的返回值，不取消选中序列内部的短路；无匹配时直接返回此值。 */
    alwaysNext: boolean;
  };
  /** DoOnceAction：每个动作实例只即时执行一次子序列，普通复位后可再次执行。 */
  once: {
    /** 延时 Buff 首次调用用此组恢复创建时的输入并返回正文结果，再次执行返回 false。 */
    delayedTriggerInputKey?: string;
  };
  /** 在承载调度区间内逐 Tick 驱动 body；保留原生周期动作的扫描与目标门槛。 */
  repeatEachTick: {
    /** 原生 Channeling 动作的逐帧和按目标重复设置。 */
    nativeChanneling?: {
      /** ChannelingActionV2 补齐已到期的轮次；普通版本每 Tick 至多一轮。 */
      catchUpMissedTicks: boolean;
      /** 每轮重新解析的目标；Target 使用动作启动时捕获的输入。 */
      target: ActionTargetQuery;
      /** 是否每个模拟帧执行。 */
      executeEachFrame: boolean;
      /** 整体触发间隔秒数。 */
      triggerIntervalSeconds: number;
      /** 每个目标最多触发次数。 */
      maxCountPerTarget: number;
      /** 同一目标再次触发前等待的秒数。 */
      targetTriggerIntervalSeconds: number;
    };
    /** 1.4.4 TickIntervalAction：首次即时执行，之后按单精度累计周期推进。 */
    /** ExecuteInterval：立即执行一次，保留子序列到下次执行或宿主结束，不向子序列传递 Tick。 */
    nativeExecuteInterval?: {
      executeEachFrame: boolean;
      intervalSeconds: number;
    };
    /** V2 周期动作：首次 Tick 执行，按次数限制并在达到总时长后补齐。 */
    nativeTickIntervalV2?: {
      executeEachFrame: boolean;
      intervalSeconds: number;
      totalTickCount: number;
      totalDurationSeconds: number;
    };
    nativeTickInterval?: {
      /** 是否每个模拟帧执行。 */
      executeEachFrame: boolean;
      /** 两次触发之间的秒数。 */
      intervalSeconds: number;
    };
  };
  /** 发射一个独立投射物；所有事件回调共享这一个对象的寿命和实体黑板。 */
  launchProjectile: {
    /** 投射物模板自身的阵营；不根据发射者推断。 */
    faction?: CombatFaction;
    schedule?: ProjectileLaunchSchedule<number | ActionValueOperand>;
    /** 投射物资源身份；回调时刻由时间表决定。 */
    projectileId: string;
    /** 发射时解析的碰撞白名单；空间点不具备可命中的实体身份。 */
    onlyHitTargets?: ActionTargetQuery;
    /** 每个逻辑目标各发射一枚。省略时发射一枚。 */
    targets?: { kind: 'context'; contextKey: string };
    /** 发射点集合；先遍历发射点，再逐目标发射。省略时使用单个已证明的发射点。 */
    emitters?: { kind: 'context'; contextKey: string };
    /** 发射时复制动作黑板的 direct 值，供本投射物回调使用。 */
    inheritActionBlackboard: boolean;
    /** 发射时求值一次，再写入投射物实体黑板。 */
    entityAssignments?: Readonly<Record<string, ActionValueOperand>>;
    /** 投射物归属动作来源（默认）或动作宿主；Buff 的二者可能不同。 */
    source?: 'actionSource' | 'actionOwner';
    /** 订阅发射来源的时间倍率和忽略全局缩放开关，直到投射物回收。 */
    syncTimeScale?: boolean;
    /** 结束后的回收等待，取所有启用回调的最大技能时长。 */
    recycleDelaySeconds?: number;
    /** 发射时载入的投射物实体黑板初值。 */
    entityInitialValues?: Readonly<Record<string, number>>;
    /** 显式目标或碰撞筛选；未指定角色时按该次命中事件选取目标。 */
    hit?: {
      target?: 'controlledOperator' | 'allOperators' | 'currentTarget';
      hitTagFilter?: { tagQueryType: GameplayTagQueryType; tags: readonly GameplayTag[] };
    };
  };
  /** 为当前干员开启固定五秒的连携候选；下一段技能身份随候选进入场景级队列。 */
  openComboWindow:
    | {
        /** 候选中直接保存的下一技能键。 */
        nextSkillKey: string;
      }
    /** TriggerComboSkillAction 读取 owner 当前 ComboSkill 槽，不携带静态技能 ID。 */
    | {
        /** 运行时从当前连携技能槽取得下一技能。 */
        nextSkillKeyFromSlot: 'comboSkill';
        /** 原生 owner 查询的首个角色；新转换必须显式保留。 */
        owner?: ActionTargetQuery;
        /** 本次候选的输入目标；当前单目标执行模型要求恰有一个结果。 */
        target?: ActionTargetQuery;
        /** needTrigger=true 时保存的触发目标；缺省时不执行触发目标查询。 */
        trigger?: ActionTargetQuery;
        /** 原生 owner 为 Context 时取该组首个角色；省略时为当前执行干员。 */
        ownerContextKey?: string;
      };
  /** 原生 PlayAnimationAction：保留计时与结束回调，动画播放不参与模拟。 */
  playAnimation: {
    /** 原生动画持续秒数；仅用于结束回调计时。 */
    durationSeconds: number;
    /** 原生提前混出秒数。 */
    blendOutSeconds: number;
    /** 提前结束时是否跳过回调。 */
    executeOnNormalEndOnly: boolean;
  };
  /** 原生 ShowComboRingQte：在当前连携剩余时间上登记提示段与有效输入段。 */
  showComboRingQte: {
    /** 提示出现但尚不可输入的秒数。 */
    earlyDurationSeconds: ActionValueOperand;
    /** 可以成功触发连携的秒数。 */
    activeDurationSeconds: ActionValueOperand;
  };
  /** 切换原生技能槽后续选择的技能；当前已启动的释放不受影响。 */
  changeSkillSlot: {
    /** 原生槽位键，不是技能库展示组。 */
    skillSlotKey: string;
    /** 换入的技能键。 */
    targetSkillKey: string;
    /** 原生 ChangeSkillAction 在切换前把当前形态的归一化冷却进度传给目标形态。 */
    inheritOriginSkillCooldownProgress?: boolean;
    /** 省略时为旧的显式一次换槽；原生 ChangeSkillAction 必须声明句柄寿命。 */
    lifetime?: 'infinite' | 'finishByAction' | 'specificTime';
    /** 限时替换在执行时读取，按全局缩放时间计时，不随动作结束撤销。 */
    durationSeconds?: ActionValueOperand;
    /** 原生指定还原技能；省略时由运行时快照替换前槽位。 */
    revertedSkillKey?: string;
  };
  /** 动作有效期间覆盖普攻命令；按技能或 Buff 优先级登记，结束时只移除本次注册。 */
  overrideBasicAttackMapping: {
    /** 原生映射优先级；省略为 Buff，技能动作使用 Skill。 */
    priority?: 'skill';
    /** 新请求的缓存时长（秒）；省略时取原生命令的缓存配置。 */
    cacheTimeSeconds?: ActionValueOperand;
    /** 撤销映射时清除由该映射创建的待执行请求；默认开启。 */
    cacheEndByAction?: boolean;
    /** 撤销映射时清除普攻接续目标；默认关闭。 */
    clearOffsetTargetSkillIdOnEnd?: boolean;
    /** 按原生配置顺序登记、共用上述策略的普攻技能。 */
    skillIds: readonly string[];
  };
  /** 动作有效期间覆盖当前干员可连续执行的 Dash 次数；负数表示无限。 */
  overrideMultiDashLimit: {
    /** 原生 OverrideMultiDashLimit 的 dashCount，可读取动作黑板。 */
    dashCount: ActionValueOperand;
  };
  /** SwitchModeAction：只改变后续玩家操作的原生路由，结束时恢复同层上一模式。 */
  changePlayerActionMode: {
    /** 要启用的模式 ID。 */
    modeId: string;
    /** 当前只支持随动作结束而恢复的模式切换。 */
    lifetime: 'finishByAction';
  };
  /** ChangeSkillType：原地改写既有技能实例的原生分类，不替换技能槽。 */
  changeNativeSkillType: {
    /** 要修改的技能键。 */
    targetSkillKey: string;
    /** 新的原生技能类型。 */
    nativeSkillType: NativeSkillType;
  };
  /** 原生 CountShieldUIAction：更新次数盾显示，不改变实际免伤或扣次数规则。 */
  setCountShieldUi: {
    /** 要显示次数盾的能力系统目标。 */
    target: ActionTargetQuery;
    /** 移除次数盾显示。 */
    remove: boolean;
    /** 次数上限。 */
    maximum: ActionValueOperand;
    /** 剩余次数。 */
    current: ActionValueOperand;
  };
  /** 原生 NotifyCharPassiveUIAction：更新角色专属 HUD 数值，不修改伤害状态。 */
  setCharacterPassiveUiValue: {
    /** 查询首个能力系统目标；空查询不写入。 */
    target: ActionTargetQuery;
    /** 写入 HUD 的数值。 */
    value: ActionValueOperand;
  };
  /** Buff 有效期内把其来源施法身份注册为后续普通攻击的施法身份。 */
  inheritSkillCastInfoForBasicAttack: Record<string, never>;
  /** 原生持续瞄准注册；结束时撤销注册，标记由瞄准系统统一维护。 */
  startTyphoeaArchery: {
    targetCount: ActionValueOperand;
    markBuffId: string;
    priorityTags: readonly GameplayTag[];
    priorityTagQueryType: GameplayTagQueryType;
  };
  /**
   * 在所在调度项的有效区间内监听战斗事件。
   * 调度项开始时注册，结束或技能中断时注销；响应序列在事件派发过程中同步执行。
   */
  listenForCombatEvents: {
    /** 当前区间内注册的事件响应。 */
    responses: readonly CombatEventResponseDefinition[];
  };
  /** 原生 AddTagAction：给查询到的实体添加标签，动作结束时仅撤销本次添加的计数。 */
  addEntityTags: {
    targets: ActionTargetQuery;
    tags: readonly GameplayTag[];
  };
  /** 原生 TagQueryListenerAction：监听动作宿主的标签查询结果变化。 */
  listenForTagQuery: {
    tags: readonly GameplayTag[];
    tagQueryType: GameplayTagQueryType;
    executeOnMatch: boolean;
    /** 回调沿用注册时的动作输入目标。 */
    sequence: ActionGraphReference;
  };
}

/** `CombatStepParameters` 中全部动作种类，供编译、校验和运行时分派使用。 */
export const COMBAT_STEP_KINDS = [
  'physicsCast',
  'copyContextTargets',
  'findTargets',
  'mergeContextTargets',
  'findCharacterTeamTargets',
  'createSpatialPointTargets',
  'blowOffEnemy',
  'exitControlledState',
  'pushBack',
  'pull',
  'saveTargetDistance',
  'findOwnerSpawnedAbilityEntities',
  'pickContextTarget',
  'saveTransferredSource',
  'forEachContextTarget',
  'setAbilityEntityRemainingDuration',
  'setAbilityEntityTarget',
  'finishOwner',
  'interruptCurrentSkill',
  'startCurrentAbilityEntityChildSkillById',
  'spawnAbilityEntity',
  'triggerCharacterInflictionEvent',
  'applyCharacterInfliction',
  'applyElementalInfliction',
  'forceSpellStatus',
  'triggerSpellBurst',
  'triggerBuffConsumeEvent',
  'triggerCustomAbilityEvent',
  'castSkillDuringAction',
  'applyPhysicalInfliction',
  'dealDamage',
  'dealStagger',
  'heal',
  'recoverPoise',
  'aura',
  'applyBuff',
  'createGlobalBuff',
  'finishParentGlobalBuff',
  'finishGlobalBuffsById',
  'readSkillSettingData',
  'readBuffBlackboard',
  'readEventBuffBlackboard',
  'storeCollectedBuffValue',
  'modifyCollectedBuffValue',
  'readBuffRemainingDuration',
  'setBuffRemainingDuration',
  'saveDamageSkillCastId',
  'setCurrentBuffRemainingDuration',
  'refreshCurrentBuffAttributeModifiers',
  'skillAffix',
  'readBuffStackCount',
  'dispelBuffs',
  'finishBuffsByTag',
  'finishBuffsById',
  'finishCurrentBuff',
  'setCurrentBuffTimePaused',
  'igniteBuffs',
  'adjustSkillCooldown',
  'holdBuffsById',
  'inheritBuffById',
  'disableNormalSkill',
  'boneAttach',
  'limitMovementGait',
  'queueComboLock',
  'restrictUltimateEnergyRecovery',
  'createTimedMarker',
  'setGlobalCooldown',
  'startTimeDilation',
  'startUltimateTimeDilation',
  'changeOriginSkillToEventContextSkill',
  'terminateAddingBuff',
  'hideUi',
  'setIgnoreGlobalTimeScale',
  'findNextAliveCharacterBySquadSlot',
  'findCharacterBySquadSlot',
  'storeCharacterTypeBySquadSlot',
  'storeSquadSlot',
  'storeProfession',
  'storeCharacterTypeCode',
  'storeCharacterTypeId',
  'storeCurrentTimelineFrame',
  'storeEventSpGainAmount',
  'storeEventHealValues',
  'storeEventDamageValue',
  'storeShieldValue',
  'modifyActionValue',
  'storeRandomInteger',
  'calculateActionValue',
  'storeSourceAttributeValue',
  'storeEntityPropertyValue',
  'setHealthFloor',
  'overrideRawAttributes',
  'changeResource',
  'recoverDashEnergy',
  'recordPerfectDodge',
  'gainSquadUltimateEnergyFromSkillCost',
  'gainFinisherSp',
  'jumpTimeline',
  'reachSkillOperableBoundary',
  'markCurrentSkillCanDash',
  'markCurrentSkillCanInterrupt',
  'conditional',
  'checkCondition',
  'invertNextResult',
  'ifElse',
  'anyCondition',
  'switch',
  'once',
  'repeatEachTick',
  'launchProjectile',
  'openComboWindow',
  'playAnimation',
  'showComboRingQte',
  'changeSkillSlot',
  'overrideBasicAttackMapping',
  'overrideMultiDashLimit',
  'changePlayerActionMode',
  'changeNativeSkillType',
  'setCountShieldUi',
  'setCharacterPassiveUiValue',
  'inheritSkillCastInfoForBasicAttack',
  'startTyphoeaArchery',
  'listenForCombatEvents',
  'listenForTagQuery',
  'addEntityTags',
] as const satisfies readonly (keyof CombatStepParameters)[];

/** 步骤按 kind 区分类型，编译和执行靠它精确分支。 */
export type CombatStepKind = (typeof COMBAT_STEP_KINDS)[number];

/** 单个动作步骤的公共字段，以及少数流程动作额外携带的子序列。 */
type CombatStepNode<K extends CombatStepKind> = {
  /** 仅当其他定义需要引用此步骤时提供。 */
  key?: string;
  /** 选择参数结构和执行器的动作种类。 */
  kind: K;
  /** 此动作种类对应的参数。 */
  parameters: Readonly<CombatStepParameters[K]>;
} & (K extends 'physicsCast'
  ? { whenHit: ActionGraphReference; whenMiss: ActionGraphReference }
  : K extends 'playAnimation'
    ? { onEnd: ActionGraphReference }
    : K extends 'showComboRingQte'
      ? { triggeredAction: ActionGraphReference }
      : K extends 'jumpTimeline'
        ? { condition: CombatCondition }
        : K extends 'anyCondition'
          ? { conditions: readonly CombatCondition[] }
          : K extends 'ifElse'
            ? {
                /** 消费布尔输入时求值；含行为的原生条件由 checkActionResult 显式转接。 */
                condition: CombatCondition;
                whenTrue: ActionGraphReference;
                whenFalse: ActionGraphReference;
              }
            : K extends 'conditional'
              ? {
                  /** 条件成立时执行。 */
                  whenTrue: ActionGraphReference;
                  /** 条件不成立时执行；省略时不执行额外步骤。 */
                  whenFalse?: ActionGraphReference;
                }
              : K extends 'switch'
                ? {
                    /** 按顺序尝试匹配的候选分支。 */
                    options: readonly ActionSwitchOptionDefinition[];
                  }
                : K extends 'setHealthFloor'
                  ? {
                      /** 注册生命下限后同步执行；不继承事件上下文。 */ afterSet?: ActionGraphReference;
                    }
                  : K extends 'once'
                    ? {
                        /** 在此一次性作用域中执行的子序列。 */
                        body: ActionGraphReference;
                      }
                    : K extends 'repeatEachTick'
                      ? {
                          /** 每次触发时执行的序列。 */
                          body: ActionGraphReference;
                        }
                      : K extends 'launchProjectile'
                        ? {
                            /** 每项都是完整的原生回调技能，不并入发射技能的时间轴。 */
                            callbacks: readonly {
                              event: ProjectileCallbackEvent;
                              /** 内嵌首次定义；递归调用按 ID 引用外层回调技能，运行实例仍各自独立。 */
                              skill:
                                AbilityEntityChildSkillDefinition | { readonly $skill: string };
                            }[];
                          }
                        : K extends 'aura'
                          ? {
                              /** 区域 Buff 安装后的原生进入回调。 */
                              onEnter: ActionGraphReference;
                              /** 区域 Buff 回收后的原生退出回调；Target 为离开对象。 */
                              onExit: ActionGraphReference;
                            }
                          : K extends 'forEachContextTarget'
                            ? {
                                /** 对每个目标执行的序列。 */
                                body: ActionGraphReference;
                              }
                            : {});

/** 干员定义中可执行、按 `kind` 精确区分的一项步骤。 */
export type CombatStepDefinition = CombatStepForKind<CombatStepKind>;

/** 指定一个或多个 `kind` 后，保持动作种类、参数和子序列字段对应的步骤类型。 */
export type CombatStepForKind<K extends CombatStepKind> = {
  [Kind in K]: CombatStepNode<Kind>;
}[K];

/** 候选值是标签而非索引；允许重复，首个匹配获胜。空分支也是有效候选，不得删除。 */
export interface ActionSwitchOptionDefinition {
  /** 与 `switch.choice` 比较的候选值。 */
  readonly value: ActionValueOperand;
  /** 此候选首先匹配时执行的序列。 */
  readonly sequence: ActionGraphReference;
}

/** 相对技能释放帧调度的点事件或持续序列。 */
export interface ScheduledSequenceDefinition {
  /** 相对宿主开始时刻的起始帧。 */
  startFrame: number;
  /** 仅有状态动作需要；到达该帧时对已经开始的序列调用结束生命周期。 */
  endFrame?: number;
  /** 到达起始帧时执行或启动的动作序列。 */
  sequence: ActionGraphReference;
}

/** 技能临时监听器对一类战斗事件的同步响应。 */
export interface CombatEventResponseDefinition {
  /** 响应在当前监听器中的唯一名称。 */
  key: string;
  /** 要监听的战斗事件及其筛选参数。 */
  event: CombatEventTrigger;
  /** 常驻数据动作显式使用 dataAction；技能区间监听器缺省为 skill。 */
  phase?: 'dataAction' | 'skill';
  /** 仅 dataAction 相位使用，数值越大越先执行。 */
  priority?: number;
  /** 事件发生后还需满足的条件。 */
  condition?: CombatCondition;
  /** 条件成立时同步执行的动作序列。 */
  sequence: ActionGraphReference;
}

/**
 * 技能和养成效果可以监听的语义战斗事件。
 * 事件身份不包含复杂筛选逻辑，额外限制应由条件树表达。
 */
/** 已迁入直接原生订阅的身份；能力机制由公共分发器实现，此处只维护迁移准入。 */
export const DIRECT_COMBAT_EVENT_TRIGGER_EVENTS = [
  'afterKillEntity',
  'beforeTakeDamage',
  'beforeAddedBuffBeforeImmune',
  'beforeOutputBuffBeforeImmune',
  'beforeAddedBuff',
  'addedBuff',
  'outputBuff',
] as const satisfies readonly AbilityEvent[];

/** 技能和养成效果可以监听的一种语义战斗事件。 */
export type CombatEventTrigger =
  | {
      /** 直接监听能力系统事件。 */
      kind: 'abilityEvent';
      /** 允许直接订阅的能力事件。 */
      event: (typeof DIRECT_COMBAT_EVENT_TRIGGER_EVENTS)[number];
    }
  /** 监听该事件的干员受到命中。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'operatorHit';
    }
  /** 干员施加或接受治疗。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'operatorHealed';
      /** source 监听施加治疗，target 监听接受治疗。省略时按 target 处理。 */
      role?: 'source' | 'target';
    }
  /** 监听该事件的干员获得 Buff。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'buffApplied';
    }
  /** 监听该事件的干员成功施加 Buff。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'buffOutput';
    }
  /** 干员消耗 Buff 时触发，可按 Buff ID 筛选。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'buffConsumed';
      /** 任一匹配即可触发的 Buff ID。 */
      buffIds?: readonly string[];
    }
  /** 成功输出倒地。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'knockDownOutput';
    }
  /** 获得技力；可按来源和正常获取或返还筛选。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'spGained';
      /** 只监听指定的技力来源。 */
      source?: SpGainSource;
      /** 只监听正常获取或返还。 */
      gainKind?: SpGainKind;
    }
  /** 指定范围内的伤害命中携带某个标签。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'damageTagHit';
      /** 要匹配的伤害标签。 */
      tag: DamageTag;
      /** 检查当前干员还是全队来源。 */
      scope: SkillTriggerScope;
    }
  | {
      /** 指定范围内成功施加一种元素附着。 */
      kind: 'elementalInflictionApplied';
      /** 任一匹配即可成立的元素。 */
      elements: DamageElement | readonly DamageElement[];
      /** 检查当前干员还是全队来源。 */
      scope: SkillTriggerScope;
    }
  | {
      /** 指定范围内成功施加一种物理异常。 */
      kind: 'physicalInflictionApplied';
      /** 任一匹配即可成立的物理异常。 */
      types: PhysicalInflictionType | readonly PhysicalInflictionType[];
      /** 检查当前干员还是全队来源。 */
      scope: SkillTriggerScope;
    }
  /** 指定技能在相应范围内命中。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'skillHit';
      /** 要匹配的执行技能。 */
      skillKey: string;
      /** 检查当前干员还是全队来源。 */
      scope: SkillTriggerScope;
    }
  /** 指定范围内的干员击败敌人。 */
  | {
      /** 触发器种类判别值。 */
      kind: 'enemyDefeated';
      /** 检查当前干员还是全队来源。 */
      scope: SkillTriggerScope;
    };

/** 技能、Buff 与配装事件监听共用的语义触发器词表。 */
export const COMBAT_EVENT_TRIGGER_KINDS = [
  'abilityEvent',
  'operatorHit',
  'operatorHealed',
  'buffApplied',
  'buffOutput',
  'buffConsumed',
  'knockDownOutput',
  'spGained',
  'damageTagHit',
  'elementalInflictionApplied',
  'physicalInflictionApplied',
  'skillHit',
  'enemyDefeated',
] as const satisfies readonly CombatEventTrigger['kind'][];

/** 一个技能在战斗事件发生后调度的条件化行为。 */
export interface CombatEventHandlerDefinition {
  /** 事件响应在当前技能中的唯一名称。 */
  key: string;
  /** 要监听的战斗事件及其筛选参数。 */
  event: CombatEventTrigger;
  /** 事件发生后还需满足的条件。 */
  condition?: CombatCondition;
  /** 相对事件时刻调度的动作序列。 */
  scheduledSequences: readonly ScheduledSequenceDefinition[];
}

/** 发射时绑定的回调目标与标签过滤，不推导碰撞次数或时间。 */
export type ProjectileHitParameters = NonNullable<CombatStepParameters['launchProjectile']['hit']>;
