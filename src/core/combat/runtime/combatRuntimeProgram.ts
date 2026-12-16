/** 场景编译结果与模拟输入规则。这里的定义不持有本场战斗的 Buff、事件监听或动作执行器。 */
import type {
  CompiledComboSkillConditionProgram,
  CompiledOperatorInitializationProgram,
  CompiledOperatorPassiveProgram,
  CompiledOperatorUpgradeEventProgram,
  CompiledSkillCooldownProgram,
  CompiledSkillProgram,
  CompiledSkillSlotGroup,
  ResolvedAbilityEntityDefinition,
  ResolvedSkillBuffDefinition,
} from '../../compiler/combatProgram';
import type { CompiledEquipmentContribution } from '../../compiler/compileEquipment';
import type { ResolvedOperatorPanel } from '../../compiler/resolveOperatorPanel';
import type { ConsumableDefinition } from '../../game-data/consumableDefinition';
import type { EnemyRank } from '../../game-data/enemyRank';
import type {
  ComboSkillPriority,
  OperatorPlayerActionModeDefinition,
  OperatorPlayerActionRoutes,
} from '../../game-data/operatorDefinition';
import type { PlayerDamageDefenderSnapshot } from '../damage/playerActiveDamageInput';
import { skillStateKey } from '../skills/combatSkillPrograms';
import type { EnemyLifecycleProgram } from '../enemies/enemyLifecycle';
import type { EnemyTargetSelection } from '../enemies/enemyTargetSelection';
import type { CombatResourceSnapshot } from '../resources/combatResources';
import type { DashTimingProgram } from '../skills/operatorCenterStateRuntime';
import type { OperatorControlConfiguration } from '../skills/operatorControlRuntime';
import type { PlungingAttackMotionConfig } from '../skills/plungingAttackMotion';
import type { SkillButtonTiming } from '../skills/recordedSkillButtons';
import type {
  ScheduledConsumableUseInput,
  ScheduledDodgeInput,
  ScheduledExternalCombatEventInput,
  ScheduledSkillInput,
} from '../state/environmentState';
import type { CombatOperatorIdentity } from '../skills/skillRuntime';
import type { GameplayTagPredefine } from '../tags/gameplayTagPredefine';
import type { TimeDilationRuntimeConfig } from '../time/timeDilationRuntime';
import type { ContinuationPlan, SkillInputGroup } from './combatInputRuntime';

