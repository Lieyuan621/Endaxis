import type { CombatObjectRef } from './combatReceipt';

/** 元组编码避免用户可编辑 ID 中的分隔符产生碰撞。 */
export function combatObjectKey(ref: CombatObjectRef): string {
  switch (ref.kind) {
    case 'operator':
      return JSON.stringify([ref.kind, ref.operatorId]);
    case 'godEntity':
      return JSON.stringify([ref.kind]);
    case 'enemy':
      return JSON.stringify([ref.kind, ref.enemyId]);
    case 'spatialPoint':
      return JSON.stringify([ref.kind, ref.pointId]);
    case 'abilityEntity':
    case 'globalBuff':
      return JSON.stringify([ref.kind, ref.instanceId]);
    case 'buff':
      return JSON.stringify([ref.kind, ref.ownerId, ref.instanceId]);
    case 'action':
      return JSON.stringify([ref.kind, ref.ownerId, ref.actionId]);
    case 'receipt':
      return JSON.stringify([ref.kind, ref.sequence]);
    case 'modifier':
      return JSON.stringify([ref.kind, ref.sequence, ref.index]);
  }
}
