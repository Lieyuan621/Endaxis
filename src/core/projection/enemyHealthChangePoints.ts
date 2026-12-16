/**
 * 从伤害、治疗和最大生命变更回执提取敌人生命变化，保留原始事件顺序。
 * 只检查和搬运字段，不算伤害、不算护甲减免。
 */
import { requireIdentity, requireNumber } from './receiptFields';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';

/** 一次落到敌人身上的生命变化事实。 */
export interface EnemyHealthChangePoint {
  readonly frame: number;
  readonly time: number;
  readonly sequence: number;
  readonly sourceId: string;
  readonly targetId: string;
  readonly healthChange: number;
  readonly remainingHealth: number;
  readonly maxHealth?: number;
  /** 上限同步直接记录写入前后值，避免相减再相加的浮点误差。 */
  readonly previousHealth?: number;
}

function readPoint(entry: CombatReceiptEntry): EnemyHealthChangePoint {
  const { frame, time, sequence, event } = entry;
  const identity = {
    frame,
    time,
    sequence,
    sourceId: requireIdentity(entry, 'sourceId'),
    targetId: requireIdentity(entry, 'targetId'),
  };
  if (event === 'DamageApplied')
    return {
      ...identity,
      healthChange: -requireNumber(entry, 'actualDamage'),
      remainingHealth: requireNumber(entry, 'remainingHealth'),
    };
  const remainingHealth = requireNumber(entry, 'currentHealth');
  if (event === 'HealingApplied')
    return { ...identity, healthChange: requireNumber(entry, 'actualHealing'), remainingHealth };
  const previousHealth = requireNumber(entry, 'previousHealth');
  return {
    ...identity,
    previousHealth,
    remainingHealth,
    healthChange: remainingHealth - previousHealth,
    ...(event === 'MaxHealthChanged' ? { maxHealth: requireNumber(entry, 'maxHealth') } : {}),
  };
}

/**
 * 按回执原始顺序输出落到指定敌人身上的变化点。
 * 其他目标的伤害事实不属于敌人曲线，但不会被本投影误删或合并。
 */
export function projectEnemyHealthChangePoints(
  entries: readonly CombatReceiptEntry[],
  targetId: string,
): readonly EnemyHealthChangePoint[] {
  const points: EnemyHealthChangePoint[] = [];
  for (const entry of entries) {
    if (
      entry.event !== 'DamageApplied' &&
      entry.event !== 'HealingApplied' &&
      entry.event !== 'MaxHealthChanged' &&
      entry.event !== 'EnemyHealthCleared'
    )
      continue;
    const point = readPoint(entry);
    if (point.targetId === targetId) points.push(point);
  }
  return points;
}