/** 一个干员按原生技能定义顺序进入运行时的完整程序。 */
export interface CombatOperatorProgram extends CombatOperatorIdentity {
  readonly pickups?: ReadonlyMap<string, { group: string; skillId: string; sequenceIndex: number }>;
  readonly plungingAttack?: {
    readonly startSkillId: string;
    readonly endSkillId: string;
    readonly startDurationSeconds: number;
    readonly endDurationSeconds: number;
    readonly downSpeed?: number;
  };
  readonly operatorId: string;
  readonly skills: readonly CompiledSkillProgram[];
  /** 时间轴施放身份与固定技能定义的显式绑定；定义本身不携带单次施放状态。 */
  readonly skillCasts?: readonly CombatSkillCastProgram[];
  /** 完整定义中的未放置技能；只供原生 CastSkill/换槽等内部路由启动。 */
  readonly definitionSkillPrograms?: readonly CompiledSkillProgram[];
  /** 中心 Dash 状态使用的隐藏技能与入场 Buff；不属于时间轴可放置技能目录。 */
  readonly dodgeProgram?: {
    readonly skillId: string;
    readonly dashBuffs: readonly {
      readonly buffId: string;
      readonly blackboard: Readonly<Record<string, number | string>>;
    }[];
  };
  /** 单独装配冷却而不加载全部技能时使用。完整场景直接从定义读取冷却。 */
  readonly skillCooldownPrograms?: readonly CompiledSkillCooldownProgram[];
  /** 与技能等级解耦的干员附属 Buff 蓝图；不含任何单次模拟实例状态。 */
  readonly buffDefinitions?: Readonly<Record<string, ResolvedSkillBuffDefinition>>;
  /** Buff 生命周期直接引用的、同样与技能等级解耦的能力实体闭包。 */
  readonly abilityEntityDefinitions?: Readonly<Record<string, ResolvedAbilityEntityDefinition>>;
  /** 原生技能槽的基础及替换成员；与技能库展示组、成员是否可见无关。 */
  readonly skillSlotGroups?: readonly CompiledSkillSlotGroup[];
  /** 四类语义动作的显式技能请求路由；运行时不得从技能库分组恢复。 */
  readonly playerActionRoutes?: OperatorPlayerActionRoutes;
  readonly playerActionModes?: readonly OperatorPlayerActionModeDefinition[];
  /** 构筑启用的养成初始化行为；在 Buff 生命周期装配后执行一次。 */
  readonly initializationPrograms?: readonly CompiledOperatorInitializationProgram[];
  /** 构筑启用的常驻被动；按声明顺序在战斗装配完成后启用一次。 */
  readonly passivePrograms?: readonly CompiledOperatorPassiveProgram[];
  /** 构筑启用的养成事件监听器；按养成声明顺序注册到数据动作阶段。 */
  readonly upgradeEventPrograms?: readonly CompiledOperatorUpgradeEventProgram[];
  /** 原生连携条件按干员注册，同一技能的多个技能块共用。 */
  readonly comboConditionPrograms?: readonly CompiledComboSkillConditionProgram[];
  /** 同一干员有多个连携目标时的原生选择策略。当前运行时保留该配置，尚未按此评分。 */
  readonly comboConditionPriority?: ComboSkillPriority;
  /** 已按当前构筑等级和装备者主副属性解析的静态装备贡献。 */
  readonly equipmentContributions?: readonly CompiledEquipmentContribution[];
  /** 场景编译入口提供的静态面板；底层运行时单元测试可按需省略。 */
  readonly panel?: ResolvedOperatorPanel;
  /** 已由场景编译器从静态构筑条件求值；运行时只负责在技能创建前安装。 */
  readonly initialEntityBlackboard?: Readonly<Record<string, number | string>>;
}

export interface CombatSkillCastProgram {
  readonly castId: string;
  readonly program: CompiledSkillProgram;
}

/**
 * 显式技能先于同名的完整定义。施放只覆盖自己的键，不改变固定定义和其他候选。
 * 初始化、伤害预检和恢复按相同顺序及身份选择程序。
 */
export function indexOperatorSkills(operator: CombatOperatorProgram) {
  const programs = new Map<
    string,
    { readonly program: CompiledSkillProgram; readonly castId?: string }
  >();
  const add = (program: CompiledSkillProgram, castId?: string) => {
    const key = skillStateKey(program.skillId, castId);
    if (programs.has(key))
      throw new Error(`duplicate combat skill program '${operator.operatorId}:${key}'`);
    programs.set(key, { program, castId });
  };
  for (const program of operator.skills) add(program);
  for (const program of operator.definitionSkillPrograms ?? []) {
    if (!programs.has(skillStateKey(program.skillId))) add(program);
  }
  for (const { program, castId } of operator.skillCasts ?? []) add(program, castId);
  return programs;
}

/** 敌人实例的静态输入，可编辑属性来自存档。 */
export interface CombatEnemyProgram {
  readonly birthBuffs?: {
    readonly definitions: Readonly<Record<string, ResolvedSkillBuffDefinition>>;
    readonly applications: readonly {
      readonly buffId: string;
      readonly blackboard: Readonly<Record<string, number>>;
    }[];
  };
  readonly id?: string;
  readonly lifecycle?: EnemyLifecycleProgram;
  readonly source:
    | { readonly kind: 'prefab'; readonly enemyId: string; readonly level: number }
    | {
        readonly kind: 'stage';
        readonly stageId: string;
        readonly enemyId: string;
        readonly templateId: string;
        readonly level: number;
      }
    | { readonly kind: 'custom'; readonly level: number };
  readonly rank: EnemyRank;
  readonly health: number;
  readonly superArmor: number;
  readonly defenderAttributes: PlayerDamageDefenderSnapshot;
  /** 节点阈值已进入运行时程序；节点 Buff 的执行仍待接入统一事件系统。 */
  readonly stagger: {
    readonly maximum: number;
    readonly knotThresholds: readonly number[];
    readonly knotBreakDurationFrames: number;
    readonly brokenDurationFrames: number;
    readonly finisherSpRecovery: number;
  };
}

