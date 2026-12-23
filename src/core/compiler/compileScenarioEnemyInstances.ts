import { isEnemyInstanceId } from '../game-data/logicalAbilityEntity';
import type { EnemyInstanceDocument } from '../project/schema';
import type { CombatEnemyProgram } from './scenarioProgram';
import { compileScenarioEnemy } from './compileScenarioEnemy';
import { compileEnemyLifecycle } from './compileEnemyLifecycle';

/** 文档顺序只决定候选顺序，实例身份不随排序或同种敌人的数量变化。 */
export function compileScenarioEnemyInstances(
  instances: readonly EnemyInstanceDocument[],
  initialFrame: number,
  index?: Parameters<typeof compileScenarioEnemy>[1],
): ReadonlyMap<string, CombatEnemyProgram> {
  if (!instances.length) throw new Error('a level requires at least one enemy');
  const result = new Map<string, CombatEnemyProgram>();
  for (const { id, enemy } of instances) {
    if (!isEnemyInstanceId(id)) throw new Error(`invalid enemy instance id '${id}'`);
    if (result.has(id)) throw new Error(`duplicate enemy instance '${id}'`);
    result.set(id, {
      id,
      ...compileScenarioEnemy(enemy, index),
      lifecycle: compileEnemyLifecycle(enemy.lifecycle, initialFrame),
    });
  }
  return result;
}
