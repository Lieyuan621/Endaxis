import type { GameplayTag } from '../../../../packages/game-data-contract/src/gameplayTags';
/** 单个队员终结技能量及其回复限制的可重建快照。 */
export interface OperatorResourceSnapshot {
  readonly operatorId: string;
  readonly ultimateEnergy: number;
  readonly maxUltimateEnergy: number;
  readonly ultimateEnergyGainMultiplier: number;
  /**
   * 当前终结技能量回复限制聚合后的许可标签；null 表示没有限制，空集合会拦截全部正向回复。
   * 原生由多个有效限制句柄取并集，资源账本只消费聚合结果，不负责 Buff 生命周期。
   */
  readonly allowedUltimateEnergyRecoveryTags: ReadonlySet<GameplayTag> | null;
}

/** 普通战技消耗技力时队内终结技能量的换算参数。 */
export interface NormalSkillUltimateEnergySettings {
  readonly selfGainPerSp: number;
  readonly otherGainPerSp: number;
}

/** SkillSetting 中与共享 SP 获取有关的稳定战斗配置。 */
export interface SharedSpGainSettings {
  readonly baseGainEfficiency: number;
}

/** 战斗内共享技力自然恢复所需的有效参数与初始计时状态。 */
export interface SpRecoverySnapshot {
  readonly valuePerSecond: number;
  readonly pauseDuration: number;
  readonly pauseRemaining: number;
}

/** 创建一次战斗资源账本所需的完整初始状态。 */
export interface CombatResourceSnapshot {
  /** 账号侧闪避体力；省略时只追踪相对消耗，不据此拒绝闪避输入。 */
  readonly dashEnergy?: {
    readonly spent: number;
    readonly capacity: number | null;
    readonly inOverdraft: boolean;
  };
  readonly sp: number;
  readonly maxSp: number;
  readonly returnedSp: number;
  /** 原生 SkillSetting 提供的共享 SP 获取基础效率。 */
  readonly sharedSpGain: SharedSpGainSettings;
  readonly spRecovery: SpRecoverySnapshot;
  readonly ultimateEnergySystemUnlocked: boolean;
  readonly squad: readonly OperatorResourceSnapshot[];
  readonly normalSkillUltimateEnergy: NormalSkillUltimateEnergySettings;
}
