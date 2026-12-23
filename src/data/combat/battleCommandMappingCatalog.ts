import { COMBAT_FRAMES_PER_SECOND } from '../../core/combat/time/combatClock';
import { BATTLE_COMMAND_MAPPING_CONFIG } from './battleCommandMappingCatalog.generated';
import { MOVEMENT_SETTING_DEFAULT } from './movementSettingCatalog.generated';

export function createNativePlungingAttackMotion() {
  return {
    jumpDelaySeconds: MOVEMENT_SETTING_DEFAULT.jumpDelaySeconds,
    maxJumpHeight: MOVEMENT_SETTING_DEFAULT.maxJumpHeight,
    gravity: MOVEMENT_SETTING_DEFAULT.gravity,
    fallingGravity: MOVEMENT_SETTING_DEFAULT.fallingGravity,
    apexTimeSeconds: MOVEMENT_SETTING_DEFAULT.apexTimeSeconds,
    apexGravity: MOVEMENT_SETTING_DEFAULT.apexGravity,
    minPlungingAttackHeight: MOVEMENT_SETTING_DEFAULT.minPlungingAttackHeight,
    downSpeed: MOVEMENT_SETTING_DEFAULT.plungingAttackDownSpeed,
    jumpOffsetFrames: BATTLE_COMMAND_MAPPING_CONFIG.jumpOffsetCacheTime * COMBAT_FRAMES_PER_SECOND,
  };
}

/** 原生 BattleCommandType 0..5 顺序下的全局输入缓存与中心状态窗口。单位均为秒。 */
export const battleCommandMappingConfig = BATTLE_COMMAND_MAPPING_CONFIG;

/** 只在运行时装配边界把原生秒数换成模拟帧；保留半帧精度。 */
export function createNativeDashTimingProgram(): DashTimingProgram {
  return {
    dashOffsetFrames: battleCommandMappingConfig.dashOffsetCacheTime * COMBAT_FRAMES_PER_SECOND,
    skillOffsetFrames: battleCommandMappingConfig.skillOffsetCacheTime * COMBAT_FRAMES_PER_SECOND,
    blockAttackFramesInDash:
      battleCommandMappingConfig.blockAttackTimeInDash * COMBAT_FRAMES_PER_SECOND,
    allowAttackAfterFramesInDash:
      battleCommandMappingConfig.allowAttackTimeAfterDash * COMBAT_FRAMES_PER_SECOND,
    blockAttackFramesInPerfectDodge:
      battleCommandMappingConfig.blockAttackTimeInPerfectDodge * COMBAT_FRAMES_PER_SECOND,
    allowAttackAfterFramesInPerfectDodge:
      battleCommandMappingConfig.allowAttackTimeAfterPerfectDodge * COMBAT_FRAMES_PER_SECOND,
    blockDashAfterPerfectDodgeFrames:
      battleCommandMappingConfig.allowDashInPerfectDodge * COMBAT_FRAMES_PER_SECOND,
    dashInputCooldownFrames:
      MOVEMENT_SETTING_DEFAULT.dashInputCooldownSeconds * COMBAT_FRAMES_PER_SECOND,
    dashSecondDashIntervalFrames:
      MOVEMENT_SETTING_DEFAULT.dashSecondDashIntervalSeconds * COMBAT_FRAMES_PER_SECOND,
  };
}

/** 中心状态只消费攻击输入、攻击接续和再次 Dash 的窗口。 */
export interface CenterDashTiming {
  readonly blockAttackFramesInDash: number;
  readonly allowAttackAfterFramesInDash: number;
  readonly blockAttackFramesInPerfectDodge: number;
  readonly allowAttackAfterFramesInPerfectDodge: number;
  readonly blockDashAfterPerfectDodgeFrames: number;
}

/** 应用层一次装配的原生输入规则，各算法只消费自己负责的字段。 */
export interface DashTimingProgram extends CenterDashTiming {
  /** ComboController 的 Dash offset 缓存；不参与中心状态计时。 */
  readonly dashOffsetFrames: number;
  readonly skillOffsetFrames: number;
  readonly dashInputCooldownFrames: number;
  readonly dashSecondDashIntervalFrames: number;
}
