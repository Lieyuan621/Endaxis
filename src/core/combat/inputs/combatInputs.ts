import type { OperationType } from '../../../../packages/game-data-contract/src/primitives';
import type { PlayerSkillInput } from '../../game-data/operatorDefinition';
/** 一次人工施放的模拟参数，不属于技能定义。 */
export interface SkillSimulationInputs {
  readonly initialBlackboard?: Readonly<Record<string, number>>;
  readonly randomSeed?: number;
}

/** 当前帧主动使用物品；目标由 operatorId 明确指定，不伪装为技能施放。 */
export interface ConsumableUseInput {
  readonly useId: string;
  readonly operatorId: string;
  readonly consumableId: string;
}

export interface ScheduledConsumableUseInput extends ConsumableUseInput {
  readonly frame: number;
}

/** 一次技能输入。固定输入已确定实际帧；组后段在运行时到达边界后才确定实际帧。 */
export interface ScheduledSkillInput {
  /** 编译后的玩家操作，不携带技能组；下落攻击据此进入运动过程，而非比较目标技能 ID。 */
  readonly operationType: OperationType;
  readonly simulationInputs?: SkillSimulationInputs;
  readonly operatorId: string;
  readonly skillId: string;
  /** 玩家尝试执行的四类语义动作；与设备键位和技能库分组无关。 */
  readonly action?: PlayerSkillInput;
  /** 文档中的技能释放身份；同技能多次放置靠它区分。 */
  readonly castId: string;
  /** 同一构筑中复用技能程序的身份，不含帧位和随机种子。 */
  readonly bindingKey: string;
  /** 固定输入的实际帧；尚未启动的组后段仅携带锚点帧，供编译预检使用。 */
  readonly frame: number;
  /** 动态组与固定输入落在同帧时，仍按轨道和块的原始声明顺序执行。 */
  readonly declarationOrder: number;
}

/** 时间轴提交给中心状态机的闪避操作；成功事实与 Dash 输入分开排序。 */
export interface DashInput {
  readonly kind: 'dash';
  readonly dodgeId: string;
  readonly operatorId: string;
  readonly direction: 'forward' | 'backward';
}

export type DodgeInput =
  | DashInput
  | {
      readonly kind: 'perfectDodgeSuccess';
      readonly dodgeId: string;
      readonly operatorId: string;
    };

export type ScheduledDodgeInput = DodgeInput & { readonly frame: number };

export type ExternalCombatEventInput =
  | {
      readonly kind: 'comboCooldownControl';
      readonly operatorIds: readonly string[];
      readonly mode: 'cooldown' | 'ready';
    }
  | { readonly kind: 'operatorHit'; readonly operatorId: string }
  | { readonly kind: 'pickup'; readonly operatorId: string; readonly group: string };

export type ScheduledExternalCombatEventInput = ExternalCombatEventInput & {
  readonly frame: number;
};

/** 一条持久连续组；禁用成员已由编译器跳过，锚点身份仍指向原始组头。 */
export interface SkillInputGroup {
  readonly anchorCastId: string;
  readonly castIds: readonly string[];
}

/** 临时规划的锚点与后续身份。递归段的身份预先分配，实际技能由施放时的路由决定。 */
export type ContinuationPlan = {
  readonly castIds: readonly string[];
} & (
  | { readonly mode: 'continuation' | 'compact' }
  | {
      readonly mode: 'recursive';
      readonly terminalSkillKey: string;
      readonly allowedSkillKeys: readonly string[];
    }
);
