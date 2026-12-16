import { isEnemyInstanceId } from '../game-data/logicalAbilityEntity';
import type { CombatReceiptEntry } from '../combat/receipt/combatReceipt';

/** 从不同事件中挑选可用值。必填字段走 require 系列，缺失或类型不符时报告回执序号。 */
export function stringData(data: CombatReceiptEntry['data'], key: string) {
  const value = data?.[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function numberData(data: CombatReceiptEntry['data'], key: string) {
  const value = data?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * 战斗日志与伤害统计使用回执结算的正伤害。
 * actualDamage 会被剩余生命截断，不能表示本次攻击的伤害。
 */
export function enemyDamageValue(entry: CombatReceiptEntry): number {
  if (
    entry.event !== 'DamageApplied' ||
    entry.targetId === undefined ||
    !isEnemyInstanceId(entry.targetId)
  )
    return 0;
  return Math.max(0, numberData(entry.data, 'value') ?? 0);
}

export function booleanData(data: CombatReceiptEntry['data'], key: string) {
  const value = data?.[key];
  return typeof value === 'boolean' ? value : undefined;
}

function invalid(entry: CombatReceiptEntry, problem: string): never {
  throw new Error(`receipt ${entry.sequence} '${entry.event}' has ${problem}`);
}

export function requireIdentity(entry: CombatReceiptEntry, key: 'sourceId' | 'targetId') {
  const value = entry[key];
  if (typeof value !== 'string' || !value.length) invalid(entry, 'no ' + key);
  return value;
}

export function requireData(entry: CombatReceiptEntry) {
  if (entry.data === undefined) invalid(entry, 'no data');
  return entry.data;
}

export function requireNumber(entry: CombatReceiptEntry, key: string) {
  return numberData(requireData(entry), key) ?? invalid(entry, 'no finite ' + key);
}

export function requireNonNegativeInteger(entry: CombatReceiptEntry, key: string) {
  const value = requireData(entry)[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
    invalid(entry, 'no non-negative ' + key);
  return value;
}

export function requireBoolean(entry: CombatReceiptEntry, key: string) {
  return booleanData(requireData(entry), key) ?? invalid(entry, 'no boolean ' + key);
}

export function requireString(entry: CombatReceiptEntry, key: string) {
  return stringData(requireData(entry), key) ?? invalid(entry, 'no ' + key);
}

/** 可省略的身份一旦出现也必须有效。 */
export function readOptionalString(entry: CombatReceiptEntry, key: string) {
  const data = requireData(entry);
  if (data[key] === undefined) return undefined;
  return stringData(data, key) ?? invalid(entry, 'invalid ' + key);
}
