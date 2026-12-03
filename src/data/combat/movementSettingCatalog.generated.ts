/** 由当前版本 MovementSetting_Default 与 GameplayMiscSetting 生成；不要手工编辑。
 */
export const MOVEMENT_SETTING_DEFAULT = {
  dashInputCooldownSeconds: 0.8,
  dashSecondDashIntervalSeconds: 0.3,
  jumpDelaySeconds: 0,
  maxJumpHeight: 2.1,
  gravity: 40,
  fallingGravity: 38,
  apexTimeSeconds: 0.1,
  apexGravity: 0,
  minPlungingAttackHeight: 0.6,
  plungingAttackDownSpeed: 60,
} as const;

export const GAMEPLAY_MISC_SETTING = {
  switchCenterCooldownSeconds: 1,
} as const;
