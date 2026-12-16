/**
 * 按伤害、治疗和最大生命同步日志生成敌人生命曲线。
 * 只按日志记录来；日志和曲线对不上就报错，绝不自己补数。
 */
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';
import {
  projectEnemyHealthChangePoints,
  type EnemyHealthChangePoint,
} from './enemyHealthChangePoints';
import type { ResourceCurvePoint } from './resourceCurves';

/** 单场战斗中敌人的生命曲线。 */
export interface EnemyHealthCurve {
  readonly resource: 'enemyHealth';
  readonly maxValue: number;
  readonly points: readonly ResourceCurvePoint[];
}

/** 曲线初始生命；调用方必须传和这次模拟完全一致的敌人数值。 */
export interface EnemyHealthCurveInitial {
  readonly health: number;
  readonly maxHealth: number;
}

/** 按变化点原始顺序投影敌人生命曲线。 */
export function projectEnemyHealthCurve(
  initial: EnemyHealthCurveInitial,
  changes: readonly EnemyHealthChangePoint[],
  initialFrame = 0,
): EnemyHealthCurve {
  const points: ResourceCurvePoint[] = [
    { frame: initialFrame, time: initialFrame / 30, sequence: null, value: initial.health },
  ];
  let current = initial.health;
  let maxValue = initial.maxHealth;
  for (const change of changes) {
    const { frame, time, sequence, previousHealth, remainingHealth, healthChange } = change;
    // 上限同步与死亡清零直接记录前值。对这两种事实反算差值会引入浮点误差。
    if (previousHealth !== undefined) {
      if (previousHealth !== current)
        throw new Error(
          `enemy health curve is discontinuous at receipt ${sequence}: expected previousHealth ${current}, received ${previousHealth}`,
        );
    } else if (remainingHealth !== current + healthChange) {
      if (remainingHealth > current + healthChange)
        throw new Error(`enemy health at receipt ${sequence} increased without a receipt fact`);
      throw new Error(
        `enemy health curve is discontinuous at receipt ${sequence}: expected ${current + healthChange}, received ${remainingHealth}`,
      );
    }
    current = remainingHealth;
    maxValue = Math.max(maxValue, change.maxHealth ?? 0);
    points.push({ frame, time, sequence, value: current });
  }
  return { resource: 'enemyHealth', maxValue, points };
}

/** 从原始战斗回执直接生成敌人生命曲线。 */
export function projectEnemyHealthCurveFromReceipt(
  initial: EnemyHealthCurveInitial,
  entries: readonly CombatReceiptEntry[],
  initialFrame = 0,
  targetId: string,
): EnemyHealthCurve {
  return projectEnemyHealthCurve(
    initial,
    projectEnemyHealthChangePoints(entries, targetId),
    initialFrame,
  );
}
