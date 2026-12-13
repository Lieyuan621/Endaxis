import type { CombatReceiptEntry } from '../../core/combat/receipt/combatReceipt';

/**
 * 判断连续组成员何时成为已确定的历史。组被中断后，未执行的后缀保留同一次中断诊断。
 * 中断帧只用于继承边界，不能当作技能的施放帧。
 */
export function inheritanceInputFrames(entries: Iterable<CombatReceiptEntry>) {
  const processed = new Map<string, number>();
  const stopped = new Map<string, number>();
  for (const { event, data, frame } of entries) {
    if (event === 'SkillInputProcessed' && typeof data?.castId === 'string')
      processed.set(data.castId, frame);
    else if (event === 'SkillInputGroupBlocked' && typeof data?.anchorCastId === 'string')
      stopped.set(data.anchorCastId, frame);
  }
  return (castId: string, anchorCastId: string) =>
    processed.get(castId) ?? stopped.get(anchorCastId);
}
