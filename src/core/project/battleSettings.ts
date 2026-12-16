import type { BattleDocument } from './schema';

/** 同一份方案在设置面板、编译和模拟中使用相同的默认值，读取时不回填存档。 */
export function resolveBattleSettings(battle?: BattleDocument) {
  return {
    automaticPickup: battle?.automaticPickup !== false,
    automaticControlSwitches: battle?.automaticControlSwitches !== false,
    enemyAutomaticDeath: battle?.enemyAutomaticDeath ?? false,
    comboSkillPriorityEnabled: battle?.comboSkillPriority?.enabled ?? false,
    random: {
      mode: battle?.random?.mode ?? 'expected',
      globalSeed: battle?.random?.globalSeed ?? 0,
    },
  };
}

/** 已选干员按保存的连携顺序排列，其余干员保持轨道顺序，面板上的空位放在最后。 */
export function orderComboOperators<T>(
  operators: readonly T[],
  saved: readonly string[] | undefined,
  operatorId: (operator: T) => string | null,
): T[] {
  const order = saved ?? [];
  function rank(operator: T) {
    const id = operatorId(operator);
    if (id === null) return order.length + 1;
    const index = order.indexOf(id);
    return index < 0 ? order.length : index;
  }
  return [...operators].sort((a, b) => rank(a) - rank(b));
}
