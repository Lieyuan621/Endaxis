import type { CombatReceiptEntry } from '../../../core/combat/receipt/combatReceipt';
import { stringData } from '../../../core/projection/receiptFields';
import type { TimelineCastTiming } from '../../../core/projection/timelineDisplayTime';

interface SlotChange {
  frame: number;
  skillKey: string;
}

/** 取全队最后一次技能操作结束时的帧末状态，忽略后续持续伤害和空白尾轴。 */
export function lastSkillActionFrame({
  starts,
  placements,
  durations,
  interruptions,
}: TimelineCastTiming): number {
  let last: number | undefined;
  for (const [id, start] of placements) {
    const duration = durations.get(id);
    // 即时转为 Buff 的输入没有起手回执，但有一帧时长。被拒绝的输入只有尝试帧。
    if (duration === undefined && !starts.has(id)) continue;
    const interrupted = interruptions.get(id);
    // durations 包含起手帧，下一帧才可再次输入。
    const end = duration === undefined ? (interrupted ?? start) : start + duration - 1;
    const frame = Math.min(end, interrupted ?? end);
    if (last === undefined || frame > last) last = frame;
  }
  return last ?? 0;
}

/** 按发布顺序索引换槽记录。首次换槽前由技能库决定默认展示。 */
export function indexSkillSlotChanges(
  actions: readonly CombatReceiptEntry[],
): (operatorId: string, slotKey: string, frame: number) => string | undefined {
  const operators = new Map<string, Map<string, SlotChange[]>>();
  for (const entry of actions) {
    if (entry.event !== 'SkillSlotChanged' || !entry.sourceId) continue;
    const slotKey = stringData(entry.data, 'skillSlotKey');
    const skillKey = stringData(entry.data, 'targetSkillKey');
    if (!slotKey || !skillKey) continue;
    let slots = operators.get(entry.sourceId);
    if (!slots) {
      slots = new Map();
      operators.set(entry.sourceId, slots);
    }
    const changes = slots.get(slotKey) ?? [];
    changes.push({ frame: entry.frame, skillKey });
    slots.set(slotKey, changes);
  }

  return (operatorId, slotKey, frame) => {
    const changes = operators.get(operatorId)?.get(slotKey);
    if (!changes) return undefined;
    // 同帧可能先恢复首段再切至另一段，取该帧结束时的最后一次变化。
    let low = 0;
    let high = changes.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (changes[mid]!.frame <= frame) low = mid + 1;
      else high = mid;
    }
    return changes[low - 1]?.skillKey;
  };
}
