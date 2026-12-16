/**
 * 闪避体力只记录消耗和直接返还，不模拟自然恢复。
 * 米米诺的守备区及离开后的延续效果只改变自然恢复速率。
 * 编译时仍检查修正类型、其他效果和引用，避免一并裁掉新增的战斗逻辑。
 */
export const DASH_RECOVERY_ONLY_BUFFS: ReadonlySet<string> = new Set([
  'buff_chr_0039_mimino_normal_skill_Aura_DashRecover',
  'buff_chr_0039_mimino_normal_skill_Aura_DashRecover_linger',
]);
