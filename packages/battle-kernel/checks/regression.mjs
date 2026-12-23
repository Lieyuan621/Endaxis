import { createHash } from 'node:crypto';

// 保留事件顺序、目标、来源和结算，只忽略对象字段的写入顺序与平台浮点尾差。
function stable(_, value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Number(value.toPrecision(12)) : String(value);
  }
  if (value instanceof Map || value instanceof Set) return [...value];
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map(key => [key, value[key]]),
    );
  }
  return value;
}

export function summarizeBattle(result) {
  const { receiptHistory, finalResources, enemyVitals, enemyVitalsById } = result;
  const hash = createHash('sha256');
  let hits = 0;
  let damage = 0;
  for (const entry of receiptHistory) {
    if (entry.event === 'DamageApplied') {
      hits++;
      damage += entry.data.value;
    }
    hash.update(JSON.stringify(entry, stable));
    hash.update('\n');
  }
  hash.update(
    JSON.stringify(
      {
        finalResources,
        enemyVitalsById,
        finalEnemyHealth: result.finalEnemyHealth,
        availability: result.availabilityDiagnostics,
        execution: result.executionDiagnostics,
        combo: result.comboWindowDiagnostics,
      },
      stable,
    ),
  );
  return {
    entries: receiptHistory.length,
    hits,
    damage: Number(damage.toFixed(5)),
    poise: enemyVitals.finalPoise,
    sp: Number(finalResources.sp.toFixed(5)),
    digest: hash.digest('base64'),
  };
}
