/** 场景编译结果与模拟输入规则。这里的定义不持有本场战斗的 Buff、事件监听或动作执行器。 */
import type {
  CompiledComboSkillConditionProgram,
  CompiledInitializationProgram,
  CompiledOperatorPassiveProgram,
  CompiledOperatorUpgradeEventProgram,
  CompiledSkillProgram,
  CompiledSkillSlotGroup,
  ResolvedSkillBuffDefinition,
} from './combatProgram';
import type { CompiledEquipmentAbility } from './compileEquipment';
import type { ResolvedOperatorPanel } from './resolveOperatorPanel';
import type { ConsumableDefinition } from '../game-data/consumableDefinition';
import type { EnemyRank } from '../game-data/enemyRank';
import type {
  DamageElement,
  OperatorRole,
  OperatorWeaponType,
  OperatorPlayerActionModeDefinition,
  OperatorPlayerActionRoutes,
} from '../game-data/operatorDefinition';
import type { PlayerDamageDefenderSnapshot } from '../combat/damage/playerActiveDamageInput';
import type { EnemyLifecycleProgram } from '../combat/enemies/enemyLifecycle';
import type { EnemyTargetSelection } from '../combat/enemies/enemyTargetSelection';
import type { CombatResourceSnapshot } from '../combat/resources/combatResources';
import type {
  SkillInputGroup,
  ScheduledConsumableUseInput,
  ScheduledDodgeInput,
  ScheduledExternalCombatEventInput,
  ScheduledSkillInput,
} from '../combat/inputs/combatInputs';

/** 时间轴与养成提供的静态程序。装备和场景在队伍装配时接入。 */
export interface CompiledOperatorTimeline {
  readonly operatorRole: OperatorRole;
  readonly pickups?: ReadonlyMap<string, { group: string; skillId: string; sequenceIndex: number }>;
  readonly plungingAttack?: {
    readonly startSkillId: string;
    readonly endSkillId: string;
    readonly startDurationSeconds: number;
    readonly endDurationSeconds: number;
    readonly downSpeed?: number;
  };
  readonly operatorId: string;
  /** 完整的技能目录，包含未放置的内部技能及其冷却配置。 */
  readonly skills: readonly CompiledSkillProgram[];
  /** 时间轴施放身份与固定技能定义的显式绑定；定义本身不携带单次施放状态。 */
  readonly skillCasts: readonly CombatSkillCastProgram[];
  /** 中心 Dash 状态使用的隐藏技能与入场 Buff；不属于时间轴可放置技能目录。 */
  readonly dodgeProgram?: {
    readonly skillId: string;
    readonly dashBuffs: readonly {
      readonly buffId: string;
      readonly blackboard: Readonly<Record<string, number | string>>;
    }[];
  };
  /** 与技能等级解耦的干员附属 Buff 蓝图；不含任何单次模拟实例状态。 */
  readonly buffDefinitions: Readonly<Record<string, ResolvedSkillBuffDefinition>>;
  /** 原生技能槽的基础及替换成员；与技能库展示组、成员是否可见无关。 */
  readonly skillSlotGroups: readonly CompiledSkillSlotGroup[];
  /** 四类语义动作的显式技能请求路由；运行时不得从技能库分组恢复。 */
  readonly playerActionRoutes?: OperatorPlayerActionRoutes;
  readonly playerActionModes?: readonly OperatorPlayerActionModeDefinition[];
  /** 构筑启用的养成初始化行为；在 Buff 生命周期装配后执行一次。 */
  readonly initializationPrograms: readonly CompiledInitializationProgram[];
  /** 构筑启用的常驻被动；按声明顺序在战斗装配完成后启用一次。 */
  readonly passivePrograms: readonly CompiledOperatorPassiveProgram[];
  /** 构筑启用的养成事件监听器；按养成声明顺序注册到数据动作阶段。 */
  readonly upgradeEventPrograms: readonly CompiledOperatorUpgradeEventProgram[];
  /** 原生连携条件按干员注册，同一技能的多个技能块共用。 */
  readonly comboConditionPrograms: readonly CompiledComboSkillConditionProgram[];
}

/** 按执行顺序安装养成、装备能力和场景机制。每份装备直接持有自己的监听器。 */
export interface CombatOperatorProgram extends Omit<
  CompiledOperatorTimeline,
  'initializationPrograms'
> {
  readonly initializationPrograms: readonly (
    CompiledInitializationProgram | CompiledEquipmentAbility
  )[];
  readonly panel: ResolvedOperatorPanel;
  /** 原始轨道的零基槽位，保留空轨。 */
  readonly squadSlotIndex: number;
  readonly weaponType: OperatorWeaponType;
  readonly element: DamageElement;
  readonly characterTypeId?: string;
  readonly initialEntityBlackboard: Readonly<Record<string, number | string>>;
}

export interface CombatSkillCastProgram {
  readonly castId: string;
  readonly program: CompiledSkillProgram;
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
  readonly id: string;
  readonly lifecycle: EnemyLifecycleProgram;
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
  readonly stagger: {
    readonly maximum: number;
    readonly knotThresholds: readonly number[];
    readonly knotBreakDurationFrames: number;
    readonly brokenDurationFrames: number;
    readonly finisherSpRecovery: number;
  };
}

/** 构筑、技能和排程全部解析后，交给战斗内核的输入。 */
export interface CompiledScenarioRuntime {
  readonly initialFrame: number;
  readonly comboSkillOrder?: readonly string[];
  readonly enemyTargetSwitches: EnemyTargetSelection['switches'];
  readonly enemyAutomaticDeath: boolean;
  readonly automaticPickup: boolean;
  readonly resources: CombatResourceSnapshot;
  /** 按轨道顺序保存每名敌人的初始属性与生命周期。 */
  readonly enemyPrograms: ReadonlyMap<string, CombatEnemyProgram>;
  /** 顺序应来自已解析队伍/实体启动结果，装配器不会自行排序。 */
  readonly operators: readonly CombatOperatorProgram[];
  /** 空队时由主敌人承载场景开场动作，不需要构造临时干员。 */
  readonly sceneInitialization?: {
    readonly programs: readonly CompiledInitializationProgram[];
    readonly buffDefinitions: Readonly<Record<string, ResolvedSkillBuffDefinition>>;
  };
  /** 完整队伍槽位数量，包含未配置干员的空槽。 */
  readonly squadSlotCount: number;
  /** 当前版本可主动使用的物品目录；物品输入只引用稳定 ID。 */
  readonly consumables: readonly ConsumableDefinition[];
  readonly consumableUses: readonly ScheduledConsumableUseInput[];
  readonly dodgeInputs: readonly ScheduledDodgeInput[];
  readonly inputs: readonly ScheduledSkillInput[];
  /** 正式连续组由锚点启动，其余成员按实际块边界逐段开始。 */
  readonly skillInputGroups: readonly SkillInputGroup[];
  /** 时间轴显式输入的受击事实；不执行敌方伤害或生命扣减。 */
  readonly externalEvents: readonly ScheduledExternalCombatEventInput[];
  /** 场景的初始主控、自动切换规则与手动切人排程；不是切面状态。 */
  readonly operatorControl: OperatorControlConfiguration;
}

/** 一次模拟的固定配置，随装配传递，不写入战斗切面。 */
export interface OperatorControlConfiguration {
  readonly initialOperatorId: string | null;
  readonly automaticSwitches: boolean;
  readonly scheduledSwitches: readonly {
    readonly frame: number;
    readonly operatorId: string | null;
  }[];
}
