import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import type { AbilityEntityTargetRef } from '../game-data/logicalAbilityEntity';

/** 按生成顺序返回存活的实体。只读取当前帧时无需复制每次变化的列表。 */
export function projectAbilityEntityCountStatus(
  entries: readonly CombatReceiptEntry[],
  endFrame: number,
  operatorId: string,
  abilityEntityId: string | readonly string[],
  onChange?: (frame: number, entities: readonly AbilityEntityTargetRef[]) => void,
) {
  const definitions = new Set(
    typeof abilityEntityId === 'string' ? [abilityEntityId] : abilityEntityId,
  );
  const entities = new Map<string, AbilityEntityTargetRef>();
  for (const entry of entries) {
    if (entry.frame > endFrame) break;
    const ref = entry.subject;
    const targetId = entry.targetId;
    if (targetId === undefined) continue;
    if (
      entry.event === 'AbilityEntitySpawned' &&
      ref?.kind === 'abilityEntity' &&
      entry.sourceId === operatorId &&
      typeof entry.data?.abilityEntityId === 'string' &&
      definitions.has(entry.data.abilityEntityId) &&
      !entities.has(targetId)
    ) {
      entities.set(targetId, ref);
    } else if (entry.event === 'AbilityEntityFinished' && entities.has(targetId)) {
      entities.delete(targetId);
    } else continue;
    onChange?.(entry.frame, [...entities.values()]);
  }
  return [...entities.values()];
}
