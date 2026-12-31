import type { SkillDefinition } from '../../compiler/intermediateDefinitions.ts';

/**
 * 强化射击的投射物继承空中普攻的倍率。只将五段父技能预填的满级倍率还原为 1，
 * 解锁「猎物清点」后仍由天赋按等级覆盖。
 */
export function normalizeTyphoeusArrowBlackboard(
  skillId: string,
  blackboard: NonNullable<SkillDefinition['blackboard']>,
) {
  if (
    blackboard.atk_scale_enhence !== 1.6 ||
    !/^chr_0034_typhoea_floating_attack[1-5]$/.test(skillId)
  )
    return blackboard;
  return { ...blackboard, atk_scale_enhence: 1 };
}