export type EnemyPrograms = ReadonlyMap<string, CombatEnemyProgram>;

/** 首轨用于默认展示和汇总。技能目标按当前在场情况另行查询。 */
export function firstCombatEnemy(programs: EnemyPrograms): [string, CombatEnemyProgram] {
  const first = programs.entries().next();
  if (first.done) throw new Error('battle requires at least one enemy');
  return first.value;
}

/** 场景编译器提供的战斗输入。 */
export interface CombatRuntimeScenarioOptions {
  readonly enemyTargeting?: EnemyTargetSelection;
  readonly enemyAutomaticDeath?: boolean;
  readonly automaticPickup?: boolean;
  readonly resources: CombatResourceSnapshot;
  /** 按轨道顺序保存每名敌人的初始属性与生命周期。 */
  readonly enemyPrograms: EnemyPrograms;
  /** 顺序应来自已解析队伍/实体启动结果，装配器不会自行排序。 */
  readonly operators: readonly CombatOperatorProgram[];
  /** 空队时由主敌人承载场景开场动作，不需要构造临时干员。 */
  readonly sceneInitialization?: {
    readonly programs: readonly CompiledOperatorInitializationProgram[];
    readonly buffDefinitions: Readonly<Record<string, ResolvedSkillBuffDefinition>>;
  };
  /** 完整队伍槽位数量，包含未配置干员的空槽。 */
  readonly squadSlotCount?: number;
  /** 当前版本可主动使用的物品目录；物品输入只引用稳定 ID。 */
  readonly consumables?: readonly ConsumableDefinition[];
  readonly consumableUses?: readonly ScheduledConsumableUseInput[];
  readonly dodgeInputs?: readonly ScheduledDodgeInput[];
  readonly inputs?: readonly ScheduledSkillInput[];
  /** 正式连续组由锚点启动，其余成员按实际块边界逐段开始。 */
  readonly skillInputGroups?: readonly SkillInputGroup[];
  /** 时间轴显式输入的受击事实；不执行敌方伤害或生命扣减。 */
  readonly externalEvents?: readonly ScheduledExternalCombatEventInput[];
  /** 场景的初始主控、自动切换规则与手动切人排程；不是切面状态。 */
  readonly operatorControl?: OperatorControlConfiguration;
  /** 独立运行环境的控制查询；场景模拟使用 operatorControl 和运行时当前身份。 */
  readonly isOperatorControlled?: (operatorId: string, frame: number) => boolean;
}

/** 可以跨切面复用的模拟设置与输入规则。 */
export interface CombatRuntimeInputRules {
  /** 准备期从负帧开始；省略时保持独立运行时原有的第 0 帧起点。 */
  readonly initialFrame?: number;
  /** 缺省表示场景不启用时间膨胀；存在相关技能步骤时必须配置。 */
  readonly timeDilation?: {
    readonly config: TimeDilationRuntimeConfig;
  };
  /** 仅临时放置规划启用，不修改项目中的持久连续组。 */
  readonly continuationPlan?: ContinuationPlan;
  readonly attackCacheSeconds?: { normal: number; dash: number; perfectDodge: number };
  readonly controlSwitchCooldownSeconds?: number;
  readonly skillButtonTiming?: SkillButtonTiming;
  readonly normalSkillCacheSeconds?: number;
  readonly plungingAttackMotion?: Omit<PlungingAttackMotionConfig, 'startDurationSeconds'> & {
    readonly jumpOffsetFrames: number;
  };
  /** 原生连携候选等待时长，单位为秒。 */
  readonly comboSkillPendingInterval: number;
  /** 同帧连携的角色优先级；不影响战斗宿主的启动及推进顺序。 */
  readonly comboSkillOrder?: readonly string[];
  /** BattleCommandMappingConfig 的三项原生 Dash 计时；存在闪避输入时必须提供。 */
  readonly dashTiming?: DashTimingProgram;
  readonly skillAvailabilityTags?: GameplayTagPredefine;
}

/** 各分支共用的战斗输入。干员的运行时容器与依赖当前分支的查询由环境另行提供。 */
export interface CombatRuntimeProgram
  extends Omit<CombatRuntimeScenarioOptions, 'isOperatorControlled'>, CombatRuntimeInputRules {}
