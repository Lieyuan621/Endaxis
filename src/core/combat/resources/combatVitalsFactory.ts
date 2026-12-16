import { COMBAT_FRAME_INTERVAL } from '../time/combatClock';
import type { CombatEnemyProgram } from '../runtime/combatRuntimeProgram';
import { CombatVitals } from './combatVitals';

/** 每个敌人实例在一场战斗中只有一份生命与失衡账本，命中、条件判断和恢复共用这份状态。 */
export function createEnemyCombatVitals(enemy: CombatEnemyProgram): CombatVitals {
  return new CombatVitals({
    health: enemy.health,
    maxHealth: enemy.health,
    // 原生 hasPoise 只取决于失衡上限；中间节点不会把失衡拆成多条独立账本。
    maxPoise: enemy.stagger.maximum,
    poiseKnotThresholds: enemy.stagger.knotThresholds,
    poise: enemy.stagger.maximum,
    poiseRecoveryTime: enemy.stagger.brokenDurationFrames * COMBAT_FRAME_INTERVAL,
    poiseRecoveryTimeMultiplier: 1,
    poiseBrokenEndTime: 0,
    poiseImmune: false,
  });
}
